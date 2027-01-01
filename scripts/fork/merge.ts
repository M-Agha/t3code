// oxlint-disable effecttsgo/node-builtin-import -- A one-shot fork tool; synchronous Node APIs keep it small.
// How an upstream merge into the fork goes: which files conflict, which of them mergiraf solves alone,
// and what to say when it stops. `preview`, `merge` and `verify` in upstream-sync.ts ask it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { git, ROOT_DIR, seamLines } from "./git.ts";

/**
 * Files a generator writes whole. A merge keeps the fork's copy, conflict or not, since neither side's
 * lines are right for both sides' sources; `verify` has each written again and compares.
 */
export const GENERATED = ["apps/web/src/routeTree.gen.ts"];
// mergiraf merges by syntax, for the languages it knows: 0.20 has no CSS, and reads JSONC when told
// it is JSON (it keeps the comments). Everything else goes to git's own merge.
const MERGIRAF_ATTRIBUTES = [
  "*.ts merge=mergiraf",
  "*.tsx merge=mergiraf",
  "*.json merge=mergiraf",
  "*.jsonc merge=mergiraf mergiraf.language=json",
  "*.md merge=mergiraf",
];

export interface Drivers {
  /** `git -c …` options for git's own merge, but for `GENERATED`. */
  readonly plain: ReadonlyArray<string>;
  /** Null when mergiraf cannot be used: a driver that fails leaves the fork's side whole, as a conflict. */
  readonly mergiraf: Mergiraf | null;
  /** Why git's own merge runs in its place; null when mergiraf runs. */
  readonly without: string | null;
}
interface Mergiraf {
  /** `git -c …` options that make it the merge driver of one git call, but for `GENERATED`. */
  readonly options: ReadonlyArray<string>;
  /** The same for a trial, which leaves none of the attempts `mergiraf review` reads behind. */
  readonly trialOptions: ReadonlyArray<string>;
}
/**
 * What a working mergiraf does with two small files both sides changed: it merges the imports, which
 * git cannot, and leaves the constant in conflict, with git's marks.
 */
const KNOWN_CONFLICT = [
  {
    path: "known-left.ts",
    sides: ["const a = 1;\n", "const a = 2;\n", "const a = 3;\n"],
    answer: /^<{7} [^]*\nconst a = 2;\n[^]*={7}\nconst a = 3;\n>{7} .*\n$/,
  },
  {
    path: "known-solved.ts",
    sides: [
      'import { a } from "m";\n',
      'import { a, b } from "m";\n',
      'import { a, c } from "m";\n',
    ],
    answer: /^import \{ a, (?:b, c|c, b) \} from "m";\n$/,
  },
] as const;
/**
 * What is wrong with mergiraf's answers to `KNOWN_CONFLICT`, through the very driver line a merge
 * uses, in a repository of its own at `dir`; null when they are right. A flag it no longer takes, or
 * a crash, otherwise reads as a conflict in every file, each left with the fork's side whole.
 */
const wrongAnswer = (dir: string, options: ReadonlyArray<string>): string | null => {
  const run = (args: ReadonlyArray<string>, input = "") =>
    NodeChildProcess.spawnSync("git", args, { cwd: dir, encoding: "utf8", input });
  NodeFS.mkdirSync(dir);
  run(["init", "-q", "--bare"]);
  const trees = [0, 1, 2].map((side) => {
    const entries = KNOWN_CONFLICT.map(
      ({ path, sides }) =>
        `100644 blob ${run(["hash-object", "-w", "--stdin"], sides[side]).stdout.trim()}\t${path}\n`,
    );
    return run(["mktree"], entries.join("")).stdout.trim();
  });
  const merged = run([
    ...options,
    "merge-tree",
    "--write-tree",
    "--no-messages",
    `--merge-base=${trees[0]}`,
    ...trees.slice(1),
  ]);
  const tree = merged.stdout.split("\n")[0] ?? "";
  const wrong = KNOWN_CONFLICT.filter(
    ({ path, answer }) => !answer.test(run(["cat-file", "blob", `${tree}:${path}`]).stdout),
  );
  return wrong.length === 0
    ? null
    : `gives a wrong answer to a conflict it should know (${merged.stderr.trim().split("\n")[0] || `exit ${merged.status}`})`;
};
/**
 * Runs `body` with the merge drivers of the git calls that take their options. No git config changes.
 * `core.attributesFile` names one file, so a user's own is not read in those calls; the repo's
 * .gitattributes is.
 */
