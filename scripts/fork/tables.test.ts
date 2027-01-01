// Every way a file's copies, a test and a failure can stand at the four points of a merge. Each table
// judges by an oracle of its own, written from FORK.md's promise and not from the code: what one side
// had and the other did not take away is at HEAD, or is named. What passes in silence all the same
// stands in a list with its reason, and the list is held to: a combination more or less fails.
import { describe, expect, it } from "vite-plus/test";

import { lostNames, testTitles } from "./losses.ts";
import type { FileRun } from "./report.ts";
import { lostFixes, stoppedTests } from "./stopped.ts";
import { joinRuns, sortFailures, type Elsewhere, type Report } from "./suite.ts";
import { mergedRepo } from "./testing.ts";

describe("a file at the base, at both sides of the target's merge and at HEAD", () => {
  const NONE = "-";
  /** `base fork upstream now`: letters are copies that differ, "-" is no file; one line for all its like. */
  const shapes = (() => {
    const all = new Set<string>();
    for (const base of ["A", NONE])
      for (const fork of ["A", "B", NONE])
        for (const upstream of ["A", "B", "C", NONE])
          for (const now of new Set([base, fork, upstream, "D", NONE]))
            if ([base, fork, upstream].some((copy) => copy !== NONE))
              all.add([base, fork, upstream, now].join(" "));
    return [...all];
  })();
  const pathOf = (shape: string): string => `table/${shape.replaceAll(" ", "")}.txt`;
  /** The files that have a copy at `point`; no two files share a line, or git would see a move. */
  const at = (point: number): Record<string, string> =>
    Object.fromEntries(
      shapes.flatMap((shape) => {
        const copy = shape.split(" ")[point] ?? NONE;
        return copy === NONE ? [] : [[pathOf(shape), `${copy} of ${shape}\n`]];
      }),
    );
  const without = (point: number): string[] =>
    shapes.filter((shape) => shape.split(" ")[point] === NONE).map(pathOf);
  const isQuestion = ([base, fork, upstream]: ReadonlyArray<string>): boolean =>
    base !== NONE &&
    (fork === NONE) !== (upstream === NONE) &&
    (fork === NONE ? upstream : fork) !== base;
  it("is asked about wherever HEAD lacks what a side did, but for a copy that no one had", () => {
    const [base, fork, upstream, now] = [at(0), at(1), at(2), at(3)];
    const drops = (point: number) => without(point).filter((path) => base[path] !== undefined);
    const isOpen = (shape: string) => {
      const [was, its, theirs] = shape.split(" ");
      return its !== theirs && its !== was && theirs !== was;
    };
    mergedRepo(
      ({ git, commit, write, verify }) => {
        for (const path of shapes.filter(isOpen).map(pathOf)) {
          const text = now[path];
          if (text === undefined) git("rm", "-qf", "--ignore-unmatch", path);
          else write(path, text);
        }
        git("add", "-A");
        git("commit", "-q", "--no-edit");
        for (const path of without(3)) git("rm", "-qf", "--ignore-unmatch", path);
        commit("(fork) as it is now", now);
        const { out } = verify([]);
        const quick = out.slice(out.indexOf("== Quick checks"));
        const named = new Set(
          [...quick.matchAll(/^ {2}- \[ \] (table\/.+)$/gm)].map((one) => one[1]),
        );
        const wrong = shapes.filter((shape) => {
          const [was = "", its = "", theirs = "", is = ""] = shape.split(" ");
          const isLost = [its, theirs].some((side) => side !== was && side !== is);
          const isKeptGone = its === was && theirs === was && is === NONE;
          // What a copy no one had holds of a change only a reader can say; a removal it undoes.
          const isMixed =
            is === "D" && ![its, theirs].some((side) => side === NONE && side !== was);
          const isAsked = isQuestion([was, its, theirs]) || ((isLost || isKeptGone) && !isMixed);
          return isAsked !== named.has(pathOf(shape));
        });
        expect(wrong).toEqual([]);
      },
      {
        upstream: base,
        fork,
        forkDrops: drops(1),
        next: upstream,
        nextDrops: drops(2),
        leaves: shapes.filter(isOpen).map(pathOf),
      },
    );
  });
});

const POINTS = ["base", "before", "target", "head"] as const;
type Point = (typeof POINTS)[number];
/** A test's state at each point: ran, skipped, in the text but not registered, or not in the text. */
type States = Readonly<Record<Point, string>>;
const lostBy = (runs: (point: Point) => boolean, one: Point, other: Point): boolean =>
  runs(one) && !(runs("base") && !runs(other));
