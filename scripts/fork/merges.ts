// What an upgrade can lose while git says nothing, in its one merge or in a plain commit after it: a
// file, a test, one side's edit. `verify` names each, until `--dropped` says that it is meant to go.
import { DIFF, git, gitTry, lines } from "./git.ts";
import { lostNames, SAYS, testTitles, type Dropped } from "./losses.ts";
import { GENERATED, withBase, type Conflicts } from "./merge.ts";
import { todo } from "./verdict.ts";

// Test files as every runner here names them. The vendored repos' never run, and .github/scripts' run
// under `node --test`, in check:changed, when they change.
/** Upstream's stories (`apps/server/stories/`) are tests too: their package's `test` script runs them. */
export const isTestFile = (path: string): boolean =>
  /\.(?:test|spec|story)\.[cm]?[jt]sx?$/.test(path) && !/^(?:\.repos|\.github)\//.test(path);

/** What a commit or a tree holds at each path: its mode, its type and its object. */
type Files = ReadonlyMap<string, string>;
export const treeOf = (ref: string): Files =>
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
/**
 * The files that git sees as moved from `base` to `ref`, two ids or trees: of all of them, or of `paths`
 * alone. `-l0` has it compare them all, as above its own limit it stops looking, and says so on stderr alone.
 */
const readMoves = (base: string, ref: string, paths: ReadonlyArray<string> = []): Moves => {
  const renames = ["diff", "-M", "-l0", "--diff-filter=R", "--name-status"];
  const pinned = ["--literal-pathspecs", "-c", "core.quotePath=false"];
  const moved = lines(git(...pinned, ...renames, base, ref, "--", ...paths)).map((line) => {
    const [, from = "", to = ""] = line.split("\t");
    return [from, to] as const;
  });
  return { moved: new Map(moved), movedFrom: new Map(moved.map(([from, to]) => [to, from])) };
};
const moves = new Map<string, Moves>();
/** `readMoves` of all the files, read once. */
export const movesOf = (base: string, ref: string): Moves => {
  const key = `${base} ${ref}`;
  const its = moves.get(key) ?? readMoves(base, ref);
  moves.set(key, its);
  return its;
};
export const changedIn = (from: string, to: string): string[] =>
  lines(git("-c", "core.quotePath=false", ...DIFF, "--name-only", from, to));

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

/** A file at a side of the merge. */
interface Copy {
  readonly ref: string;
  /** What the side's edit is called. */
  readonly edit: string;
  readonly path: string;
  /** None where the side removed the file, or never had it. */
  readonly copy: string | undefined;
}
/** A file by its path at the base, or by where a side added it, and what the old head and the target have of it. */
interface File {
  readonly was: string;
  readonly before: string | undefined;
  readonly sides: readonly [Copy, Copy];
}
const filesOf = (base: string, ours: string, target: string): File[] => {
  const atBase = treeAt(base);
  const copyAt = (ref: string, edit: string, was: string): Copy => {
    const path = movesOf(base, ref).moved.get(was) ?? was;
    return { ref, edit, path, copy: treeAt(ref).get(path) };
  };
  const added = [ours, target].flatMap((ref) =>
    [...treeAt(ref).keys()].filter((path) => !movesOf(base, ref).movedFrom.has(path)),
  );
  return [...new Set([...atBase.keys(), ...added])].map((was) => ({
    was,
    before: atBase.get(was),
    sides: [copyAt(ours, "the fork's edit", was), copyAt(target, "upstream's change", was)],
  }));
};
const titlesIn = (ref: string, paths: ReadonlyArray<string>): string[] =>
  paths.filter(isTestFile).flatMap((path) => testTitles(textAt(ref, path) ?? ""));

/**
 * What the upgrade lost in silence, a problem for each kind: of `merged`, the target's merge, whose
 * trial is `conflicts`, and of the plain commits after it. The merge changes only what git did not
 * settle, and what the old head and the target brought to it is there at HEAD.
 */
