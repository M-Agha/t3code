// Every state of one test, and of an error outside the tests of its file, at the six places that have a
// say in what `verify` makes of it. The rules are written from FORK.md's promises and not from the code;
// a state that breaks one by a choice stands in CHOICES with its reason, and that list is held to.
import { describe, expect, it } from "vite-plus/test";

import type { CiRead } from "./ci.ts";
import { droppedBy } from "./losses.ts";
import type { FileRun } from "./report.ts";
import { macUnits, suiteOf, type Elsewhere, type Report } from "./suite.ts";
import { verdictOf, type Broken, type Said, type Verdict } from "./verdict.ts";

const [FILE, TEST, STAYS] = ["some.test.ts", "own > works", "other > stays"];
const NAME = `${FILE}::${TEST}`;
const PLACES = ["here", "github", "old", "oldGithub", "target", "base"] as const;
type Place = (typeof PLACES)[number];
/**
 * How the test ended at each place: P passed, A and B failed, each in its own words, S skipped, - not
 * there; and `!` for an error outside the file's tests. NONE: GitHub has no run of the commit. DEAD: the
 * run gave no report of the file, though the commit has it.
 */
type At = Readonly<Record<Place, string>>;
const [NONE, DEAD] = ["none", "dead"];
const STATES = ["P", "A", "B", "S", "-"].flatMap((test) => [test, `${test}!`]);
const statesOf = (place: Place): ReadonlyArray<string> => [
  ...STATES,
  DEAD,
  ...(place === "github" || place === "oldGithub" ? [NONE] : []),
];

const runOf = (state: string, isAlone: boolean): FileRun => ({
  passed: [...(isAlone ? [] : [STAYS]), ...(state.startsWith("P") ? [TEST] : [])],
  skipped: state.startsWith("S") ? [TEST] : [],
  failed: "AB".includes(state.charAt(0)) ? [{ test: TEST, message: state.charAt(0) }] : [],
  errors: state.endsWith("!") ? ["loose"] : state.endsWith("?") ? ["other"] : [],
});
const ciOf = (files: Report | null): CiRead =>
  files === null
    ? { kind: "none", why: "GitHub has no run of it", left: [] }
    : { kind: "run", what: "its run", files, left: [] };
const elsewhere = (sha: Place): Elsewhere => ({ sha, name: sha, where: `at ${sha}`, dir: sha });
/** What every case here gives the verdict alike. */
const GIVEN = {
  target: "the target",
  mustRun: [],
  steps: { checked: true, excused: [], doubted: [] },
  changed: new Set<string>(),
  at: { target: elsewhere("target"), before: elsewhere("old"), base: elsewhere("base") },
};
/** The verdict on one state, by the code verify runs. It asks `read` only for what it looks at. */
const judge = async (
  read: (place: Place) => string,
  isAlone: boolean,
  flags: ReadonlyArray<string> = [],
): Promise<Verdict> => {
  const text = `${isAlone ? "" : 'describe("other", () => { it("stays", run); });\n'}describe("own", () => { it("works", run); });`;
  /** Null: that commit has no such file, or its run gave no report of it. */
  const ranAt = (place: Place): FileRun | null => {
    const state = read(place);
    return state === DEAD || (isAlone && state === "-") ? null : runOf(state, isAlone);
  };
  const onGitHub = (place: Place): Report | null => {
    if (read(place) === NONE) return null;
    const run = ranAt(place);
    return run === null ? {} : { [FILE]: run };
  };
  const placeOf = (sha: string): Place => PLACES.find((place) => place === sha) ?? "here";

  const github = onGitHub("github");
  const units =
    github === null ? [{ id: "a", pkg: "a" }] : macUnits(github, [FILE], () => "a", "/");
  const suite = await suiteOf({
    units: units.map(({ id, pkg }) => {
      const run = ranAt("here");
      const isRed = run === null || run.failed.length + run.errors.length > 0;
      const files = run === null ? null : { [FILE]: run };
      return { id, pkg, run: { exit: isRed ? 1 : 0, seconds: 1, files, homeless: [] } };
    }),
    github,
    expected: [FILE],
    packageOf: () => "a",
    alone: async () => ranAt("here"),
    atTarget: async () => ranAt("target"),
  });
  return verdictOf({
    ...GIVEN,
    suite,
    ci: ciOf(github),
    old: ciOf(onGitHub("oldGithub")),
    oldPath: (file) => file,
    textNow: () => text,
    textAt: (sha) => (isAlone && read(placeOf(sha)) === "-" ? null : text),
    ask: async ({ sha }) => ranAt(placeOf(sha)),
    askAll: async ({ sha }, some) => new Map(some.map(({ file }) => [file, ranAt(placeOf(sha))])),
    dropped: droppedBy(flags),
  });
};

