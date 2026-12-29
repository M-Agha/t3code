// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a build check on Node alone, beside build.sh (as upstream-sync.ts).
// Fork-only (FORK.md, "The official app"). Upstream's desktop app holds upstream's version of every
// file apps/desktop compiles in, whatever the fork changed there, and nothing reports a difference:
// it drops a setting it does not know and ignores a link it cannot read. So each file the fork
// changed there is named in ALLOWED with why upstream's version will do, and any other change, a
// new line in a named file included, fails `build.sh --official` and desktop-closure.test.ts.
//
//   node scripts/fork/desktop-closure.ts          0, or 1 with what to look at
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as Schema from "effect/Schema";
import { parseSync } from "vite-plus";

const REPO = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");
const DESKTOP = "apps/desktop";

const git = (...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync("git", args, {
    cwd: REPO,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "pipe"],
  });

/** The upstream Nightly this checkout sits on, as build.sh reads it. */
export const baseTag = () =>
  git("describe", "--tags", "--abbrev=0", "--match", "v*-nightly.*", "HEAD").trim();

const NAMES = "Tundra's own names; upstream's app has its own.";
// Reached through client-runtime's and contracts' types and lists; no message of these goes through
// the app, which only opens the connection.
const SCREENS = "Spoken between the screens and the server; the app never decodes it.";

/**
 * Files of the app's closure the fork changed, why the app may lack each change, and the change's
 * `changeId`. Read a file that shows up here as if the change were not there: what would the app do?
 */
export const ALLOWED: Record<string, readonly [changeId: string, why: string]> = {
  "apps/desktop/src/app/DesktopAppIdentity.ts": ["656478a34072", NAMES],
  "apps/desktop/src/app/DesktopEnvironment.ts": ["c5c5ba464411", NAMES],
  "packages/client-runtime/src/platform/orchestrationCache.ts": [
    "78eb1f19eb0b",
    "The thread cache is the screens' own; the app only keeps the connection list beside it.",
  ],
  "packages/client-runtime/src/rpc/client.ts": ["70da39ea83ef", SCREENS],
  "packages/client-runtime/src/state/server.ts": ["31b147dc79e9", SCREENS],
  "packages/contracts/src/catchUp.ts": ["e893853fb182", SCREENS],
  "packages/contracts/src/clientRpcPermissions.ts": ["83d556156bb2", SCREENS],
  "packages/contracts/src/composerContext.ts": ["6ecfa8a08aef", SCREENS],
  "packages/contracts/src/environment.ts": [
    "88c5ab11ad85",
    "forkThreadRows is lost on a descriptor the app fetches over SSH; only servers read it, from each other.",
  ],
  "packages/contracts/src/ipc.ts": [
    "c6feda101136",
    "The Fork stage label: upstream's app names itself, always with one of its own.",
  ],
  "packages/contracts/src/keybindings.ts": [
    "e331ad10dcab",
    "Two commands the app is never sent (forwardedProblems); it would refuse the whole list for one.",
  ],
  "packages/contracts/src/orchestrationV2.ts": ["ab6c25e64c52", SCREENS],
  "packages/contracts/src/phoneAlerts.ts": ["87f985d77f8a", SCREENS],
  "packages/contracts/src/rpc.ts": ["5e6f346141bc", SCREENS],
  "packages/contracts/src/settings.ts": [
    "37cc2e250974",
    "Client settings are ALLOWED_SETTINGS; the rest is server settings, whose file the app reads only for telemetry variables.",
  ],
  "packages/contracts/src/threadDecisions.ts": ["eecf0a18c6dc", SCREENS],
  "packages/contracts/src/workflow.ts": ["194d8d12f0df", SCREENS],
  "packages/shared/src/keybindings.ts": [
    "2561830050e9",
    "Default shortcuts reach the screens from the server; the app only matches what it is sent.",
  ],
  "packages/shared/src/promptLinks.ts": [
    "e9c46b792668",
    "The app ignores t3code://catch-up, so the bar opens t3code://threads/fork/catch-up, which it passes on.",
  ],
  "packages/shared/src/serverSettings.ts": [
    "aa8d2444ab4f",
    "The decision judge's model, which only the server resolves.",
  ],
};

/** The files the desktop build starts from: every source vite.config.ts names. */
const entries = (read: Read) =>
  [...(read(`${DESKTOP}/vite.config.ts`) ?? "").matchAll(/"(src\/[^"]+\.ts)"/g)].map(
    ([, entry]) => `${DESKTOP}/${entry}`,
  );

