// Every state of one test, of a second one beside it, and of an error outside the tests of their file, at
// the places that have a say in what `verify` makes of it. The rules are written from FORK.md's promises
// and not from the code; a state that breaks one by a choice stands in CHOICES with its reason, and that
// list is held to. HAS_EVERY_STATE says which states a push leaves out.
import { describe, expect, it } from "vite-plus/test";

import type { CiRead } from "./ci.ts";
import { droppedBy } from "./losses.ts";
import type { FileRun } from "./report.ts";
import { stoppedTests } from "./stopped.ts";
import {
  joinRuns,
  macUnits,
  suiteOf,
  type Elsewhere,
  type Report,
  type SuiteResult,
} from "./suite.ts";
import { verdictOf, type Broken, type Said, type Verdict } from "./verdict.ts";

const [FILE, TEST, ROW, STAYS] = ["some.test.ts", "own > works", "rows > row 2", "other > stays"];
const NAME = `${FILE}::${TEST}`;
/** `lone`: the file's run alone at HEAD, beside its package's (`here`). */
const PLACES = ["here", "lone", "github", "old", "oldGithub", "target", "base"] as const;
type Place = (typeof PLACES)[number];
/**
 * How the test ended: P passed, A and B failed, each in its own words, S skipped by its author, U kept from
 * running by a broken hook, - not there; `!` for an error outside the tests; after `|` a second test, whose
 * title the text does not show. X: the file broke before its tests had names. 0: the commit has none. DEAD:
 * no report of it. NONE: GitHub has no run of the commit.
 */
type At = Readonly<Record<Place, string>>;
type Read = (place: Place) => string;
const [NONE, DEAD] = ["none", "dead"];
/** The states of a file as such, which say nothing of one test. */
const FILES = ["X", "0", DEAD, NONE];
const withError = (tests: ReadonlyArray<string>) => tests.flatMap((test) => [test, `${test}!`]);
const withRow = (tests: ReadonlyArray<string>, rows: ReadonlyArray<string>) =>
  tests.flatMap((test) => (FILES.includes(test) ? [test] : rows.map((row) => `${test}|${row}`)));

/** What else the file has: a test that always passes, and a fork patch that the merge changed. */
interface Layout {
  readonly hasStays: boolean;
  readonly isChanged?: boolean;
  /** The second test has the first one's name, as two rows of a table can. */
  readonly isTwin?: boolean;
  /** The text shows no title, as where a helper of the file's own names its tests. */
  readonly isUntitled?: boolean;
}
const newRun = (state: string, { hasStays, isTwin }: Layout): FileRun => {
  const [own = "", row = ""] = state === "X" ? ["!"] : state.split("|");
  const are = (letters: string) =>
    [[own.charAt(0), TEST] as const, [row, isTwin === true ? TEST : ROW] as const].filter(
      ([letter]) => letter !== "" && letters.includes(letter),
    );
  return {
    passed: [...(hasStays && state !== "X" ? [STAYS] : []), ...are("P").map(([, test]) => test)],
    skipped: are("S").map(([, test]) => test),
    unrun: are("U").map(([, test]) => test),
    failed: are("AB").map(([message, test]) => ({ test, message })),
    errors: own.endsWith("!") ? ["loose"] : own.endsWith("?") ? ["other"] : [],
  };
};
const RUNS = new Map<string, FileRun>();
const runOf = (state: string, layout: Layout): FileRun => {
  const key = `${state} ${layout.hasStays} ${layout.isTwin}`;
  const run = RUNS.get(key) ?? newRun(state, layout);
  RUNS.set(key, run);
  return run;
};
const BESIDE: Layout = { hasStays: true };
const ALONE: Layout = { hasStays: false };
const ciOf = (files: Report | null): CiRead =>
  files === null
    ? { kind: "none", why: "GitHub has no run of it", left: [] }
    : { kind: "run", what: "its run", files, loose: new Set(), left: [] };
const elsewhere = (sha: Place): Elsewhere => ({ sha, name: sha, where: `at ${sha}`, dir: sha });
/** What every case here gives the verdict alike. */
const GIVEN = {
  target: "the target",
  mustRun: [],
  steps: { checked: true, excused: [], doubted: [] },
  changed: new Set<string>(),
  at: { target: elsewhere("target"), before: elsewhere("old"), base: elsewhere("base") },
};
/** What `read` gives as this Mac's run of a commit. Null: that has no such file, or gave no report of it. */
const ranAt = (read: Read, layout: Layout, place: Place): FileRun | null => {
  const state = read(place);
  return state === DEAD || state === "0" ? null : runOf(state, layout);
};
const onGitHub = (read: Read, layout: Layout, place: Place): Report | null => {
  if (read(place) === NONE) return null;
  const run = ranAt(read, layout, place);
  return run === null ? {} : { [FILE]: run };
};
/** The places whose runs were read. A look at a commit's text alone is none. */
type Seen = ReadonlySet<Place>;
interface Suite {
  readonly result: SuiteResult;
  readonly seen: Seen;
}
/** What the runs at HEAD come to, by the code verify runs. It asks `read` only for what it looks at. */
const suiteAt = async (read: Read, layout: Layout): Promise<Suite> => {
  const seen = new Set<Place>(["here", "github", "oldGithub"]);
  const runAt = (place: Place) => {
    seen.add(place);
    return ranAt(read, layout, place);
  };
  const github = onGitHub(read, layout, "github");
  const units =
    github === null ? [{ id: "a", pkg: "a" }] : macUnits(github, [FILE], () => "a", "/");
  const result = await suiteOf({
    units: units.map(({ id, pkg }) => {
      const run = ranAt(read, layout, "here");
      const isRed = run === null || run.failed.length + run.errors.length > 0;
      const files = run === null ? null : { [FILE]: run };
      return { id, pkg, run: { exit: isRed ? 1 : 0, seconds: 1, files, homeless: [] } };
    }),
    github,
    expected: [FILE],
    packageOf: () => "a",
    alone: async () => runAt("lone"),
    atTarget: async () => runAt("target"),
  });
  return { result, seen };
};
const STAYS_TEXT = 'describe("other", () => { it("stays", run); });\n';
const OWN_TEXT = 'describe("own", () => { it("works", run); });';
/** The verdict on them, by the same code and in the same way. */
const verdictAt = async (
  suite: Suite,
  read: Read,
  layout: Layout,
  flags: ReadonlyArray<string> = [],
): Promise<{ readonly verdict: Verdict; readonly seen: Seen }> => {
  const shown = layout.hasStays ? STAYS_TEXT + OWN_TEXT : OWN_TEXT;
  const text = layout.isUntitled === true ? "" : shown;
  const placeOf = (sha: string): Place => PLACES.find((place) => place === sha) ?? "here";
  const seen = new Set(suite.seen);
  const at = (sha: string) => {
    seen.add(placeOf(sha));
    return ranAt(read, layout, placeOf(sha));
  };
  const verdict = await verdictOf({
    ...GIVEN,
    changed: new Set(layout.isChanged === true ? [FILE] : []),
    suite: suite.result,
    ci: ciOf(onGitHub(read, layout, "github")),
    old: ciOf(onGitHub(read, layout, "oldGithub")),
    oldPath: (file) => file,
    textNow: () => text,
    // HEAD has the file, whatever its runs say.
    textAt: (sha) => (sha !== "HEAD" && read(placeOf(sha)) === "0" ? null : text),
    ask: async ({ sha }) => at(sha),
    asked: ({ sha }) => (seen.has(placeOf(sha)) ? [at(sha)] : []),
    askAll: async ({ sha }, some) => new Map(some.map(({ file }) => [file, at(sha)])),
    dropped: droppedBy(flags),
  });
  return { verdict, seen };
};
const judge = async (read: Read, layout: Layout): Promise<Verdict> =>
  (await verdictAt(await suiteAt(read, layout), read, layout)).verdict;

/** The lone run says what the package's does. */
const tied =
  (at: Omit<At, "lone">): Read =>
  (place) =>
    at[place === "lone" ? "here" : place];

/** What stops the work at a place whose state is not chosen yet: one for each, as no stack is needed. */
const UNREAD = new Map(PLACES.map((place) => [place, new Error(`${place} is not chosen yet`)]));
type Known = Partial<Record<Place, string>>;
/** The states a table gives each place. Without some for the lone run it says what the package's does. */
type Table = Readonly<Record<Exclude<Place, "lone">, ReadonlyArray<string>>> & {
  readonly lone?: ReadonlyArray<string>;
};
interface Leaf {
  /** The places the verdict looked at, and those of them whose runs it read. */
  readonly known: Known;
  readonly seen: Seen;
  readonly verdict: Verdict;
  /** The verdict with `--dropped` for each name whose way on that is. */
  readonly dropped: Verdict;
}
/** The verdict with those flags, by what was said without them: what it says is all that they can take. */
type Taken = Map<string, Verdict>;
const leafOf = async (
  suite: Suite,
  read: Read,
  layout: Layout,
  known: Known,
  taken: Taken,
): Promise<Leaf> => {
  const { verdict, seen } = await verdictAt(suite, read, layout);
  const flags = verdict.broken.flatMap(({ way, names }) => (way === "dropped" ? names : []));
  if (flags.length === 0) return { known, seen, verdict, dropped: verdict };
  const said = [...verdict.broken, ...verdict.sorted].map(({ line }) => line).join("\n");
  const dropped = taken.get(said) ?? (await verdictAt(suite, read, layout, flags)).verdict;
  taken.set(said, dropped);
  return { known, seen, verdict, dropped };
};
/**
 * Has `work` done with every state of the places that it looks at, and each outcome visited. A place that
 * it never looked at has no say in it. A and B are only names, so the first words met are always A.
 */
const everyWay = async <A>(
  table: Table,
  known: Known,
  work: (read: Read, known: Known) => Promise<A>,
  visit: (done: A, known: Known) => Promise<void>,
): Promise<void> => {
  const read: Read = (place) => {
    const state = known[place];
    if (state !== undefined) return state;
    if (table[place] === undefined) return read("here");
    throw UNREAD.get(place);
  };
  const made = await work(read, known).then(
    (done) => ({ done, unread: undefined }),
    (error: unknown) => {
      const unread = PLACES.find((place) => UNREAD.get(place) === error);
      if (unread === undefined) throw error;
      return { unread };
    },
  );
  if (made.unread === undefined) return visit(made.done, known);
  const hasWords = Object.values(known).some((state) => state.startsWith("A"));
  for (const state of table[made.unread] ?? [])
    if (hasWords || !state.startsWith("B"))
      await everyWay(table, { ...known, [made.unread]: state }, work, visit);
};
/** Visits every verdict there is: what HEAD's runs come to is worked out once for all that it is held against. */
const everyVerdict = async (
  layout: Layout,
  table: Table,
  visit: (leaf: Leaf) => void,
): Promise<void> => {
  const taken: Taken = new Map();
  await everyWay(
    table,
    {},
    (read) => suiteAt(read, layout),
    (suite, runs) =>
      everyWay(
        table,
        runs,
        (read, known) => leafOf(suite, read, layout, known, taken),
        async (leaf) => visit(leaf),
      ),
  );
};
/** Every state that a verdict stands for. One of this Mac's two runs that nobody looked at says what the other does. */
const everyState = (table: Table, known: Known, visit: (at: At) => void): void => {
  const { here = known.lone, github, old, oldGithub, target, base } = known;
  for (const one of here === undefined ? table.here : [here])
    for (const two of github === undefined ? table.github : [github])
      for (const three of old === undefined ? table.old : [old])
        for (const four of oldGithub === undefined ? table.oldGithub : [oldGithub])
          for (const five of target === undefined ? table.target : [target])
            for (const six of base === undefined ? table.base : [base])
              visit({
                here: one,
                lone: known.lone ?? one,
                github: two,
                old: three,
                oldGithub: four,
                target: five,
                base: six,
              });
};

/**
 * Two tests of one name: whether HEAD runs the name less often than what one side ran and the other did
 * not take away. The nth test of the name is there where a run has n of them.
 */