export const withDrivers = async <A>(body: (drivers: Drivers) => Promise<A>): Promise<A> => {
  const bin = process.env.MERGIRAF ?? "mergiraf";
  const probe = NodeChildProcess.spawnSync(bin, ["--version"], { encoding: "utf8" });
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-merge-"));
  try {
    const attributed = (name: string, rules: ReadonlyArray<string>) => {
      // Not the bare name: a trial's mergiraf makes a folder of its own name here.
      const path = NodePath.join(dir, `${name}.attributes`);
      // A later line wins, so a generated .ts file is not mergiraf's.
      const generated = GENERATED.map((file) => `${file} merge=generated`);
      NodeFS.writeFileSync(path, [...rules, ...generated, ""].join("\n"));
      // `true` succeeds and changes nothing: the file stays as the fork has it.
      return ["-c", `core.attributesFile=${path}`, "-c", "merge.generated.driver=true"];
    };
    const plain = attributed("plain", []);
    const without = (why: string) =>
      body({
        plain,
        mergiraf: null,
        without: `mergiraf ${why}: git's own merge runs, and leaves more conflicts`,
      });
    if (probe.status !== 0)
      return await without(
        "does not start (MERGIRAF names its binary, else it is looked up on PATH)",
      );
    const quote = (path: string) => `'${path.replaceAll("'", String.raw`'\''`)}'`;
    // Past its timeout (10 s by default, which one file passed on a busy Mac) mergiraf leaves a file
    // to git, and the conflicts then depend on the load; a minute is far above the slowest file's 7 s.
    const driver = `${quote(bin)} merge -t 60000 --git %O %A %B -s %S -x %X -y %Y -p %P -l %L`;
    const attributes = attributed("mergiraf", MERGIRAF_ATTRIBUTES);
    // git hands the driver to a shell, so a variable set before it holds for that run alone.
    const optionsFor = (command: string) => [
      ...attributes,
      "-c",
      `merge.mergiraf.driver=${command}`,
    ];
    const trialOptions = optionsFor(`XDG_DATA_HOME=${quote(dir)} ${driver}`);
    const wrong = wrongAnswer(NodePath.join(dir, "known"), trialOptions);
    if (wrong !== null) return await without(wrong);
    return await body({
      plain,
      mergiraf: { options: optionsFor(driver), trialOptions },
      without: null,
    });
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};
/** The copies git had of a file it stopped on, each as `<mode> <type> <object>`; a side without it has none. */
export interface Stages {
  readonly base?: string | undefined;
  readonly ours?: string | undefined;
  readonly theirs?: string | undefined;
}
interface Trial {
  readonly tree: string;
  readonly conflicted: ReadonlyArray<string>;
  /** By the paths of `conflicted`, which are git's own: a file it moved aside has `~<side>` in its. */
  readonly stages: ReadonlyMap<string, Stages>;
}
/**
 * A merge of `theirs` into `ours` in git's object store alone: no checkout, index or ref is touched.
 * `base` stands in for their common ancestor.
 */
const trial = (
  ours: string,
  theirs: string,
  options: ReadonlyArray<string>,
  base: string | null = null,
): Promise<Trial> =>
  new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(
      "git",
      [
        ...options,
        "merge-tree",
        "--write-tree",
        "--no-messages",
        "-z",
        ...(base === null ? [] : [`--merge-base=${base}`]),
        ours,
        theirs,
      ],
      { cwd: ROOT_DIR, stdio: ["ignore", "pipe", "pipe"] },
    );
    const out: Buffer[] = [];
    const errors: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    // mergiraf reports each file it solves here; it is shown only when git itself fails.
    child.stderr.on("data", (chunk: Buffer) => errors.push(chunk));
    child.on("error", reject);
    child.on("close", (status) => {
      // 1 is a merge with conflicts; anything above is git failing, never a clean merge.
      if (status !== 0 && status !== 1) {
        const why = Buffer.concat(errors).toString().trim();
        reject(new Error(`git merge-tree ${ours} ${theirs} failed: ${why}`));
        return;
      }
      const [tree = "", ...entries] = Buffer.concat(out)
        .toString()
        .split("\0")
        .filter((part) => part !== "");
      const stages = new Map<string, Stages>();
      for (const entry of entries) {
        const at = entry.indexOf("\t");
        const [mode = "", object = "", stage = ""] = entry.slice(0, at).split(" ");
        const side = stage === "1" ? "base" : stage === "2" ? "ours" : "theirs";
        const copy = `${mode} ${mode === "160000" ? "commit" : "blob"} ${object}`;
        const path = entry.slice(at + 1);
        stages.set(path, { ...stages.get(path), [side]: copy });
      }
      resolve({ tree, conflicted: [...stages.keys()], stages });
    });
  });