/** The promise: what one side ran, and the other did not stop, runs at HEAD. */
const isLost = (at: States): boolean => {
  const runs = (point: Point) => at[point] === "R";
  return !runs("head") && (lostBy(runs, "before", "target") || lostBy(runs, "target", "before"));
};
/** It ran nowhere at the base, a side took it out of the text, and HEAD's has it no more. */
const REMOVED =
  "A side removed a test that did not run at the base. The removal stands, like a file's.";
const isRemoved = ({ base, before, target, head }: States): boolean =>
  !"R-".includes(base) && head === "-" && (before === "-" || target === "-");
const FILE = "some.test.ts";
const elsewhere = (sha: Point): Elsewhere => ({ sha, name: sha, where: `at ${sha}`, dir: sha });
/** The files whose fork patch differs across the merge, by the lines alone. */
const patched = (text: (point: Point) => string): ReadonlySet<string> => {
  const lines = (point: Point) => text(point).split("\n");
  const patch = (from: Point, to: Point) => [
    lines(from).filter((line) => !lines(to).includes(line)),
    lines(to).filter((line) => !lines(from).includes(line)),
  ];
  const isSame =
    JSON.stringify(patch("base", "before")) === JSON.stringify(patch("target", "head"));
  return new Set(isSame ? [] : [FILE]);
};
/** What verify's two checks on tests say of the file: the titles HEAD's text lacks, and what stopped. */
const check = async (options: {
  readonly text: (point: Point) => string;
  /** This Mac's run of the file at another commit; null when it gives no report. */
  readonly run: (point: Point) => FileRun | null;
  readonly now: FileRun;
  /** GitHub's run of the old head; null when there is none, undefined when it leaves the file out. */
  readonly old: FileRun | null | undefined;
  readonly onGitHub: boolean;
}) => {
  const { text, old } = options;
  const textAt = (point: Point) => (text(point) === "" ? null : text(point));
  const { stopped, mute } = await stoppedTests({
    now: new Map([[FILE, options.now]]),
    packageOf: () => "a",
    was: old === null ? null : old === undefined ? {} : { [FILE]: old },
    loose: new Set(),
    here: { [FILE]: options.now },
    alone: {},
    github: options.onGitHub ? { [FILE]: options.now } : null,
    changed: patched(text),
    oldPath: (file) => file,
    textNow: () => text("head"),
    textAt: (sha) => textAt(POINTS.find((point) => point === sha) ?? "head"),
    at: { base: elsewhere("base"), before: elsewhere("before"), target: elsewhere("target") },
    asked: () => [],
    askAll: async ({ sha }, files) => {
      const point = POINTS.find((one) => one === sha) ?? "head";
      const run = textAt(point) === null ? null : options.run(point);
      return new Map(files.map(({ file }) => [file, run]));
    },
  });
  const titlesOf = (point: Point) => testTitles(textAt(point) ?? "");
  const titles = lostNames({
    base: titlesOf("base"),
    before: titlesOf("before"),
    target: titlesOf("target"),
    head: testTitles(text("head")),
  });
  return {
    titles,
    stopped: stopped.map(({ test }) => test),
    mute: mute.flatMap(({ where }) => where),
  };
};
const every = (letters: ReadonlyArray<string>): States[] =>
  letters.flatMap((base) =>
    letters.flatMap((before) =>
      letters.flatMap((target) => letters.map((head) => ({ base, before, target, head }))),
    ),
  );
const shown = ({ base, before, target, head }: States): string =>
  `base ${base}, fork ${before}, target ${target}, HEAD ${head}`;

