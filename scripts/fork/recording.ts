// Fork: what measure.ts makes of its recordings, from the browser's own events and pictures to the line it
// prints, and what of it needs no browser. Data in, numbers out: recording.test.ts makes the data up.

export const PHONE = { width: 412, height: 915 };
/** One frame of the owner's phone, whose screen draws 120 a second under a finger. */
const BUDGET_MS = 8.3;
/** What moves once the finger has lifted is there by then; what is drawn later is not of the gesture. */
const AFTER_LIFT_MS = 400;

export interface TraceEvent {
  readonly name: string;
  readonly ph: string;
  readonly pid: number;
  readonly tid: number;
  readonly ts: number;
  readonly dur?: number;
  readonly args: { readonly elementCount?: number; readonly data?: { readonly type?: string } };
}

const median = (list: ReadonlyArray<number>) =>
  list.toSorted((a, b) => a - b)[Math.floor((list.length - 1) / 2)] ?? Number.NaN;

/** Of nothing seen it is not 0, the best there is. */
const longest = (list: ReadonlyArray<number>) => (list.length ? Math.max(...list) : Number.NaN);

/** Between two moves of the finger: the phone's screen reports 120 a second. */
const STEP_MS = 1000 / 120;
/**
 * A finger's moves over 0.3 s, and the lift one step after the last.
 * It does not wait for the page to have answered them: the finger would rest for that, and the sheet with it.
 */
export async function drag(
  send: (type: "touchStart" | "touchMove" | "touchEnd", x?: number) => Promise<unknown>,
  [from, to]: readonly [number, number],
  wait: (ms: number) => Promise<unknown>,
) {
  const moves = 36;
  const sent = [send("touchStart", from)];
  for (let n = 1; n <= moves; n += 1) {
    await wait(STEP_MS);
    sent.push(send("touchMove", from + ((to - from) * n) / moves));
  }
  await wait(STEP_MS);
  sent.push(send("touchEnd"));
  await Promise.all(sent);
}

/** Of each picture, read in a browser: the sheet's left and right edge in one number, and the mark's place; null: not there. */
export const READ_PICTURES = `(pictures) => Promise.all(pictures.map(async (data) => {
  const image = new Image();
  image.src = "data:image/jpeg;base64," + data;
  await image.decode();
  const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d");
  canvas.drawImage(image, 0, 0);
  const seen = (y, isIt) => {
    const row = canvas.getImageData(0, Math.round(y), image.width, 1).data;
    const at = [];
    for (let x = 0; x < image.width; x += 1) if (isIt(row[x * 4], row[x * 4 + 1], row[x * 4 + 2])) at.push(x);
    return at.length ? ((at[0] + at.at(-1) + 1) * ${PHONE.width}) / image.width : null;
  };
  const sheet = seen(image.height / 2, (red, green, blue) => red > 180 && green < 90 && blue > 180);
  const mark = seen(4, (red, green, blue) => red < 120 && green > 130 && blue < 120);
  return { sheet, mark: mark === null ? null : (mark - 4) / 2 };
}))`;
/**
 * This near its end a sheet creeps: a stop there is the glide's soft landing. In px of the edge that moves.
 * A stop just short of it is not seen either where the sheet then creeps on by less than `MOVED` a picture.
 */
const LANDED = 3;
/** Less than this is no movement: the edge of a JPEG shifts by 1 px where the page behind it changes. */
const MOVED = 2;
/**
 * A round with a longer time than this between two pictures may have missed a stop, and is in no number.
 * One picture missing is 33 to 34 ms, as in every round of "threads tap" on a real build: too short to feel.
 */
const BLIND_MS = 40;

export interface Picture {
  readonly sheet: number | null;
  readonly mark: number | null;
}
/** One gesture's pictures and what the page knows of it, in ms on the page's clock. */
export interface Film {
  readonly pictures: ReadonlyArray<Picture & { readonly at: number }>;
  /** When the mark set off, and when the finger came down and lifted. */
  readonly started: number;
  readonly down: number;
  readonly lift: number;
  /** Where the sheet came to rest; null: out of sight. */
  readonly rest: number | null;
}

/** Where the pictures show the sheet, and which of them is the first that has it at its end for good. */
const wayOf = ({ pictures, started, rest }: Film) => {
  // A sheet that is gone has gone by the side it was nearest to: that is a place too.
  const last = pictures.findLast(({ sheet }) => sheet !== null)?.sheet ?? 0;
  const side = last < PHONE.width ? 0 : 2 * PHONE.width;
  const places = pictures.flatMap(({ at, sheet, mark }) => {
    if (mark === null) return [];
    // The mark starts over every 400 ms: the turn is the one nearest to when the picture was taken.
    const turn = Math.round((at - started - mark) / 400);
    return [{ place: sheet ?? side, at: started + mark + turn * 400 }];
  });
  const end = rest ?? side;
  const landed = places.findLastIndex(({ place }) => Math.abs(place - end) > LANDED) + 1;
  return { places, end, landed };
};
/**
 * A film of a sheet at rest, once a picture shows it there: on a busy machine that one comes late, once a
 * quarter of a second. `read` gives the pictures that came since it was last asked.
 */
