// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// The first half of the overnight run (FORK.md, "The overnight run"): one step of a night a call, in the
// order that evals/fork/overnight.ts has them. It runs from the night's own folder, where that put a copy
// of it, so neither the merge nor an install changes a night that has begun.
//   node ~/.t3/fork-night/<date>/bin/scripts/fork/overnight.ts <step> <the workflow's run> [<its input, as JSON>]
// It writes how the night stands to `night.json` and prints it. A step that ends early may run again.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { markUnproven, takeClaim } from "./claim.ts";
import { build, candidate, trial } from "./candidate.ts";
import { gate, review } from "./gate.ts";
import { fail } from "./git.ts";
import {
  candidates,
  CLONE,
  commitOf,
  fetchForkMain,
  FORK_MAIN,
  git,
  HOME,
  inClone,
  isDue,
  isIn,
  isSupervised,
  mayLand,
  type Night,
  nightlyOf,
  NIGHTS,
  now,
  pause,
  PUSH,
  read,
  readJson,
  running,
  startThread,
  switchFile,
  t3,
  UNDONE,
  USERDATA,
  WORK,
  write,
} from "./nights.ts";
import {
  begin,
  evening,
  forkMain,
  hold,
  known,
  made,
  modelOf,
  night,
  note,
  plain,
  requireTime,
  short,
  tell,
  upgradeOf,
} from "./tonight.ts";
import { mergeOf } from "./verify.ts";

/** The runs of this Mac's nights, which hold no claim against each other. */
const ourRuns = (): string[] =>
  NodeFS.readdirSync(NIGHTS).flatMap(
    (name) => readJson<Night>(NIGHTS, name, "night.json")?.run ?? [],
  );

/** The number that orders the Nightlies: 7026 in v0.1.19-nightly.20270105.7026. */
const numberOf = (tag: string): number => Number(/^v[\d.]+-nightly\.\d+\.(\d+)$/.exec(tag)?.[1]);
/** The newest Nightly that has an app for the Mac: its tag comes first, and the app some time later. */
const newestTag = (): string | undefined => {
  const { status, stdout, stderr } = NodeChildProcess.spawnSync(
    "gh",
    ["api", "repos/pingdotgg/t3code/releases?per_page=50"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 120_000 },
  );
  if (status !== 0) throw new Error(`GitHub did not list upstream's releases: ${stderr.trim()}`);
  const releases: ReadonlyArray<{
    readonly tag_name: string;
    readonly assets: ReadonlyArray<{ readonly name: string }>;
  }> = JSON.parse(stdout);
  return releases
    .filter(
      ({ tag_name: tag, assets }) =>
        numberOf(tag) > 0 &&
        assets.some(({ name }) => name === `T3-Code-${tag.slice(1)}-arm64.zip`),
    )
    .map(({ tag_name: tag }) => tag)
    .toSorted((one, other) => numberOf(other) - numberOf(one))[0];
};
/** What this Mac lacks for a night, or for the install that follows it: better known now than after the agents' work. */
const lacks = (): string[] => {
  const flows = NodePath.join(HOME, ".t3/workflows");
  const runs = (command: string, ...args: string[]) =>
    NodeChildProcess.spawnSync(command, args, { timeout: 60_000 }).status === 0;
  const mail = (ident: string) => /<(.*)>/.exec(git("var", ident))?.[1] ?? "";
  const theirs = git("log", "--first-parent", "-20", "--format=%ae", FORK_MAIN).split("\n");
  return [
    ...(read(flows, "upstream-upgrade.role") === "upgrader" ? [] : ["the role upgrader"]),
    ...(read(flows, "desktop-app.mode") === "official" ? [] : ["upstream's own app"]),
    ...(NodeFS.existsSync(NodePath.join(WORK, "job-proved"))
      ? []
      : ["a first install by the job with the owner there"]),
    ...(isSupervised() ? [] : [`a T3 project of ${CLONE} on Supervised`]),
    ...(/^[A-Z0-9_]*=pk_live_/m.test(read(CLONE, ".env")) ? [] : [`${CLONE}/.env with its key`]),
    // They go into a public repository.
    ...(["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"].every((ident) => theirs.includes(mail(ident)))
      ? []
      : ["the address that fork/main's commits have"]),
    ...["mise", "jq", "cargo", "mergiraf"].filter((command) => !runs(command, "--version")),
    ...(runs("gh", "auth", "status") ? [] : ["a login of gh"]),
  ];
};
/** The model of the second review: the newest Mythos that T3 has, else Fable. */
const secondModel = (): string => {
  const { providerInstances: { claudeAgent } = {} } =
    readJson<{
      providerInstances?: { claudeAgent?: { config?: { customModels?: { slug: string }[] } } };
    }>(USERDATA, "settings.json") ?? {};
  const numbers = (slug: string): string => slug.replace(/\d+/g, (part) => part.padStart(4, "0"));
  return (
    (claudeAgent?.config?.customModels ?? [])
      .map(({ slug }) => slug)
      .filter((slug) => /^claude-mythos-\d+(?:-\d+)*$/.test(slug))
      .toSorted((one, other) => (numbers(one) < numbers(other) ? 1 : -1))[0] ?? "fable"
  );
};
/** The earlier nights, the last one first. */
const earlier = (): string[] =>
  NodeFS.readdirSync(NIGHTS)
    .filter((name) => /^\d{4}-\d\d-\d\d$/.test(name) && name < NodePath.basename(night))
    .toSorted()
    .toReversed();
