// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- A one-shot fork tool; synchronous Node APIs keep it small.
// The night that this copy of the scripts lies in (overnight.ts): how far it came, how it ends early, and
// how it runs what is heavy.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { markUnproven, type Upgrade } from "./claim.ts";
import {
  CLONE,
  fetchForkMain,
  FORK_MAIN,
  git,
  HOME,
  isIn,
  isQuiet,
  NIGHTS,
  type Night,
  now,
  pause,
  readJson,
  t3,
  write,
} from "./nights.ts";

/** The night's folder, its evening, and 10:00 of its morning, after which nothing starts. */
export const night = NodePath.resolve(import.meta.dirname, "../../..");
export const evening = new Date(`${NodePath.basename(night)}T12:00`);
const ends = new Date(`${NodePath.basename(night)}T10:00`);
ends.setDate(ends.getDate() + 1);

/** What a reviewer found in one commit; only a P1 stops the night. */
export interface Finding {
  readonly reviewer: string;
  readonly commit: string;
  readonly level: "P1" | "P2" | "P3";
  readonly text: string;
}
/** What the merge gives up, as `verify` names it, and its agent's reason. */
export interface Loss {
  readonly item: string;
  readonly why: string;
}
/** The night so far: what Morning reads, and what a later step goes by. */
export interface Made extends Night {
  /** The Nightly that fork/main sits on, and the one to merge; none: fork/main only has to be built. */
  readonly base?: string;
  readonly target?: string;
  /** The branch on GitHub that the night's work is on. */
  readonly branch?: string;
  /** Origin's fork/main, as this night last took it in. */
  readonly start?: string;
  /** The commit that merged the target. */
  readonly merged?: string;
  /** What the upgrade's agent gave up of the two sides, by the name that `verify` takes, and why. */
  readonly dropped?: Readonly<Record<string, string>>;
  /** When it began, in seconds since 1970. */
  readonly began?: number;
  /** Of these, what both reviewers have to agree with. */
  readonly losses?: ReadonlyArray<Loss>;
  /** The model of the second review. */
  readonly second?: string;
  readonly findings?: ReadonlyArray<Finding>;
  /** The model that each review was set to. */
  readonly reviewers?: Readonly<Record<string, string>>;
  /** Of these, what the agent has to mend before anything goes on; none: the reviews are through. */
  readonly blockers?: ReadonlyArray<string>;
  /** The items of the losses that both reviewers had before them. */
  readonly seen?: ReadonlyArray<string>;
  /** The commits that passed the gate and the reviews, and the one that `land` began to push. */
  readonly gated?: string;
  readonly reviewed?: string;
  readonly pushing?: string;
  readonly built?: { readonly commit: string; readonly version: string; readonly sha256: string };
  /** The version that a trial passed. */
  readonly tried?: string;
  /** The commit for which `land` found every step passed, whether or not it may push it. */
  readonly cleared?: string;
  /** The notes by the step that made them. */
  readonly told?: Readonly<Record<string, ReadonlyArray<string>>>;
}
const file = NodePath.join(night, "night.json");
export let made: Made = { state: "running", step: "", run: "" };
export const note = (change: Partial<Made>): void => {
  made = { ...made, ...change };
  write(file, JSON.stringify(made));
};
/** Kept open: closed, it would let the next one in. */
let lock: NodeSqlite.DatabaseSync;
/** Takes the night for one step, once no other works on it: T3's end leaves a step at work, and T3 starts it again. */
export const begin = (step: string, run: string): void => {
  lock = new NodeSqlite.DatabaseSync(NodePath.join(NIGHTS, "make.lock"), { timeout: 3 * 3600_000 });
  lock.exec("BEGIN EXCLUSIVE");
  made = readJson<Made>(file) ?? made;
  note({ state: "running", step, run, began: made.began ?? now() });
};
/** What the report says besides. A step that runs again says it anew. */
export const tell = (...lines: string[]): void => {
  const told = { ...made.told, [made.step]: lines };
  note({ told, notes: Object.values(told).flat() });
};

/** Ends the night here. The reason is told, and so is what only the owner can decide. */
export const hold = (why: string, question?: string): never => {
  throw new Error(why, { cause: question });
};
/** What an earlier step must have noted. */
export const known = <A>(value: A | undefined, what: string): A =>
  value ?? hold(`the night has no ${what}`);
export const upgradeOf = (): Upgrade => ({
  run: made.run,
  base: known(made.base, "base"),
  target: known(made.target, "target"),
  start: known(made.start, "start"),
});
export const short = (commit: string): string => commit.slice(0, 11);
/** The clone's files are what is tested and built. They must be the commit's, before that and after it. */
export const requireCommit = (commit: string): void => {
  if (git("rev-parse", "HEAD") !== commit || git("status", "--porcelain") !== "")
    hold(`the clone is not on ${short(commit)}, or has changes in it`);
};
/** An agent's words on one line of the report's, and no longer than a phone shows at once. */
export const plain = (words: string): string => {
  const line = words.replace(/\s+/g, " ").trim();
  return line.length > 400 ? `${line.slice(0, 399)}…` : line;
};
/** The model that an agent's thread is set to. T3 does not tell which one answered there. */
export const modelOf = (thread = ""): string => {
  const shown = t3(["thread", "show", thread, "--messages", "0", "--json"]);
  return shown.status === 0 ? JSON.parse(shown.stdout).thread.model : "an unknown model";
};
export const forkMain = (): string =>
  fetchForkMain() ? git("rev-parse", FORK_MAIN) : hold("GitHub did not say where fork/main is");
/** Only `land` may put the night's merge on origin's fork/main, which was asked for just before. */
export const refuseEarly = (merged: string, there: string): void => {
  if (!isIn(merged, FORK_MAIN)) return;
  markUnproven(upgradeOf(), there);
  hold(
    `fork/main on GitHub already has this night's merge, and no step of the night put it there. It is at ${short(there)}`,
  );
};
/**
 * Ends the night where something else landed since it began: `verify` takes one merge, into what was there.
 * `before`: what ended it all the same, which is told first.
 */
export const requireUnmoved = (there: string, before = ""): void => {
  if (there !== known(made.start, "start"))
    hold(
      `${before}something else landed in Tundra during the night; the next night starts from it`,
    );
};

export const requireTime = (): void => {
  if (now() * 1000 >= ends.getTime()) hold("it was not ready by 10:00");
};
/**
 * Runs a command in the clone, under the Node that the clone asks for, once this Mac's lease and the
 * clock let something heavy start. What it says is kept in the night's folder as `<name>.txt`.
 */
export const heavy = (name: string, ...command: string[]) => {
  const node = readJson<{ engines: { node: string } }>(CLONE, "package.json")?.engines.node;
  const log = NodePath.join(night, `${name}.txt`);
  for (; ; pause(60)) {
    requireTime();
    if (isQuiet()) continue;
    const out = NodeFS.openSync(log, "w");
    const lease = ["run", "machine", "--shared", "--label", "overnight", "--"];
    const { status } = NodeChildProcess.spawnSync(
      NodePath.join(HOME, ".dotfiles-bin/lease"),
      [...lease, "mise", "exec", `node@${node}`, "--", ...command],
      { cwd: CLONE, env: { ...process.env, GIT_DIR: undefined }, stdio: ["ignore", out, out] },
    );
    NodeFS.closeSync(out);
    // The lease's own answer: others hold it, or this Mac is short of memory.
    if (status !== 75) return { status, said: NodeFS.readFileSync(log, "utf8") };
  }
};