const isOneLost = (at: At, isChanged: boolean): boolean => {
  const count = (state: string, letters: string) =>
    [...(state === NONE ? "" : state)].filter((letter) => letters.includes(letter)).length;
  const ranIn = (place: Place) => count(at[place], "PAB");
  // Of the package's green tests, those that the lone run did not run stay green.
  const green = (place: Place) => count(at[place], "P");
  const macGreen = green("lone") + Math.max(0, green("here") - ranIn("lone"));
  const isGitHubs = at.github !== NONE && !/[AS]/.test(at.github);
  const mac = isGitHubs ? 0 : Math.max(ranIn("here"), ranIn("lone"));
  const isThere = (nth: number) =>
    (!isGitHubs && macGreen >= nth) ||
    green("github") >= nth ||
    (Math.max(mac, ranIn("github")) >= nth &&
      (mac >= nth || ranIn("old") < nth) &&
      (at.github === NONE || ranIn("github") >= nth || ranIn("oldGithub") < nth));
  const isWanted = (nth: number) => {
    const before = Math.max(ranIn("old"), ranIn("oldGithub")) >= nth;
    const [target, base] = [ranIn("target") >= nth, ranIn("base") >= nth];
    return (before && (target || !base)) || (target && !base);
  };
  const times = (is: (nth: number) => boolean) => [1, 2].filter(is).length;
  const [wanted, there] = [times(isWanted), times(isThere)];
  // By the same choice as for one test: without another sign, a run has to show that there were two. The
  // file's text has the name once.
  const seen = [...(isGitHubs ? [] : [at.here]), at.github, at.oldGithub].map((state) =>
    count(state, "PABS"),
  );
  return wanted > there && (isChanged || Math.max(1, ...seen) > there);
};

/** What can fail at a place: the test, in its words, and the file outside its tests. */
type Item = "test" | "error";
const ITEMS: ReadonlyArray<Item> = ["test", "error"];
const saysOf = (item: Item, state: string): string | null => {
  if (item === "error") return state === "X" || state.endsWith("!") ? "!" : null;
  return "AB".includes(state.charAt(0)) ? state.charAt(0) : null;
};
const ran = (state: string): boolean => "PAB".includes(state.charAt(0));
/** A break keeps it from running: of a hook above it, or of the file. */
const isHeld = (state: string): boolean => state === "X" || state.startsWith("U");
/** One test as the places saw it, in the letters above without the other's. */
interface View extends At {
  readonly name: string;
  /** Whether the file's text shows its title. */
  readonly isShown: boolean;
  /** What this Mac's two runs of HEAD come to. */
  readonly mac: string;
}
/** What the rules are asked of: one test, and the other of its file. */
interface Case extends Layout {
  readonly at: View;
  readonly both: ReadonlyArray<View>;
}
/** Green is what the lone run passed, else either's word stands. */
const joined = (here: string, lone: string, passesAlone: boolean): string => {
  if (lone === DEAD || lone === here) return here;
  if (here === DEAD) return lone;
  const either = [lone, here];
  const test = lone.startsWith("P")
    ? "P"
    : (either.find(ran) ??
      ["S", "U"].find((letter) => either.some((state) => state.startsWith(letter))) ??
      "-");
  const isGreen = passesAlone && saysOf("error", lone) === null;
  const hasError = !isGreen && either.some((state) => saysOf("error", state) !== null);
  return `${test.charAt(0)}${hasError ? "!" : ""}`;
};
const viewsOf = (at: At, { hasStays }: Layout): ReadonlyArray<View> => {
  const passesAlone = !FILES.includes(at.lone) && (hasStays || at.lone.includes("P"));
  const hasRow = PLACES.some((place) => at[place].includes("|"));
  // The test that always passes is lost too where HEAD's file breaks, or gives no report.
  const isFileGone = [at.here, at.lone, at.github].some((state) => ["X", DEAD].includes(state));
  const viewOf = (name: string, isShown: boolean, of: (state: string) => string): View => {
    const [here, lone] = [of(at.here), of(at.lone)];
    return {
      here,
      lone,
      github: of(at.github),
      old: of(at.old),
      oldGithub: of(at.oldGithub),
      target: of(at.target),
      base: of(at.base),
      name,
      isShown,
      mac: joined(here, lone, passesAlone),
    };
  };
  const errorOf = (own = "") => (own.endsWith("!") ? "!" : "");
  return [
    viewOf(NAME, true, (state) => state.split("|")[0] ?? ""),
    ...(hasRow
      ? [
          viewOf(`${FILE}::${ROW}`, false, (state) => {
            const [own, row] = state.split("|");
            return row === undefined ? state : `${row}${errorOf(own)}`;
          }),
        ]
      : []),
    ...(hasStays && isFileGone
      ? [
          viewOf(`${FILE}::${STAYS}`, true, (state) =>
            FILES.includes(state) ? state : `P${errorOf(state.split("|")[0])}`,
          ),
        ]
      : []),
  ];
};
/** This Mac's runs of HEAD and the old head, and GitHub's. */
const runners = (at: View): ReadonlyArray<readonly [now: string, old: string]> => [
  [at.mac, at.old],
  [at.github, at.oldGithub],
];
/** The words this Mac's two runs of HEAD have for it, where neither the lone run clears it nor GitHub's does. */
const wordsHere = (item: Item, { here, lone, mac }: View): ReadonlyArray<string> =>
  saysOf(item, mac) === null
    ? []
    : [here, lone].map((state) => saysOf(item, state)).filter((said) => said !== null);
/** What each says of it at HEAD, and what it said of it before. */
const words = (item: Item, at: View): ReadonlyArray<readonly [now: string, old: string | null]> => [
  ...wordsHere(item, at).map((said) => [said, saysOf(item, at.old)] as const),
  ...[saysOf(item, at.github)]
    .filter((said) => said !== null)
    .map((said) => [said, saysOf(item, at.oldGithub)] as const),
];
/** GitHub's run of HEAD has the file, no failure and no skipped test, so it does not run here. */
const isGitHubs = ({ both }: Case): boolean =>
  both.every(({ github }) => github === "P" || github === "-");
/** GitHub ran the old head's file whole and green too, and this Mac was not asked about it. */
const isStandIn = (one: Case, seen: Seen): boolean =>
  isGitHubs(one) &&
  !seen.has("old") &&
  one.both.every(({ oldGithub }) => oldGithub === "P" || oldGithub === "-");
/** What the runs of HEAD that count say of a test: what GitHub ran whole and green nobody runs here. */
const headOf = (one: Case, { mac, github }: View): ReadonlyArray<string> =>
  isGitHubs(one) ? [github] : [mac, github];
/** Runs that got to no test of the file, for an error outside them. */
const isBroken = ({ both, hasStays }: Case, ...places: ReadonlyArray<"mac" | Place>): boolean => {
  const states = both.flatMap((view) => places.map((place) => view[place]));
  return (
    states.some((state) => saysOf("error", state) !== null) &&
    !states.some(ran) &&
    !(hasStays && places.some((place) => !FILES.includes(both[0]?.[place] ?? NONE)))
  );
};
/**
 * What keeps it from running at HEAD on this Mac can be the target's or the old head's break, and is then no
 * loss. But where the target runs it here, or GitHub ran it before and no break keeps it from running there
 * now, that says nothing.
 */
const isBreakHere = (one: Case): boolean => {
  const { mac, github, oldGithub, target } = one.at;
  return (
    !isGitHubs(one) &&
    isHeld(mac) &&
    !ran(target) &&
    (github === NONE || !ran(oldGithub) || isHeld(github))
  );
};
/**
 * Only GitHub ran it before the merge: this Mac skips it at the old head and at the base, whose file is the
 * same, so the base ran it there too.
 */
const isOnlyLinux = ({ old, oldGithub, base }: View): boolean =>
  ran(oldGithub) && [old, base].every((state) => state.startsWith("S"));
/** What a run has: its author did not skip it, though a hook above it may have broken. */
const has = (state: string): boolean => ran(state) || state.startsWith("U");
/**
 * What one side has, and the other did not take away. A run without a report does not say that it did, nor
 * does a file that broke before its tests had names.
 */
const isWanted = (one: Case): boolean => {
  const { at } = one;
  const isBreak = isBreakHere(one);
  const isSilent = (state: string) => state === DEAD || (state === "X" && !isBreak);
  const isThere = (state: string) => ran(state) || (has(state) && !isBreak);
  const onLinux =
    ran(at.oldGithub) || (has(at.oldGithub) && at.github !== NONE && !isHeld(at.github));
  const [base, before, target] = [
    has(at.base) || isOnlyLinux(at),
    isThere(at.old) || onLinux,
    isThere(at.target) || (isOnlyLinux(at) && /^[SU]/.test(at.target)),
  ];
  return (
    (before && !(base && !target && !isSilent(at.target))) ||
    (target && !(base && !before && !isSilent(at.old)))
  );
};
/**
 * It passed at HEAD, or it fails there and runs wherever it ran before. A failure on one of the two does not
 * stand for the other, where it may have had its only green run. Without a run on GitHub that one's is told.
 */
const runs = (one: Case): boolean => {
  const { at } = one;
  if (isGitHubs(one)) return at.github === "P";
  const now = [at.mac, at.github];
  return (
    now.some((state) => state.startsWith("P")) ||
    (now.some(ran) &&
      runners(at).every(
        ([state, old]) => ran(state) || !ran(old) || (state === NONE && !old.startsWith("P")),
      ))
  );
};
const isLost = (one: Case): boolean => isWanted(one) && !runs(one);
/** It fails on this Mac or on GitHub, does not run on the other, and did not pass alone here. */
const isHalf = ({ mac, github }: View): boolean =>
  github !== NONE &&
  !mac.startsWith("P") &&
  [mac, github].some((state) => saysOf("test", state) !== null) &&
  [mac, github].some((state) => !ran(state));
/** The other had run it before the merge. */
const isLostHalf = (one: Case, view: View): boolean =>
  !isGitHubs(one) && isHalf(view) && runners(view).some(([now, old]) => !ran(now) && ran(old));
/** HEAD's file breaks before its first test wherever it ran. */
const breaksAtHead = (one: Case): boolean => isBroken(one, "mac", "github");
/** What HEAD's runs but the lone one say of it. */
const besideOthers = ({ here, github }: View, { both }: Case): ReadonlyArray<string> => {
  // GitHub's run has all of the file's tests, so the package was not run here.
  const isWhole = both.every(({ github }) => !/^[SU]/.test(github) && !FILES.includes(github));
  return isWhole ? [github] : [here, github];
};
/** Only this Mac's lone run passed it, which a failure beside it had asked, and no error outside the tests. */
const isOnlyAlone = (view: View, one: Case): boolean =>
  view.lone.startsWith("P") &&
  !besideOthers(view, one).some((state) => ran(state) || saysOf("error", state) !== null);
/**
 * A sign of a test that stopped, as FORK.md lists them, but for a failure on one of the two. The tables
 * have no two titles that one name fits.
 */
const hasOtherSign = (one: Case): boolean =>
  one.isChanged === true ||
  breaksAtHead(one) ||
  one.both.some((view) => {
    const { oldGithub, isShown } = view;
    const now = headOf(one, view);
    // A pass of the lone run alone does not take away that the others did not run it.
    const isIdle = [...now, ...besideOthers(view, one)].some((state) => /^[SU]/.test(state));
    return (
      (!now.some(ran) || isOnlyAlone(view, one)) &&
      (isShown || isIdle || /^[PABSU]/.test(oldGithub))
    );
  });
const hasSign = (one: Case): boolean =>
  hasOtherSign(one) || (!isGitHubs(one) && one.both.some(isHalf));
/** Broken at the target or the old head before its first test, and not at HEAD, with a sign of a test that stopped. */
const isRefused = (one: Case): boolean =>
  [one.at.old, one.at.target].includes("X") &&
  !breaksAtHead(one) &&
  (hasOtherSign(one) || one.both.some((view) => isLostHalf(one, view)));