export async function filmToEnd(
  known: Omit<Film, "pictures">,
  read: () => Promise<Film["pictures"]>,
  wait: (ms: number) => Promise<unknown>,
): Promise<Film> {
  const pictures: Film["pictures"][number][] = [];
  for (let looks = 1; ; looks += 1) {
    await wait(100);
    pictures.push(...(await read()));
    const film = { ...known, pictures };
    const { places, landed } = wayOf(film);
    if (landed < places.length || looks === 20) return film;
  }
}

/**
 * When the sheet's edge first moved, in ms from the touch, and how long it then stood still, by the part
 * that ends in: from the picture that moved it to the last that has it there still.
 * A missing picture is no stand-still but may hide one (`BLIND_MS`); `gap` is the longest time between two.
 * In rounds of its own: taking pictures holds the browser up by about a frame.
 */
export function filmed(film: Film, by: string) {
  const { places, end, landed } = wayOf(film);
  if (landed === places.length)
    throw new Error(
      `"${by}" ended at ${end} px, and its last picture shows ${places.at(-1)?.place} px.`,
    );
  const moves: { at: number; stood: number }[] = [];
  let [from, last] = [places[0]!, places[0]!];
  for (const one of places.slice(1, landed + 1)) {
    if (Math.abs(one.place - from.place) >= MOVED) {
      moves.push({ at: one.at, stood: last.at - from.at });
      from = one;
    }
    last = one;
  }
  // What the edge did before its first movement is `first`.
  const stood = (some: typeof moves) => longest(some.map((move) => move.stood));
  const later = moves.slice(1);
  const steps = places.slice(1, landed + 1).map(({ at }, n) => at - places[n]!.at);
  return {
    first: (moves[0]?.at ?? Number.NaN) - film.down,
    finger: stood(later.filter(({ at }) => at <= film.lift)),
    lifted: stood(later.filter(({ at }) => at > film.lift)),
    // A step back is a stamp more than half a turn off: how long the gap was is not known.
    gap: steps.some((ms) => ms < 0) ? Number.NaN : longest(steps),
  };
}

/** One gesture, from its first move, its click or its first key until all is at rest: the main thread's work, and the screen's frames. */
export function timed(
  events: ReadonlyArray<TraceEvent>,
  heardAs: "touchmove" | "click" | "keydown",
) {
  const touches = events.filter(
    ({ name, args }) => name === "EventDispatch" && args.data?.type === heardAs,
  );
  const first = touches[0];
  if (!first) throw new Error("The page heard no finger.");
  const thread = events
    .filter(({ pid, tid }) => pid === first.pid && tid === first.tid)
    .toSorted((a, b) => a.ts - b.ts);
  const main = thread.filter(({ ts }) => ts >= first.ts);
  // The task that brought the first move started before it.
  const tasks = thread.filter(({ name, dur }) => name === "RunTask" && dur !== undefined);
  const busy = (from: number, to: number) =>
    tasks.reduce(
      (sum, { ts, dur = 0 }) => sum + Math.max(0, Math.min(to, ts + dur) - Math.max(from, ts)),
      0,
    ) / 1000;
  const drawn = main.filter(({ name }) => name === "Commit").map(({ ts, dur = 0 }) => ts + dur);
  const frames = drawn.map((at, n) => busy(drawn[n - 1] ?? first.ts, at));
  const styled = main.filter(({ name }) => name === "UpdateLayoutTree");
  // Drawn by the compositor's thread, so what glides without the page's thread draws on through a long
  // task there, which `worst` alone reads as a hitch.
  const shown = events
    .filter(({ name, pid, ts }) => name === "DrawFrame" && pid === first.pid && ts >= first.ts)
    .map(({ ts }) => (ts - first.ts) / 1000)
    .toSorted((a, b) => a - b);
  // As the page hears it. A tap's finger is down for no time.
  const up =
    heardAs !== "touchmove"
      ? first
      : main.findLast(
          ({ name, args }) => name === "EventDispatch" && args.data?.type === "touchend",
        );
  if (!up) throw new Error("The page heard no finger lift.");
  const lift = (up.ts - first.ts) / 1000;
  const end = lift + AFTER_LIFT_MS;
  // None in a part is a count, none in the whole trace is a trace that does not have them.
  const drew = (isIn: (at: number) => boolean) =>
    shown.length ? shown.filter(isIn).length : Number.NaN;
  // A frame says that something moved and not what (`filmed` tells); a wait is of the part it ends in.
  // One that outlasts the 400 ms is rest, unless the page's thread was busy through it.
  const waits = shown.slice(1).map((at, n) => ({ from: shown[n]!, at, wait: at - shown[n]! }));
  const waited = (some: typeof waits) => longest(some.map(({ wait }) => wait));
  const isStall = ({ from, at, wait }: (typeof waits)[number]) =>
    from <= end && busy(first.ts + from * 1000, first.ts + at * 1000) > 0.8 * wait;
  return {
    first: ((drawn[0] ?? Number.NaN) - first.ts) / 1000,
    worst: longest(frames),
    later: longest(frames.map((ms, n) => (n > 0 ? ms : 0))),
    late: frames.filter((ms) => ms > BUDGET_MS).length,
    total: frames.reduce((sum, ms) => sum + ms, 0),
    fingerFrames: drew((at) => at <= lift),
    fingerWait: waited(waits.filter(({ at }) => at <= lift)),
    liftedFrames: drew((at) => at > lift && at <= end),
    liftedWait: waited(waits.filter((one) => one.at > lift && (one.at <= end || isStall(one)))),
    renders: main.filter(({ name }) => name === "ChatView renders").length,
    elements: styled.reduce((sum, { args }) => sum + (args.elementCount ?? 0), 0),
  };
}

