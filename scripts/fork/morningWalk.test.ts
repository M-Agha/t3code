// Fork-only. morningRules.ts over long made-up histories of a Mac: ticks at any hour, sleeps, a kill
// between any two writes, a job that breaks, installers that end in every way, an owner, a T3 that takes
// no message or does not say that it took one, nights and the claim. After every step the rules of FORK.md, "The overnight run", are held against what the
// model knows to be so. A failure names its seed: MORNING_WALK_SEED=<seed> runs that history alone.
import { expect, it } from "vite-plus/test";

import {
  addressOf,
  brokeNote,
  decide,
  type Facts,
  type Install,
  type Io,
  isForeign,
  type Letter,
  type Morning,
  plainOf,
  type Result,
  textOf,
  tick,
  titleOf,
  tookIt,
} from "./morningRules.ts";
import type { Night } from "./nights.ts";

const SEEDS = 600;
const STEPS = 300;
const DAY = 86400;
const at = (hour: number, minute = 0): number => hour * 3600 + minute * 60;
const versionOf = (n: number): string => `0.1.19-fork.20270101.${7000 + n}.1`;
const numberOf = (version: string): number => Number(version.split(".").at(-2)) - 7000;
const commitOf = (n: number): string => `c${n}`;
const FOREIGN = "0.1.19-fork.20270101.6000.1";

/** How a try of an install ended, in the model's own knowledge. */
interface Series {
  /** Starts that were noted on the disk, the jobs that came of them, and those that a kill or a signal ended. */
  attempts: number;
  jobs: number;
  cuts: number;
  /** A job put the build in. */
  wentIn: boolean;
  /** How its last job ended where that says something of the build. */
  final: "in" | "back" | "half" | "idle" | null;
  /** What ran before it, how many builds the owner had put in by its first start, and the names that its jobs lost. */
  from: number;
  moves: number;
  lost: string[];
  /** Nothing was half in when its end was noted, so what is gone could be read. */
  calm: boolean;
  told: number;
  resent: number;
}
interface Thread {
  supervised: boolean;
  pending: boolean;
  shown: boolean;
  archived: boolean;
  title: string;
  /** The letters that T3 took into it, each whole, and whether a tick noted that. */
  taken: Array<Taken>;
}
interface Taken {
  readonly text: string;
  /** T3 did not say in time that it took it. */
  readonly late: boolean;
  noted: boolean;
  /** While no tick had noted it: a tick ran to its end, or was killed, and did not try to send these words. */
  idle: boolean;
  cut: boolean;
  /** And after such a tick, T3 refused them. */
  again: boolean;
}
/** What the model's shell adds to a letter's text. */
const extraOf = ({ range }: Letter): Parameters<typeof textOf>[2] => ({
  list: range == null ? null : { text: `${range.from} to ${range.to}`, page: "a page" },
  clone: "the clone",
  settings: "Nights: all",
  unread: false,
});
const QUESTION = "Which pins stay?";
const NOTE = "A note of the night.";
const BROKE = "The job that reports the nights broke: ";
/** A run has an end in T3; one that is paused goes on by itself. */
/** The lines that say that an install of ours was cut off, and that T3 is half in: each its own. */
const CUT =
  /Build \d+ was cut off on its way in(?:; that is put right as soon as|, and its installer did not start again)/;
const HALF =
  /Build \d+ is half in, and an agent must|T3 is not as it was(?:, and|:) an agent must|An install(?: of \S+)? is unfinished, and no night puts that right/;
const hasEnded = (status: string): boolean => status === "cancelled" || status === "completed";
const KILL = new Error("killed");
/** What the histories came to, counted: a walk that reaches nothing holds nothing. */
const seen = new Map<string, number>();
const count = (what: string): void => void seen.set(what, (seen.get(what) ?? 0) + 1);

