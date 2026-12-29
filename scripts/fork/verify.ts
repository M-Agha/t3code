// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// verify: what stands between an upstream merge and its push. The quick checks come first and stop it
// together, as each needs a commit; then check:changed and the full suite, each test once; then what
// a person must still read.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { checkChanged } from "./checks.ts";
import { readCi } from "./ci.ts";
import { DIFF, diffBodies, git, gitTry, lines, ROOT_DIR } from "./git.ts";
import { droppedBy, lost, lostNames, testTitles, type Dropped } from "./losses.ts";
import { conflictsOf, GENERATED, withDrivers } from "./merge.ts";
import { stoppedTests } from "./stopped.ts";
import {
  asker,
  cleanUpOnExit,
  freshProgress,
  joinReports,
  nodeEnv,
  requireVp,
  runChild,
  runSuite,
  saidOf,
  sameWords,
  togetherAsker,
  savedProgress,
  saveProgress,
  undoneOnExit,
  worktrees,
  type Elsewhere,
  type FileRun,
  type Sorted,
} from "./suite.ts";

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
/** The must-run tests that a suite did not run: none passed or failed there, or one was skipped. */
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
    const skipped = (run?.skipped ?? []).filter(inside);
    return count > 0 && skipped.length === 0
      ? []
      : [
          `${file} > ${within}: ${skipped.length > 0 ? `${skipped.length} skipped (${skipped[0]})` : "no test ran"}; it guards against ${guards}`,
        ];
  });

export interface VerifyState {
  readonly rebasing: boolean;
  readonly merging: boolean;
  /** Tracked changes or untracked files git does not ignore: check:changed reads the working tree. */
  readonly dirty: boolean;
  readonly branch: string;
}
/** Why `verify` must not run; null when it may. It checks fork/main, whole and committed. */
export const verifyRefusal = (state: VerifyState): string | null => {
  if (state.rebasing) return "a rebase is in progress: finish or abort it before verifying";
  if (state.merging)
    return "the merge is not committed: resolve its conflicts, then git commit --no-verify --no-edit";
  if (state.dirty)
    return "the working tree has changes or untracked files: check:changed would check them, not the commits; commit or remove them first";
  if (state.branch !== "fork/main")
    return `HEAD is ${state.branch}, not fork/main: verify checks the merged fork/main; check it out`;
  return null;
};
/** The commit on fork/main's own line that merged `target`; null when there is none. */
export const mergeOf = (target: string): string | null => {
  const merges = lines(
    git("rev-list", "--first-parent", "--merges", "--parents", "HEAD", `^${target}`),
  );
  for (const line of merges) {
    const [merge = "", , second] = line.split(" ");
    if (second === target) return merge;
  }
  return null;
};

// Test files as every runner here names them. The vendored repos' never run, and .github/scripts' run
// under `node --test`, in check:changed, when they change.
/** Upstream's stories (`apps/server/stories/`) are tests too: their package's `test` script runs them. */
const isTestFile = (path: string): boolean =>
  /\.(?:test|spec|story)\.[cm]?[jt]sx?$/.test(path) && !/^(?:\.repos|\.github)\//.test(path);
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
const blob = (ref: string, path: string): string | null =>
  gitTry("rev-parse", "--verify", "-q", `${ref}:${path}`);
const textAt = (ref: string, path: string): string | null => gitTry("show", `${ref}:${path}`);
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
/** What a commit or a tree holds at each path: its mode and its object. */
const treeOf = (ref: string): ReadonlyMap<string, string> =>
  new Map(
    git("ls-tree", "-r", "-z", ref)
      .split("\0")
      .filter((entry) => entry !== "")
      .map((entry) => {
        const at = entry.indexOf("\t");
        return [entry.slice(at + 1), entry.slice(0, at)] as const;
      }),
  );
