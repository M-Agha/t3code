// oxlint-disable effecttsgo/global-date -- A one-shot fork tool; a time is told as the owner's clock shows it.
// What the morning half of the overnight run decides (FORK.md, "The overnight run"). morning.ts gathers the
// facts of one tick and carries out what `tick` asks of it. Nothing here reads a file, a clock or a
// process, so that morningWalk.test.ts can run years of mornings against a model of the Mac.
import type { Candidate, Night } from "./nights.ts";

/** auto-install.sh's `result.json`. */
export interface Result {
  readonly outcome: "RUNNING" | "SUCCESS" | "FAILED";
  readonly reason: string;
  readonly to: string;
  readonly at: number;
  readonly pid?: number;
  readonly touched: boolean;
  readonly notes: ReadonlyArray<string>;
  /** What ended the job early: its FAILED says nothing of the build. */
  readonly signal?: string;
}
/** A name that an install must keep; a sign-in only until it runs out by itself. */
export interface Kept {
  readonly name: string;
  readonly until?: string;
}
/**
 * How an install ended. `in`, `hand`: the build runs. `found`: its installer did not finish it, and the
 * build ran after that; no result says by whom. `back`: it failed and all was put back. `half`: it failed and T3 was not
 * put right. `left`: it was cut off, and two more tries did not put it in. `kept`: it was cut off and not
 * tried again, or tried in vain; the build waits on.
 */
export interface Ended {
  readonly kind: "in" | "hand" | "found" | "back" | "half" | "left" | "kept";
  /** When: the night that it is in tries no other build. */
  readonly at: number;
  /** Why, in this script's words, and in the installer's. */
  readonly own?: string;
  readonly said?: string;
  readonly notes?: ReadonlyArray<string>;
  readonly gone: ReadonlyArray<string>;
}
/**
 * `install.json`, beside the nights' folders: the install that is open. It is written before the first
 * start, outlives the night, restarts and go-backs, and goes once its end is settled and told.
 */
export interface Install {
  readonly build: Candidate;
  /** What ran before its first start, and what `previous` named then. */
  readonly from: {
    readonly version: string;
    readonly commit?: string | undefined;
    readonly previous?: string;
  };
  /** The names of that moment, which a restart must not write over. */
  readonly kept: ReadonlyArray<Kept>;
  /** How often it was started, and when last. */
  readonly tries: number;
  readonly at: number;
  /** The installer's result that lay there at that start, and so is not its own. */
  readonly old: { readonly pid?: number | undefined; readonly at: number } | null;
  /** What the installer said when it did not start again, and the file that holds it. */
  readonly stuck?: Why | undefined;
  readonly ended?: Ended;
}
/** A reason: in this script's own words, or in someone else's, which `file` holds. */
export interface Why {
  readonly own?: string;
  readonly more?: string;
  readonly file?: string;
  /** The build that it is the reason of, by its commit. */
  readonly build?: string;
}
/** `morning.json`: what a night's report needs. */
export interface Morning {
  /**
   * The thread of this night where the first half looks for the owner's answer: the one that took its
   * question, and until then the first that was made for it.
   */
  readonly thread?: string;
  /** What was told of this night, by kind: each once. */
  readonly said?: ReadonlyArray<string>;
  /** Each telling that was noted: its thread, and the hash of its words. */
  readonly took?: ReadonlyArray<Took>;
  /** Why nothing was put in so far. */
  readonly why?: Why | undefined;
  /** An install ended in this night. */
  readonly ended?: boolean;
  /** The version that ran when the claim between the Macs was let go; "": an install was going on. */
  readonly released?: string | undefined;
  /** The short version that a thread's agent was asked for. */
  readonly asked?:
    | {
        readonly thread: string;
        readonly times: number;
        readonly at: number;
        readonly from: string;
        readonly to: string;
        /** The hash of the letter that asked. */
        readonly words: string;
      }
    | undefined;
}
export interface Took {
  readonly thread: string;
  readonly words: string;
}
/** All that the ticks keep: `install.json`, the files `last`, `undone` and `told`, and each night's `morning.json`. */
export interface State {
  readonly install: Install | null;
  /** The newest version that ran here: one that runs older than it was gone back to. */
  readonly last: string;
  /** The commit of the last build that no night puts in again. */
  readonly undone: string;
  /** The commit whose list the owner got last, or from which one is owed. */
  readonly told: string;
  readonly mornings: Readonly<Record<string, Morning>>;
}

/** A build that waits, with what git, GitHub and its archive say of it. */
export interface Waiting extends Candidate {
  /** fork/main on GitHub has it. */
  readonly pushed: boolean;
  /** It has what runs, and what runs has it. */
  readonly hasRunning: boolean;
  readonly inRunning: boolean;
  readonly archive: "same" | "other" | "gone";
}
/** A thread as T3 shows it now. */
export interface ThreadFacts {
  /** Its agent asks before it acts. */
  readonly supervised: boolean;
  /** It waits for an answer, which a message would be taken for. */
  readonly pending: boolean;
}
export interface NightFacts {
  readonly name: string;
  /** The night that the clock is in; every other one is over. */
  readonly current: boolean;
  readonly due: boolean;
  readonly night: Night | null;
  /** How T3 names the state of its run; "": T3 does not say. */
  readonly runStatus: string;
  /**
   * Its run has an end in T3. One that is paused has none: T3 goes on with it by itself up to three times,
   * and then it waits for a person. Nor has one that T3 does not show.
   */
  readonly runEnded: boolean;
  /** fork/main on GitHub has the night's merge. */
  readonly moved: boolean;
  /** Why a night can not have started. */
  readonly off: ReadonlyArray<string>;
  /** Its thread; null: it has none, or T3 does not show it. */
  readonly thread: ThreadFacts | null;
}
/** One tick's look at the Mac. morning.ts reads what costs something only when it is asked for. */
export interface Facts {
  readonly now: number;
  /** 22:00, at which the night of now began. */
  readonly began: number;
  /** No heavy start; from 06:40 to 10:00; from 10:00 to 22:00. */
  readonly quiet: boolean;
  readonly window: boolean;
  readonly over: boolean;
  /** 06:40 and 10:00 of this day. */
  readonly opens: number;
  readonly closes: number;
  /** The tick before this one. */
  readonly lastTick: number | null;
  /** `t3-down` as this tick found it: the time of the tick that first wrote it, then what was owed; "": none. */
  readonly down: string;
  readonly land: boolean;
  /** An installer waits or works. */
  readonly alive: boolean;
  readonly result: Result | null;
  /** The version of an install that was not finished; "": nothing names it. */
  readonly run: string | null;
  readonly stopped: boolean;
  readonly running: string;
  readonly runningCommit: string | undefined;
  /** What the installer keeps as the build before the one that runs. */
  readonly previous: string;
  readonly previousCommit: string | undefined;
  /** The newest last. */
  readonly candidates: ReadonlyArray<Waiting>;
  /** GitHub told where fork/main is. */
  readonly fetched: boolean;
  /** What a start would note now, and the names that are there now. */
  readonly kept: ReadonlyArray<Kept>;
  readonly names: ReadonlyArray<string>;
  /** The project of the nights' clone makes threads whose agent asks before it acts. */
  readonly supervised: boolean;
  /** The night of now first, then the earlier ones that have a `night.json`, the newest first. */
  readonly nights: ReadonlyArray<NightFacts>;
}

