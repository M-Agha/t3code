// Tests that stopped running: each ran before the merge or runs at the target, and HEAD, whose suite
// has just run, runs it no more. A skip, a gate or a shorter table does that, and the suite stays green.
// Only a file with a sign of it has other commits asked, one after the other. Their runs decide, not the
// text; what they cannot tell apart is named. tables.test.ts lists what still passes in silence.
import { allThere, inBoth, lost, lostNames, ran, testTitles, union, type Sides } from "./losses.ts";
import type { AskAll, Elsewhere, FileRun, Report } from "./suite.ts";

export interface Stopped {
  readonly file: string;
  readonly test: string;
  /** Where it runs or ran. */
  readonly where: string;
}
/** Every test a run names: those that ran and those it skipped. */
const known = (run: FileRun | null): string[] => [...ran(run), ...(run?.skipped ?? [])];
const answers = (run: FileRun | null): run is FileRun =>
  run !== null && (run.error === null || known(run).length > 0);
/** It broke before its first test. */
const broke = (run: FileRun): boolean => run.error !== null && ran(run).length === 0;

export const stoppedTests = async (options: {
  readonly now: ReadonlyMap<string, FileRun>;
  readonly packageOf: (file: string) => string | null;
  /** GitHub's run of the old head, for what only Linux runs; null when there is none to read. */
  readonly was: Report | null;
  /** Whether GitHub ran HEAD too. If not, a test skipped now may be one this Mac never runs. */
  readonly onGitHub: boolean;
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
  const suspects = [...options.now].flatMap(([file, run]) => {
    const head = ran(run);
    const old = options.oldPath(file);
    const seen = was?.[old] ?? null;
    if (
      !broke(run) &&
      allThere(testTitles(options.textNow(file)), known(run)) &&
      run.skipped.length === 0 &&
      !options.changed.has(file) &&
      lost(known(seen), head).length === 0
    )
      return [];
    const texts = {
      base: textAt(at.base.sha, old),
      before: textAt(at.before.sha, old),
      target: textAt(at.target.sha, file),
    };
    return [{ file, old, pkg: options.packageOf(file), run, head, seen, texts }];
  });
  const mute: Array<Omit<Stopped, "test">> = [];

  const atTarget = await askAll(at.target, suspects);
  const half = suspects.flatMap((one) => {
    const { file, run, seen, texts } = one;
    const there = atTarget.get(file) ?? null;
    // Broken here and not at the target is a new failure, which names the file. Broken at both reads as
    // upstream's own: whether it ran before the merge is then for the old head to say.
    if (broke(run) && (there === null || there.error === null)) return [];
    if (texts.target !== null && !answers(there) && !broke(run)) {
      mute.push({ file, where: at.target.name });
      return [];
    }
    // When GitHub has no run of HEAD, a skip here does not say that a test which ran there has stopped.
    const before = ran(seen).filter((test) => options.onGitHub || !run.skipped.includes(test));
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
    const before = union(one.before, ran(here));
    const both = inBoth(before, one.target);
    // One side alone has it: whether the other took it away is for the base to say.
    const oneSided = lost(union(before, one.target), union(both, one.head)).length > 0;
    return [{ ...one, before, both, oneSided }];
  });

  const atBase = await askAll(at.base, compared.filter(({ oneSided }) => oneSided).map(atOld));
  const stopped = compared.flatMap(({ file, old, head, texts, before, target, both, oneSided }) => {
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
      ].join(" and "),
    }));
  });
  return { stopped, mute };
};
