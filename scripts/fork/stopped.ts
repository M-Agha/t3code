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
  has,
  idle,
  keyOf,
  known,
  passesIn,
  saidOf,
  sameWords,
  type Ask,
  type AskAll,
  type Asked,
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
const answers = (run: FileRun | null): run is FileRun =>
  run !== null && (run.errors.length === 0 || known(run).length > 0);
/** It broke before its first test. */
export const broke = (run: FileRun): boolean => run.errors.length > 0 && ran(run).length === 0;
/** A break keeps the test from running: of a hook above it, or of the file before its tests had names. */
const holds = (run: FileRun | null | undefined, test: string): boolean =>
  run !== null && run !== undefined && (run.unrun.includes(test) || !answers(run));

/** It names tests, all passed, and nothing beside them failed. With --passWithNoTests one can name none. */
const isGreen = (run: FileRun | null | undefined): boolean =>
  run !== null &&
  run !== undefined &&
  run.passed.length > 0 &&
  run.failed.length + run.errors.length + idle(run).length === 0;

const UNRUN = "kept from running by a broken hook";

/** A file, and the commits that do not say which tests it has. */
interface Unsaid {
  readonly file: string;
  readonly where: ReadonlyArray<string>;
}
/** The tests that stopped running. Only a file with a sign of it has other commits asked. */
export const stoppedTests = async (options: {
  readonly now: ReadonlyMap<string, FileRun>;
  readonly packageOf: (file: string) => string | null;
  /** GitHub's run of the old head, for what only Linux runs; null when there is none to read. */
  readonly was: Report | null;
  /** The files of it that a job reported which has more to say than its files do. */
  readonly loose: ReadonlySet<string>;
  /** This Mac's runs of HEAD, and the lone one of each file that failed. */
  readonly here: Report;
  readonly alone: Report;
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
  readonly asked: Asked;
  readonly askAll: AskAll;
}): Promise<{
  readonly stopped: Stopped[];
  /** They ran before the merge, and a break that the target has too keeps them from running here. */
  readonly keptOff: ReadonlyArray<Pick<Stopped, "file" | "test">>;
  /** No report of it came from there, or none that names a test. */
  readonly mute: Unsaid[];
  /** It broke there before its first test, and that does not fail `verify`. */
  readonly notCompared: Unsaid[];
  /** How many files of the old head were read from GitHub's run, and how many this Mac was asked about. */
  readonly oldRuns: { readonly github: number; readonly here: number };
}> => {
  const { was, at, textAt, askAll } = options;
  const times = (run: FileRun | null | undefined, test: string): number =>
    ran(run).filter((one) => one === test).length;
  /** What `read` finds in any of a commit's runs, a name as often as the run that has more of it. */
  const inAny = (
    runs: ReadonlyArray<FileRun | null>,
    read: (run: FileRun | null) => string[],
  ): string[] => runs.map(read).reduce(union, []);
  const suspects = [...options.now].flatMap(([file, run]) => {
    const head = ran(run);
    const old = options.oldPath(file);
    const pkg = options.packageOf(file);
    const seen = was?.[old] ?? null;
    const titles = testTitles(options.textNow(file));
    // They fail on this Mac or on GitHub, and do not run on the other, which may have had their green run.
    // One that passed alone here has a green run, as often as it ran beside the others.
    const lone = options.alone[file];
    const halves = run.failed
      .map(({ test }) => test)
      .filter(
        (test) =>
          !(lone !== undefined && passesIn(lone, test) && times(lone, test) >= times(run, test)) &&
          [options.here, options.github].some(
            (now) => now !== null && times(now[file], test) < times(run, test),
          ),
      );
    // No other sign of a test that stopped.
    const isWhole =
      !broke(run) &&
      allThere(titles, known(run)) &&
      // Where GitHub's run names the tests of before, `lost` below settles it by name.
      (known(seen).length > 0 || !hasTwins(titles, known(run))) &&
      idle(run).length === 0 &&
      !options.changed.has(file) &&
      lost(known(seen), head).length === 0 &&
      // A run made for another question, as of a failure, can have what is gone.
      [...options.asked(at.target, file), ...options.asked(at.before, old)].every(
        (that) => lost(has(that), head).length === 0,
      );
    if (isWhole && halves.length === 0) return [];
    const texts = {
      base: textAt(at.base.sha, old),
      before: textAt(at.before.sha, old),
      target: textAt(at.target.sha, file),
    };
    return [{ file, old, pkg, run, head, halves, isWhole, seen, texts }];
  });
  const atOld = ({ pkg, old }: { readonly pkg: string | null; readonly old: string }) => ({
    pkg,
    file: old,
  });
  const atTarget = await askAll(at.target, suspects);
  /**
   * GitHub's run of the old head answers only where no test can have gone unseen: why one is gone, or
   * has a title but no run there, can hang on what this Mac skips. A fixture's title only asks more.
   */
  const standsIn = ({ file, old, head, seen, texts }: (typeof suspects)[number]): boolean => {
    const there = atTarget.get(file) ?? null;
    const titles = testTitles(texts.before ?? "");
    return (
      // Of a file that GitHub has whole and green at HEAD, this Mac runs nothing (`macUnits`).
      [seen, options.github?.[file]].every(isGreen) &&
      !options.loose.has(old) &&
      allThere(titles, known(seen)) &&
      !hasTwins(titles, known(seen)) &&
      (texts.target === null || (there !== null && answers(there))) &&
      lost(ran(seen), head).length === 0 &&
      lost(there === null ? [] : known(there), head).length === 0
    );
  };
  const fromGitHub = new Set(suspects.filter(standsIn));
  const askedHere = suspects.filter((one) => !fromGitHub.has(one) && one.texts.before !== null);
  const atBefore = await askAll(at.before, askedHere.map(atOld));
  const compared = suspects.map((one) => {
    const { file, run, seen, texts } = one;
    const { github } = options;
    const there = atTarget.get(file) ?? null;
    const here = fromGitHub.has(one) ? seen : (atBefore.get(one.old) ?? null);
    // With those that a failure in a second package had made. The base's are not among them: what only
    // it has can clear a test, and never names one.
    const theres = [there, ...options.asked(at.target, file)];
    const heres = [here, ...options.asked(at.before, one.old)];
    const ranThere = inAny(theres, ran);
    // A break that is here too is not HEAD's loss, but for a test that the target runs, or that GitHub ran
    // before and now does not though no break keeps it there. `keptOff` names what this lets pass.
    const isSame = (test: string): boolean =>
      holds(options.here[file], test) &&
      !ranThere.includes(test) &&
      !(github !== null && ran(seen).includes(test) && !holds(github[file], test));
    const hasAt = (that: FileRun | null) => lost(has(that), (that?.unrun ?? []).filter(isSame));
    // A failure on one of the two does not stand for the other's run.
    const lostHalf = one.halves.filter((test) =>
      [...heres.map((was) => [was, options.here] as const), [seen, options.github] as const].some(
        ([was, now]) => now !== null && times(was, test) > times(now[file], test),
      ),
    );
    const silent = [
      { where: at.target, that: there, text: texts.target },
      { where: at.before, that: here, text: texts.before },
    ].filter(({ that, text }) => text !== null && !answers(that));
    // It broke there before its first test. Where HEAD's broke too, that can be upstream's own; where a
    // failure was the only sign, and no run of it is lost, nothing asks for more.
    const isSpared = broke(run) || (one.isWhole && lostHalf.length === 0);
    const isListed = ({ that }: { readonly that: FileRun | null }) => that !== null && isSpared;
    // By name: no run tells which of two tests of one name it was.
    const head = one.head.filter((test) => !lostHalf.includes(test));
    const target = inAny(theres, hasAt);
    // When GitHub has no run of HEAD, a test that does not start here does not say that one which ran there
    // has stopped; nor does one that a break keeps from running there, now as before.
    const onLinux =
      github === null
        ? ran(seen).filter((test) => !idle(run).includes(test))
        : has(seen).filter((test) => ran(seen).includes(test) || !holds(github[file], test));
    const before = union(onLinux, inAny(heres, hasAt));
    // Only GitHub ran it before, as this Mac skips it. Where the fork had not edited the file, the base ran
    // it there too if it skips it here: `base` below needs that, or upstream's rename reads as a loss.
    const skippedHere = inAny(heres, (its) => [...(its?.skipped ?? [])]);
    const onlyLinux =
      texts.base !== null && texts.base === texts.before
        ? inBoth(inBoth(ran(seen), before), skippedHere)
        : [];
    // One side alone has it: whether the other took it away is for the base to say.
    const oneSided = lost(union(before, target), union(inBoth(before, target), head)).length > 0;
    return {
      ...one,
      head,
      target,
      before,
      ranBefore: union(ran(seen), inAny(heres, ran)),
      ranThere,
      onlyLinux,
      knownThere: inAny(theres, known),
      isSame,
      isKept: (test: string) => isSame(test) && theres.some((that) => holds(that, test)),
      oneSided,
      silent,
      mute: silent.filter((one) => !isListed(one)).map(({ where }) => where.name),
      notCompared: silent.filter(isListed).map(({ where }) => where.name),
    };
  });

  const atBase = await askAll(at.base, compared.filter(({ oneSided }) => oneSided).map(atOld));
  /** Who fails a test at HEAD that the other of the two does not run, and why it does not. */
  const halfSaid = (file: string, test: string): string => {
    const [by, there, run] =
      saidOf(options.github?.[file], test).length > 0
        ? ["GitHub", "here", options.here[file]]
        : ["this Mac", "on GitHub", options.github?.[file]];
    const why =
      run === undefined
        ? `no run ${there} gave a report of it`
        : !answers(run)
          ? `its file breaks before its first test ${there}`
          : holds(run, test)
            ? `a hook above it breaks ${there}`
            : `does not run ${there}`;
    return `at HEAD fails on ${by} and ${why}`;
  };
  const said = compared.map(({ file, head, halves, before, target, ...one }) => {
    const base = atBase.get(one.old) ?? null;
    const isMute = one.oneSided && one.texts.base !== null && !answers(base);
    const onlyLinux = inBoth(one.onlyLinux, base?.skipped ?? []);
    const baseHas = union(has(base), onlyLinux);
    // Where one gave no answer, what the base has counts as there, as it does not say that it took a test
    // away: only the other's tests can be lost. But for one that broke as the file does here.
    const orBase = (tests: ReadonlyArray<string>, where: Elsewhere) => {
      const mute = one.silent.find((its) => its.where === where);
      if (mute === undefined) return tests;
      return union(
        tests,
        baseHas.filter((test) => mute.that === null || !one.isSame(test)),
      );
    };
    const gone = lostNames({
      base: baseHas,
      before: orBase(before, at.before),
      target: union(orBase(target, at.target), inBoth(onlyLinux, one.knownThere)),
      head,
    });
    const stopped = [...new Set(gone)]
      .filter((test) => before.includes(test) || target.includes(test))
      .map((test) => ({
        file,
        test,
        where: [
          ...(before.includes(test)
            ? [`${one.ranBefore.includes(test) ? "ran" : `was ${UNRUN}`} before the merge`]
            : []),
          ...(target.includes(test)
            ? [`${one.ranThere.includes(test) ? "runs" : `is ${UNRUN}`} at the target`]
            : []),
          ...(halves.includes(test) ? [halfSaid(file, test)] : []),
        ].join(" and "),
      }));
    const keptOff = lost(one.ranBefore, head)
      .filter((test) => one.isKept(test) && !gone.includes(test))
      .map((test) => ({ file, test }));
    const mute = [...one.mute, ...(isMute ? [at.base.name] : [])];
    return { file, stopped, keptOff, mute, notCompared: one.notCompared };
  });
  const unsaid = (which: "mute" | "notCompared"): Unsaid[] =>
    said.flatMap(({ file, [which]: where }) => (where.length === 0 ? [] : [{ file, where }]));
  return {
    stopped: said.flatMap(({ stopped }) => stopped),
    keptOff: said.flatMap(({ keptOff }) => keptOff),
    mute: unsaid("mute"),
    notCompared: unsaid("notCompared"),
    oldRuns: { github: fromGitHub.size, here: askedHere.length },
  };
};