/** Ends the runs of earlier nights that still stand somewhere, as two would work in one clone. */
const endEarlier = (): string[] =>
  earlier().flatMap((name) => {
    const its = readJson<Night>(NIGHTS, name, "night.json");
    if (its?.state !== "running") return [];
    const shown = t3(["workflow", "show", its.run, "--json"]);
    const stands = shown.status === 0 && JSON.parse(shown.stdout).run.endedAt === null;
    if (
      stands &&
      t3(["workflow", "cancel", its.run, "--reason", "The next night begins"]).status !== 0
    )
      return hold(`the night of ${name} still stands at ${its.step}, and T3 does not end it`);
    const why = "the next night began";
    write(
      NodePath.join(NIGHTS, name, "night.json"),
      JSON.stringify({ ...its, state: "held", why }),
    );
    return stands ? [`The night of ${name} still stood at ${its.step}, and was ended.`] : [];
  });
/** The last question of a night's that the owner has not answered in its thread; null: none is open. */
const openQuestion = (): string | null => {
  const name = earlier().find(
    (one) => readJson<Night>(NIGHTS, one, "night.json")?.question !== undefined,
  );
  if (name === undefined) return null;
  const thread = readJson<{ thread?: string }>(NIGHTS, name, "morning.json")?.thread ?? "";
  const shown = t3(["thread", "show", thread, "--messages", "100", "--json"]);
  // A thread that is gone asks nothing any more.
  if (shown.status !== 0) return null;
  const { messages }: { messages: ReadonlyArray<{ role: string; createdBy: string }> } = JSON.parse(
    shown.stdout,
  );
  return messages.some(({ role, createdBy }) => role === "user" && createdBy === "user")
    ? null
    : `your answer in the report of ${name} is still open (${readJson<Night>(NIGHTS, name, "night.json")?.question}). A word there, and the next night goes on`;
};
/** Without the job that reports, a night would end in silence. After a sleep it needs some minutes. */
const requireMorning = (): void => {
  const isStale = () => now() - Number(read(NIGHTS, "tick")) > 30 * 60;
  for (let n = 0; n < 15 && isStale(); n++) pause(60);
  if (!isStale()) return;
  const why = "the job that reports the nights has not run for 30 minutes";
  startThread(
    `Tonight nothing runs: ${why}. An agent of the day must look into it (FORK.md, "The overnight run").\n\n---\n\nFor the agent of this thread: answer only that it is noted. Run nothing and change nothing.`,
  );
  hold(why);
};
/** Points the job of the morning at the scripts of this night, so that both halves are always of one age. */
const passScriptsOn = (): void => {
  const link = NodePath.join(NIGHTS, "bin");
  NodeFS.rmSync(`${link}.new`, { force: true });
  NodeFS.symlinkSync(`${NodePath.basename(night)}/bin`, `${link}.new`);
  NodeFS.renameSync(`${link}.new`, link);
};
/** What there is to do tonight, against what runs and what waits. */
const pick = (): void => {
  requireMorning();
  passScriptsOn();
  tell(...endEarlier());
  const open = openQuestion();
  if (open !== null) hold(open);
  let newest: string | undefined;
  for (let tries = 1; ; tries++)
    try {
      git("fetch", "--quiet", "--tags", "upstream");
      forkMain();
      newest = newestTag();
      break;
    } catch (error) {
      if (tries === 8) throw error;
      pause(3600);
    }
  const missing = lacks();
  if (missing.length > 0) hold(`this Mac lacks ${missing.join(", ")}`);
  const [version, start] = [running(), git("rev-parse", FORK_MAIN)];
  const runs =
    commitOf(version) ?? hold(`no clone noted the commit that ${version} was built from`);
  if (!isIn(runs, FORK_MAIN)) hold(`fork/main lacks changes that ${version} has`);
  const base = git("describe", "--tags", "--abbrev=0", "--match", "v*-nightly.*", FORK_MAIN);
  const target = newest !== undefined && numberOf(newest) > numberOf(base) ? newest : undefined;
  const waits = candidates().at(-1);
  const isDone =
    target === undefined
      ? [runs, waits?.commit, read(UNDONE)].includes(start)
      : waits !== undefined &&
        nightlyOf(waits.version) === numberOf(target) &&
        isIn(start, waits.commit);
  const branch = `upgrade/${numberOf(target ?? base)}-${NodePath.basename(night)}`;
  note(
    isDone
      ? { state: "nothing" }
      : { start, base, ...(target === undefined ? {} : { target, branch, second: secondModel() }) },
  );
};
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
  // Where nothing is to be merged, this is what the night builds.
  note({ start, ...(made.target === undefined ? { commit: start } : {}) });
};
/** Only `land` may put the night's merge on origin's fork/main, which was asked for just before. */
const refuseEarly = (merged: string, there: string): void => {
  if (!isIn(merged, FORK_MAIN)) return;
  markUnproven(upgradeOf(), there);
  hold(
    `fork/main on GitHub already has this night's merge, and no step of the night put it there. It is at ${short(there)}`,
  );
};
/** What an agent gives back that merged or mended. */
interface Upgraded {
  readonly outcome: "merged" | "owner" | "failed";
  readonly why: string;
  readonly question?: string;
  readonly dropped?: ReadonlyArray<{ readonly name: string; readonly why: string }>;
  readonly thread?: string;
}
/** Takes in what the agent left, on top of what others landed since; the gate then judges it. */
const join = (input: string): void => {
  const { outcome, why, question, dropped = [], thread }: Upgraded = JSON.parse(input);
  tell(`The merge was made by ${modelOf(thread)}.`);
  if (outcome !== "merged")
    hold(
      plain(why),
      outcome === "owner" ? plain(question ?? "what the line above says") : undefined,
    );
  if (git("status", "--porcelain") !== "" || read(CLONE, ".git/MERGE_HEAD") !== "")
    hold("its agent left work that is in no commit");
  const { target } = upgradeOf();
  const merged = mergeOf(git("rev-parse", `${target}^{commit}`))?.[0] ?? null;
  if (merged === null) return hold(`its agent left no merge of ${target}`);
  const there = forkMain();
  refuseEarly(merged, there);
  if (isIn(target, FORK_MAIN)) hold(`someone else merged ${target} into fork/main meanwhile`);
  // `verify` measures what was lost from there: what went before the merge, it would not see.
  if (!isIn(`${merged}^1`, FORK_MAIN)) hold("its agent changed fork/main before the merge");
  if (!isIn(FORK_MAIN, "HEAD")) {
    const message = "(fork) merge what fork/main got during the night";
    if (inClone(["merge", "--quiet", "--no-ff", "-m", message, there]).status !== 0) {
      git("merge", "--abort");
      hold(
        `fork/main moved to ${short(there)} during the night, and that conflicts with the merge`,
      );
    }
  }
  const commit = git("rev-parse", "HEAD");
  if (commit === made.gated) hold("its agent mended nothing of what the reviews found");
  note({
    start: there,
    merged,
    commit,
    dropped: { ...made.dropped, ...Object.fromEntries(dropped.map((one) => [one.name, one.why])) },
  });
};
/** Pushes the merge to fork/main: the very commit that passed every step, on top of the fork/main it was tested with. */
const push = (commit: string): void => {
  const there = forkMain();
  // A run that was cut off after its push.
  if (there === commit && made.pushing === commit) return;
  refuseEarly(known(made.merged, "merge"), there);
  if (there !== made.start)
    hold(
      `fork/main moved to ${short(there)} while the night tested its merge with ${short(known(made.start, "start"))}`,
    );
  if (!markUnproven(upgradeOf(), commit))
    hold("another run took the upgrade's claim, so nothing was pushed");
  note({ pushing: commit });
  // Plain, so GitHub refuses it if fork/main moved since.
  const { status, stderr } = inClone([...PUSH, "origin", `${commit}:refs/heads/fork/main`], {
    T3_FORK_LAND: commit,
  });
  // A lost answer is no refusal.
  if (status !== 0 && !(fetchForkMain() && isIn(commit, FORK_MAIN)))
    hold(`GitHub did not take the push of fork/main: ${stderr.trim()}`);
};
/** Holds the night to its order: what goes on was gated, reviewed, built and tried, and is one commit. */
const land = (): void => {
  const commit = known(made.commit, "commit");
  const { version, commit: built } = known(made.built, "build");
  // Without a merge there is nothing to review or to push: fork/main has what was built.
  const isMerge = made.target !== undefined;
  const proofs = {
    ...(isMerge ? { "the gate": made.gated, "the reviews": made.reviewed } : {}),
    "the build": built,
  };
  for (const [step, proved] of Object.entries(proofs))
    if (proved !== commit)
      hold(`${short(commit)} is not what passed ${step}, so it was not pushed`);
  if (made.tried !== version) hold(`${version} has passed no trial, so nothing was pushed`);
  if (isMerge && mayLand()) push(commit);
  note({ cleared: commit });
};

const STEPS: Readonly<Record<string, (input: string) => void>> = {
  pick,
  claim,
  ready,
  join,
  gate,
  review,
  build,
  trial,
  land,
  candidate,
};
const main = (): void => {
  const [name = "", run = "", input = "{}"] = process.argv.slice(2);
  const step = STEPS[name];
  if (step === undefined || run === "")
    return fail(`usage: overnight.ts ${Object.keys(STEPS).join("|")} <the workflow's run>`);
  if (NodePath.dirname(night) !== NIGHTS) return fail(`${night} is no night's folder in ${NIGHTS}`);
  process.umask(0o077);
  // Off, or a night that is not due: nothing runs, and nothing is told.
  if (!NodeFS.existsSync(switchFile) || !isDue(evening))
    return console.log(JSON.stringify({ state: "off" }));
  begin(name, run);
  try {
    requireTime();
    step(input);
  } catch (error) {
    note({
      state: "held",
      why: error instanceof Error ? error.message : String(error),
      ...(error instanceof Error && typeof error.cause === "string"
        ? { question: error.cause }
        : {}),
    });
  }
  console.log(JSON.stringify(made));
};

// Not `=== true`: a Node without it would do nothing and end with 0.
if (import.meta.main !== false) main();