describe("a test's state at the base, the fork, the target and HEAD", () => {
  interface Test {
    readonly title: string;
    readonly names: ReadonlyArray<string>;
    /** Its line in the file; tests of one line are rows of one table. */
    readonly line: string;
    readonly at: States;
  }
  const FOURS = every(["R", "S", "U", "-"]);
  const RUNS: States = { base: "R", before: "R", target: "R", head: "R" };
  const test = (within: string, title: string, at: States, names = [title]): Test => ({
    title,
    names: names.map((name) => `${within} > ${name}`),
    line: `describe("${within}", () => { it("${title}", run); });`,
    at,
  });
  const works = (at: States) => test("own", "works", at);
  const rows = test("table", "row %s", RUNS, ["row 1", "row 2", "row 3"]);
  const row = (at: States) => test("table", "row %s", at, ["row 4"]);
  const [SAME, BLANK, WIDE, NARROW] = [
    "a table beside a table of its title",
    "a table beside another, neither with a word of its own",
    "a table with no word of its own beside a table",
    "a table beside a table with no word of its own",
  ];
  const [TWIN, NAMESAKE, NEAR, FAR, UNREAD] = [
    "a test beside one of its title",
    "a test beside a row of its name",
    "a row whose data stands in the file",
    "a row whose data stands in another file",
    "a test whose title the text does not show",
  ];
  /** A test, first, and what its file holds beside it. */
  const files: Readonly<Record<string, (at: States) => ReadonlyArray<ReadonlyArray<Test>>>> = {
    "a test alone": (at) => [[works(at)]],
    "a test beside another": (at) => [[works(at), test("other", "stays", RUNS)]],
    "a test beside a table": (at) => [[works(at), rows]],
    "a table beside a table": (at) => [[test("own", "case %s", at, ["case 1"]), rows]],
    "a table with no word of its own beside a test": (at) => [
      [test("own", "%s", at, ["one"]), test("other", "stays", RUNS)],
    ],
    [SAME]: (at) => [[test("own", "row %s", at, ["row 4"]), rows]],
    [BLANK]: (at) => [
      [test("own", "%s", at, ["one"]), test("table", "%s", RUNS, ["two", "three"])],
    ],
    [WIDE]: (at) => [[test("own", "%s", at, ["one"]), rows]],
    [NARROW]: (at) => [
      [test("own", "row %s", at, ["row 4"]), test("table", "%s", RUNS, ["row 1", "two"])],
    ],
    [TWIN]: (at) => FOURS.map((twin) => [works(at), test("twin", "works", twin)]),
    [NAMESAKE]: (at) => [[works(at), test("table", "%s", RUNS, ["works", "fails"])]],
    [NEAR]: (at) => [[{ ...row(at), line: "// row 4" }, rows]],
    [FAR]: (at) => [[row(at), rows]],
    [UNREAD]: (at) => [
      [{ ...works(at), title: "", line: 'submit("works");' }, test("other", "stays", RUNS)],
    ],
  };
  interface Combination {
    readonly kind: string;
    readonly at: States;
    /** GitHub's run of the old head names the test, or the file's fork patch changed: verify then asks. */
    readonly asked: boolean;
    /** GitHub's run of the old head, as in EVIDENCE. */
    readonly github: string;
  }
  const SILENT: ReadonlyArray<{ why: string; is: (one: Combination) => boolean }> = [
    { why: REMOVED, is: ({ at, asked }) => isRemoved(at) && !asked },
    {
      why: "A row that is gone while its table's other rows run, or a test that is no longer registered, where the file's text does not show it: its data stands in another file, a gate leaves it out, or a caller makes it whose titles the tools do not read. Only the target's run and the old head's of every file would tell.",
      is: ({ kind, at, asked }) =>
        !asked &&
        (kind === FAR ? "U-".includes(at.head) : [NEAR, UNREAD].includes(kind) && at.head === "U"),
    },
    {
      why: "A row that only the target has, where another table's title fits the rows of its own: GitHub's run of the old head settles by name that the fork's side lost none, and to ask the target about each such file would cost every upgrade about 47 of them (2026-12-29).",
      is: ({ kind, at, asked, github }) =>
        !asked &&
        github === "whole" &&
        [SAME, BLANK, WIDE, NARROW].includes(kind) &&
        at.target === "R" &&
        at.head === "U",
    },
    {
      why: "A test that only the target has, where a table's row has its very name: the same, and some 30 files more (34 at the merge of 7058, by their names in GitHub's runs).",
      is: ({ kind, at, asked, github }) =>
        !asked && github === "whole" && kind === NAMESAKE && at.target === "R" && at.head === "U",
    },
  ];
  /**
   * The reports that can be missing, and GitHub's run of the old head: none, one without the file, one
   * where it broke before its first test, or whole.
   */
  const EVIDENCE = POINTS.slice(0, 3)
    .reduce<Point[][]>((sets, point) => sets.flatMap((set) => [set, [...set, point]]), [[]])
    .flatMap((missing) =>
      ["none", "without the file", "broken", "whole"].flatMap((github) =>
        [false, true].map((onGitHub) => ({ missing, github, onGitHub })),
      ),
    );
  it.each(Object.keys(files))(
    "names %s that stopped, or the report that is missing",
    async (kind) => {
      const wrong = new Set<string>();
      const [silent, listed] = [new Set<string>(), new Set<string>()];
      for (const at of FOURS)
        for (const tests of files[kind]?.(at) ?? []) {
          const [one = rows, other] = tests;
          const text = (point: Point) =>
            [...new Set(tests.filter((it) => it.at[point] !== "-").map(({ line }) => line))].join(
              "\n",
            );
          // A file with no test left in it is gone: the other table's.
          if (text("head") === "") continue;
          const run = (point: Point): FileRun => {
            const are = (state: string) =>
              tests.filter((it) => it.at[point] === state).flatMap(({ names }) => names);
            const [passed, skipped] = [are("R"), are("S")];
            const errors =
              passed.length + skipped.length === 0 ? ["No test suite found in file"] : [];
            return { passed, skipped, unrun: [], failed: [], errors };
          };
          // Beside each of a twin's own 256 states, only what the base's report changes is tried.
          const evidence =
            kind === TWIN
              ? EVIDENCE.filter(
                  ({ missing, github, onGitHub }) =>
                    !missing.some((point) => point !== "base") &&
                    ["none", "whole"].includes(github) &&
                    (github === "whole") === onGitHub,
                )
              : EVIDENCE;
          for (const { missing, github, onGitHub } of evidence) {
            const answer = (point: Point) => (missing.includes(point) ? null : run(point));
            const OLD: Readonly<Record<string, FileRun | null>> = {
              none: null,
              broken: {
                passed: [],
                skipped: [],
                unrun: [],
                failed: [],
                errors: ["it does not load"],
              },
              whole: run("before"),
            };
            const old = OLD[github];
            const said = await check({ text, run: answer, now: run("head"), old, onGitHub });
            const isStopped = said.stopped.some((name) => one.names.includes(name));
            // A file that breaks here fails by itself, unless it breaks at the target in the same words.
            const fails =
              run("head").errors.length > 0 &&
              (text("target") === "" || answer("target")?.errors[0] !== run("head").errors[0]);
            const named =
              fails || isStopped || said.mute.length > 0 || said.titles.includes(one.title);
            const asked =
              patched(text).size > 0 || (github === "whole" && "RS".includes(at.before));
            const mayPass = SILENT.some(({ is }) => is({ kind, at, asked, github }));
            const note = (what: string) =>
              wrong.add(
                `${what}: ${shown(at)}${kind === TWIN && other !== undefined ? `, beside ${shown(other.at)}` : ""}; no report of ${missing.join(", ") || "none"}; GitHub's old run: ${github}`,
              );
            if (isLost(at) && !named && !mayPass) note("lost in silence");
            if (isLost(at) && !named) silent.add(shown(at));
            if (isLost(at) && mayPass) listed.add(shown(at));
            // A side whose file breaks before its first test does not say that it took away what the base
            // ran, unless HEAD's file breaks as well and the target does not run it.
            const isUnsaid =
              at.base === "R" &&
              (run("head").errors.length === 0 || at.target === "R") &&
              (["before", "target"] as const).some(
                (point) => text(point) !== "" && run(point).errors.length > 0,
              );
            if (!isLost(at) && isStopped && missing.length === 0 && !isUnsaid)
              note("named, but not lost");
            // A report is called missing only where it is.
            if (
              said.mute.some((where) =>
                POINTS.some((it) => it === where && answer(it)?.errors.length === 0),
              )
            )
              note("a report called missing that is there");
          }
        }
      expect([...wrong].slice(0, 20)).toEqual([]);
      expect(
        [...listed].filter((one) => !silent.has(one)),
        "listed, but always named",
      ).toEqual([]);
    },
  );
});