interface Leaf {
  /** The places the verdict looked at. */
  readonly known: Partial<At>;
  readonly verdict: Verdict;
  /** The verdict with `--dropped` for each name whose way on that is. */
  readonly dropped: Verdict;
}
/**
 * Visits every verdict there is. A place that one never looked at has no say in it: it stands for all
 * its states. A and B are only names, so the first words met are always A.
 */
const everyVerdict = async (
  isAlone: boolean,
  visit: (leaf: Leaf) => void,
  known: Partial<At> = {},
): Promise<void> => {
  // The place that stopped a verdict, as its state is not chosen yet.
  let unread: Place | null = null;
  const read = (place: Place): string => {
    const state = known[place];
    if (state !== undefined) return state;
    unread = place;
    throw new Error(`the state ${place} is not chosen yet`);
  };
  try {
    const verdict = await judge(read, isAlone);
    const flags = verdict.broken.flatMap(({ way, names }) => (way === "dropped" ? names : []));
    const dropped = flags.length === 0 ? verdict : await judge(read, isAlone, flags);
    visit({ known, verdict, dropped });
  } catch (error) {
    const place = unread;
    if (place === null) throw error;
    const hasWords = Object.values(known).some((state) => state.startsWith("A"));
    for (const state of statesOf(place))
      if (hasWords || !state.startsWith("B"))
        await everyVerdict(isAlone, visit, { ...known, [place]: state });
  }
};
/** Every state that a verdict stands for. */
const everyState = (known: Partial<At>, visit: (at: At) => void): void => {
  const { here, github, old, oldGithub, target, base } = known;
  for (const one of here === undefined ? statesOf("here") : [here])
    for (const two of github === undefined ? statesOf("github") : [github])
      for (const three of old === undefined ? statesOf("old") : [old])
        for (const four of oldGithub === undefined ? statesOf("oldGithub") : [oldGithub])
          for (const five of target === undefined ? statesOf("target") : [target])
            for (const six of base === undefined ? statesOf("base") : [base])
              visit({
                here: one,
                github: two,
                old: three,
                oldGithub: four,
                target: five,
                base: six,
              });
};

/** What can fail at a place: the test, in its words, and the file outside its tests. */
type Item = "test" | "error";
const ITEMS: ReadonlyArray<Item> = ["test", "error"];
const saysOf = (item: Item, state: string): string | null => {
  if (item === "error") return state.endsWith("!") ? "!" : null;
  return "AB".includes(state.charAt(0)) ? state.charAt(0) : null;
};
const ran = (state: string): boolean => "PAB".includes(state.charAt(0));
/** This Mac's runs of HEAD and the old head, and GitHub's. */
const runners = (at: At): ReadonlyArray<readonly [now: string, old: string]> => [
  [at.here, at.old],
  [at.github, at.oldGithub],
];
/** What one side ran, and the other did not take away: a run without a report does not say that it did. */
const isWanted = (at: At): boolean => {
  const [base, before, target] = [ran(at.base), ran(at.old) || ran(at.oldGithub), ran(at.target)];
  return (
    (before && !(base && !target && at.target !== DEAD)) ||
    (target && !(base && !before && at.old !== DEAD))
  );
};
/** GitHub's run of HEAD has the file, no failure and no skipped test, so it does not run here. */
const isGitHubs = ({ github }: At): boolean => github === "P" || github === "-";
/**
 * It passed at HEAD, or it fails there and runs wherever it ran before. A failure on one of the two does not
 * stand for the other, where it may have had its only green run. Without a run on GitHub nobody can say.
 */
const runs = (at: At): boolean => {
  if (isGitHubs(at)) return at.github === "P";
  const now = [at.here, at.github];
  return (
    now.some((state) => state.startsWith("P")) ||
    (now.some(ran) && runners(at).every(([one, old]) => ran(one) || !ran(old) || one === NONE))
  );
};
const isNamed = (lines: ReadonlyArray<Said>, item: Item): boolean =>
  lines.some(({ names }) => names.includes(FILE) || (item === "test" && names.includes(NAME)));

