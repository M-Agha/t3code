#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// The fork's upstream sync, as FORK.md "Merging upstream" describes it, made rerunnable:
//   plan    read-only: what a person must read before moving the fork from its base tag to a target tag
//   preview read-only: the files a merge of upstream would stop on right now
//   merge   merges the target tag into fork/main, one merge commit
//   verify  after the merge and its fixes, before the push: the checks, and every test once
//   surface the fork's conflicts replayed against past Nightlies, and the upstream files it edits; `--check` fails when the conflicts grew
// `plan` judges nothing safe: it lists files and facts to read.
// Exit codes: 0 done, 1 a step failed or the merge stopped on a conflict, 2 refused before acting.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import {
  baseTagOf,
  DIFF,
  diffBodies,
  escapeRegExp,
  fail,
  git,
  gitRun,
  gitTry,
  lines,
  ROOT_DIR,
  seamLines,
  statusNow,
} from "./git.ts";
import {
  COMMIT_MERGE,
  conflictsOf,
  GENERATED,
  gitStateExists,
  mergeRefusal,
  mergeStopped,
  mergeSubject,
  unmergedFiles,
  previewReport,
  replay,
  withBase,
  withDrivers,
  withSeam,
} from "./merge.ts";
import { nodeEnv } from "./suite.ts";
import { CEILING, editsReport, replayProblem, replayReport, surfaceAt } from "./surface.ts";
import { mergeOf, verifyMerge, verifyRefusal } from "./verify.ts";

const UPSTREAM_REPO = "pingdotgg/t3code";
const MIGRATIONS_FILE = "apps/server/src/persistence/Migrations.ts";
const MIGRATIONS_DIR = "apps/server/src/persistence/Migrations/";
// Where upstream names the live database: `stateDir = join(baseDir, … "userdata")`, then
// `dbPath = join(stateDir, "statev2.sqlite")`.
const CONFIG_FILE = "apps/server/src/config.ts";
const LIVE_DB_DIR = "userdata";
const LIVE_DB_FILE = "statev2.sqlite";
const LINT_PLUGIN_DIR = "oxlint-plugin-t3code/";
const NIGHTLY_TAG = /^v\d+\.\d+\.\d+-nightly\.\d{8}\.(\d+)$/;
const NIGHTLY_APP = "T3 Code (Nightly).app";
// Words in an upstream commit subject that may mean upstream shipped its own version of a fork
// feature (FORK.md: "stop and ask the owner"). A subject alone is not enough: the commit must also
// touch a file the fork changes or a path named for a fork feature.
// Workflow notifications in either order: a subject is one line.
const FEATURE_WORDS =
  /\b(park(ed|ing)?|tracker|artifacts?|decisions?|judge|session board|questions? panel|workflows?\b.*\bnotif\w*|notif\w*\b.*\bworkflows?)\b/i;
// A path segment or camelCase word, so `sparkline` is not `park`.
const FEATURE_PATH =
  /(?:^|[^A-Za-z])(?:[Pp]ark|[Tt]racker|[Aa]rtifact|[Dd]ecision|[Jj]udge|WorkflowNotification)|[a-z](?:Park|Tracker|Artifact|Decision|Judge)/;
// Upstream's own issue tracker (Linear, GitHub, Jira issues) is not the fork's Tracker panel.
const ISSUE_TRACKER = /issue[-_ ]?trackers?/gi;

// Every `git log` and `git show` of commits this parses passes it: log.showSignature=true writes
// "No signature" or a key's check above each commit's output.
const NO_SIGNATURE = "--no-show-signature";
const gitLog = (...args: string[]): string => git("log", NO_SIGNATURE, ...args);

/** What the checks read from a ref: git when the tool runs, a plain map in the unit tests. */
export interface Repo {
  readonly files: (ref: string) => ReadonlySet<string>;
  readonly read: (ref: string, path: string) => string | null;
}
// One tree listing per ref and one read per file: plan reads hundreds of files at three refs.
const gitRepo = (): Repo => {
  const trees = new Map<string, Set<string>>();
  const blobs = new Map<string, string | null>();
  const files = (ref: string): Set<string> => {
    let set = trees.get(ref);
    if (set === undefined) {
      set = new Set(lines(git("ls-tree", "-r", "--name-only", ref)));
      trees.set(ref, set);
    }
    return set;
  };
  return {
    files,
    read: (ref, path) => {
      const key = `${ref}:${path}`;
      if (!blobs.has(key)) blobs.set(key, files(ref).has(path) ? git("show", key) : null);
      return blobs.get(key) ?? null;
    },
  };
};
const repo = gitRepo();

interface Args {
  readonly command: string;
  readonly target: string | null;
  readonly base: string | null;
  /** plan reads HEAD without it, preview fork/main; verify refuses when it is not the commit checked out. */
  readonly head: string | null;
  readonly notes: boolean;
  /** surface's `--check`: exit 1 when the replayed conflicts pass their ceiling. */
  readonly check: boolean;
  /** `--nightly <tag|none>`: the Nightly this machine falls back to; null reads the installed app. */
  readonly nightly: string | null;
  /**
   * `--dropped`, repeatable: what verify takes for lost on purpose (`<path>`, `<path>::<test>`), or for
   * answered (a `<step>` of check:changed, a `<job>` of GitHub's).
   */
  readonly dropped: ReadonlyArray<string>;
  /** verify's `--resume`: go on with the saved run of this commit. */
  readonly resume: boolean;
  /** The live database plan reads read-only; null takes it from upstream's config.ts at the target. */
  readonly db: string | null;
}
// Each command's flags: a value flag is followed by its value; a misspelt one is refused, never ignored.
const FLAGS: Readonly<Record<string, ReadonlyArray<string>>> = {
  plan: ["--target", "--base", "--head", "--nightly", "--notes"],
  preview: ["--target", "--head"],
  merge: ["--target"],
  verify: ["--target", "--head", "--dropped", "--resume"],
  surface: ["--check"],
};
/** Flags that stand alone; every other takes a value. */
const SWITCHES = new Set(["--notes", "--check", "--resume"]);
const USAGE =
  "usage: upstream-sync.ts plan [--target <tag>] [--base <tag>] [--head <ref>] [--nightly <tag|none>] [--notes] | preview [--target <ref>] [--head <ref>] | merge --target <tag> | verify --target <tag> [--head <ref>] [--dropped <path>[::<test>]|<step>|<job>|<package>]… [--resume] | surface [--check]";
/** The command line read, or what is wrong with it: every word must be understood. */
export const readArgs = (argv: ReadonlyArray<string>): Args | string => {
  const [command = "plan", ...rest] = argv;
  const flags = FLAGS[command];
  if (flags === undefined) return `unknown command ${command}`;
  const values = new Map<string, string[]>();
  for (let at = 0; at < rest.length; at += 1) {
    const flag = rest[at] ?? "";
    if (!flags.includes(flag)) return `${command} does not take ${flag}`;
    const value = SWITCHES.has(flag) ? "" : rest[(at += 1)];
    if (value === undefined) return `${flag} needs a value`;
    values.set(flag, [...(values.get(flag) ?? []), value]);
  }
  return {
    command,
    target: values.get("--target")?.[0] ?? null,
    base: values.get("--base")?.[0] ?? null,
    head: values.get("--head")?.[0] ?? null,
    notes: values.has("--notes"),
    check: values.has("--check"),
    nightly: values.get("--nightly")?.[0] ?? null,
    dropped: values.get("--dropped") ?? [],
    resume: values.has("--resume"),
    db: null,
  };
};
const parseArgs = (argv: ReadonlyArray<string>): Args => {
  const args = readArgs(argv);
  return typeof args === "string" ? fail(`${args}\n${USAGE}`) : args;
};