const walk = (seed: number, steps: number): void => {
  // mulberry32.
  let bits = seed;
  const random = (): number => {
    bits = (bits + 0x6d2b79f5) | 0;
    let t = Math.imul(bits ^ (bits >>> 15), 1 | bits);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const chance = (share: number): boolean => random() < share;
  const pick = <A>(items: ReadonlyArray<A>): A => items[Math.floor(random() * items.length)] as A;
  const log: string[] = [];
  const fail = (message: string): never => {
    throw new Error(
      `seed ${seed}: ${message}\n${log.slice(-Number(process.env["MORNING_WALK_LOG"] ?? 25)).join("\n")}`,
    );
  };
  const hold = (holds: boolean, message: string): void => {
    if (!holds) fail(message);
  };

  // The clock: a night is named by the day whose evening it begins on.
  let clock = 10 * DAY + at(20);
  const minute = (): number => clock % DAY;
  const isQuiet = (): boolean =>
    (minute() >= at(3, 25) && minute() < at(3, 37)) ||
    (minute() >= at(6, 25) && minute() < at(6, 37));
  const inWindow = (): boolean => minute() >= at(6, 40) && minute() < at(10);
  const isOver = (): boolean => minute() >= at(10) && minute() < at(22);
  const nightAt = (time: number): string =>
    `n${String(Math.floor((time - at(22)) / DAY)).padStart(4, "0")}`;
  const tonight = (): string => nightAt(clock);

  // The disk of the nights.
  const disk = {
    install: null as Install | null,
    last: "",
    undone: "",
    told: "",
    mornings: {} as Record<string, Morning>,
    down: null as string | null,
    tickAt: null as number | null,
  };
  // T3, its installer, and who is signed in.
  let running = 0;
  let previous: number | null = null;
  let maxRan = 0;
  let run: string | null = null;
  let stopped = false;
  /** The owner was told that T3 is half in, and no tick found it otherwise since. */
  let toldHalf = false;
  /** How many builds the owner put in, by hand or by going back. */
  let moves = 0;
  /** The install whose cut was told, and the night of it. */
  let toldCut = "";
  /** The nights that T3 took a line of: how each went, and what waits. */
  const toldNight = new Set<string>();
  const toldWaits = new Set<string>();
  const toldQuestion = new Set<string>();
  const toldNotes = new Set<string>();
  /** The letter that T3 took last, until a tick notes it. */
  let unnoted: Thread["taken"][number] | null = null;
  /** `t3-down` as the tick found it, and the texts that it tried to send. */
  let downFound: string | null = null;
  const tried = new Set<string>();
  /** What T3 took and no tick noted yet. */
  const open = (): Taken[] =>
    [...threads.values()].flatMap(({ taken }) => taken.filter((one) => !one.noted));
  /** The last end of an install, by the time of its job's last word or of the tick that noted it. */
  let lastEnd = -1;
  let result: Result | null = null;
  let job: { n: number; pid: number } | null = null;
  let pids = 100;
  let names = ["the setting a", "the setting b", "the key k.bin", "the sign-in of Phone s1"];
  const candidates = new Map<
    number,
    { pushed: boolean; archive: "same" | "gone"; side: boolean }
  >();
  let next = 3;
  const series = new Map<number, Series>();
  const owed = new Map<number, { kind: string; since: number }>();
  const byHand = new Set<number>();
  const barred = new Set<number>();
  const handTold = new Map<number, { told: number; resent: number }>();
  // T3's threads and what the owner set.
  let t3up = true;
  /** T3 takes a message and does not say so in time. */
  let mute = false;
  /** The job breaks after each tick's own writes. */
  let breaks = false;
  let githubUp = true;
  let refuses = false;
  let supervised = true;
  let land = true;
  const threads = new Map<string, Thread>();
  // The nights and the claim on origin.
  const nights = new Map<string, { night: Night | null; status: string; due: boolean }>();
  let claim: { run: string; upgrading: boolean; unproven: number | null } | null = null;
  let runs = 0;
  /** The last tick that ran to its end between 06:40 and 10:00. */
  let windowTick = -1;
  /** The last tick that found an older build running than one that ran. */
  let backTick = -1;

  const unfinished = (): boolean => run !== null || stopped;
  const calm = (): boolean => job === null && !unfinished();
  const nightIsOver = (name: string): boolean => {
    const one = nights.get(name);
    return (
      name !== tonight() ||
      isOver() ||
      (one?.night != null && (one.night.state !== "running" || hasEnded(one.status)))
    );
  };
  const oursOver = (): string[] =>
    [...nights].flatMap(([name, { night }]) =>
      night !== null && name <= tonight() && nightIsOver(name) ? [night.run] : [],
    );

  const began = (): number => clock - ((minute() - at(22) + DAY) % DAY);
  const factsOf = (): Facts => ({
    now: clock,
    began: began(),
    quiet: isQuiet(),
    window: inWindow(),
    over: isOver(),
    opens: clock - minute() + at(6, 40),
    closes: clock - minute() + at(10),
    lastTick: disk.tickAt,
    down: disk.down ?? "",
    land,
    alive: job !== null,
    result,
    run,
    stopped,
    running: versionOf(running),
    runningCommit: commitOf(running),
    previous: previous === null ? "" : versionOf(previous),
    previousCommit: previous === null ? undefined : commitOf(previous),
    candidates: [...candidates]
      .toSorted(([one], [other]) => one - other)
      .map(([n, { pushed, archive, side }]) => ({
        commit: commitOf(n),
        version: versionOf(n),
        sha256: "s",
        pushed,
        hasRunning: !side && n >= running,
        inRunning: !side && n <= running,
        archive,
      })),
    fetched: githubUp,
    // With T3 half in, its database may be one that nobody can read.
    get kept() {
      if (unfinished()) fail("asks who is signed in while T3 is half in");
      return names.map((name) => ({ name }));
    },
    get names() {
      if (unfinished()) fail("asks who is signed in while T3 is half in");
      return names;
    },
    supervised,
    nights: [tonight()]
      .concat(
        [...new Set([...nights.keys(), ...Object.keys(disk.mornings)])]
          .filter((name) => name < tonight())
          .toSorted()
          .toReversed(),
      )
      .map((name) => {
        const one = nights.get(name);
        const thread = threads.get(disk.mornings[name]?.thread ?? "");
        return {
          name,
          current: name === tonight(),
          due: one?.due ?? false,
          night: one?.night ?? null,
          runStatus: one?.status ?? "",
          runEnded: one !== undefined && hasEnded(one.status),
          moved: false,
          off: [],
          thread:
            thread === undefined || !thread.shown || thread.archived
              ? null
              : { supervised: thread.supervised, pending: thread.pending },
        };
      }),
  });

  /** What the owner has of `night` by a text that T3 took: read from its words, never from the letter. */
  const has = (night: string, sent: string): void => {
    // Each pattern is of its own lines alone: a night's line names the night, a build's the build.
    const asks = sent.includes(QUESTION) || sent.includes("left a question for you: see");
    if (asks) toldQuestion.add(night);
    const notes = sent.includes(NOTE) || sent.includes("left notes: see");
    if (notes) toldNotes.add(night);
    const went = new RegExp(
      `(?:Last night|The night of ${night}) (?:stopped at |was not ready by 10:00, at |did not start: |left a question for you)`,
    );
    // Each night is told once: its question or notes alone, beside a line that cannot wait, are that telling.
    if (asks || notes || went.test(sent)) toldNight.add(night);
    if (/Build \d+ is ready(?:, say go| and waits for tomorrow)/.test(sent)) toldWaits.add(night);
    if (CUT.test(sent)) toldCut = `${disk.install?.build.commit} ${tonight()}`;
    if (unfinished() && HALF.test(sent)) toldHalf = true;
  };
  /** Holds a line that was said, in the text `sent` that T3 took, against what is so. */
  const holdLine = (
    letter: Letter,
    kind: string,
    text: string,
    tail: string | undefined,
    sent: string,
  ): void => {
    const install = disk.install;
    const n = install === null ? -1 : numberOf(install.build.version);
    const its = series.get(n);
    const names_ = `build ${7000 + running}`;
    const said = `"${text}${tail === undefined ? "" : `. ${tail}`}"`;
    hold(sent.includes(text), `${said} is not in what T3 took`);
    // Whatever else is half in: a build that runs, or ran until another went in, is never said not to
    // be in. While its own install is half in, nobody can say.
    const notIn = (): void => {
      if (run !== null && run !== FOREIGN && run !== "" && numberOf(run) === n) return;
      hold(running !== n, `${said}, but it runs`);
      hold(previous !== n, `${said}, but it ran until ${names_} went in`);
    };
    const runsLine = (): void => {
      notIn();
      if (unfinished()) return hold(sent.includes("T3 is not as it was"), said);
      hold(sent.includes(`${names_.replace("b", "B")} runs`), `${said}, but ${names_} runs`);
      hold(
        sent.includes("as before") === (running === its?.from),
        `${said}, with ${its?.from} before`,
      );
      hold(its?.wentIn !== true, `${said}, but it went in`);
    };
    switch (kind) {
      case "in":
        hold(its?.wentIn === true, `${said}, but no job put it in`);
        return hold(text.includes("is in since") === (running === n), `${said}, with ${names_}`);
      case "found":
        hold(its?.wentIn === true || byHand.has(n), `${said}, but it never ran`);
        hold(
          sent.includes("Open the app if it is closed.") === (running === n && !unfinished()),
          said,
        );
        return hold(text.includes("runs, though") === (running === n), `${said}, with ${names_}`);
      case "hand":
        return hold(byHand.has(n) && its?.wentIn !== true, `${said}, but no hand put it in`);
      case "back":
        hold(its?.final === "back" || its?.final === "half", `${said}, but it ended ${its?.final}`);
        return runsLine();
      case "half":
        notIn();
        return hold(
          its?.final === "half" || its?.final === "back",
          `${said}, but it ended ${its?.final}`,
        );
      case "left":
      case "kept":
        hold((its?.cuts ?? 0) > 0 || (its?.attempts ?? 0) > 1, `${said}, but nothing cut it off`);
        return runsLine();
      case "unknown":
        hold(sent.includes(`${names_} runs now`), `${said}, but ${names_} runs`);
        // While what ran before it runs, only where the owner put in a build since its first start.
        hold(
          running !== n && (running !== its?.from || moves !== its.moves),
          `${said}, with ${its?.from} before`,
        );
        hold(previous !== n, `${said}, but it ran until ${names_} went in`);
        return hold(!unfinished() || sent.includes("T3 is not as it was"), said);
      case "gone":
        return hold(
          install !== null && install.ended?.gone.every((name) => !names.includes(name)) === true,
          `${said}, but it is there`,
        );
      case "cut":
      case "stuck":
        hold((its?.cuts ?? 0) > 0 || (its?.attempts ?? 0) > 1, `${said}, but nothing cut it off`);
        return hold(
          its !== undefined && its.final !== "back" && its.final !== "idle",
          `${said}, but it ended ${its?.final}`,
        );
      case "unfinished":
        hold(sent.includes("official.sh repair"), `${said}, and not how it is put right`);
        return hold(unfinished() && job === null, `${said}, but nothing is unfinished`);
      case "go":
      case "waits": {
        const [newest = -1] = [...candidates.keys()].toSorted((one, other) => other - one);
        hold(text.startsWith(`Build ${7000 + newest} `), `${said}, but ${newest} is the newest`);
        if (kind === "go") return hold(!land && candidates.get(newest)?.pushed === false, said);
        hold(isOver(), `${said}, before 10:00`);
        if (text.includes("did not run from 06:40"))
          hold(
            windowTick < clock - minute() + at(6, 40),
            `${said}, but a tick ran at ${windowTick}`,
          );
        // A reason is the morning's: what a tick found between 06:40 and 10:00.
        if (text.includes("you went back"))
          hold(backTick >= clock - minute() + at(6, 40), `${said}, but nobody went back`);
        return;
      }
      case "night": {
        const one = nights.get(letter.night);
        if (text.includes("did not start"))
          return hold(one?.night == null && one?.due === true && letter.night === tonight(), said);
        if (text.includes("left a question")) return hold(one?.night?.question !== undefined, said);
        hold(one?.night != null && !["candidate", "nothing"].includes(one.night.state), said);
        if (text.includes("its run is"))
          hold(
            text.includes("its run is paused")
              ? one?.status === "paused"
              : hasEnded(one?.status ?? ""),
            `${said}, and its run is ${one?.status}`,
          );
        if (text.includes("was not ready by 10:00"))
          hold(one?.night?.state === "running" && nightIsOver(letter.night), said);
        return;
      }
      default:
        return;
    }
  };

  // One tick, with a kill before its `budget`th write.
  let budget = Infinity;
  let refusedNow = 0;
  let startedNow = false;
  let askedToStart = false;
  let endToldNow = false;
  let lastSent: { resent: number } | null = null;
  /** What GitHub was last asked to let go, once that is noted; and what it is asked in this tick. */
  let released: string | null = null;
  let releasing: string | null = null;
  /** The kill comes before the note of the first letter that T3 takes. */
  let killsAfterSend = false;
  const step = (name: string): void => {
    if (budget-- <= 0) {
      if (lastSent !== null) lastSent.resent++;
      count(lastSent === null ? "a kill" : "a kill between a letter and its note");
      throw KILL;
    }
    if (name !== "writeMorning") lastSent = null;
    log.push(`    ${name}`);
  };
  const io: Io = {
    writeInstall: (install) => {
      step("writeInstall");
      const { ended } = install ?? {};
      const noted =
        disk.install?.ended !== undefined && disk.install.build.commit === install?.build.commit;
      if (ended !== undefined && !noted) {
        hold(
          ended.at === clock || (result !== null && ended.at === result.at),
          `an end is noted at ${ended.at}, which is no time of its job's or this tick's`,
        );
        hold(
          ended.own !== "GitHub did not answer" || !inWindow(),
          "an install is given up between 06:40 and 10:00, as GitHub did not answer once",
        );
        lastEnd = Math.max(lastEnd, ended.at);
      }
      if (install !== null && install.tries > 0) {
        const n = numberOf(install.build.version);
        const fresh: Series = {
          attempts: 0,
          jobs: 0,
          cuts: 0,
          wentIn: false,
          final: null,
          from: running,
          moves,
          lost: [],
          calm: false,
          told: 0,
          resent: 0,
        };
        const was = disk.install;
        const old = series.get(n);
        // A first try, and not the same note written once more: another build, another moment, or a job
        // of the old one that ended since.
        const first =
          install.tries === 1 &&
          install.ended === undefined &&
          (was === null ||
            was.build.commit !== install.build.commit ||
            was.at !== install.at ||
            was.tries !== 1 ||
            old === undefined ||
            old.final !== null ||
            old.cuts > 0);
        if (first) series.set(n, fresh);
        const its = series.get(n) ?? fail(`an install of ${n} that never began is noted`);
        if (its === fresh || install.tries > (was?.tries ?? 0)) its.attempts++;
        if (install.ended !== undefined && disk.install?.ended === undefined)
          its.calm = !unfinished();
      }
      disk.install = install;
    },
    writeWord: (name, text) => {
      step(`writeWord ${name} ${text}`);
      if (name === "undone" && text !== disk.undone) {
        const n = Number(text.slice(1));
        const its = series.get(n);
        hold(
          its !== undefined && (its.final === "back" || its.final === "half" || its.attempts >= 3),
          `${text} is barred, though its installs were cut off ${its?.cuts} times in ${its?.attempts} starts and ended ${its?.final}`,
        );
        barred.add(n);
      }
      disk[name] = text;
    },
    writeMorning: (night, morning) => {
      step("writeMorning");
      if (releasing !== null) released = releasing;
      releasing = null;
      lastSent = null;
      if (unnoted !== null) unnoted.noted = true;
      unnoted = null;
      const was = disk.mornings[night]?.said ?? [];
      if (morning.said?.includes("night") === true && !was.includes("night")) {
        const its = nights.get(night)?.night;
        hold(toldNight.has(night), `${night} is noted as told, and T3 took no word of how it went`);
        hold(
          its?.question === undefined || toldQuestion.has(night),
          `${night} is noted as told, and T3 took its question nowhere`,
        );
        hold(
          (its?.notes ?? []).length === 0 || toldNotes.has(night),
          `${night} is noted as told, and T3 took its notes nowhere`,
        );
      }
      disk.mornings[night] = morning;
    },
    writeDown: (text) => {
      step(`writeDown ${text === null ? "null" : "…"}`);
      if (text === null)
        hold(
          refusedNow === 0 && disk.install?.ended === undefined,
          "t3-down went while something was owed",
        );
      else
        hold(
          text.split("\n")[0] === (disk.down?.split("\n")[0] ?? String(clock)),
          "the time in t3-down is not that of the tick that first wrote it",
        );
      disk.down = text;
    },
    drop: (commit) => {
      step(`drop ${commit}`);
      candidates.delete(Number(commit.slice(1)));
    },
    start: ({ build }) => {
      step(`start ${build.version}`);
      const n = numberOf(build.version);
      const its = series.get(n) ?? fail(`${n} starts with no note of it on the disk`);
      hold(!isQuiet(), `${n} starts in a quiet window`);
      hold(!barred.has(n), `${n} starts, though no night puts it in again`);
      hold(job === null, `${n} starts beside an installer`);
      hold(unfinished() || running !== n, `${n} starts, though it runs and nothing is half in`);
      // One more start is for an install that was cut off, or whose last start never came about.
      const again = its.final === null && (its.cuts > 0 || its.attempts - 1 > its.jobs);
      if (!again) {
        hold(inWindow(), `a first try of ${n} outside 06:40 to 10:00`);
        hold(
          running >= maxRan,
          `${n} starts, though the owner went back from ${maxRan} to ${running}`,
        );
        hold(
          candidates.get(n)?.pushed === true && githubUp,
          `${n} starts, and fork/main has it not`,
        );
      } else {
        hold(unfinished() || running >= maxRan, `${n} starts again, though the owner went back`);
        hold(
          unfinished() || inWindow() || isOver(),
          `${n} starts again between 22:00 and 06:40, with nothing half in`,
        );
      }
      count(its.attempts === 1 ? "a first start" : "a start again");
      askedToStart = true;
      if (refuses) return "the installer refused";
      job = { n, pid: pids++ };
      its.jobs++;
      startedNow = true;
      return null;
    },
    send: (letter, to) => {
      step(`send ${letter.kinds.join(",")} to ${to.thread ?? "a new thread"}`);
      hold(
        disk.down?.includes(plainOf(letter)) === true,
        "a letter is sent that t3-down did not say first",
      );
      const thread = to.thread === null ? undefined : threads.get(to.thread);
      if (to.thread !== null) {
        hold(thread?.shown === true, `a letter to ${to.thread}, which T3 does not show`);
        hold(thread?.archived === false, `a letter to ${to.thread}, which is archived`);
        hold(thread?.pending === false, `a letter to ${to.thread}, which waits for an answer`);
      }
      const asks = thread?.supervised ?? supervised;
      hold(!to.full || asks, "someone else's words for an agent that acts unasked");
      hold(
        thread === undefined || asks || !isForeign(letter) || !supervised,
        "a thread that was not made on Supervised gets someone else's words",
      );
      const title = titleOf(letter);
      const { text } = textOf(letter, to, extraOf(letter));
      tried.add(text);
      if (!t3up) {
        for (const one of open()) one.again ||= one.text === text && (one.idle || one.cut);
        refusedNow++;
        return { refused: "T3 does not answer" };
      }
      const lines = [...letter.install, ...(letter.went === null ? [] : [letter.went])];
      endToldNow ||= letter.end;
      // As morning.ts does: the thread, or one of this name, may hold the letter, which T3 took and did
      // not say so. The model's hash of a text is the text.
      const took = (id: string): boolean =>
        tookIt(to, text, { id, words: () => threads.get(id)?.taken.map((one) => one.text) ?? [] });
      const found =
        to.thread === null
          ? [to.own, ...threads.keys()].find(
              (id) =>
                id !== undefined && (id === to.own || threads.get(id)?.title === title) && took(id),
            )
          : took(to.thread)
            ? to.thread
            : undefined;
      if (found !== undefined) {
        count(
          to.thread !== null
            ? "a letter found in its thread"
            : found === to.own
              ? "a letter found in the night's thread, which waits"
              : "a thread found by its name",
        );
        // What the model knows of it: T3 holds these very words there, and no tick noted them yet. The
        // owner has them since T3 took them, and nothing more by this.
        const all = threads.get(found)?.taken.filter((one) => one.text === text) ?? [];
        hold(all.length > 0, `${found} is taken for a letter whose words T3 never took`);
        const its = all.find((one) => !one.noted);
        hold(
          its !== undefined,
          `${found} is taken for a letter, and took its words for an earlier one`,
        );
        unnoted = its ?? null;
        // The ceiling that FORK.md names, as the model saw it happen: these words were not due at a tick
        // since T3 took them, and T3 refused their next telling, or a kill cut that tick. This telling
        // is lost, and the model takes it as told.
        if (its !== undefined && ((its.idle && its.again) || its.cut)) {
          count("the ceiling: words taken unnoted stand for a later telling");
          has(letter.night, text);
        }
        return { thread: found, listed: to.full && letter.range != null, words: text };
      }
      for (const line of lines) {
        holdLine(letter, line.kind, line.text, line.tail, text);
        count(line.kind);
      }
      // The history that the gate is for: T3 took these words and no tick noted it, they were not due
      // at the next tick, and are due again while a job that breaks keeps `t3-down`.
      const left = [...threads.values()]
        .flatMap((one) => (one === thread || one.title === title ? one.taken : []))
        .find((one) => one.text === text && !one.noted);
      if (left !== undefined && downFound?.includes(BROKE) === true)
        count(`words that T3 took unnoted, ${left.late ? "late" : "before a kill"}, told anew`);
      if (letter.night !== tonight()) count("an earlier night");
      if (to.thread === null && disk.mornings[letter.night]?.thread !== undefined)
        count("a second thread");
      if (letter.end) {
        const install = disk.install ?? fail("an end is told with no install on the disk");
        const n = numberOf(install.build.version);
        if (install.ended === undefined) fail("an end is told that is not noted");
        const ends = ["in", "hand", "found", "back", "half", "left", "kept", "unknown"];
        const kind = letter.install.find((line) => ends.includes(line.kind))?.kind ?? "";
        const due = owed.get(n);
        // One that went back is told as that, or as not put right where someone's install is half in by now.
        const told = kind === "half" && due?.kind === "back" && unfinished() ? "back" : kind;
        // Where neither it nor what ran before it runs, nobody can tell, and the letter says no more.
        if (due !== undefined && kind !== "unknown")
          hold(due.kind === told, `${n} ended ${due.kind} and is told as ${kind}`);
        owed.delete(n);
        const its = series.get(n);
        if (kind === "hand") {
          const hand = handTold.get(n) ?? { told: 0, resent: 0 };
          handTold.set(n, hand);
          hand.told++;
          hold(hand.told <= 1 + hand.resent, `${n} by hand is told ${hand.told} times`);
          lastSent = hand;
        } else if (its !== undefined) {
          its.told++;
          hold(its.told <= 1 + its.resent, `the end of ${n} is told ${its.told} times`);
          const gone = letter.install.find((line) => line.kind === "gone")?.text ?? "";
          if (its.calm)
            for (const name of its.lost)
              hold(
                gone.includes(name),
                `${name} is gone since the install of ${n}, and nobody is told`,
              );
          lastSent = its;
        }
      }
      if (killsAfterSend) budget = 0;
      const id = to.thread ?? `t${threads.size + 1}`;
      if (to.thread === null)
        threads.set(id, {
          supervised,
          pending: false,
          shown: true,
          archived: false,
          title,
          taken: [],
        });
      const its = { text, late: mute, noted: false, idle: false, cut: false, again: false };
      threads.get(id)?.taken.push(its);
      has(letter.night, text);
      if (text.includes(QUESTION)) count("a question");
      if (text.includes(NOTE)) count("a note");
      if (mute) {
        refusedNow++;
        if (lastSent !== null) lastSent.resent++;
        lastSent = null;
        return { refused: "T3 did not answer in time" };
      }
      unnoted = its;
      return { thread: id, listed: to.full && letter.range != null, words: text };
    },
    release: (ours, proof) => {
      step(`release ${ours.join(",")} with ${proof}`);
      const over = oursOver();
      for (const one of ours)
        hold(over.includes(one), `the claim of ${one} is let go, and its night is not over`);
      hold(proof === "" || (proof === versionOf(running) && calm()), `${proof} proves nothing now`);
      // Once for a night and a version: a second time only where the note of the first was lost.
      const asked = `${ours.join(",")} with ${proof}`;
      hold(asked !== released, `GitHub is asked a second time to let go ${asked}`);
      if (!githubUp) return false;
      releasing = asked;
      if (claim !== null && ours.includes(claim.run)) count("a claim let go");
      if (claim !== null && ours.includes(claim.run))
        claim =
          claim.unproven === null || (proof !== "" && claim.unproven <= running)
            ? null
            : { ...claim, upgrading: false };
      return true;
    },
  };

  const doTick = (kill: number): void => {
    const was = { alive: job !== null, quiet: isQuiet(), down: disk.down };
    // The newest build that does not run yet, and whether anything speaks against it: then it is started.
    const [one = -1] = [...candidates]
      .filter(([n, { side }]) => (side || n > running) && commitOf(n) !== disk.undone)
      .map(([n]) => n)
      .toSorted((a, b) => b - a);
    const its = candidates.get(one);
    const mayGoIn =
      its !== undefined &&
      inWindow() &&
      calm() &&
      disk.install === null &&
      !(candidates.get(running)?.side === false) &&
      lastEnd < began() &&
      running >= maxRan &&
      githubUp &&
      its.pushed &&
      !its.side &&
      its.archive === "same";
    if (running < maxRan) backTick = clock;
    budget = kill;
    unnoted = null;
    downFound = disk.down;
    tried.clear();
    refusedNow = 0;
    startedNow = false;
    askedToStart = false;
    endToldNow = false;
    lastSent = null;
    releasing = null;
    const before = { ...disk, mornings: { ...disk.mornings } };
    const facts = factsOf();
    // What this tick has to send, for the words that a kill kept it from trying.
    const plan = decide(facts, before);
    const due = new Map(
      plan.letters.map((letter) => [
        textOf(letter, addressOf(facts, plan.state, letter), extraOf(letter)).text,
        plainOf(letter),
      ]),
    );
    let ended = true;
    try {
      tick(facts, before, io);
    } catch (error) {
      if (error !== KILL) throw error;
      ended = false;
      log.push("    killed");
    }
    for (const one of open()) {
      const plain = due.get(one.text);
      if (ended ? !tried.has(one.text) : plain === undefined) one[ended ? "idle" : "cut"] = true;
      // A kill after `t3-down` named them, before their telling: that telling is cut.
      else if (!ended && !tried.has(one.text) && plain !== undefined)
        one.again ||= one.idle && disk.down?.includes(plain) === true;
    }
    hold(
      disk.install?.ended === undefined || disk.down !== null,
      "an end is noted and not told, and t3-down says nothing",
    );
    // The job breaks: after the tick's own writes, or in them, where a kill would have come.
    const broke = breaks && (ended || chance(0.5));
    if (broke) {
      count(ended ? "a job that broke" : "a job that broke in its tick");
      disk.down = brokeNote(was.down ?? "", disk.down ?? "", clock, "Error: no lock");
      hold(
        was.down?.includes(BROKE) !== true || disk.down.split("\n")[0] === was.down.split("\n")[0],
        "a job that broke again lost the time of its first break",
      );
    }
    if (!ended) return;
    // A job that broke is no tick.
    if (!broke) disk.tickAt = clock;
    if (!broke && inWindow()) windowTick = clock;
    if (!unfinished()) toldHalf = false;
    if (mayGoIn) {
      count("a build that may go in");
      hold(askedToStart, `${one} may go in, and is not started`);
    }
    const [owes = ""] = (disk.down ?? "").replace(/^\d+\n/, "").split(BROKE);
    hold(
      refusedNow > 0 === (owes !== "") && broke === (disk.down?.includes(BROKE) === true),
      `t3-down is ${disk.down}, with ${refusedNow} letters refused`,
    );
    // While T3 takes no message, the file says it for the Board, whatever else it owes.
    const ours = toldCut === `${disk.install?.build.commit} ${tonight()}`;
    const half = unfinished() && !was.alive && !was.quiet && !startedNow;
    if (half && refusedNow > 0)
      hold(
        toldHalf || ours || HALF.test(owes) || CUT.test(owes),
        "T3 is half in, no installer works, and t3-down does not say so",
      );
    if (!t3up || refusedNow > 0) return;
    hold(disk.install?.ended === undefined, "T3 took messages, and an end is still not told");
    if (!was.alive)
      for (const [n, { kind, since }] of owed)
        hold(since >= clock, `${n} ended ${kind}, T3 takes messages, and nobody is told`);
    for (const [name, { night }] of nights)
      if (name < tonight() && night?.state === "held")
        hold(toldNight.has(name), `${name} was held back, and nobody is told`);
    // A question that came after its night was told is not in this: each night is told once.
    for (const [name, { night }] of nights)
      if (name < tonight() && night?.question !== undefined)
        hold(
          disk.mornings[name]?.said?.includes("night") === true,
          `${name} left a question, and nobody is told`,
        );
    // Each time it comes about, by what T3 took. An install that is open says it once a night; and the
    // letter of an end says it too.
    if (half) hold(toldHalf || ours, "T3 is half in, no installer works, and nobody was told");
    // A build that waits past the morning is told of, unless an install ended in this night.
    if (isOver() && calm() && disk.install === null && lastEnd < began() && !endToldNow)
      hold(
        candidates.size === 0 || toldWaits.has(tonight()),
        "a build waits since the morning, and nobody is told why",
      );
    if (claim !== null && githubUp && oursOver().includes(claim.run)) {
      hold(!claim.upgrading, `the night of ${claim.run} is over and holds its claim`);
      hold(
        // A tick that starts an install proves nothing, even where the installer refused.
        claim.unproven === null || !calm() || askedToStart || claim.unproven > running,
        `${claim.unproven} runs here and is still named as not proved`,
      );
    }
  };

  /** A repair of what is half in: it puts the build in (`surely`: always), or takes it out. */
  const putRight = (surely: boolean): void => {
    const n = run === null || run === FOREIGN || run === "" ? null : numberOf(run);
    const its = n === null ? undefined : series.get(n);
    if (n !== null && its !== undefined && (surely || chance(0.5))) {
      if (running !== n) previous = running;
      running = n;
      maxRan = Math.max(maxRan, n);
      // Its end was told, and its folder is there again: the repair is the hand that put it in.
      if (candidates.has(n) && !owed.has(n)) byHand.add(n);
      else its.wentIn = true;
    } else if (n !== null && its !== undefined && running === n && !its.wentIn) running = its.from;
    run = null;
    stopped = false;
    if (n !== null && owed.has(n))
      owed.set(n, { kind: running === n ? "found" : "back", since: clock });
    log.push(`  a repair: ${running} runs`);
    // Before a tick sees that, the owner may put in a build of their own, and an install of theirs is
    // cut off: an end that is owed is told as it is all the same. Or they go back to what ran before the
    // build: nothing on the disk names it then.
    if (n !== null && its !== undefined && owed.has(n) && running === n && chance(0.85)) {
      const then = pick(["", "another", "before", "before"] as const);
      if (then !== "") {
        previous = running;
        maxRan = running = next += 3;
        moves++;
      }
      if (then === "before") {
        [running, previous] = [its.from, running];
        moves++;
        log.push(`  and the owner puts in ${previous}, then ${running} once more`);
        count("an end that is owed, its build ran, and what ran before it runs again");
        return;
      }
      stopped = true;
      log.push(`  and an install by hand is cut off: ${running} runs`);
      count("an end that is owed, its build put in, and another install half in");
    }
  };
  /** An installer's job ends, in one of the ways it can. */
  const endJob = (): void => {
    if (job === null) return;
    const { n, pid } = job;
    const its = series.get(n) ?? fail("a job without a series");
    job = null;
    const was = running;
    const lose = (): void => {
      const name = pick(names);
      if (!chance(0.3) || names.length < 2) return;
      names = names.filter((one) => one !== name);
      its.lost.push(name);
    };
    const write = (outcome: Result["outcome"], more: Partial<Result> = {}): void => {
      result = {
        outcome,
        reason: "it said so",
        to: versionOf(n),
        at: clock,
        pid,
        touched: true,
        notes: [],
        ...more,
      };
    };
    const goIn = (): void => {
      if (running !== n) previous = running;
      running = n;
      maxRan = Math.max(maxRan, n);
      its.wentIn = true;
      run = null;
      stopped = false;
    };
    const half = (): void => {
      its.wentIn = false;
      run = versionOf(n);
      if (chance(0.5)) running = n;
      else if (running === n) running = its.from;
    };
    const way = pick(["in", "in", "in", "back", "idle", "half", "kill", "kill", "term", "term"]);
    log.push(`  the job of ${n} ends: ${way}`);
    // One that finds T3 half in puts that right first, or fails at it.
    const stuck = unfinished();
    switch (way) {
      case "in":
        goIn();
        lose();
        write("SUCCESS", { reason: `installed ${versionOf(n)}; our screens show` });
        its.final = "in";
        owed.set(n, { kind: "in", since: clock });
        return;
      case "back":
      case "idle":
        if (stuck || way === "back") {
          if (stuck && chance(0.5)) {
            half();
            write("FAILED");
            its.final = "half";
            owed.set(n, { kind: "half", since: clock });
          } else {
            run = null;
            stopped = false;
            if (running === n && !its.wentIn) running = its.from;
            lose();
            write("FAILED");
            its.final = running === n ? "in" : "back";
            owed.set(n, { kind: running === n ? "found" : "back", since: clock });
          }
          if (its.final !== "in") barred.add(n);
          return;
        }
        write("FAILED", { reason: "T3 was in use", touched: false });
        its.final = its.wentIn ? "in" : "idle";
        return;
      case "half":
        half();
        write("FAILED");
        its.final = "half";
        barred.add(n);
        owed.set(n, { kind: "half", since: clock });
        // At times a repair finishes it before a tick notes that end.
        if (chance(0.3)) putRight(true);
        return;
      case "kill": {
        its.cuts++;
        const point = pick(["nothing", "began", "middle", "end"]);
        if (point === "nothing") return;
        write("RUNNING", { reason: "" });
        if (point === "middle") {
          half();
          lose();
        } else if (point === "end") goIn();
        return;
      }
      default:
        its.cuts++;
        write("FAILED", { reason: "stopped before it finished", signal: "TERM" });
        if (chance(0.3)) half();
        else if (stuck) {
          run = null;
          stopped = false;
          if (running === n && !its.wentIn) running = was === n ? its.from : was;
        }
    }
  };

  const hour = (): string =>
    `${nightAt(clock)} ${String(Math.floor(minute() / 3600)).padStart(2, "0")}:${String(Math.floor((minute() % 3600) / 60)).padStart(2, "0")}`;
  const events: ReadonlyArray<readonly [number, () => void]> = [
    [34, () => doTick(Infinity)],
    [5, () => doTick(Math.floor(random() * 9))],
    [
      2,
      () => {
        killsAfterSend = true;
        doTick(Infinity);
        killsAfterSend = false;
      },
    ],
    [
      12,
      () => {
        clock += pick([600, 600, 600, 600, 600, 600, 1200, 3600, 3 * 3600, 9 * 3600, 26 * 3600]);
        log.push(`  ${hour()}`);
      },
    ],
    [
      5,
      () => {
        // To the next morning, or to the end of the day.
        const to = chance(0.8) ? at(6, 40) + pick([0, 0, 600, 3600]) : at(21, 50);
        clock += ((to - minute() + DAY - 1) % DAY) + 1;
        log.push(`  ${hour()}`);
      },
    ],
    [10, endJob],
    [
      6,
      () => {
        // A night leaves a build, newer than all or, now and then, older than what runs, or off its line.
        const older =
          chance(0.12) && running > 0 && !candidates.has(running - 1) && !series.has(running - 1);
        // Or the one that no night puts in again: its folder is there once more.
        const undone = Number(disk.undone.slice(1));
        // Only the newest: `undone` names one build, and no night goes back behind a newer one.
        const again = chance(0.15) && disk.undone !== "" && undone > maxRan && undone === next;
        const n = again ? undone : older ? running - 1 : (next += 3);
        candidates.set(n, {
          pushed: chance(0.9),
          archive: chance(0.97) ? "same" : "gone",
          side: !older && chance(0.05),
        });
        nights.set(tonight(), {
          night: {
            state: "candidate",
            step: "candidate",
            run: `r${++runs}`,
            ...(chance(0.15) ? { question: "Which pins stay?" } : {}),
          },
          status: "completed",
          due: true,
        });
        log.push(`  a night leaves ${n}`);
      },
    ],
    [
      1,
      () => {
        // The owner installs by hand: a build that waits, or one of their own.
        if (!calm()) return;
        const waits = [...candidates.keys()].filter(
          (n) => n > maxRan && candidates.get(n)?.side === false,
        );
        const n = waits.length > 0 && chance(0.6) ? pick(waits) : (next += 3);
        if (candidates.has(n)) byHand.add(n);
        if (owed.has(n)) owed.set(n, { kind: "found", since: clock });
        previous = running;
        running = n;
        maxRan = Math.max(maxRan, n);
        moves++;
        log.push(`  the owner installs ${n}`);
        // And another of their own right after it: what ran two builds ago is nowhere then.
        if (!chance(0.3)) return;
        previous = running;
        maxRan = running = next += 3;
        log.push(`  the owner installs ${running}`);
      },
    ],
    [
      2,
      () => {
        // The owner goes back to the build before, or forward to it again.
        if (!calm() || previous === null) return;
        [running, previous] = [previous, running];
        moves++;
        log.push(`  the owner goes to ${running}`);
      },
    ],
    [
      4,
      () => {
        // What is off comes right again, more often than something goes off.
        const what = pick([
          "all",
          "all",
          "all",
          "t3",
          "t3",
          "mute",
          "breaks",
          "github",
          "refuses",
          "refuses",
          "supervised",
          "land",
        ] as const);
        if (what === "all") {
          [t3up, githubUp, refuses, supervised, land, mute, breaks] = [
            true,
            true,
            false,
            true,
            true,
            false,
            false,
          ];
          for (const one of candidates.values()) one.pushed = true;
        } else if (what === "t3") t3up = !t3up;
        else if (what === "mute") mute = !mute;
        else if (what === "breaks") breaks = !breaks;
        else if (what === "github") githubUp = !githubUp;
        else if (what === "refuses") refuses = !refuses;
        else if (what === "supervised") supervised = !supervised;
        else land = !land;
        log.push(
          `  ${what}: T3 ${t3up}, mute ${mute}, the job breaks ${breaks}, GitHub ${githubUp}, installer refuses ${refuses}, Supervised ${supervised}, land ${land}`,
        );
      },
    ],
    [
      3,
      () => {
        const thread = pick([...threads.values()]);
        const what = pick(["pending", "shown", "supervised", "archived"] as const);
        if (threads.size > 0) thread[what] = !thread[what];
      },
    ],
    [
      6,
      () => {
        // A night of now: none, one that runs, was held back, or found nothing; and its run in T3.
        const name = tonight();
        const was = nights.get(name);
        // One that is over goes on now and then, as on the owner's answer, and a tick sees it run.
        const goesOn = was?.night != null && nightIsOver(name);
        if (goesOn && (isOver() || chance(0.85))) return;
        const state = goesOn
          ? "running"
          : pick(["running", "running", "held", "nothing", null] as const);
        const night: Night | null =
          state === null && was?.night == null
            ? null
            : {
                state: state ?? "running",
                step: pick(["gate", "build", "land"]),
                run: was?.night?.run ?? `r${++runs}`,
                ...(state === "held" && chance(0.7) ? { why: "two tests are red" } : {}),
                // A night that found nothing can leave a question as well as one that was held back.
                ...((state === "held" || state === "nothing") && chance(0.4)
                  ? { question: "Which pins stay?" }
                  : {}),
                ...(state === "held" && chance(0.2) ? { notes: ["A note of the night."] } : {}),
              };
        const status = goesOn
          ? "running"
          : pick(["running", "running", "waiting", "paused", "cancelled"]);
        if (status === "paused" && night?.state === "running") count("a run that is paused");
        nights.set(name, { night, status, due: was?.due ?? chance(0.7) });
        // It takes the claim, and may name what it pushes.
        if (night?.state === "running" && (claim === null || chance(0.3)) && !nightIsOver(name))
          claim = { run: night.run, upgrading: true, unproven: chance(0.5) ? (next += 3) : null };
        log.push(`  the night ${name}: ${night?.state}, claim ${claim?.run}`);
        // It may take the claim again, and is asked to let it go again when it is over.
        if (goesOn) released = null;
        if (goesOn) doTick(Infinity);
      },
    ],
    [
      1,
      () => {
        if (claim === null) claim = { run: "the other Mac", upgrading: true, unproven: null };
      },
    ],
    [
      2,
      () => {
        // The history that the gate of `addressOf` is for, while the job breaks at every tick: an install
        // is cut and T3 takes the word of it late, or a kill follows; it is put right; it is cut again.
        if (job !== null || unfinished() || disk.install !== null) return;
        const was = { mute, breaks };
        const late = chance(0.5);
        log.push(`  cut, told ${late ? "late" : "before a kill"}, put right and cut again`);
        breaks = true;
        stopped = true;
        mute ||= late;
        killsAfterSend = !late;
        doTick(Infinity);
        killsAfterSend = false;
        ({ mute } = was);
        stopped = false;
        doTick(Infinity);
        stopped = true;
        doTick(Infinity);
        ({ breaks } = was);
      },
    ],
    [
      1,
      () => {
        // The night's own thread takes the word of a cut install late, and its agent then asks something.
        const own = threads.get(disk.mornings[tonight()]?.thread ?? "");
        if (job !== null || unfinished() || disk.install !== null || own === undefined) return;
        const was = mute;
        log.push("  cut, told late in the night's thread, which then waits");
        own.pending = false;
        stopped = true;
        mute = true;
        doTick(Infinity);
        mute = was;
        own.pending = true;
        doTick(Infinity);
      },
    ],
    [
      1,
      () => {
        // The ceiling that FORK.md names: T3 takes the word of a cut install late, it is put right, and
        // when it is cut again T3 refuses the word of that once.
        if (job !== null || unfinished() || disk.install !== null) return;
        const was = { mute, t3up };
        log.push("  cut, told late, put right, cut again and refused");
        stopped = true;
        mute = true;
        doTick(Infinity);
        ({ mute } = was);
        stopped = false;
        doTick(Infinity);
        stopped = true;
        t3up = false;
        doTick(Infinity);
        ({ t3up } = was);
        doTick(Infinity);
      },
    ],
    [
      4,
      () => {
        // Someone's own install is cut off, or put right: often, as that is what is told each time anew.
        if (job !== null) return;
        // With no install open, or one whose end is noted and not told yet.
        const settled = disk.install === null || disk.install.ended !== undefined;
        if (!unfinished() && settled && chance(0.6)) {
          if (chance(0.5)) stopped = true;
          else run = chance(0.5) ? FOREIGN : "";
          log.push(`  an install by hand is cut off: run ${run}, stopped ${stopped}`);
        } else if (unfinished()) putRight(false);
      },
    ],
  ];
  const total = events.reduce((sum, [weight]) => sum + weight, 0);
  for (let n = 0; n < steps; n++) {
    let at_ = random() * total;
    const [, event] =
      events.find(([weight]) => (at_ -= weight) < 0) ?? events[0] ?? fail("no event");
    log.push(
      `${n}: ${nightAt(clock)} ${Math.floor(minute() / 3600)}:${String(Math.floor((minute() % 3600) / 60)).padStart(2, "0")}`,
    );
    event();
  }
};

/**
 * The seeds of `<from>-<to>`. A range that names no seed is an error. So is one of more than 1000: it
 * would not end in the time that a test has, and no test here has a clock or a time of its own.
 */
const seedsOf = (range: string): number[] => {
  const [from = Number.NaN, to = Number.NaN] = range.split("-").map(Number);
  const names = Number.isInteger(from) && from > 0 && Number.isInteger(to) && to >= from;
  if (!names || to - from >= 1000) throw new Error(`MORNING_WALK_SEEDS=${range}: 1 to 1000 seeds`);
  return Array.from({ length: to - from + 1 }, (_, at) => from + at);
};

it("reads a range of seeds, and refuses one that names none or more than 1000", () => {
  for (const wrong of ["600-1", "a-b", "", "5", "0-5", "1-1001", "1.5-3"])
    expect(() => seedsOf(wrong), wrong).toThrow(`MORNING_WALK_SEEDS=${wrong}: 1 to 1000 seeds`);
  expect(seedsOf("3-5")).toEqual([3, 4, 5]);
  expect(seedsOf("7-7")).toEqual([7]);
  expect(seedsOf("1-1000")).toHaveLength(1000);
});

it("holds its rules over long histories of ticks, kills, installers, an owner and a T3 that does not answer", () => {
  const only = process.env["MORNING_WALK_SEED"];
  const range = process.env["MORNING_WALK_SEEDS"];
  // MORNING_WALK_SEEDS=<from>-<to>: those seeds, every red one by its first line, and how many were walked.
  if (range !== undefined) {
    const red: string[] = [];
    let ran = 0;
    for (const seed of seedsOf(range)) {
      try {
        walk(seed, STEPS);
      } catch (error) {
        red.push(String(error).split("\n")[0] ?? "");
      }
      ran += 1;
    }
    process.stdout.write(`seeds ${range}: ${ran} ran, ${red.length} red\n`);
    expect(red).toEqual([]);
    return;
  }
  const seeds =
    only === undefined ? Array.from({ length: SEEDS }, (_, seed) => seed + 1) : [Number(only)];
  for (const seed of seeds) walk(seed, STEPS);
  if (only !== undefined) return;
  const ends = ["in", "hand", "found", "back", "half", "left", "kept", "gone"];
  const stands = ["cut", "stuck", "unfinished", "go", "waits", "night"];
  const more = ["an earlier night", "a second thread", "a first start", "a start again", "a kill"];
  more.push("a thread found by its name", "a build that may go in");
  more.push("a question", "a note", "a run that is paused", "a letter found in its thread");
  more.push("a job that broke", "a job that broke in its tick");
  more.push("a letter found in the night's thread, which waits", "unknown");
  more.push("an end that is owed, its build put in, and another install half in");
  more.push("an end that is owed, its build ran, and what ran before it runs again");
  more.push("words that T3 took unnoted, late, told anew");
  more.push("words that T3 took unnoted, before a kill, told anew");
  more.push("the ceiling: words taken unnoted stand for a later telling");
  if (process.env["MORNING_WALK_SEEN"] !== undefined)
    process.stdout.write(`${JSON.stringify(Object.fromEntries(seen), null, 1)}\n`);
  const kinds = ends.concat(stands, more, "a kill between a letter and its note", "a claim let go");
  expect(kinds.filter((kind) => (seen.get(kind) ?? 0) < 10)).toEqual([]);
});