/** One side of a merge, against the base. */
interface Side {
  readonly files: ReadonlyMap<string, string>;
  /** Every path it added, changed or removed. */
  readonly changed: ReadonlyArray<string>;
  /** Files it moved, by their path at the base, and those paths by where it moved them. */
  readonly moved: ReadonlyMap<string, string>;
  readonly movedFrom: ReadonlyMap<string, string>;
}
const sideOf = (base: string, ref: string): Side => {
  const moved = lines(
    git("-c", "core.quotePath=false", "diff", "-M", "--diff-filter=R", "--name-status", base, ref),
  ).map((line) => {
    const [, from = "", to = ""] = line.split("\t");
    return [from, to] as const;
  });
  return {
    files: treeOf(ref),
    changed: lines(git("-c", "core.quotePath=false", ...DIFF, "--name-only", base, ref)),
    moved: new Map(moved),
    movedFrom: new Map(moved.map(([from, to]) => [to, from])),
  };
};
/** What a merge or the commits after it lost while git said nothing, a problem for each kind. */
const lossProblems = (sides: {
  readonly base: string;
  readonly before: string;
  readonly target: string;
  readonly fork: Side;
  readonly upstream: Side;
  /** git's own merge of the two, and the files it stopped on. */
  readonly merge: { readonly tree: string; readonly conflicts: ReadonlyArray<string> };
  readonly dropped: Dropped;
}): string[] => {
  const { base, before, target, fork, upstream, dropped } = sides;
  const now = treeOf("HEAD");
  const upstreamHad = treeOf(base);
  const merged = treeOf(sides.merge.tree);
  const nowAt = (path: string, other: Side) =>
    now.has(path) ? path : (other.moved.get(path) ?? path);
  /**
   * The files whose change by `one` HEAD has nothing of: the other side's stands there, or one that
   * `one` had removed. git's own merge is the judge of what nobody lost; mergiraf's is not, as
   * no one has read it.
   */
  const changesGone = (one: Side, other: Side) =>
    one.changed.flatMap((path) => {
      const file = nowAt(path, other);
      const here = now.get(file);
      if (here === undefined || GENERATED.includes(file)) return [];
      if (here === merged.get(file) && !sides.merge.conflicts.includes(file)) return [];
      return !one.files.has(path) ||
        [file, one.movedFrom.get(path) ?? path].some((at) => other.files.get(at) === here)
        ? [file]
        : [];
    });
  const forkFiles = fork.changed
    .filter((path) => fork.files.has(path))
    .map((path) => nowAt(path, upstream));
  // What the fork had dropped before the merge stays dropped.
  const theirs = [...upstream.files.keys()].filter(
    (file) => fork.files.has(file) || !upstreamHad.has(file),
  );
  const gone = [...theirs, ...forkFiles].filter((file) => !now.has(file));
  const paths = (files: ReadonlyArray<string>, what: string) =>
    [...new Set(files)].filter((file) => !dropped.path(file, what)).toSorted();
  const titles = new Set([
    ...lines(git("-c", "core.quotePath=false", ...DIFF, "--name-only", target, "HEAD")),
    ...forkFiles,
  ])
    .values()
    .filter((file) => isTestFile(file) && now.has(file))
    .flatMap((file) => {
      const old = upstream.movedFrom.get(file) ?? file;
      const names = (text: string | null) => testTitles(text ?? "");
      return lostNames({
        base: names(textAt(base, old)),
        before: names(textAt(before, old)),
        target: names(textAt(target, file)),
        head: names(textAt("HEAD", file)),
      })
        .filter((title) => !dropped.title(file, title, "the test is gone"))
        .map((title) => `${file}::${title}`);
    })
    .toArray();
  const problem = (items: ReadonlyArray<string>, what: string) =>
    items.length === 0 ? [] : [`${what}:${todo(items)}`];
  const lostFiles = paths(gone, "the file is gone");
  return [
    ...problem(
      lostFiles,
      `${lostFiles.length} files of upstream's or the fork's are gone; name each one meant to go with --dropped <path>`,
    ),
    ...problem(
      paths(changesGone(fork, upstream), "the fork's edit is gone"),
      "the fork's edit to these is gone, whole (or a file it had removed is back): put it back, or name the file with --dropped <path>",
    ),
    ...problem(
      paths(changesGone(upstream, fork), "upstream's change is gone"),
      "upstream's change to these is gone, whole (or a file it removed is still here): take it in, or name the file with --dropped <path>",
    ),
    ...problem(
      titles,
      "tests of upstream's or the fork's are gone: put each back, or name it with --dropped '<path>::<test>'",
    ),
  ];
};

const todo = (items: ReadonlyArray<string>): string =>
  items.map((item) => `\n  - [ ] ${item}`).join("");