/** What GitHub's run left to the package here, and that wrote no report. */
const isLeft = ({ here, github }: At): boolean =>
  here === DEAD && (github === NONE || github === DEAD || github.startsWith("S"));

/**
 * GitHub alone says it, and had it green before the merge or not at all: a rerun can end it. The same
 * words before, others, a skip or a file that broke before its tests: a rerun can say it again forever.
 */
const isNewThere = (item: Item, at: At, isAlone: boolean): boolean =>
  saysOf(item, at.github) !== null &&
  saysOf(item, at.github) !== saysOf(item, at.here) &&
  ![NONE, DEAD].includes(at.oldGithub) &&
  saysOf(item, at.oldGithub) === null &&
  (item === "error" || !(at.oldGithub.startsWith("S") || (isAlone && at.oldGithub === "-!")));

/** Whether a run has it free of failure: the test passed, or the file is there without an error. */
const passed = (item: Item, state: string, isAlone: boolean): boolean =>
  item === "test"
    ? state.startsWith("P")
    : ![NONE, DEAD].includes(state) && saysOf(item, state) === null && !(isAlone && state === "-");

/** A run of this Mac's gave no report of the file, or one that breaks before its first test and does not say which it has. */
const isMissing = ({ here, old, target, base }: At, isAlone: boolean): boolean =>
  [here, old, target, base].some((state) => state === DEAD || (isAlone && state === "-!"));

/** What is red at HEAD, where all of it was red before the merge in the same words and nothing is lost. */
const redBefore = (at: At, isAlone: boolean): ReadonlyArray<Item> => {
  const isAsBefore = runners(at).every(
    ([now, old]) =>
      (ran(now) || !ran(old) || now === NONE) &&
      ITEMS.every((item) => [null, saysOf(item, old)].includes(saysOf(item, now))),
  );
  const isLost = isMissing(at, isAlone) || (isWanted(at) && !runs(at));
  return isAsBefore && !isLost
    ? ITEMS.filter((item) => runners(at).some(([now]) => saysOf(item, now) !== null))
    : [];
};

/**
 * This Mac skips it as at the old head, and where the target runs it here, so did the base: the fork's own
 * skip. Whether Linux still runs it only a run of HEAD on GitHub can say, and there is none.
 */
const isUntold = ({ here, github, old, target, base }: At): boolean =>
  github === NONE && here.startsWith("S") && !ran(old) && (!ran(target) || ran(base));
/** The test itself is on the list, and not its file for an error. */
const isListed = ({ sorted }: Verdict): boolean => sorted.some(({ names }) => names.includes(NAME));

