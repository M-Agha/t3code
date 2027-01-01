// What an upgrade's merges, and the plain commits after them, can lose while git says nothing: a file,
// a test, one side's edit. `verify` names each, until `--dropped` says that it is meant to go.
import { DIFF, git, gitTry, lines } from "./git.ts";
import { broughtNames, inBoth, lost, testTitles, type Dropped } from "./losses.ts";
import { conflictsOf, GENERATED, withBase, type Conflicts, type Drivers } from "./merge.ts";
import { todo } from "./verdict.ts";

// Test files as every runner here names them. The vendored repos' never run, and .github/scripts' run
// under `node --test`, in check:changed, when they change.
/** Upstream's stories (`apps/server/stories/`) are tests too: their package's `test` script runs them. */
export const isTestFile = (path: string): boolean =>
  /\.(?:test|spec|story)\.[cm]?[jt]sx?$/.test(path) && !/^(?:\.repos|\.github)\//.test(path);
const ancestors = new Map<string, boolean>();
export const isIn = (commit: string, ref: string): boolean => {
  const key = `${commit} ${ref}`;
  const is = ancestors.get(key) ?? gitTry("merge-base", "--is-ancestor", commit, ref) !== null;
  ancestors.set(key, is);
  return is;
};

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

/** Files by their path before, and those paths by where they are now. */
interface Moves {
  readonly moved: ReadonlyMap<string, string>;
  readonly movedFrom: ReadonlyMap<string, string>;
}
const moves = new Map<string, Moves>();
/**
 * The files that git sees as moved from `base` to `ref`, two ids or trees: read once. `-l0` has it
 * compare them all, as above its own limit it stops looking, and says so on stderr alone.
 */
export const movesOf = (base: string, ref: string): Moves => {
  const key = `${base} ${ref}`;
  const known = moves.get(key);
  if (known !== undefined) return known;
  const renames = ["diff", "-M", "-l0", "--diff-filter=R", "--name-status"];
  const found = git("-c", "core.quotePath=false", ...renames, base, ref);
  const moved = lines(found).map((line) => {
    const [, from = "", to = ""] = line.split("\t");
    return [from, to] as const;
  });
  const its = { moved: new Map(moved), movedFrom: new Map(moved.map(([from, to]) => [to, from])) };
  moves.set(key, its);
  return its;
};
const changedIn = (from: string, to: string): string[] =>
  lines(git("-c", "core.quotePath=false", ...DIFF, "--name-only", from, to));