const buildNumber = (tag: string): number => Number(NIGHTLY_TAG.exec(tag)?.[1] ?? Number.NaN);
/** A tag's commit: two tags on one commit are one build, whatever their numbers say. */
const commitOf = (tag: string): string => git("rev-parse", `refs/tags/${tag}^{commit}`);
const isFetchedTag = (tag: string): boolean =>
  gitTry("rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`) !== null;

/** Why `target` cannot be the tag the fork moves to from `base`, or null when it can. */
export const targetProblem = (
  target: string,
  base: string,
  facts: {
    readonly fetched: boolean;
    /** Upstream tags some builds twice (857 and 858 on one commit): a twin of the base moves nothing. */
    readonly sameCommit: boolean;
    readonly descends: boolean;
    /** Null: there is no upstream/main here to ask. */
    readonly upstream: boolean | null;
  },
): string | null => {
  if (!NIGHTLY_TAG.test(target))
    return `${target} is not an upstream Nightly tag (v<version>-nightly.<date>.<n>): FORK.md step 1 targets the Nightly the owner runs, never a branch`;
  if (!facts.fetched)
    return `tag ${target} is not fetched here: git fetch upstream tag ${target} --no-tags`;
  if (facts.sameCommit) return `${target} tags the same commit as the fork's base ${base}`;
  if (buildNumber(target) <= buildNumber(base))
    return `${target} is not newer than the fork's base ${base}`;
  if (!facts.descends) return `${target} does not descend from the fork's base ${base}`;
  if (facts.upstream === null)
    return `upstream/main is not fetched here: git fetch upstream main (first, where the remote is missing: git remote add upstream https://github.com/${UPSTREAM_REPO}.git)`;
  // A Nightly-shaped tag on a fork commit passes every check above.
  if (!facts.upstream)
    return `${target} is not on upstream/main's history: it may tag a fork commit, or upstream/main is behind it (git fetch upstream main)`;
  return null;
};
/** The target tag's commit, once it passes `targetProblem`: what git is handed, never the tag name. */
const requireTarget = (target: string, base: string): string => {
  const fetched = isFetchedTag(target);
  const problem = targetProblem(target, base, {
    fetched,
    sameCommit: fetched && commitOf(target) === commitOf(base),
    descends: fetched && gitTry("merge-base", "--is-ancestor", base, target) !== null,
    upstream:
      gitTry("rev-parse", "--verify", "--quiet", "refs/remotes/upstream/main") === null
        ? null
        : fetched &&
          gitTry("merge-base", "--is-ancestor", target, "refs/remotes/upstream/main") !== null,
  });
  return problem === null ? commitOf(target) : fail(problem);
};

export interface MigrationEntry {
  readonly name: string;
  readonly file: string;
}
/** Upstream's migration manifest: each id's name and file, and every line of it this cannot read. */
export interface MigrationManifest {
  readonly entries: ReadonlyMap<number, MigrationEntry>;
  /** A row that is not plainly an id, a name and a migration: while one exists, the manifest is not fully read. */
  readonly unreadable: ReadonlyArray<string>;
}
/** `[<id>, "<name>", <imported migration>],`, or since 6360 `() => import("<file>")` in its place. */
const TUPLE =
  /^\[\s*(\d+)\s*,\s*"([^"]+)"\s*,\s*(?:([A-Za-z_$][\w$]*)|\(\) => import\("([^"]+)"\))\s*,?\s*\],?$/;
/** `migrationEntries` read row by row, one wrapped over lines too: any other is unreadable, never guessed. */
export const manifestEntries = (text: string): MigrationManifest => {
  const files = new Map(
    [...text.matchAll(/^import\s+([A-Za-z_$][\w$]*)\s+from\s+["']([^"']+)["']/gm)].map(
      (m) => [m[1] ?? "", m[2] ?? ""] as const,
    ),
  );
  const list = /^(?:export\s+)?const\s+migrationEntries\b[^=]*=\s*\[\n([^]*?)^\]/m.exec(text);
  if (list === null || list[1] === undefined)
    return { entries: new Map(), unreadable: ["no `migrationEntries = [` … `]` list"] };
  const first = text.slice(0, list.index).split("\n").length + 1;
  const entries = new Map<number, MigrationEntry>();
  const unreadable: string[] = [];
  const read = (row: string, at: number) => {
    const [, id = "", name = "", migration = "", lazy] = TUPLE.exec(row) ?? [];
    const file = lazy ?? files.get(migration);
    if (id !== "" && file !== undefined && !entries.has(Number(id)))
      entries.set(Number(id), { name, file });
    else unreadable.push(`${MIGRATIONS_FILE}:${first + at} \`${row.slice(0, 80)}\``);
  };
  /** A row whose `[` stands alone on its line, up to the line that closes it. */
  let open: { readonly at: number; readonly parts: string[] } | null = null;
  for (const [at, raw] of lines(list[1].trimEnd()).entries()) {
    const line = raw.replace(/\/\/.*$/, "").trim();
    if (line === "") continue;
    if (open === null && line !== "[") {
      read(line, at);
      continue;
    }
    open ??= { at, parts: [] };
    open.parts.push(line);
    if (!/^\],?$/.test(line)) continue;
    read(open.parts.join(" "), open.at);
    open = null;
  }
  if (open !== null) read(open.parts.join(" "), open.at);
  return { entries, unreadable };
};
const manifestAt = (ref: string): MigrationManifest =>
  manifestEntries(repo.read(ref, MIGRATIONS_FILE) ?? fail(`${MIGRATIONS_FILE} missing at ${ref}`));
/** The highest id, or null while a line is unreadable: it may hold a higher one. */
export const headOf = (manifest: MigrationManifest): number | null =>
  manifest.unreadable.length > 0 || manifest.entries.size === 0
    ? null
    : Math.max(...manifest.entries.keys());
/** Upstream's highest numbered migration file at `ref`, whatever its manifest looks like: `merge` writes it down. */
const lastMigrationAt = (ref: string): number => {
  const ids = [...repo.files(ref)].flatMap((path) => {
    const id = path.startsWith(MIGRATIONS_DIR) && /\/(\d+)_[^/]*$/.exec(path)?.[1];
    return id ? [Number(id)] : [];
  });
  return ids.length > 0
    ? Math.max(...ids)
    : fail(
        `${ref} has no numbered migration under ${MIGRATIONS_DIR}: MIGRATIONS_DIR has to follow`,
      );
};
const migrationPath = (entry: MigrationEntry): string =>
  NodePath.posix.join(NodePath.posix.dirname(MIGRATIONS_FILE), entry.file);
const entryText = (id: number, entry: MigrationEntry) =>
  `${id} ${entry.name} (\`${migrationPath(entry)}\`)`;
const same = (entry: MigrationEntry, old: MigrationEntry | undefined): boolean =>
  entry.name === old?.name && entry.file === old.file;
/** Manifest entries the target adds, removes, or keeps under an id with another name or file. */
export const manifestChanges = (
  base: MigrationManifest,
  target: MigrationManifest,
): { added: string[]; removed: string[]; changed: string[] } => ({
  added: [...target.entries]
    .filter(([id]) => !base.entries.has(id))
    .map(([id, entry]) => entryText(id, entry)),
  removed: [...base.entries]
    .filter(([id]) => !target.entries.has(id))
    .map(([id, entry]) => entryText(id, entry)),
  changed: [...target.entries].flatMap(([id, entry]) => {
    const old = base.entries.get(id);
    return old === undefined || same(entry, old)
      ? []
      : [`${entryText(id, old)} → ${entryText(id, entry)}`];
  }),
});

export interface Recorded {
  readonly id: number;
  readonly name: string;
}
/** The first few of a list as one line, and how many more: a form this tool cannot read repeats in every row. */
export const someOf = (all: ReadonlyArray<string>, most = 20): string =>
  `${all.slice(0, most).join("; ")}${all.length > most ? `; and ${all.length - most} more` : ""}`;
