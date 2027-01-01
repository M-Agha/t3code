// What an upgrade's merges, and the plain commits after them, can lose while git says nothing: a file,
// a test, one side's edit. `verify` names each, until `--dropped` says that it is meant to go.
import { DIFF, git, gitTry, lines } from "./git.ts";
import {
  filesLost,
  inBoth,
  lost,
  testTitles,
  titlesLost,
  type Dropped,
  type Files,
  type Side,
} from "./losses.ts";
import { conflictsOf, GENERATED, withBase, type Drivers } from "./merge.ts";
import { todo } from "./verdict.ts";

// Test files as every runner here names them. The vendored repos' never run, and .github/scripts' run
// under `node --test`, in check:changed, when they change.
/** Upstream's stories (`apps/server/stories/`) are tests too: their package's `test` script runs them. */
export const isTestFile = (path: string): boolean =>
  /\.(?:test|spec|story)\.[cm]?[jt]sx?$/.test(path) && !/^(?:\.repos|\.github)\//.test(path);
export const isIn = (commit: string, ref: string): boolean =>
  gitTry("merge-base", "--is-ancestor", commit, ref) !== null;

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
export const blob = (ref: string, path: string): string | null => treeAt(ref).get(path) ?? null;
export const textAt = (ref: string, path: string): string | null =>
  treeAt(ref).has(path) ? git("show", `${ref}:${path}`) : null;
const titlesAt = (ref: string, path: string): string[] => testTitles(textAt(ref, path) ?? "");

/** The files that git sees as moved from `base` to `ref`. */
export const movesOf = (base: string, ref: string): Pick<Side, "moved" | "movedFrom"> => {
  const moved = lines(
    git("-c", "core.quotePath=false", "diff", "-M", "--diff-filter=R", "--name-status", base, ref),
  ).map((line) => {
    const [, from = "", to = ""] = line.split("\t");
    return [from, to] as const;
  });
  return { moved: new Map(moved), movedFrom: new Map(moved.map(([from, to]) => [to, from])) };
};
const changedIn = (from: string, to: string): string[] =>
  lines(git("-c", "core.quotePath=false", ...DIFF, "--name-only", from, to));
const sideOf = (base: string, ref: string): Side => ({
  files: treeAt(ref),
  changed: changedIn(base, ref),
  ...movesOf(base, ref),
});

/** A merge of the upgrade, beside git's own merge of the same commits. */
export interface Merge {
  readonly id: string;
  readonly ours: string;
  readonly heads: ReadonlyArray<string>;
  /** git's own merge, and the files it did not settle: a person may settle those, and no other. */
  readonly tree: string;
  readonly open: ReadonlyArray<string>;
}
/** The target's merge, then those on top of it, on whichever branch. */
export const mergesFrom = async (merged: string, drivers: Drivers): Promise<Merge[]> => {
  const merges: Merge[] = [];
  const onTop = ["--merges", "--ancestry-path", "--topo-order", "--reverse", `${merged}..HEAD`];
  for (const id of [merged, ...lines(git("rev-list", ...onTop))]) {
    const [ours = "", ...heads] = git("show", "-s", "--format=%P", id).split(" ");
    const its = id === merged ? drivers : { ...drivers, mergiraf: null };
    const open: string[] = [];
    let tree = ours;
    for (const head of heads) {
      // Of several heads git merges each into what it made of those before: a tree, which has no base.
      const base = heads.length === 1 ? null : git("merge-base", ours, head);
      const one = await conflictsOf(tree, head, its, base);
      // mergiraf may write what git settles too. As it left it, nobody read that.
      const solved = one.solved.filter((file) => blob(id, file) === blob(one.tree, file));
      open.push(...new Set([...one.byGit, ...solved]));
      tree = one.plain;
    }
    merges.push({ id, ours, heads, tree, open });
  }
  return merges;
};

/**
 * Whether `here` has all that `left` lacks of `kept`, whatever else has changed since: putting it in
 * once more changes nothing. Where that cannot be told (a conflict, a binary, a link), it has not.
 */
