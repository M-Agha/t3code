// What the runs come to: whose each failure is, what stopped running, and what of it fails `verify`. It
// runs, reads and prints nothing itself, so a test can put every state of a test through it.
import type { CiRead, LeftJob } from "./ci.ts";
import { ran, type Dropped, type Sides } from "./losses.ts";
import { broke, lostFixes, stoppedTests } from "./stopped.ts";
import {
  countOf,
  idle,
  saidOf,
  sameWords,
  TWICE,
  withoutLines,
  type Ask,
  type AskAll,
  type Asked,
  type Elsewhere,
  type Progress,
  type Sorted,
  type SuiteResult,
} from "./suite.ts";

export const todo = (items: ReadonlyArray<string>): string =>
  items.map((item) => `\n  - [ ] ${item.replaceAll("\n", "\n      ")}`).join("");
export const jobLine = ({ name, said }: LeftJob): string => `GitHub's ${name} ${said}`;
/** As `--dropped` takes it: a failure outside every test, by its file. */
const nameOf = ({ file, test }: Pick<Sorted, "file" | "test">): string =>
  test === null ? file : `${file}::${test}`;

/** A line to print, and the tests, files, steps, jobs or packages it is about. */
export interface Said {
  readonly line: string;
  readonly names: ReadonlyArray<string>;
}
/** What fails `verify`, and what gets past it: a commit, another run, or `--dropped` with its names. */
export interface Broken extends Said {
  readonly way: "commit" | "rerun" | "dropped";
}
export interface Verdict {
  /** The failures, and the failed steps that pass, by whose they are. */
  readonly sorted: ReadonlyArray<Said>;
  /** Empty: `verify` passes. */
  readonly broken: ReadonlyArray<Broken>;
}