const acceptedReport = ({ accepted }: Dropped): string =>
  accepted().length === 0
    ? ""
    : `\n== Accepted with --dropped: say why in the upgrade's report${todo(accepted())}\n`;
const failureLine = ({ pkg, file, test, message }: Sorted): string =>
  `${pkg ?? "root"}: ${file}${test === null ? "" : ` > ${test}`}: ${message}`;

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
  const { solved, byGit, left, tree, plain } = await withDrivers(async (drivers) => {
    const conflicts = await conflictsOf(before, targetSha, drivers);
    if (drivers.without !== null)
      console.log(`${drivers.without}, so what it solved alone is not marked.`);
    return conflicts;
  });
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
  const beside = worktrees(options.resume ? Object.values(elsewhere).map(({ dir }) => dir) : []);

  console.log("\n== Quick checks");
  const problems: string[] = [];
  const replayed = await options.replayProblem();
  if (replayed !== null) problems.push(replayed);
  // scripts/fork/watch.ts belongs here once it exists: what upstream changed under each fork feature,
  // where an entry without an agent's verdict is a problem like the others.

  const upstream = sideOf(base, targetSha);
  const oldPath = (file: string) => upstream.movedFrom.get(file) ?? file;
  problems.push(
    ...lossProblems({
      base,
      before,
      target: targetSha,
      fork: sideOf(base, before),
      upstream,
      merge: { tree: plain, conflicts: byGit },
      dropped,
    }),
  );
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
  const listing = await runChild(vp, ["test", "list", "--filesOnly"], {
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
  const found = new Set([...listing.stdout.matchAll(/^\[.+\] (\S.*)$/gm)].map((match) => match[1]));
  const now = filesAt("HEAD").filter(isTestFile);
  const undiscovered = listing.exit === 0 ? now.filter((file) => !found.has(file)) : [];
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

  const save = () => saveProgress(path, progress);
  const ask = asker(progress, save, beside);
  if (progress.checked !== true) {
    console.log("\n== check:changed");
    const { passed, excused } = await checkChanged(target, base, async () => {
      await beside.open(elsewhere.target);
      return elsewhere.target.dir;
    });
    progress.checked = passed;
    progress.excused = excused;
    save();
  } else console.log("\n== check:changed passed in the saved run");

  console.log(
    `\n== The full test suite (${options.packages.length} packages, ${now.length} test files)`,
  );
  const ci = readCi(head);
  if (ci.kind === "running") {
    console.log(`${ci.why}: verify --resume reads it once it has.`);
    beside.close();
    return false;
  }
  console.log(
    ci.kind === "run"
      ? `Read from ${ci.what}; what it skipped or left out runs here.`
      : `It runs here: ${ci.why}.`,
  );
  if (ci.kind === "run")
    for (const job of ci.mac) console.log(`GitHub's ${job}: not read, its files run here.`);
  const { sorted, files, packageOf, unread, unreadThere, neverRan } = await runSuite({
    packages: options.packages,
    github: ci.kind === "run" ? ci.jobs : null,
    expected: now,
    target: elsewhere.target,
    ask,
    progress,
    save,
  });
  const notRun = mustRunProblems(files);

  console.log("\n== Tests that ran before the merge or run at the target, and not here");
  const old = readCi(before);
  console.log(
    old.kind === "run"
      ? `The old head's tests are read from ${old.what}; what that leaves open is asked here.`
      : `The old head is asked here, about files with a skipped test, a changed fork patch, or fewer tests than titles alone: ${old.why}.`,
  );
  const was =
    old.kind === "run" ? joinReports(Object.values(old.jobs).map((run) => run.files ?? {})) : null;
  const { stopped, mute } = await stoppedTests({
    now: files,
    packageOf,
    was,
    onGitHub: ci.kind === "run",
    changed: new Set(changed.map((change) => change.path).filter(isTestFile)),
    oldPath,
    textAt,
    at: elsewhere,
    askAll: togetherAsker(progress, save, beside, ask),
  });
  beside.close();
  const unanswered = mute
    .filter(({ file, where }) => !dropped.path(file, `${where} gave no report of it`))
    .map(({ file, where }) => `${file}: ${where} gave no report of it to compare`);
  const notRunning = stopped
    .filter(({ file, test }) => !dropped.test(file, test, "it does not run"))
    .map(({ file, test, where }) => `${file}::${test}: ${where}`);
  const otherwise = sorted.otherwise.filter(
    ({ file, test }) =>
      !(test === null
        ? dropped.path(file, "it fails at the target for another reason")
        : dropped.test(file, test, "it fails at the target for another reason")),
  );

  // Red there before the merge, in the same words: the merge did not make it, and a rerun changes nothing.
  const thereBefore = ({ file, test }: Sorted) => saidOf(was?.[oldPath(file)], test);
  const wasRed = (one: Sorted) => thereBefore(one).some((said) => sameWords(said, one.message));
  const redBefore = sorted.onlyGitHub.filter(wasRed);
  const redNow = sorted.onlyGitHub.filter((one) => !wasRed(one));

  const list = (what: string, failures: ReadonlyArray<Sorted>) =>
    console.log(`- ${failures.length} ${what}${todo(failures.map(failureLine))}`);
  console.log(`\n== The suite, sorted`);
  if (progress.excused.length > 0)
    console.log(
      `- ${progress.excused.length} steps of check:changed that fail at ${target} the same way, upstream's own:${todo(progress.excused)}`,
    );
  list(
    `new failures: each failed at HEAD twice and passes at ${target}, or is not there.`,
    sorted.fresh,
  );
  list(`of upstream's own: each fails at HEAD and at ${target}.`, sorted.upstream);
  list("unsteady: each failed once and passed alone.", sorted.unsteady);
  if (otherwise.length > 0)
    console.log(
      `- ${otherwise.length} that fail at ${target} too, for another reason, which can hide what the fork broke. Fix it, or name it with --dropped '<path>::<test>'.${todo(otherwise.map(({ file, test, message, there }) => `${file}${test === null ? "" : `::${test}`}: ${message} (there: ${there})`))}`,
    );
  if (redBefore.length > 0)
    list(
      "red on GitHub before this merge too: each failed there at the old head with the same message, and passed alone here or is skipped here.",
      redBefore,
    );
  if (redNow.length > 0)
    list(
      `that failed on GitHub and passed alone here or are skipped here: its runner's or Linux's own, or ours. Rerun its failed jobs there, then verify --resume; one that fails again is fixed in a commit.${old.kind === "run" ? "" : ` Whether one was red there before the merge cannot be told: ${old.why}.`}`,
      redNow.map((one) => {
        const [said] = thereBefore(one);
        return said === undefined
          ? one
          : { ...one, message: `${one.message} (before the merge: ${said})` };
      }),
    );
  const broken = [
    ...(progress.checked ? [] : ["check:changed failed (its output is above)"]),
    ...(sorted.fresh.length > 0 ? [`${sorted.fresh.length} new failures`] : []),
    ...(redNow.length > 0 ? [`${redNow.length} failures only GitHub saw`] : []),
    ...unread.map((line) => `${line}: read its output above, then verify --resume`),
    ...(ci.kind === "run"
      ? unreadThere.map(
          (line) =>
            `${line}: read ${ci.url}, then ${ci.rerun}, and verify --resume once it has ended`,
        )
      : []),
    ...(neverRan.length > 0 ? [`${neverRan.length} test files never ran:${todo(neverRan)}`] : []),
    ...notRun.map((line) => `must run, and did not: ${line}`),
    ...(otherwise.length > 0
      ? [`${otherwise.length} failures the target has for another reason`]
      : []),
    ...(notRunning.length > 0
      ? [
          `${notRunning.length} tests stopped running: put each back, or name it in full with --dropped '<path>::<test>':${todo(notRunning)}`,
        ]
      : []),
    ...(unanswered.length > 0
      ? [
          `${unanswered.length} files whose tests cannot be compared: read the output above, or name each with --dropped <path>:${todo(unanswered)}`,
        ]
      : []),
  ];
  console.log(
    `${acceptedReport(dropped)}\n== Still owed by a person (FORK.md)
- Read what the merge left to read, listed at the top.
- FORK.md: correct every note the merge made wrong, and add the seams you re-applied.
- Live check on an isolated .t3, after migrate-dev-db.
${
  broken.length === 0
    ? "- Build with scripts/fork/build.sh; once all of this is done, push: git push origin fork/main"
    : `\nverify FAILED:\n${broken.map((line) => `- [ ] ${line}`).join("\n")}`
}`,
  );
  return broken.length === 0;
};
