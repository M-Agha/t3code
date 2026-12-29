// What an upgrade can lose while git and every check stay quiet: a test's name, a test that no longer
// runs, a file, one side's edit. Each fails `verify` until `--dropped` names it as meant to go.
import { escapeRegExp } from "./git.ts";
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
/** One thing at the four points of a merge. */
export interface Sides<A> {
  /** The Nightly the fork sat on. */
  readonly base: A;
  /** The fork just before the merge. */
  readonly before: A;
  readonly target: A;
  readonly head: A;
}
/** What HEAD lacks of what either side has: all but what one side already had taken away. */
export const lostNames = ({ base, before, target, head }: Sides<ReadonlyArray<string>>): string[] =>
  lost(union(lost(target, lost(base, before)), lost(before, lost(base, target))), head);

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

/** The names of the tests that ran, each as often as it did. */
export const ran = (run: FileRun | null | undefined): string[] => [
  ...(run?.passed ?? []),
  ...(run?.failed ?? []).map(({ test }) => test),
];
/**
 * Whether the text settles that a side took this test away on purpose: the base's file names it,
 * and the fork's before the merge or the target's no longer does.
 */
export const takenAway = (name: string, titles: Omit<Sides<ReadonlyArray<string>>, "head">) => {
  const named = (list: ReadonlyArray<string>) =>
    list.some((title) => name === title || name.endsWith(` > ${title}`));
  return named(titles.base) && !(named(titles.before) && named(titles.target));
};

/** Whether `text` lacks what a patch (its lines, marked `+` and `-`) made of the file. */
export const patchGone = (patch: ReadonlyArray<string>, text: string): boolean => {
  const marked = (mark: string) =>
    patch
      .filter((line) => line.startsWith(mark) && line.slice(1).trim() !== "")
      .map((line) => line.slice(1));
  const has = text.split("\n");
  const added = marked("+");
  return added.length > 0
    ? lost(added, has).length > 0
    : marked("-").some((line) => has.includes(line));
};

export interface Dropped {
  /** Whether `--dropped <path>` was given; `what` is noted as accepted. */
  readonly path: (path: string, what: string) => boolean;
  /** The same for `--dropped <path>::<test>`: one test, or every test of a `describe`. */
  readonly test: (path: string, name: string, what: string) => boolean;
  /** What was accepted, a line each. */
  readonly accepted: () => ReadonlyArray<string>;
}
/** A test's name as given, or its title as the file has it, where `%s`, `$name` and `${…}` stand for any text. */
const namePattern = (given: string): RegExp => {
  const pattern = given.replace(
    /\\(.)|%[sdifjo#$]|\$\{[^}]*\}|\$\w[\w.]*|[.*+?^${}()|[\]\\]/g,
    (part, escaped?: string) =>
      escaped !== undefined ? escapeRegExp(escaped) : part.length === 1 ? `\\${part}` : ".*",
  );
  return new RegExp(`(?:^| > )${pattern}(?: > |$)`, "s");
};
export const droppedBy = (flags: ReadonlyArray<string>): Dropped => {
  const accepted = new Set<string>();
  const tests = flags.flatMap((flag) => {
    const at = flag.indexOf("::");
    return at < 0 ? [] : [{ path: flag.slice(0, at), given: flag.slice(at + 2) }];
  });
  const accept = (yes: boolean, line: string): boolean => {
    if (yes) accepted.add(line);
    return yes;
  };
  return {
    path: (path, what) => accept(flags.includes(path), `${path}: ${what}`),
    test: (path, name, what) =>
      accept(
        tests.some(
          (one) => one.path === path && (one.given === name || namePattern(one.given).test(name)),
        ),
        `${path}::${name}: ${what}`,
      ),
    accepted: () => [...accepted],
  };
};
