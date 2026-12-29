// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// verify: what stands between an upstream merge and its push. The quick checks come first and stop it
// together, as each needs a commit; then check:changed and the full suite, each test once; then what
// a person must still read.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { checkChanged } from "./checks.ts";
import { readCi } from "./ci.ts";
import { DIFF, diffBodies, fail, git, gitTry, lines, ROOT_DIR } from "./git.ts";
import { conflictsOf, GENERATED, withDrivers } from "./merge.ts";
import {
  freshProgress,
  nodeEnv,
  requireVp,
  runSuite,
  savedProgress,
  saveProgress,
  stopChildrenOnSignal,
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
const testFilesAt = (ref: string): string[] =>
  lines(git("-c", "core.quotePath=false", "ls-tree", "-r", "--name-only", ref)).filter(isTestFile);
/** What `before` has that `after` lacks, counted: two tests of one name need two matches. */
export const lost = (before: ReadonlyArray<string>, after: ReadonlyArray<string>): string[] => {
  const left = [...after];
  return before.filter((item) => {
    const at = left.indexOf(item);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
};
/** The names a test file gives its tests, read as text: `it("…")`, `test.each(…)("…")` and their kin. */
export const testTitles = (source: string): string[] =>
  [
    ...source.matchAll(
      /\b(?:it|test)(?:\.\w+)*(?:\((?:[^()]|\([^()]*\))*\))?\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g,
    ),
  ].map((match) => match[2] ?? "");
/** One test file at the four points of a merge; null where it does not exist. */
export interface Sides {
  /** The Nightly the fork sat on. */
  readonly base: string | null;
  /** The fork just before the merge. */
  readonly before: string | null;
  readonly target: string | null;
  readonly head: string | null;
}
/**
 * The tests HEAD lacks: the target's own, but for those the fork had already dropped, and the
 * fork's own additions.
 */
export const lostTitles = (sides: Sides): string[] => {
  const base = testTitles(sides.base ?? "");
  const before = testTitles(sides.before ?? "");
  return lost(
    [...lost(testTitles(sides.target ?? ""), lost(base, before)), ...lost(before, base)],
    testTitles(sides.head ?? ""),
  );
};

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
/** A binary file has no lines to compare: its content is. */
const binaryChanges = (
  base: string,
  before: string,
  target: string,
): Array<{ readonly path: string; readonly note: string }> => {
  const binaries = (from: string, to: string) =>
    lines(git("-c", "core.quotePath=false", ...DIFF, "--numstat", from, to)).flatMap((line) =>
      line.startsWith("-\t-\t") ? [line.slice(4)] : [],
    );
  const blob = (ref: string, path: string) =>
    gitTry("rev-parse", "--verify", "-q", `${ref}:${path}`);
  return [...new Set([...binaries(base, before), ...binaries(target, "HEAD")])]
    .filter((path) => blob(before, path) !== blob("HEAD", path))
    .map((path) => ({ path, note: "a binary file whose content differs" }));
};

const todo = (items: ReadonlyArray<string>): string =>
  items.map((item) => `\n  - [ ] ${item}`).join("");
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
  const at = (ref: string, path: string) => gitTry("show", `${ref}:${path}`);
  stopChildrenOnSignal();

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
  const { solved, byGit } = await withDrivers(async (drivers) => {
    const conflicts = await conflictsOf(before, targetSha, drivers);
    if (drivers.mergiraf === null)
      console.log("mergiraf does not start here, so what it solved alone is not marked.");
    return conflicts;
  });
  const remerge = `git show --remerge-diff ${merged.slice(0, 11)}`;
  const inMerge = lines(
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
  ).map((name) =>
    GENERATED.includes(name)
      ? `${name}: kept as the fork's; the quick checks hold it to its generator`
      : solved.includes(name)
        ? `${name}: merged by mergiraf alone`
        : byGit.includes(name)
          ? `${name}: resolved by hand`
          : `${name}: changed in the merge where nothing conflicted; that belongs in a commit after it${name === "FORK.md" ? ", but for the line on the Nightly the fork sits on" : ""}`,
  );
  console.log(
    inMerge.length === 0
      ? `- The merge resolved nothing by hand (${remerge} is empty).`
      : `- ${remerge}: how each conflict was resolved.${todo(inMerge)}`,
  );
  const patch = (from: string, to: string) =>
    diffBodies(git("-c", "core.quotePath=false", ...DIFF, "-U3", from, to));
  const changes = [
    ...patchChanges(patch(base, before), patch(targetSha, "HEAD")),
    ...binaryChanges(base, before, targetSha),
  ].map((change) => `${change.path}: ${change.note}`);
  console.log(
    changes.length === 0
      ? "- The fork's patch is the same before and after the merge, file by file."
      : `- ${changes.length} files whose fork patch the merge or a commit after it changed (git diff ${base.slice(0, 11)} ${before.slice(0, 11)} -- <file>, then git diff ${targetSha.slice(0, 11)} HEAD -- <file>).${todo(changes)}`,
  );

  console.log("\n== Quick checks");
  const problems: string[] = [];
  const replayed = await options.replayProblem();
  if (replayed !== null) problems.push(replayed);
  // scripts/fork/watch.ts belongs here once it exists: what upstream changed under each fork feature,
  // where an entry without an agent's verdict is a problem like the others.

  const now = new Set(testFilesAt("HEAD"));
  const had = new Set(testFilesAt(before));
  const upstreamHad = new Set(testFilesAt(base));
  const theirs = testFilesAt(targetSha).filter((file) => had.has(file) || !upstreamHad.has(file));
  const added = lines(
    git("-c", "core.quotePath=false", ...DIFF, "--name-only", "--diff-filter=AM", base, before),
  ).filter(isTestFile);
  const missing = [...new Set([...theirs, ...added])].filter(
    (file) => !now.has(file) && !options.dropped.includes(file),
  );
  if (missing.length > 0)
    problems.push(
      `${missing.length} test files of upstream's or the fork's are gone; name each one meant to go with --dropped <path>:${todo(missing)}`,
    );
  const titlesToRead: string[] = [];
  for (const file of lines(
    git("-c", "core.quotePath=false", ...DIFF, "--name-only", targetSha, "HEAD"),
  )) {
    if (!isTestFile(file) || !now.has(file)) continue;
    const sides = {
      base: at(base, file),
      before: at(before, file),
      target: at(targetSha, file),
      head: at("HEAD", file),
    };
    const titles = lostTitles(sides);
    if (titles.length === 0) continue;
    const line = `${file}: ${titles.map((title) => `"${title}"`).join(", ")}`;
    // The fork's own edit may have replaced a test; in a file it never edited, the merge lost it.
    if (sides.base === sides.before)
      problems.push(`upstream's tests are gone from a file the fork did not edit: ${line}`);
    else titlesToRead.push(line);
  }
  if (titlesToRead.length > 0)
    console.log(
      `- Tests of upstream's or the fork's that are gone from files the fork edits; read each.${todo(titlesToRead)}`,
    );
  for (const { file, within, guards } of MUST_RUN)
    if (!(at("HEAD", file) ?? "").includes(`describe("${within}"`))
      problems.push(`${file} has no describe("${within}"); it guards against ${guards}`);
  // Listing the tests loads the web app's Vite config, whose router plugin writes its route tree. One
  // that fails only prints it, so each file goes first: one that is still gone was not written.
  const inTree = (file: string) => NodePath.join(ROOT_DIR, file);
  for (const file of GENERATED) NodeFS.rmSync(inTree(file), { force: true });
  // It also builds the Vitest cache the runs below share: several starting at once race to (check-changed.ts).
  const listing = NodeChildProcess.spawnSync(requireVp(ROOT_DIR), ["test", "list", "--filesOnly"], {
    cwd: ROOT_DIR,
    encoding: "utf8",
    env: nodeEnv(),
    maxBuffer: 64 * 1024 * 1024,
  });
  const unwritten = GENERATED.filter((file) => !NodeFS.existsSync(inTree(file)));
  for (const file of unwritten) {
    gitTry("checkout", "HEAD", "--", file);
    problems.push(
      `\`vp test list --filesOnly\` did not write ${file}: its output says why, or upstream moved the file and GENERATED in scripts/fork/merge.ts has to follow`,
    );
  }
  for (const file of lines(git("diff", "--name-only", "--", ...GENERATED)))
    problems.push(
      `${file} was not what its generator writes; it is now, in the working tree: commit it`,
    );
  if (listing.status !== 0)
    fail(
      `vp test list failed (${listing.error?.message ?? listing.stderr.trim()}); run vp i first`,
    );
  const found = new Set([...listing.stdout.matchAll(/^\[.+\] (\S.*)$/gm)].map((match) => match[1]));
  const undiscovered = [...now].filter((file) => !found.has(file));
  if (undiscovered.length > 0)
    problems.push(`no Vite test project includes these, so no run would:${todo(undiscovered)}`);
  if (problems.length > 0) {
    console.log(
      `${problems.map((problem) => `- [ ] ${problem}`).join("\n")}\n\nverify stopped before check:changed and the suite: each of these takes a commit (or --dropped), and a new commit runs them anew.`,
    );
    return false;
  }
  console.log("They pass.");

  const save = () => saveProgress(path, progress);
  if (progress.checked !== true) {
    console.log("\n== check:changed");
    progress.checked = await checkChanged(target);
    save();
  } else console.log("\n== check:changed passed in the saved run");

  console.log(
    `\n== The full test suite (${options.packages.length} packages, ${now.size} test files)`,
  );
  const ci = readCi(head);
  if (ci.kind === "running") {
    console.log(`${ci.why}: verify --resume reads it once it has.`);
    return false;
  }
  console.log(
    ci.kind === "run"
      ? `Read from ${ci.what}; what it skipped or left out runs here.`
      : `It runs here: ${ci.why}.`,
  );
  const { sorted, onlyGitHub, files, unread, neverRan } = await runSuite({
    packages: options.packages,
    github: ci.kind === "run" ? ci.jobs : null,
    expected: [...now],
    targetSha,
    targetDir: `${ROOT_DIR}-verify-${options.build}`,
    progress,
    save,
  });
  const notRun = mustRunProblems(files);

  const list = (what: string, failures: ReadonlyArray<Sorted>) =>
    console.log(`- ${failures.length} ${what}${todo(failures.map(failureLine))}`);
  console.log(`\n== The suite, sorted`);
  list(
    `new failures: each failed at HEAD twice and passes at ${target}, or is not there.`,
    sorted.fresh,
  );
  list(`of upstream's own: each fails at HEAD and at ${target}.`, sorted.upstream);
  list("unsteady: each failed once and passed alone.", sorted.unsteady);
  if (onlyGitHub.length > 0)
    list(
      "that failed on GitHub and passed alone here: its runner's or Linux's own, or ours. Rerun its failed jobs there, then verify --resume; one that fails again is fixed in a commit.",
      onlyGitHub,
    );
  const broken = [
    ...(progress.checked ? [] : ["check:changed failed (its output is above)"]),
    ...(sorted.fresh.length > 0 ? [`${sorted.fresh.length} new failures`] : []),
    ...(onlyGitHub.length > 0 ? [`${onlyGitHub.length} failures only GitHub saw`] : []),
    ...unread.map((line) => `${line}: read its output above, then verify --resume`),
    ...(neverRan.length > 0 ? [`${neverRan.length} test files never ran:${todo(neverRan)}`] : []),
    ...notRun.map((line) => `must run, and did not: ${line}`),
  ];
  console.log(
    `\n== Still owed by a person (FORK.md)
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