/** The upstream migrations a database has run, read without writing; a string says why it could not be read. */
export const ledgerRows = (path: string): Recorded[] | string => {
  try {
    const db = new NodeSqlite.DatabaseSync(path, { readOnly: true });
    try {
      const rows = db
        .prepare("SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id")
        .all();
      const read = rows.flatMap((row) =>
        typeof row.migration_id === "number" && typeof row.name === "string"
          ? [{ id: row.migration_id, name: row.name }]
          : [],
      );
      return rows.length === 0
        ? "its effect_sql_migrations is empty"
        : read.length < rows.length
          ? "its effect_sql_migrations has a row without a numeric id and a name"
          : read;
    } finally {
      db.close();
    }
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};
/**
 * Where upstream's config.ts puts the live database: the folders its `stateDir` joins (null when
 * this cannot find it) and the file its `dbPath` names (null likewise).
 */
export const liveDbOf = (
  config: string,
): { readonly dirs: string[] | null; readonly file: string | null } => {
  const join = /\bstateDir\s*=\s*join\(([^;]*?)\);/.exec(config)?.[1];
  return {
    dirs:
      join === undefined ? null : [...join.matchAll(/["']([^"']+)["']/g)].map((m) => m[1] ?? ""),
    file: /\bdbPath\s*=\s*join\(\s*stateDir\s*,\s*["']([^"']+)["']\s*\)/.exec(config)?.[1] ?? null,
  };
};
/**
 * Where a build's manifest and a ledger disagree, as facts: recorded ids it does not know, ids
 * recorded under another name, and ids it has below the ledger's last that were never recorded.
 * What the build does about each is in its own Migrations.ts; plan does not say.
 */
export const ledgerFacts = (
  manifest: MigrationManifest,
  ledger: ReadonlyArray<Recorded>,
): string[] => {
  const top = Math.max(...ledger.map((row) => row.id));
  const recorded = new Map(ledger.map((row) => [row.id, row.name]));
  return [
    ...ledger
      .filter((row) => !manifest.entries.has(row.id))
      .map((row) => `${row.id} ${row.name} is recorded and not in its manifest`),
    ...ledger.flatMap((row) => {
      const entry = manifest.entries.get(row.id);
      return entry !== undefined && entry.name !== row.name
        ? [`${row.id} is recorded as ${row.name} and named ${entry.name} in its manifest`]
        : [];
    }),
    ...[...manifest.entries]
      .filter(([id]) => id < top && !recorded.has(id))
      .map(
        ([id, entry]) => `${id} ${entry.name} is in its manifest, below ${top}, and not recorded`,
      ),
    ...(manifest.unreadable.length > 0
      ? [`its manifest has lines this tool cannot read (${someOf(manifest.unreadable)})`]
      : []),
  ];
};
/**
 * The ledger once a build has run on it: upstream's migrator runs only ids above the highest
 * recorded one (`pending` in Migrations.ts at 4969), so those are the ids it adds.
 */
export const ledgerAfter = (
  ledger: ReadonlyArray<Recorded>,
  manifest: MigrationManifest,
): Recorded[] => {
  const top = Math.max(...ledger.map((row) => row.id));
  return [
    ...ledger,
    ...[...manifest.entries]
      .filter(([id]) => id > top)
      .map(([id, entry]) => ({ id, name: entry.name })),
  ];
};

/** The installed official Nightly's tag, from its app bundle; null when there is none (or off macOS). */
const installedNightlyTag = (): string | null => {
  for (const dir of ["/Applications", NodePath.join(NodeOS.homedir(), "Applications")]) {
    const plist = NodePath.join(dir, NIGHTLY_APP, "Contents", "Info.plist");
    if (!NodeFS.existsSync(plist)) continue;
    const result = NodeChildProcess.spawnSync(
      "defaults",
      ["read", plist.replace(/\.plist$/, ""), "CFBundleShortVersionString"],
      { encoding: "utf8" },
    );
    if (result.status === 0) return `v${result.stdout.trim()}`;
  }
  return null;
};

// SQL identifiers, quoted any of SQLite's ways (a backtick may arrive escaped inside a TS template),
// optionally schema-qualified (`main.x`); the table is the last part, never one followed by a dot.
const IDENT = String.raw`(?:"[^"]+"|\\?\x60[^\x60\\]+\\?\x60|\[[^\]]+\]|[A-Za-z_][\w$]*)`;
const QUALIFIED = String.raw`(?:${IDENT}\s*\.\s*)?(${IDENT})(?![\w$]|\s*\.)`;
const unquote = (name: string): string =>
  name
    .replace(/^(?:"|\\?\x60|\[)/, "")
    .replace(/(?:"|\\?\x60|\])$/, "")
    .toLowerCase();
const CREATE_TABLE = String.raw`CREATE\s+(?:TEMP(?:ORARY)?\s+)?(?:VIRTUAL\s+)?TABLE(?:\s+IF\s+NOT\s+EXISTS)?`;
const READS = String.raw`TABLE(?:\s+IF\s+(?:NOT\s+)?EXISTS)?|INTO|FROM|UPDATE|JOIN|ON|REFERENCES|TO`;

/** The tables a source creates or renames to, in SQL only (`CREATE TABLE t (`): the names `tablesIn` accepts. */
export const createdTables = (text: string): string[] => [
  ...[
    ...text.matchAll(
      new RegExp(String.raw`\b${CREATE_TABLE}\s+${QUALIFIED}\s*(?:\(|AS\b|USING\b)`, "gi"),
    ),
  ].map((m) => unquote(m[1] ?? "")),
  ...[
    ...text.matchAll(
      new RegExp(String.raw`\bALTER\s+TABLE\s+${QUALIFIED}\s+RENAME\s+TO\s+${QUALIFIED}`, "gi"),
    ),
  ].map((m) => unquote(m[2] ?? "")),
];
/** The known tables a text names after a SQL keyword: what it creates, alters, indexes, reads or writes. */
export const tablesIn = (text: string, known: ReadonlySet<string>): Set<string> =>
  new Set(
    [...text.matchAll(new RegExp(String.raw`\b(?:${READS})\s+${QUALIFIED}`, "gi"))]
      .map((m) => unquote(m[1] ?? ""))
      .filter((name) => known.has(name)),
  );

/**
 * The fork's tables: the `known` ones (some production `CREATE TABLE` or `RENAME TO` makes them)
 * named after a SQL keyword in `forkSql` (the fork's added production files, and the top-level
 * statements its edits to upstream files sit in), its own `fork_` tables left out. Or why that
 * came out empty: fork code holding a `sql` template that names no known table is read by hand.
 */
export const forkTablesIn = (forkSql: string, known: ReadonlySet<string>): Set<string> | string => {
  const named = [...tablesIn(forkSql, known)].filter((table) => !table.startsWith("fork_"));
  return named.length === 0 && /\bsql\s*(?:`|\.unsafe\s*\()/.test(forkSql)
    ? "the fork's production code holds SQL, yet names no upstream table a production `CREATE TABLE` makes: read the fork's queries by hand against upstream's changes"
    : new Set(named);
};
/** `git grep`'s matching lines: exit 1 is no match; anything else is an error, never an empty answer. */
export const grepHits = (result: {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}): string[] | string =>
  result.status === 0
    ? lines(result.stdout.trimEnd())
    : result.status === 1
      ? []
      : `git grep failed: ${result.stderr.trim() || `exit ${result.status}`}`;

const isTest = (path: string) => /\.test\.tsx?$/.test(path);
/** Code that ships: not a test, and not a script (this one's comments hold SQL-shaped text). */
export const isProduction = (path: string): boolean =>
  /\.tsx?$/.test(path) &&
  !/(?:^|\/)scripts\/|\.test\.tsx?$|(?:^|\/)(?:tests?|__tests__)\//.test(path);

const nodeVersionAt = (ref: string): string =>
  (readJson(repo, ref, "package.json") ?? fail(`package.json missing at ${ref}`)).engines?.node ??
  "unknown";
/** engines.node when it pins one version; null for a range, which this tool does not compare. */
const exactVersion = (engines: string): string | null =>
  /^\d+\.\d+\.\d+$/.test(engines) ? engines : null;

export interface Import {
  /** The module as written; null for a computed `import(x)`. */
  readonly spec: string | null;
  /** The local names an `import … from` / `export … from` clause binds (more than it binds, never fewer). */
  readonly names: ReadonlyArray<string>;
}
/**
 * Every module a source names, by regex: `import`/`export … from`, side-effect imports, `import()`
 * (and `import()` types) and `require()`. Text in comments or strings that looks like one is
 * listed too: this lists more, never fewer.
 */
export const importsOf = (text: string): Import[] => [
  ...[
    ...text.matchAll(
      /\b(?:import|export)\s+(?:type\s+)?([^;"'`]*?)\s*\bfrom\s*["']([^"'\n]+)["']/g,
    ),
  ].map((m) => ({
    spec: m[2] ?? "",
    names: [...(m[1] ?? "").matchAll(/[A-Za-z_$][\w$]*/g)]
      .map((n) => n[0])
      .filter((n) => n !== "type" && n !== "as"),
  })),
  ...[...text.matchAll(/\b(?:import|require)\s*\(?\s*["'`]([^"'`\n]+)["'`]/g)].map((m) => ({
    spec: m[1] ?? "",
    names: [],
  })),
  ...[...text.matchAll(/\bimport\s*\(\s*(?!["'`])/g)].map(() => ({ spec: null, names: [] })),
];
/** Whether the fork's added lines in an upstream file touch an import: its specifier or a name it binds. */
export const touches = (imp: Import, added: ReadonlyArray<string>): boolean => {
  const name =
    imp.names.length === 0
      ? null
      : new RegExp(String.raw`(?<![\w$])(?:${imp.names.map(escapeRegExp).join("|")})(?![\w$])`);
  return added.some(
    (line) => (imp.spec !== null && line.includes(imp.spec)) || (name?.test(line) ?? false),
  );
};

interface PackageJson {
  readonly name?: string;
  readonly exports?: unknown;
  readonly engines?: { readonly node?: string };
  readonly scripts?: Readonly<Record<string, string>>;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}
/** A package.json at a ref, or null when there is none; a malformed one stops the tool, never reads as empty. */
const readJson = (from: Repo, ref: string, path: string): PackageJson | null => {
  const text = from.read(ref, path);
  if (text === null) return null;
  try {
    const json: PackageJson = JSON.parse(text);
    return json;
  } catch (error) {
    return fail(`${path} at ${ref} is not JSON: ${error instanceof Error ? error.message : error}`);
  }
};
/**
 * Each workspace package (pnpm-workspace.yaml's `packages:` globs) that has a `test` script, by
 * name: a package.json script, or a Vite+ task beside it (`run.tasks.test` in its vite.config.ts,
 * where upstream moved most of them by 6683; `vp run --filter <name> test` runs either).
 */
export const testPackages = (from: Repo, ref: string): string[] => {
  // The list's `- <glob>` lines run to the next unindented line; blank and comment lines sit between.
  const yaml = lines(from.read(ref, "pnpm-workspace.yaml") ?? "");
  const globs: string[] = [];
  const start = yaml.findIndex((line) => /^packages:\s*$/.test(line));
  for (const line of start < 0 ? [] : yaml.slice(start + 1)) {
    if (/^\s*(?:#|$)/.test(line)) continue;
    if (!/^\s/.test(line)) break;
    const glob = /^\s+-\s*["']?([^"'\s#]+)/.exec(line)?.[1];
    if (glob !== undefined) globs.push(glob);
  }
  return [...from.files(ref)]
    .filter((path) =>
      globs.some((glob) => NodePath.posix.matchesGlob(path, `${glob}/package.json`)),
    )
    .flatMap((path) => {
      const pkg = readJson(from, ref, path);
      const config = from.read(
        ref,
        NodePath.posix.join(NodePath.posix.dirname(path), "vite.config.ts"),
      );
      // A text match, not a parse: a `test:` object whose first key is `command:`, as a task has it
      // and Vitest's own `test:` options never do.
      const task = config !== null && /^\s+test:\s*\{\s*\n\s*command:/m.test(config);
      return pkg?.name !== undefined && (pkg.scripts?.test !== undefined || task) ? [pkg.name] : [];
    })
    .toSorted();
};
const exportTarget = (value: unknown): string | null =>
  typeof value === "string"
    ? value
    : typeof value === "object" && value !== null
      ? (Object.values(value)
          .map(exportTarget)
          .find((target) => target !== null) ?? null)
      : null;
/** The repo file a specifier lands on, or why not: a package (not the repo's code), or a local specifier that names no file. */
export type Resolved = { readonly path: string } | "package" | "unresolved";
/**
 * File-level resolution against one ref's tree: relative paths, the nearest tsconfig.json's `paths`
 * (`~/*`), and workspace packages through their package.json `exports`. Anything starting `.`, `~`,
 * `#` or `@/` that names no file is unresolved; any other bare name is a package.
 */
export const resolveSpec = (from: Repo, ref: string, file: string, spec: string): Resolved => {
  const files = from.files(ref);
  const bare = spec.replace(/\?.*$/, "");
  const found = (stem: string): Resolved => {
    const plain = NodePath.posix.normalize(stem).replace(/^\.\//, "");
    const noJs = plain.replace(/\.[cm]?js$/, "");
    const path = [
      plain,
      ...["", "/index"].flatMap((dir) => [".ts", ".tsx"].map((ext) => `${noJs}${dir}${ext}`)),
    ].find((candidate) => files.has(candidate));
    return path === undefined ? "unresolved" : { path };
  };
  if (bare.startsWith(".")) return found(NodePath.posix.join(NodePath.posix.dirname(file), bare));
  const [scope = "", name = ""] = bare.split("/");
  const pkgName = scope.startsWith("@") ? `${scope}/${name}` : scope;
  for (const manifest of files) {
    if (
      NodePath.posix.basename(manifest) !== "package.json" ||
      !manifest.includes("/") ||
      manifest.startsWith(".repos/")
    )
      continue;
    const pkg = readJson(from, ref, manifest);
    if (pkg?.name !== pkgName) continue;
    const dir = NodePath.posix.dirname(manifest);
    const sub = `.${bare.slice(pkgName.length)}`;
    const exports = typeof pkg.exports === "object" && pkg.exports !== null ? pkg.exports : {};
    const exact = exportTarget(Object.entries(exports).find(([key]) => key === sub)?.[1]);
    const star = Object.entries(exports)
      .filter(([key]) => key.endsWith("*") && sub.startsWith(key.slice(0, -1)))
      .toSorted(([a], [b]) => b.length - a.length)[0];
    const target =
      exact ??
      (star === undefined
        ? null
        : (exportTarget(star[1])?.replace("*", sub.slice(star[0].length - 1)) ?? null)) ??
      (typeof pkg.exports === "string" && sub === "." ? pkg.exports : null);
    return found(
      NodePath.posix.join(dir, target ?? NodePath.posix.join("src", sub === "." ? "index" : sub)),
    );
  }
  for (let dir = NodePath.posix.dirname(file); ; dir = NodePath.posix.dirname(dir)) {
    const config = from.read(ref, dir === "." ? "tsconfig.json" : `${dir}/tsconfig.json`);
    const paths = /"paths"\s*:\s*\{([^}]*)\}/.exec(config ?? "")?.[1] ?? "";
    for (const [, key = "", value = ""] of paths.matchAll(/"([^"]+)"\s*:\s*\[\s*"([^"]+)"/g)) {
      const prefix = key.replace(/\*$/, "");
      if (key.endsWith("*") ? bare.startsWith(prefix) : bare === key)
        return found(NodePath.posix.join(dir, value.replace("*", bare.slice(prefix.length))));
    }
    if (config !== null || dir === ".") break;
  }
  return /^(?:[~#]|@\/)/.test(bare) ? "unresolved" : "package";
};

export interface Change {
  /** A, M, D, R or T: `git diff --name-status`'s first letter. */
  readonly status: string;
  readonly path: string;
  /** The new path of a rename. */
  readonly to: string | null;
}
export const parseNameStatus = (text: string): Change[] =>
  lines(text).map((line) => {
    const [status = "", path = "", to = null] = line.split("\t");
    return { status: status.charAt(0), path, to };
  });
/** What upstream did to a file, in words. */
const changeText = (change: Change): string =>
  change.status === "D"
    ? "deleted"
    : change.status === "R"
      ? `moved to \`${change.to}\``
      : change.status === "A"
        ? "added"
        : "changed";
/**
 * The upstream files the fork changes that upstream also changed: `hot` ones both sides edited
 * (a conflict to resolve by seam), and `flags` for a file one side moved or deleted, or both added.
 */
export const upstreamFileFates = (
  fork: ReadonlyArray<Change>,
  upstream: ReadonlyArray<Change>,
): { hot: string[]; flags: string[] } => {
  const byPath = new Map(upstream.map((change) => [change.path, change]));
  const upstreamAdds = new Set(
    upstream.filter((c) => c.status === "A" || c.status === "R").map((c) => c.to ?? c.path),
  );
  const hot: string[] = [];
  const flags: string[] = [];
  for (const mine of fork) {
    const added = mine.status === "A" || mine.status === "R" ? (mine.to ?? mine.path) : null;
    if (added !== null && upstreamAdds.has(added))
      flags.push(
        `the fork and upstream both add \`${added}\`: the merge stops on an add/add conflict there; merge the two or move the fork's file (FORK.md step 4).`,
      );
    if (mine.status === "A") continue;
    const theirs = byPath.get(mine.path);
    if (theirs === undefined || theirs.status === "A") continue;
    const what = `has ${changeText(mine)}`;
    if (theirs.status === "R")
      flags.push(
        `\`${mine.path}\`, which the fork ${what}, moved upstream to \`${theirs.to}\`: re-apply the fork's change there (FORK.md step 4).`,
      );
    else if (theirs.status === "D")
      flags.push(
        `\`${mine.path}\`, which the fork ${what}, was deleted upstream: re-apply the fork's change where upstream moved that code (FORK.md step 4).`,
      );
    else if (mine.status === "D")
      flags.push(
        `the fork deletes \`${mine.path}\`, which upstream changed: confirm the deletion still holds.`,
      );
    else if (mine.status === "R")
      flags.push(
        `the fork moves \`${mine.path}\` to \`${mine.to}\`, and upstream changed it: check that the merge carried upstream's change into the moved file.`,
      );
    else hot.push(mine.path);
  }
  return { hot, flags };
};

/**
 * `DIFF` with each hunk widened to its enclosing top-level statement (git's function context: up to
 * the previous line that starts in column 0), so an edited line inside a query brings the query's
 * table names with it.
 */
export const WIDE = [...DIFF, "-W"];
const added = (body: ReadonlyArray<string>): string[] =>
  body.filter((line) => line.startsWith("+")).map((line) => line.slice(1));

// Lint tools whose own rules can change under a version bump: shadcn's (a jsPlugin) and vite-plus's
// built-in oxlint rules.
const LINT_TOOLS = ["@shadcn/lint", "vite-plus"];
/** Where upstream pins each lint tool: root package.json's own entry and pnpm-workspace.yaml's catalog. */
const lintToolVersions = (pkg: PackageJson | null, workspace: string): Map<string, string> => {
  const versions = new Map<string, string>();
  for (const tool of LINT_TOOLS) {
    const declared = pkg?.devDependencies?.[tool] ?? pkg?.dependencies?.[tool];
    if (declared !== undefined) versions.set(`package.json ${tool}`, declared);
  }
  const catalog = /^catalog:\n((?:[ \t].*\n?|\n)*)/m.exec(workspace)?.[1] ?? "";
  for (const m of catalog.matchAll(/^[ \t]+"?([^"\s:]+)"?:[ \t]*"?([^"\s#]+)"?/gm))
    if (LINT_TOOLS.includes(m[1] ?? ""))
      versions.set(`pnpm-workspace.yaml catalog ${m[1]}`, m[2] ?? "");
  return versions;
};
export interface LintInputs {
  readonly pkg: PackageJson | null;
  readonly workspace: string;
}
const RECHECK = "verify's check:changed lints the fork's files against it";
/**
 * Lint changes that can fail fork code the old rules let through: a rule source or a lint tool's
 * version; and a lint tool whose version at the target this cannot find, or finds only as `catalog:`.
 */
export const lintFlags = (
  upstream: ReadonlyArray<Change>,
  base: LintInputs,
  target: LintInputs,
): string[] => {
  const before = lintToolVersions(base.pkg, base.workspace);
  const after = lintToolVersions(target.pkg, target.workspace);
  // A tool this cannot find at the target gets one item, not also an `→ absent` line that reads as
  // upstream having dropped it.
  const unfound = LINT_TOOLS.filter((tool) =>
    [...after]
      .filter(([key]) => key.endsWith(` ${tool}`))
      .every(([, version]) => version.startsWith("catalog:")),
  );
  return [
    ...upstream
      .filter((c) => (c.to ?? c.path).startsWith(LINT_PLUGIN_DIR) && !isTest(c.path))
      .map(
        (c) =>
          `lint rule source \`${c.path}\` ${c.status === "A" ? "is new" : changeText(c)} upstream: ${RECHECK}; FORK.md "Translation" says how the fork answers rules it cannot follow.`,
      ),
    ...[...new Set([...before.keys(), ...after.keys()])]
      .filter(
        (key) =>
          before.get(key) !== after.get(key) && !unfound.some((tool) => key.endsWith(` ${tool}`)),
      )
      .map(
        (key) =>
          `${key} ${before.get(key) ?? "absent"} → ${after.get(key) ?? "absent"} upstream: new lint rules possible; ${RECHECK}.`,
      ),
    ...unfound.map(
      (tool) =>
        `${tool}'s version at the target is not in package.json or pnpm-workspace.yaml's \`catalog:\` as this reads them, so a change to it is not listed: read where upstream pins it now; ${RECHECK}.`,
    ),
  ];
};

/** Whether an upstream commit may be upstream's own version of a fork feature: its subject and a path agree. */
export const overlapsFork = (
  subject: string,
  paths: ReadonlyArray<string>,
  forkPaths: ReadonlySet<string>,
): boolean =>
  FEATURE_WORDS.test(subject.replace(ISSUE_TRACKER, "")) &&
  paths.some((path) => forkPaths.has(path) || FEATURE_PATH.test(path.replace(ISSUE_TRACKER, "")));

/** One tag's release notes in full, or the gh error as a flag: a failed call is not a missing release. */
export const releaseNote = (
  tag: string,
  result: { readonly status: number | null; readonly stdout: string; readonly stderr: string },
): { say: string } | { flag: string } => {
  if (result.status !== 0)
    return { flag: `\`gh release view ${tag}\` failed: ${result.stderr.trim() || "no output"}` };
  const body = result.stdout.trim();
  return { say: `### ${tag}\n\n${body === "" ? "(no notes)" : body}` };
};

/** Upstream's changes under the migrations folder no manifest line names: edited migrations, helpers, unwired files. */
export const otherMigrationChanges = (
  upstream: ReadonlyArray<Change>,
  base: MigrationManifest,
  target: MigrationManifest,
): Change[] => {
  const named = new Set(
    [...target.entries]
      .filter(([id, entry]) => !same(entry, base.entries.get(id)))
      .map(([, entry]) => migrationPath(entry)),
  );
  return upstream.filter(
    (c) =>
      (c.to ?? c.path).startsWith(MIGRATIONS_DIR) && !isTest(c.path) && !named.has(c.to ?? c.path),
  );
};

export const plan = (
  args: Pick<Args, "target" | "base" | "head" | "nightly" | "notes" | "db">,
): string => {
  const head = args.head ?? "HEAD";
  const base = args.base ?? baseTagOf(head);
  if (!NIGHTLY_TAG.test(base) || gitTry("merge-base", "--is-ancestor", base, head) === null)
    fail(`--base ${base} is not an upstream Nightly tag below ${head}`);
  const installed = args.nightly === null ? installedNightlyTag() : args.nightly;
  const nightly = installed === "none" ? null : installed;
  const target =
    args.target ??
    nightly ??
    fail("no installed Nightly to target; pass --target <tag> (FORK.md step 1)");
  if (args.target === null)
    console.error(`upstream-sync: targeting the installed Nightly, ${target}`);
  const targetSha = requireTarget(target, base);

  const report: string[] = [];
  let items = 0;
  const say = (line = "") => report.push(line);
  // A thing to read or do; everything else is context for it.
  const item = (line: string) => {
    items += 1;
    say(`- [ ] ${line}`);
  };

  const commits = lines(gitLog("--format=%h %s", `${base}..${target}`));
  say(`# Upstream sync plan: ${base} → ${target}`);
  say();
  say(
    `Fork head: \`${git("rev-parse", "--short", head)}\` on ${base}, ${lines(git("rev-list", "--no-merges", `${base}..${head}`)).length} fork commits. Upstream commits in range: ${commits.length}. Every \`[ ]\` line is something to read or do; this report judges nothing safe. What verify checks after the merge is FORK.md step 5.`,
  );

  // Node: FORK.md step 2 runs git and vp under the target's engines.node.
  say("\n## Node");
  const nodeBase = nodeVersionAt(base);
  const nodeTarget = nodeVersionAt(target);
  const exactTarget = exactVersion(nodeTarget);
  if (exactTarget === null)
    item(
      `engines.node at ${target} is \`${nodeTarget}\`, not one version: merge and verify compare exact versions only and refuse it; pick a Node that satisfies it and run FORK.md's steps by hand.`,
    );
  else if (nodeBase === nodeTarget) say(`- unchanged: ${nodeTarget}`);
  else
    item(
      `engines.node ${nodeBase} → ${nodeTarget}: \`mise install node@${nodeTarget}\`, then run git and vp through \`mise exec node@${nodeTarget} --\`.`,
    );

  const forkChanges = parseNameStatus(git("diff", "--name-status", "-M", base, head));
  const upstreamChanges = parseNameStatus(git("diff", "--name-status", "-M", base, target));
  const upstreamByPath = new Map(upstreamChanges.map((change) => [change.path, change]));
  const forkOwned = new Set(
    forkChanges
      .filter((change) => change.status === "A" || change.status === "R")
      .map((change) => change.to ?? change.path),
  );
  const forkEdits = diffBodies(git(...WIDE, "--diff-filter=MT", base, head));

  // Migrations: read every one the target adds or changes (FORK.md rules 1 to 3).
  say("\n## Migrations");
  const manifestBase = manifestAt(base);
  const manifestTarget = manifestAt(target);
  say(
    `- upstream migration head: ${headOf(manifestBase) ?? "unknown"} → ${headOf(manifestTarget) ?? "unknown"}`,
  );
  for (const [ref, manifest] of [
    [base, manifestBase],
    [target, manifestTarget],
  ] as const)
    if (manifest.unreadable.length > 0)
      item(
        `${ref}'s \`${MIGRATIONS_FILE}\` has manifest lines this tool cannot read (${someOf(manifest.unreadable)}): read the manifest by hand; the lists below may miss entries.`,
      );
  const entries = manifestChanges(manifestBase, manifestTarget);
  for (const entry of entries.added) item(`new migration ${entry}: read it.`);
  for (const entry of entries.removed)
    item(`upstream's manifest no longer has migration ${entry}: read why.`);
  for (const entry of entries.changed)
    item(`upstream's manifest changed migration ${entry}: read why.`);
  for (const change of otherMigrationChanges(upstreamChanges, manifestBase, manifestTarget))
    item(`\`${change.path}\` ${changeText(change)} upstream: read it.`);

  say("\n## Upstream queries on the fork's tables");
  const known = new Set<string>();
  for (const ref of [head, target]) {
    const hits = grepHits(
      gitRun(
        "grep",
        "-l",
        "-i",
        "-E",
        "create +(temp(orary)? +)?(virtual +)?table|rename +to",
        ref,
        "--",
        "*.ts",
        ":!.repos",
      ),
    );
    if (typeof hits === "string")
      fail(`${hits} (listing the tables production code creates at ${ref})`);
    for (const hit of hits) {
      const path = hit.slice(ref.length + 1);
      if (isProduction(path))
        for (const name of createdTables(repo.read(ref, path) ?? "")) known.add(name);
    }
  }
  const forkSql = [
    ...[...forkOwned].filter(isProduction).map((path) => repo.read(head, path) ?? ""),
    ...[...forkEdits].filter(([path]) => isProduction(path)).map(([, body]) => body.join("\n")),
  ].join("\n");
  const found = forkTablesIn(forkSql, known);
  const forkTables = typeof found === "string" ? new Set<string>() : found;
  if (typeof found === "string") item(`${found}.`);
  else
    say(
      `- the fork's tables: ${forkTables.size === 0 ? "none" : [...forkTables].toSorted().join(", ")} (\`forkTablesIn\` says how they are found)`,
    );
  const upstreamEdits = diffBodies(
    git(...WIDE, "--diff-filter=AMD", base, target, "--", "*.ts", "*.tsx", ":!.repos"),
  );
  let queried = 0;
  for (const [path, body] of upstreamEdits) {
    if (!isProduction(path) || path.startsWith(MIGRATIONS_DIR) || path === MIGRATIONS_FILE)
      continue;
    const tables = [...tablesIn(body.join("\n"), forkTables)].toSorted();
    if (tables.length === 0) continue;
    queried += 1;
    item(
      `\`${path}\`: upstream's change sits in statements that name ${tables.join(", ")}; read it beside the fork's queries on them.`,
    );
  }
  if (queried === 0) say("- no upstream change outside migrations names one of them");

  say("\n## ~/.t3's migration ledger");
  const live = liveDbOf(repo.read(target, CONFIG_FILE) ?? "");
  const dbFile = live.file ?? LIVE_DB_FILE;
  if (live.dirs === null || !live.dirs.includes(LIVE_DB_DIR))
    item(
      `\`${CONFIG_FILE}\` at ${target} ${live.dirs === null ? "no longer names its state folder as `stateDir = join(…)`" : `joins its state folder from ${live.dirs.map((dir) => `"${dir}"`).join(", ")}, not "${LIVE_DB_DIR}"`}: read where the target keeps ~/.t3's database; this reads \`~/.t3/${LIVE_DB_DIR}\`.`,
    );
  if (live.file !== LIVE_DB_FILE)
    item(
      `\`${CONFIG_FILE}\` at ${target} ${live.file === null ? 'no longer names its database as `dbPath = join(stateDir, "…")`' : `opens \`${live.file}\`, not \`${LIVE_DB_FILE}\``}: read how the target finds ~/.t3's database; this reads \`${dbFile}\`.`,
    );
  const dbPath = args.db ?? NodePath.join(NodeOS.homedir(), ".t3", LIVE_DB_DIR, dbFile);
  const ledger = ledgerRows(dbPath);
  const builds = [
    [`the target ${target}`, manifestTarget],
    [`the base ${base}`, manifestBase],
  ] as const;
  let nightlyManifest: MigrationManifest | null = null;
  if (installed === "none") say("- the installed Nightly: none (`--nightly none`)");
  else if (nightly === null)
    item(
      `no Nightly app in /Applications or ~/Applications (this reads macOS app bundles only): pass --nightly <tag> with the build this machine falls back to, or install the Nightly of ${target} (FORK.md step 1).`,
    );
  else if (!NIGHTLY_TAG.test(nightly) || !isFetchedTag(nightly))
    item(
      `the installed Nightly ${nightly} is not a fetched Nightly tag, so its manifest is unread: git fetch upstream tag ${nightly} --no-tags, then rerun.`,
    );
  else {
    nightlyManifest = manifestAt(nightly);
    if (commitOf(nightly) !== targetSha)
      item(`the target ${target} is not the installed Nightly ${nightly} (FORK.md step 1).`);
  }
  if (typeof ledger === "string")
    item(
      `\`${dbPath}\` is unreadable (${ledger}): read its \`effect_sql_migrations\` with \`sqlite3 -readonly\` before running any build on it.`,
    );
  else {
    say(
      `- \`${dbPath}\` has run upstream migrations to ${Math.max(...ledger.map((row) => row.id))} (read read-only)`,
    );
    for (const [label, manifest] of builds) {
      const facts = ledgerFacts(manifest, ledger);
      if (facts.length === 0)
        say(
          `- ${label}: every recorded id is in its manifest under the same name (head ${headOf(manifest) ?? "unknown"})`,
        );
      else
        item(
          `${label}: ${facts.join("; ")}. Read what its \`${MIGRATIONS_FILE}\` does at startup with these (FORK.md step 1).`,
        );
    }
    // The Nightly falls back to the database the fork at the target leaves, not today's.
    if (nightlyManifest !== null) {
      const after = ledgerFacts(nightlyManifest, ledgerAfter(ledger, manifestTarget));
      if (after.length > 0)
        item(
          `once the fork runs ${target}'s migrations, the installed Nightly ${nightly}: ${after.join("; ")}. Read what its \`${MIGRATIONS_FILE}\` does at startup with these before falling back to it (FORK.md step 1).`,
        );
      else
        say(
          `- once the fork runs ${target}'s migrations, the installed Nightly ${nightly} knows every recorded id under the same name`,
        );
    }
  }

  say("\n## Upstream files the fork changes");
  const fates = upstreamFileFates(forkChanges, upstreamChanges);
  const forkDoc = repo.read(head, "FORK.md") ?? "";
  say(
    `- the fork changes ${forkChanges.filter((c) => c.status !== "A").length} upstream files; upstream also changed ${fates.hot.length} of them in this range`,
  );
  for (const line of fates.flags) item(line);
  for (const path of fates.hot) {
    const [plus = "?", minus = "?"] = git(
      "diff",
      "--numstat",
      "--no-renames",
      base,
      target,
      "--",
      path,
    ).split("\t");
    const at = seamLines(forkDoc, path);
    item(
      `\`${path}\` (+${plus} −${minus} upstream): ${at.length > 0 ? `re-apply its seam, FORK.md:${at.join(",")}` : "FORK.md does not name this path: keep both sides, then add its seam to FORK.md"}.`,
    );
  }

  say("\n## Upstream files fork code imports");
  const isTool = (path: string) => path.startsWith("scripts/fork/");
  const importers: Array<readonly [string, Import]> = [
    ...[...forkOwned]
      .filter((path) => /\.tsx?$/.test(path) && !isTool(path))
      .flatMap((path) => importsOf(repo.read(head, path) ?? "").map((imp) => [path, imp] as const)),
    ...[...forkEdits]
      .filter(([path]) => /\.tsx?$/.test(path) && !isTool(path))
      .flatMap(([path, body]) =>
        importsOf(repo.read(head, path) ?? "")
          .filter((imp) => touches(imp, added(body)))
          .map((imp) => [path, imp] as const),
      ),
  ];
  // One line per upstream-changed file, naming every fork file that imports it: each change is read once.
  const importedBy = new Map<string, Set<string>>();
  const unresolved = new Set<string>();
  for (const [file, imp] of importers) {
    const resolved = imp.spec === null ? "unresolved" : resolveSpec(repo, head, file, imp.spec);
    if (resolved === "unresolved")
      unresolved.add(
        imp.spec === null
          ? `\`${file}\` has a computed \`import()\`: read what it loads.`
          : `\`${file}\` imports \`${imp.spec}\`, which names no file at ${head}: read what it loads.`,
      );
    else if (resolved !== "package" && !forkOwned.has(resolved.path))
      importedBy.set(resolved.path, (importedBy.get(resolved.path) ?? new Set()).add(file));
  }
  let imported = 0;
  for (const [path, files] of [...importedBy].toSorted(([a], [b]) => a.localeCompare(b))) {
    const change = upstreamByPath.get(path);
    if (change === undefined) continue;
    imported += 1;
    item(
      `\`${path}\` ${changeText(change)} upstream; fork code imports it in ${[...files].map((file) => `\`${file}\``).join(", ")}: read upstream's change against what those files use from it.`,
    );
  }
  for (const line of unresolved) item(line);
  say(
    `- ${imported} upstream-changed file(s) imported by the fork's own files, or by upstream files where the fork's added lines use an import's name or specifier; packages are left to the typecheck, and a barrel (\`export * from\`) is listed only when the barrel itself changed`,
  );

  // Tooling: rules that fail fork code the old ones let through (the i18n rule arrived this way).
  say("\n## Lint rules and tooling");
  const lintAt = (ref: string): LintInputs => ({
    pkg: readJson(repo, ref, "package.json"),
    workspace: repo.read(ref, "pnpm-workspace.yaml") ?? "",
  });
  const lint = lintFlags(upstreamChanges, lintAt(base), lintAt(target));
  if (lint.length === 0)
    say(
      `- no file under ${LINT_PLUGIN_DIR} and no version of ${LINT_TOOLS.join(" or ")} changed upstream`,
    );
  for (const line of lint) item(line);

  // Native versions of fork features (FORK.md step 4: stop and ask the owner).
  say("\n## Upstream commits that may overlap fork features");
  const forkPaths = new Set(forkChanges.map((change) => change.to ?? change.path));
  let overlaps = 0;
  for (const entry of gitLog("--format=%x00%h %s", "--name-only", `${base}..${target}`)
    .split("\0")
    .slice(1)) {
    const [line = "", ...paths] = lines(entry.trim());
    if (!overlapsFork(line.slice(line.indexOf(" ") + 1), paths, forkPaths)) continue;
    overlaps += 1;
    item(
      `\`${line}\`: read it; if upstream shipped its own version of a fork feature, ask the owner before merging.`,
    );
  }
  if (overlaps === 0) say("- none whose subject and paths both name a fork feature");

  if (args.notes) {
    say("\n## Release notes");
    const tags = lines(git("tag", "-l", "v*-nightly.*", "--sort=creatordate")).filter(
      (tag) => buildNumber(tag) > buildNumber(base) && buildNumber(tag) <= buildNumber(target),
    );
    for (const tag of tags) {
      const note = releaseNote(
        tag,
        NodeChildProcess.spawnSync(
          "gh",
          ["release", "view", tag, "-R", UPSTREAM_REPO, "--json", "body", "-q", ".body"],
          { encoding: "utf8" },
        ),
      );
      if ("flag" in note) item(note.flag);
      else say(note.say);
    }
  }

  say("\n## Next");
  say(
    `- \`node scripts/fork/upstream-sync.ts preview --target ${target}\`: the files the merge will stop on.`,
  );
  say(
    `- \`node scripts/fork/upstream-sync.ts merge --target ${target}\` (under node ${exactTarget ?? nodeTarget}), resolve conflicts by FORK.md step 4, then \`… verify --target ${target}\`.`,
  );
  say(`\n${items} item(s) to read or do.`);
  return report.join("\n");
};

const requireNode = (target: string): void => {
  const engines = nodeVersionAt(target);
  const wanted =
    exactVersion(engines) ??
    fail(
      `${target}'s engines.node is \`${engines}\`, not one version; this tool compares exact versions only: run FORK.md's steps by hand under a Node that satisfies it`,
    );
  if (process.version.replace(/^v/, "") !== wanted)
    fail(
      `run this under the target's Node: mise install node@${wanted} && mise exec node@${wanted} -- node ${import.meta.filename} …`,
    );
};
/** Runs git with its output shown. Its hooks find this validated Node. */
const spawnGit = (args: string[]): number | null =>
  NodeChildProcess.spawnSync("git", args, { cwd: ROOT_DIR, stdio: "inherit", env: nodeEnv() })
    .status;
/** The same, its output read too: in English, whatever the user's language, and shown once it ends. */
const spawnGitRead = (
  args: string[],
): { readonly status: number | null; readonly said: string } => {
  const { status, stdout, stderr } = NodeChildProcess.spawnSync("git", args, {
    cwd: ROOT_DIR,
    encoding: "utf8",
    env: { ...nodeEnv(), LC_ALL: "C" },
    maxBuffer: 256 * 1024 * 1024,
  });
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  return { status, said: `${stdout}\n${stderr}` };
};
const rebasing = (): boolean =>
  ["rebase-merge", "rebase-apply"].some((name) =>
    NodeFS.existsSync(git("rev-parse", "--path-format=absolute", "--git-path", name)),
  );
const isDirty = (): boolean => statusNow().length > 0;

// An explicit refspec: `git fetch origin fork/main` updates origin/fork/main only when the remote's
// configured fetch refspec covers it, and a narrowed one leaves it stale.
const FETCH_ORIGIN = ["fetch", "origin", "+refs/heads/fork/main:refs/remotes/origin/fork/main"];
const fetchOrigin = (): void => {
  if (spawnGit(FETCH_ORIGIN) !== 0)
    fail("could not fetch origin's fork/main, so commits pushed from another machine are unknown");
};
const forkDocAt = (ref: string): string => gitTry("show", `${ref}:FORK.md`) ?? "";
/** Read-only: how a merge of `--target` (upstream/main) into `--head` (fork/main) would go right now. */
const preview = async (args: Args): Promise<void> => {
  const ours = args.head ?? "fork/main";
  const theirs = args.target ?? "upstream/main";
  for (const ref of [ours, theirs])
    if (gitTry("rev-parse", "--verify", "--quiet", `${ref}^{commit}`) === null)
      fail(`no commit ${ref} here: fetch it first`);
  console.log(
    await withDrivers(async (drivers) =>
      previewReport(
        { ours, theirs, commits: Number(git("rev-list", "--count", `${ours}..${theirs}`)) },
        await conflictsOf(ours, theirs, drivers),
        forkDocAt(ours),
        drivers.without,
      ),
    ),
  );
};

// rerere fills in a conflict it has seen resolved, but never stages it: a person reads each.
const RERERE = ["-c", "rerere.enabled=true", "-c", "rerere.autoupdate=false"];
const merge = async (args: Args): Promise<void> => {
  const target = args.target ?? fail("merge needs --target <tag>; read plan's report first");
  const targetSha = requireTarget(target, baseTagOf("fork/main"));
  requireNode(target);
  fetchOrigin();
  const refusal = mergeRefusal({
    rebasing: rebasing(),
    merging: gitStateExists("MERGE_HEAD"),
    dirty: isDirty(),
    branch: gitTry("symbolic-ref", "--short", "HEAD") ?? "(detached)",
    hasOrigin:
      gitTry("merge-base", "--is-ancestor", "refs/remotes/origin/fork/main", "fork/main") !== null,
  });
  if (refusal !== null) fail(refusal);
  const before = git("rev-parse", "fork/main");
  const doc = forkDocAt(before);
  const docFile = NodePath.join(ROOT_DIR, "FORK.md");
  const moved =
    withBase(NodeFS.readFileSync(docFile, "utf8"), target, lastMigrationAt(target)) ??
    fail(
      'FORK.md has no line "Today that is `<tag>`, whose last upstream migration is <n>" for the merge to move: put it back first',
    );
  let said = "";
  let written: ReadonlyArray<string> = [];
  const stopped = await withDrivers(async (drivers) => {
    const { solved, left } = await conflictsOf(before, targetSha, drivers);
    // In a file it stopped on, it wrote all but the marks.
    if (drivers.mergiraf !== null)
      written = [...solved, ...left].filter((path) => /\.[cm]?tsx?$/.test(path));
    const merging = spawnGitRead([
      ...RERERE,
      ...(drivers.mergiraf?.options ?? drivers.plain),
      "merge",
      "--no-ff",
      "--no-commit",
      "-m",
      mergeSubject(target),
      targetSha,
    ]);
    said = merging.said;
    if (drivers.without !== null) console.log(`\n${drivers.without}.`);
    if (solved.length > 0)
      console.log(
        `\nMerged by mergiraf alone, where git would have stopped or merged otherwise; read each:\n${solved.map((path) => `  ${withSeam(doc, path)}`).join("\n")}`,
      );
    if (!gitStateExists("MERGE_HEAD")) return true;
    // In the merge commit, so that FORK.md is right at each commit (ownDocument.test.ts reads the line).
    NodeFS.writeFileSync(docFile, moved);
    git("add", "FORK.md");
    return merging.status !== 0 || spawnGit(COMMIT_MERGE) !== 0;
  });
  const check =
    written.length === 0
      ? ""
      : `then \`vp run check --no-fmt ${written.map((path) => `'${path}'`).join(" ")}\` (mergiraf wrote ${written.length === 1 ? "this" : "these"}, and can lose an import without a conflict: 7058's useQueuedRunEdit.ts), `;
  const next = `Then: vp i, ${check}\`vp test list --filesOnly\` (it writes ${GENERATED.join(", ")} again: commit that), the fixes the merge needs as commits of their own, and node scripts/fork/upstream-sync.ts verify --target ${target}`;
  if (stopped) {
    const unmerged = unmergedFiles(
      said,
      ["fork/main", "their common base", target],
      () => spawnGitRead([...RERERE, "rerere"]).said,
    );
    console.error(
      `\n${mergeStopped({
        merging: gitStateExists("MERGE_HEAD"),
        unmerged,
        before,
        doc,
      }).join("\n")}\n${next}`,
    );
    process.exit(1);
  }
  console.log(
    `\nMerged ${target}. ${next}\nTo undo it while it is not pushed: git reset --hard ${before} (it also drops every commit made since).`,
  );
};

/** The fork's replayed conflicts at HEAD (null: they could not be), and why they do not pass (null: they do). */
const replayHead = async (): Promise<
  | { readonly report: string; readonly problem: string | null }
  | { readonly report: null; readonly problem: string }
> => {
  const base = baseTagOf("HEAD");
  const missing = CEILING.against.filter((tag) => !isFetchedTag(tag));
  // A tag that is not here cannot be merged, and a shorter list would read as fewer conflicts.
  if (missing.length > 0)
    return {
      report: null,
      problem: `the replay needs tags this clone lacks: git fetch upstream --no-tags ${missing.map((tag) => `tag ${tag}`).join(" ")}`,
    };
  const runs = await withDrivers((drivers) =>
    replay(git("rev-parse", "HEAD"), commitOf(base), CEILING.against, drivers),
  );
  return { report: replayReport(runs, base), problem: replayProblem(runs, base) };
};
const surface = async (args: Args): Promise<void> => {
  const base = baseTagOf("HEAD");
  console.log(`${editsReport(surfaceAt(commitOf(base), "HEAD"), base)}\n`);
  const { report, problem } = await replayHead();
  if (report === null) return fail(problem);
  console.log(report);
  if (problem !== null) console.log(`\n${problem}`);
  if (args.check && problem !== null) process.exit(1);
};

const verify = async (args: Args): Promise<void> => {
  const target = args.target ?? fail("verify needs --target <tag>, the tag merge brought in");
  const wanted =
    args.head === null
      ? null
      : (gitTry("rev-parse", "--verify", "--quiet", `${args.head}^{commit}`) ??
        fail(`no commit ${args.head} here`));
  fetchOrigin();
  const refusal = verifyRefusal({
    rebasing: rebasing(),
    merging: gitStateExists("MERGE_HEAD"),
    dirty: isDirty(),
    head: git("rev-parse", "HEAD"),
    wanted,
    lacks: ["refs/heads/fork/main", "refs/remotes/origin/fork/main"]
      // A clone need not have a fork/main of its own.
      .filter((ref) => gitTry("rev-parse", "--verify", "--quiet", ref) !== null)
      .filter((ref) => git("rev-list", "--count", `HEAD..${ref}`) !== "0")
      .map((ref) => ref.replace(/^refs\/(?:heads|remotes)\//, "")),
  });
  if (refusal !== null) fail(refusal);
  if (!isFetchedTag(target))
    fail(`tag ${target} is not fetched here: is it the tag merge brought in?`);
  const merged =
    mergeOf(commitOf(target)) ??
    fail(`the commit checked out holds no merge of ${target}: run merge --target ${target} first`);
  const targetSha = requireTarget(target, baseTagOf(`${merged}^1`));
  requireNode(target);
  const packages = testPackages(repo, "HEAD");
  if (packages.length === 0)
    fail("found no workspace package with a test script (pnpm-workspace.yaml's packages at HEAD)");
  const passed = await verifyMerge({
    target,
    targetSha,
    build: buildNumber(target),
    merged,
    packages,
    dropped: args.dropped,
    resume: args.resume,
    replayProblem: async () => (await replayHead()).problem,
  });
  if (!passed) process.exit(1);
};

const main = async (): Promise<void> => {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "plan") console.log(plan(args));
  else if (args.command === "surface") await surface(args);
  else if (args.command === "preview") await preview(args);
  else if (args.command === "merge") await merge(args);
  else await verify(args);
};

if (import.meta.main) await main();