/**
 * A sentence. `text` is this script's own. `more` is someone else's (an installer's, an agent's,
 * upstream's): it goes only to a thread whose agent asks before it acts, and `file` holds it for the owner.
 */
export interface Line {
  readonly kind: string;
  readonly text: string;
  readonly more?: string | undefined;
  readonly file?: string | undefined;
  /** Whole sentences of this script's, after it. */
  readonly tail?: string | undefined;
}
/** The commits to list. `advance`: the owner then has the list up to `to`. */
export interface Range {
  readonly from: string;
  readonly to: string;
  readonly heading: boolean;
  readonly advance: boolean;
}
/** One message to the owner, in a night's thread. */
export interface Letter {
  readonly night: string;
  /** What it tells of that night, for `said`. */
  readonly kinds: ReadonlyArray<string>;
  /** How the install stands or ended, and how the night went. */
  readonly install: ReadonlyArray<Line>;
  readonly went: Line | null;
  /** The night's own notes and question: an agent's words. */
  readonly notes: ReadonlyArray<string>;
  readonly question?: string | undefined;
  /** null: what ran before is not known. */
  readonly range?: Range | null | undefined;
  /** It tells how the open install ended. */
  readonly end: boolean;
}
/** Where a letter goes: a thread, or a new one, and whether it may hold someone else's words. */
export interface Address {
  readonly thread: string | null;
  readonly full: boolean;
  /**
   * The tellings of its night that were noted; null: `t3-down`, as this tick found it, did not name the
   * letter, so T3 is not asked whether it took it.
   */
  readonly took: ReadonlyArray<Took> | null;
  /** For a new thread: the night's own, which T3 shows, where the letter is looked for first. */
  readonly own?: string | undefined;
}
export interface Start {
  readonly build: Candidate;
  readonly until: number;
}
export interface Plan {
  readonly state: State;
  readonly start: Start | null;
  /** The candidates that are none any more. */
  readonly drops: ReadonlyArray<string>;
  readonly letters: ReadonlyArray<Letter>;
  /**
   * The runs of the nights that are over, whose claim is to end, the night that notes it, and the version
   * that proves what they pushed; "": none does, as an install is going on.
   */
  readonly release: {
    readonly ours: ReadonlyArray<string>;
    readonly night: string;
    readonly proof: string;
  } | null;
}

export const RESULT_FILE = "~/.t3/fork-install/result.json";
export const nightFile = (name: string): string => `~/.t3/fork-night/${name}/night.json`;
const REPAIR = "When no agent works, run: ~/repos/t3code/scripts/fork/official.sh repair";

/** The Nightly's number and the build's stamp, as nights.ts orders versions. */
const numbersOf = (version: string): [number, number] => {
  const [, nightly, stamp] = /\.(\d+)\.(\d+)$/.exec(version) ?? [];
  return [Number(nightly), Number(stamp)];
};
const isOlder = (one: string, other: string): boolean => {
  const [[nightly, stamp], [than, its]] = [numbersOf(one), numbersOf(other)];
  return nightly < than || (nightly === than && stamp < its);
};
const newest = (...versions: string[]): string =>
  versions
    .filter((version) => !Number.isNaN(numbersOf(version)[0]))
    .reduce((one, other) => (one === "" || isOlder(one, other) ? other : one), "");
const buildOf = (version: string): string =>
  Number.isNaN(numbersOf(version)[0])
    ? "a build that nothing names"
    : `build ${numbersOf(version)[0]}`;
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const timeOf = (at: number): string => new Date(at * 1000).toLocaleTimeString("sv-SE").slice(0, 5);

const NO_ANSWER = "GitHub did not answer";
/** Why the build may not go in; null: it may. */
const refusal = (facts: Facts, state: State, one: Waiting): string | null => {
  const { running } = facts;
  if (state.last !== "" && isOlder(running, state.last))
    return `you went back to ${buildOf(running)}, so no night puts anything in until you install a newer one by hand`;
  if (facts.runningCommit === undefined)
    return `no clone noted the commit that ${running} was built from`;
  if (!facts.fetched) return NO_ANSWER;
  if (!one.pushed) return "fork/main on GitHub does not have it";
  if (!one.hasRunning) return `it lacks changes that ${buildOf(running)} has`;
  if (one.archive === "gone") return "its archive is not there";
  return one.archive === "same" ? null : "its archive is not the one that was tried";
};

/** The names that the install was to keep and that are gone; a sign-in that ran out by itself is none. */
const goneOf = (facts: Facts, open: Install): string[] => {
  const moment = new Date(facts.now * 1000).toISOString();
  return open.kept
    .filter(({ name, until }) => (until ?? "9") > moment && !facts.names.includes(name))
    .map(({ name }) => name);
};

