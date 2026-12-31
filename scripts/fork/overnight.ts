// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- A one-shot fork tool; synchronous Node APIs keep it small.
// The first half of the overnight run (FORK.md, "The overnight run"): one step of a night a call, in the
// order that evals/fork/overnight.ts has them. It runs from the night's own folder, where that put a copy
// of it, so neither the merge nor an install changes a night that has begun.
//   node ~/.t3/fork-night/<date>/bin/scripts/fork/overnight.ts <step> [<its input, as JSON>]
// It writes how the night stands to `night.json` and prints it. A step that ends early may run again.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { markUnproven, takeClaim, type Upgrade } from "./claim.ts";
import { fail } from "./git.ts";
import {
  CLONE,
  fetchForkMain,
  FORK_MAIN,
  git,
  inClone,
  isIn,
  mayLand,
  type Night,
  NIGHTS,
  now,
  PUSH,
  read,
  readJson,
  switchFile,
  write,
} from "./nights.ts";

/** The night this copy lies in, and 10:00 of its morning, after which no step starts. */
const night = NodePath.resolve(import.meta.dirname, "../../..");
const ends = new Date(`${NodePath.basename(night)}T10:00`);
ends.setDate(ends.getDate() + 1);

/** The night so far: what Morning reads, and what a later step goes by. */
interface Made extends Night {
  /** The Nightly that fork/main sits on, and the one to merge; none: fork/main only has to be built. */
  readonly base?: string;
  readonly target?: string;
  /** Origin's fork/main, as this night last took it in. */
  readonly start?: string;
  /** The commits that passed the gate and the reviews, and the one that `land` began to push. */
  readonly gated?: string;
  readonly reviewed?: string;
  readonly pushing?: string;
  readonly built?: { readonly commit: string; readonly version: string; readonly sha256: string };
  /** The version that a trial passed. */
  readonly tried?: string;
}
const file = NodePath.join(night, "night.json");
let made: Made = { state: "running", step: "", run: "" };
const note = (change: Partial<Made>): void => {
  made = { ...made, ...change };
  write(file, JSON.stringify(made));
};

let asks: string | undefined;
/** Ends the night here. The reason is told, and so is what only the owner can decide. */
const hold = (why: string, question?: string): never => {
  asks = question;
  throw new Error(why);
};
/** What an earlier step must have noted. */
const known = <A>(value: A | undefined, what: string): A =>
  value ?? hold(`the night has no ${what}`);
const upgradeOf = (): Upgrade => ({
  run: made.run,
  base: known(made.base, "base"),
  target: known(made.target, "target"),
  start: known(made.start, "start"),
});
const short = (commit: string): string => commit.slice(0, 11);

/** The runs of this Mac's nights, which hold no claim against each other. */
const ourRuns = (): string[] =>
  NodeFS.readdirSync(NIGHTS).flatMap(
    (name) => readJson<Night>(NIGHTS, name, "night.json")?.run ?? [],
  );
const claim = (): void => {
  const holder = takeClaim(upgradeOf(), ourRuns());
  if (holder !== null) hold(holder);
};

/** What the clone's `pre-push` says when it refuses. */
const REFUSED = "the nights push nothing else from this clone";
/** The one gate between this clone and GitHub: an upgrade's branch, the claim, and the commit `land` names. */
const HOOK = `#!/bin/sh
# Written by scripts/fork/overnight.ts each night.
while read -r _ commit ref _; do
  case "$ref" in
    refs/heads/upgrade/* | refs/fork/upgrade-claim) continue ;;
    refs/heads/fork/main) [ "$commit" != "\${T3_FORK_LAND:-}" ] || continue ;;
  esac
  echo "$ref: ${REFUSED}" >&2
  exit 1
done
`;

const forkMain = (): string =>
  fetchForkMain() ? git("rev-parse", FORK_MAIN) : hold("GitHub did not say where fork/main is");
/** Pushes nothing: whether the hook, and then GitHub, would let this commit become fork/main. */
const tryPush = (commit: string, env: Record<string, string> = {}) =>
  inClone([...PUSH, "--dry-run", "origin", `${commit}:refs/heads/fork/main`], env);
/**
 * Puts the clone on origin's fork/main, with nothing of an earlier night left in it: what a night made of
 * worth is on its branch on GitHub. Then it proves that no step but `land` can push fork/main.
 */
