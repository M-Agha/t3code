// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// verify: what stands between an upstream merge and its push. The quick checks come first and stop it
// together, as each needs a commit; then check:changed and the full suite, each test once; then what
// a person must still read.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { checkChanged } from "./checks.ts";
import { readCi } from "./ci.ts";
import { DIFF, diffBodies, git, gitTry, lines, ROOT_DIR, statusNow } from "./git.ts";
import { droppedBy, lost, type Dropped } from "./losses.ts";
import { conflictsOf, GENERATED, withDrivers } from "./merge.ts";
import { blob, isTestFile, lossProblems, movesOf, textAt } from "./merges.ts";
import type { FileRun } from "./report.ts";
import {
  askedOf,
  asker,
  cleanUpOnExit,
  freshProgress,
  idle,
  nodeEnv,
  requireVp,
  runChild,
  runSuite,
  togetherAsker,
  savedProgress,
  saveProgress,
  undoneOnExit,
  worktrees,
  type Elsewhere,
} from "./suite.ts";
import { jobLine, todo, verdictOf } from "./verdict.ts";

/**
 * Fork tests that guard a break nothing else reports: the merge is clean, the types hold, and the
 * feature is off. verify stops when one is gone or did not run, whoever renamed or skipped it.
 */
export const MUST_RUN: ReadonlyArray<MustRun> = [
  {
    file: "apps/server/src/orchestration-v2/UsageLimitRecoveryWorker.fork.test.ts",
    within: "early resume when the account has room",
    guards:
      "upstream's decider refusing a resume before the reset, silently (FORK.md, early resume)",
  },
  {
    file: "apps/server/src/orchestration-v2/UsageLimitRecoveryWorker.fork.test.ts",
    within: "earlyResumeSince",
    guards: "early resume never finding room (FORK.md, early resume)",
  },
];
export interface MustRun {
  readonly file: string;
  /** The `describe` that holds them. */
  readonly within: string;
  readonly guards: string;
}
/** The must-run tests that a suite did not run: none passed or failed there, or one did not run. */
export const mustRunProblems = (
  ran: ReadonlyMap<string, FileRun>,
  wanted: ReadonlyArray<MustRun> = MUST_RUN,
): string[] =>
  wanted.flatMap(({ file, within, guards }) => {
    const run = ran.get(file);
    const inside = (name: string) => name.startsWith(`${within} > `);
    const count = [...(run?.passed ?? []), ...(run?.failed ?? []).map(({ test }) => test)].filter(
      inside,
    ).length;
    const notRun = run === undefined ? [] : idle(run).filter(inside);
    return count > 0 && notRun.length === 0
      ? []
      : [
          `${file} > ${within}: ${notRun.length > 0 ? `${notRun.length} did not run (${notRun[0]})` : "no test ran"}; it guards against ${guards}`,
        ];
  });

export interface VerifyState {
  readonly rebasing: boolean;
  readonly merging: boolean;
  /** Tracked changes or untracked files git does not ignore: check:changed reads the working tree. */
  readonly dirty: boolean;
  /** The commit checked out: its files are what the tests read, so no other can be checked. */
  readonly head: string;
  /** The commit `--head` names; null without it. */
  readonly wanted: string | null;
}
/** Why `verify` must not run; null when it may. It checks one commit, on any branch or none. */
export const verifyRefusal = (state: VerifyState): string | null => {
  if (state.rebasing) return "a rebase is in progress: finish or abort it before verifying";
  if (state.merging)
    return "the merge is not committed: resolve its conflicts, then git commit --no-verify --no-edit";
  if (state.dirty)
    return "the working tree has changes or untracked files: check:changed would check them, not the commits; commit or remove them first";
  const head = state.head.slice(0, 11);
  if (state.wanted !== null && state.wanted !== state.head)
    return `--head is ${state.wanted.slice(0, 11)}, and ${head} is checked out: verify checks the files on disk; check that commit out`;
  return null;
};
/** The target's merge that HEAD has, made either way round, before its parents; null when there is none. */
export const mergeOf = (target: string): ReadonlyArray<string> | null =>
  lines(git("rev-list", "--merges", "--parents", "HEAD", `^${target}`))
    .map((line) => line.split(" "))
    .find(([, ...parents]) => parents.includes(target)) ?? null;
