// What an upgrade can lose while git and every check stay quiet: a test's name, a test that no longer
// runs, a file, one side's edit. Each fails `verify` until `--dropped` names it as meant to go.
import { escapeRegExp } from "./git.ts";
import { GENERATED } from "./merge.ts";
import type { FileRun } from "./suite.ts";

/** What `before` has that `after` lacks, counted: two tests of one name need two matches. */
export const lost = (before: ReadonlyArray<string>, after: ReadonlyArray<string>): string[] => {
  const left = [...after];
  return before.filter((item) => {
    const at = left.indexOf(item);
    if (at >= 0) left.splice(at, 1);
    return at < 0;
  });
};
/** Both lists as one, an item as often as the list that has more of it. */
export const union = (one: ReadonlyArray<string>, other: ReadonlyArray<string>): string[] => [
  ...one,
  ...lost(other, one),
];
/** What both lists have, an item as often as the list that has fewer of it. */
export const inBoth = (one: ReadonlyArray<string>, other: ReadonlyArray<string>): string[] =>
  lost(one, lost(one, other));
/** One thing at the four points of a merge. */
export interface Sides<A> {
  /** The Nightly the fork sat on. */
  readonly base: A;
  /** The fork just before the merge. */
  readonly before: A;
  readonly target: A;
  readonly head: A;
}
/** What HEAD lacks of what both sides have, or of what one has and the other had not taken away. */
export const lostNames = ({
  base,
  before,
  target,
  head,
}: Sides<ReadonlyArray<string>>): string[] => {
  const kept = union(lost(target, lost(base, before)), lost(before, lost(base, target)));
  return lost(union(kept, inBoth(before, target)), head);
};

/**
 * The names a test file gives its tests, read as text: `it("…")`, `test.each(…)("…")`,
 * `effectIt.effect("…")` and their kin; `it.layer(…)("…")` names a group. A name made while the file runs is not here: the tests that
 * stop running (`stoppedTests`) hold those.
 */
export const testTitles = (source: string): string[] =>
  [
    ...source.matchAll(
      /(?<![.\w$])(?:it|test|\w+It|it[A-Z]\w*)(?:\.(?!layer\b)\w+)*(?:\((?:[^()]|\([^()]*\))*\))?\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1/g,
    ),
  ].map((match) => match[2] ?? "");

/** The titles HEAD's text of a test file lacks; null where a commit has no such file. */
export const titlesLost = (texts: Sides<string | null>): string[] => {
  const names = (text: string | null) => testTitles(text ?? "");
  return lostNames({
    base: names(texts.base),
    before: names(texts.before),
    target: names(texts.target),
    head: names(texts.head),
  });
};

/** What a commit or a tree holds at each path: its mode and its object. */
export type Files = ReadonlyMap<string, string>;
/** One side of a merge, against the base. */
export interface Side {
  readonly files: Files;
  /** Every path it added, changed or removed. */
  readonly changed: ReadonlyArray<string>;
  /** Files it moved, by their path at the base, and those paths by where it moved them. */
  readonly moved: ReadonlyMap<string, string>;
  readonly movedFrom: ReadonlyMap<string, string>;
}
/** Where HEAD has the file one side has at `path`: there, or where the other side moved it. */
export const nowAt = (path: string, head: Files, other: Side): string =>
  head.has(path) ? path : (other.moved.get(path) ?? path);
/** What HEAD lacks of a merge's files: whole files, and whole changes of a side, by their paths at HEAD. */
export const filesLost = (merge: {
  readonly base: Files;
  readonly fork: Side;
  readonly upstream: Side;
  readonly head: Files;
  /** git's own merge of the two, and the files it stopped on. */
  readonly merged: Files;
  readonly conflicts: ReadonlyArray<string>;
}): Record<"gone" | "forks" | "upstreams", string[]> => {
  const { base, fork, upstream, head } = merge;
  /**
   * The files whose change by `one` HEAD has nothing of: the other side's copy stands there, the
   * base's, or one that `one` had removed. git's own merge is the judge of what nobody lost;
   * mergiraf's is not, as no one has read it.
   */
  const changesGone = (one: Side, other: Side) =>
    one.changed.flatMap((path) => {
      const file = nowAt(path, head, other);
      const here = head.get(file);
      if (here === undefined || GENERATED.includes(file)) return [];
      if (here === merge.merged.get(file) && !merge.conflicts.includes(file)) return [];
      const own = one.files.get(path);
      const from = one.movedFrom.get(path) ?? path;
      const without = [other.files.get(file), other.files.get(from), base.get(from)];
      return own === undefined || (own !== here && without.includes(here)) ? [file] : [];
    });
  // What the fork had dropped before the merge stays dropped.
  const theirs = [...upstream.files.keys()].filter(
    (file) => fork.files.has(file) || !base.has(file),
  );
  const forks = fork.changed
    .filter((path) => fork.files.has(path))
    .map((path) => nowAt(path, head, upstream));
  return {
    gone: [...theirs, ...forks].filter((file) => !head.has(file)),
    forks: changesGone(fork, upstream),
    upstreams: changesGone(upstream, fork),
  };
};