export interface Conflicts {
  /** Files git alone leaves in conflict. */
  readonly byGit: ReadonlyArray<string>;
  readonly stages: ReadonlyMap<string, Stages>;
  /** Files left for a person: with mergiraf when it runs, else the same as `byGit`. */
  readonly left: ReadonlyArray<string>;
  /**
   * Files mergiraf merged with nobody looking: those git alone would have stopped on, and any both
   * merged but not alike. A person reads each.
   */
  readonly solved: ReadonlyArray<string>;
  /** The tree of the merge a person would get: mergiraf's when it runs, else git's own. */
  readonly tree: string;
  /** The tree of git's own merge. */
  readonly plain: string;
}
export const conflictsOf = async (
  ours: string,
  theirs: string,
  drivers: Drivers,
  base: string | null = null,
): Promise<Conflicts> => {
  const [plain, structured] = await Promise.all([
    trial(ours, theirs, drivers.plain, base),
    drivers.mergiraf === null ? null : trial(ours, theirs, drivers.mergiraf.trialOptions, base),
  ]);
  if (structured === null)
    return {
      byGit: plain.conflicted,
      stages: plain.stages,
      left: plain.conflicted,
      solved: [],
      tree: plain.tree,
      plain: plain.tree,
    };
  const differs = git("diff", "--name-only", "--no-renames", "-z", plain.tree, structured.tree)
    .split("\0")
    .filter((path) => path !== "");
  const left = new Set(structured.conflicted);
  return {
    byGit: plain.conflicted,
    stages: plain.stages,
    left: structured.conflicted,
    solved: [...new Set([...plain.conflicted, ...differs])]
      .filter((path) => !left.has(path))
      .toSorted(),
    tree: structured.tree,
    plain: plain.tree,
  };
};

export interface Replayed {
  readonly against: string;
  /** The files in conflict, with git alone and with mergiraf (null when it does not start). */
  readonly byGit: ReadonlyArray<string>;
  readonly byMergiraf: ReadonlyArray<string> | null;
}
/**
 * `ours`, the fork on `base`, merged with upstream as it stood at each of `against`, with `base` as
 * the common ancestor. A conflict needs both sides to change the same lines, whichever way upstream
 * moved, so changes upstream really made test where the fork's edits sit.
 */
export const replay = async (
  ours: string,
  base: string,
  against: ReadonlyArray<string>,
  { plain, mergiraf }: Drivers,
): Promise<Replayed[]> => {
  const byGit: Array<ReadonlyArray<string>> = [];
  const byMergiraf: Array<ReadonlyArray<string>> = [];
  const queue = against.entries().flatMap(([at, tag]) => [
    async () => {
      byGit[at] = (await trial(ours, tag, plain, base)).conflicted;
    },
    async () => {
      if (mergiraf !== null)
        byMergiraf[at] = (await trial(ours, tag, mergiraf.trialOptions, base)).conflicted;
    },
  ]);
  // One iterator shared by every worker: each takes the next merge when it is free.
  const worker = async () => {
    for (const merge of queue) await merge();
  };
  await Promise.all(Array.from({ length: Math.ceil(NodeOS.availableParallelism() / 2) }, worker));
  return against.map((tag, at) => ({
    against: tag,
    byGit: byGit[at] ?? [],
    byMergiraf: mergiraf === null ? null : (byMergiraf[at] ?? []),
  }));
};