describe("a test's state on this Mac and on GitHub's Linux", () => {
  interface Combination {
    readonly mac: States;
    readonly linux: States;
    /** Which of GitHub's runs are there. */
    readonly oldHead: boolean;
    readonly head: boolean;
  }
  const LOSSES = {
    mac: [
      {
        why: "GitHub's run of HEAD ran it on Linux, so nobody looks whether it runs here.",
        is: ({ linux, head }: Combination) => head && linux.head === "R",
      },
      {
        why: "GitHub ran both heads whole and knows it in neither, nor does the target's run here: that stands in for the old head's run here, as nothing runs HEAD's file here either.",
        is: ({ mac, linux, oldHead, head }: Combination) =>
          oldHead &&
          head &&
          "U-".includes(mac.target) &&
          [linux.before, linux.head].every((state) => "U-".includes(state)),
      },
      { why: REMOVED, is: ({ mac }: Combination) => isRemoved(mac) },
    ],
    linux: [
      {
        why: "It runs here, and what one of the two ran counts as run.",
        is: ({ mac, head }: Combination) => head && mac.head === "R",
      },
      { why: REMOVED, is: ({ linux }: Combination) => isRemoved(linux) },
      {
        why: "Nothing runs the base or the target on Linux. So a loss there is named only where GitHub ran both the old head, with the test, and HEAD, and this Mac's runs do not say that upstream stopped it.",
        is: ({ mac, linux, oldHead, head }: Combination) =>
          !(oldHead && head && linux.before === "R") || (mac.base === "R" && mac.target !== "R"),
      },
      {
        why: "The fork had not edited the file, this Mac skips the test at the base and at the old head, and the target's run here does not name it. So upstream took away or renamed what the base ran on Linux. A gate that stands in another file, or a target that names it on Linux alone, would make that untrue.",
        is: ({ mac }: Combination) =>
          mac.base === "S" && mac.before === "S" && "U-".includes(mac.target),
      },
    ],
  };
  it("names a test that stopped on one of the two, but where only the other is asked", async () => {
    const pairs = ["--", "RR", "RS", "RU", "SR", "SS", "SU", "UR", "US", "UU"];
    const on = (at: States, one: 0 | 1): States => ({
      base: at.base.charAt(one),
      before: at.before.charAt(one),
      target: at.target.charAt(one),
      head: at.head.charAt(one),
    });
    const wrong = new Set<string>();
    const used = new Set<string>();
    // Beside it, a test that always runs: of another title, or of its own in another `describe`.
    for (const title of ["stays", "works"])
      for (const at of every(pairs)) {
        const [mac, linux] = [on(at, 0), on(at, 1)];
        const run = (state: string): FileRun => ({
          passed: [`other > ${title}`, ...(state === "R" ? ["own > works"] : [])],
          skipped: state === "S" ? ["own > works"] : [],
          unrun: [],
          failed: [],
          errors: [],
        });
        const line = (within: string, name: string) =>
          `describe("${within}", () => { it("${name}", run); });`;
        const text = (point: Point) =>
          [line("other", title), ...(mac[point] === "-" ? [] : [line("own", "works")])].join("\n");
        for (const oldHead of [false, true])
          for (const head of [false, true]) {
            const [here, there] = [run(mac.head), run(linux.head)];
            // What GitHub skipped at HEAD runs here too, and the two are read as one.
            const now = !head ? here : there.skipped.length > 0 ? joinRuns(there, here) : there;
            const old = oldHead ? run(linux.before) : null;
            const said = await check({
              text,
              run: (point) => run(mac[point]),
              now,
              old,
              onGitHub: head,
            });
            const isNamed = said.titles.length + said.stopped.length > 0;
            for (const where of ["mac", "linux"] as const) {
              if (isNamed || !isLost(where === "mac" ? mac : linux)) continue;
              const reasons = LOSSES[where].filter(({ is }) => is({ mac, linux, oldHead, head }));
              for (const { why } of reasons) used.add(why);
              if (reasons.length === 0)
                wrong.add(
                  `lost in silence on ${where}: ${shown(at)}; GitHub ran the old head: ${oldHead}, HEAD: ${head}`,
                );
            }
            // Skipped here at every point: whether it still runs on Linux only GitHub's run of HEAD says.
            if (Object.values(mac).every((state) => state === "S") && !head && isNamed)
              wrong.add(`named, though this Mac never runs it: ${shown(at)}`);
          }
      }
    expect([...wrong].slice(0, 20)).toEqual([]);
    const reasons = Object.values(LOSSES).flat();
    expect(reasons.filter(({ why }) => !used.has(why))).toEqual([]);
  });
});