const ready = (): void => {
  // Else git would clean whatever repository the folder lies in.
  if (git("rev-parse", "--show-toplevel") !== CLONE) hold(`${CLONE} is no clone of its own`);
  const start = forkMain();
  // Those that a killed `verify` left; this clone has no other.
  for (const [, path = ""] of git("worktree", "list", "--porcelain").matchAll(/^worktree (.+)$/gm))
    if (path !== CLONE) git("worktree", "remove", "--force", "--force", path);
  git("checkout", "--quiet", "--force", "-B", "fork/main", start);
  git("clean", "-ffdxq", "-e", ".env", "-e", "node_modules");
  const hook = NodePath.join(CLONE, ".vite-hooks/pre-push");
  NodeFS.mkdirSync(NodePath.dirname(hook), { recursive: true });
  NodeFS.writeFileSync(hook, HOOK, { mode: 0o755 });
  const exclude = NodePath.join(CLONE, ".git/info/exclude");
  if (!read(exclude).includes("/.vite-hooks/pre-push"))
    NodeFS.appendFileSync(exclude, "/.vite-hooks/pre-push\n");
  const probe = git("commit-tree", `${start}^{tree}`, "-p", start, "-m", "a probe, never pushed");
  if (!tryPush(probe).stderr.includes(REFUSED))
    hold("the clone would let any step push fork/main: its pre-push hook does not run");
  const { status, stderr } = tryPush(probe, { T3_FORK_LAND: probe });
  if (status !== 0) hold(`this Mac cannot push to GitHub: ${stderr.trim()}`);
  note({ start });
};
/** Whether origin's fork/main has a commit that this night made: only \`land\` may put one there. */
const isEarly = (commit: string): boolean => {
  const { start, target } = upgradeOf();
  const count = (...not: string[]) => git("rev-list", "--count", commit, "--not", ...not);
  return count(start, target) !== count(start, target, FORK_MAIN);
};
const refuseEarly = (commit: string, there: string): void => {
  if (!isEarly(commit)) return;
  markUnproven(upgradeOf(), there);
  return hold(
    `fork/main on GitHub already has a part of this night's merge, and no step of the night put it there. It is at ${short(there)}`,
  );
};
/** Pushes the merge to fork/main: the very commit that passed every step, on top of the fork/main it was tested with. */
const land = (): void => {
  // Without a merge there is nothing to push: fork/main has what was built.
  if (made.target === undefined) return;
  const commit = known(made.commit, "commit");
  const { version, commit: built } = known(made.built, "build");
  const proofs = { "the gate": made.gated, "the reviews": made.reviewed, "the build": built };
  for (const [step, proved] of Object.entries(proofs))
    if (proved !== commit)
      return hold(`${short(commit)} is not what passed ${step}, so it was not pushed`);
  if (made.tried !== version) return hold(`${version} has passed no trial, so nothing was pushed`);
  if (!mayLand()) return;
  const there = forkMain();
  // A run that was cut off after its push.
  if (there === commit && made.pushing === commit) return;
  refuseEarly(commit, there);
  if (there !== made.start)
    return hold(
      `fork/main moved to ${short(there)} while the night tested its merge with ${short(known(made.start, "start"))}`,
    );
  if (!markUnproven(upgradeOf(), commit))
    return hold("another run took the upgrade's claim, so nothing was pushed");
  note({ pushing: commit });
  // Plain, so GitHub refuses it if fork/main moved since.
  const { status, stderr } = inClone([...PUSH, "origin", `${commit}:refs/heads/fork/main`], {
    T3_FORK_LAND: commit,
  });
  // A lost answer is no refusal.
  if (status !== 0 && !(fetchForkMain() && isIn(commit, FORK_MAIN)))
    return hold(`GitHub did not take the push of fork/main: ${stderr.trim()}`);
};

const STEPS: Readonly<Record<string, () => void>> = { claim, ready, land };
const main = (): void => {
  const [name = "", run = ""] = process.argv.slice(2);
  const step = STEPS[name];
  if (step === undefined || run === "")
    return fail(`usage: overnight.ts ${Object.keys(STEPS).join("|")} <the workflow's run>`);
  if (NodePath.dirname(night) !== NIGHTS) return fail(`${night} is no night's folder in ${NIGHTS}`);
  process.umask(0o077);
  // Off: nothing runs, and nothing is told.
  if (!NodeFS.existsSync(switchFile)) return console.log(JSON.stringify({ state: "off" }));
  made = readJson<Made>(file) ?? made;
  note({ state: "running", step: name, run });
  try {
    if (now() * 1000 >= ends.getTime()) hold("it was not ready by 10:00");
    step();
  } catch (error) {
    note({
      state: "held",
      why: error instanceof Error ? error.message : String(error),
      ...(asks === undefined ? {} : { question: asks }),
    });
  }
  console.log(JSON.stringify(made));
};

// Not `=== true`: a Node without it would do nothing and end with 0.
if (import.meta.main !== false) main();
