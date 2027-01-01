// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- A one-shot fork tool; synchronous Node APIs keep it small.
// What the two halves of the overnight run (FORK.md, "The overnight run") both know: where things are, the
// switch, the clock, the builds that wait, and the git of the nights' own clone.
// T3_FORK_NOW, in seconds since 1970, is for their tests: no wait then takes real time.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { gitTry } from "./git.ts";
import { beganAt } from "./trial.ts";

export const HOME = NodeFS.realpathSync(NodeOS.homedir());
export const NIGHTS = NodePath.join(HOME, ".t3/fork-night");
export const CANDIDATES = NodePath.join(NIGHTS, "candidates");
export const WORK = NodePath.join(HOME, ".t3/fork-install");
export const USERDATA = NodePath.join(HOME, ".t3/userdata");
export const DATABASE = NodePath.join(USERDATA, "statev2.sqlite");
/** The nights' own clone, whose git `gitTry` asks. */
export const CLONE = NodePath.join(HOME, "repos/t3code-night");
process.env["GIT_DIR"] = NodePath.join(CLONE, ".git");
/** The checkout that people and the daily workflow use. */
export const MAIN = NodePath.join(HOME, "repos/t3code");
// A connection that stops answering ends, where git alone would wait for ever.
process.env["GIT_SSH_COMMAND"] =
  "ssh -o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4";

/** The last version that a night put in, and the commit of the last one that went back, which no night builds again. */
export const LAST = NodePath.join(NIGHTS, "last");
export const UNDONE = NodePath.join(NIGHTS, "undone");

/** `night.json`: how far a night came. */
export interface Night {
  readonly state: "running" | "candidate" | "held" | "nothing";
  readonly step: string;
  /** Its workflow run in T3. */
  readonly run: string;
  readonly why?: string;
  /** The merge that fork/main is to become. */
  readonly commit?: string;
  /** What only the owner can decide. */
  readonly question?: string;
  readonly notes?: ReadonlyArray<string>;
}
/** `candidate.json`, in a folder named by its commit and laid out like a checkout. */
export interface Candidate {
  readonly commit: string;
  readonly version: string;
  /** Of the archive that was tried. */
  readonly sha256: string;
}

export const read = (...path: string[]): string => {
  const file = NodePath.join(...path);
  return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").trim() : "";
};
export const readJson = <A>(...path: string[]): A | null => JSON.parse(read(...path) || "null");
/** In one step: a kill leaves the old text or the new one. */
export const write = (file: string, text: string): void => {
  NodeFS.writeFileSync(`${file}.new`, `${text}\n`);
  NodeFS.renameSync(`${file}.new`, file);
};

export const now = (): number =>
  Number(process.env["T3_FORK_NOW"] ?? Math.floor(Date.now() / 1000));
/** Waits, or in a test moves its clock on, for what it starts too. */
export const pause = (seconds: number): void => {
  if (process.env["T3_FORK_NOW"] !== undefined)
    process.env["T3_FORK_NOW"] = String(now() + seconds);
  else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
};
export const at = (hour: number, minute = 0): number => hour * 60 + minute;
export const between = (from: number, to: number): boolean => {
  const clock = new Date(now() * 1000);
  const minute = at(clock.getHours(), clock.getMinutes());
  return minute >= from && minute < to;
};
/** A night begins at 22:00. A build may go in from 06:40 to 10:00, and no step of a night starts later. */
export const [BEGINS, OPENS, CLOSES] = [at(22), at(6, 40), at(10)];
/** Another job of this Mac's loses its answer when something heavy starts beside it. */
export const isQuiet = (): boolean =>
  between(at(3, 25), at(3, 37)) || between(at(6, 25), at(6, 37));

/** The switch: no file, and nothing runs and nothing is told. Its lines say what a night may do. */
export const switchFile = NodePath.join(NIGHTS, "on");
/** The nights that are due, as `tue wed`. No such line: none, as a night costs agents. */
export const nights = (): string => /^nights: *(.+)$/im.exec(read(switchFile))?.[1] ?? "";
const words = (): string[] =>
  nights()
    .toLowerCase()
    .split(/[\s,]+/)
    .filter((word) => word !== "");
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
/** The words among them that are no day. With one, no night runs until it is mended, and each evening says so. */
export const noDays = (): string[] => words().filter((word) => !DAYS.includes(word));
export const isDue = (evening: Date): boolean =>
  noDays().length > 0 ||
  words().includes(evening.toLocaleDateString("en", { weekday: "short" }).toLowerCase());
/** Whether a night may push fork/main. Not at a word that is no day: it may be meant to end this very night. */
export const mayLand = (): boolean =>
  /^land: *yes$/m.test(read(switchFile)) && noDays().length === 0;

/** The Nightly's number and the build's stamp, in that order of weight. */
const numbersOf = (version: string): [number, number] => {
  const [, nightly, stamp] = /\.(\d+)\.(\d+)$/.exec(version) ?? [];
  return [Number(nightly), Number(stamp)];
};
export const nightlyOf = (version: string): number => numbersOf(version)[0];
export const isOlder = (one: string, other: string): boolean => {
  const [[nightly, stamp], [than, its]] = [numbersOf(one), numbersOf(other)];
  return nightly < than || (nightly === than && stamp < its);
};

/** The builds that wait, the newest last. One without its file is none: it is not whole yet, or dropped. */
export const candidates = (): Candidate[] =>
  (NodeFS.existsSync(CANDIDATES) ? NodeFS.readdirSync(CANDIDATES) : [])
    .flatMap((commit) => {
      const file = readJson<Omit<Candidate, "commit">>(CANDIDATES, commit, "candidate.json");
      return file === null ? [] : [{ ...file, commit }];
    })
    .toSorted((one, other) => (isOlder(one.version, other.version) ? -1 : 1));