const isIn = (lines: ReadonlyArray<Said>, name: string): boolean =>
  lines.some(({ names }) => names.includes(name));
/**
 * What fails the verdict names it: by its own name, or by its file's where no `--dropped` takes that. A file
 * that is accepted by its name would take the test with it unseen.
 */
const isNamed = ({ verdict, dropped }: Leaf, item: Item, name: string): boolean =>
  isIn(verdict.broken, item === "test" ? name : FILE) || isIn(dropped.broken, FILE);

/** What the verdict says of the test where it calls it stopped. */
const stoppedLine = ({ broken }: Pick<Verdict, "broken">, name: string): string | undefined =>
  broken
    .filter(({ line }) => line.includes("tests stopped running"))
    .flatMap(({ line }) => line.split("\n"))
    .find((line) => line.startsWith(`  - [ ] ${name}: `));

/** What GitHub's run left to the package here, and that wrote no report. */
const isLeft = ({ both }: Case): boolean =>
  both.some(
    ({ here, github }) =>
      here === DEAD && (github === NONE || github === DEAD || /^[SU]/.test(github)),
  );

/**
 * GitHub alone says it, and had it green before the merge or not at all: a rerun can end it. The same
 * words before, others, a skip or a file that broke before its tests: a rerun can say it again forever.
 */
const isNewThere = (item: Item, at: View, one: Case): boolean =>
  saysOf(item, at.github) !== null &&
  !wordsHere(item, at).some((said) => said === saysOf(item, at.github)) &&
  ![NONE, DEAD].includes(at.oldGithub) &&
  saysOf(item, at.oldGithub) === null &&
  (item === "error" || !(/^[SU]/.test(at.oldGithub) || isBroken(one, "oldGithub")));

/** Whether a run has it free of failure: the test passed, or the file is there without an error. */
const passed = (item: Item, state: string): boolean =>
  item === "test"
    ? state.startsWith("P")
    : ![NONE, DEAD, "0"].includes(state) && saysOf(item, state) === null;

/** A run of this Mac's gave no report of the file. */
const isMissing = ({ here, lone, old, target, base }: View): boolean =>
  [here, lone, old, target, base].includes(DEAD);

/** What is red at HEAD, where all of it was red before the merge in the same words and nothing is lost. */
const redBefore = (one: Case): ReadonlyArray<Item> => {
  const { at } = one;
  const isAsBefore =
    runners(at).every(([now, old]) => ran(now) || !ran(old) || now === NONE) &&
    ITEMS.every((item) => words(item, at).every(([now, old]) => now === old));
  return isAsBefore && !isMissing(at) && !isLost(one)
    ? ITEMS.filter((item) => words(item, at).length > 0)
    : [];
};
/** The other test of the file is lost, or fails: what is said of the file as a whole may be for that. */
const isOthers = (one: Case): boolean =>
  one.both.some(
    (other) =>
      other !== one.at &&
      (isLost({ ...one, at: other }) ||
        [other.mac, other.github].some((state) => saysOf("test", state) !== null)),
  );

/**
 * This Mac skips it as at the old head, and where the target runs it here, so did the base: the fork's own
 * skip. Or it fails here as at the target. Whether Linux still runs it only a run of HEAD on GitHub can say,
 * and there is none.
 */
const isUntold = ({ mac, github, old, target, base }: View): boolean =>
  github === NONE && (ran(mac) || (/^[SU]/.test(mac) && !ran(old) && (!ran(target) || has(base))));
/** The tests on the list of those that a break of the target's too keeps from running here. */
const keptOff = ({ sorted }: Pick<Verdict, "sorted">): ReadonlyArray<string> =>
  sorted
    .filter(({ line }) => line.includes("for a break that the target has too"))
    .flatMap(({ names }) => names);
/** The test itself is on the list that names a push as the way on, and not its file for an error. */
const isListed = ({ sorted }: Verdict, name: string): boolean =>
  sorted.some(({ line, names }) => line.includes("upgrade/<n>") && names.includes(name));

/**
 * The commits that a line says have nothing to compare, and why. Of a failure, `gave no report of it` is said
 * too where the file broke and ran no test: that does not say what one it lacks would have done.
 */