export interface Look {
  readonly isThere: boolean;
  /** null: gone. */
  readonly place: number | null;
  readonly says: string;
}
/**
 * Waits until what a gesture moved is where it belongs, at two looks in the same place, and says where. A
 * gesture the page did not take, or a sheet stuck on its way, would else be timed as a fast one. It looks
 * inside the recording, so that this holds a freeze to its end: a few of the elements restyled are the looks'.
 */
export async function atRest(
  look: () => Promise<Look>,
  by: string,
  wait: (ms: number) => Promise<unknown>,
) {
  let before: number | null | undefined;
  for (let looks = 0; ; looks += 1) {
    const { isThere, place, says } = await look();
    if (isThere && place === before) return place;
    if (looks === 20) throw new Error(`"${by}" left ${says}.`);
    before = isThere ? place : undefined;
    await wait(100);
  }
}

type Timed = ReturnType<typeof timed>;
type Filmed = ReturnType<typeof filmed>;
/**
 * A gesture's line, from every round of it. The first is in no number: it loads what a first opening loads.
 * The question card has no edge to follow, so it has no films.
 */
export function lineOf(gesture: {
  readonly name: string;
  readonly build: string;
  readonly isDrag: boolean;
  readonly timed: ReadonlyArray<Timed>;
  readonly filmed: ReadonlyArray<Filmed> | null;
}) {
  const { name, build, isDrag } = gesture;
  const both = (all: ReadonlyArray<number>) => {
    const known = all.filter((ms) => !Number.isNaN(ms));
    const lost = all.length - known.length;
    const lowest = known.length ? Math.min(...known) : Number.NaN;
    return (
      `${lowest.toFixed(0)} / ${median(known).toFixed(0)}`.padStart(9) +
      (lost ? ` (none seen in ${lost} of ${all.length} rounds)` : "")
    );
  };
  const of = (key: keyof Timed) => both(gesture.timed.slice(1).map((round) => round[key]));
  const films = gesture.filmed?.slice(1);
  const sighted = films?.filter(({ gap }) => gap <= BLIND_MS) ?? [];
  const still = (key: keyof Filmed) => both(sighted.map((round) => round[key]));
  // From the finger's first move, which comes a step after the touch.
  const firsts = sighted.map(({ first }) => first - (isDrag ? STEP_MS : 0));
  const blind = (films?.length ?? 0) - sighted.length;
  const gaps = films?.map(({ gap }) => gap).filter((gap) => !Number.isNaN(gap)) ?? [];
  return (
    `${name.padEnd(13)} ${build.padEnd(10)} first frame after ${of("first")} ms, worst ${of("worst")} ms, worst after the first ${of("later")} ms, ` +
    `${of("late")} over ${BUDGET_MS} ms, in all ${of("total")} ms, ${of("elements")} elements restyled, ` +
    `${of("renders")} renders of ChatView; the screen drew ` +
    (isDrag
      ? `${of("fingerFrames")} frames under the finger, longest wait ${of("fingerWait")} ms, and `
      : "") +
    `${of("liftedFrames")} in the ${AFTER_LIFT_MS} ms after the lift, longest wait ${of("liftedWait")} ms` +
    (films
      ? `; in pictures the sheet's edge first moved after ${both(firsts)} ms, then stood still for ` +
        (isDrag ? `${still("finger")} ms under the finger and ` : "") +
        `${still("lifted")} ms after the lift, longest gap between two pictures ${longest(gaps).toFixed(0)} ms` +
        (blind ? ` (${blind} of ${films.length} rounds left out: too few pictures)` : "") +
        (sighted.length ? "" : ". Measure again: no round saw enough")
      : "")
  );
}