/**
 * Why the upgrade is to be made anew; null for the one history verify judges: a merge of the target into
 * what fork/main was, and plain commits after it. Another merge could lose what came in by it, or excuse
 * what the upgrade lost.
 */
export const shapeRefusal = (
  target: string,
  targetSha: string,
  [merged = "", ...parents]: ReadonlyArray<string>,
): string | null => {
  const merges = (...range: string[]) =>
    lines(git("rev-list", "--topo-order", "--merges", ...range));
  const short = (id: string) => id.slice(0, 11);
  const [later] = merges("HEAD", `^${merged}`);
  // origin's was just fetched.
  const [below] = merges(`${merged}^1`, "^refs/remotes/origin/fork/main");
  // A clone need not have a fork/main of its own. By its short name it could be a remote's: `fork`'s `main`.
  // One made after the lines below were printed stops them at the switch.
  const own = gitTry("rev-parse", "--verify", "-q", "refs/heads/fork/main");
  const ahead = ["refs/heads/fork/main", "refs/remotes/origin/fork/main"]
    .filter((ref) => (gitTry("rev-list", "-1", ref, "^HEAD") ?? "") !== "")
    .map((ref) => ref.replace(/^refs\/(?:heads|remotes)\//, ""));
  const head = short(git("rev-parse", "HEAD"));
  const of = `that of ${target} (${short(merged)})`;
  const why =
    parents.length !== 2 || parents[1] !== targetSha
      ? `${short(merged)} is no merge of ${target} alone into the fork`
      : later !== undefined
        ? `${short(later)} is a merge after ${of}`
        : below !== undefined
          ? `${short(below)} is a merge before ${of} that origin's fork/main does not have: push that upgrade first if it passed, else this one stands on one that never did`
          : ahead.length > 0
            ? `${ahead.join(" and ")} has commits that ${head} lacks, and its push would be refused or lose them`
            : null;
  if (why === null) return null;
  // HEAD by its id, as it can be another commit where the lines run; fork/main is the same in every worktree,
  // and may have gained a commit. The ids in the names keep an old end from passing for a new one. A line that
  // fails stops the rest, as the same lines run again would move fork/main off what was committed since, and
  // git calls a pick beside an open merge still in progress once that is settled.
  const keeps = [
    [`keep/head-${head}`, head],
    ...(own === null ? [] : [[`keep/main-${short(own)}`, "heads/fork/main"]]),
  ];
  return `${why}. verify takes one merge of ${target} into fork/main and plain commits after it. Make the upgrade anew, in the checkout that has fork/main; the old ends keep a name:
${keeps.map(([name, end]) => `  git branch ${name} ${end} &&`).join("\n")}
  git switch ${own === null ? "-c" : "-C"} fork/main origin/fork/main &&
  node scripts/fork/upstream-sync.ts merge --target ${target} &&
  git cherry-pick --topo-order --no-merges ${keeps.map(([name]) => name).join(" ")} ^fork/main
Where merge stops on conflicts, settle and commit them, then run the last line. Run it too where merge says that ${target} is the fork's base: origin's fork/main has it. "empty commit set passed" at the end means that there was nothing to bring over. Delete the keep/ branches by hand once verify passed.`;
};
const filesAt = (ref: string): string[] =>
  lines(git("-c", "core.quotePath=false", "ls-tree", "-r", "--name-only", ref));
/** How the fork's patch to each file differs across the merge; a file whose patch is the same is left out. */
export const patchChanges = (
  before: ReadonlyMap<string, ReadonlyArray<string>>,
  after: ReadonlyMap<string, ReadonlyArray<string>>,
): Array<{ readonly path: string; readonly note: string }> => {
  const own = (body: ReadonlyArray<string>) => body.filter((line) => !line.startsWith(" "));
  return [...new Set([...before.keys(), ...after.keys()])].toSorted().flatMap((path) => {
    const was = before.get(path);
    const now = after.get(path);
    if (was === undefined) return [{ path, note: "new in the fork's patch" }];
    if (now === undefined) return [{ path, note: "the fork no longer changes it" }];
    if (was.join("\n") === now.join("\n")) return [];
    const gone = lost(own(was), own(now)).length;
    const come = lost(own(now), own(was)).length;
    return [
      {
        path,
        note:
          gone + come === 0
            ? "only upstream's lines around the fork's"
            : `the fork's own lines: ${come} new, ${gone} gone`,
      },
    ];
  });
};
/** One side's patch: the hunk lines of each text file, and the binary files, which have none. */
interface Patch {
  readonly text: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly binary: ReadonlyArray<string>;
}
const patchOf = (from: string, to: string): Patch => ({
  text: diffBodies(git("-c", "core.quotePath=false", ...DIFF, "-U3", from, to)),
  binary: lines(git("-c", "core.quotePath=false", ...DIFF, "--numstat", from, to)).flatMap((line) =>
    line.startsWith("-\t-\t") ? [line.slice(4)] : [],
  ),
});
/** What the nights' gate (gate.ts) looks for in what `verify` prints. */
export const SAYS = {
  accepted: "== Accepted with --dropped",
  sorted: "== The suite, sorted",
  file: "the file is gone",
  edit: "the fork's edit is gone",
  change: "upstream's change is gone",
};
const acceptedReport = ({ accepted }: Dropped): string =>
  accepted().length === 0
    ? ""
    : `\n${SAYS.accepted}: say why in the upgrade's report${todo(accepted())}\n`;

export const verifyMerge = async (options: {
  readonly target: string;
  readonly targetSha: string;
  readonly build: number;
  readonly merged: string;
  readonly packages: ReadonlyArray<string>;
  readonly dropped: ReadonlyArray<string>;
  readonly resume: boolean;
  /** surface's check at HEAD. */
  readonly replayProblem: () => Promise<string | null>;
}): Promise<boolean> => {
  const { target, targetSha, merged } = options;
  const head = git("rev-parse", "HEAD");
  const before = git("rev-parse", `${merged}^1`);
  const base = git("merge-base", before, targetSha);
  const dropped = droppedBy(options.dropped);
  cleanUpOnExit();

  // The saved run is found before the quick checks: a mistyped --resume is told at once.
  const path = NodePath.join(
    git("rev-parse", "--path-format=absolute", "--git-common-dir"),
    "upstream-sync",
    `verify-${options.build}.json`,
  );
  const saved = savedProgress(path, head, targetSha);
  if (options.resume && typeof saved === "string") console.log(`Nothing to resume: ${saved}.`);
  if (!options.resume && typeof saved !== "string")
    console.log("A run of this commit is saved; this one starts over (--resume goes on with it).");
  const progress =
    options.resume && typeof saved !== "string" ? saved : freshProgress(head, targetSha);

  // An advisory, never a refusal: a newer install record proves nothing.
  const mtime = (name: string) =>
    NodeFS.statSync(NodePath.join(ROOT_DIR, name), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (mtime("node_modules/.pnpm/lock.yaml") < mtime("pnpm-lock.yaml"))
    console.log(
      "node_modules/.pnpm/lock.yaml is older than pnpm-lock.yaml (or missing): run vp i if you have not since the merge.",
    );

  console.log(`\n== What the merge of ${target} left to read`);
  const conflicts = await withDrivers(async (drivers) => {
    const found = await conflictsOf(before, targetSha, drivers);
    if (drivers.without !== null)
      console.log(`${drivers.without}, so what it solved alone is not marked.`);
    return found;
  });
  const { solved, byGit, left, tree } = conflicts;
  /** Settled by mergiraf, and in the merge commit as it left it. */
  const byMergiraf = (name: string) =>
    solved.includes(name) && blob(merged, name) === blob(tree, name);
  const howResolved = (name: string): string => {
    if (GENERATED.includes(name))
      return "kept as the fork's; the quick checks hold it to its generator";
    if (byMergiraf(name)) return "merged by mergiraf alone";
    if (![...solved, ...byGit, ...left].includes(name))
      return `changed in the merge where nothing conflicted; that belongs in a commit after it${name === "FORK.md" ? ", but for the line on the Nightly the fork sits on" : ""}`;
    const result = blob(merged, name);
    if (result === blob(before, name)) return "kept as the fork's";
    if (result === blob(targetSha, name)) return "taken from upstream";
    return solved.includes(name)
      ? "mergiraf merged it, and the merge commit has it otherwise"
      : "resolved by hand";
  };
  const remerge = `git show --remerge-diff ${merged.slice(0, 11)}`;
  // git's own diff of the merge leaves out a conflict whose answer is what git left in the tree: one
  // side of a binary, or the file the other side deleted.
  const inMerge = [
    ...new Set([
      ...lines(
        git(
          "-c",
          "core.quotePath=false",
          "show",
          "--no-show-signature",
          "--remerge-diff",
          "--name-only",
          "--format=",
          merged,
        ),
      ),
      ...byGit,
      ...left,
    ]),
  ]
    .toSorted()
    .map((name) => `${name}: ${howResolved(name)}`);
  console.log(
    inMerge.length === 0
      ? `- The merge resolved nothing by hand (${remerge} is empty).`
      : `- ${remerge}: how each conflict was resolved.${todo(inMerge)}`,
  );
  const fork = patchOf(base, before);
  const forkNow = patchOf(targetSha, "HEAD");
  const changed = patchChanges(fork.text, forkNow.text);
  const changes = [
    ...changed,
    ...[...new Set([...fork.binary, ...forkNow.binary])]
      .filter((name) => blob(before, name) !== blob("HEAD", name))
      .map((name) => ({ path: name, note: "a binary file whose content differs" })),
  ].map((change) => `${change.path}: ${change.note}`);
  console.log(
    changes.length === 0
      ? "- The fork's patch is the same before and after the merge, file by file."
      : `- ${changes.length} files whose fork patch the merge or a commit after it changed (git diff ${base.slice(0, 11)} ${before.slice(0, 11)} -- <file>, then git diff ${targetSha.slice(0, 11)} HEAD -- <file>).${todo(changes)}`,
  );

  const folder = `${ROOT_DIR}-verify-${options.build}`;
  const elsewhere = {
    target: { sha: targetSha, name: "the target", where: "at the target", dir: folder },
    before: {
      sha: before,
      name: "the old head",
      where: "before the merge",
      dir: `${folder}-before`,
    },
    base: { sha: base, name: "the base", where: "at the base", dir: `${folder}-base` },
  } satisfies Record<string, Elsewhere>;
  const beside = worktrees(options.resume ? Object.values(elsewhere) : []);

  console.log("\n== Quick checks");
  const problems: string[] = [];
  const replayed = await options.replayProblem();
  if (replayed !== null) problems.push(replayed);
  // scripts/fork/watch.ts belongs here once it exists: what upstream changed under each fork feature,
  // where an entry without an agent's verdict is a problem like the others.

  const { movedFrom } = movesOf(base, targetSha);
  const oldPath = (file: string) => movedFrom.get(file) ?? file;
  problems.push(...lossProblems(merged, conflicts, target, dropped));
  for (const { file, within, guards } of MUST_RUN)
    if (!(textAt("HEAD", file) ?? "").includes(`describe("${within}"`))
      problems.push(`${file} has no describe("${within}"); it guards against ${guards}`);
  // Listing the tests loads the web app's Vite config, whose router plugin writes its route tree. One
  // that fails only prints it, so each file goes first: one that is still gone was not written.
  const inTree = (file: string) => NodePath.join(ROOT_DIR, file);
  const vp = requireVp(ROOT_DIR);
  const restore = () => GENERATED.forEach((file) => gitTry("checkout", "HEAD", "--", file));
  const listed = undoneOnExit(restore);
  for (const file of GENERATED) NodeFS.rmSync(inTree(file), { force: true });
  // It also builds the Vitest cache the runs below share: several starting at once race to (check-changed.ts).
  const listPath = `${path}.files`;
  const listing = await runChild(vp, ["test", "list", "--filesOnly", `--json=${listPath}`], {
    cwd: ROOT_DIR,
    env: nodeEnv(),
  });
  const unwritten = GENERATED.filter((file) => !NodeFS.existsSync(inTree(file)));
  if (listing.exit !== 0 || unwritten.length > 0) restore();
  listed();
  if (listing.exit !== 0)
    problems.push(
      `vp test list failed, so no test file or generated file could be checked; run vp i first:\n${listing.output.trim().split("\n").slice(-20).join("\n")}`,
    );
  for (const file of listing.exit === 0 ? unwritten : [])
    problems.push(
      `\`vp test list --filesOnly\` did not write ${file}: its output says why, or upstream moved the file and GENERATED in scripts/fork/merge.ts has to follow`,
    );
  for (const file of lines(git("diff", "--name-only", "--", ...GENERATED)))
    problems.push(
      `${file} was not what its generator writes; it is now, in the working tree: commit it`,
    );
  const listedFiles: ReadonlyArray<{ readonly file: string }> =
    listing.exit === 0 ? JSON.parse(NodeFS.readFileSync(listPath, "utf8")) : [];
  NodeFS.rmSync(listPath, { force: true });
  const found = new Set(listedFiles.map(({ file }) => file));
  const now = filesAt("HEAD").filter(isTestFile);
  const undiscovered = listing.exit === 0 ? now.filter((file) => !found.has(inTree(file))) : [];
  if (undiscovered.length > 0)
    problems.push(`no Vite test project includes these, so no run would:${todo(undiscovered)}`);
  if (problems.length > 0) {
    console.log(
      `${problems.map((problem) => `- [ ] ${problem}`).join("\n")}\n\nverify stopped before check:changed and the suite: each of these takes a commit (or --dropped), and a new commit runs them anew.${acceptedReport(dropped)}`,
    );
    beside.close();
    return false;
  }
  console.log("They pass.");

  // What git says is changed in the checkout since the start. What ran may then be of other files, though
  // an edit is put back: so the saved run goes, and nothing of this one is saved again.
  const moved: string[] = [];
  const watchCheckout = (): void => {
    if (moved.length > 0) return;
    const at = git("rev-parse", "HEAD");
    if (at !== head) moved.push(`${at.slice(0, 11)} is checked out`);
    moved.push(...statusNow());
    if (moved.length === 0) return;
    NodeFS.rmSync(path, { force: true });
    console.log(
      `\nThe checkout changed (${moved[0]}): this run cannot pass. Stop it and start over.`,
    );
  };
  const save = () => {
    watchCheckout();
    if (moved.length === 0) saveProgress(path, progress);
  };
  const ask = asker(progress, save, beside);
  if (progress.checked !== true) {
    console.log("\n== check:changed");
    const openAt = (at: Elsewhere) => async () => {
      await beside.open(at);
      return at.dir;
    };
    const { passed, excused, doubted } = await checkChanged(
      target,
      base,
      openAt(elsewhere.target),
      openAt(elsewhere.before),
    );
    progress.checked = passed;
    progress.excused = excused;
    progress.doubted = doubted;
    save();
  } else console.log("\n== check:changed passed in the saved run");

  console.log(
    `\n== The full test suite (${options.packages.length} packages, ${now.length} test files)`,
  );
  const ci = readCi(head);
  if (ci.kind === "running") {
    const red = ci.left.filter(({ todo }) => todo !== null);
    console.log(
      `${ci.why}. verify --resume reads it once it has ended.${red.map((one) => `\n${jobLine(one)}.`).join("")}`,
    );
    beside.close();
    return false;
  }
  console.log(
    ci.kind === "run"
      ? `Read from ${ci.what}; what it skipped or left out runs here.`
      : `It runs here: ${ci.why}.`,
  );
  for (const one of ci.left)
    if (one.todo === null) console.log(`${jobLine(one)}: not read, its files run here.`);
  const suite = await runSuite({
    packages: options.packages,
    github: ci.kind === "run" ? ci.files : null,
    expected: now,
    dropped: options.dropped,
    target: elsewhere.target,
    ask,
    progress,
    save,
  });

  console.log("\n== Tests that ran before the merge or run at the target, and not here");
  const old = readCi(before);
  console.log(
    old.kind === "run"
      ? `The old head's tests are read from ${old.what}; a file with a sign of a stopped test is asked here too, unless both runs have it whole and green.${old.left
          .filter(({ unread, comparable }) => unread !== true && comparable !== true)
          .map((one) => `\nIt is not whole: ${jobLine(one)}. A rerun may mend that: ${one.todo}.`)
          .join("")}`
      : `The old head is asked here, about files with a skipped test, a changed fork patch or a title without a test alone: ${old.why}.`,
  );
  const verdict = await verdictOf({
    suite,
    target,
    mustRun: mustRunProblems(suite.files),
    steps: progress,
    ci,
    old,
    changed: new Set(changed.map((change) => change.path).filter(isTestFile)),
    oldPath,
    textNow: (file) => NodeFS.readFileSync(NodePath.join(ROOT_DIR, file), "utf8"),
    textAt,
    at: elsewhere,
    ask,
    asked: askedOf(progress),
    askAll: togetherAsker(progress, save, beside, ask),
    dropped,
  });
  watchCheckout();
  const { sorted } = verdict;
  const broken = [
    ...verdict.broken.map(({ line }) => line),
    ...(moved.length > 0
      ? [
          `the checkout did not stay at ${head.slice(0, 11)} while verify ran, so what ran may be of other files. Check it out as committed and start over:${todo(moved.slice(0, 20))}`,
        ]
      : []),
  ];
  const { github, here } = verdict.oldRuns;
  if (old.kind === "run")
    console.log(`The old head: ${github} files read from GitHub's run, ${here} asked here.`);
  console.log(`\n${SAYS.sorted}`);
  for (const { line } of sorted) console.log(`- ${line}`);
  console.log(
    `${acceptedReport(dropped)}${
      dropped.idle().length === 0
        ? ""
        : `\n--dropped took nothing by these names: ${dropped
            .idle()
            .map((name) => `'${name}'`)
            .join(", ")}. A name is taken as its line prints it.\n`
    }\n== Still owed by a person (FORK.md)
- Read what the merge left to read, listed at the top.
- FORK.md: correct every note the merge made wrong, and add the seams you re-applied.
- Live check on an isolated .t3, after migrate-dev-db.
${
  broken.length === 0
    ? `- Build with scripts/fork/build.sh; once all of this is done, push: git push origin ${head}:refs/heads/fork/main`
    : `\nverify FAILED:\n${broken.map((line) => `- [ ] ${line}`).join("\n")}`
}`,
  );
  // Last: three folders with their packages take a while to remove, and nothing waits for it.
  beside.close();
  return broken.length === 0;
};