export const verdictOf = async (options: {
  readonly suite: SuiteResult;
  /** The target's tag. */
  readonly target: string;
  /** The must-run tests that did not run, a line each. */
  readonly mustRun: ReadonlyArray<string>;
  /** What became of check:changed. */
  readonly steps: Pick<Progress, "checked" | "excused" | "doubted">;
  /** GitHub's runs of HEAD and of the old head. */
  readonly ci: CiRead;
  readonly old: CiRead;
  /** Test files whose fork patch the merge or a commit after it changed. */
  readonly changed: ReadonlySet<string>;
  /** A file as it is at HEAD, by the path it had before the merge. */
  readonly oldPath: (file: string) => string;
  /** A file's text as it lies in the checkout, and at a commit, HEAD too: null when that has no such file. */
  readonly textNow: (file: string) => string;
  readonly textAt: (sha: string, file: string) => string | null;
  readonly at: Omit<Sides<Elsewhere>, "head">;
  readonly ask: Ask;
  readonly asked: Asked;
  readonly askAll: AskAll;
  readonly dropped: Dropped;
}): Promise<Verdict> => {
  const { suite, steps, ci, old, oldPath, textAt, at, dropped } = options;
  const was = old.kind === "run" ? old.files : null;
  const fixes = await lostFixes({
    failures: suite.sorted.upstream,
    onGitHub: { before: was ?? {}, head: ci.kind === "run" ? ci.files : null },
    oldPath,
    textAt,
    at,
    ask: options.ask,
  });
  // Last: each run made for another question can show a test that is gone.
  const { stopped, mute, notCompared } = await stoppedTests({
    now: suite.files,
    packageOf: suite.packageOf,
    was,
    here: suite.here,
    alone: suite.alone,
    github: ci.kind === "run" ? ci.files : null,
    changed: options.changed,
    oldPath,
    textNow: options.textNow,
    textAt,
    at,
    asked: options.asked,
    askAll: options.askAll,
  });

  /** Whether `--dropped` names a failure: one outside every test, by its file. */
  const isDropped = ({ file, test }: Sorted, what: string): boolean =>
    test === null ? dropped.path(file, what) : dropped.test(file, test, what);
  const unanswered = mute.filter(
    ({ file, where }) => !dropped.path(file, `${where.join(" and ")} gave no report of it`),
  );
  const notRunning = stopped.filter(
    ({ file, test }) => !dropped.test(file, test, "it does not run"),
  );
  const otherwise = suite.sorted.otherwise.filter(
    (one) => !isDropped(one, "it fails at the target for another reason"),
  );
  // Nobody ran these at HEAD, and this Mac cannot say whether Linux still would.
  const untold = [...suite.files].flatMap(([file, run]) => {
    const tests =
      ci.kind === "run"
        ? []
        : ran(was?.[oldPath(file)]).filter(
            (test) =>
              idle(run).includes(test) &&
              !stopped.some((one) => one.file === file && one.test === test),
          );
    return tests.length === 0 ? [] : [{ file, tests }];
  });
  const doubted = fixes.doubted.filter((one) => !isDropped(one, one.why));
  const doubtedSteps = steps.doubted.filter(
    (name) => !dropped.path(name, "the step fails as at the target, and did not before the merge"),
  );

  // Red there before the merge, in the same words: the merge did not make it, and a rerun changes nothing.
  const thereBefore = ({ file, test }: Sorted) => saidOf(was?.[oldPath(file)], test);
  // Where upstream or the merge edited the file, its lines have other numbers: only the words compare.
  const isShared = ({ file, test }: Sorted) =>
    test !== null &&
    [was?.[oldPath(file)], ci.kind === "run" ? ci.files[file] : null].some(
      (run) => countOf(run, test) > 1,
    );
  const wasRed = (one: Sorted) => {
    if (isShared(one)) return false;
    const isEdited = textAt(at.before.sha, oldPath(one.file)) !== textAt("HEAD", one.file);
    const words = (message: string) => (isEdited ? withoutLines(message) : message);
    return thereBefore(one).some((said) => sameWords(words(said), words(one.message)));
  };
  const redBefore = suite.sorted.onlyGitHub.filter(wasRed);
  const redNow = suite.sorted.onlyGitHub.filter((one) => !wasRed(one));
  /**
   * Green there before the merge, or of a file the old head does not have: the merge broke it, or a commit
   * since. A run that lacks a file its commit has says nothing of it.
   */
  const isNew = ({ file, test }: Sorted): boolean => {
    if (was === null) return false;
    const run = was[oldPath(file)];
    if (run === undefined) return textAt(at.before.sha, oldPath(file)) === null;
    return test === null
      ? run.errors.length === 0
      : !broke(run) && saidOf(run, test).length === 0 && !idle(run).includes(test);
  };
  const newRed = redNow.filter(isNew);
  const unsettled = redNow.filter(
    (one) => !isNew(one) && !isDropped(one, "only GitHub saw it fail"),
  );
  const wasSaid = (one: LeftJob) =>
    one.comparable === true &&
    old.kind === "run" &&
    old.left.some(
      (had) => had.comparable === true && had.name === one.name && sameWords(had.said, one.said),
    );
  const jobsBefore = ci.left.filter(wasSaid);
  const noOldRun =
    old.kind === "run"
      ? ""
      : ` Whether one was red there before the merge cannot be told: ${old.why}.`;

  /** What a break of the file keeps from running here. Where that is no new loss, only this tells it. */
  const keptOff = ({ pkg, file, test }: Sorted): string => {
    const run = suite.here[file];
    if (test !== null || run === undefined || run.errors.length === 0) return "";
    const isNone = ran(run).length === 0;
    if (!isNone && run.unrun.length === 0) return "";
    const its = { pkg, file: oldPath(file) };
    const [had = 0] = [was?.[its.file], options.asked(at.before, its)]
      .map((old) => ran(old).filter((one) => isNone || run.unrun.includes(one)).length)
      .toSorted((a, b) => b - a);
    const off = isNone ? "none of its tests runs" : `${run.unrun.length} of its tests do not run`;
    return ` (${off} here${had === 0 ? "" : `; ${had} ran before the merge`})`;
  };
  const failureLine = (one: Sorted): string =>
    `${one.pkg ?? "root"}: ${one.file}${one.test === null ? "" : ` > ${one.test}`}: ${one.message}${keptOff(one)}`;

  const say = (line: string, names: ReadonlyArray<string>, items = names): ReadonlyArray<Said> =>
    names.length === 0 ? [] : [{ line: `${names.length} ${line}${todo(items)}`, names }];
  /** One of the kinds that are printed also when there is none. */
  const always = (line: string, failures: ReadonlyArray<Sorted>): Said => ({
    line: `${failures.length} ${line}${todo(failures.map(failureLine))}`,
    names: failures.map(nameOf),
  });
  const { fresh, unsteady } = suite.sorted;
  const sorted = [
    ...say(
      `steps of check:changed that fail at ${options.target} the same way, upstream's own:`,
      steps.excused,
    ),
    always(
      `new failures: each failed at HEAD twice and passes at ${options.target}, or is not there.`,
      fresh,
    ),
    always(
      `of upstream's own: each fails at HEAD and at ${options.target}, and no run shows that the fork had mended it.`,
      fixes.upstreams,
    ),
    always("unsteady: each failed once and passed alone.", unsteady),
    ...say(
      `that fail at ${options.target} too, for another reason, which can hide what the fork broke. Fix it, or name it with --dropped '<path>::<test>'.`,
      otherwise.map(nameOf),
      otherwise.map((one) => `${nameOf(one)}: ${one.message}${keptOff(one)} (there: ${one.there})`),
    ),
    ...say(
      `that fail at ${options.target} too, where the fork's fix may be what the merge lost: put it back, or name each with --dropped '<path>::<test>'.`,
      doubted.map(nameOf),
      doubted.map((one) => `${nameOf(one)}: ${one.message}${keptOff(one)} (${one.why})`),
    ),
    ...say(
      "red on GitHub before this merge too: each was said there of the old head in the same words, and no test of it fails here.",
      [...redBefore.map(nameOf), ...jobsBefore.map(({ name }) => name)],
      [...redBefore.map(failureLine), ...jobsBefore.map(jobLine)],
    ),
    ...say(
      "that failed on GitHub and passed alone here or are skipped here, and were green there before the merge or are new: rerun its failed jobs there, then verify --resume; one that fails again is fixed in a commit.",
      newRed.map(nameOf),
      newRed.map(failureLine),
    ),
    ...say(
      `that failed on GitHub and passed alone here or are skipped here, and that no run there shows green before the merge: rerun its failed jobs there, then verify --resume, or name one that fails again with --dropped '<path>::<test>'.${noOldRun}`,
      unsettled.map(nameOf),
      unsettled.map((one) => {
        const [said] = thereBefore(one);
        const shared = isShared(one) ? TWICE : "";
        return `${nameOf(one)}: ${one.message}${keptOff(one)}${said === undefined ? "" : ` (before the merge: ${said}${shared})`}`;
      }),
    ),
    ...say(
      "files not compared with a commit where each broke before its first test, so it does not say which tests it has. This does not fail verify; a worktree that is broken itself does the same, so read the output above:",
      notCompared.map(({ file }) => file),
      notCompared.map(
        ({ file, where }) =>
          `${file}: not compared: ${where.join(" and ")} broke before its first test`,
      ),
    ),
    ...say(
      `tests or files that ran on GitHub before the merge, that this Mac skips or fails as ${options.target} does, and whose state there no run of this commit says. This does not fail verify; to settle it, push the commit to upgrade/<n>, then verify --resume:`,
      [
        ...fixes.unseen.map(nameOf),
        ...untold.flatMap(({ file, tests }) => tests.map((test) => nameOf({ file, test }))),
      ],
      [
        ...fixes.unseen.map(failureLine),
        ...untold.map(({ file, tests }) => `${file}: ${tests.length}`),
      ],
    ),
  ];

  const fails = (way: Broken["way"], some: ReadonlyArray<Said>): ReadonlyArray<Broken> =>
    some.map((one) => ({ ...one, way }));
  /** Failures the list above has with their words. */
  const count = (line: string, failures: ReadonlyArray<Sorted>) =>
    say(line, failures.map(nameOf), []);
  const broken = [
    ...fails(
      "commit",
      steps.checked
        ? []
        : [{ line: "check:changed failed (its output is above)", names: ["check:changed"] }],
    ),
    ...fails(
      "commit",
      count(
        "new failures: fix each in a commit, also one that was red here before the merge",
        fresh,
      ),
    ),
    ...fails("rerun", count("failures only GitHub saw, green there before or new", newRed)),
    ...fails("dropped", count("failures only GitHub saw, listed above", unsettled)),
    ...fails(
      "dropped",
      suite.unread
        .filter(({ id, said }) => !dropped.path(id, said))
        .map(({ id, said }) => ({
          line: `${id}: ${said}: read its output above, then verify --resume, or name it with --dropped '${id}'.`,
          names: [id],
        })),
    ),
    ...fails(
      "dropped",
      ci.left.flatMap((one) =>
        one.todo === null || wasSaid(one) || dropped.path(one.name, `GitHub's job ${one.said}`)
          ? []
          : [
              {
                line: `${jobLine(one)}: ${one.todo}, or name it with --dropped '${one.name}'.${one.comparable === true ? noOldRun : ""}`,
                names: [one.name],
              },
            ],
      ),
    ),
    ...fails(
      "rerun",
      say(
        "test files never ran: fix why in a commit, or verify --resume without their package's --dropped:",
        suite.neverRan,
      ),
    ),
    ...fails(
      "commit",
      options.mustRun.map((line) => ({ line: `must run, and did not: ${line}`, names: [line] })),
    ),
    ...fails("dropped", count("failures the target has for another reason", otherwise)),
    ...fails("dropped", count("failures that may be the fork's fix gone, listed above", doubted)),
    ...fails(
      "dropped",
      say(
        "steps of check:changed fail as at the target, and did not before the merge: put the fork's fix back or, where upstream broke it, name the step with --dropped '<step>':",
        doubtedSteps,
      ),
    ),
    ...fails(
      "dropped",
      say(
        "tests stopped running: put each back, or name it in full with --dropped '<path>::<test>':",
        notRunning.map(nameOf),
        notRunning.map((one) => `${nameOf(one)}: ${one.where}`),
      ),
    ),
    ...fails(
      "dropped",
      say(
        "files whose tests cannot be compared: read the output above, or name each with --dropped <path>:",
        unanswered.map(({ file }) => file),
        unanswered.map(
          ({ file, where }) => `${file}: ${where.join(" and ")} gave no report of it to compare`,
        ),
      ),
    ),
  ];
  return { sorted, broken };
};
