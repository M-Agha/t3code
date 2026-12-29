// oxlint-disable effecttsgo/node-builtin-import -- A one-shot fork tool; synchronous Node APIs keep it small.
// Tests that stopped running: each ran before the merge or runs at the target, and HEAD, whose suite
// has just run, runs it no more. A skip, a gate, a config or a shorter table does that, and the suite
// stays green. Only a file with a sign of it has another commit asked, one run each.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { ROOT_DIR } from "./git.ts";
import { lost, lostNames, ran, takenAway, testTitles, union, type Sides } from "./losses.ts";
import type { Ask, Elsewhere, FileRun, Report } from "./suite.ts";

export interface Stopped {
  readonly file: string;
  readonly test: string;
  /** Where it runs or ran. */
  readonly where: string;
}
const answers = (run: FileRun | null): run is FileRun =>
  run !== null && (run.error === null || ran(run).length + run.skipped.length > 0);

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
  readonly ask: Ask;
}): Promise<{ readonly stopped: Stopped[]; readonly mute: Array<Omit<Stopped, "test">> }> => {
  const { was, at, textAt, ask } = options;
  const stopped: Stopped[] = [];
  const mute: Array<Omit<Stopped, "test">> = [];
  for (const [file, run] of options.now) {
    const head = ran(run);
    // It broke before its first test: that failure is its own, and sorted with the others.
    if (run.error !== null && head.length === 0) continue;
    const old = options.oldPath(file);
    const seen = was?.[old];
    // GitHub's run does not say whether a test it skipped runs on a Mac, nor the other way round.
    const unsure = (test: string) =>
      seen === undefined ||
      seen.skipped.includes(test) ||
      (!options.onGitHub && run.skipped.includes(test));
    let before = ran(seen).filter((test) => !unsure(test));
    const titles = testTitles(NodeFS.readFileSync(NodePath.join(ROOT_DIR, file), "utf8"));
    const fewer = seen === undefined && head.length + run.skipped.length < titles.length;
    const gone = lost(before, head);
    if (!fewer && run.skipped.length === 0 && !options.changed.has(file) && gone.length === 0)
      continue;

    const texts = {
      base: textAt(at.base.sha, old),
      before: textAt(at.before.sha, old),
      target: textAt(at.target.sha, file),
    };
    // Written since the merge: no side ever ran it.
    if (texts.before === null && texts.target === null) continue;
    const named = {
      base: testTitles(texts.base ?? ""),
      before: testTitles(texts.before ?? ""),
      target: testTitles(texts.target ?? ""),
    };
    const settled = (test: string) => takenAway(test, named);
    if (
      !fewer &&
      run.skipped.length === 0 &&
      !options.changed.has(file) &&
      gone.every((test) => settled(test))
    )
      continue;

    const pkg = options.packageOf(file);
    const there = await ask(at.target, { pkg, file });
    if (texts.target !== null && !answers(there)) {
      mute.push({ file, where: at.target.name });
      continue;
    }
    const target = ran(there);
    const open = [
      ...lost(union(before, target), head),
      ...run.skipped.filter((test) => !target.includes(test) && !there?.skipped.includes(test)),
    ];
    // Where GitHub has no run of it, a file the fork had not edited has upstream's tests alone.
    const unread = seen === undefined && texts.before !== texts.base;
    if (texts.before !== null && (unread || open.some(unsure))) {
      const here = await ask(at.before, { pkg, file: old });
      if (!answers(here)) {
        mute.push({ file, where: at.before.name });
        continue;
      }
      before = union(before, ran(here));
    }
    // One side alone has it: whether the other took it away is for the base to say.
    const oneSided = lost(union(before, target), head).some(
      (test) => !settled(test) && !(before.includes(test) && target.includes(test)),
    );
    const base = oneSided ? ran(await ask(at.base, { pkg, file: old })) : [];
    for (const test of new Set(lostNames({ base, before, target, head })))
      if (!settled(test))
        stopped.push({
          file,
          test,
          where: [
            ...(before.includes(test) ? ["ran before the merge"] : []),
            ...(target.includes(test) ? ["runs at the target"] : []),
          ].join(" and "),
        });
  }
  return { stopped, mute };
};