const UNSAID =
  /(?:: |\()([a-z]+(?: and [a-z]+)*) (gave no report of it(?: to compare)?|broke before its first test)/g;
/**
 * What the runs that were read come to, whoever read them and why: the old head's or the target's ran it, none of
 * HEAD's did, and none shows that the other side took it away.
 */
const isShown = (at: View, { known, seen }: Leaf): boolean => {
  if ([at.here, at.lone, at.github].some(ran)) return false;
  const stateAt = (place: Place) => (seen.has(place) ? at[place] : DEAD);
  const isGone = (place: Place) => known[place] === "0" || /^[S-]/.test(stateAt(place));
  const before = ran(stateAt("old")) || ran(at.oldGithub);
  const target = ran(stateAt("target"));
  const isTaken =
    (has(stateAt("base")) &&
      ((before && isGone("target")) || (target && !before && isGone("old")))) ||
    (isOnlyLinux(at) && (known.target === "0" || stateAt("target").startsWith("-")));
  return (before || target) && !isTaken;
};
/** What breaks a promise of FORK.md's, a word for each way; none where it is kept. */
type Rule = (at: View, leaf: Leaf, one: Case) => ReadonlyArray<string>;
const RULES = {
  "a test that ran before the merge or runs at the target runs at HEAD, or is named, unless one side took it away":
    (at, leaf, one) =>
      !isLost(one) || isNamed(leaf, "test", at.name)
        ? []
        : isUntold(at) && isListed(leaf.verdict, at.name)
          ? []
          : ["it is not"],
  "a test that a run read for any reason shows to be lost is named, or listed for a push or for a break of the target's":
    (at, leaf) =>
      isShown(at, leaf) &&
      !isNamed(leaf, "test", at.name) &&
      !isListed(leaf.verdict, at.name) &&
      !keptOff(leaf.dropped).includes(at.name)
        ? ["it is not"]
        : [],
  "a test that ran before the merge, and that a break of the target's too keeps from running here, is listed for it or called stopped, no other is, and `--dropped` changes nothing":
    (at, { verdict, dropped }, one) => {
      const isKept =
        isBreakHere(one) &&
        isHeld(at.target) &&
        [at.old, at.oldGithub].some(ran) &&
        (!headOf(one, at).some(ran) || isLostHalf(one, at));
      const isStopped = stoppedLine(verdict, at.name) !== undefined;
      return [verdict, dropped].flatMap((said, nth) => {
        const isTold = keptOff(said).includes(at.name);
        if (isTold === (isKept && !isStopped)) return [];
        return [`${isTold ? "it is" : "it is not"}${nth === 0 ? "" : ", with --dropped"}`];
      });
    },
  "what passed before the merge and passes at the target, and fails at HEAD, is named": (
    at,
    leaf,
  ) =>
    ITEMS.filter((item) =>
      runners(at).some(
        ([now, old]) =>
          saysOf(item, now) !== null &&
          passed(item, old === NONE ? at.old : old) &&
          passed(item, at.target),
      ),
    ).filter((item) => !isNamed(leaf, item, at.name)),
  "what passed before the merge and not at the base, and fails at HEAD, is named, also where the target says the same":
    (at, leaf) =>
      ITEMS.filter((item) =>
        runners(at).some(
          ([now, old]) => saysOf(item, now) !== null && passed(item, old) && !passed(item, at.base),
        ),
      ).filter((item) => !isNamed(leaf, item, at.name)),
  "what fails on GitHub, where it was green before the merge or is new, and passes here or fails neither here nor at the target, no name takes":
    (at, { dropped }, one) =>
      ITEMS.filter(
        (item) =>
          isNewThere(item, at, one) &&
          ((passed(item, at.mac) &&
            (item === "test" || one.hasStays || one.both.some(({ mac }) => mac.startsWith("P")))) ||
            [at.mac, at.target].every((state) => saysOf(item, state) === null)),
      ).filter((item) => !isIn(dropped.broken, item === "test" ? at.name : FILE)),
  "what fails here in words that the target does not have is named by its own name": (
    at,
    { verdict },
  ) =>
    ITEMS.filter(
      (item) =>
        wordsHere(item, at).some((said) => said !== saysOf(item, at.target)) &&
        !verdict.broken.some(({ names }) => names.includes(item === "test" ? at.name : FILE)),
    ),
  "what fails at HEAD in words that neither the target nor the old head has is named": (at, leaf) =>
    ITEMS.filter((item) => {
      const had = [at.target, at.old, at.oldGithub].map((state) => saysOf(item, state));
      return words(item, at).some(([said]) => !had.includes(said));
    }).filter((item) => !isNamed(leaf, item, at.name)),
  "what fails the verdict has a way on": (at, { verdict, dropped }, one) => {
    const itemsOf = (way: Broken["way"]): Item[] =>
      verdict.broken
        .filter((line) => line.way === way)
        .flatMap(({ names }) =>
          names.flatMap((name): Item[] =>
            name === FILE ? ["error"] : name === at.name ? ["test"] : [],
          ),
        );
    return [
      ...itemsOf("rerun")
        .filter((item) => !isLeft(one) && !isNewThere(item, at, one))
        .map((item) => `a rerun of the ${item}, forever`),
      ...itemsOf("commit")
        .filter((item) => saysOf(item, at.target) !== null)
        .map((item) => `a commit for the ${item}, which upstream broke`),
      ...(dropped.broken.some(({ way }) => way === "dropped") ? ["its name does not take it"] : []),
    ];
  },
  "what was red before the merge in the same words, with nothing lost, passes": (
    at,
    { verdict },
    one,
  ) =>
    redBefore(one).length > 0 &&
    verdict.broken.some(({ names }) => names.includes(at.name) || !isOthers(one))
      ? ["it does not"]
      : [],
  "what was red before the merge in the same words, with nothing lost, is listed": (
    at,
    { verdict },
    one,
  ) =>
    redBefore(one).every((item) => isIn(verdict.sorted, item === "test" ? at.name : FILE))
      ? []
      : ["it is not"],
  "a test file that no run reported is named, also when its package is": (at, { dropped }, one) =>
    isLeft(one) && !isIn(dropped.broken, FILE) ? ["it is not"] : [],
  "a test that runs at HEAD, or that one side took away, is not called stopped": (
    at,
    { verdict },
    one,
  ) =>
    stoppedLine(verdict, at.name) !== undefined && (runs(one) || !isWanted(one)) ? ["it is"] : [],
  "nothing is left to a push where GitHub has a run of HEAD": (at, { verdict }) =>
    isListed(verdict, at.name) && at.github !== NONE ? ["the test is"] : [],
  "what is said of a stopped test that fails is so": (at, { verdict }) => {
    const [, said] = / at HEAD (.*)/.exec(stoppedLine(verdict, at.name) ?? "") ?? [];
    const [by, state, there] =
      saysOf("test", at.github) === null
        ? ["this Mac", at.github, "on GitHub"]
        : ["GitHub", at.mac, "here"];
    const how =
      state === DEAD
        ? `no run ${there} gave a report of it`
        : state === "X"
          ? `its file breaks before its first test ${there}`
          : state.startsWith("U")
            ? `a hook above it breaks ${there}`
            : `does not run ${there}`;
    return said === undefined || said === `fails on ${by} and ${how}` ? [] : [said];
  },
  "a commit is said to give no report, or to have broken before its first test, only where it did":
    (at, { verdict }, one) =>
      [...verdict.broken, ...verdict.sorted].flatMap(({ line }) =>
        [...line.matchAll(UNSAID)].flatMap(([, where = "", how]) =>
          PLACES.filter((place) => where.split(" and ").includes(place)).filter((place) => {
            if (at[place] === "X") return false;
            if (how === "broke before its first test") return true;
            return at[place] !== DEAD && (how !== "gave no report of it" || !isBroken(one, place));
          }),
        ),
      ),
  "a test that does not run here nor pass on GitHub is named where the old head or the target gave no report":
    (at, leaf, one) =>
      !isGitHubs(one) &&
      !at.github.startsWith("P") &&
      !ran(at.mac) &&
      [at.old, at.target].includes(DEAD) &&
      hasSign(one) &&
      !isIn(leaf.verdict.broken, at.name) &&
      !isIn(leaf.verdict.broken, FILE)
        ? ["it is not"]
        : [],
  "a file with a sign of a stopped test, that is not held against a commit where it broke before its first test, is listed":
    (at, { verdict }, one) =>
      [at.old, at.target].includes("X") &&
      hasSign(one) &&
      !isIn(verdict.broken, FILE) &&
      !verdict.sorted.some(
        ({ line, names }) => line.includes("broke before its first test") && names.includes(FILE),
      )
        ? ["it is not"]
        : [],
  "a file that broke before its first test at the target or the old head is refused, unless HEAD's does too or a failure of one side, with no run of it lost, is the only sign":
    (at, { verdict }, one) =>
      isRefused(one) &&
      // Without a report of HEAD's the file never ran, and that is what is said of it.
      [at.mac, at.github].some((state) => ![DEAD, NONE].includes(state)) &&
      !verdict.broken.some(({ line }) => line.includes("cannot be compared"))
        ? ["it is not"]
        : [],
  "where nothing fails, nothing is lost and no report is missing, nothing fails the verdict": (
    at,
    { verdict },
    one,
  ) => {
    const fails = [at.mac, at.github].some((state) =>
      ITEMS.some((item) => saysOf(item, state) !== null),
    );
    return fails || isMissing(at) || isLost(one) || isOthers(one) || verdict.broken.length === 0
      ? []
      : ["something does"];
  },
} satisfies Record<string, Rule>;
const ALL_RULES = Object.entries<Rule>(RULES);
/** The states that can be: the old head has the file for both its runs, or for neither. */
const canBe = ({ old, oldGithub }: At): boolean =>
  oldGithub === NONE || (old === "0") === (oldGithub === "0");

/**
 * GitHub says it, and no lone run here clears it, by passing the test, or for an error any. Nor has this Mac
 * nothing to say of it: the test, or for an error one of the file, ran or failed here, at HEAD or at the target.
 */
const isHeldAgainstTarget = (item: Item, at: View, { both, hasStays }: Case): boolean => {
  if (saysOf(item, at.github) === null) return false;
  const passesAny = hasStays || both.some(({ lone }) => lone.startsWith("P"));
  const isCleared =
    item === "test"
      ? at.lone.startsWith("P")
      : !FILES.includes(at.lone) && saysOf(item, at.lone) === null && passesAny;
  const saysMore = (place: Place) =>
    item === "test"
      ? ran(at[place])
      : saysOf(item, at[place]) !== null ||
        (!FILES.includes(at[place]) && (hasStays || both.some((view) => ran(view[place]))));
  return (
    !isCleared &&
    (at.lone === DEAD || saysOf(item, at.here) !== null || saysMore("lone") || saysMore("target"))
  );
};
/** The same, where the only sign is a run made for a failure, which has a test that HEAD does not run. */
const isRefusedByRun = (one: Case, { seen }: Leaf): boolean =>
  [one.at.old, one.at.target].includes("X") &&
  !breaksAtHead(one) &&
  one.both.some(
    (view) =>
      !headOf(one, view).some(ran) &&
      (["old", "target"] as const).some((place) => seen.has(place) && has(view[place])),
  );
/** The states that break a promise by a choice we made, each as narrow as the states that need it. */
const CHOICES: ReadonlyArray<{
  readonly why: string;
  readonly breaks: ReadonlyArray<keyof typeof RULES>;
  /** `what`: a word of the rule's that it breaks, as the item. */
  readonly is: (at: View, one: Case, leaf: Leaf, what: string) => boolean;
}> = [
  {
    why: "Nothing shows that the test was there: the file's text does not name it, nor does GitHub's run of the old head or a run made for another question, and it has no other sign. Only the old head's run and the target's of every file would tell.",
    breaks: [
      "a test that ran before the merge or runs at the target runs at HEAD, or is named, unless one side took it away",
    ],
    is: (at, one, leaf) => !hasSign(one) && !isShown(at, leaf) && !headOf(one, at).some(ran),
  },
  {
    why: "Only this Mac's run of the old head had the test, and the file's text shows no title of it: GitHub's run of that commit does not know it, nor does the target's here. GitHub ran both heads whole and green, and that stands in for the old head's run here. As nothing runs HEAD's file here either, it would be named for as long as it is there.",
    breaks: [
      "a test that ran before the merge or runs at the target runs at HEAD, or is named, unless one side took it away",
    ],
    is: (at, one, { seen }) =>
      isStandIn(one, seen) && [at.oldGithub, at.target].every((state) => /^[-0]/.test(state)),
  },
  {
    why: "The old head's file would break here before its first test, and nobody looks: GitHub ran that commit's and HEAD's whole and green, which stands in for the run here.",
    breaks: [
      "a file with a sign of a stopped test, that is not held against a commit where it broke before its first test, is listed",
      "a file that broke before its first test at the target or the old head is refused, unless HEAD's does too or a failure of one side, with no run of it lost, is the only sign",
    ],
    is: (at, one, { seen }) => isStandIn(one, seen) && at.old === "X" && at.target !== "X",
  },
  {
    why: "Only this Mac's lone run, for a failure beside it, passed the test. That is not counted, and asks more.",
    breaks: ["a test that runs at HEAD, or that one side took away, is not called stopped"],
    is: (at, one) => isOnlyAlone(at, one) && isWanted(one),
  },
  {
    why: "Only this Mac's lone run, for a failure beside it, passed a test of the file, which is then called stopped.",
    breaks: [
      "what was red before the merge in the same words, with nothing lost, passes",
      "where nothing fails, nothing is lost and no report is missing, nothing fails the verdict",
    ],
    is: (_, one) => one.both.some((at) => isOnlyAlone(at, one) && isWanted({ ...one, at })),
  },
  {
    why: "GitHub's run of HEAD has the file with no failure and no skipped test, so nobody looks whether it runs or fails here.",
    breaks: [
      "what passed before the merge and passes at the target, and fails at HEAD, is named",
      "what passed before the merge and not at the base, and fails at HEAD, is named, also where the target says the same",
      "what fails at HEAD in words that neither the target nor the old head has is named",
      "what fails here in words that the target does not have is named by its own name",
      "what was red before the merge in the same words, with nothing lost, is listed",
    ],
    is: (_, one) => isGitHubs(one),
  },
  {
    why: "GitHub says it, and this Mac's lone run did not pass the test, or for an error any, though it ran or failed here at HEAD or at the target. It is then held against the target, as this Mac's failures are, and that fails too: it is upstream's own once the old head's run and the base's have been asked, or its name takes it.",
    breaks: [
      "what fails on GitHub, where it was green before the merge or is new, and passes here or fails neither here nor at the target, no name takes",
    ],
    is: (at, one, _, what) =>
      ITEMS.some(
        (item) =>
          item === what && isHeldAgainstTarget(item, at, one) && saysOf(item, at.target) !== null,
      ),
  },
  {
    why: "GitHub says it as before the merge, and it is held against the target, as above. That does not say the same, or this Mac's old head did not, and that asks more.",
    breaks: ["what was red before the merge in the same words, with nothing lost, passes"],
    is: (at, one) =>
      ITEMS.some(
        (item) =>
          isHeldAgainstTarget(item, at, one) &&
          [at.target, at.old].some((state) => saysOf(item, state) !== saysOf(item, at.github)),
      ),
  },
  {
    why: "The target's file or the old head's broke before its first test, HEAD's did not, and something else than a failure, or a run made for one, is a sign that a test stopped. Nobody can say which tests it has, so the file is refused, and that asks more.",
    breaks: [
      "what was red before the merge in the same words, with nothing lost, passes",
      "where nothing fails, nothing is lost and no report is missing, nothing fails the verdict",
    ],
    is: (_, one, leaf) => isRefused(one) || isRefusedByRun(one, leaf),
  },
  {
    why: "It fails on this Mac as before the merge, and at the target not so: the fork broke it, whenever that was. It is new, or fails for another reason, and asks for a commit or its name.",
    breaks: ["what was red before the merge in the same words, with nothing lost, passes"],
    is: (at, one) =>
      !isGitHubs(one) &&
      ITEMS.some((item) => wordsHere(item, at).some((said) => said !== saysOf(item, at.target))),
  },
];

/** What a run of HEAD can say of one test. With the file to itself, one that is not there leaves no test in it. */
const headStates = (hasStays: boolean): ReadonlyArray<string> =>
  hasStays
    ? [...withError(["P", "A", "B", "S", "-"]), "U!", DEAD]
    : [...withError(["P", "A", "B", "S"]), "U!", "X", DEAD];
/**
 * T3_FORK_EVERY_STATE=1 has every state at every place and two million random ones, for which each push
 * would pay minutes; FORK.md says when to run it. Without it the places before the merge and at the target
 * leave out a failure or a skip beside an error, and the base and GitHub's old run a broken hook, which only
 * the random states and the cases by name then have.
 */
const HAS_EVERY_STATE = process.env.T3_FORK_EVERY_STATE === "1";
/** Every state takes minutes. Without it a case keeps the usual limit. */
const LIMIT = HAS_EVERY_STATE ? 900_000 : undefined;
const wholeOf = (hasStays: boolean): Table => {
  const head = headStates(hasStays);
  const other = [
    ...(HAS_EVERY_STATE ? head : head.filter((state) => !["A!", "B!", "S!"].includes(state))),
    ...(hasStays ? [] : ["0"]),
  ];
  return {
    here: head,
    ...(HAS_EVERY_STATE ? { lone: head } : {}),
    github: [...head, NONE],
    old: other,
    oldGithub: [...(HAS_EVERY_STATE ? other : other.filter((state) => state !== "U!")), NONE],
    target: other,
    base: HAS_EVERY_STATE ? other : other.filter((state) => state !== "U!"),
  };
};
const apartOf = (hasStays: boolean): Table => {
  const head = headStates(hasStays);
  const few = (...states: string[]) => [...states, DEAD, ...(hasStays ? ["-"] : ["X"])];
  return {
    here: head,
    lone: head,
    github: [...few("A", "S", "P!"), NONE],
    old: few("P", "A", "S"),
    oldGithub: ["P", "A", "S", NONE],
    target: few("P", "A", "B", "S"),
    base: ["P", "A", "S"],
  };
};
const SECOND: Table = {
  here: [...withRow(["P", "A", "S", "P!"], ["P", "-"]), "P!|U", "X", DEAD],
  github: [...withRow(["P", "A", "S"], ["P", "-"]), "X", DEAD, NONE],
  old: [...withRow(["P", "A", "S"], ["P", "-"]), "P!|U", "X", "0", DEAD],
  oldGithub: [...withRow(["P", "A", "S"], ["P", "-"]), "0", NONE],
  target: [...withRow(["P", "A", "S"], ["P", "-"]), "P!|U", "X", "0", DEAD],
  base: [...withRow(["P", "A"], ["P", "-"]), "X", DEAD],
};
/** The package's run was killed after a failure, or its author skips the test there and not alone. */
const ONLY_ALONE: Table = {
  here: ["A|U", "A|S"],
  lone: ["P|P", "P!|P", "A|P", "A!|P"],
  github: ["S|-", "S|P", NONE],
  old: ["P|P", "A!|S", "P!|U", "X"],
  oldGithub: ["P|P", "S!|-", "X", NONE],
  target: ["P|P", "A!|S", "P!|U", "X"],
  base: ["P|P", "P|A", "S|P"],
};
const DRAWS = HAS_EVERY_STATE ? 2_000_000 : 50_000;
/** What a run can say of two tests. */
const TWO = [
  ...withRow(["P", "A", "B", "S", "-"], ["P", "A", "S", "-"]),
  ...withRow(["P!", "A!", "B!", "S!", "U!", "-!"], ["P", "A", "S", "U", "-"]),
  // A process that was killed after a failure: no error outside the tests says it.
  "A|U",
  "B|U",
];
const ANY = { head: [...TWO, ...TWO, "X", DEAD], other: [...TWO, "X", "X", "0", DEAD, DEAD] };
/** In three parts, as a case takes six times as long on GitHub's runner as here, and has 60 s. */
const partsOf = (
  what: string,
  layout: Layout,
  table: Table,
): Array<[what: string, layout: Layout, table: Table]> => {
  const [on, off] = [table.github.filter(ran), table.github.filter((state) => !ran(state))];
  return [
    [`${what}, which GitHub's run of HEAD ran`, layout, { ...table, github: on }],
    [
      `${what}, which it did not`,
      layout,
      { ...table, github: off.filter((state) => !FILES.includes(state)) },
    ],
    [
      `${what}, whose file it has no tests of`,
      layout,
      { ...table, github: off.filter((state) => FILES.includes(state)) },
    ],
  ];
};
const TABLES: ReadonlyArray<[what: string, layout: Layout, table: Table]> = [
  ...partsOf("one test in every state, beside another", BESIDE, wholeOf(true)),
  ...partsOf("one test in every state, with the file to itself", ALONE, wholeOf(false)),
  ["a lone run unlike its package's, beside another test", BESIDE, apartOf(true)],
  ["a lone run unlike its package's, with the file to itself", ALONE, apartOf(false)],
  ...partsOf("a second test that can be lost", ALONE, SECOND),
  ["a second test that only the lone run ran, beside another test", BESIDE, ONLY_ALONE],
  ["a second test that only the lone run ran", ALONE, ONLY_ALONE],
  [
    "a second test that only this Mac ran or broke on, in a file whose fork patch changed",
    { ...ALONE, isChanged: true },
    {
      here: ["P|P", "P|-"],
      github: ["P|P", "P|-", "P|S"],
      old: ["P|P", "P|-", "P|S", "X"],
      oldGithub: ["P|P", "P|-", "P|S"],
      target: ["P|P", "P|-", "P|S"],
      base: ["P|P", "P|-", "P|S"],
    },
  ],
];

describe("the verdict on every state of a test and of an error outside the tests", () => {
  const used = new Set<string>();
  /** Adds what a verdict breaks in a state by no choice; twenty are enough to read. */
  const hold = (wrong: Set<string>, at: At, leaf: Leaf, layout: Layout): void => {
    if (!canBe(at)) return;
    const both = viewsOf(at, layout);
    for (const view of both) {
      const one = { ...layout, at: view, both };
      for (const [promise, rule] of ALL_RULES)
        for (const what of rule(view, leaf, one)) {
          const choice = CHOICES.find(
            ({ breaks, is }) => breaks.some((it) => it === promise) && is(view, one, leaf, what),
          );
          const runs = Object.entries({ ...layout, ...at, ...leaf.known });
          if (choice !== undefined) used.add(`${promise}: ${choice.why}`);
          else if (wrong.size < 20)
            wrong.add(
              `${view.name}: ${promise}: ${what}; ${runs.map((run) => run.join(" ")).join(", ")}`,
            );
        }
    }
  };
  it.each(TABLES)(
    "keeps FORK.md's promises, or breaks one by a choice: %s",
    async (_, layout, table) => {
      const wrong = new Set<string>();
      await everyVerdict(layout, table, (leaf) =>
        everyState(table, leaf.known, (at) => hold(wrong, at, leaf, layout)),
      );
      expect([...wrong]).toEqual([]);
    },
    LIMIT,
  );
  it(
    "keeps them in states of two tests drawn from all there are, at every place",
    async () => {
      let seed = 1;
      const next = (below: number): number => (seed = (seed * 48271) % 2147483647) % below;
      const wrong = new Set<string>();
      for (let drawn = 0; drawn < DRAWS; drawn += 1) {
        const layout = { hasStays: next(2) === 0, isChanged: next(3) === 0 };
        const pick = (from: ReadonlyArray<string>): string => {
          const state = from[next(from.length)] ?? NONE;
          // A file without a test in it breaks.
          return !layout.hasStays && /^-!?\|-$/.test(state) ? "X" : state;
        };
        const at = {
          here: pick(ANY.head),
          lone: pick(ANY.head),
          github: pick([...ANY.head, NONE]),
          old: pick(ANY.other),
          oldGithub: pick([...ANY.other, NONE]),
          target: pick(ANY.other),
          base: pick(ANY.other),
        };
        const known: Known = {};
        const read: Read = (place) => (known[place] = at[place]);
        const leaf = await leafOf(await suiteAt(read, layout), read, layout, known, new Map());
        // One of this Mac's two runs that nobody looked at says what the other does.
        const { here = known.lone ?? at.here, lone = known.here ?? at.lone } = known;
        hold(wrong, { ...at, here, lone }, leaf, layout);
      }
      expect([...wrong]).toEqual([]);
    },
    LIMIT,
  );
  it.each([
    ["the merge changed the file's patch", true],
    ["the file has no such sign", false],
  ])(
    "names one of two tests of one name that stopped, by how often it ran, where %s",
    async (_, isChanged) => {
      const layout = { ...BESIDE, isChanged, isTwin: true };
      const [now, was] = [
        ["P|P", "P|A", "P|S", "P|-", "A|A", "A|S", "A|-", "S|S", "S|-", "-|-"],
        ["P|P", "P|A", "P|-", "A|A", "A|-", "-|-"],
      ];
      const table = {
        here: now,
        lone: now,
        github: [...now, NONE],
        old: ["P|P", "P|-", "-|-"],
        oldGithub: ["P|P", "P|-", "-|-", NONE],
        target: was,
        base: ["P|P", "P|-", "-|-"],
      };
      const wrong = new Set<string>();
      await everyVerdict(layout, table, (leaf) =>
        everyState(table, leaf.known, (at) => {
          const isTold = at.github === NONE && isListed(leaf.verdict, NAME);
          // By the choice for a test that only this Mac's run of the old head had.
          const isOnlyHere =
            !leaf.seen.has("old") &&
            [at.github, at.oldGithub].every((state) => /^[P-]\|[P-]$/.test(state));
          if (
            isOneLost(isOnlyHere ? { ...at, old: "-|-" } : at, isChanged) &&
            !isIn(leaf.verdict.broken, NAME) &&
            !isTold
          )
            wrong.add(PLACES.map((place) => `${place} ${at[place]}`).join(", "));
        }),
      );
      expect([...wrong].slice(0, 20), `${wrong.size} states`).toEqual([]);
    },
  );
  it("lists one of two tests of one name that a break of the target's too keeps from running, by how often it ran", async () => {
    const layout = { ...BESIDE, isTwin: true };
    const pairs = ["P|P", "P|S", "P|-", "S|S", "S|-", "-|-", "P!|U", "U!|S", "U!|U", "U!|-"];
    const held = pairs.filter((pair) => pair.includes("U"));
    const table = {
      here: held,
      github: [NONE],
      old: pairs,
      oldGithub: ["P|P", "P|-", NONE],
      target: held,
      base: pairs,
    };
    const count = (state: string, letter: string) => state.split(letter).length - 1;
    const wrong = new Set<string>();
    await everyVerdict(layout, table, (leaf) =>
      everyState(table, leaf.known, (at) => {
        const before = Math.max(...[at.old, at.oldGithub].map((state) => count(state, "P")));
        const told = keptOff(leaf.verdict).filter((name) => name === NAME).length;
        const isStopped = stoppedLine(leaf.verdict, NAME) !== undefined;
        const isSaid = isStopped || isListed(leaf.verdict, NAME);
        const off = Math.max(0, before - count(at.here, "P"));
        if (told !== (isStopped ? 0 : off) && !(told === 0 && isSaid))
          wrong.add(PLACES.map((place) => `${place} ${at[place]}`).join(", "));
      }),
    );
    expect([...wrong].slice(0, 20), `${wrong.size} states`).toEqual([]);
  });
  it("has no choice in its list, for no promise, that no state needs", () => {
    const all = CHOICES.flatMap(({ why, breaks }) => breaks.map((one) => `${one}: ${why}`));
    expect(all.filter((one) => !used.has(one))).toEqual([]);
  });
  const WHOLE = { here: "P", github: "P", old: "P", oldGithub: "P", target: "P", base: "P" };
  it.each<[string, more: Partial<At>, isAsked: boolean | null]>([
    ["not where GitHub ran both heads whole and green", {}, false],
    [
      "not where HEAD has a test more",
      { here: "P|P", github: "P|P", old: "P|-", oldGithub: "P|-", target: "P|-", base: "P|-" },
      false,
    ],
    [
      "where its text has a title that GitHub's run of it does not name",
      { oldGithub: "-", target: "-", base: "-" },
      true,
    ],
    ["not where the target has no such file", { target: "0", base: "0" }, false],
    [
      "nor counts it as asked where the old head has no such file",
      { old: "0", oldGithub: DEAD, base: "0" },
      null,
    ],
    ["where GitHub has no run of it", { oldGithub: NONE }, true],
    ["where GitHub's run of it lacks the file", { oldGithub: DEAD }, true],
    ["where GitHub's run of it skipped a test", { oldGithub: "S" }, true],
    ["where GitHub's run of it had a failure", { oldGithub: "A" }, true],
    ["where GitHub's run of it had an error", { oldGithub: "P!" }, true],
    ["where GitHub has no run of HEAD", { github: NONE }, true],
    ["where GitHub's run of HEAD skipped a test", { github: "S" }, true],
    ["where a test ran before the merge and not now", { github: "-", target: "-" }, true],
    ["where the target has a test that HEAD has not", { github: "-", oldGithub: "-" }, true],
    [
      "where the target skips one that HEAD has not",
      { github: "-", oldGithub: "-", target: "S" },
      true,
    ],
    ["where the target gave no report", { target: DEAD }, true],
    ["where the target's file broke", { target: "X" }, true],
  ])("asks the old head here about a file with a sign, %s", async (_, more, isAsked) => {
    const read = tied({ ...WHOLE, ...more });
    const layout = { ...BESIDE, isChanged: true };
    const { verdict, seen } = await verdictAt(await suiteAt(read, layout), read, layout);
    // Null: from neither.
    if (isAsked !== null) expect(seen.has("old")).toBe(isAsked);
    expect(verdict.oldRuns).toEqual({
      github: isAsked === false ? 1 : 0,
      here: isAsked === true ? 1 : 0,
    });
  });
  it.each([
    // Of one table's rows two are Linux's; the other table's can be this Mac's alone.
    ["two tables", ["%s works", "%s works"], ["one works", "two works"], "mac works"],
    // Rows of a `describe.each`, beside a `describe` that only this Mac has.
    ["two of one title", ["works", "works"], ["one > works", "two > works"], "mac > works"],
  ])(
    "asks the old head here where %s fit one name in GitHub's run of it",
    async (_, titles, rows, mac) => {
      const on = (passed: ReadonlyArray<string>) => ({
        passed,
        skipped: [],
        unrun: [],
        failed: [],
        errors: [],
      });
      const text = titles.map((title) => `it.each(rows)("${title}", run);\n`).join("");
      const asked: string[] = [];
      const { stopped } = await stoppedTests({
        now: new Map([[FILE, on(rows)]]),
        packageOf: () => "a",
        was: { [FILE]: on(rows) },
        loose: new Set(),
        here: {},
        alone: {},
        github: { [FILE]: on(rows) },
        changed: new Set([FILE]),
        oldPath: (file) => file,
        textNow: () => text,
        textAt: (sha) => (sha === "old" ? text : null),
        at: GIVEN.at,
        asked: () => [],
        askAll: async ({ sha }, some) => {
          if (some.length > 0) asked.push(sha);
          return new Map(some.map(({ file }) => [file, sha === "old" ? on([...rows, mac]) : null]));
        },
      });
      expect(asked).toContain("old");
      expect(stopped.map(({ test }) => test)).toEqual([mac]);
    },
  );
  it("asks the old head here where GitHub's run of the file names no test, and the text shows no title", async () => {
    const read = tied({ ...WHOLE, oldGithub: "-" });
    const layout = { ...ALONE, isChanged: true, isUntitled: true };
    const { verdict, seen } = await verdictAt(await suiteAt(read, layout), read, layout);
    expect(seen.has("old")).toBe(true);
    expect(verdict.oldRuns).toEqual({ github: 0, here: 1 });
  });
  // `?`: an error in other words, which the table leaves out: it would have eleven times the states.
  it.each<[github: string, oldGithub: string, ...ways: ReadonlyArray<Broken["way"]>]>([
    ["A", "P", "rerun"],
    ["A", "-", "rerun"],
    ["A", "A"],
    ["A", "B", "dropped"],
    ["A", "S", "dropped"],
    ["A", NONE, "dropped"],
    ["P!", "P", "rerun"],
    ["P!", "P!"],
    ["P!", "P?", "dropped"],
    ["P!", NONE, "dropped"],
  ])(
    "gives %s, which GitHub alone says, and before the merge %s, one way on: %s",
    async (github, oldGithub, ...ways) => {
      const at = { here: "P", github, old: "P", oldGithub, target: "P", base: "P" };
      const { broken } = await judge(tied(at), BESIDE);
      expect(broken.map(({ way }) => way)).toEqual(ways);
    },
  );
  const FAILS = { here: "A", old: "A", target: "A" };
  it.each<[string, Partial<Omit<At, "lone">>, broken: number, told: string | null]>([
    ["lists a test that only Linux ran, and passes, where GitHub has no run of HEAD", {}, 0, "1"],
    ["fails for it where GitHub's run of HEAD skips it too", { github: "S" }, 1, null],
    ["fails for it alone where the target runs it here", { target: "P" }, 1, null],
    ["says nothing of one that upstream took away", { github: "S", base: "P" }, 0, null],
    [
      "says nothing of one that upstream renamed, which this Mac skips at the base and the old head",
      { here: "-", github: "-", target: "-" },
      0,
      null,
    ],
    [
      "fails for it where this Mac's run of the base does not know it: the fork's own",
      { here: "-", github: "-", target: "-", base: "-" },
      1,
      null,
    ],
    ["says nothing of one that runs here", { here: "P" }, 0, null],
    ["lists one that fails here as at the target, and was green on GitHub alone", FAILS, 0, "A"],
    ["lists one that the old head does not have here", { ...FAILS, old: "-" }, 0, "A"],
    ["calls one upstream's own that GitHub had red too", { ...FAILS, oldGithub: "A" }, 0, null],
    ["calls one upstream's own without GitHub's old run", { ...FAILS, oldGithub: NONE }, 0, null],
  ])("%s", async (_, more, broken, told) => {
    const at = {
      here: "S",
      github: NONE,
      old: "S",
      oldGithub: "P",
      target: "S",
      base: "S",
      ...more,
    };
    const verdict = await judge(tied(at), BESIDE);
    const lines = verdict.sorted.map(({ line }) => line);
    const item = told === "1" ? `${FILE}: 1` : `a: ${FILE} > ${TEST}: ${told}`;
    expect(verdict.broken).toHaveLength(broken);
    expect(lines.filter((line) => line.includes("upgrade/<n>"))).toEqual(
      told === null
        ? []
        : [
            `1 tests or files that ran on GitHub before the merge, that this Mac skips or fails as the target does, and whose state there no run of this commit says. This does not fail verify; to settle it, push the commit to upgrade/<n>, then verify --resume:\n  - [ ] ${item}`,
          ],
    );
    // No list says of it that no run shows the fork had mended it.
    const isUpstreams = more.here === "A" && told === null;
    expect(lines.find((line) => line.includes("upstream's own"))).toMatch(
      isUpstreams ? /^1 / : /^0 /,
    );
  });
  // The first test runs on one of the two alone and fails there as before the merge and at the target, which
  // has both commits asked. The second is a row whose data stands in another file, and HEAD has it no more.
  const HALF = {
    here: "A|-",
    github: "S|-",
    old: "A|P",
    oldGithub: NONE,
    target: "A|P",
    base: "A|P",
  };
  const NEW_ROW = { old: "A|-", oldGithub: "S|-", base: "A|-" };
  it.each<[string, more: Partial<At>, where: string | null]>([
    ["both ran, and GitHub has no old run", {}, "ran before the merge and runs at the target"],
    [
      "both ran, and GitHub's old run lacks the file",
      { oldGithub: DEAD },
      "ran before the merge and runs at the target",
    ],
    [
      "both ran, and no run on GitHub has the file",
      { github: DEAD },
      "ran before the merge and runs at the target",
    ],
    [
      "both ran, and only the lone run of HEAD has",
      { lone: "A|P" },
      "ran before the merge and runs at the target",
    ],
    ["is the fork's own", { target: "A|-", base: "A|-" }, "ran before the merge"],
    [
      "is the fork's own, where the target broke before its first test",
      { target: "X", base: "A|-" },
      "ran before the merge",
    ],
    ["is upstream's new one", NEW_ROW, "runs at the target"],
    [
      "is upstream's new one, where the old head broke before its first test",
      { ...NEW_ROW, old: "X" },
      "runs at the target",
    ],
    ["neither has", { old: "A|-", target: "A|-", base: "A|-" }, null],
  ])(
    "names a row that is gone beside a failure of one side, where it %s",
    async (_, more, where) => {
      const at: Partial<At> = { ...HALF, ...more };
      const { broken } = await judge((place) => at[place] ?? HALF.here, BESIDE);
      expect(stoppedLine({ broken }, `${FILE}::${ROW}`)).toBe(
        where === null ? undefined : `  - [ ] ${FILE}::${ROW}: ${where}`,
      );
      if (where === null) expect(broken).toEqual([]);
    },
  );
  // The file's error is its hook's, and U a test under it. What fails the verdict, and what a line of it says.
  const GREEN = { here: "P", github: "P", old: "P", oldGithub: "P", target: "P", base: "P" };
  const HOOK = "by a broken hook";
  it.each<[what: string, more: Partial<At>, broken: ReadonlyArray<string>, says: string]>([
    [
      "a hook that breaks at HEAD alone, on this Mac",
      { here: "U!", github: NONE },
      [`commit ${FILE}`, `dropped ${NAME}`],
      `${NAME}: ran before the merge and runs at the target`,
    ],
    [
      "a hook that breaks at HEAD alone, on GitHub, of a test that runs here",
      { github: "U!" },
      [`rerun ${FILE}`],
      `${FILE}: loose`,
    ],
    [
      "a hook that breaks at HEAD alone, on GitHub, of a test that this Mac skips",
      { here: "S", github: "U!", old: "S", target: "S", base: "S" },
      [`rerun ${FILE}`, `dropped ${NAME}`],
      `${NAME}: ran before the merge`,
    ],
    [
      "a test that HEAD skips, under a hook that breaks at the target",
      { here: "S", github: NONE, target: "U!" },
      [`dropped ${NAME}`],
      `${NAME}: ran before the merge and is kept from running ${HOOK} at the target`,
    ],
    [
      "a test that HEAD skips, under a hook that broke before the merge",
      { here: "S", github: NONE, old: "U!", oldGithub: NONE },
      [`dropped ${NAME}`],
      `${NAME}: was kept from running ${HOOK} before the merge and runs at the target`,
    ],
    [
      "a hook that breaks at the target too, of a test that HEAD skips when its file runs alone",
      { here: "U!", lone: "S", github: NONE, oldGithub: NONE, target: "U!" },
      [`dropped ${NAME}`],
      `${NAME}: ran before the merge and is kept from running ${HOOK} at the target`,
    ],
    [
      "a test that upstream skips now, under a hook that breaks at the base",
      { here: "S", github: NONE, oldGithub: NONE, target: "S", base: "U!" },
      [],
      "0 of upstream's own",
    ],
    [
      "a test that the fork skips as before, under a hook that breaks at the base and at the target",
      { here: "S", github: NONE, old: "S", oldGithub: NONE, target: "U!", base: "U!" },
      [],
      "0 of upstream's own",
    ],
    [
      "a file that breaks here as at the target, and whose test GitHub ran before the merge and now skips",
      { here: "X", github: "S", target: "X" },
      [`dropped ${NAME}`],
      `${NAME}: ran before the merge`,
    ],
    [
      "a row that is gone from a file asked about for its failure",
      { here: "A|-", github: "A|-", old: "P|P", oldGithub: "P|-", target: "A|P", base: "P|P" },
      [`dropped ${FILE}::${ROW}`],
      `${ROW}: ran before the merge and runs at the target`,
    ],
    [
      "a failure that is the target's too, of a test that a broken hook kept from running before the merge",
      { here: "A", github: NONE, old: "U!", oldGithub: NONE, target: "A" },
      [`dropped ${NAME}`],
      `${NAME}: A (it was kept from running ${HOOK} before the merge)`,
    ],
    [
      "the same, where the hook broke in GitHub's run before the merge",
      { here: "A", github: "A", old: "S", oldGithub: "U!", target: "A" },
      [`dropped ${NAME}`],
      `${NAME}: A (it was kept from running ${HOOK} before the merge)`,
    ],
    [
      "the same, where the hook broke at the base",
      { here: "A", github: NONE, oldGithub: NONE, target: "A", base: "U!" },
      [`dropped ${NAME}`],
      `${NAME}: A (it is kept from running ${HOOK} at the base)`,
    ],
    [
      "the same, of a test that its author skipped before the merge beside an error",
      { here: "A", github: NONE, old: "S!", oldGithub: NONE, target: "A" },
      [],
      "1 of upstream's own",
    ],
  ])("says of %s what it comes to", async (_, more, fails, says) => {
    const at: At = { lone: more.here ?? "P", ...GREEN, ...more };
    const { broken, sorted } = await judge((place) => at[place], ALONE);
    expect(broken.flatMap(({ way, names }) => names.map((name) => `${way} ${name}`))).toEqual(
      fails,
    );
    expect([...sorted, ...broken].map(({ line }) => line).join("\n")).toContain(says);
  });
  const ONE = `${FILE}::${ROW}`;
  const MAC = { github: NONE, oldGithub: NONE };
  it.each<
    [
      what: string,
      at: Partial<At>,
      kept: ReadonlyArray<string>,
      broken: ReadonlyArray<string>,
      says?: string,
    ]
  >([
    ["the target too", { ...MAC, here: "U!", target: "U!" }, [NAME], []],
    [
      "the target too, before the file's first test",
      { ...MAC, here: "X", target: "X" },
      [NAME],
      [],
    ],
    [
      "the target in other words",
      { ...MAC, here: "U!", target: "U?" },
      [NAME],
      [`dropped ${FILE}`],
    ],
    [
      "the target too, above one of two tests",
      { ...MAC, here: "P!|U", old: "P|P", target: "P!|U", base: "P!|P" },
      [ONE],
      [`dropped ${FILE}`],
    ],
    [
      "the target too, beside a failure of the target's",
      { ...MAC, here: "A!|U", old: "A!|P", target: "A!|U", base: "A!|P" },
      [ONE],
      [],
    ],
    [
      "the target too, above two tests of which this Mac and GitHub each ran one before the merge",
      { here: "U!|U", github: NONE, old: "P|S", oldGithub: "S|P", target: "U!|U", base: "P|P" },
      [ONE, NAME],
      [],
      // What only GitHub ran is listed for a push too, by its file.
      `\n  - [ ] ${FILE}: 1`,
    ],
    [
      "the target too, above a test that only GitHub ran before the merge",
      { github: NONE, here: "U!", old: "S", oldGithub: "P", target: "U!", base: "S" },
      [NAME],
      [],
      `\n  - [ ] ${FILE}: 1`,
    ],
    [
      "the target and on GitHub, and here not alone, where the lone run lacks the test",
      {
        here: "P!|U",
        lone: "P|-",
        github: "P!|U",
        old: "P|P",
        oldGithub: NONE,
        target: "P!|U",
        base: "P|P",
      },
      [ONE],
      [`dropped ${FILE}`],
    ],
    [
      "the target too, of a test that the base lacks",
      { ...MAC, here: "U!", target: "X", base: "-" },
      [],
      [`dropped ${NAME}`],
      `${NAME}: ran before the merge`,
    ],
    ["the target and before the merge", { ...MAC, here: "U!", old: "U!", target: "U!" }, [], []],
    [
      "the target, above another test alone, and before the merge above this one",
      { ...MAC, here: "U!", old: "U!", target: "P!" },
      [],
      [`dropped ${NAME}`],
      `${NAME}: was kept from running ${HOOK} before the merge and runs at the target`,
    ],
    [
      "nowhere, and an error is GitHub's alone, of a file that this Mac skips",
      { here: "S", github: "S!", old: "S", oldGithub: "S!", target: "S", base: "S" },
      [],
      [],
    ],
  ])(
    "lists what a break keeps from running, with and without `--dropped`, where it is at %s",
    async (_, more, kept, fails, says = "") => {
      const at: At = { lone: more.here ?? "P", ...GREEN, ...more };
      const read: Read = (place) => at[place];
      const { verdict, dropped } = await leafOf(
        await suiteAt(read, ALONE),
        read,
        ALONE,
        {},
        new Map(),
      );
      expect([keptOff(verdict), keptOff(dropped)]).toEqual([kept, kept]);
      expect(
        verdict.broken.flatMap(({ way, names }) => names.map((name) => `${way} ${name}`)),
      ).toEqual(fails);
      expect(dropped.broken).toEqual([]);
      const lines = [...verdict.sorted, ...verdict.broken].map(({ line }) => line);
      expect(lines.join("\n")).toContain(says);
      if (kept.length > 0)
        expect(lines).toContain(
          `${kept.length} tests that ran before the merge and do not run here, for a break that the target has too. This does not fail verify, and no --dropped takes one off this list:${kept.map((name) => `\n  - [ ] ${name}`).join("")}`,
        );
    },
  );
  it.each([
    ["S", "does not run on GitHub"],
    [DEAD, "no run on GitHub gave a report of it"],
  ])(
    "names a test that passed beside an error and fails alone, where GitHub had it green and now has it %s",
    async (github, why) => {
      const at = {
        here: "P!",
        lone: "A",
        github,
        old: "A",
        oldGithub: "P",
        target: "A",
        base: "A",
      };
      const verdict = await judge((place) => at[place], BESIDE);
      expect(stoppedLine(verdict, NAME)).toBe(
        `  - [ ] ${NAME}: ran before the merge and runs at the target and at HEAD fails on this Mac and ${why}`,
      );
    },
  );
  it.each([
    [{ old: "X" }, "old"],
    [{ target: "X" }, "target"],
    [{ old: "X", target: "X" }, "target and old"],
    [{}, null],
  ])(
    "lists a file not held against a commit where it broke before its first test: %o",
    async (more, where) => {
      // Red on GitHub before the merge and now, and skipped here.
      const at = {
        here: "S",
        github: "A",
        old: "S",
        oldGithub: "A",
        target: "S",
        base: "S",
        ...more,
      };
      const { broken, sorted } = await judge(tied(at), BESIDE);
      expect(broken).toEqual([]);
      expect(
        sorted.map(({ line }) => line).filter((line) => line.includes("not compared")),
      ).toEqual(
        where === null
          ? []
          : [
              `1 files not compared with a commit where each broke before its first test, so it does not say which tests it has. This does not fail verify; a worktree that is broken itself does the same, so read the output above:\n  - [ ] ${FILE}: not compared: ${where} broke before its first test`,
            ],
      );
    },
  );
  it.each<[fails: string, not: string, at: Omit<At, "lone">]>([
    [
      "GitHub",
      "here",
      { here: "S", github: "A", old: "P", oldGithub: "A", target: "-", base: "-" },
    ],
    [
      "this Mac",
      "on GitHub",
      { here: "A", github: "S", old: "A", oldGithub: "P", target: "-", base: "-" },
    ],
  ])("says of a stopped test that it fails on %s and does not run %s", async (fails, not, at) => {
    const { broken } = await judge(tied(at), BESIDE);
    expect(broken.map(({ line }) => line).join("\n")).toContain(
      `\n  - [ ] ${NAME}: ran before the merge and at HEAD fails on ${fails} and does not run ${not}`,
    );
  });
});

// The table has one file, under one path, in one text, one test of it, and no job of GitHub's.
describe("the verdict on what the table leaves out", () => {
  const [was, now, other] = ["was.test.ts", "now.test.ts", "other.test.ts"];
  const run = (some: Partial<FileRun>): FileRun => ({
    passed: [],
    skipped: [],
    unrun: [],
    failed: [],
    errors: [],
    ...some,
  });
  const none = { fresh: [], upstream: [], otherwise: [], unsteady: [], onlyGitHub: [] };
  const suite = {
    sorted: none,
    here: {},
    alone: {},
    packageOf: () => "a",
    unread: [],
    neverRan: [],
  };
  const rest = {
    ...GIVEN,
    oldPath: (file: string) => (file === now ? was : file),
    textNow: () => "",
    textAt: () => "",
    ask: async () => null,
    asked: () => [],
    dropped: droppedBy([]),
  };
  it("tells what only Linux ran from a test that stopped beside it, by test and by file", async () => {
    const onLinux = run({ passed: ["stops", "on Linux"] });
    const onMac = new Map([
      ...[was, now].map(
        (file) => [file, run({ passed: ["stops"], skipped: ["on Linux"] })] as const,
      ),
      [other, run({ skipped: ["stops"] })] as const,
    ]);
    const { sorted, broken } = await verdictOf({
      ...rest,
      suite: {
        ...suite,
        files: new Map([
          [now, run({ skipped: ["stops", "on Linux"] })],
          [other, run({ skipped: ["stops"] })],
        ]),
      },
      ci: ciOf(null),
      old: ciOf({ [was]: onLinux, [other]: run({ passed: ["stops"] }) }),
      ask: async (_, { file }) => onMac.get(file) ?? null,
      askAll: async (_, some) => new Map(some.map(({ file }) => [file, onMac.get(file) ?? null])),
    });
    expect(broken.map(({ names }) => names)).toEqual([[`${now}::stops`]]);
    expect(sorted.flatMap(({ names }) => names)).toEqual([`${now}::on Linux`, `${other}::stops`]);
  });
  // As 7032 renamed `isEntrypoint > sets /proc/<pid>/comm…` in a file that the fork does not edit.
  it.each([
    ["is upstream's rename where the fork had not edited the file", "", 0],
    ["is named where it had: the base may skip it on Linux too", "the fork's edit", 1],
  ])("a test that only Linux runs, and that the target has no more, %s", async (_, edit, count) => {
    const onMac = run({ passed: ["stays"], skipped: ["on Linux"] });
    const renamed = run({ passed: ["stays"], skipped: ["renamed"] });
    const runs = new Map([
      ["target", renamed],
      ["old", onMac],
      ["base", onMac],
    ]);
    const { broken } = await verdictOf({
      ...rest,
      suite: { ...suite, files: new Map([[now, renamed]]) },
      ci: ciOf({ [now]: run({ passed: ["stays", "renamed"] }) }),
      old: ciOf({ [was]: run({ passed: ["stays", "on Linux"] }) }),
      textAt: (sha) => (sha === "old" ? edit : ""),
      askAll: async ({ sha }, some) =>
        new Map(some.map(({ file }) => [file, runs.get(sha) ?? null])),
    });
    expect(broken.flatMap(({ names }) => names)).toEqual(count === 0 ? [] : [`${now}::on Linux`]);
  });
  it("takes a failure on another line for the one of before only where the file was edited", async () => {
    const at = (line: number) => ({ test: "fails", message: `Error: no (line ${line})` });
    const red = run({ failed: [at(9)] });
    const green = run({ passed: ["fails"] });
    const { sorted, broken } = await verdictOf({
      ...rest,
      suite: {
        ...suite,
        sorted: { ...none, onlyGitHub: [now, other].map((file) => ({ pkg: "a", file, ...at(9) })) },
        files: new Map([now, other].map((file) => [file, red])),
        here: { [now]: green, [other]: green },
      },
      ci: ciOf({ [now]: red, [other]: red }),
      old: ciOf({ [was]: run({ failed: [at(3)] }), [other]: run({ failed: [at(3)] }) }),
      // Renamed as it was, and edited where it was.
      textAt: (sha, file) => {
        if (file === other) return sha === "old" ? "" : "edited";
        return file === (sha === "old" ? was : now) ? "" : null;
      },
      askAll: async (_, some) => new Map(some.map(({ file }) => [file, green])),
    });
    expect(broken.map(({ way, names }) => [way, ...names])).toEqual([["dropped", `${now}::fails`]]);
    expect(sorted.filter(({ names }) => names.length > 0).map(({ line }) => line)).toEqual([
      expect.stringMatching(
        /^1 red on GitHub before this merge too:[^\n]*\n[^\n]* other\.test\.ts > /,
      ),
      expect.stringMatching(
        / now\.test\.ts::fails: Error: no \(line 9\) \(before the merge: Error: no \(line 3\)\)$/,
      ),
    ]);
  });
  it.each<[string, had: string, Broken["way"]]>([
    ["has the file, by the name it had", was, "dropped"],
    ["has it not", other, "rerun"],
  ])(
    "settles what GitHub's old run has no report of, where the old head %s",
    async (_, had, way) => {
      const failed = [{ test: "fails", message: "Error: no" }];
      const green = run({ passed: ["fails"] });
      const { broken } = await verdictOf({
        ...rest,
        suite: {
          ...suite,
          sorted: { ...none, onlyGitHub: failed.map((one) => ({ pkg: "a", file: now, ...one })) },
          files: new Map([[now, run({ failed })]]),
          here: { [now]: green },
        },
        ci: ciOf({ [now]: run({ failed }) }),
        old: ciOf({}),
        textAt: (sha, file) => (file === (sha === "old" ? had : now) ? "" : null),
        askAll: async (_, some) => new Map(some.map(({ file }) => [file, green])),
      });
      expect(broken.map((one) => [one.way, ...one.names])).toEqual([[way, `${now}::fails`]]);
    },
  );
  it("takes no failure for one of before by a name that two tests share, there or at HEAD, in a renamed file", async () => {
    const red = { test: "row", message: "Error: no" };
    const [one, both] = [run({ passed: ["row"], failed: [red] }), run({ failed: [red, red] })];
    const [alone, green] = [run({ failed: [red] }), run({ passed: ["row", "row"] })];
    const judged = async (before: FileRun, head: FileRun, flags: ReadonlyArray<string> = []) => {
      const { broken, sorted } = await verdictOf({
        ...rest,
        suite: {
          ...suite,
          sorted: { ...none, onlyGitHub: [{ pkg: "a", file: now, ...red }] },
          files: new Map([[now, head]]),
          here: { [now]: green },
        },
        ci: ciOf({ [now]: head }),
        old: ciOf({ [was]: before }),
        askAll: async (_, some) => new Map(some.map(({ file }) => [file, green])),
        dropped: droppedBy(flags),
      });
      return {
        broken: broken.map(({ way, names }) => [way, ...names]),
        said: sorted.map(({ line }) => line).join("\n"),
      };
    };
    const name = `${now}::row`;
    for (const [before, head] of [
      [one, one],
      [both, both],
      [one, alone],
      [alone, one],
    ] as const) {
      const { broken, said } = await judged(before, head);
      // Where one of the two is gone, that is named as well, by the same name.
      expect([...new Set(broken.map((line) => line.join(" ")))]).toEqual([`dropped ${name}`]);
      expect(said).toContain(
        `${name}: Error: no (before the merge: Error: no, by a name that two tests share, or one that two runs differ on)`,
      );
      expect((await judged(before, head, [name])).broken).toEqual([]);
    }
    expect((await judged(alone, alone)).broken).toEqual([]);
    expect((await judged(green, one, [name])).broken).toEqual([["rerun", name]]);
  });
  it("asks about a test that passed in one of two jobs on GitHub and failed in the other, and says that it may be one", async () => {
    // Its count is that of two tests with one name, and no run says in which job it failed.
    const red = { test: "row", message: "Error: no" };
    const [passes, fails] = [run({ passed: ["row"] }), run({ failed: [red] })];
    const [both, skips] = [joinRuns(passes, fails), run({ skipped: ["row"] })];
    const judged = async (kind: "onlyGitHub" | "upstream", mac: FileRun, base: FileRun) => {
      const { broken, sorted } = await verdictOf({
        ...rest,
        suite: {
          ...suite,
          sorted: { ...none, [kind]: [{ pkg: "a", file: other, ...red }] },
          files: new Map([[other, both]]),
          here: { [other]: mac },
        },
        ci: ciOf({ [other]: both }),
        old: ciOf({ [other]: both }),
        ask: async ({ sha }) => (sha === "base" ? base : mac),
        askAll: async (_, some) => new Map(some.map(({ file }) => [file, mac])),
      });
      expect(broken.map(({ way, names }) => [way, ...names])).toEqual([
        ["dropped", `${other}::row`],
      ]);
      return sorted.map(({ line }) => line).join("\n");
    };
    expect(await judged("onlyGitHub", passes, passes)).toContain(
      "Error: no (before the merge: Error: no, by a name that two tests share, or one that two runs differ on)",
    );
    expect(await judged("upstream", skips, passes)).toContain(
      "Error: no (two tests had its name before the merge, or two runs of one differed, and one may have been mended)",
    );
  });
  /**
   * The verdict on a file that upstream renamed, whose failures are the target's too. Each commit has it under
   * its own path alone. Null: it gave no report.
   */
  const renamed = async (runs: {
    readonly head: FileRun;
    readonly old: FileRun | null;
    readonly target?: FileRun;
    readonly base?: FileRun | null;
    readonly github?: { readonly was: FileRun; readonly now: FileRun };
    /** What a second package's failure had asked of the other commits. */
    readonly second?: {
      readonly old: FileRun;
      readonly target: FileRun;
      readonly base?: FileRun;
    };
    /** This Mac's run of HEAD, where GitHub's says more. */
    readonly mac?: FileRun;
  }) => {
    const { head, old, target = head, base = head, github } = runs;
    const second = new Map([
      [`old ${was}`, runs.second?.old],
      [`target ${now}`, runs.second?.target],
      [`base ${was}`, runs.second?.base],
    ]);
    const failures = [...head.failed, ...head.errors.map((message) => ({ test: null, message }))];
    const there = new Map([
      [`old ${was}`, old],
      [`target ${now}`, target],
      [`base ${was}`, base],
    ]);
    const made = new Map<string, FileRun | null>();
    const ask = async ({ sha }: Elsewhere, file: string) => {
      const its = there.get(`${sha} ${file}`) ?? null;
      made.set(`${sha} ${file}`, its);
      return its;
    };
    return verdictOf({
      ...rest,
      suite: {
        ...suite,
        sorted: { ...none, upstream: failures.map((one) => ({ pkg: "a", file: now, ...one })) },
        files: new Map([[now, head]]),
        here: { [now]: runs.mac ?? head },
      },
      ci: ciOf(github === undefined ? null : { [now]: github.now }),
      old: ciOf(github === undefined ? null : { [was]: github.was }),
      textAt: (sha, file) => (there.has(`${sha} ${file}`) ? "" : null),
      ask: (at, { file }) => ask(at, file),
      asked: ({ sha }, file) =>
        [made, second].map((runs) => runs.get(`${sha} ${file}`)).filter((its) => its !== undefined),
      askAll: async (at, some) =>
        new Map(
          await Promise.all(some.map(async ({ file }) => [file, await ask(at, file)] as const)),
        ),
    });
  };
  const ROWED = run({ passed: ["row"] });
  const FAILS = [{ test: "fails", message: "Error: no" }];
  it.each<[what: string, runs: Parameters<typeof renamed>[0], broken: ReadonlyArray<string>]>([
    [
      "had in the run that a failure had made before the merge",
      { head: run({ failed: FAILS }), old: { ...ROWED, failed: FAILS } },
      [`${now}::row: ran before the merge`],
    ],
    [
      "had in GitHub's run before the merge",
      { head: run({}), old: run({}), github: { was: ROWED, now: run({}) } },
      [`${now}::row: ran before the merge`],
    ],
    [
      "may have had, as the old head gave no report",
      { head: run({ skipped: ["row"] }), old: null },
      [`${now}: old gave no report of it to compare`],
    ],
    [
      "had, where the base gave no report",
      { head: run({ skipped: ["row"] }), old: ROWED, base: null },
      [`${now}::row: ran before the merge`, `${now}: base gave no report of it to compare`],
    ],
  ])("names what a renamed file %s", async (_, runs, lines) => {
    const { broken } = await renamed(runs);
    expect(broken.flatMap(({ line }) => line.split("\n  - [ ] ").slice(1))).toEqual(lines);
  });
  const STAYS = run({ passed: ["stays"] });
  /** It does not name the row, and has the failure that made the second package's run. */
  const REST = { ...STAYS, failed: FAILS };
  const HELD = { ...REST, unrun: ["row"] };
  const RAN = { ...REST, passed: ["stays", "row"] };
  it.each<[what: string, runs: Parameters<typeof renamed>[0], lines: ReadonlyArray<string>]>([
    [
      "ran before the merge",
      { head: REST, old: REST, second: { old: RAN, target: REST } },
      [`${now}::row: ran before the merge`],
    ],
    [
      "ran before the merge, and at the base, which can only clear it",
      { head: REST, old: REST, second: { old: RAN, target: REST, base: RAN } },
      [`${now}::row: ran before the merge`],
    ],
    [
      "runs at the target",
      { head: REST, old: REST, second: { old: REST, target: RAN } },
      [`${now}::row: runs at the target`],
    ],
    [
      "runs at the target, though a hook keeps it from running in the first",
      { head: HELD, old: RAN, target: HELD, base: RAN, second: { old: REST, target: RAN } },
      [`${now}::row: ran before the merge and runs at the target`],
    ],
    [
      "ran here before the merge, where it fails only on GitHub now",
      {
        head: { ...STAYS, failed: [{ test: "row", message: "Error: no" }] },
        mac: STAYS,
        old: STAYS,
        target: STAYS,
        base: STAYS,
        github: { was: STAYS, now: run({ failed: [{ test: "row", message: "Error: no" }] }) },
        second: { old: run({ passed: ["stays", "row"] }), target: STAYS },
      },
      [`${now}::row: ran before the merge and at HEAD fails on GitHub and does not run here`],
    ],
  ])("names what, by the run of a second package, %s", async (_, runs, lines) => {
    const { broken } = await renamed(runs);
    expect(broken.flatMap(({ line }) => line.split("\n  - [ ] ").slice(1))).toEqual(lines);
  });
  it("lists what a break keeps from running by the runs of a second package too", async () => {
    const verdict = await renamed({
      head: HELD,
      old: REST,
      target: REST,
      base: RAN,
      second: { old: RAN, target: HELD },
    });
    expect(verdict.broken).toEqual([]);
    expect(keptOff(verdict)).toEqual([`${now}::row`]);
  });
  it.each<[what: string, held: FileRun, before: FileRun]>([
    ["a broken hook", run({ unrun: ["row"], errors: ["loose"] }), { ...ROWED, errors: ["loose"] }],
    // No error outside the tests says it.
    [
      "a process that was killed after a failure",
      run({ unrun: ["row"], failed: FAILS }),
      { ...ROWED, failed: FAILS },
    ],
  ])(
    "lists what %s keeps from running in a renamed file, by what ran under its old name",
    async (_, held, before) => {
      const { broken, sorted } = await renamed({ head: held, old: before });
      expect(broken).toEqual([]);
      expect(keptOff({ sorted })).toEqual([`${now}::row`]);
    },
  );
  it("lays no failure on upstream by a name that a test under a broken hook shared before the merge", async () => {
    const failed = [{ test: "row", message: "Error: no" }];
    const [red, green] = [run({ failed }), run({ passed: ["row"] })];
    const judged = async (before: FileRun) =>
      (
        await verdictOf({
          ...rest,
          suite: {
            ...suite,
            sorted: { ...none, upstream: failed.map((one) => ({ pkg: "a", file: other, ...one })) },
            files: new Map([[other, red]]),
            here: { [other]: red },
          },
          ci: ciOf(null),
          old: ciOf(null),
          ask: async ({ sha }) => (sha === "old" ? before : green),
          askAll: async (_, some) => new Map(some.map(({ file }) => [file, red])),
        })
      ).broken.map(({ way, names }) => [way, ...names]);
    expect(await judged(run({ passed: ["row"], unrun: ["row"], errors: ["loose"] }))).toEqual([
      ["dropped", `${other}::row`],
    ]);
    expect(await judged(green)).toEqual([]);
  });
  it("names no test that neither the target nor the old head was seen to run, though the base ran it", async () => {
    const at = {
      here: "S|-",
      github: NONE,
      old: DEAD,
      oldGithub: "S|P",
      target: DEAD,
      base: "P|P",
    };
    const verdict = await judge(tied(at), BESIDE);
    expect(stoppedLine(verdict, `${FILE}::${ROW}`)).toContain(": ran before the merge");
    expect(stoppedLine(verdict, NAME)).toBeUndefined();
  });
  it("names the fork's own test of a file that breaks at HEAD as at the target, though its text shows no title", async () => {
    const breaks = run({ errors: ["loose"] });
    const { broken } = await verdictOf({
      ...rest,
      suite: { ...suite, files: new Map([[other, breaks]]), here: { [other]: breaks } },
      ci: ciOf(null),
      old: ciOf(null),
      askAll: async ({ sha }, some) =>
        new Map(some.map(({ file }) => [file, sha === "old" ? run({ passed: ["own"] }) : breaks])),
    });
    expect(broken.map(({ names }) => names)).toEqual([[`${other}::own`], [other]]);
  });
  const half = run({ passed: ["row"], failed: [{ test: "row", message: "Error: no" }] });
  it.each([
    ["failed the other", half],
    ["did not run the other", run({ passed: ["row"] })],
  ])(
    "takes a lone run that passed one of two rows of a name and %s for no green run of both",
    async (_, lone) => {
      const [ran, not] = [run({ passed: ["row", "row"] }), run({ skipped: ["row", "row"] })];
      const { broken } = await verdictOf({
        ...rest,
        suite: {
          ...suite,
          files: new Map([[other, { ...half, skipped: not.skipped }]]),
          here: { [other]: half },
          alone: { [other]: lone },
        },
        ci: ciOf({ [other]: not }),
        old: ciOf({ [other]: ran }),
        askAll: async (_, some) => new Map(some.map(({ file }) => [file, half])),
      });
      expect(broken.map(({ names }) => names)).toEqual([[`${other}::row`]]);
    },
  );
  it("passes a job that failed beyond its tests before the merge too, by its name and in its words", async () => {
    const red = (name: string, said: string) =>
      ({ name, said, todo: "read it", comparable: true }) as const;
    const { sorted, broken } = await verdictOf({
      ...rest,
      suite: { ...suite, files: new Map() },
      ci: { ...ciOf({}), left: [red("Web 1", "a"), red("Web 2", "a"), red("Web 3", "a")] },
      old: { ...ciOf({}), left: [red("Web 1", "a"), red("Web 2", "b"), red("Web 4", "a")] },
      askAll: async () => new Map(),
    });
    expect(broken.map(({ way, names }) => [way, ...names])).toEqual([
      ["dropped", "Web 2"],
      ["dropped", "Web 3"],
    ]);
    expect(sorted.flatMap(({ names }) => names)).toEqual(["Web 1"]);
  });
});