/** What verify says of a file that fails at HEAD: what fails it, and what it lets pass as upstream's own. */
const failures = async (options: {
  /** The file's run at HEAD, among others and then alone. */
  readonly now: FileRun;
  readonly alone: FileRun | null;
  /** This Mac's run of it at another commit; null when it gives no report, undefined without the file. */
  readonly run: (point: Point) => FileRun | null | undefined;
  /** GitHub's runs of HEAD and of the old head. */
  readonly github?: { readonly head?: FileRun; readonly before?: FileRun };
}) => {
  const { run, github = {} } = options;
  const report = (one: FileRun | undefined): Report => (one === undefined ? {} : { [FILE]: one });
  const sorted = sortFailures(
    [{ pkg: "a", file: FILE, run: options.now }],
    { [`a: ${FILE}`]: options.alone },
    { [`a: ${FILE}`]: run("target") ?? null },
    report(github.head),
    {},
  );
  const at = (sha: string) => run(POINTS.find((point) => point === sha) ?? "head");
  const { upstreams, doubted } = await lostFixes({
    failures: sorted.upstream,
    onGitHub: {
      before: report(github.before),
      head: github.head === undefined ? null : report(github.head),
    },
    oldPath: (file) => file,
    textAt: (sha) => (at(sha) === undefined ? null : "its text"),
    at: { base: elsewhere("base"), before: elsewhere("before") },
    ask: async ({ sha }) => at(sha) ?? null,
  });
  return { ...sorted, upstreams, doubted, named: [sorted.fresh, sorted.otherwise, doubted].flat() };
};
const ranAs = (more: Partial<FileRun>): FileRun => ({
  passed: [],
  skipped: [],
  unrun: [],
  failed: [],
  errors: [],
  ...more,
});