/** A conflicted file with the FORK.md lines that say what the fork's edit there is for. */
export const withSeam = (doc: string, path: string): string => {
  const at = seamLines(doc, path);
  return `${path} (${at.length > 0 ? `FORK.md:${at.join(",")}` : "FORK.md does not name it"})`;
};

/** `preview`'s report. Its first line stands alone, for a question that quotes it. */
export const previewReport = (
  merge: { readonly ours: string; readonly theirs: string; readonly commits: number },
  { byGit, left, solved }: Pick<Conflicts, "byGit" | "left" | "solved">,
  doc: string,
  without: string | null,
): string => {
  const files = (count: number) => `${count} file${count === 1 ? "" : "s"}`;
  const by = without === null ? `, mergiraf merges ${solved.length} alone` : " (without mergiraf)";
  return [
    `Merging ${merge.theirs} into ${merge.ours} (${merge.commits} upstream commit${merge.commits === 1 ? "" : "s"}): ${
      byGit.length === 0 && left.length === 0
        ? "no conflict"
        : `${files(left.length)} to resolve${by}`
    }.`,
    ...(without === null ? [] : ["", `${without}.`]),
    ...(left.length > 0
      ? ["", "To resolve:", ...left.map((path) => `- ${withSeam(doc, path)}`)]
      : []),
    ...(solved.length > 0
      ? [
          "",
          "Merged by mergiraf alone, where git would have stopped or merged otherwise (read each):",
          ...solved.map((path) => `- ${withSeam(doc, path)}`),
        ]
      : []),
  ].join("\n");
};

/** The merge commit's subject: the fork's own commits and merges all start `(fork) `. */
export const mergeSubject = (tag: string): string => `(fork) merge upstream ${tag}`;