/** The names of the tests that ran, each as often as it did. */
export const ran = (run: FileRun | null | undefined): string[] => [
  ...(run?.passed ?? []),
  ...(run?.failed ?? []).map(({ test }) => test),
];
/** Whether a title in a file is that of the test a run calls `name`. One with a placeholder (`%s`) is no row's. */
export const isTitleOf = (title: string, name: string): boolean =>
  name === title || name.endsWith(` > ${title}`);
/**
 * Whether the text settles that one side took away a test that ran on the other: that side's file
 * names it less often than the base's, and the other side's no more often. A title says nothing of the
 * `describe` around it, so this is read only where the base gives no report.
 */
export const takenAway = (
  name: string,
  titles: {
    readonly base: ReadonlyArray<string>;
    /** The side that no longer runs it. */
    readonly away: ReadonlyArray<string>;
    readonly other: ReadonlyArray<string>;
  },
): boolean => {
  const count = (list: ReadonlyArray<string>) =>
    list.filter((title) => isTitleOf(title, name)).length;
  return count(titles.away) < count(titles.base) && count(titles.other) <= count(titles.base);
};

export interface Dropped {
  /** Whether `--dropped <path>` was given; `what` is noted as accepted. */
  readonly path: (path: string, what: string) => boolean;
  /** The same for `--dropped <path>::<title>`, a title as the file has it. */
  readonly title: (path: string, title: string, what: string) => boolean;
  /**
   * The same for a test by the name a run gives it: `--dropped <path>::<test>` takes one test, every
   * test of a `describe`, or every row of a title with a word of its own.
   */
  readonly test: (path: string, name: string, what: string) => boolean;
  /** What was accepted, a line each. */
  readonly accepted: () => ReadonlyArray<string>;
}
/**
 * A test's name as given, or its title as the file has it, where `%s`, `$name` and `${…}` stand for any
 * text; null when nothing else is in it, as it would then take every test of the file.
 */
const namePattern = (given: string): RegExp | null => {
  let words = "";
  const pattern = given.replace(
    /\\(.)|%[sdifjo#$]|\$\{[^}]*\}|\$\w[\w.]*|[^]/g,
    (part, escaped?: string) => {
      if (escaped === undefined && part.length > 1) return ".*";
      words += escaped ?? part;
      return escapeRegExp(escaped ?? part);
    },
  );
  return /[\p{L}\p{N}]/u.test(words) ? new RegExp(`(?:^| > )${pattern}(?: > |$)`, "s") : null;
};
export const droppedBy = (flags: ReadonlyArray<string>): Dropped => {
  const accepted = new Set<string>();
  const tests = flags.flatMap((flag) => {
    const at = flag.indexOf("::");
    return at < 0 ? [] : [{ path: flag.slice(0, at), given: flag.slice(at + 2) }];
  });
  const given = (path: string, takes: (given: string) => boolean): boolean =>
    tests.some((one) => one.path === path && takes(one.given));
  const accept = (yes: boolean, line: string): boolean => {
    if (yes) accepted.add(line);
    return yes;
  };
  return {
    path: (path, what) => accept(flags.includes(path), `${path}: ${what}`),
    title: (path, title, what) =>
      accept(
        given(path, (one) => one === title),
        `${path}::${title}: ${what}`,
      ),
    test: (path, name, what) =>
      accept(
        given(path, (one) => one === name || namePattern(one)?.test(name) === true),
        `${path}::${name}: ${what}`,
      ),
    accepted: () => [...accepted],
  };
};