/** A failure the target has too, and why it may be the fork's fix gone. */
export interface Doubted extends Sorted {
  readonly why: string;
}
/** Whether a test passed, and no other of its name did anything, nor the same one in another run. */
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
  /** GitHub's runs of the old head, empty without one, and of HEAD, for what fails on Linux. */
  readonly onGitHub: { readonly before: Report; readonly head: Report | null };
  readonly oldPath: (file: string) => string;
  /** Null when the commit has no such file. */
  readonly textAt: (sha: string, file: string) => string | null;
  readonly at: Pick<Sides<Elsewhere>, "base" | "before">;
  readonly ask: Ask;
}): Promise<{
  readonly upstreams: Sorted[];
  /** Upstream's own too, but GitHub had them green before the merge, and has no run of HEAD. */
  readonly unseen: Sorted[];
  readonly doubted: Doubted[];
}> => {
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
  const unseen: Sorted[] = [];
  const doubted: Doubted[] = [];
  for (const failure of options.failures) {
    const { pkg, file, test, message } = failure;
    const old = { pkg, file: options.oldPath(file) };
    const here = await runAt(at.before, old);
    // What this Mac never passed may have passed on Linux, where it now fails too.
    const wasThere = onGitHub.before[old.file];
    const there = saidOf(onGitHub.head?.[file], test).length > 0 ? wasThere : null;
    // Another error of the file does not say that the fork had not mended this one.
    const wasFree = (run: FileRun | null | undefined): boolean =>
      test === null
        ? run?.errors.some((said) => sameWords(said, message)) === false
        : run?.passed.includes(test) === true;
    const before = [here, there].find(wasFree);
    const isUnseen = onGitHub.head === null && wasFree(wasThere);
    const passing = isUnseen ? unseen : upstreams;
    if (before === undefined || before === null) {
      // A file that broke does not say what its tests would have done.
      const isUnrun = test !== null && [here, there].some((run) => run?.unrun.includes(test));
      const isMute =
        here === null ||
        (here !== undefined && test !== null && broke(here) && countOf(here, test) === 0);
      const isNamed = test === null || countOf(here, test) + countOf(there, test) > 0;
      const missing = here === undefined ? "file" : isNamed ? null : "test";
      if (isUnrun) doubted.push({ ...failure, why: `it was ${UNRUN} before the merge` });
      else if (isMute) doubted.push({ ...failure, why: `${at.before.name} gave no report of it` });
      else if (missing === null || isUnseen) passing.push(failure);
      else
        upstreams.push({
          ...failure,
          message: `${message} (${at.before.name} has no ${missing} of this name, so no run says whether the fork had mended it)`,
        });
      continue;
    }
    const base = await runAt(at.base, old);
    if (base === null) doubted.push({ ...failure, why: `${at.base.name} gave no report of it` });
    else if (test !== null && base?.unrun.includes(test))
      doubted.push({ ...failure, why: `it is ${UNRUN} at the base` });
    else if (
      test === null
        ? base?.errors.length === 0
        : base !== undefined && passedAlone(before, test) && passedAlone(base, test)
    )
      passing.push({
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
              ? "two tests had its name before the merge, or two runs of one differed, and one may have been mended"
              : "it passed before the merge, and not at the base",
      });
  }
  return { upstreams, unseen, doubted };
};