/** The version that runs, and the commit a version was built from: each clone notes its own builds. */
export const running = (): string =>
  readJson<{ activeVersion: string }>(HOME, ".t3/runtime/service-state.json")?.activeVersion ?? "";
export const commitOf = (version: string): string | undefined =>
  candidates().find((one) => one.version === version)?.commit ??
  [CLONE, MAIN]
    .flatMap((clone) => read(clone, ".git/fork-builds").split("\n"))
    .findLast((line) => line.startsWith(`${version} `))
    ?.split(" ")[1];

/** Whether an install waits or works, by the lock of auto-install.sh, read as install-common.sh's `alive` reads it. */
export const installerRuns = (): boolean => {
  let holder = "";
  try {
    holder = NodeFS.readlinkSync(
      NodePath.join(HOME, "Library/Logs/T3 Code (Fork)/auto-install.lock"),
    );
  } catch (error) {
    // No lock, or one that went since a look at the folder.
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  // A lock of an older checkout names the process alone.
  const [, pid, start] = /^(\d+)(?: (.+))?$/.exec(holder) ?? [];
  if (pid === undefined) return false;
  const began = beganAt(Number(pid)).replace(/ +/g, " ");
  if (began !== "") return start === undefined || began === start;
  // What a holder started works on under its name when it is gone, for as long as its group lives.
  const groups = NodeChildProcess.spawnSync("/bin/ps", ["-A", "-o", "pgid="], { encoding: "utf8" });
  return groups.stdout.split("\n").some((group) => group.trim() === pid);
};
export const sha256Of = (file: string): string =>
  NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(file)).digest("hex");

/** Git in the nights' clone, with its files and its hooks, which `gitTry` does not see. */
export const inClone = (args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
  NodeChildProcess.spawnSync("git", args, {
    cwd: CLONE,
    encoding: "utf8",
    env: { ...process.env, GIT_DIR: undefined, ...env },
    maxBuffer: 256 * 1024 * 1024,
  });
/** The same, where a failure ends the step. */
export const git = (...args: string[]): string => {
  const { status, stdout, stderr } = inClone(args);
  if (status !== 0) throw new Error(`git ${args.join(" ")}: ${stderr.trim()}`);
  return stdout.trimEnd();
};

/** A push of what is named and nothing else: git's settings may add a tag to it. */
export const PUSH = ["push", "--quiet", "--no-follow-tags"];

export const FORK_MAIN = "refs/remotes/origin/fork/main";
export const isIn = (commit: string, ref: string): boolean =>
  gitTry("merge-base", "--is-ancestor", commit, ref) !== null;
/** How long GitHub may take to answer, in ms: two minutes, or T3_FORK_FETCH_LIMIT for a test. */
export const fetchLimit = (): number => Number(process.env["T3_FORK_FETCH_LIMIT"] ?? 120_000);
/** Asks GitHub where fork/main is; false: it did not answer, or not in time. */
export const fetchForkMain = (): boolean =>
  NodeChildProcess.spawnSync(
    "git",
    ["fetch", "--quiet", "origin", `+refs/heads/fork/main:${FORK_MAIN}`],
    { stdio: "ignore", timeout: fetchLimit() },
  ).status === 0;

export const t3 = (args: ReadonlyArray<string>, input = "") =>
  NodeChildProcess.spawnSync(NodePath.join(HOME, ".t3/bin/t3"), args, {
    encoding: "utf8",
    input,
    maxBuffer: 256 * 1024 * 1024,
    timeout: 120_000,
  });
/** What T3 has of a thread or a run; null: T3 says that it is gone. No answer is not that, and ends the step. */
export const show = <A>(kind: "thread" | "workflow", id: string, ...more: string[]): A | null => {
  const { status, stdout, stderr } = t3([kind, "show", id, ...more, "--json"]);
  if (status === 0) return JSON.parse(stdout);
  const said = `${stderr}${stdout}`;
  if (said.includes(`${id} was not found.`)) return null;
  throw new Error(`T3 did not say how ${id} stands: ${said.trim()}`);
};
/** Starts a thread for the owner in the nights' project; the text is its first message, whose first line names it unless `title` does. */
export const startThread = (text: string, title?: string) => {
  const model = ["--provider", "claudeAgent", "--model", "opus"];
  const named = title === undefined ? [] : ["--title", title];
  return t3(["thread", "start", "--json", "--local", ...model, ...named, CLONE, "-"], text);
};
/** The T3 project of the nights' clone, by its id. */
export const project = (): string | undefined => {
  const db = new NodeSqlite.DatabaseSync(DATABASE, { readOnly: true });
  const row = db
    .prepare(
      "SELECT project_id AS id FROM projection_projects WHERE workspace_root = ? AND deleted_at IS NULL",
    )
    .get(CLONE);
  db.close();
  return row && String(row["id"]);
};
/** Anyone can write a subject of upstream's, so only an agent that asks before it acts may read them. */
export const isSupervised = (): boolean => {
  const id = project();
  const modes = readJson<{
    defaultRuntimeMode?: string;
    projectSettingsOverrides?: Record<string, { defaultRuntimeMode?: string }>;
  }>(USERDATA, "settings.json");
  if (id === undefined) return false;
  const own = modes?.projectSettingsOverrides?.[id]?.defaultRuntimeMode;
  return (own ?? modes?.defaultRuntimeMode) === "approval-required";
};
