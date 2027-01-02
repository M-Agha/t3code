// oxlint-disable effecttsgo/node-builtin-import -- a plain Node script's test, as the rest of scripts/fork.
import * as NodeFS from "node:fs";
import { chromium } from "playwright-core";
import { describe, expect, it } from "vite-plus/test";
import {
  atRest,
  drag,
  type Film,
  filmed,
  filmToEnd,
  lineOf,
  type Look,
  type Picture,
  READ_PICTURES,
  timed,
  type TraceEvent,
} from "./recording.ts";

type Spans = ReadonlyArray<readonly [from: number, to: number]>;
/**
 * One round of a gesture on a screen that draws every 10 ms, in ms from the finger's first move or the click.
 * A finger moves the sheet every 10 ms until it lifts at 300, for 1 ms of the page's thread before and after.
 */
interface Round {
  /** Where the sheet's left and right edge are, in one number, at these times: between two it glides. */
  readonly way: ReadonlyArray<readonly [ms: number, px: number]>;
  /** The page's thread works, and what it did is drawn at the end. */
  readonly work?: Spans;
  /** Something beside the sheet is drawn. */
  readonly beside?: Spans;
  /** The pictures between these lack the mark that dates them, so that none of them counts. */
  readonly unseen?: Spans;
  /** How long after its frame a picture is stamped, by turns. */
  readonly stamped?: ReadonlyArray<number>;
}
const LIFT = 300;
const isIn = (spans: Spans = [], ms: number) => spans.some(([from, to]) => ms > from && ms < to);
const every10 = (from: number, to: number) =>
  Array.from({ length: (to - from) / 10 + 1 }, (_, n) => from + n * 10);
const placeAt = (way: Round["way"], ms: number) => {
  const next = way.findIndex(([at]) => at > ms);
  if (next <= 0) return way.at(next)![1];
  const [[from, start], [to, end]] = [way[next - 1]!, way[next]!];
  return start + ((end - start) * (ms - from)) / (to - from);
};
/** Off the phone's screen, 412 px wide, a sheet is in no picture. */
const seenAt = (way: Round["way"], ms: number) => {
  const place = placeAt(way, ms);
  return place > 0 && place < 824 ? place : null;
};

/** As the browser's trace has it, beside what is not of it: work before, another thread's, another page's frames. */
const traceOf = ({ way, work = [], beside }: Round, isDrag: boolean): ReadonlyArray<TraceEvent> => {
  const event = (name: string, ms: number, more: Partial<TraceEvent> = {}): TraceEvent => ({
    name,
    ph: "X",
    pid: 1,
    tid: 1,
    ts: 7_000_000 + ms * 1000,
    args: {},
    ...more,
  });
  const heard = (type: string, ms: number) =>
    event("EventDispatch", ms, { args: { data: { type } } });
  const task = (from: number, to: number) => [
    event("RunTask", from, { dur: (to - from) * 1000 }),
    event("Commit", to - 0.5, { dur: 500 }),
  ];
  const moves = isDrag ? every10(0, LIFT - 10).filter((ms) => ms === 0 || !isIn(work, ms)) : [0];
  const end = way.at(-1)![0] + 1_000;
  return [
    ...task(-90, -40),
    event("UpdateLayoutTree", -50, { args: { elementCount: 999 } }),
    ...every10(-90, end).map((ms) => event("DrawFrame", ms + 5, { pid: 2 })),
    ...[...task(40, 240), event("UpdateLayoutTree", 100, { args: { elementCount: 999 } })].map(
      (other) => ({ ...other, tid: 2 }),
    ),
    ...moves.flatMap((ms) => [
      heard(isDrag ? "touchmove" : "click", ms),
      event("UpdateLayoutTree", ms, { args: { elementCount: 3 } }),
      ...(isIn(work, ms) ? [] : task(ms - 1, ms + 1)),
    ]),
    ...(isDrag ? [heard("touchend", LIFT)] : []),
    event("ChatView renders", 0),
    ...work.flatMap(([from, to]) => task(from, to)),
    // The compositor's thread.
    ...every10(-90, end)
      .filter((ms) => placeAt(way, ms) !== placeAt(way, ms - 10) || isIn(beside, ms))
      .map((ms) => event("DrawFrame", ms, { tid: 9 })),
  ];
};

