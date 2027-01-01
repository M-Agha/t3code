// What an upgrade's merges, and the plain commits after them, can lose while git says nothing: a file,
// a test, one side's edit. `verify` names each, until `--dropped` says that it is meant to go.
import { DIFF, git, gitTry, lines } from "./git.ts";
import { editsGone, inBoth, lost, testTitles, titlesLost, union, type Dropped } from "./losses.ts";
import {
  conflictsOf,
  GENERATED,
  withBase,
  type Conflicts,
  type Drivers,
  type Stages,
} from "./merge.ts";
import { todo } from "./verdict.ts";

// Test files as every runner here names them. The vendored repos' never run, and .github/scripts' run
// under `node --test`, in check:changed, when they change.
/** Upstream's stories (`apps/server/stories/`) are tests too: their package's `test` script runs them. */
export const isTestFile = (path: string): boolean =>
  /\.(?:test|spec|story)\.[cm]?[jt]sx?$/.test(path) && !/^(?:\.repos|\.github)\//.test(path);
export const isIn = (commit: string, ref: string): boolean =>
  gitTry("merge-base", "--is-ancestor", commit, ref) !== null;

/** What a commit or a tree holds at each path: its mode, its type and its object. */
type Files = ReadonlyMap<string, string>;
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
/** The text of a copy, as `treeAt` has it; null for one that is no blob, or none. */
const textOf = (copy?: string): string | null =>
  copy === undefined ? null : gitTry("cat-file", "blob", copy.split(" ")[2] ?? "");
const titlesAt = (ref: string, path: string): string[] => testTitles(textAt(ref, path) ?? "");

/** Files by their path before, and those paths by where they are now. */
interface Moves {
  readonly moved: ReadonlyMap<string, string>;
  readonly movedFrom: ReadonlyMap<string, string>;
}
const moves = new Map<string, Moves>();
/** The files that git sees as moved from `base` to `ref`, two ids or trees: read once. */
export const movesOf = (base: string, ref: string): Moves => {
  const key = `${base} ${ref}`;
  const known = moves.get(key);
  if (known !== undefined) return known;
  const moved = lines(
    git("-c", "core.quotePath=false", "diff", "-M", "--diff-filter=R", "--name-status", base, ref),
  ).map((line) => {
    const [, from = "", to = ""] = line.split("\t");
    return [from, to] as const;
  });
  const its = { moved: new Map(moved), movedFrom: new Map(moved.map(([from, to]) => [to, from])) };
  moves.set(key, its);
  return its;
};
const changedIn = (from: string, to: string): string[] =>
  lines(git("-c", "core.quotePath=false", ...DIFF, "--name-only", from, to));
/** The file that `at` has at `path`, as `ref` has it, at whatever path. */
const copyOf = (ref: string, at: string, path: string): string | undefined =>
  treeAt(ref).get(movesOf(ref, at).movedFrom.get(path) ?? path);