/** What became of the install that is open: its end, nothing yet, or that it must be started again. */
const settle = (
  facts: Facts,
  open: Install,
): { install: Install | null; why?: Why; again?: boolean } => {
  const { result, run, stopped, running } = facts;
  const { build } = open;
  // Any result but the one that lay there at the start is this start's: no clock is asked.
  const its =
    result !== null &&
    result.to === build.version &&
    !(result.pid === open.old?.pid && result.at === open.old?.at)
      ? result
      : null;
  const unfinished = run !== null || stopped;
  const end = (kind: Ended["kind"], said?: string, own?: string): { install: Install } => ({
    install: {
      ...open,
      ended: {
        kind,
        at: its?.at ?? facts.now,
        // With T3 half in, its database may be one that nobody can read.
        gone: unfinished ? [] : goneOf(facts, open),
        ...(said === undefined ? {} : { said }),
        ...(own === undefined ? {} : { own }),
        ...(its === null || its.notes.length === 0 ? {} : { notes: its.notes }),
      },
    },
  });
  // Killed, or ended by a logout or a restart: that says nothing of the build. A start after the first
  // that left no word was killed too, or never came about. One that says SUCCESS put it in all the same.
  const cut =
    its === null
      ? open.tries > 1 || run === build.version
      : its.outcome === "RUNNING" || (its.outcome === "FAILED" && its.signal !== undefined);
  if (cut) {
    // It went in, as late as its job was cut, and runs, or ran until the owner put in another build:
    // nothing is started over that. A job would stop T3 and put the same build in once more.
    if (!unfinished && (running === build.version || facts.previous === build.version))
      return end("found");
    // A start waits up to three hours for the agents. With nothing half in, none comes from 22:00 to
    // 06:40, so that none reaches a quiet window.
    if (facts.quiet || (!unfinished && !facts.window && !facts.over)) return { install: open };
    const there = facts.candidates.find(({ commit }) => commit === build.commit);
    if (open.tries >= 3) return end("left");
    if (there === undefined) return end("kept", undefined, "the folder of the build is gone");
    if (run !== null && run !== build.version)
      return end("kept", undefined, `an install of ${buildOf(run)} is unfinished`);
    return { install: open, again: true };
  }
  if (its === null)
    return {
      install: null,
      why: { own: "its installer ended before it began", build: build.commit },
    };
  const quiet = its.outcome === "SUCCESS" && its.reason.endsWith("our screens show");
  if (its.outcome === "SUCCESS") return end("in", quiet ? undefined : its.reason);
  // Its job failed, and the build runs: one that changed nothing left it to a hand; else a repair or a job
  // before this one put it in.
  if (!unfinished && running === build.version)
    return its.touched || open.tries > 1 ? end("found", its.reason) : end("hand");
  // It ran, and the owner put in another build since.
  if (!unfinished && facts.previous === build.version) return end("found", its.reason);
  // A first job that changed nothing says only why it did not begin: what is half in is not its own.
  if (!its.touched && open.tries === 1)
    return { install: null, why: { more: its.reason, file: RESULT_FILE, build: build.commit } };
  // One that ended so could not put T3 right, nor would the next.
  if (unfinished) return end("half", its.reason);
  return end(its.touched ? "back" : "kept", its.reason);
};

/** Whether a night is over, for the claim: it holds nothing back any more. */
const isOver = (facts: Facts, one: NightFacts): boolean =>
  !one.current ||
  facts.over ||
  (one.night !== null && (one.night.state !== "running" || one.runEnded));

/** The line of an install that is half in while no installer works. */
const halfLine = (facts: Facts): Line => ({
  kind: "unfinished",
  text: `An install${facts.run ? ` of ${facts.run}` : ""} is unfinished, and no night puts that right`,
  tail: REPAIR,
});
/** How the install stands, as a line of a night's letter; null: nothing to tell; undefined: not known yet. */
const standing = (
  facts: Facts,
  state: State,
  waiting: ReadonlyArray<Waiting>,
): Line | null | undefined => {
  const { install } = state;
  const unfinished = facts.run !== null || facts.stopped;
  const tonight = facts.nights[0]?.name ?? "";
  if (install !== null) {
    const name = capital(buildOf(install.build.version));
    if (install.tries < 2 || !(facts.over || unfinished)) return undefined;
    return install.stuck === undefined
      ? {
          kind: "cut",
          text: `${name} was cut off on its way in; that is put right as soon as no agent works`,
        }
      : {
          kind: "stuck",
          text: `${name} was cut off on its way in, and its installer did not start again`,
          ...install.stuck,
        };
  }
  if (unfinished) return facts.alive ? undefined : halfLine(facts);
  if (state.mornings[tonight]?.ended === true) return null;
  const one = waiting.at(-1);
  if (one === undefined) return null;
  const name = capital(buildOf(one.version));
  if (!facts.land && facts.fetched && !one.pushed)
    return { kind: "go", text: `${name} is ready, say go: fork/main is not pushed yet` };
  if (!facts.over) return undefined;
  const { own, more, file } = state.mornings[tonight]?.why ?? {};
  return {
    kind: "waits",
    text: `${name} is ready and waits for tomorrow${own === undefined ? "" : `: ${own}`}`,
    more,
    file,
  };
};
/** How a night went; null: nothing to tell; undefined: not known yet. */
const wentOf = (facts: Facts, one: NightFacts): Line | null | undefined => {
  const name = one.current ? "Last night" : `The night of ${one.name}`;
  if (one.night === null) {
    if (!one.current || !one.due) return null;
    if (!facts.over) return undefined;
    return {
      kind: "night",
      text: `${name} did not start: ${one.off.join(", ") || "workflows are on and its file is there, so its list of runs may say why"}`,
    };
  }
  const { state, why } = one.night;
  if (state === "candidate" || state === "nothing") return null;
  // A step is a word of the first half's own; anything else was not written by it.
  const step = /^[a-z-]+$/.test(one.night.step) ? one.night.step : "a step";
  const tail = one.moved
    ? "fork/main has it all the same, and the next night builds it."
    : undefined;
  if (state === "held")
    return why === undefined
      ? { kind: "night", text: `${name} stopped at ${step}: no reason noted`, tail }
      : {
          kind: "night",
          text: `${name} stopped at ${step}`,
          more: why,
          file: nightFile(one.name),
          tail,
        };
  if (one.runEnded)
    return {
      kind: "night",
      text: `${name} stopped at ${step}: its run is ${/^[a-z_-]+$/.test(one.runStatus) ? one.runStatus : "over"}`,
      tail,
    };
  return !one.current || facts.over
    ? {
        kind: "night",
        text: `${name} was not ready by 10:00, at ${step}${one.runStatus === "paused" ? ": its run is paused" : ""}`,
        tail,
      }
    : undefined;
};
/**
 * How an end is told now. One that did not put its build in is never told so where the build runs, or
 * `previous` shows that it ran: it went in. Where neither it nor what ran before it runs, or `previous`
 * names an install since its first start, nobody here knows. While its own install is half in, as noted.
 */