const isBack = (kept?: string, left?: string, here?: string): boolean => {
  if (here === kept) return true;
  if (kept === undefined || left === undefined || here === undefined) return false;
  const [[mode, , had = ""], [its, , has = ""], [is, , now = ""]] = [
    kept.split(" "),
    left.split(" "),
    here.split(" "),
  ];
  return (
    (mode === its || mode === is) &&
    gitTry("merge-file", "-p", "-q", "--object-id", now, has, had) ===
      gitTry("cat-file", "blob", now)
  );
};

/**
 * What the upgrade lost in silence, a problem for each kind. A merge changes only what git did not
 * settle, and that is held to the merge's own two sides; from a merge on, no plain commit takes a file
 * or a test away, or puts an older copy back. What HEAD has again is not lost.
 */
export const lossProblems = (
  merges: ReadonlyArray<Merge>,
  target: string,
  dropped: Dropped,
): string[] => {
  const atHead = treeAt("HEAD");
  const merged = merges[0]?.id ?? "";
  const problems: string[] = [];
  const named = new Set<string>();
  const name = (items: ReadonlyArray<string>, what: string, had = new Set(named)) => {
    const fresh = [...new Set(items)].filter((item) => !had.has(item)).toSorted();
    for (const item of fresh) named.add(item);
    if (fresh.length > 0) problems.push(`${what}:${todo(fresh)}`);
  };
  const nameGone = (said: string, files: ReadonlyArray<string>) =>
    name(
      files.filter((file) => !dropped.path(file, "the file is gone")),
      `${said}files of upstream's or the fork's are gone; name each one meant to go with --dropped <path>`,
    );
  const nameTitles = (
    said: string,
    files: ReadonlyArray<string>,
    lostOf: (file: string) => string[],
  ) =>
    name(
      files.filter(isTestFile).flatMap((file) =>
        lostOf(file)
          .filter((title) => !dropped.title(file, title, "the test is gone"))
          .map((title) => `${file}::${title}`),
      ),
      `${said}tests of upstream's or the fork's are gone: put each back, or name it with --dropped '<path>::<test>'`,
    );

  // What the upgrade did that no later commit is to be blamed for undoing: what it took from, and made.
  const steps: Array<{ readonly had: Files; readonly has: Files }> = [];
  for (const { id, ours, heads, tree, open } of merges) {
    const isTarget = id === merged;
    const [now, gits] = [treeAt(id), treeAt(tree)];
    const { moved } = movesOf(id, "HEAD");
    const since = (file: string) => moved.get(file) ?? file;
    const said = isTarget
      ? ""
      : `lost since the merge ${id.slice(0, 11)} of ${heads.map((one) => one.slice(0, 11)).join(" and ")}: `;
    // FORK.md names the Nightly that the fork sits on, and the target's merge moves that line.
    const isBaseLine = (file: string) => {
      const [is, was] = [id, tree].map((ref) => {
        const doc = textAt(ref, file) ?? "";
        return withBase(doc, target, 0) ?? doc;
      });
      return isTarget && file === "FORK.md" && is === was;
    };
    name(
      changedIn(tree, id).filter(
        (file) =>
          ![...open, ...GENERATED].includes(file) &&
          !isBaseLine(file) &&
          !isBack(gits.get(file), now.get(file), atHead.get(since(file))) &&
          !dropped.path(file, "the merge has it otherwise than git"),
      ),
      `${said}git settled these, and the merge commit has them otherwise: take git's back (git show ${tree.slice(0, 11)}:<path>; a change of your own belongs in a commit after the merge), or name the file with --dropped <path>`,
    );

    const only = (isIts: (file: string) => boolean): Files =>
      new Map([...gits].filter(([file]) => isIts(file)));
    steps.push({ had: only((file) => !open.includes(file)), has: now });

    if (open.length === 0) continue;
    const [theirs = ""] = heads;
    const [before, other] = isTarget ? [ours, theirs] : [theirs, ours];
    const [its, others] = isTarget
      ? ["the fork's edit", "upstream's change"]
      : ["its edit", "the edit made here before it"];
    const base = git("merge-base", before, other);
    const [fork, upstream] = [sideOf(base, before), sideOf(base, other)];
    // A file that changed since then is not as that merge left it, and nothing whole is asked of it.
    const asLeft = open.filter((file) => atHead.get(since(file)) === now.get(file));
    const { gone, forks, upstreams } = filesLost({
      base: treeAt(base),
      fork,
      upstream,
      head: now,
      merged: gits,
      conflicts: open,
    });
    steps.push({ had: only((file) => gone.includes(file)), has: now });
    nameGone(
      said,
      asLeft.filter((file) => gone.includes(file)),
    );
    const had = new Set(named);
    for (const [edits, edit, how] of [
      [forks, its, "(or a file it had removed is back): put it back"],
      [upstreams, others, "(or a file it removed is still here): take it in"],
    ] as const)
      name(
        asLeft.filter((file) => edits.includes(file) && !dropped.path(file, `${edit} is gone`)),
        `${said}${edit} to these is gone, whole ${how}, or name the file with --dropped <path>`,
        had,
      );
    nameTitles(
      said,
      open.filter((file) => now.has(file)),
      (file) => {
        // Either side can have moved it: each has it at a path of its own.
        const old = upstream.movedFrom.get(file) ?? fork.movedFrom.get(file) ?? file;
        const lostAt = (ref: string, path: string) =>
          titlesLost({
            base: textAt(base, old),
            before: textAt(before, fork.moved.get(old) ?? old),
            target: textAt(other, upstream.moved.get(old) ?? old),
            head: textAt(ref, path),
          });
        return inBoth(lostAt(id, file), lostAt("HEAD", since(file)));
      },
    );
  }

  // Each run of plain commits: up to HEAD, or to a side of a merge that has the target's, as what landed
  // has not; and from the nearest merge, of which there is one, as a plain commit has one parent.
  const sides = merges.slice(1).flatMap(({ ours, heads }) => [ours, ...heads]);
  const runs = ["HEAD", ...sides.filter((side) => isIn(merged, side))].map((end) => ({
    start: git("rev-list", "--first-parent", "--merges", "-1", end),
    end,
  }));
  steps.push(...runs.map(({ start, end }) => ({ had: treeAt(start), has: treeAt(end) })));
  for (const { start, end } of runs) {
    const [from, to] = [treeAt(start), treeAt(end)];
    const [run, later] = [movesOf(start, end), movesOf(end, "HEAD")];
    const atEnd = (file: string) => run.moved.get(file) ?? file;
    const since = (file: string) => later.moved.get(file) ?? file;
    nameGone(
      "",
      [...from.keys()].filter((file) => !to.has(atEnd(file)) && !atHead.has(file)),
    );
    nameTitles(
      "",
      changedIn(start, end).filter((file) => from.has(file) && to.has(atEnd(file))),
      (file) => {
        const had = titlesAt(start, file);
        const now = titlesAt("HEAD", since(atEnd(file)));
        return inBoth(lost(had, titlesAt(end, atEnd(file))), lost(had, now));
      },
    );
    // What the run started from was made of: the merges it has, their sides, and the bases of those.
    const olds = merges
      .filter(({ id }) => isIn(id, start))
      .flatMap(({ id, ours, heads }) => [
        id,
        ours,
        ...heads.flatMap((head) => [head, git("merge-base", ours, head)]),
      ])
      .map((ref) => ({ files: treeAt(ref), ...movesOf(ref, start) }));
    const isOld = (file: string) => {
      const was = run.movedFrom.get(file) ?? file;
      const [kept, left] = [from.get(was), to.get(file)];
      if (kept === left || isBack(kept, left, atHead.get(since(file)))) return false;
      // To undo what a merge or a commit of the upgrade did puts no old copy back.
      const isUndone = steps.some(
        ({ had, has }) =>
          has.get(was) === kept && (kept === undefined ? had.has(was) : had.get(was) === left),
      );
      if (isUndone) return false;
      const copies = olds.map((old) => old.files.get(old.movedFrom.get(was) ?? was));
      return copies.some((copy) => copy !== undefined && (copy === left || kept === undefined));
    };
    name(
      [...to.keys()].filter(
        (file) =>
          !GENERATED.includes(file) && isOld(file) && !dropped.path(file, "an older copy is back"),
      ),
      "a commit after the merge put these back to an older copy (or a file that was removed): undo that, or name the file with --dropped <path>",
    );
  }
  return problems;
};