/** A file that git did not settle, with the copies git had of it. */
interface Open extends Stages {
  readonly file: string;
  /** Its path in git's own merge, which has `~<side>` added where a folder is in the way. */
  readonly at: string;
  /** Its path at the base. */
  readonly was: string;
}
/** A merge of the upgrade, beside git's own merge of the same commits. */
export interface Merge {
  readonly id: string;
  readonly ours: string;
  readonly heads: ReadonlyArray<string>;
  /** git's own merge, and the files it did not settle: a person may settle those, and no other. */
  readonly tree: string;
  readonly open: ReadonlyArray<Open>;
}
/** The target's merge, whose trial is `conflicts`, then those on top of it, on whichever branch. */
export const mergesFrom = async (
  merged: string,
  drivers: Drivers,
  conflicts: Conflicts,
): Promise<Merge[]> => {
  const byGit = { ...drivers, mergiraf: null };
  const merges: Merge[] = [];
  const onTop = ["--merges", "--ancestry-path", "--topo-order", "--reverse", `${merged}..HEAD`];
  for (const id of [merged, ...lines(git("rev-list", ...onTop))]) {
    const [ours = "", ...heads] = git("show", "-s", "--format=%P", id).split(" ");
    const open = new Map<string, Open>();
    let tree = ours;
    for (const head of heads) {
      // Of several heads git merges each into what it made of those before: a tree, which has no base.
      const base = git("merge-base", ours, head);
      const one =
        id === merged
          ? conflicts
          : await conflictsOf(tree, head, byGit, heads.length === 1 ? null : base);
      // mergiraf may write what git settles too. As it left it, nobody read that.
      const solved = one.solved.filter((file) => blob(id, file) === blob(one.tree, file));
      for (const at of [...one.byGit, ...solved]) {
        const [file = at] = [ours, head, tree].flatMap((side) =>
          at.includes(`~${side}`) ? [at.slice(0, at.lastIndexOf(`~${side}`))] : [],
        );
        const copies = one.stages.get(at) ?? {
          base: copyOf(base, one.tree, file),
          ours: copyOf(ours, one.tree, file),
          theirs: copyOf(head, one.tree, file),
        };
        const mover = copies.ours === undefined ? head : ours;
        const was = movesOf(base, mover).movedFrom.get(file) ?? file;
        open.set(at, { ...copies, file, at, was });
      }
      tree = one.plain;
    }
    merges.push({ id, ours, heads, tree, open: [...open.values()] });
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
  const merged = gitTry("merge-file", "-p", "-q", "--object-id", now, has, had);
  return (mode === its || mode === is) && merged !== null && merged === textOf(here);
};

/**
 * What the upgrade lost in silence, a problem for each kind. A merge changes only what git did not
 * settle, and that is held to git's own copies of both sides; from a merge on, no plain commit takes
 * away what came in from outside the upgrade. What HEAD has again is not lost.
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
  const asked = new Set<string>();
  const name = (items: ReadonlyArray<string>, what: string, had = new Set(named)) => {
    const fresh = [...new Set(items)]
      .filter((item) => !had.has(item) && !asked.has(item.split("::")[0] ?? ""))
      .toSorted();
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

  // Either answer to these loses something, so it is one question, and no rule below asks another.
  const choices = merges.flatMap(({ id, open }) =>
    open
      .filter(({ base, ours, theirs }) => base && (ours === undefined) !== (theirs === undefined))
      .map((one) => ({ ...one, now: movesOf(id, "HEAD").moved.get(one.file) ?? one.file })),
  );
  name(
    choices
      .map(({ file }) => file)
      .filter((file) => !dropped.path(file, "one side removed it, and the other changed it")),
    "one side removed these and the other changed them: keep or remove each, as you judge, and name it with --dropped <path> either way",
  );
  for (const { file, was, now } of choices) for (const path of [file, was, now]) asked.add(path);

  for (const { id, heads, tree, open } of merges) {
    const isTarget = id === merged;
    const [now, gits] = [treeAt(id), treeAt(tree)];
    const { moved } = movesOf(id, "HEAD");
    const since = (file: string) => moved.get(file) ?? file;
    const byHand = movesOf(tree, id).movedFrom;
    const isOpen = (file: string) => open.some(({ at }) => at === file);
    const said = isTarget
      ? ""
      : `lost since the merge ${id.slice(0, 11)} of ${heads.map((one) => one.slice(0, 11)).join(" and ")}: `;
    // FORK.md names the Nightly that the fork sits on, and the target's merge moves that line.
    const isBaseLine = (file: string) => {
      if (!isTarget || file !== "FORK.md") return false;
      const [is, was] = [id, tree].map((ref) => {
        const doc = textAt(ref, file) ?? "";
        return withBase(doc, target, 0) ?? doc;
      });
      return is === was;
    };
    name(
      changedIn(tree, id).filter(
        (file) =>
          // An open file's place can be another than git's.
          !isOpen(byHand.get(file) ?? file) &&
          !GENERATED.includes(file) &&
          !isBaseLine(file) &&
          !isBack(gits.get(file), now.get(file), atHead.get(since(file))) &&
          !dropped.path(file, "the merge has it otherwise than git"),
      ),
      `${said}git settled these, and the merge commit has them otherwise: take git's back (git show ${tree.slice(0, 11)}:<path>; a change of your own belongs in a commit after the merge), or name the file with --dropped <path>, also where it is back with changes`,
    );

    nameGone(
      said,
      open
        .filter(({ file, ours, theirs }) => (ours ?? theirs) !== undefined && !now.has(file))
        .filter(({ file }) => !atHead.has(since(file)))
        .map(({ file }) => file),
    );
    const had = new Set(named);
    const edits = isTarget
      ? { ours: "the fork's edit", theirs: "upstream's change" }
      : { theirs: "its edit", ours: "the edit made here before it" };
    for (const side of ["ours", "theirs"] as const)
      name(
        open
          .filter((one) => editsGone(one, now.get(one.file)).includes(side))
          // A file that changed since then is not as that merge left it, and nothing whole is asked of it.
          .filter(({ file }) => atHead.get(since(file)) === now.get(file))
          .map(({ file }) => file)
          .filter((file) => !dropped.path(file, `${edits[side]} is gone`)),
        `${said}${edits[side]} to these is gone, whole: put it back, or name the file with --dropped <path>`,
        had,
      );
    const copies = new Map(open.map((one) => [one.file, one]));
    nameTitles(
      said,
      open.map(({ file }) => file).filter((file) => now.has(file)),
      (file) => {
        const one = copies.get(file);
        const lostAt = (head: string | null) =>
          titlesLost({
            base: textOf(one?.base),
            before: textOf(one?.ours),
            target: textOf(one?.theirs),
            head,
          });
        return inBoth(lostAt(textAt(id, file)), lostAt(textAt("HEAD", since(file))));
      },
    );
  }

  // What came in from outside the upgrade, which its plain commits are held to; its own work is its own.
  const cameIn = merges.flatMap(({ id, ours, heads: [head = "", ...more] }) =>
    id === merged
      ? [ours, head].map((ref) => ({ ref, base: git("merge-base", ours, head) }))
      : [ours, head, ...more]
          .filter((ref) => !isIn(merged, ref))
          .map((ref) => ({ ref, base: git("merge-base", ref, ref === ours ? head : ours) })),
  );
  // Each run of plain commits: up to HEAD, or to a side of a merge that has the target's, as what landed
  // has not; and from the nearest merge, of which there is one, as a plain commit has one parent.
  const parents = merges.slice(1).flatMap(({ ours, heads }) => [ours, ...heads]);
  const runs = ["HEAD", ...parents.filter((one) => isIn(merged, one))].map((end) => ({
    start: git("rev-list", "--merges", "-1", end),
    end,
  }));
  for (const { start, end } of runs) {
    if (start === git("rev-parse", end)) continue;
    const [from, to] = [treeAt(start), treeAt(end)];
    const [run, later] = [movesOf(start, end), movesOf(end, "HEAD")];
    const atEnd = (file: string) => run.moved.get(file) ?? file;
    const since = (file: string) => later.moved.get(file) ?? file;
    const copyAt = (ref: string, path: string) => copyOf(ref, start, path);
    const sides = cameIn.filter(({ ref }) => isIn(ref, start));
    const landed = [merges[0]?.tree ?? "", ...sides.slice(2).map(({ ref }) => ref)];
    // No runner takes a test file whose name is no longer one: it is gone too.
    const isOff = (file: string, path: string) => isTestFile(file) && !isTestFile(path);
    nameGone(
      "",
      [...from.keys()].filter((file) => {
        const then = atEnd(file);
        const isGone = !to.has(then) || isOff(file, then);
        const isHere =
          atHead.has(file) || (isTestFile(file) && to.has(then) && isTestFile(since(then)));
        return isGone && !isHere && landed.some((ref) => copyAt(ref, file) !== undefined);
      }),
    );
    nameTitles(
      "",
      changedIn(start, end).filter((file) => from.has(file) && to.has(atEnd(file))),
      (file) => {
        const came = landed
          .map((ref) => testTitles(textOf(copyAt(ref, file)) ?? ""))
          .reduce(union, []);
        const had = inBoth(titlesAt(start, file), came);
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
      ]);
    const isOld = (file: string) => {
      const was = run.movedFrom.get(file) ?? file;
      const [kept, left, here] = [from.get(was), to.get(file), atHead.get(since(file))];
      if (kept === left || isBack(kept, left, here)) return false;
      const copies = olds.filter((ref) => copyAt(ref, was) === left);
      if (copies.length === 0 && kept !== undefined) return false;
      // A side's change went with it, unless a commit that has that side had the file so too.
      return sides.some(({ ref, base }) => {
        const [its, before] = [copyAt(ref, was), copyAt(base, was)];
        return (
          its !== before && !copies.some((old) => isIn(ref, old)) && !isBack(its, before, here)
        );
      });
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