const toldAs = (
  facts: Facts,
  { build, from, ended }: Install & { ended: Ended },
): Ended["kind"] | "unknown" => {
  const { kind } = ended;
  if (kind === "in" || kind === "hand" || kind === "found") return kind;
  if (facts.run !== build.version) {
    if (facts.running === build.version || facts.previous === build.version) return "found";
    // An installer writes `previous` only once its new server answered: a change is an install since.
    if (facts.running !== from.version || facts.previous !== from.previous) return "unknown";
  }
  // As it is now: T3 may have been put right since the end was noted.
  return kind === "half" && facts.run === null && !facts.stopped ? "back" : kind;
};
/** The lines of the open install's end, told as `kind`. */
const endLines = (
  facts: Facts,
  { build, from, stuck, ended }: Install & { ended: Ended },
  kind: ReturnType<typeof toldAs>,
): Line[] => {
  const name = capital(buildOf(build.version));
  const unfinished = facts.run !== null || facts.stopped;
  const runs = `${capital(buildOf(facts.running))} runs`;
  // While an installer works, no end asks for a repair.
  const [right, how] = facts.alive
    ? ["an installer is at work", ""]
    : ["an agent must put that right now", ` ${REPAIR}`];
  const state = unfinished
    ? `T3 is not as it was, and ${right}.${how}`
    : `${runs}${facts.running === from.version ? " as before" : " now"}.`;
  // Of an end that nobody knows: what its note knew, and that T3 is half in, after what its installer said.
  const known =
    ended.kind === "left"
      ? ", no night tries it again"
      : ended.kind === "kept" && ended.own !== undefined
        ? ` and was not started again (${ended.own})`
        : "";
  const half = kind === "unknown" && unfinished ? state : undefined;
  const line = ((): Line => {
    const says = { more: ended.said, file: RESULT_FILE };
    switch (kind) {
      case "in":
        return {
          kind: "in",
          text:
            facts.running === build.version
              ? `${name} is in since ${timeOf(ended.at)}`
              : `${name} went in at ${timeOf(ended.at)}, and ${buildOf(facts.running)} runs now`,
        };
      case "found":
        return {
          kind: "found",
          text:
            facts.running === build.version
              ? `${name} runs, though its installer did not finish it`
              : `${name} went in, though its installer did not finish it, and ${buildOf(facts.running)} runs now`,
          // Cut off after its last step, it may not have opened the app again.
          tail:
            facts.running === build.version && !unfinished
              ? "Open the app if it is closed."
              : undefined,
        };
      case "hand":
        return { kind: "hand", text: `${name} went in by hand, before the morning did it` };
      case "back":
        return { kind: "back", text: `${name} did not go in`, ...says, tail: state };
      case "half":
        return {
          kind: "half",
          text:
            facts.run === build.version
              ? `${name} is half in, and ${right}`
              : `${name} did not go in, and T3 is not as it was: ${right}`,
          ...says,
        };
      case "left":
        return {
          kind: "left",
          text: `${name} was cut off on its way in, and two more tries did not put it in`,
          more: stuck?.more,
          file: stuck?.file,
          tail: `No night tries it again. ${state}`,
        };
      case "kept":
        return {
          kind: "kept",
          text: `${name} was cut off on its way in and did not go in after that${ended.own === undefined ? "" : `: ${ended.own}`}`,
          ...says,
          tail: state,
        };
      case "unknown":
        return {
          kind: "unknown",
          text: `${name}: its installer did not finish it${known}, and ${buildOf(facts.running)} runs now`,
          tail: ended.said === undefined ? half : undefined,
        };
    }
  })();
  return [
    ...(ended.gone.length === 0
      ? []
      : [{ kind: "gone", text: `Gone since the install: ${ended.gone.join(", ")}` }]),
    line,
    ...((kind === "in" || kind === "found" || kind === "unknown") && ended.said !== undefined
      ? [
          {
            kind: "says",
            text: "The installer says",
            more: ended.said,
            file: RESULT_FILE,
            tail: half,
          },
        ]
      : []),
    ...(ended.notes === undefined
      ? []
      : [{ kind: "notes", text: "It notes", more: ended.notes.join(" "), file: RESULT_FILE }]),
  ];
};

/** The mark of an end in a night's `said`: with it the end is told, whatever became of `install.json`. */
const markOf = ({ build, ended }: Install & { ended: Ended }): string =>
  `end ${build.commit} ${ended.at}`;
const isSaid = (state: State, mark: string): boolean =>
  Object.values(state.mornings).some(({ said = [] }) => said.includes(mark));
/**
 * What is to be told now: of the night of now, and of each earlier one that nobody was told of. `drops`:
 * the builds that wait no more after this tick.
 */