/** FORK.md saying that the fork sits on `tag`, whose last migration is `migration`; null without the line. */
export const withBase = (doc: string, tag: string, migration: number): string | null => {
  const line = /(Today that is\s+`)v[^`]+(`, whose last upstream migration is )\d+/;
  return line.test(doc)
    ? doc.replace(line, (_, start, middle) => `${start}${tag}${middle}${migration}`)
    : null;
};

export interface MergeState {
  readonly rebasing: boolean;
  readonly merging: boolean;
  readonly dirty: boolean;
  readonly branch: string;
  /** Whether origin/fork/main, just fetched, is in local fork/main's history. */
  readonly hasOrigin: boolean;
}
/** Why `merge` must not start; null when it may. */
export const mergeRefusal = (state: MergeState): string | null => {
  if (state.rebasing)
    return "a rebase is in progress: finish it (git rebase --continue) or abort it (git rebase --abort), then rerun";
  if (state.merging)
    return "a merge is in progress: finish it (resolve, git add, git commit) or abort it (git merge --abort), then rerun";
  if (state.dirty) return "the working tree has changes; commit or remove them first";
  if (state.branch !== "fork/main") return "check out fork/main first";
  if (!state.hasOrigin)
    return "origin/fork/main has commits local fork/main lacks (pushed from another machine): pull them in first, or the push of this merge is refused";
  return null;
};

// The commit hook lints every file upstream changed, stops on what the next commits fix, and resets
// the tree on its way out, which makes rerere forget the answers. verify's check:changed lints the
// same files.
export const COMMIT_MERGE = ["commit", "--no-verify", "--no-edit"];
const CONCLUDE = `git ${COMMIT_MERGE.join(" ")} (the hook would lint all of upstream's changes)`;

/** Unmerged files, each with what a person must know of it that its conflict marks do not show. */
export type Unmerged = ReadonlyMap<string, string | null>;
/** The files `git rerere` filled in from an answer it remembers, by its own lines in English. */
const remembered = (said: string): string[] =>
  [...said.matchAll(/^Resolved '(.+)' using previous resolution\.$/gm)].map(
    (match) => match[1] ?? "",
  );
/**
 * The unmerged files of a merge that stopped, which printed `said`. A driver that failed left the
 * fork's side whole in a file without a mark, where upstream's change is easily lost: git's own merge
 * is made of it. `rerere` then runs git's rerere over what that made, and returns what it printed.
 */
export const unmergedFiles = (
  said: string,
  labels: readonly [ours: string, base: string, theirs: string],
  rerere: () => string,
): Unmerged => {
  const stages = new Map<string, Map<string, string>>();
  for (const entry of git("ls-files", "-u", "-z").split("\0")) {
    const [, blob = "", stage = "", path = ""] = /^\d+ (\S+) (\d)\t([^]+)$/.exec(entry) ?? [];
    if (path !== "") stages.set(path, (stages.get(path) ?? new Map()).set(stage, blob));
  }
  const notes = new Map<string, string | null>();
  const answered = new Set(remembered(said));
  const redone: string[] = [];
  for (const [path, blobs] of stages) {
    const [base = "", ours, theirs] = ["1", "2", "3"].map((stage) => blobs.get(stage));
    const file = NodePath.join(ROOT_DIR, path);
    if (ours === undefined || theirs === undefined) {
      notes.set(
        path,
        ours === theirs
          ? "both sides deleted or moved it: git rm it"
          : `${ours === undefined ? "the fork" : "upstream"} deleted it and the other side changed it, which no mark shows: git add or git rm it`,
      );
      continue;
    }
    notes.set(path, null);
    if (answered.has(path) || /^<{7} /m.test(NodeFS.readFileSync(file, "utf8"))) continue;
    const merged = NodeChildProcess.spawnSync(
      "git",
      [
        "merge-file",
        "-p",
        "--object-id",
        ...labels.flatMap((label) => ["-L", label]),
        ours,
        // Both sides added it: they have an empty file in common.
        base === "" ? git("hash-object", "-w", "/dev/null") : base,
        theirs,
      ],
      { cwd: ROOT_DIR, maxBuffer: 256 * 1024 * 1024 },
    );
    // The number of conflicts, up to 127; above it git could not merge the file at all.
    if (merged.status === null || merged.status > 127) {
      notes.set(
        path,
        "git cannot merge its content (a binary?), and it holds the fork's side whole: take one side with git checkout --ours or --theirs",
      );
      continue;
    }
    NodeFS.writeFileSync(file, merged.stdout);
    redone.push(path);
    notes.set(
      path,
      `mergiraf failed on it, so this is git's own merge${merged.status === 0 ? ", which has no conflict: read it, then git add" : ""}`,
    );
  }
  for (const path of redone.length > 0 ? remembered(rerere()) : []) answered.add(path);
  for (const path of answered)
    if (notes.has(path))
      notes.set(path, "git rerere filled in an earlier answer; read it, then git add");
  return notes;
};

/** What to say when `git merge` exits non-zero: a stop on conflicts, one without any, or no merge at all. */
export const mergeStopped = (state: {
  readonly merging: boolean;
  readonly unmerged: Unmerged;
  readonly before: string;
  readonly doc: string;
}): string[] => {
  if (!state.merging)
    return [
      `git merge failed before it began (no merge is in progress): fork/main is still ${state.before}. Fix what git printed above, then rerun.`,
    ];
  const undo = "To give up: git merge --abort (fork/main has not moved).";
  if (state.unmerged.size === 0)
    return [
      `The merge stopped without a conflict: read git's message above (a failed hook, an identity), act on it, then ${CONCLUDE}.`,
      undo,
    ];
  return [
    `The merge stopped on ${state.unmerged.size} conflicted file(s):`,
    ...[...state.unmerged].map(
      ([path, note]) => `  ${withSeam(state.doc, path)}${note === null ? "" : `: ${note}`}`,
    ),
    `Re-apply the fork's intent, not the old hunk (FORK.md step 4), git add each, then ${CONCLUDE}. Nothing else goes in the merge commit, but for FORK.md's line on the Nightly the fork sits on, which is staged: what the merge breaks elsewhere is fixed in commits after it.`,
    undo,
  ];
};

/** The checkout-wide state files git keeps, by name (`MERGE_HEAD`, `rebase-merge`, …). */
export const gitStateExists = (name: string): boolean =>
  NodeFS.existsSync(
    NodePath.resolve(ROOT_DIR, git("rev-parse", "--path-format=absolute", "--git-path", name)),
  );
