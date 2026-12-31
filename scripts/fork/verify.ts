// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// verify: what stands between an upstream merge and its push. The quick checks come first and stop it
// together, as each needs a commit; then check:changed and the full suite, each test once; then what
// a person must still read.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { checkChanged } from "./checks.ts";
import { readCi } from "./ci.ts";
import { DIFF, diffBodies, git, gitTry, lines, ROOT_DIR, statusNow } from "./git.ts";
import {
  droppedBy,
  filesLost,
  inBoth,
  lost,
  nowAt,
  testTitles,
  titlesLost,
  type Dropped,
  type Files,
  type Side,
} from "./losses.ts";
import { conflictsOf, GENERATED, withDrivers } from "./merge.ts";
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
  /** Which of fork/main here and origin's, just fetched, has commits that `head` lacks. */
  readonly lacks: ReadonlyArray<string>;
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
  if (state.lacks.length > 0)
    return `${state.lacks.join(" and ")} has commits that ${head} lacks: the push of ${head} would be refused or lose them; take them in with git merge ${state.lacks[0]}, on the upgrade, and not the other way round`;
  return null;
};
/** The commit on HEAD's own line that merged `target`; null when there is none. */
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
/** The two sides of a merge; one of several heads is as many. */
interface Sided {
  readonly merge: string;
  readonly ours: string;
  readonly theirs: string;
}
/** The merges made on top of `merged`, on whichever branch, newest first. */
const mergesOn = (merged: string): Sided[] =>
  lines(git("rev-list", "--merges", "--ancestry-path", `${merged}..HEAD`)).flatMap((merge) => {
    const [ours = "", ...heads] = git("show", "-s", "--format=%P", merge).split(" ");
    return heads.map((theirs) => ({ merge, ours, theirs }));
  });
/**
 * The old heads: fork/main as it was without the target, at origin, here, and wherever this clone saw
 * origin's before, beside what the target was merged into. Only those that no other one has: mostly one.
 */
