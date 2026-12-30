// What only other commits' runs can tell: a test HEAD's suite no longer runs, by a skip, a gate or a
// shorter table, though it ran before the merge or runs at the target; and a failure the target has too,
// which the fork may have mended. Their runs decide, not the text; what they cannot tell apart is named.
// tables.test.ts lists what still passes in silence.
import {
  allThere,
  hasTwins,
  inBoth,
  lost,
  lostNames,
  ran,
  testTitles,
  union,
  type Sides,
} from "./losses.ts";
import type { FileRun } from "./report.ts";
import {
  countOf,
  keyOf,
  saidOf,
  sameWords,
  type Ask,
  type AskAll,
  type Elsewhere,
  type Report,
  type Sorted,
  type TestFile,
} from "./suite.ts";

export interface Stopped {
  readonly file: string;
  readonly test: string;
  /** Where it runs or ran. */
  readonly where: string;
}
/** Every test a run names: those that ran and those it skipped. */
const known = (run: FileRun | null): string[] => [...ran(run), ...(run?.skipped ?? [])];
const answers = (run: FileRun | null): run is FileRun =>
  run !== null && (run.errors.length === 0 || known(run).length > 0);
/** It broke before its first test. */
export const broke = (run: FileRun): boolean => run.errors.length > 0 && ran(run).length === 0;

/** The tests that stopped running. Only a file with a sign of it has other commits asked. */
export const stoppedTests = async (options: {
  readonly now: ReadonlyMap<string, FileRun>;
  readonly packageOf: (file: string) => string | null;
  /** GitHub's run of the old head, for what only Linux runs; null when there is none to read. */
  readonly was: Report | null;
  /** This Mac's lone runs of what failed at HEAD. */
  readonly here: Report;
  /** GitHub's run of HEAD. Without it, a test skipped now may be one this Mac never runs. */
  readonly github: Report | null;
  /** Test files whose fork patch the merge or a commit after it changed. */
  readonly changed: ReadonlySet<string>;
  /** A file as it is at HEAD, by the path it had before the merge. */
  readonly oldPath: (file: string) => string;
  /** A file's text at HEAD, and at another commit: null when that has no such file. */
  readonly textNow: (file: string) => string;
  readonly textAt: (sha: string, file: string) => string | null;
  readonly at: Omit<Sides<Elsewhere>, "head">;
  readonly askAll: AskAll;
}): Promise<{ readonly stopped: Stopped[]; readonly mute: Array<Omit<Stopped, "test">> }> => {
  const { was, at, textAt, askAll } = options;
  const lacks = (now: Report | null, file: string, test: string): boolean =>
    now !== null && !ran(now[file]).includes(test);
  const suspects = [...options.now].flatMap(([file, run]) => {
    const head = ran(run);
    const old = options.oldPath(file);
    const seen = was?.[old] ?? null;
    const titles = testTitles(options.textNow(file));
    // They fail on this Mac or on GitHub, and do not run on the other, which may have had their green run.
    const halves = run.failed
      .map(({ test }) => test)
      .filter((test) => [options.here, options.github].some((now) => lacks(now, file, test)));
    if (
      !broke(run) &&
      allThere(titles, known(run)) &&
      // Where GitHub's run names the tests of before, `lost` below settles it by name.
      (known(seen).length > 0 || !hasTwins(titles, known(run))) &&
      run.skipped.length + halves.length === 0 &&
      !options.changed.has(file) &&
      lost(known(seen), head).length === 0
    )
      return [];
    const texts = {
      base: textAt(at.base.sha, old),
      before: textAt(at.before.sha, old),
      target: textAt(at.target.sha, file),
    };
    return [{ file, old, pkg: options.packageOf(file), run, head, halves, seen, texts }];
  });
  const mute: Array<Omit<Stopped, "test">> = [];

  const atTarget = await askAll(at.target, suspects);
  const half = suspects.flatMap((one) => {
    const { file, run, seen, texts } = one;
    const there = atTarget.get(file) ?? null;
    // What a file broke with can be upstream's own, or GitHub's before the merge too, and then passes:
    // its tests are compared all the same, but not with a target that gave no report of them.
    if (texts.target !== null && !answers(there) && (there === null || !broke(run))) {
      mute.push({ file, where: at.target.name });
      return [];
    }
    // When GitHub has no run of HEAD, a skip here does not say that a test which ran there has stopped.
    const before = ran(seen).filter(
      (test) => options.github !== null || !run.skipped.includes(test),
    );
    return [{ ...one, target: ran(there), before }];
  });

  const atOld = ({ pkg, old }: { readonly pkg: string | null; readonly old: string }) => ({
    pkg,
    file: old,
  });
  const atBefore = await askAll(at.before, half.map(atOld));
  const compared = half.flatMap((one) => {
    const here = atBefore.get(one.old) ?? null;
    if (one.texts.before !== null && !answers(here) && (here === null || !broke(one.run))) {
      mute.push({ file: one.file, where: at.before.name });
      return [];
    }
    // A failure on one of the two does not stand for the other's run.
    const lostHalf = one.halves.filter((test) =>
      [[here, options.here] as const, [one.seen, options.github] as const].some(
        ([was, now]) => ran(was).includes(test) && lacks(now, one.file, test),
      ),
    );
    const head = lost(one.head, lostHalf);
    const before = union(one.before, ran(here));
    const both = inBoth(before, one.target);
    // One side alone has it: whether the other took it away is for the base to say.
    const oneSided = lost(union(before, one.target), union(both, head)).length > 0;
    return [{ ...one, head, before, both, oneSided }];
  });

  const atBase = await askAll(at.base, compared.filter(({ oneSided }) => oneSided).map(atOld));
  const stopped = compared.flatMap(
    ({ file, old, head, halves, texts, before, target, both, oneSided }) => {
      const base = atBase.get(old) ?? null;
      const baseIsKnown = texts.base === null || answers(base);
      if (oneSided && !baseIsKnown) mute.push({ file, where: at.base.name });
      const gone = baseIsKnown
        ? lostNames({ base: ran(base), before, target, head })
        : lost(both, head);
      return [...new Set(gone)].map((test) => ({
        file,
        test,
        where: [
          ...(before.includes(test) ? ["ran before the merge"] : []),
          ...(target.includes(test) ? ["runs at the target"] : []),
          ...(halves.includes(test)
            ? [
                `at HEAD fails on ${lacks(options.here, file, test) ? "GitHub and does not run here" : "this Mac and does not run on GitHub"}`,
              ]
            : []),
        ].join(" and "),
      }));
    },
  );
  return { stopped, mute };
};

