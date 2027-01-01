// What an upgrade can lose while git and every check stay quiet: a test's name, a test that no longer
// runs, a file, one side's edit. Each fails `verify` until `--dropped` names it as meant to go.
import { escapeRegExp } from "./git.ts";
import { GENERATED } from "./merge.ts";
import type { FileRun } from "./report.ts";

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
      // No removal: it moved the file to where HEAD has it, and that path is a change of its own.
      if (one.moved.get(path) === file) return [];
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
  // Of a file it stopped on, git's path counts too: with a folder the other side renamed, it is on no side.
  const left = merge.conflicts.filter(
    (file) => merge.merged.has(file) && (fork.files.has(file) || !base.has(file)),
  );
  return {
    gone: [...theirs, ...forks, ...left].filter((file) => !head.has(file)),
    forks: changesGone(fork, upstream),
    upstreams: changesGone(upstream, fork),
  };
};

/** The names of the tests that ran, each as often as it did in one run. */
export const ran = (run: FileRun | null | undefined): string[] => [
  ...(run?.ran ?? [...(run?.passed ?? []), ...(run?.failed ?? []).map(({ test }) => test)]),
];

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
  /** The names given that took nothing up to now. */
  readonly idle: () => ReadonlyArray<string>;
}
/**
 * A test's name or title as a pattern, where `%s`, `$name` and `${…}` stand for `any`; null when
 * nothing else is in it, as it would then take every test of the file.
 */
const patternOf = (given: string, any: string): string | null => {
  let words = "";
  const pattern = given.replace(
    /\\(.)|%[sdifjo#$]|\$\{[^}]*\}|\$\w[\w.]*|[^]/g,
    (part, escaped?: string) => {
      if (escaped === undefined && part.length > 1) return any;
      words += escaped ?? part;
      return escapeRegExp(escaped ?? part);
    },
  );
  return /[\p{L}\p{N}]/u.test(words) ? pattern : null;
};
/** What a row puts in a title's placeholder; one with ` > ` in it reads as no row, which only asks more. */
const VALUE = "(?:(?! > ).)*";
/**
 * Whether a run names every test a file's text does, each title with a test of its own: a table's rows
 * then answer for no other title, nor does one test for two of its title in two `describe`s. Titles
 * without a placeholder choose first, as a table's can fit their tests too.
 */
export const allThere = (titles: ReadonlyArray<string>, names: ReadonlyArray<string>): boolean => {
  const left = [...names];
  const patterns = titles.map((title) => patternOf(title, VALUE));
  const fits = (table: boolean) =>
    patterns
      .filter((pattern) => pattern !== null && pattern.includes(VALUE) === table)
      .map((pattern) => new RegExp(`(?:^| > )${pattern}$`, "s"));
  const isFound = (fit: RegExp): boolean => {
    const at = left.findIndex((name) => fit.test(name));
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  };
  return (
    fits(false).every(isFound) &&
    fits(true).every(isFound) &&
    left.length >= patterns.filter((pattern) => pattern === null).length
  );
};
/** Whether a name fits two titles: a test of the one, or a table's row, then answers for the other's. */
export const hasTwins = (titles: ReadonlyArray<string>, names: ReadonlyArray<string>): boolean => {
  const fits = titles
    .map((title) => patternOf(title, VALUE))
    .map((pattern) => new RegExp(pattern === null ? "" : `(?:^| > )${pattern}$`, "s"));
  return names.some((name) => fits.filter((fit) => fit.test(name)).length > 1);
};
export const droppedBy = (flags: ReadonlyArray<string>): Dropped => {
  const accepted = new Set<string>();
  const took = new Set<string>();
  const tests = flags.flatMap((flag) => {
    const at = flag.indexOf("::");
    return at < 0 ? [] : [{ flag, path: flag.slice(0, at), given: flag.slice(at + 2) }];
  });
  const isTaken = (by: ReadonlyArray<string>): boolean => {
    for (const flag of by) took.add(flag);
    return by.length > 0;
  };
  const given = (path: string, takes: (given: string) => boolean): boolean =>
    isTaken(tests.filter((one) => one.path === path && takes(one.given)).map(({ flag }) => flag));
  const accept = (yes: boolean, line: string): boolean => {
    if (yes) accepted.add(line);
    return yes;
  };
  return {
    path: (path, what) =>
      accept(isTaken(flags.filter((flag) => flag === path)), `${path}: ${what}`),
    title: (path, title, what) =>
      accept(
        given(path, (one) => one === title),
        `${path}::${title}: ${what}`,
      ),
    test: (path, name, what) =>
      accept(
        given(path, (one) => {
          const pattern = patternOf(one, ".*");
          return (
            one === name ||
            (pattern !== null && new RegExp(`(?:^| > )${pattern}(?: > |$)`, "s").test(name))
          );
        }),
        `${path}::${name}: ${what}`,
      ),
    accepted: () => [...accepted],
    idle: () => flags.filter((flag) => !took.has(flag)),
  };
};