const oldHeads = (merged: string, first: string): string[] => {
  const origin = "refs/remotes/origin/fork/main";
  const seen = [
    ["rev-parse", "--verify", "--quiet", origin],
    ["rev-parse", "--verify", "--quiet", "refs/heads/fork/main"],
    ["rev-list", "--walk-reflogs", origin],
  ].flatMap((asked) => lines(gitTry(...asked) ?? ""));
  // What HEAD has beyond `first`, but for the target's merge and all on top of it.
  const old = new Set(lines(git("rev-list", "HEAD", `^${first}`)));
  for (const one of [merged, ...lines(git("rev-list", "--ancestry-path", `${merged}..HEAD`))])
    old.delete(one);
  const all = [...new Set(seen)].filter((one) => old.has(one));
  const newest = lines(git("merge-base", "--independent", first, ...all));
  return [...all, first].filter((one) => newest.includes(one));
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
const treeOf = (ref: string): Files =>
  new Map(
    git("ls-tree", "-r", "-z", ref)
      .split("\0")
      .filter((entry) => entry !== "")
      .map((entry) => {
        const at = entry.indexOf("\t");
        return [entry.slice(at + 1), entry.slice(0, at)] as const;
      }),
  );
const trees = new Map<string, Files>();
/** `treeOf`, read once: no commit changes, and verify makes none. */
const treeAt = (ref: string): Files => {
  const tree = trees.get(ref) ?? treeOf(ref);
  trees.set(ref, tree);
  return tree;
};
// The tree says whether a file is there, so that a git that fails stops the tool, and reads as no answer.
const blob = (ref: string, path: string): string | null => treeAt(ref).get(path) ?? null;
const textAt = (ref: string, path: string): string | null =>
  treeAt(ref).has(path) ? git("show", `${ref}:${path}`) : null;
const sideOf = (base: string, ref: string): Side => {
  const moved = lines(
    git("-c", "core.quotePath=false", "diff", "-M", "--diff-filter=R", "--name-status", base, ref),
  ).map((line) => {
    const [, from = "", to = ""] = line.split("\t");
    return [from, to] as const;
  });
  return {
    files: treeAt(ref),
    changed: lines(git("-c", "core.quotePath=false", ...DIFF, "--name-only", base, ref)),
    moved: new Map(moved),
    movedFrom: new Map(moved.map(([from, to]) => [to, from])),
  };
};
/** What HEAD is held to: `before` is the fork's side and `target` upstream's, or the two of one merge. */
interface Held {
  readonly before: string;
  readonly target: string;
  /** Where the two are compared: HEAD, or that merge, of which only what HEAD still lacks is lost. */
  readonly at: string;
  /** git's own merge of the two, and the files it stopped on. */
  readonly merge: { readonly tree: string; readonly conflicts: ReadonlyArray<string> };
  /** How its lines begin, and what they call the edits of the two. */
  readonly said: string;
  readonly edits: {
    readonly before: string;
    /** Left out where nothing but `before`'s is asked for: no file, no test, no edit of the target's. */
    readonly target?: string;
  };
}
/**
 * What was lost at `held.at` while git said nothing, and HEAD still lacks, a problem for each kind.
 * What is in `named` is left out, and what it names goes in. `landed` is the old head.
 */
const lossProblems = (
  held: Held,
  landed: string,
  dropped: Dropped,
  named: Set<string>,
): string[] => {
  const { before, target, edits } = held;
  const base = git("merge-base", before, target);
  const [fork, upstream] = [sideOf(base, before), sideOf(base, target)];
  const now = treeAt(held.at);
  const [atHead, { moved }] = [treeAt("HEAD"), sideOf(held.at, "HEAD")];
  const since = (file: string) => moved.get(file) ?? file;
  const merged = treeAt(held.merge.tree);
  const { gone, forks, upstreams } = filesLost({
    base: treeAt(base),
    fork,
    upstream,
    head: now,
    merged,
    conflicts: held.merge.conflicts,
  });
  // What the old head changed or took away since this merge is asked of the old head's own copy.
  const from = git("merge-base", landed, before);
  const landing = sideOf(from, landed);
  const isLandedSince = (file: string) =>
    treeAt(from).has(file) &&
    treeAt(from).get(file) !== landing.files.get(landing.moved.get(file) ?? file);
  // What git's own merge took away was one side's choice, though the one base above does not show it.
  // But a file that git moved, as with a folder the other side renamed, is not taken away.
  const placed = new Set(
    [...merged].flatMap(([path, entry]) =>
      fork.files.has(path) || upstream.files.has(path) ? [] : [entry],
    ),
  );
  const isGitsOwn = (file: string) =>
    !merged.has(file) && !placed.has(fork.files.get(file) ?? upstream.files.get(file) ?? "");
  // A file that changed since then is not as that merge left it, and nothing whole is asked of it.
  const paths = (files: ReadonlyArray<string>, what: string) =>
    [...new Set(files)]
      .filter(
        (file) =>
          atHead.get(since(file)) === now.get(file) &&
          !isLandedSince(file) &&
          !dropped.path(file, what),
      )
      .toSorted();
  const had = new Set(named);
  const fresh = (items: ReadonlyArray<string>) => items.filter((item) => !had.has(item));
  const problem = (items: ReadonlyArray<string>, what: string) => {
    for (const item of items) named.add(item);
    return items.length === 0 ? [] : [`${held.said}${what}:${todo(items)}`];
  };
  const lostEdits = problem(
    fresh(paths(forks, `${edits.before} is gone`)),
    `${edits.before} to these is gone, whole (or a file it had removed is back): put it back, or name the file with --dropped <path>`,
  );
  if (edits.target === undefined) return lostEdits;
  const titles = new Set([
    ...lines(git("-c", "core.quotePath=false", ...DIFF, "--name-only", target, held.at)),
    ...fork.changed.map((path) => nowAt(path, now, upstream)),
  ])
    .values()
    .filter((file) => isTestFile(file) && now.has(file))
    .flatMap((file) => {
      // Either side can have moved it: each has it at a path of its own.
      const old = upstream.movedFrom.get(file) ?? fork.movedFrom.get(file) ?? file;
      const lostAt = (ref: string, path: string) =>
        titlesLost({
          base: textAt(base, old),
          before: textAt(before, fork.moved.get(old) ?? old),
          target: textAt(target, upstream.moved.get(old) ?? old),
          head: textAt(ref, path),
        });
      const titlesAt = (ref: string, path: string) => testTitles(textAt(ref, path) ?? "");
      const meant = [
        ...(merged.has(file) ? lostAt(held.merge.tree, file) : []),
        ...lost(titlesAt(from, old), titlesAt(landed, landing.moved.get(old) ?? old)),
      ];
      return lost(inBoth(lostAt(held.at, file), lostAt("HEAD", since(file))), meant)
        .filter((title) => !dropped.title(file, title, "the test is gone"))
        .map((title) => `${file}::${title}`);
    })
    .toArray();
  const lostFiles = fresh(
    paths(
      gone.filter((file) => !isGitsOwn(file)),
      "the file is gone",
    ),
  );
  return [
    ...problem(
      lostFiles,
      `${lostFiles.length} files of upstream's or the fork's are gone; name each one meant to go with --dropped <path>`,
    ),
    ...lostEdits,
    ...problem(
      fresh(paths(upstreams, `${edits.target} is gone`)),
      `${edits.target} to these is gone, whole (or a file it removed is still here): take it in, or name the file with --dropped <path>`,
    ),
    ...problem(
      fresh(titles),
      "tests of upstream's or the fork's are gone: put each back, or name it with --dropped '<path>::<test>'",
    ),
  ];
};

const acceptedReport = ({ accepted }: Dropped): string =>
  accepted().length === 0
    ? ""
    : `\n== Accepted with --dropped: say why in the upgrade's report${todo(accepted())}\n`;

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
  const first = git("rev-parse", `${merged}^1`);
  const [before = first, ...others] = oldHeads(merged, first);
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
  const { solved, byGit, left, tree, held, landed } = await withDrivers(async (drivers) => {
    const conflicts = await conflictsOf(first, targetSha, drivers);
    if (drivers.without !== null)
      console.log(`${drivers.without}, so what it solved alone is not marked.`);
    const heldTo = async (its: Omit<Held, "merge">): Promise<Held> => {
      const { plain, byGit } = await conflictsOf(its.before, its.target, drivers);
      return { ...its, merge: { tree: plain, conflicts: byGit } };
    };
    // Two old heads count as one: git's own merge of them, a commit that no branch gets.
    let landed = before;
    for (const other of others) {
      const { plain } = await conflictsOf(landed, other, drivers);
      const by = ["-c", "user.name=verify", "-c", "user.email=verify@localhost"];
      landed = git(...by, "commit-tree", plain, "-p", landed, "-p", other, "-m", "the old heads");
    }
    const [its, forks] = [{ before: landed, at: "HEAD", said: "" }, "the fork's edit"];
    const held = [
      await heldTo({
        ...its,
        target: targetSha,
        edits: { before: forks, target: "upstream's change" },
      }),
    ];
    // What landed after the target's merge is an edit of its own beside what that had.
    if (landed !== first)
      held.push(await heldTo({ ...its, target: merged, edits: { before: forks } }));
    for (const { merge, ours, theirs } of mergesOn(merged))
      held.push(
        await heldTo({
          before: theirs,
          target: ours,
          at: merge,
          said: `lost since the merge ${merge.slice(0, 11)} of ${theirs.slice(0, 11)}: `,
          edits: { before: "its edit", target: "the edit made here before it" },
        }),
      );
    return { ...conflicts, held, landed };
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
    if (result === blob(first, name)) return "kept as the fork's";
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
  if (before !== first)
    console.log(
      `- fork/main moved on to ${before.slice(0, 11)} before the upgrade was on it: that is the old head below.`,
    );
  for (const other of others)
    console.log(
      `- ${other.slice(0, 11)} is an old head too, and ${before.slice(0, 11)} lacks it: HEAD is held to the files, edits and test titles of both, but what ran at ${other.slice(0, 11)} alone is not compared.`,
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

  const { movedFrom } = sideOf(base, targetSha);
  const oldPath = (file: string) => movedFrom.get(file) ?? file;
  const named = new Set<string>();
  for (const one of held) problems.push(...lossProblems(one, landed, dropped, named));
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
  console.log("\n== The suite, sorted");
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
