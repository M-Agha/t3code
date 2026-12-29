// oxlint-disable effecttsgo/node-builtin-import -- A one-shot fork tool; synchronous Node APIs keep it small.
// Tests that stopped running: each ran before the merge or runs at the target, and HEAD, whose suite
// has just run, runs it no more. A skip, a gate, a config or a shorter table does that, and the suite
// stays green. Only a file with a sign of it has other commits asked, one commit after the other. The
// runs decide; what they cannot tell apart is named, for `--dropped` to take.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { ROOT_DIR } from "./git.ts";
import {
  inBoth,
  isTitleOf,
  lost,
  lostNames,
  ran,
  takenAway,
  testTitles,
  union,
  type Sides,
} from "./losses.ts";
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

export const stoppedTests = async (options: {
  readonly now: ReadonlyMap<string, FileRun>;
  readonly packageOf: (file: string) => string | null;
  /** GitHub's run of the old head; null when there is none to read: that head is then asked here. */
  readonly was: Report | null;
  /** Whether GitHub ran HEAD too. If not, a test skipped now may be one this Mac never runs. */
  readonly onGitHub: boolean;
  /** Test files whose fork patch the merge or a commit after it changed. */
  readonly changed: ReadonlySet<string>;
  /** A file as it is at HEAD, by the path it had before the merge. */
  readonly oldPath: (file: string) => string;
  readonly textAt: (sha: string, file: string) => string | null;
  readonly at: Omit<Sides<Elsewhere>, "head">;
  readonly askAll: AskAll;
}): Promise<{ readonly stopped: Stopped[]; readonly mute: Array<Omit<Stopped, "test">> }> => {
  const { was, at, textAt, askAll } = options;
  const suspects = [...options.now].flatMap(([file, run]) => {
    const head = ran(run);
    // It broke before its first test: that failure is its own, and sorted with the others.
    if (run.error !== null && head.length === 0) return [];
    const old = options.oldPath(file);
    const seen = was?.[old] ?? null;
    const titles = testTitles(NodeFS.readFileSync(NodePath.join(ROOT_DIR, file), "utf8"));
    if (
      known(run).length >= titles.length &&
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
    const { file, run, head, seen, texts } = one;
    const there = atTarget.get(file) ?? null;
    if (texts.target !== null && !answers(there)) {
      mute.push({ file, where: at.target.name });
      return [];
    }
    const target = ran(there);
    // GitHub's run does not say whether a test it skipped or left out runs on a Mac. Nor, when it has
    // no run of HEAD, does a skip here say that a test which ran there has stopped.
    const before = ran(seen).filter((test) => options.onGitHub || !run.skipped.includes(test));
    const open = union(union(known(seen), target), lost(run.skipped, known(there)));
    const unsure =
      known(seen).length === 0 ||
      lost(open, union(before, head)).length > 0 ||
      testTitles(texts.before ?? "").some(
        (title) => !known(seen).some((test) => isTitleOf(title, test)),
      );
    return [{ ...one, target, before, askHere: texts.before !== null && unsure }];
  });

  const atOld = ({ pkg, old }: { readonly pkg: string | null; readonly old: string }) => ({
    pkg,
    file: old,
  });
  const atBefore = await askAll(at.before, half.filter(({ askHere }) => askHere).map(atOld));
  const compared = half.flatMap((one) => {
    const here = atBefore.get(one.old) ?? null;
    if (one.askHere && !answers(here)) {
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
  const stopped = compared.flatMap(({ file, old, head, texts, before, target, both }) => {
    const base = atBase.get(old) ?? null;
    const [had, ours, theirs] = [
      testTitles(texts.base ?? ""),
      testTitles(texts.before ?? ""),
      testTitles(texts.target ?? ""),
    ];
    const byText = (test: string) =>
      !both.includes(test) &&
      takenAway(
        test,
        before.includes(test)
          ? { base: had, away: theirs, other: ours }
          : { base: had, away: ours, other: theirs },
      );
    const gone = answers(base)
      ? lostNames({ base: ran(base), before, target, head })
      : lost(union(before, target), head).filter((test) => !byText(test));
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