/** As the browser's pictures have it: each says itself, by its mark, which frame it is of; its stamp is a little off. */
const filmOf = ({ way, unseen, stamped = [15] }: Round, isDrag: boolean): Film => {
  const [zero, started] = [5_000, 4_870];
  const end = way.at(-1)![0];
  return {
    pictures: every10(-50, end + 100).map((ms, n) => ({
      at: zero + ms + stamped[n % stamped.length]!,
      sheet: seenAt(way, ms),
      mark: isIn(unseen, ms) ? null : (zero + ms - started) % 400,
    })),
    started,
    down: isDrag ? zero - 1000 / 120 : zero,
    lift: isDrag ? zero + LIFT : zero,
    rest: seenAt(way, end),
  };
};

const OPEN: Round = {
  way: [
    [0, 0],
    [300, 190],
    [600, 380],
  ],
};
const CLOSE: Round = {
  way: [
    [0, 380],
    [300, 190],
    [600, 0],
  ],
};
/** The panel, at the right side of the screen. */
const PANEL: Round = {
  way: [
    [0, 424],
    [300, 624],
    [600, 824],
  ],
};
const TAP: Round = {
  way: [
    [0, 0],
    [300, 380],
  ],
};
/** The round before the first that counts: were it in a number, the number would be another. */
const LOADS: Round = {
  way: [
    [0, 0],
    [50, 0],
    [51, 40],
    [250, 40],
    [300, 190],
    [320, 190],
    [890, 190],
    [900, 380],
  ],
  work: [
    [0, 249],
    [320, 890],
  ],
  unseen: [[100, 200]],
};

const line = (name: string, rounds: ReadonlyArray<Round>) => {
  const isDrag = !/tap|card/.test(name);
  const all = [LOADS, ...rounds];
  return lineOf({
    name,
    build: "after",
    isDrag,
    timed: all.map((round) => timed(traceOf(round, isDrag), isDrag ? "touchmove" : "click")),
    filmed: name.startsWith("card")
      ? null
      : all.map((round) => filmed(filmOf(round, isDrag), name)),
  });
};
const parts = (text: string) => text.replace(/ +/g, " ").split(/; |, (?!longest)/);