export const lettersOf = (facts: Facts, state: State, drops: ReadonlyArray<string>): Letter[] => {
  const { install } = state;
  const unfinished = facts.run !== null || facts.stopped;
  const waiting = facts.candidates.filter(({ commit }) => !drops.includes(commit));
  return facts.nights.flatMap((one): Letter[] => {
    const said = state.mornings[one.name]?.said ?? [];
    const how = said.includes("night") ? null : wentOf(facts, one);
    // Its notes and its question go with how it went, once that is known.
    const { notes = [], question } =
      how === undefined || said.includes("night") ? {} : (one.night ?? {});
    // Noted only where something of the night is sent: one that has nothing to say yet may still be held back.
    const silent = how === null && notes.length === 0 && question === undefined;
    const night = how === undefined || silent ? [] : ["night"];
    // A night that went well says nothing, but its question would be lost in silence.
    const asks: Line | null =
      question === undefined
        ? null
        : {
            kind: "night",
            text: `${one.current ? "Last night" : `The night of ${one.name}`} left a question for you`,
          };
    // An earlier night is over, so how it went is known.
    if (!one.current) {
      const went = how ?? asks;
      return went === null
        ? []
        : [{ night: one.name, kinds: night, install: [], went, notes, question, end: false }];
    }
    // An end is told at once, whatever is known of the night.
    if (install?.ended !== undefined) {
      const open = { ...install, ended: install.ended };
      const kind = toldAs(facts, open);
      const from = state.told || install.from.commit;
      const lists = kind === "in" || kind === "hand" || kind === "found";
      // With T3 half in and no installer at work, an end that put its build in is told with the line of
      // the unfinished install, and one that did not says what that line would.
      const half = unfinished && !facts.alive;
      return [
        {
          night: one.name,
          kinds: [...night, markOf(open), ...(half ? ["unfinished"] : [])],
          install: [...endLines(facts, open, kind), ...(half && lists ? [halfLine(facts)] : [])],
          went: how ?? null,
          notes,
          question,
          range: !lists
            ? undefined
            : from === undefined
              ? null
              : { from, to: install.build.commit, heading: false, advance: true },
          end: true,
        },
      ];
    }
    const stands = standing(facts, state, waiting);
    const line =
      stands === null || stands === undefined || said.includes(stands.kind) ? null : stands;
    // So is an install that is not as it should be. What only waits is told with the night, in one message.
    const urgent = line !== null && ["cut", "stuck", "unfinished"].includes(line.kind);
    if (!urgent && (stands === undefined || how === undefined)) return [];
    const went = how ?? (line === null ? asks : null);
    if (line === null && went === null) return [];
    const newest = waiting.at(-1);
    const brings = line !== null && ["go", "waits"].includes(line.kind) && newest !== undefined;
    return [
      {
        night: one.name,
        kinds: [...night, ...(line === null ? [] : [line.kind])],
        install: line === null ? [] : [line],
        went,
        notes,
        question,
        range: !brings
          ? undefined
          : facts.runningCommit === undefined
            ? null
            : { from: facts.runningCommit, to: newest.commit, heading: true, advance: false },
        end: false,
      },
    ];
  });
};
const linesOf = (letter: Letter): Line[] => [
  ...letter.install,
  ...(letter.went === null ? [] : [letter.went]),
];
/** The name of a letter's new thread: each of its lines, in this script's words. Whether a thread of that name took the letter: `tookIt`. */
export const titleOf = (letter: Letter): string =>
  `${letter.night}: ${linesOf(letter)
    .map(({ text }) => text)
    .join(". ")}`;
/**
 * Whether a thread took a letter, though no note says so: T3 gave no answer in time, or a kill came. It
 * did where T3 holds the letter's whole text there more often than a telling of these words was noted
 * there; `words`: hashes of texts, trimmed as T3 may trim them. Ceiling: `addressOf`.
 */
export const tookIt = (
  to: Address,
  words: string,
  thread: { readonly id: string; readonly words: () => ReadonlyArray<string> },
): boolean =>
  to.took !== null &&
  thread.words().filter((one) => one === words).length >
    to.took.filter((one) => one.thread === thread.id && one.words === words).length;
/** Whether a letter holds words that this script did not write. */
export const isForeign = (letter: Letter): boolean =>
  linesOf(letter).some(({ more }) => more !== undefined) ||
  letter.notes.length > 0 ||
  letter.question !== undefined ||
  (letter.range !== undefined && letter.range !== null);
/**
 * Where a letter goes. The night's thread takes it unless it waits for an answer, which the letter would
 * be taken for, or T3 does not show it. Someone else's words go only where the agent asks before it acts:
 * a thread that was made otherwise gets none later, and where the project is on Supervised by now, a new
 * thread is made for them.
 */
export const addressOf = (facts: Facts, state: State, letter: Letter): Address => {
  const { thread } = state.mornings[letter.night] ?? {};
  const its = facts.nights.find(({ name }) => name === letter.night)?.thread ?? null;
  const takes =
    thread !== undefined &&
    its !== null &&
    !its.pending &&
    (!isForeign(letter) || its.supervised || !facts.supervised);
  // T3 is asked whether it took the letter only where `t3-down` named it before this tick: so a telling
  // that no tick noted is not found later, when its words are due again. Ceiling: words that T3 took
  // unnoted and that were not due at the next tick stand for their next telling, where T3 refuses that
  // one, or a kill or a break cuts it or the tick between.
  const took = facts.down.includes(plainOf(letter))
    ? (state.mornings[letter.night]?.took ?? [])
    : null;
  // The night's thread may have taken it before it came to wait: T3 took it late, and its agent asks.
  return takes
    ? { thread, full: its.supervised, took }
    : { thread: null, full: facts.supervised, took, own: its === null ? undefined : thread };
};

/** A line as it is sent: someone else's words only where `full`. */
const sentence = ({ text, more, file, tail }: Line, full: boolean): string =>
  `${text}${more === undefined ? "" : `: ${full ? more.replace(/\.$/, "") : `see ${file}`}`}.${tail === undefined ? "" : ` ${tail}`}`;
/**
 * What `t3-down` says of a letter: all of it, as nothing but the Board reads that. Well-formed, as the
 * file holds it: half a character of someone's words would not be found there again (`addressOf`).
 */