export const lossProblems = (
  merged: string,
  { byGit, solved, tree, plain }: Conflicts,
  target: string,
  dropped: Dropped,
): string[] => {
  const [ours = "", theirs = ""] = [`${merged}^1`, `${merged}^2`].map((ref) =>
    git("rev-parse", ref),
  );
  const base = git("merge-base", ours, theirs);
  const [atMerge, atGits, atHead] = [treeAt(merged), treeAt(plain), treeAt("HEAD")];
  // git's own merge, and the files it did not settle: a person may settle those, and no other.
  // mergiraf may write what git settles too. As it left it, nobody read that.
  const open = new Set([
    ...byGit,
    ...solved.filter((file) => atMerge.get(file) === treeAt(tree).get(file)),
  ]);
  const byHand = movesOf(plain, merged);
  const since = movesOf(merged, "HEAD").moved;
  // Where git moved a file along with its folder, which the other side renamed, neither side has a file. One
  // that a side has there is another, however like, or git's conflict text of two new files.
  const isNew = (path: string) => !treeAt(ours).has(path) && !treeAt(theirs).has(path);
  const news = [...atGits.keys()].filter(isNew);
  const along = new Map(
    (news.length === 0 ? [] : [ours, theirs]).map((ref) => {
      // The base's paths too: a file moved into that folder can be like its copy at the old place alone, and
      // git can set such a path aside. Some fourteen thousand paths are too many for a command line.
      const without = [...treeAt(ref).keys()].filter((path) => !atGits.has(path));
      return [ref, readMoves(ref, plain, [...without, ...news]).moved] as const;
    }),
  );

  const choices: string[] = [];
  const gone: string[] = [];
  const edits: Array<{ readonly edit: string; readonly file: string }> = [];
  const titles: Array<{ readonly file: string; readonly title: string }> = [];
  for (const { was, before, sides } of filesOf(base, ours, theirs)) {
    const isSame = ({ path, copy }: Copy) => copy === before && path === was;
    const isRemoved = before !== undefined && sides.some(({ copy }) => copy === undefined);
    // Where git's own merge has it, for each side by itself: at its own path, else where git moved it along
    // with its folder. A path that git's merge lacks names the file, and only where no side's answer is
    // there. From there it goes by what the merge commit moved, and then by what the commits since did.
    const copies = sides.filter(({ copy }) => copy !== undefined);
    const answers = copies.map(({ ref, path }) => along.get(ref)?.get(path) ?? path);
    const inGits = answers.filter((path) => atGits.has(path));
    const gits = inGits.length > 0 ? inGits : answers;
    const places = gits
      .map((path) => byHand.moved.get(path) ?? path)
      .map((path) => since.get(path) ?? path)
      .filter((path) => atHead.has(path));
    // As a commit can have it: git sets a file aside where a folder is in its way.
    const names = gits.map((path) => path.replace(/~[0-9a-f]{40}$/, ""));

    // Either answer to these loses something, so it is one question, and nothing else is asked.
    if (isRemoved && !sides.every((side) => side.copy === undefined || isSame(side))) {
      choices.push(...names);
      continue;
    }
    // A removal that is undone, with any text. Of a file that was moved, where it stands at both.
    for (const { edit, path, copy } of before === undefined ? [] : sides)
      if (
        atHead.has(was) &&
        (copy === undefined || (path !== was && places.some((at) => at !== was)))
      )
        edits.push({ edit, file: was });
    if (isRemoved) continue;

    // What one side left as it was is the other's to answer for. No runner takes a test file whose
    // name is no longer one: it is gone too.
    const isTest = sides
      .filter((side) => !isSame(side) || sides.every(isSame))
      .some(({ path }) => isTestFile(path));
    const place = places.find((path) => isTestFile(path) || !isTest);
    if (place === undefined) {
      gone.push(...names);
      continue;
    }
    // git's own text of both sides has all that they brought. Reading them all anyway names nothing more on
    // a real upgrade, and takes 100 seconds instead of one.
    if (gits.every((path) => !open.has(path) && atGits.get(path) === atHead.get(path))) continue;

    const now = places.map((path) => atHead.get(path));
    const [forks, upstreams] = sides;
    for (const [its, other] of [
      [forks, upstreams],
      [upstreams, forks],
    ] as const)
      if (
        its.copy !== before &&
        !GENERATED.includes(its.path) &&
        !now.some((here) => isBack(its.copy, before, here)) &&
        now.some((here) => here === other.copy || isBack(before, its.copy, here))
      )
        edits.push({ edit: its.edit, file: place });
    const lostTitles = lostNames({
      base: titlesIn(base, [was]),
      before: titlesIn(ours, [forks.path]),
      target: titlesIn(theirs, [upstreams.path]),
      head: titlesIn("HEAD", places),
    });
    titles.push(...lostTitles.map((title) => ({ file: place, title })));
  }

  // FORK.md names the Nightly that the fork sits on, and the merge moves that line.
  const isBaseLine = (file: string) => {
    if (file !== "FORK.md") return false;
    const [is, git] = [merged, plain].map((ref) => {
      const doc = textAt(ref, file) ?? "";
      return withBase(doc, target, 0) ?? doc;
    });
    return is === git;
  };
  const settled = changedIn(plain, merged).filter(
    (file) =>
      // An open file's place can be another than git's.
      !open.has(byHand.movedFrom.get(file) ?? file) &&
      !GENERATED.includes(file) &&
      !isBaseLine(file) &&
      !isBack(atGits.get(file), atMerge.get(file), atHead.get(since.get(file) ?? file)),
  );

  const problems: string[] = [];
  const named = new Set<string>();
  const name = (items: ReadonlyArray<string>, what: string, had = new Set(named)) => {
    const fresh = [...new Set(items)].filter((item) => !had.has(item)).toSorted();
    for (const item of fresh) named.add(item);
    if (fresh.length > 0) problems.push(`${what}:${todo(fresh)}`);
  };
  const kept = (files: ReadonlyArray<string>, what: string) =>
    files.filter((file) => !dropped.path(file, what));
  name(
    kept(choices, "one side removed it, and the other changed it"),
    "one side removed these and the other changed them: keep or remove each, as you judge, and name it with --dropped <path> either way",
  );
  name(
    kept(settled, "the merge has it otherwise than git"),
    `git settled these, and the merge commit has them otherwise: take git's back (git show ${plain.slice(0, 11)}:<path>; a change of your own belongs in a commit after the merge), or name the file with --dropped <path>, also where it is back with changes`,
  );
  name(
    kept(gone, SAYS.file),
    "files of upstream's or the fork's are gone; name each one meant to go with --dropped <path>",
  );
  const had = new Set(named);
  for (const edit of new Set(edits.map((one) => one.edit)))
    name(
      kept(
        edits.filter((one) => one.edit === edit).map(({ file }) => file),
        edit === "upstream's change" ? SAYS.change : SAYS.edit,
      ),
      `${edit} to these is gone, whole: put it back, or name the file with --dropped <path>`,
      had,
    );
  name(
    titles
      .filter(({ file, title }) => !dropped.title(file, title, SAYS.title))
      .map(({ file, title }) => `${file}::${title}`),
    "tests of upstream's or the fork's are gone: put each back, or name it with --dropped '<path>::<test>'",
  );
  return problems;
};