describe("the line of a gesture", () => {
  it.each([
    [
      "threads open",
      OPEN,
      "threads open  after      first frame after     1 / 1 ms, worst     2 / 2 ms, worst after the first     2 / 2 ms,     0 / 0 over 8.3 ms, in all   59 / 59 ms,   90 / 90 elements restyled,     1 / 1 renders of ChatView; the screen drew   30 / 30 frames under the finger, longest wait   10 / 10 ms, and   30 / 30 in the 400 ms after the lift, longest wait   10 / 10 ms; in pictures the sheet's edge first moved after   10 / 10 ms, then stood still for     0 / 0 ms under the finger and     0 / 0 ms after the lift, longest gap between two pictures 10 ms",
    ],
    [
      "panel close",
      PANEL,
      "panel close   after      first frame after     1 / 1 ms, worst     2 / 2 ms, worst after the first     2 / 2 ms,     0 / 0 over 8.3 ms, in all   59 / 59 ms,   90 / 90 elements restyled,     1 / 1 renders of ChatView; the screen drew   30 / 30 frames under the finger, longest wait   10 / 10 ms, and   30 / 30 in the 400 ms after the lift, longest wait   10 / 10 ms; in pictures the sheet's edge first moved after   10 / 10 ms, then stood still for     0 / 0 ms under the finger and     0 / 0 ms after the lift, longest gap between two pictures 10 ms",
    ],
    [
      "threads tap",
      TAP,
      "threads tap   after      first frame after     1 / 1 ms, worst     1 / 1 ms, worst after the first     0 / 0 ms,     0 / 0 over 8.3 ms, in all     1 / 1 ms,     3 / 3 elements restyled,     1 / 1 renders of ChatView; the screen drew   30 / 30 in the 400 ms after the lift, longest wait   10 / 10 ms; in pictures the sheet's edge first moved after   10 / 10 ms, then stood still for     0 / 0 ms after the lift, longest gap between two pictures 10 ms",
    ],
    [
      "card open",
      TAP,
      "card open     after      first frame after     1 / 1 ms, worst     1 / 1 ms, worst after the first     0 / 0 ms,     0 / 0 over 8.3 ms, in all     1 / 1 ms,     3 / 3 elements restyled,     1 / 1 renders of ChatView; the screen drew   30 / 30 in the 400 ms after the lift, longest wait   10 / 10 ms",
    ],
  ])("%s with nothing in its way", (name, round, wanted) => {
    expect(line(name, [round, round])).toBe(wanted);
  });

  const at = (...way: Round["way"]): Round => ({ way });
  const STOP = at([0, 0], [300, 190], [350, 222], [550, 222], [800, 380]);
  const HALF = at([0, 0], [300, 190], [350, 222], [450, 222], [700, 380]);
  const BLIND = { ...TAP, unseen: [[100, 200]] } satisfies Round;
  it.each<readonly [string, string, Round, ReadonlyArray<Round>, ReadonlyArray<string>]>([
    [
      "stops of three lengths after the lift",
      "threads open",
      OPEN,
      [STOP, OPEN, HALF],
      [
        "and 20 / 30 in the 400 ms after the lift, longest wait 10 / 110 ms",
        "then stood still for 0 / 0 ms under the finger and 0 / 100 ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "a stop under the finger",
      "threads open",
      OPEN,
      [{ ...at([0, 0], [60, 38], [260, 38], [300, 190], [600, 380]), work: [[61, 259]] }],
      [
        "worst 198 / 198 ms",
        "worst after the first 198 / 198 ms",
        "1 / 1 over 8.3 ms",
        "in all 219 / 219 ms",
        "33 / 33 elements restyled",
        "the screen drew 10 / 10 frames under the finger, longest wait 210 / 210 ms",
        "then stood still for 200 / 200 ms under the finger and 0 / 0 ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "a stop that a round without pictures hides",
      "threads tap",
      TAP,
      [
        at([0, 0], [150, 190], [350, 190], [500, 380]),
        { ...at([0, 0], [150, 190], [350, 190], [500, 380]), unseen: [[140, 360]] },
      ],
      [
        "the screen drew 20 / 20 in the 400 ms after the lift, longest wait 210 / 210 ms",
        "then stood still for 200 / 200 ms after the lift, longest gap between two pictures 220 ms (1 of 2 rounds left out: too few pictures)",
      ],
    ],
    [
      "no round with enough pictures",
      "threads tap",
      TAP,
      [BLIND, BLIND, BLIND],
      [
        "in pictures the sheet's edge first moved after NaN / NaN ms",
        "then stood still for NaN / NaN ms after the lift, longest gap between two pictures 100 ms (3 of 3 rounds left out: too few pictures). Measure again: no round saw enough",
      ],
    ],
    [
      "a gap of 40 ms, which hides nothing that is felt",
      "threads tap",
      TAP,
      [{ ...TAP, unseen: [[100, 140]] }],
      ["then stood still for 0 / 0 ms after the lift, longest gap between two pictures 40 ms"],
    ],
    [
      "and one of 50 ms",
      "threads tap",
      TAP,
      [TAP, { ...TAP, unseen: [[100, 150]] }],
      [
        "then stood still for 0 / 0 ms after the lift, longest gap between two pictures 50 ms (1 of 2 rounds left out: too few pictures)",
      ],
    ],
    [
      "pictures stamped before their frame and after it, by nearly half a turn of the mark",
      "threads open",
      OPEN,
      [{ ...OPEN, stamped: [-190, 190] }],
      [],
    ],
    [
      "the first six pictures stamped more than half a turn late, so that time steps back",
      "threads open",
      OPEN,
      [OPEN, { ...OPEN, stamped: [...Array<number>(6).fill(230), ...Array<number>(80).fill(20)] }],
      [
        "then stood still for 0 / 0 ms under the finger and 0 / 0 ms after the lift, longest gap between two pictures 10 ms (1 of 2 rounds left out: too few pictures)",
      ],
    ],
    [
      "a sheet that every picture shows at its end",
      "threads tap",
      TAP,
      [{ ...at([0, 380], [300, 380]), beside: [[0, 310]] }],
      [
        "in pictures the sheet's edge first moved after NaN / NaN ms",
        "then stood still for NaN / NaN ms after the lift, longest gap between two pictures NaN ms (1 of 1 rounds left out: too few pictures). Measure again: no round saw enough",
      ],
    ],
    [
      "a gap that ends with the picture that shows the sheet there",
      "threads open",
      OPEN,
      [OPEN, { ...OPEN, unseen: [[540, 600]] }],
      [
        "then stood still for 0 / 0 ms under the finger and 0 / 0 ms after the lift, longest gap between two pictures 60 ms (1 of 2 rounds left out: too few pictures)",
      ],
    ],
    [
      "a gap once the sheet is there",
      "threads open",
      OPEN,
      [{ ...at(...OPEN.way, [900, 380]), unseen: [[620, 800]] }],
      [],
    ],
    [
      "a sheet that swings past its place",
      "threads tap",
      TAP,
      [at([0, 0], [250, 410], [400, 380])],
      ["the screen drew 40 / 40 in the 400 ms after the lift, longest wait 10 / 10 ms"],
    ],
    [
      "work across the lift",
      "threads open",
      OPEN,
      [{ ...at([0, 0], [290, 184], [500, 184], [800, 380]), work: [[290, 499]] }],
      [
        "worst 208 / 208 ms",
        "worst after the first 208 / 208 ms",
        "1 / 1 over 8.3 ms",
        "in all 268 / 268 ms",
        "the screen drew 29 / 29 frames under the finger, longest wait 10 / 10 ms",
        "and 20 / 20 in the 400 ms after the lift, longest wait 220 / 220 ms",
        "then stood still for 0 / 0 ms under the finger and 210 / 210 ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "a sheet that stops half out and is gone from there",
      "threads close",
      CLOSE,
      [{ ...at([0, 380], [300, 190], [550, 190], [560, 0]), work: [[320, 549]] }],
      [
        "worst 229 / 229 ms",
        "worst after the first 229 / 229 ms",
        "1 / 1 over 8.3 ms",
        "in all 288 / 288 ms",
        "and 1 / 1 in the 400 ms after the lift, longest wait 260 / 260 ms",
        "then stood still for 0 / 0 ms under the finger and 250 / 250 ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "the same at the other side",
      "panel close",
      PANEL,
      [at([0, 424], [300, 624], [550, 624], [560, 824])],
      [
        "and 1 / 1 in the 400 ms after the lift, longest wait 260 / 260 ms",
        "then stood still for 0 / 0 ms under the finger and 250 / 250 ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "work while the page itself draws the glide",
      "threads tap",
      TAP,
      [{ ...at([0, 0], [80, 100], [280, 100], [500, 380]), work: [[81, 279]] }],
      [
        "worst 198 / 198 ms",
        "worst after the first 198 / 198 ms",
        "1 / 1 over 8.3 ms",
        "in all 199 / 199 ms",
        "the screen drew 20 / 20 in the 400 ms after the lift, longest wait 210 / 210 ms",
        "then stood still for 200 / 200 ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "a stop that outlasts the 400 ms",
      "threads open",
      OPEN,
      [{ ...at([0, 0], [300, 190], [380, 240], [1080, 240], [1300, 380]), work: [[381, 1079]] }],
      [
        "worst 698 / 698 ms",
        "worst after the first 698 / 698 ms",
        "1 / 1 over 8.3 ms",
        "in all 757 / 757 ms",
        "and 8 / 8 in the 400 ms after the lift, longest wait 710 / 710 ms",
        "then stood still for 0 / 0 ms under the finger and 700 / 700 ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "a stop beside something that is drawn on",
      "threads tap",
      TAP,
      [{ ...at([0, 0], [80, 100], [280, 100], [500, 380]), beside: [[0, 600]] }],
      [
        "the screen drew 40 / 40 in the 400 ms after the lift, longest wait 10 / 10 ms",
        "then stood still for 200 / 200 ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "a first frame that comes once the 400 ms are over",
      "card open",
      TAP,
      [at([0, 0], [400, 0], [700, 380])],
      [
        "the screen drew 0 / 0 in the 400 ms after the lift, longest wait NaN / NaN (none seen in 1 of 1 rounds) ms",
      ],
    ],
    [
      "frames that are not the gesture's, late",
      "threads tap",
      TAP,
      [{ ...TAP, beside: [[600, 900]] }],
      [],
    ],
    [
      "a wait past the 400 ms, for three quarters of which the page works: rest",
      "threads tap",
      TAP,
      [{ ...TAP, work: [[310, 685]], beside: [[790, 810]] }],
      [
        "worst 375 / 375 ms",
        "worst after the first 375 / 375 ms",
        "1 / 1 over 8.3 ms",
        "in all 376 / 376 ms",
      ],
    ],
    [
      "and for more than four fifths: a stop",
      "threads tap",
      TAP,
      [{ ...TAP, work: [[310, 735]], beside: [[790, 810]] }],
      [
        "worst 425 / 425 ms",
        "worst after the first 425 / 425 ms",
        "1 / 1 over 8.3 ms",
        "in all 426 / 426 ms",
        "the screen drew 30 / 30 in the 400 ms after the lift, longest wait 500 / 500 ms",
      ],
    ],
    [
      "work that begins once the 400 ms are over",
      "threads tap",
      at([0, 0], [450, 380]),
      [{ ...at([0, 0], [450, 380]), work: [[451, 649]], beside: [[649, 660]] }],
      [
        "worst 198 / 198 ms",
        "worst after the first 198 / 198 ms",
        "1 / 1 over 8.3 ms",
        "in all 199 / 199 ms",
      ],
    ],
    [
      "a sheet no finger moves, and its soft landing",
      "threads open",
      OPEN,
      [{ ...at([0, 0], [300, 0], [380, 377], [690, 377], [700, 380]), beside: [[300, 700]] }],
      [
        "the screen drew 0 / 0 frames under the finger, longest wait NaN / NaN (none seen in 1 of 1 rounds) ms",
        "and 40 / 40 in the 400 ms after the lift, longest wait 10 / 10 ms",
        "in pictures the sheet's edge first moved after 310 / 310 ms",
        "then stood still for NaN / NaN (none seen in 1 of 1 rounds) ms under the finger and 0 / 0 ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "the soft landing of one that goes out at the other side",
      "panel close",
      PANEL,
      [{ ...at([0, 424], [300, 624], [380, 822], [590, 822], [600, 824]), beside: [[300, 600]] }],
      [],
    ],
    [
      "a stop short of the soft landing",
      "threads open",
      OPEN,
      [at([0, 0], [300, 190], [380, 376], [580, 376], [590, 380])],
      [
        "and 9 / 9 in the 400 ms after the lift, longest wait 210 / 210 ms",
        "then stood still for 0 / 0 ms under the finger and 200 / 200 ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "a sheet that takes no notice at first",
      "threads close",
      CLOSE,
      [at([0, 380], [200, 380], [300, 190], [600, 0])],
      [
        "the screen drew 10 / 10 frames under the finger, longest wait 10 / 10 ms",
        "in pictures the sheet's edge first moved after 210 / 210 ms",
      ],
    ],
    [
      "work before the first frame",
      "threads close",
      CLOSE,
      [{ ...at([0, 380], [150, 380], [300, 190], [600, 0]), work: [[-1, 149]] }],
      [
        "threads close after first frame after 149 / 149 ms",
        "worst 149 / 149 ms",
        "1 / 1 over 8.3 ms",
        "in all 179 / 179 ms",
        "48 / 48 elements restyled",
        "the screen drew 15 / 15 frames under the finger, longest wait 10 / 10 ms",
        "in pictures the sheet's edge first moved after 160 / 160 ms",
      ],
    ],
    [
      "a stop in which the picture's edge shifts by a pixel",
      "threads tap",
      TAP,
      [
        at(
          [0, 0],
          [80, 320],
          [120, 321],
          [160, 320],
          [200, 321],
          [240, 320],
          [280, 320],
          [320, 380],
        ),
      ],
      [
        "the screen drew 28 / 28 in the 400 ms after the lift, longest wait 50 / 50 ms",
        "then stood still for 200 / 200 ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "work beside a glide the browser draws",
      "threads open",
      OPEN,
      [{ ...OPEN, work: [[380, 579]] }],
      [
        "worst 199 / 199 ms",
        "worst after the first 199 / 199 ms",
        "1 / 1 over 8.3 ms",
        "in all 258 / 258 ms",
      ],
    ],
    [
      "a sheet that jumps in one of two rounds",
      "threads tap",
      TAP,
      [TAP, at([0, 0], [10, 380])],
      [
        "the screen drew 1 / 1 in the 400 ms after the lift, longest wait 10 / 10 (none seen in 1 of 2 rounds) ms",
        "then stood still for 0 / 0 (none seen in 1 of 2 rounds) ms after the lift, longest gap between two pictures 10 ms",
      ],
    ],
    [
      "a card that freezes",
      "card open",
      TAP,
      [{ ...at([0, 0], [80, 100], [780, 100], [1000, 380]), work: [[81, 779]] }],
      [
        "worst 698 / 698 ms",
        "worst after the first 698 / 698 ms",
        "1 / 1 over 8.3 ms",
        "in all 699 / 699 ms",
        "the screen drew 8 / 8 in the 400 ms after the lift, longest wait 710 / 710 ms",
      ],
    ],
  ])("%s", (_, name, calm, rounds, wanted) => {
    const usual = parts(
      line(
        name,
        rounds.map(() => calm),
      ),
    );
    expect(parts(line(name, rounds)).filter((part) => !usual.includes(part))).toEqual(wanted);
  });
});

describe("a recording that cannot be read", () => {
  it.each([
    ["finger", "touchmove"],
    ["finger lift", "touchend"],
  ])("a page that heard no %s", (what, type) => {
    const events = traceOf(OPEN, true).filter(({ args }) => args.data?.type !== type);
    expect(() => timed(events, "touchmove")).toThrow(`The page heard no ${what}.`);
  });

  const none = Number.NaN;
  it.each([
    [
      "the page's thread: not the best there is",
      "Commit",
      { first: none, worst: none, later: none },
    ],
    ["the screen: not the worst there is", "DrawFrame", { fingerFrames: none, liftedFrames: none }],
  ])("a trace without a frame of %s", (_, kind, wanted) => {
    const events = traceOf(OPEN, true).filter(({ name, pid }) => name !== kind || pid === 2);
    expect(timed(events, "touchmove")).toMatchObject(wanted);
  });

  it.each([
    ["at the first look", 1, 1],
    ["late", 7, 7],
    ["at the last look", 20, 20],
    ["too late", 21, 20],
  ])("till a picture shows the sheet where the page has it: %s", async (_, shown, wanted) => {
    const { pictures, ...known } = filmOf(OPEN, true);
    const end = pictures.findIndex(({ sheet }) => sheet === 380);
    const [before, after] = [pictures.slice(0, end), pictures.slice(end)];
    let [looks, waits] = [0, 0];
    const film = await filmToEnd(
      known,
      async () => {
        looks += 1;
        return looks === shown ? after : looks === 1 ? before : [];
      },
      async () => void (waits += 1),
    );
    expect({ looks, waits }).toEqual({ looks: wanted, waits: wanted });
    if (shown > 20) {
      expect(film.pictures).toEqual(before);
      expect(() => filmed(film, "threads open")).toThrow(
        /^"threads open" ended at 380 px, and its last picture shows 373\.\d+ px\.$/,
      );
    } else expect(film.pictures).toEqual(shown === 1 ? after : pictures);
  });
});

it("the finger lifts one step after its last move, and waits for no answer of the page", async () => {
  const done: string[] = [];
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  let isOver = false;
  const over = drag(
    (type, x) => {
      done.push(x === undefined ? type : `${type} ${x}`);
      return answered;
    },
    [100, 460],
    async (ms) => void done.push(`${ms}`),
  ).then(() => (isOver = true));
  // Its waits are over at once: these are turns enough for all it sends, and an answer it waited for stops it.
  for (let turn = 0; turn < 500; turn += 1) await Promise.resolve();
  const step = `${1000 / 120}`;
  const moves = Array.from({ length: 36 }, (_, n) => [step, `touchMove ${110 + n * 10}`]);
  expect(done).toEqual(["touchStart 100", ...moves.flat(), step, "touchEnd"]);
  expect(isOver).toBe(false);
  answer();
  await over;
});

describe("at rest", () => {
  /** What the looks see, one after the other: a place, or "away" for not where it belongs. The last goes on. */
  const looked = async (seen: ReadonlyArray<number | null | "away">) => {
    let [looks, waits] = [0, 0];
    const look = async (): Promise<Look> => {
      const place = seen[Math.min(looks, seen.length - 1)]!;
      looks += 1;
      return place === "away"
        ? { isThere: false, place: 380, says: `it away at look ${looks}` }
        : { isThere: true, place, says: "it on its way" };
    };
    const rest = await atRest(look, "threads open", async () => void (waits += 1)).catch(String);
    return { rest, looks, waits };
  };
  it.each<readonly [string, ReadonlyArray<number | null | "away">, string | number | null, number]>(
    [
      ["at two looks in the same place", [380], 380, 2],
      ["gone at two looks", [150, null], null, 3],
      ["not while it swings past its place", [410, 395, 380], 380, 4],
      ["not where it was before it went away", ["away", 380, "away", 380], 380, 5],
      ["as late as the last look", [...Array<"away">(19).fill("away"), 380], 380, 21],
      ["never", ["away"], 'Error: "threads open" left it away at look 21.', 21],
    ],
  )("%s", async (_, seen, rest, looks) => {
    expect(await looked(seen)).toEqual({ rest, looks, waits: looks - 1 });
  });
});

it.skipIf(!NodeFS.existsSync(chromium.executablePath()))(
  "a picture is read for the sheet's edges and the mark, at any size",
  async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    // Drawn as PNG, which the browser tells by its first bytes: a JPEG's edges are a pixel off here and there.
    const read = await page.evaluate<ReadonlyArray<Picture>>(`(async () => {
      const draw = (scale, sheet, mark) => {
        const canvas = Object.assign(document.createElement("canvas"), { width: 412 * scale, height: 915 * scale });
        const on = canvas.getContext("2d");
        on.scale(scale, scale);
        on.fillRect(0, 0, 412, 915);
        for (const [colour, x, y, wide, high] of [["#f0f", sheet, 80, 200, 700], ["#0f0", mark, 0, 4, 12]])
          if (x !== null) { on.fillStyle = colour; on.fillRect(x, y, wide, high); }
        return canvas.toDataURL("image/png").split(",")[1];
      };
      return (${READ_PICTURES})([draw(1, 100, 50), draw(2, 100, 50), draw(1, 312, 0), draw(1, null, null)]);
    })()`);
    await browser.close();
    expect(read).toEqual([
      { sheet: 400, mark: 50 },
      { sheet: 400, mark: 50 },
      { sheet: 724, mark: 0 },
      { sheet: null, mark: null },
    ]);
  },
);