/** A failure the target has too, and why it may be the fork's fix gone. */
export interface Doubted extends Sorted {
  readonly why: string;
}
/** Whether a test passed, by a name that no other test of the file has. */
const passedAlone = (run: FileRun, test: string): boolean =>
  run.passed.includes(test) && countOf(run, test) === 1;
/**
 * What of the failures that the target has in the same words is upstream's own. The target never had
 * the fork's fixes, so a merge that lost one fails as the target does. One that passed at the old head
 * is upstream's only when it passed at the base too; the rest, and what a commit does not answer, is
 * in doubt. One that did not pass at the old head has lost nothing.
 */
export const lostFixes = async (options: {
  readonly failures: ReadonlyArray<Sorted>;
  /** GitHub's runs of HEAD and of the old head, for what fails on Linux; empty where there is none. */
  readonly onGitHub: Pick<Sides<Report>, "before" | "head">;
  readonly oldPath: (file: string) => string;
  /** Null when the commit has no such file. */
  readonly textAt: (sha: string, file: string) => string | null;
  readonly at: Pick<Sides<Elsewhere>, "base" | "before">;
  readonly ask: Ask;
}): Promise<{ readonly upstreams: Sorted[]; readonly doubted: Doubted[] }> => {
  const { onGitHub, at } = options;
  // A commit is asked once about a file, also when it gives no report. Undefined: it has no such file.
  const asked = new Map<string, FileRun | null | undefined>();
  const runAt = async (where: Elsewhere, its: TestFile) => {
    const key = `${where.sha} ${keyOf(its)}`;
    if (!asked.has(key))
      asked.set(
        key,
        options.textAt(where.sha, its.file) === null ? undefined : await options.ask(where, its),
      );
    return asked.get(key);
  };
  const upstreams: Sorted[] = [];
  const doubted: Doubted[] = [];
  for (const failure of options.failures) {
    const { pkg, file, test, message } = failure;
    const old = { pkg, file: options.oldPath(file) };
    const here = await runAt(at.before, old);
    // What this Mac never passed may have passed on Linux, where it now fails too.
    const there = saidOf(onGitHub.head[file], test).length > 0 ? onGitHub.before[old.file] : null;
    // Another error of the file does not say that the fork had not mended this one.
    const before = [here, there].find((run) =>
      test === null
        ? run?.errors.some((said) => sameWords(said, message)) === false
        : run?.passed.includes(test),
    );
    if (before === undefined || before === null) {
      // A file that broke does not say what its tests would have done.
      const isMute =
        here === null ||
        (here !== undefined && test !== null && broke(here) && countOf(here, test) === 0);
      const isNamed = test === null || countOf(here, test) + countOf(there, test) > 0;
      const missing = here === undefined ? "file" : isNamed ? null : "test";
      if (isMute) doubted.push({ ...failure, why: `${at.before.name} gave no report of it` });
      else if (missing === null) upstreams.push(failure);
      else
        upstreams.push({
          ...failure,
          message: `${message} (${at.before.name} has no ${missing} of this name, so no run says whether the fork had mended it)`,
        });
      continue;
    }
    const base = await runAt(at.base, old);
    if (base === null) doubted.push({ ...failure, why: `${at.base.name} gave no report of it` });
    else if (
      test === null
        ? base?.errors.length === 0
        : base !== undefined && passedAlone(before, test) && passedAlone(base, test)
    )
      upstreams.push({
        ...failure,
        message: `${message} (not so at the base or before the merge: upstream broke it)`,
      });
    else
      doubted.push({
        ...failure,
        why:
          test === null
            ? "the file had none in these words, lines included, before the merge, and the base has one"
            : base?.passed.includes(test)
              ? "two tests had its name before the merge, and one may have been mended"
              : "it passed before the merge, and not at the base",
      });
  }
  return { upstreams, doubted };
};