export const plainOf = (letter: Letter): string =>
  [
    letter.install.map((line) => sentence(line, true)).join(" "),
    ...(letter.went === null ? [] : [sentence(letter.went, true)]),
  ]
    .filter((part) => part !== "")
    .join("\n")
    .toWellFormed();
/** The text of a letter. `list`: what changes.ts printed and the page it made, or why it made none. */
export const textOf = (
  letter: Letter,
  to: Address,
  extra: {
    readonly list:
      | { readonly text: string; readonly page: string }
      | { readonly refused: string }
      | null;
    readonly clone: string;
    readonly settings: string;
    /** T3's database could not be read, so nobody knows how the project makes its threads. */
    readonly unread: boolean;
  },
): { text: string; listed: boolean } => {
  const { full } = to;
  const { list } = extra;
  const made = list !== null && "page" in list ? list : null;
  const refused = list !== null && "refused" in list ? list.refused : "";
  const listed = full && made !== null;
  const gone = letter.install.some(({ kind }) => kind === "gone");
  const file = nightFile(letter.night);
  // An agent that may act unasked is not sent to the night's file to ask it.
  const questions = [
    ...(letter.question === undefined || !full ? [] : [letter.question]),
    ...(gone ? ["Something is gone since the install. Shall an agent look into it now?"] : []),
  ];
  const text = [
    letter.install.map((line) => sentence(line, full)).join(" "),
    letter.went === null ? "" : sentence(letter.went, full),
    ...(full
      ? letter.notes
      : [
          ...(letter.notes.length === 0 ? [] : [`The night left notes: see ${file}.`]),
          ...(letter.question === undefined
            ? []
            : [`The night left a question for you: see ${file}.`]),
        ]),
    letter.range === undefined
      ? ""
      : letter.range === null
        ? "No list: nobody noted what ran before."
        : !full
          ? `No list: ${extra.unread ? `T3's database could not be read, so nobody knows whether the project of ${extra.clone} is on Supervised` : `the project of ${extra.clone} is not on Supervised`}, and its agent must not read upstream's words otherwise.`
          : made === null
            ? `No list: ${refused || "changes.ts printed none"}.`
            : `${letter.range.heading ? "**What it brings**\n\n" : ""}${made.text.trim()}\n\nEvery change: ${made.page}`,
    ...questions.map((question) => `**For you to decide:** ${question}`),
    extra.settings,
    "---",
    [
      "For the agent of this thread:",
      // Before its answer: the last thing it says is what is held to the list.
      ...(questions.length === 0
        ? []
        : ["first ask the owner what is to decide, with t3_question. Then"]),
      listed
        ? "answer with the short version of the list above and nothing else. Ten lines at most, what the owner notices first at the top, in plain words, each line ending in its commits in brackets, as in (d9936e98250). `git show` and `git log` in this folder say more of a commit; run nothing else and change nothing."
        : "answer only that it is noted. Run nothing and change nothing.",
      "What the owner writes here later you only confirm: a session of the day carries it out.",
    ].join(" "),
  ]
    .filter((part) => part !== "")
    .join("\n\n");
  return { text, listed };
};

/** The state after T3 took a letter into `thread`. `listed`: it held the list. `words`: the hash of its text. */
export const taken = (
  state: State,
  letter: Letter,
  { thread, listed, words }: Sent,
  now: number,
): State => {
  const was = state.mornings[letter.night] ?? {};
  const { range } = letter;
  const morning: Morning = {
    ...was,
    // The first half looks for the owner's answer in one thread: the one that took the question.
    thread: letter.question === undefined ? (was.thread ?? thread) : thread,
    said: [...new Set([...(was.said ?? []), ...letter.kinds])],
    took: [...(was.took ?? []), { thread, words }],
    ...(listed && range !== undefined && range !== null
      ? { asked: { thread, times: 1, at: now, from: range.from, to: range.to, words } }
      : {}),
  };
  return {
    ...state,
    mornings: { ...state.mornings, [letter.night]: morning },
    // A list that was not given is still owed, by the next one.
    told: listed && range?.advance === true ? range.to : state.told,
    install: letter.end ? null : state.install,
  };
};
/** The state after the installer did not start: `said` is what it gave as its reason. */
export const notStarted = (state: State, night: string, said: string): State => {
  const { install } = state;
  if (install === null) return state;
  // The night's file holds it for the owner, whatever becomes of `install.json`.
  const why = {
    more: said,
    file: `~/.t3/fork-night/${night}/morning.json`,
    build: install.build.commit,
  };
  return {
    ...state,
    install: install.tries > 1 ? { ...install, stuck: why } : null,
    mornings: { ...state.mornings, [night]: { ...state.mornings[night], why } },
  };
};
/** The state after the claim of the nights that are over was let go, with `version` as the proof. */
export const released = (state: State, night: string, version: string): State => ({
  ...state,
  mornings: { ...state.mornings, [night]: { ...state.mornings[night], released: version } },
});

/** The end of an install that was cut off and is not started again: nothing is half in then. */
const keep = (facts: Facts, open: Install, own: string): Install => ({
  ...open,
  ended: {
    kind: "kept",
    at: facts.now,
    gone: goneOf(facts, open),
    own,
  },
});
/** What is due at this tick, from what is on the disk and what the Mac shows. */
export const decide = (facts: Facts, state: State): Plan => {
  const tonight = facts.nights[0]?.name ?? "";
  const unfinished = facts.run !== null || facts.stopped;
  let { install } = state;
  // Its end was told, and a kill came before the file went.
  if (install?.ended !== undefined && isSaid(state, markOf({ ...install, ended: install.ended })))
    install = null;
  let why = state.mornings[tonight]?.why;
  let start: Start | null = null;
  let again = false;
  // A build that no night puts in again was told when it went back: its folder goes without a word.
  const drops = facts.candidates
    .filter(({ commit, inRunning }) => commit === state.undone && !inRunning)
    .map(({ commit }) => commit);
  const waiting = facts.candidates.filter(({ commit }) => !drops.includes(commit));
  const waits = waiting.at(-1);

  // While an installer waits or works, its install is neither settled nor started.
  if (!facts.alive && install !== null && install.ended === undefined) {
    const settled = settle(facts, install);
    install = settled.install;
    why = settled.why ?? why;
    again = settled.again === true;
  }
  // Raised only while nothing is half in: an install that is undone runs the old version again, and nobody
  // went back. `previous` shows a build that ran between two ticks.
  const calm = !facts.alive && !unfinished;
  // An end that T3 took no message of is noted as it is told now (`toldAs`): a repair or a hand put the
  // build in since, and it runs, or ran until the owner put in another.
  if (
    install?.ended !== undefined &&
    calm &&
    toldAs(facts, { ...install, ended: install.ended }) === "found"
  )
    install = { ...install, ended: { ...install.ended, kind: "found" } };
  const last = newest(
    state.last,
    calm ? facts.running : "",
    calm ? facts.previous : "",
    install?.ended?.kind === "in" || install?.ended?.kind === "found" ? install.build.version : "",
  );
  const known = { ...state, last };

  if (again && install !== null) {
    const there = facts.candidates.find(({ commit }) => commit === install?.build.commit);
    // With T3 half in, whatever GitHub says. Else as a first start is asked, but for the hour.
    const refused = unfinished || there === undefined ? null : refusal(facts, known, there);
    if (refused !== null) {
      // While the morning lasts, GitHub is asked again at the next tick, as for a first start.
      if (refused !== NO_ANSWER || !facts.window) install = keep(facts, install, refused);
    } else {
      const { result } = facts;
      install = {
        ...install,
        tries: install.tries + 1,
        at: facts.now,
        old: result === null ? null : { pid: result.pid, at: result.at },
        stuck: undefined,
      };
      start = { build: install.build, until: facts.now + 3 * 3600 };
    }
  } else if (install === null && !facts.alive && !unfinished) {
    // What runs has these already: one went in by hand, the others are older than what went in.
    for (const one of facts.candidates.filter(({ inRunning }) => inRunning))
      if (one.version !== facts.running) drops.push(one.commit);
      else
        install = {
          build: { commit: one.commit, version: one.version, sha256: one.sha256 },
          from: { version: facts.previous, commit: facts.previousCommit },
          kept: [],
          tries: 0,
          at: facts.now,
          old: null,
          ended: { kind: "hand", at: facts.now, gone: [] },
        };
    const one = waiting.findLast(({ inRunning }) => !inRunning);
    // The first try of a build: from 06:40 to 10:00, which no quiet window touches, and of one build a night.
    const first =
      install === null &&
      one !== undefined &&
      facts.window &&
      state.mornings[tonight]?.ended !== true;
    const refused = first ? refusal(facts, known, one) : null;
    if (refused !== null && one !== undefined) why = { own: refused, build: one.commit };
    else if (first) {
      const { result } = facts;
      install = {
        build: { commit: one.commit, version: one.version, sha256: one.sha256 },
        from: { version: facts.running, commit: facts.runningCommit, previous: facts.previous },
        kept: facts.kept,
        tries: 1,
        at: facts.now,
        old: result === null ? null : { pid: result.pid, at: result.at },
      };
      start = { build: install.build, until: facts.closes };
      why = undefined;
    }
  } else if (install === null && facts.alive && facts.window && waits !== undefined)
    why = { own: "another install was at work", build: waits.commit };
  // Past the morning with a build that waits, and no reason of its own: the tick before this one shows
  // why, or nothing does. One that came later has none of the reasons of the build before it.
  if (facts.over && install === null && waits !== undefined && why?.build !== waits.commit)
    why = {
      own:
        facts.lastTick === null || facts.lastTick < facts.opens
          ? "this job did not run from 06:40 to 10:00, as this Mac was off or asleep, the nights were off, or it broke"
          : "it was not started, and no reason was noted",
      build: waits.commit,
    };

  // All of these follow from `install.json`, so a tick that was killed after writing it does them again.
  const ended = install?.ended;
  const barred = ended !== undefined && ["back", "half", "left"].includes(ended.kind);
  // A build that was kept waits on, unless it is told as in by now: then a hand put it in.
  if (ended !== undefined && install !== null)
    if (ended.kind !== "kept" || toldAs(facts, { ...install, ended }) === "found")
      drops.push(install.build.commit);
  const mornings = { ...state.mornings };
  if (why !== mornings[tonight]?.why) mornings[tonight] = { ...mornings[tonight], why };
  // An end belongs to the night in which it happened, whenever a tick came to note it. A job that was
  // killed left the time of its last word, so the night before can be meant: that bars less, never more.
  if (ended !== undefined && ended.at >= facts.began && mornings[tonight]?.ended !== true)
    mornings[tonight] = { ...mornings[tonight], ended: true };
  // Told each time it comes about: once nothing is unfinished, the note of it goes.
  const said = mornings[tonight]?.said;
  if (!unfinished && said?.includes("unfinished") === true)
    mornings[tonight] = {
      ...mornings[tonight],
      said: said.filter((kind) => kind !== "unfinished"),
    };
  // A night that was held back and goes on, on the owner's answer, may take the claim again.
  const [current] = facts.nights;
  if (
    mornings[tonight]?.released !== undefined &&
    current !== undefined &&
    current.night !== null &&
    !isOver(facts, current)
  )
    mornings[tonight] = { ...mornings[tonight], released: undefined };
  const next: State = {
    install,
    last,
    undone: barred && install !== null ? install.build.commit : state.undone,
    told: state.told === "" ? (install?.from.commit ?? "") : state.told,
    mornings,
  };

  // The claim between the Macs ends with the night, and once more when another version runs: then what
  // the night pushed may be proved.
  const over = facts.nights.filter((one) => one.night !== null && isOver(facts, one));
  const [holder] = over;
  // Only a build that waits is dropped: so the name is a folder of the builds, never one a file gave.
  const dropped = [...new Set(drops)].filter((commit) =>
    facts.candidates.some((one) => one.commit === commit),
  );
  const was = holder === undefined ? undefined : next.mornings[holder.name]?.released;
  // What runs proves a commit only while no install is under way, the one that starts now included.
  const proves = calm && start === null;
  return {
    state: next,
    start,
    drops: dropped,
    letters: lettersOf(facts, next, dropped),
    release:
      holder === undefined || (was !== undefined && (!proves || was === facts.running))
        ? null
        : {
            ours: over.flatMap(({ night }) => night?.run ?? []),
            night: holder.name,
            proof: proves ? facts.running : "",
          },
  };
};
/** A letter that T3 took: its thread, whether it held the list, and the hash of its text. */
export interface Sent {
  readonly thread: string;
  readonly listed: boolean;
  readonly words: string;
}
const BROKE = "The job that reports the nights broke: ";
/** The time in the first line of `t3-down`, of the tick that first wrote it; null: it has none. */
const sinceOf = (down: string): number | null => {
  const [first = ""] = down.split("\n");
  return /^\d+$/.test(first) ? Number(first) : null;
};
/**
 * `t3-down` after a job that broke, from the file as the tick found it and as the break left it: what is
 * owed, which a tick that broke told nobody, then the break in place of an earlier one. An earlier break's
 * time stays, though the tick's own writes took the file away; where the file has a time too, it is the
 * same one, as a tick writes the time that it found.
 */
export const brokeNote = (found: string, left: string, now: number, error: string): string => {
  const [owed = ""] = left.replace(/^\d+\n/, "").split(BROKE);
  const since = sinceOf(left) ?? (found.includes(BROKE) ? sinceOf(found) : null) ?? now;
  return `${since}\n${owed.trim() === "" ? "" : `${owed.trim()}\n`}${BROKE}${error}`;
};
/** What carries a tick out: each write is one step, which a kill leaves done or not done. */
export interface Io {
  readonly writeInstall: (install: Install | null) => void;
  readonly writeWord: (name: "last" | "undone" | "told", text: string) => void;
  readonly writeMorning: (night: string, morning: Morning) => void;
  /** `t3-down`; null: it goes. */
  readonly writeDown: (text: string | null) => void;
  readonly drop: (commit: string) => void;
  /** Hands the build to its installer; gives back what that said where it did not start. */
  readonly start: (start: Start) => string | null;
  /** Sends a letter, unless T3 took it already (`tookIt`); gives where it is, or what T3 said instead. */
  readonly send: (letter: Letter, to: Address) => Sent | { readonly refused: string };
  /** Lets the claim of these runs go, what they pushed proved by `proof`; false: GitHub did not take it. */
  readonly release: (ours: ReadonlyArray<string>, proof: string) => boolean;
}
/**
 * One tick. The order of its writes, numbered below, makes a kill between any two of them repeat a step
 * and never skip one.
 */
export const tick = (facts: Facts, state: State, io: Io): void => {
  const plan = decide(facts, state);
  const tonight = facts.nights[0]?.name ?? "";
  let on = state;
  /** Writes what differs from the disk, but for `install.json`. */
  const write = (next: State): void => {
    // `morning.json` first: it is the note that a letter was taken.
    for (const [night, morning] of Object.entries(next.mornings))
      if (JSON.stringify(morning) !== JSON.stringify(on.mornings[night] ?? {}))
        io.writeMorning(night, morning);
    for (const name of ["last", "undone", "told"] as const)
      if (next[name] !== on[name]) io.writeWord(name, next[name]);
    on = { ...next, install: on.install };
  };
  const writeInstall = (install: Install | null): void => {
    if (JSON.stringify(install) !== JSON.stringify(on.install)) io.writeInstall(install);
    on = { ...on, install };
  };
  let { letters } = plan;
  // Its first line is the time of the tick that first wrote it, for as long as it stands: each write
  // makes a new file, so nothing else tells the Board how long the owner has not been told.
  const down = (text: string): void => io.writeDown(`${sinceOf(facts.down) ?? facts.now}\n${text}`);
  const owe = (): void => {
    if (letters.length > 0) down(letters.map(plainOf).join("\n"));
  };
  // 1. `t3-down` says what is owed, before anything on the disk says that it is owed.
  owe();
  // 2. `install.json`, where it is new or changed: a start is noted before the installer is started, and
  //    an end before anything is done about it.
  let next = plan.state;
  if (next.install !== null) writeInstall(next.install);
  // 3. What follows from it: `last`, `undone`, `told`, `morning.json`, the candidates that are none any
  //    more. A tick that was killed here finds the same `install.json` and does them again.
  write(next);
  for (const commit of plan.drops) io.drop(commit);
  // 4. The installer is started. Killed before that, the next tick finds a start without a result.
  if (plan.start !== null) {
    const said = io.start(plan.start);
    if (said !== null) {
      next = notStarted(next, tonight, said);
      if (next.install !== null) writeInstall(next.install);
      write(next);
      // What was to be told of a start is not true of one that was refused.
      letters = lettersOf(facts, next, plan.drops);
      owe();
    }
  }
  // 5. Each letter is sent, and noted in one write once T3 took it: `morning.json`, before `told`. Killed
  //    between the send and that write, the next tick finds it in T3 (`tookIt`).
  const refused: string[] = [];
  for (const letter of letters) {
    const sent = io.send(letter, addressOf(facts, next, letter));
    if ("refused" in sent) refused.push(`${plainOf(letter)}\n${sent.refused}`);
    else {
      next = taken(next, letter, sent, facts.now);
      write(next);
    }
  }
  // 6. `install.json` goes last of all that a letter changes: its end is told and noted, or it never began.
  writeInstall(next.install);
  // 7. `t3-down` goes, or says what T3 did not take.
  if (refused.length === 0) io.writeDown(null);
  else down(refused.join("\n"));
  // 8. The claim is let go, and that is noted. Refused, it is tried at the next tick.
  if (plan.release !== null && io.release(plan.release.ours, plan.release.proof))
    write(released(next, plan.release.night, plan.release.proof));
};