/** A merge of the upgrade, beside git's own merge of the same commits. */
export interface Merge {
  readonly id: string;
  readonly parents: ReadonlyArray<string>;
  /** git's own merge, and the files it did not settle there: a person may settle those, and no other. */
  readonly tree: string;
  readonly open: ReadonlySet<string>;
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
    const parents = git("show", "-s", "--format=%P", id).split(" ");
    const [ours = "", ...heads] = parents;
    const open = new Set<string>();
    let tree = ours;
    for (const head of heads) {
      // Of several heads git merges each into what it made of those before: a tree, which has no base.
      const base = heads.length === 1 ? null : git("merge-base", ours, head);
      const one = id === merged ? conflicts : await conflictsOf(tree, head, byGit, base);
      // mergiraf may write what git settles too. As it left it, nobody read that.
      const solved = one.solved.filter((file) => blob(id, file) === blob(one.tree, file));
      for (const file of [...one.byGit, ...solved]) open.add(file);
      tree = one.plain;
    }
    merges.push({ id, parents, tree, open });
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

/** A parent of a merge. What it brought is what differs between `base` and it. */
interface Side {
  readonly ref: string;
  readonly base: string;
  readonly merge: Merge;
  /** What its edit is called. */
  readonly edit: string;
  /** Whether it has the target's merge, and with it all that the upgrade did until then. */
  readonly isOnTop: boolean;
  /** A thing it brought is lost when each of these commits lacks it. */
  readonly until: ReadonlyArray<string>;
}
/**
 * The old head and the target, then the parents of each later merge. The upgrade's own line is one of
 * them, held to what its merge commit left out: what it takes back later is its own work.
 */
const sidesOf = (merges: ReadonlyArray<Merge>): Side[] =>
  merges.flatMap((merge) => {
    const isFirst = merge === merges[0];
    const isOnTop = (ref: string) => !isFirst && isIn(merges[0]?.id ?? "", ref);
    const line = merge.parents.find(isOnTop) ?? merge.parents[0] ?? "";
    const others = merge.parents.filter((ref) => ref !== line);
    return [line, ...others].map((ref) => ({
      ref,
      base: git("merge-base", line, ref === line ? (others[0] ?? line) : ref),
      merge,
      edit: isFirst
        ? ref === line
          ? "the fork's edit"
          : "upstream's change"
        : ref === line
          ? "the edit made here before it"
          : "its edit",
      isOnTop: isOnTop(ref),
      until: isFirst || ref !== line ? ["HEAD"] : [merge.id, "HEAD"],
    }));
  });

/** A file that a side added, changed, moved or removed, or that it kept and has to answer for. */
interface File {
  readonly side: Side;
  /** Its path at the side, or at the side's base where it has no more. */
  readonly path: string;
  readonly was: string;
  /** Its copies at the side's base and at the side. */
  readonly before: string | undefined;
  readonly copy: string | undefined;
  /** Where the side moved a file that it has no more at this path. */
  readonly to?: string | undefined;
}
const filesOf = (sides: ReadonlyArray<Side>): File[] =>
  sides.flatMap((side) => {
    const [from, to] = [treeAt(side.base), treeAt(side.ref)];
    const { moved, movedFrom } = movesOf(side.base, side.ref);
    const files: File[] = [...to].map(([path, copy]) => {
      const was = movedFrom.get(path) ?? path;
      return { side, path, was, before: from.get(was), copy };
    });
    // What neither side of the target's merge changed is asked of the old head.
    const isKept = ({ path, copy }: File) =>
      side === sides[0] && treeAt(sides[1]?.ref ?? "").get(path) === copy;
    return [
      ...files.filter(
        (file) => file.copy !== file.before || file.path !== file.was || isKept(file),
      ),
      ...[...from]
        .filter(([path]) => !to.has(path))
        .map(([path, before]) => {
          const to = moved.get(path);
          return { side, path, was: path, before, copy: undefined, to };
        }),
    ];
  });
const titlesIn = (ref: string, paths: ReadonlyArray<string>): string[] =>
  paths.filter(isTestFile).flatMap((path) => testTitles(textAt(ref, path) ?? ""));

/** What the sides of `merges` brought, and how it stands at any commit. */
const broughtBy = (merges: ReadonlyArray<Merge>) => {
  const sides = sidesOf(merges);
  const files = filesOf(sides);
  // Removed, and not moved: what the other side of that merge had changed is then one question, and
  // the sides that its merge has are asked no other. What lands later is.
  const at = ({ side, was }: File) => `${side.merge.id} ${was}`;
  const removed = new Set(
    files.filter(({ copy, to }) => copy === undefined && to === undefined).map(at),
  );
  const choices = files.filter((file) => file.copy !== undefined && removed.has(at(file)));
  const added = files.filter(({ side, before }) => !side.isOnTop && before === undefined);
  /**
   * Whether another file stands at `path`: a side from outside the upgrade added it. Where that is the
   * old place of `of`, only one that its side had not seen can have.
   */
  const isAnother = (path: string, of: File): boolean =>
    added.some((one) => one.path === path && (path !== of.was || !isIn(one.side.ref, of.side.ref)));
  /** Where git's own merge has it. */
  const gitsPath = ({ side, path }: File): string =>
    movesOf(side.ref, side.merge.tree).moved.get(path) ?? path;
  /**
   * Every place of a file in `ref`: where the side's went, from git's own merge on and a merge at a
   * time, as git does not know a file again that several commits changed; and where the base's went.
   */
  const placesIn = (ref: string, file: File): string[] => {
    const { side, path, was } = file;
    const later = merges.slice(merges.indexOf(side.merge)).map(({ id }) => id);
    let [from, now] = [side.merge.tree, gitsPath(file)];
    for (const to of [...later, ref]) {
      now = movesOf(from, to).moved.get(now) ?? now;
      from = to;
    }
    const others = [now, movesOf(side.base, ref).moved.get(was)]
      .filter((at) => at !== undefined)
      .filter((at) => at !== path && !isAnother(at, file));
    return [...new Set([path, ...others])].filter((at) => treeAt(ref).has(at));
  };
  /** No runner takes a test file whose name is no longer one: it is gone too. */
  const isGone = (ref: string, file: File): boolean =>
    !placesIn(ref, file).some((at) => isTestFile(at) || !isTestFile(file.path));
  const titlesAt = (ref: string, file: File): string[] => titlesIn(ref, placesIn(ref, file));
  /** The tests that the side added to the file; of the first two, all it has that the other did not remove. */
  const titlesOf = ({ side, path, was, copy }: File): string[] => {
    if (!isTestFile(path) || copy === undefined) return [];
    const [its, had] = [titlesIn(side.ref, [path]), titlesIn(side.base, [was])];
    if (side.merge !== merges[0]) return lost(its, had);
    const other = sides[side === sides[0] ? 1 : 0] ?? side;
    const theirs = titlesIn(other.ref, [movesOf(side.base, other.ref).moved.get(was) ?? was]);
    return broughtNames(had, its, theirs);
  };
  const commits = [...new Set(sides.flatMap(({ ref, base, merge }) => [ref, base, merge.id]))];
  /** Whether `ref` has the file as if the side had never changed it. */
  const isUndone = (ref: string, file: File): boolean => {
    const { side, path, was, before, copy, to } = file;
    if (copy === before || GENERATED.includes(path)) return false;
    if (copy === undefined)
      // Back, with any text. Where the file is at no other place, its move alone was undone.
      return (
        treeAt(ref).has(was) &&
        !isAnother(was, file) &&
        (to === undefined || placesIn(ref, { ...file, path: to }).some((at) => at !== was))
      );
    const places = placesIn(ref, file);
    const copies = places.flatMap((at) => treeAt(ref).get(at) ?? []);
    // As a commit had it that lacks the side.
    const isOld = (here: string) =>
      commits.some(
        (old) =>
          [was, ...places].some((at) => treeAt(old).get(at) === here) && !isIn(side.ref, old),
      );
    return (
      !copies.some((here) => isBack(copy, before, here)) &&
      copies.some((here) => isBack(before, copy, here) || isOld(here))
    );
  };
  /** Whether `ref` has the side's own copy, or the one git made of both, and so all it brought. */
  const isWhole = (ref: string, file: File): boolean => {
    const { tree, open } = file.side.merge;
    const gits = gitsPath(file);
    const here = treeAt(ref).get(gits);
    const isGits = here !== undefined && here === treeAt(tree).get(gits) && !open.has(gits);
    return treeAt(ref).get(file.path) === file.copy || isGits;
  };
  /** Whether a side on top only takes another's change back in the file, which that one is asked for. */
  const isTakenBack = ({ side, path }: File): boolean =>
    side.isOnTop &&
    files.some(
      (one) =>
        one.side !== side &&
        isIn(one.side.ref, side.ref) &&
        !isWhole(side.ref, one) &&
        placesIn(side.ref, one).includes(path) &&
        (isUndone(side.ref, one) || lost(titlesOf(one), titlesAt(side.ref, one)).length > 0),
    );
  // Only what landed excuses a loss, when it took the thing away itself: a branch of the upgrade has
  // what it lacks by the upgrade's own hand.
  const landed = sides.filter(({ isOnTop, merge }) => !isOnTop && merge !== merges[0]);
  const landedWithout = ({ side }: File) => landed.filter(({ ref }) => !isIn(ref, side.ref));
  return {
    choices,
    /** What is asked about, and not whole at a glance. */
    left: files.filter(
      (file) =>
        !file.side.until.some((ref) => isWhole(ref, file)) &&
        (file.copy !== undefined || !file.side.isOnTop) &&
        !choices.some(
          ({ side, path, was }) =>
            [path, was].includes(file.path) && isIn(file.side.ref, side.merge.id),
        ),
    ),
    /** Where a file is now; else its path in git's merge, but for what git adds where a folder is in the way. */
    nameOf: (file: File, fits: (path: string) => boolean = () => true): string =>
      placesIn("HEAD", file).find(fits) ?? gitsPath(file).replace(/~[0-9a-f]{40}(?:_\d+)?$/, ""),
    isFileLost: (file: File): boolean =>
      file.copy !== undefined &&
      file.side.until.every((ref) => isGone(ref, file)) &&
      !landedWithout(file).some(({ base, ref }) => !isGone(base, file) && isGone(ref, file)) &&
      !isTakenBack(file),
    isEditLost: (file: File): boolean =>
      file.side.until.every((ref) => isUndone(ref, file)) &&
      !landed.some(({ ref }) => isIn(file.side.ref, ref) && isUndone(ref, file)) &&
      !isTakenBack(file),
    titlesLost: (file: File): string[] =>
      isGone("HEAD", file)
        ? []
        : landedWithout(file).reduce(
            (left, { base, ref }) => lost(left, lost(titlesAt(base, file), titlesAt(ref, file))),
            file.side.until.map((ref) => lost(titlesOf(file), titlesAt(ref, file))).reduce(inBoth),
          ),
  };
};

/**
 * What the upgrade lost in silence, a problem for each kind. A merge changes only what git did not
 * settle; and what a side of a merge brought is there at HEAD, unless what landed took it away.
 */
export const lossProblems = (
  merges: ReadonlyArray<Merge>,
  target: string,
  dropped: Dropped,
): string[] => {
  const { choices, left, nameOf, isFileLost, isEditLost, titlesLost } = broughtBy(merges);
  const atHead = treeAt("HEAD");
  const problems: string[] = [];
  const named = new Set<string>();
  const name = (items: ReadonlyArray<string>, what: string, had = new Set(named)) => {
    const fresh = [...new Set(items)].filter((item) => !had.has(item)).toSorted();
    for (const item of fresh) named.add(item);
    if (fresh.length > 0) problems.push(`${what}:${todo(fresh)}`);
  };

  name(
    choices
      .map((file) => nameOf(file, () => false))
      .filter((file) => !dropped.path(file, "one side removed it, and the other changed it")),
    "one side removed these and the other changed them: keep or remove each, as you judge, and name it with --dropped <path> either way",
  );
  const saidOf = ({ id, parents }: Merge) =>
    id === merges[0]?.id
      ? ""
      : `lost since the merge ${id.slice(0, 11)} of ${parents
          .slice(1)
          .map((one) => one.slice(0, 11))
          .join(" and ")}: `;
  for (const merge of merges) {
    const { id, tree, open } = merge;
    const [now, gits] = [treeAt(id), treeAt(tree)];
    const { moved } = movesOf(id, "HEAD");
    const byHand = movesOf(tree, id).movedFrom;
    // FORK.md names the Nightly that the fork sits on, and the target's merge moves that line.
    const isBaseLine = (file: string) => {
      if (merge !== merges[0] || file !== "FORK.md") return false;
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
          !open.has(byHand.get(file) ?? file) &&
          !GENERATED.includes(file) &&
          !isBaseLine(file) &&
          !isBack(gits.get(file), now.get(file), atHead.get(moved.get(file) ?? file)) &&
          !dropped.path(file, "the merge has it otherwise than git"),
      ),
      `${saidOf(merge)}git settled these, and the merge commit has them otherwise: take git's back (git show ${tree.slice(0, 11)}:<path>; a change of your own belongs in a commit after the merge), or name the file with --dropped <path>, also where it is back with changes`,
    );
  }

  for (const merge of merges) {
    const said = saidOf(merge);
    const its = left.filter(({ side }) => side.merge === merge);
    name(
      its
        .filter(isFileLost)
        .map((file) => nameOf(file, () => false))
        .filter((file) => !dropped.path(file, "the file is gone")),
      `${said}files of upstream's or the fork's are gone; name each one meant to go with --dropped <path>`,
    );
    const had = new Set(named);
    for (const edit of new Set(its.map(({ side }) => side.edit)))
      name(
        its
          .filter((file) => file.side.edit === edit && isEditLost(file))
          .map((file) => nameOf(file))
          .filter((file) => !dropped.path(file, `${edit} is gone`)),
        `${said}${edit} to these is gone, whole: put it back, or name the file with --dropped <path>`,
        had,
      );
    name(
      its.flatMap((file) => {
        const path = nameOf(file, isTestFile);
        return titlesLost(file)
          .filter((title) => !dropped.title(path, title, "the test is gone"))
          .map((title) => `${path}::${title}`);
      }),
      `${said}tests of upstream's or the fork's are gone: put each back, or name it with --dropped '<path>::<test>'`,
    );
  }
  return problems;
};