type Read = (file: string) => string | undefined;
const readTree: Read = (file) => {
  try {
    return NodeFS.readFileSync(NodePath.join(REPO, file), "utf8");
  } catch {
    return undefined;
  }
};

const Exports = (read: Read) => {
  const packages = new Map<string, Record<string, unknown>>();
  return (name: string): Record<string, unknown> => {
    const known = packages.get(name);
    if (known !== undefined) return known;
    const manifest: { exports?: Record<string, unknown> } = JSON.parse(
      read(`packages/${name}/package.json`) ?? "{}",
    );
    const exports = manifest.exports ?? {};
    packages.set(name, exports);
    return exports;
  };
};
const target = (value: unknown): string | undefined => {
  if (typeof value === "string") return value;
  if (typeof value !== "object" || value === null) return undefined;
  return Object.values(value)
    .map(target)
    .find((one) => one !== undefined);
};

/** Every file of the repository the entries import, types and dynamic imports included. */
export const closure = (read: Read = readTree): ReadonlyArray<string> => {
  const exportsOf = Exports(read);
  const resolve = (from: string, specifier: string): string | undefined => {
    const bare = specifier.replace(/\?.*$/, "");
    const workspace = /^@t3tools\/([^/]+)(\/.+)?$/.exec(bare);
    if (workspace !== null) {
      const [, name = "", subpath = ""] = workspace;
      const file = target(exportsOf(name)[`.${subpath}`]);
      if (file === undefined) throw new Error(`${from}: cannot resolve ${specifier}`);
      return NodePath.posix.join("packages", name, file);
    }
    return bare.startsWith(".")
      ? NodePath.posix.join(NodePath.posix.dirname(from), bare)
      : undefined;
  };
  const queue = entries(read);
  if (queue.length === 0) throw new Error(`no entry found in ${DESKTOP}/vite.config.ts`);
  const seen = new Set<string>();
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    if (!/\.tsx?$/.test(file)) continue;
    const source = read(file);
    if (source === undefined) throw new Error(`${file} is imported and not there`);
    const { module } = parseSync(file, source);
    const specifiers = [
      ...module.staticImports.map((one) => one.moduleRequest.value),
      ...module.staticExports.flatMap((one) =>
        one.entries.flatMap((entry) => (entry.moduleRequest ? [entry.moduleRequest.value] : [])),
      ),
      ...module.dynamicImports.map((one) =>
        source.slice(one.moduleRequest.start, one.moduleRequest.end).replace(/^["'`]|["'`]$/g, ""),
      ),
    ];
    for (const specifier of specifiers) {
      const next = resolve(file, specifier);
      if (next !== undefined) queue.push(next);
    }
  }
  return [...seen].toSorted();
};

/** Names a change by its added and removed lines alone, so lines upstream moves around it do not. */
export const changeId = (diff: string) =>
  NodeCrypto.createHash("sha256")
    .update(
      diff
        .split("\n")
        .filter((line) => /^[-+](?!\+\+ |-- )/.test(line))
        .join("\n"),
    )
    .digest("hex")
    .slice(0, 12);

export interface Change {
  readonly file: string;
  readonly id: string;
}

/** The closure's files that differ from the base tag, uncommitted edits and new files included. */
export const changedFiles = (base: string): ReadonlyArray<Change> => {
  const files = closure();
  const inBase = new Set(git("ls-tree", "-r", "--name-only", base).trim().split("\n"));
  const changed = new Set(
    git("diff", "--name-only", base, "--", ...files)
      .trim()
      .split("\n"),
  );
  return files.flatMap((file) => {
    if (!inBase.has(file))
      return [{ file, id: changeId((readTree(file) ?? "").replace(/^/gm, "+")) }];
    if (!changed.has(file)) return [];
    return [{ file, id: changeId(git("diff", "-U0", base, "--", file)) }];
  });
};

/** What `changes` holds that `allowed` does not, and what `allowed` still names for nothing. */
export const problems = (
  changes: ReadonlyArray<Change>,
  allowed: typeof ALLOWED = ALLOWED,
): ReadonlyArray<string> => [
  ...changes.flatMap(({ file, id }) => {
    const entry = allowed[file];
    if (entry === undefined)
      return [`${file} is compiled into upstream's app, which lacks the fork's change (${id})`];
    return entry[0] === id
      ? []
      : [`${file} changed again (${id}, allowed ${entry[0]}): read it against ALLOWED's reason`];
  }),
  ...Object.keys(allowed)
    .filter((file) => !changes.some((change) => change.file === file))
    .map((file) => `${file} no longer differs from upstream: drop it from ALLOWED`),
];

/** contracts at the base tag, importable: its sources in a temporary folder beside our packages. */
const importBase = async <T>(base: string, file: string): Promise<T> => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fork-base-"));
  try {
    const tar = NodeChildProcess.execFileSync(
      "git",
      ["archive", base, "packages/contracts/src", "packages/contracts/package.json"],
      { cwd: REPO, maxBuffer: 1 << 28 },
    );
    NodeChildProcess.execFileSync("tar", ["-xf", "-", "-C", dir], { input: tar });
    NodeFS.symlinkSync(
      NodePath.join(REPO, "packages/contracts/node_modules"),
      NodePath.join(dir, "packages/contracts/node_modules"),
    );
    return await import(
      NodeURL.pathToFileURL(NodePath.join(dir, "packages/contracts/src", file)).href
    );
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

/** Client settings whose key or default differs from the base tag's, and why each may. */
export const ALLOWED_SETTINGS: Record<string, string> = {
  workflowNotifications:
    "Read once from an older file and never written (workflowNotificationSetting.ts).",
  telemetryTier:
    'Off in the fork, minimal upstream: official.sh writes "off" when the file has none.',
};

/** The keys two settings schemas do not share, and those that decode to another default. */
export const settingsProblems = (
  ours: { readonly keys: ReadonlyArray<string>; readonly defaults: Record<string, unknown> },
  theirs: typeof ours,
  allowed: typeof ALLOWED_SETTINGS = ALLOWED_SETTINGS,
): ReadonlyArray<string> => {
  const differing = [...new Set([...ours.keys, ...theirs.keys])].flatMap((key) => {
    if (!theirs.keys.includes(key)) return [{ key, how: "is unknown to upstream's app" }];
    if (!ours.keys.includes(key)) return [{ key, how: "is missing from the fork's schema" }];
    return JSON.stringify(ours.defaults[key]) === JSON.stringify(theirs.defaults[key])
      ? []
      : [{ key, how: "has another default upstream" }];
  });
  return [
    ...differing
      .filter(({ key }) => allowed[key] === undefined)
      .map(({ key, how }) => `client setting ${key} ${how}`),
    ...Object.keys(allowed)
      .filter((key) => !differing.some((one) => one.key === key))
      .map((key) => `client setting ${key} no longer differs: drop it from ALLOWED_SETTINGS`),
  ];
};

/** The shortcuts the screens send the app that upstream's keybinding schema refuses. */
export const forwardedProblems = (
  source: string,
  isCommand: (command: string) => boolean,
): ReadonlyArray<string> => {
  const list = /const PREVIEW_FORWARDED_COMMANDS = \[([^\]]*)\]/.exec(source)?.[1];
  const commands = [...(list ?? "").matchAll(/"([^"]+)"/g)].map(([, command = ""]) => command);
  if (commands.length === 0) return ["PREVIEW_FORWARDED_COMMANDS was not found in the web app"];
  return commands
    .filter((command) => !isCommand(command))
    .map((command) => `${command} is sent to the app, which refuses the whole list for it`);
};

const FORWARDS = "apps/web/src/components/ReopenClosedViewShortcut.tsx";

/** Everything that keeps upstream's app from showing these screens as the fork's app would. */
export const check = async (): Promise<ReadonlyArray<string>> => {
  const base = baseTag();
  const describeSettings = (module: typeof import("@t3tools/contracts/settings")) => ({
    keys: Object.keys(module.ClientSettingsSchema.fields),
    defaults: { ...module.DEFAULT_CLIENT_SETTINGS },
  });
  const ours = await import("@t3tools/contracts/settings");
  const theirs = await importBase<typeof ours>(base, "settings.ts");
  const keybindings = await importBase<typeof import("@t3tools/contracts/keybindings")>(
    base,
    "keybindings.ts",
  );
  return [
    ...problems(changedFiles(base)),
    ...settingsProblems(describeSettings(ours), describeSettings(theirs)),
    ...forwardedProblems(
      readTree(FORWARDS) ?? "",
      Schema.is(keybindings.KeybindingCommand) as (command: string) => boolean,
    ),
  ];
};

if (import.meta.main) {
  const found = await check();
  for (const line of found) console.error(`desktop-closure: ${line}`);
  if (found.length > 0) {
    console.error(
      "desktop-closure: upstream's app would not show these screens as the fork's app does. Read each change as if the app lacked it, then name it in scripts/fork/desktop-closure.ts with the reason (FORK.md, \"The official app\").",
    );
    process.exitCode = 1;
  }
}