describe("a failure's state at the base, the fork, the target and HEAD", () => {
  const [WORKS, STAYS] = ["own > works", "other > stays"];
  const fails = (message: string) => ranAs({ passed: [STAYS], failed: [{ test: WORKS, message }] });
  /** How the file with a test and its neighbour ran: a letter that is not here has no such file. */
  const RUNS: Readonly<Record<string, FileRun | null>> = {
    P: ranAs({ passed: [STAYS, WORKS] }),
    F: fails("it broke"),
    O: fails("for another reason"),
    S: ranAs({ passed: [STAYS], skipped: [WORKS] }),
    // Its name is not among the file's.
    U: ranAs({ passed: [STAYS] }),
    // The file ends before its first test, in one way or another.
    B: ranAs({ errors: ["it does not load"] }),
    C: ranAs({ errors: ["nor does it so"] }),
    // Both pass, and an error reached no test; or two did.
    L: ranAs({ passed: [STAYS, WORKS], errors: ["outside every test: loose"] }),
    D: ranAs({
      passed: [STAYS, WORKS],
      errors: ['in "own": its hook', "outside every test: loose"],
    }),
    N: null,
  };
  const LETTERS = [...Object.keys(RUNS), "-"];
  /** Where the one test passed; where it ran, and the other. */
  const PASSED = "PLD";
  const RAN = ["PFOLD", "PFOSULD"];
  /**
   * What fails at HEAD, each by itself, and whether another state has the same and whether it is free of
   * it. The old head's is where the fork can have mended one error beside another, so its words count.
   */
  const TEST = {
    has: (state: string): boolean => state === "F",
    wasFree: (state: string) => PASSED.includes(state),
    baseFree: (state: string) => PASSED.includes(state),
  };
  const errorIn = (error: string): typeof TEST => ({
    has: (state) => RUNS[state]?.errors.includes(error) === true,
    wasFree: (state) => RUNS[state]?.errors.includes(error) === false,
    baseFree: (state) => RUNS[state]?.errors.length === 0,
  });
  const SILENT: ReadonlyArray<{ why: string; at: Readonly<Record<string, string>> }> = [
    {
      why: "It did not pass before the merge either: it was skipped, or failed in other words. No pass is lost, and the list of upstream's own names it.",
      at: { F: "OS" },
    },
    {
      why: "The old head has no test, or no file, of the name, as when upstream added or renamed it. No run says what it was called before.",
      at: { F: "U-", B: "-", L: "-", D: "-" },
    },
  ];
  it("lays on upstream only what the old head failed too, or both it and the base passed", async () => {
    const wrong = new Set<string>();
    const silent = new Set<string>();
    for (const head of ["F", "B", "L", "D"])
      for (const target of LETTERS)
        for (const before of LETTERS)
          for (const base of LETTERS) {
            const at = { base, before, target, head };
            const now = RUNS[head] ?? ranAs({});
            const failing = head === "F" ? [TEST] : now.errors.map(errorIn);
            const atBoth = failing.filter(({ has }) => has(target));
            const run = (point: Point) => RUNS[at[point]];
            const { named, upstreams } = await failures({ now, alone: now, run });
            // Tests that ran before, in a file that ends before its first one now, are the other check's.
            const { stopped, mute } =
              head === "B"
                ? await check({
                    text: (point) => (at[point] === "-" ? "" : 'it("stays")'),
                    run: (point) => run(point) ?? null,
                    now,
                    old: null,
                    onGitHub: false,
                  })
                : { stopped: [], mute: [] };
            const isNamed = named.length + stopped.length + mute.length > 0;
            const isLost =
              atBoth.length < failing.length ||
              atBoth.some((one) => one.wasFree(before) && !one.baseFree(base)) ||
              (head === "B" && RAN.some((ran) => ran.includes(before) && !ran.includes(base)));
            // Nor does a file that broke tell of its tests.
            const isUnknown = before === "N" || (head === "F" && "BC".includes(before));
            if ((isLost || isUnknown) !== isNamed)
              wrong.add(`${isNamed ? "named, but not lost" : "lost in silence"}: ${shown(at)}`);
            const isBroken = atBoth.some((one) => one.wasFree(before) && one.baseFree(base));
            if (upstreams.some(({ message }) => message.includes("upstream broke it")) !== isBroken)
              wrong.add(`who broke it is not said, or said wrong: ${shown(at)}`);
            const isAbsent = atBoth.length > 0 && (head === "F" ? "U-" : "-").includes(before);
            if (upstreams.some(({ message }) => message.includes("has no")) !== isAbsent)
              wrong.add(`that the old head has none is not said, or said wrong: ${shown(at)}`);
            // HEAD fails as neither the base passed nor the old head failed: the promise read broadly.
            if (isNamed || failing.every((one) => one.has(before) || one.baseFree(base))) continue;
            silent.add(`${head}${before}`);
          }
    expect([...wrong].slice(0, 20)).toEqual([]);
    const listed = SILENT.flatMap(({ at }) =>
      Object.entries(at).flatMap(([head, states]) => [...states].map((state) => head + state)),
    );
    expect([...silent].toSorted()).toEqual(listed.toSorted());
  });
  it("lays nothing on upstream by the name of two tests, but where two commits show only one each", async () => {
    const letters = ["P", "F", "S", "U"];
    const pairs = letters.flatMap((one) => letters.map((other) => one + other));
    const run = (pair: string): FileRun => {
      const are = (state: string) => [...pair].filter((one) => one === state).map(() => WORKS);
      return ranAs({
        passed: [STAYS, ...are("P")],
        skipped: are("S"),
        failed: are("F").map((test) => ({ test, message: "it broke" })),
      });
    };
    const wrong = new Set<string>();
    let alike = 0;
    for (const at of every(pairs)) {
      if (!at.head.includes("F")) continue;
      const { named } = await failures({
        now: run(at.head),
        alone: run(at.head),
        run: (point) => run(at[point]),
      });
      if (named.length > 0) continue;
      // One test of the name at each of two commits reads as the same one: no run tells the two apart.
      const isAlike = (...points: Point[]) => points.every((point) => at[point].includes("U"));
      for (const one of [0, 1]) {
        const [isNew, isFix] = [
          at.target[one] !== "F",
          at.before[one] === "P" && at.base[one] !== "P",
        ];
        if (at.head[one] !== "F" || !(isNew || isFix)) continue;
        if (isNew ? isAlike("target", "head") : isAlike("base", "before")) alike += 1;
        else wrong.add(`lost in silence: ${shown(at)}`);
      }
    }
    expect([...wrong].slice(0, 20)).toEqual([]);
    expect(alike).toBeGreaterThan(0);
  });
  it("names a failure on one of this Mac and GitHub's Linux, but where only the other is asked", async () => {
    interface Combination {
      readonly mac: States;
      readonly linux: States;
      readonly oldHead: boolean;
      readonly head: boolean;
    }
    const LOSSES = {
      mac: [
        {
          why: "GitHub's run of HEAD passed it on Linux, so nobody looks whether it fails here.",
          is: ({ linux, head }: Combination) => head && linux.head === "P",
        },
      ],
      linux: [
        { why: "GitHub did not run HEAD.", is: ({ head }: Combination) => !head },
        {
          why: "Nothing runs the base on Linux: where it passes here, upstream is taken to have broken it there too.",
          is: ({ mac }: Combination) => mac.base === "P",
        },
        {
          why: "Nothing runs the target on Linux. What failed there before the merge, in the same words, is taken for upstream's still, as is what fails here at the target.",
          is: ({ mac, linux, oldHead }: Combination) =>
            linux.target !== "F" && ((oldHead && linux.before === "F") || mac.target === "F"),
        },
        {
          why: "GitHub has no run of the old head, and this Mac's did not pass it.",
          is: ({ mac, oldHead }: Combination) => !oldHead && mac.before !== "P",
        },
      ],
    };
    // Skipped on both, it is no failure anywhere.
    const pairs = ["PP", "PF", "PS", "FP", "FF", "FS", "SP", "SF"];
    const on = (at: States, one: 0 | 1): States => ({
      base: at.base.charAt(one),
      before: at.before.charAt(one),
      target: at.target.charAt(one),
      head: at.head.charAt(one),
    });
    const run = (state: string) => RUNS[state] ?? ranAs({});
    const wrong = new Set<string>();
    const used = new Set<string>();
    for (const at of every(pairs))
      for (const oldHead of [false, true])
        for (const head of [false, true]) {
          const [mac, linux] = [on(at, 0), on(at, 1)];
          const [here, there] = [run(mac.head), run(linux.head)];
          // What GitHub skipped at HEAD runs here too, and the two are read as one.
          const now = !head ? here : there.skipped.length > 0 ? joinRuns(there, here) : there;
          const said =
            now.failed.length === 0
              ? null
              : await failures({
                  now,
                  alone: here,
                  run: (point) => run(mac[point]),
                  github: {
                    ...(head ? { head: there } : {}),
                    ...(oldHead ? { before: run(linux.before) } : {}),
                  },
                });
          // What only GitHub said fails verify, but for what it said before the merge too.
          const isNamed =
            said !== null &&
            (said.named.length > 0 ||
              (said.onlyGitHub.length > 0 && !(oldHead && linux.before === "F")));
          const note = (what: string) =>
            wrong.add(`${what}: ${shown(at)}; GitHub ran the old head: ${oldHead}, HEAD: ${head}`);
          for (const where of ["mac", "linux"] as const) {
            const { base, before, target, head: state } = where === "mac" ? mac : linux;
            const isLost = state === "F" && (target !== "F" || (before === "P" && base !== "P"));
            if (isNamed || !isLost) continue;
            const reasons = LOSSES[where].filter(({ is }) => is({ mac, linux, oldHead, head }));
            for (const { why } of reasons) used.add(why);
            if (reasons.length === 0) note(`lost in silence on ${where}`);
          }
          // What each upgrade meets again, as a test that never passed on one of the two.
          if (isNamed && (oldHead || !head) && new Set(Object.values(at)).size === 1)
            note("named, though nothing changed");
        }
    expect([...wrong].slice(0, 20)).toEqual([]);
    const reasons = Object.values(LOSSES).flat();
    expect(reasons.filter(({ why }) => !used.has(why))).toEqual([]);
  });
  it("says that the old head has no test of the name only where GitHub's run of it has none either", async () => {
    const now = fails("it broke");
    const without = RUNS.U ?? null;
    for (const [before, isSaid] of [
      [without ?? ranAs({}), true],
      [fails("in other words"), false],
    ] as const) {
      const { upstreams } = await failures({
        now,
        alone: now,
        run: (point) => (point === "target" ? now : without),
        github: { head: now, before },
      });
      expect(upstreams.map(({ message }) => message.includes("has no test of this name"))).toEqual([
        isSaid,
      ]);
    }
  });
  it("asks each package that ran the file for its own answer, and a silent commit once", async () => {
    const asked: string[] = [];
    const failure = (pkg: string, test: string) => ({ pkg, file: FILE, test, message: "it broke" });
    const { upstreams, doubted } = await lostFixes({
      failures: [failure("a", WORKS), failure("b", WORKS), failure("b", STAYS)],
      onGitHub: { before: {}, head: {} },
      oldPath: () => "old.test.ts",
      textAt: (_sha, file) => (file === "old.test.ts" ? "its text" : null),
      at: { base: elsewhere("base"), before: elsewhere("before") },
      ask: async ({ sha }, { pkg, file }) => {
        asked.push(`${pkg} ${file} ${sha}`);
        return pkg === "a" ? fails("it broke") : null;
      },
    });
    expect(upstreams.map(({ pkg }) => pkg)).toEqual(["a"]);
    expect(doubted.map(({ pkg, why }) => `${pkg}: ${why}`)).toEqual([
      "b: before gave no report of it",
      "b: before gave no report of it",
    ]);
    expect(asked).toEqual(["a old.test.ts before", "b old.test.ts before"]);
  });
});