/** What breaks a promise of FORK.md's, a word for each way; none where it is kept. */
type Rule = (at: At, leaf: Leaf, isAlone: boolean) => ReadonlyArray<string>;
const RULES = {
  "a test that ran before the merge or runs at the target runs at HEAD, or is named, unless one side took it away":
    (at, { verdict }) =>
      !isWanted(at) || runs(at) || isNamed(verdict.broken, "test")
        ? []
        : isUntold(at) && isListed(verdict)
          ? []
          : ["it is not"],
  "what passed before the merge and passes at the target, and fails at HEAD, is named": (
    at,
    { verdict },
    isAlone,
  ) =>
    ITEMS.filter((item) =>
      runners(at).some(
        ([now, old]) =>
          saysOf(item, now) !== null &&
          passed(item, old === NONE ? at.old : old, isAlone) &&
          passed(item, at.target, isAlone),
      ),
    ).filter((item) => !isNamed(verdict.broken, item)),
  "what passed before the merge and not at the base, and fails at HEAD, is named, also where the target says the same":
    (at, { verdict }, isAlone) =>
      ITEMS.filter((item) =>
        runners(at).some(
          ([now, old]) =>
            saysOf(item, now) !== null &&
            passed(item, old, isAlone) &&
            !passed(item, at.base, isAlone),
        ),
      ).filter((item) => !isNamed(verdict.broken, item)),
  "what fails on GitHub, where it was green before the merge or is new, and passes here or fails neither here nor at the target, no name takes":
    (at, { dropped }, isAlone) =>
      ITEMS.filter(
        (item) =>
          isNewThere(item, at, isAlone) &&
          ((passed(item, at.here, isAlone) && (item === "test" || !isAlone || at.here === "P")) ||
            [at.here, at.target].every((state) => saysOf(item, state) === null)),
      ).filter((item) => !isNamed(dropped.broken, item)),
  "what fails here in words that the target does not have is named by its own name": (
    { here, target },
    { verdict },
  ) =>
    ITEMS.filter(
      (item) =>
        saysOf(item, here) !== null &&
        saysOf(item, here) !== saysOf(item, target) &&
        !verdict.broken.some(({ names }) => names.includes(item === "test" ? NAME : FILE)),
    ),
  "what fails at HEAD in words that neither the target nor the old head has is named": (
    at,
    { verdict },
  ) =>
    ITEMS.filter((item) => {
      const had = [at.target, at.old, at.oldGithub].map((state) => saysOf(item, state));
      return runners(at)
        .map(([now]) => saysOf(item, now))
        .some((said) => said !== null && !had.includes(said));
    }).filter((item) => !isNamed(verdict.broken, item)),
  "what fails the verdict has a way on": (at, { verdict, dropped }, isAlone) => {
    const itemsOf = (way: Broken["way"]): Item[] =>
      verdict.broken
        .filter((one) => one.way === way)
        .flatMap(({ names }) => names.map((name): Item => (name === FILE ? "error" : "test")));
    return [
      ...itemsOf("rerun")
        .filter((item) => !isLeft(at) && !isNewThere(item, at, isAlone))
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
    isAlone,
  ) => (redBefore(at, isAlone).length > 0 && verdict.broken.length > 0 ? ["it does not"] : []),
  "what was red before the merge in the same words, with nothing lost, is listed": (
    at,
    { verdict },
    isAlone,
  ) => (redBefore(at, isAlone).every((item) => isNamed(verdict.sorted, item)) ? [] : ["it is not"]),
  "a test file that no run reported is named, also when its package is": (at, { dropped }) =>
    isLeft(at) && !isNamed(dropped.broken, "error") ? ["it is not"] : [],
  "where nothing fails, nothing is lost and no report is missing, nothing fails the verdict": (
    at,
    { verdict },
    isAlone,
  ) => {
    const fails = [at.here, at.github].some((state) =>
      ITEMS.some((item) => saysOf(item, state) !== null),
    );
    return fails ||
      isMissing(at, isAlone) ||
      (isWanted(at) && !runs(at)) ||
      verdict.broken.length === 0
      ? []
      : ["something does"];
  },
} satisfies Record<string, Rule>;
/** With the file to itself, `-` is a commit without the file, and HEAD has it: so says every run of one commit. */
const canBe = ({ here, github, old, oldGithub }: At, isAlone: boolean): boolean =>
  !isAlone ||
  (here !== "-" && github !== "-" && (oldGithub === NONE || (old === "-") === (oldGithub === "-")));

/** The states that break a promise by a choice we made. */
const CHOICES: ReadonlyArray<{
  readonly why: string;
  readonly breaks: ReadonlyArray<keyof typeof RULES>;
  readonly is: (at: At, isAlone: boolean) => boolean;
}> = [
  {
    why: "GitHub's run of HEAD has the file with no failure and no skipped test, so nobody looks whether it runs or fails here.",
    breaks: [
      "what passed before the merge and passes at the target, and fails at HEAD, is named",
      "what passed before the merge and not at the base, and fails at HEAD, is named, also where the target says the same",
      "what fails at HEAD in words that neither the target nor the old head has is named",
      "what fails here in words that the target does not have is named by its own name",
      "what was red before the merge in the same words, with nothing lost, is listed",
    ],
    is: isGitHubs,
  },
  {
    why: "It fails on this Mac as before the merge, and at the target not so: the fork broke it, whenever that was. It is new, or fails for another reason, and asks for a commit or its name.",
    breaks: ["what was red before the merge in the same words, with nothing lost, passes"],
    is: ({ here, target }) =>
      ITEMS.some(
        (item) => saysOf(item, here) !== null && saysOf(item, here) !== saysOf(item, target),
      ),
  },
  {
    why: "GitHub says it as before the merge, but this Mac fails otherwise at HEAD, or ran the test, or for an error a test of the file, at the target. GitHub's words are then held against the target's, as this Mac's are, and that asks more.",
    breaks: ["what was red before the merge in the same words, with nothing lost, passes"],
    is: ({ here, github, target }, isAlone) =>
      ITEMS.some((item) => {
        const [now, there] = [saysOf(item, here), saysOf(item, github)];
        if (there === null || there === now) return false;
        if (now !== null) return true;
        return item === "test"
          ? !ran(here) && ran(target)
          : isAlone && !here.startsWith("P") && (ran(here) || ran(target) || target.endsWith("!"));
      }),
  },
];

describe("the verdict on every state of a test and of an error outside the tests", () => {
  const used = new Set<string>();
  it.each([
    ["beside another test", false],
    ["with the file to itself", true],
  ])("keeps FORK.md's promises, or breaks one by a choice: %s", async (_, isAlone) => {
    const wrong = new Set<string>();
    await everyVerdict(isAlone, (leaf) =>
      everyState(leaf.known, (at) => {
        if (!canBe(at, isAlone)) return;
        for (const [promise, rule] of Object.entries<Rule>(RULES))
          for (const what of rule(at, leaf, isAlone)) {
            const choice = CHOICES.find(
              ({ breaks, is }) => breaks.some((one) => one === promise) && is(at, isAlone),
            );
            if (choice !== undefined) used.add(`${promise}: ${choice.why}`);
            else if (wrong.size < 20)
              wrong.add(
                `${promise}: ${what}; ${PLACES.map((place) => `${place} ${at[place]}`).join(", ")}`,
              );
          }
      }),
    );
    expect([...wrong]).toEqual([]);
  });
  it("has no choice in its list, for no promise, that no state needs", () => {
    const all = CHOICES.flatMap(({ why, breaks }) => breaks.map((one) => `${one}: ${why}`));
    expect(all.filter((one) => !used.has(one))).toEqual([]);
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
      const at: At = { here: "P", github, old: "P", oldGithub, target: "P", base: "P" };
      const { broken } = await judge((place) => at[place], false);
      expect(broken.map(({ way }) => way)).toEqual(ways);
    },
  );
  it.each<[string, Partial<At>, number, boolean]>([
    ["lists a test that only Linux ran, and passes, where GitHub has no run of HEAD", {}, 0, true],
    ["fails for it where GitHub's run of HEAD skips it too", { github: "S" }, 1, false],
    ["fails for it alone where the target runs it here", { target: "P" }, 1, false],
    ["says nothing of one that upstream took away", { github: "S", base: "P" }, 0, false],
    ["says nothing of one that runs here", { here: "P" }, 0, false],
  ])("%s", async (_, more, broken, isTold) => {
    const at: At = {
      here: "S",
      github: NONE,
      old: "S",
      oldGithub: "P",
      target: "S",
      base: "S",
      ...more,
    };
    const verdict = await judge((place) => at[place], false);
    expect(verdict.broken).toHaveLength(broken);
    expect(
      verdict.sorted.map(({ line }) => line).filter((line) => line.includes("upgrade/<n>")),
    ).toEqual(
      isTold
        ? [
            `1 tests that this Mac skips ran on GitHub before the merge, and no run of this commit there says whether they still do. This does not fail verify; to settle it, push the commit to upgrade/<n>, then verify --resume:\n  - [ ] ${FILE}: 1`,
          ]
        : [],
    );
  });
  it.each<[fails: string, not: string, at: At]>([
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
    const { broken } = await judge((place) => at[place], false);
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
    failed: [],
    errors: [],
    ...some,
  });
  const none = { fresh: [], upstream: [], otherwise: [], unsteady: [], onlyGitHub: [] };
  const suite = { sorted: none, here: {}, packageOf: () => "a", unread: [], neverRan: [] };
  const rest = {
    ...GIVEN,
    oldPath: (file: string) => (file === now ? was : file),
    textNow: () => "",
    textAt: () => "",
    ask: async () => null,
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
        `${name}: Error: no (before the merge: Error: no, by a name that two tests share)`,
      );
      expect((await judged(before, head, [name])).broken).toEqual([]);
    }
    expect((await judged(alone, alone)).broken).toEqual([]);
    expect((await judged(green, one, [name])).broken).toEqual([["rerun", name]]);
  });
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
