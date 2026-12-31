// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a plain Node script, as the rest of scripts/fork.
// Fork: a production build, as full as the owner's, on a phone's screen with the processor slowed four
// times. FORK.md, "Before a change goes out". It measures GESTURES; what else moves gets a line there.
//   node scripts/fork/measure.ts build <dir>       builds this checkout for it, into a new or empty folder
//   node scripts/fork/measure.ts <dir> [<dir>…]    measures builds in turns, --rounds 5 --only card --settings '{"panelAnimationDurationMs":200}'
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { type CDPSession, chromium, type Page } from "playwright-core";

const SLOWED = 4;
/** One frame of the owner's phone, whose screen draws 120 a second under a finger. */
const BUDGET_MS = 8.3;
/** What moves once the finger has lifted is there by then; what is drawn later is not of the gesture. */
const AFTER_LIFT_MS = 400;
const ORIGIN = "http://measured.test";
const PHONE = { width: 412, height: 915 };

/**
 * A finger from one x to another, halfway up the page, or the name of the button it taps. Each starts
 * where the one before it ended; what a tap opened is closed by Back, unmeasured, or by its own button
 * where that has another name once it `leaves` (the question card).
 */
const GESTURES = {
  "threads open": [60, 370],
  "threads close": [280, 20],
  "panel open": [350, 40],
  "panel close": [90, 400],
  "threads tap": "Toggle main sidebar",
  "panel tap": "Toggle right panel",
  "card open": { tap: "Show Q1", leaves: "Hide Q1" },
  "card close": { tap: "Hide Q1", leaves: "Show Q1" },
} as const;

type Way = (typeof GESTURES)[keyof typeof GESTURES];
const isDrag = (way: Way): way is Extract<Way, readonly [number, number]> => Array.isArray(way);
/** All but the question card, which has no edge to follow. */
const movesSheet = (way: Way): way is Exclude<Way, { readonly tap: string }> =>
  typeof way === "string" || isDrag(way);

/** One of the browser's pictures of the page, as `Page.screencastFrame` brings it. */
interface PictureEvent {
  readonly data: string;
  readonly metadata: { readonly timestamp?: number };
  readonly sessionId: number;
}

interface TraceEvent {
  readonly name: string;
  readonly ph: string;
  readonly pid: number;
  readonly tid: number;
  readonly ts: number;
  readonly dur?: number;
  readonly args: { readonly elementCount?: number; readonly data?: { readonly type?: string } };
}

const { values, positionals } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: {
    settings: { type: "string", default: "{}" },
    rounds: { type: "string", default: "5" },
    only: { type: "string", default: "" },
  },
});
if (!/^[1-9]\d*$/.test(values.rounds)) {
  throw new Error(`--rounds takes a whole number from 1 up, not "${values.rounds}".`);
}
const gestures = Object.entries(GESTURES).filter(([name]) => name.startsWith(values.only));
if (gestures.length === 0) throw new Error(`No gesture starts with "${values.only}".`);
for (const [name] of gestures) {
  const other = name.replace(/open$|close$/, (end) => (end === "open" ? "close" : "open"));
  if (!gestures.some(([one]) => one === other))
    throw new Error(`"${name}" starts where "${other}" ends: --only has to take both.`);
}
const median = (list: ReadonlyArray<number>) =>
  list.toSorted((a, b) => a - b)[Math.floor((list.length - 1) / 2)] ?? Number.NaN;

/** Of nothing seen it is not 0, the best there is. */
const longest = (list: ReadonlyArray<number>) => (list.length ? Math.max(...list) : Number.NaN);

/** Where a build may go, links followed: a folder outside this checkout with nothing in it to lose. */
function emptyFolder(dir: string, root: string) {
  const path = NodePath.resolve(dir);
  const real = NodeFS.existsSync(path)
    ? NodeFS.realpathSync(path)
    : NodePath.join(NodeFS.realpathSync(NodePath.dirname(path)), NodePath.basename(path));
  if (`${real}${NodePath.sep}`.startsWith(`${NodeFS.realpathSync(root)}${NodePath.sep}`)) {
    throw new Error(`${real} lies in this checkout. Name a folder outside it.`);
  }
  if (NodeFS.existsSync(real) && NodeFS.readdirSync(real).length > 0) {
    throw new Error(`${real} is not empty. Name a new folder: a build deletes nothing.`);
  }
  return real;
}

function build(dir: string) {
  const root = NodePath.resolve(import.meta.dirname, "../..");
  const { status, error } = NodeChildProcess.spawnSync(
    "vp",
    [
      "build",
      "--config",
      NodeURL.fileURLToPath(new URL("./measure.vite.config.ts", import.meta.url)),
      "apps/web",
    ],
    { cwd: root, stdio: "inherit", env: { ...process.env, MEASURE_OUT: emptyFolder(dir, root) } },
  );
  if (error) throw error;
  process.exitCode = status ?? 1;
}

/** Between two moves of the finger: the phone's screen reports 120 a second. */
const STEP_MS = 1000 / 120;
/**
 * A finger's moves over 0.3 s, and the lift one step after the last.
 * It does not wait for the page to have answered them: the finger would rest for that, and the sheet with it.
 */
async function drag(cdp: CDPSession, [from, to]: readonly [number, number]) {
  const send = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: x === undefined ? [] : [{ x, y: 500 }],
    });
  const moves = 36;
  const sent = [send("touchStart", from)];
  for (let n = 1; n <= moves; n += 1) {
    await NodeTimersPromises.setTimeout(STEP_MS);
    sent.push(send("touchMove", from + ((to - from) * n) / moves));
  }
  await NodeTimersPromises.setTimeout(STEP_MS);
  sent.push(send("touchEnd"));
  await Promise.all(sent);
}

async function tap({ page, cdp }: { page: Page; cdp: CDPSession }, name: string) {
  const box = await page.getByRole("button", { name }).first().boundingBox();
  if (!box) throw new Error(`No button "${name}".`);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/**
 * What makes a sheet's place and the time legible in a picture: the sheets in one colour, and along the top
 * a mark that the browser moves by itself, 1 px a ms. So a picture tells which frame it is of; when it was
 * taken says that only to a frame or two.
 */
const LEGIBLE = `(() => {
  const strip = document.createElement("div");
  strip.style.cssText = "position: fixed; inset: 0 0 auto; height: 12px; background: #000; z-index: 2147483647; pointer-events: none";
  strip.innerHTML = \`<style>:is([role=dialog], [data-kept-ready])::after { content: "" !important;
    display: block !important; position: absolute !important; inset: 0 !important; z-index: 2147483646 !important;
    background: #f0f !important; opacity: 1 !important; pointer-events: none }</style>
    <div style="width: 4px; height: 12px; background: #0f0"></div>\`;
  document.documentElement.append(strip);
  const clock = strip.lastElementChild.animate(
    { transform: ["none", "translateX(400px)"] }, { duration: 400, iterations: Infinity });
  const heard = ({ type, timeStamp }) => { legible[type] = type === "touchend" ? performance.now() : timeStamp; };
  for (const type of ["touchstart", "touchend"]) addEventListener(type, heard, true);
  window.legible = { clock, remove() {
    for (const type of ["touchstart", "touchend"]) removeEventListener(type, heard, true);
    clock.cancel(); // Detached it would run on, and every later round restyle for it.
    strip.remove();
    delete window.legible;
  } };
})()`;
/** Of each picture: the sheet's left and right edge in one number, and the mark's place; null: not there. */
const READ_PICTURES = `(pictures) => Promise.all(pictures.map(async (data) => {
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
  return [sheet, mark === null ? null : (mark - 4) / 2];
}))`;
/** This near its end a sheet creeps: a stop there is the glide's soft landing. In px of the edge that moves. */
const LANDED = 3;
/** Less than this is no movement: the edge of a JPEG shifts by 1 px where the page behind it changes. */
const MOVED = 2;
/**
 * A round with a longer time than this between two pictures may have missed a stop, and is in no number.
 * One picture missing is 33 to 34 ms, as in every round of "threads tap" on a real build: too short to feel.
 */
const BLIND_MS = 40;

/**
 * When the sheet's edge first moved, in ms from the finger's first move or the tap, and how long it then
 * stood still, by the part that ends in: from the picture that moved it to the last that has it there still.
 * A missing picture is no stand-still but may hide one (`BLIND_MS`); `gap` is the longest time between two.
 * In rounds of its own: taking pictures holds the browser up by about a frame.
 */
async function pictured(
  { page, cdp }: { page: Page; cdp: CDPSession },
  name: string,
  way: Way,
  run: () => Promise<number | null>,
) {
  const pictures: { readonly at: number; readonly data: string }[] = [];
  const keep = ({ data, metadata, sessionId }: PictureEvent) => {
    pictures.push({ at: (metadata.timestamp ?? Number.NaN) * 1000, data });
    void cdp.send("Page.screencastFrameAck", { sessionId });
  };
  await page.evaluate(LEGIBLE);
  cdp.on("Page.screencastFrame", keep);
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    maxWidth: PHONE.width,
    maxHeight: PHONE.height,
  });
  const rest = await run();
  // The page is there; the pictures of it are a few frames behind.
  await NodeTimersPromises.setTimeout(100);
  await cdp.send("Page.stopScreencast");
  cdp.off("Page.screencastFrame", keep);
  const [down, lift, started, origin] = await page.evaluate<[number, number, number, number]>(
    "[legible.touchstart, legible.touchend, legible.clock.startTime, performance.timeOrigin]",
  );
  await page.evaluate("legible.remove()");
  const reader = await page.context().newPage();
  const read = await reader.evaluate<ReadonlyArray<readonly [number | null, number | null]>>(
    `(${READ_PICTURES})(${JSON.stringify(pictures.map(({ data }) => data))})`,
  );
  await reader.close();
  // A sheet that is gone has gone by the side it was nearest to: that is a place too.
  const seen = read.map(([place]) => place).filter((place) => place !== null);
  const sideOf = (place = 0) => (place < PHONE.width ? 0 : 2 * PHONE.width);
  const places = read.flatMap(([place, mark], n) => {
    if (mark === null) return [];
    // The mark starts over every 400 ms: the turn is the one nearest to when the picture was taken.
    const turn = Math.round((pictures[n]!.at - origin - started - mark) / 400);
    return [{ place: place ?? sideOf(seen.at(-1)), at: started + mark + turn * 400 }];
  });
  const end = rest ?? sideOf(seen.at(-1));
  const landed = places.findLastIndex(({ place }) => Math.abs(place - end) > LANDED) + 1;
  if (landed === places.length)
    throw new Error(
      `"${name}" ended at ${end} px, and its last picture shows ${places.at(-1)?.place} px.`,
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
  return {
    first: (moves[0]?.at ?? Number.NaN) - down - (isDrag(way) ? STEP_MS : 0),
    finger: stood(later.filter(({ at }) => at <= lift)),
    lifted: stood(later.filter(({ at }) => at > lift)),
    gap: longest(places.slice(1, landed + 1).map(({ at }, n) => at - places[n]!.at)),
  };
}

/** One gesture, from its first move or its click until all is at rest: the main thread's work, and the screen's frames. */
function read(events: ReadonlyArray<TraceEvent>, isTap: boolean) {
  const touches = events.filter(
    ({ name, args }) =>
      name === "EventDispatch" && args.data?.type === (isTap ? "click" : "touchmove"),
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
  const up = isTap
    ? first
    : main.findLast(({ name, args }) => name === "EventDispatch" && args.data?.type === "touchend");
  if (!up) throw new Error("The page heard no finger lift.");
  const lift = (up.ts - first.ts) / 1000;
  const end = lift + AFTER_LIFT_MS;
  // A frame says that something moved and not what (`pictured` tells); a wait is of the part it ends in.
  // One that outlasts the 400 ms is rest, unless the page's thread was busy through it.
  const waits = shown.slice(1).map((at, n) => ({ from: shown[n]!, at, wait: at - shown[n]! }));
  const waited = (some: typeof waits) => longest(some.map(({ wait }) => wait));
  const isStall = ({ from, at, wait }: (typeof waits)[number]) =>
    from <= end && busy(first.ts + from * 1000, first.ts + at * 1000) > 0.8 * wait;
  return {
    first: ((drawn[0] ?? Number.NaN) - first.ts) / 1000,
    worst: Math.max(...frames),
    later: Math.max(0, ...frames.slice(1)),
    late: frames.filter((ms) => ms > BUDGET_MS).length,
    total: frames.reduce((sum, ms) => sum + ms, 0),
    fingerFrames: shown.filter((at) => at <= lift).length,
    fingerWait: waited(waits.filter(({ at }) => at <= lift)),
    liftedFrames: shown.filter((at) => at > lift && at <= end).length,
    liftedWait: waited(waits.filter((one) => one.at > lift && (one.at <= end || isStall(one)))),
    renders: main.filter(({ name }) => name === "ChatView renders").length,
    elements: styled.reduce((sum, { args }) => sum + (args.elementCount ?? 0), 0),
  };
}

async function openPage(page: Page, dir: string) {
  await page.route(`${ORIGIN}/**`, (route) => {
    const file = NodePath.join(dir, decodeURIComponent(new URL(route.request().url()).pathname));
    const isFile = NodeFS.statSync(file, { throwIfNoEntry: false })?.isFile() === true;
    return route.fulfill({ path: isFile ? file : NodePath.join(dir, "index.html") });
  });
  await page.addInitScript(
    (json) => localStorage.setItem("measure:settings", json),
    values.settings,
  );
  await page.goto(`${ORIGIN}/environment-render/measured-0`);
  await page
    .getByText(/^A failed upload is kept/)
    .last()
    .waitFor();
}

/** Of the sheets in view: how many say they are open, and both edges of the one that is, in one number. */
const IN_VIEW = `(() => {
  const inView = [...document.querySelectorAll("[role=dialog], [data-kept-ready]")].filter((sheet) => {
    const { left, right } = sheet.getBoundingClientRect();
    return right > left && right > 0 && left < innerWidth && sheet.checkVisibility({ visibilityProperty: true });
  });
  const { left = NaN, right = NaN } = inView[0]?.getBoundingClientRect() ?? {};
  return { open: document.querySelectorAll("[role=dialog][data-open]").length, inView: inView.length,
    place: left + right, isWhole: left > -1 && right < innerWidth + 1 };
})()`;
interface InView {
  readonly open: number;
  readonly inView: number;
  readonly place: number;
  readonly isWhole: boolean;
}

interface Look {
  readonly isThere: boolean;
  /** null: gone. */
  readonly place: number | null;
  readonly says: string;
}
const lookAtSheet =
  ({ page, dir }: { page: Page; dir: string }, isOpen: boolean) =>
  async (): Promise<Look> => {
    const { open, inView, place, isWhole } = await page.evaluate<InView>(IN_VIEW);
    return {
      isThere: isOpen ? open === 1 && inView === 1 && isWhole : open === 0 && inView === 0,
      place: isOpen ? place : null,
      says:
        `${open} sheets open in ${dir}, not ${isOpen ? "one" : "none"}, and ${inView} in view` +
        (inView ? `, its edges at ${place.toFixed(0)} px together` : ""),
    };
  };
const lookAtCard =
  ({ page, dir }: { page: Page; dir: string }, name: string) =>
  async (): Promise<Look> => {
    const tops = await page
      .getByRole("button", { name })
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().top));
    return { isThere: tops.length === 1, place: tops[0] ?? null, says: `no "${name}" in ${dir}` };
  };

/**
 * Waits until what a gesture moved is where it belongs, at two looks in the same place, and says where. A
 * gesture the page did not take, or a sheet stuck on its way, would else be timed as a fast one. It looks
 * inside the recording, so that this holds a freeze to its end: a few of the elements restyled are the looks'.
 */
async function atRest(look: () => Promise<Look>, by: string) {
  let before: number | null | undefined;
  for (let looks = 0; ; looks += 1) {
    const { isThere, place, says } = await look();
    if (isThere && place === before) return place;
    if (looks === 20) throw new Error(`"${by}" left ${says}.`);
    before = isThere ? place : undefined;
    await NodeTimersPromises.setTimeout(100);
  }
}

async function measure(dirs: ReadonlyArray<string>) {
  const browser = await chromium.launch();
  try {
    const tracing = await browser.newBrowserCDPSession();
    const builds = [];
    for (const dir of dirs) {
      const context = await browser.newContext({
        viewport: PHONE,
        deviceScaleFactor: 3,
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      await openPage(page, NodePath.resolve(dir));
      const cdp = await context.newCDPSession(page);
      // The panel as it is mostly left: on a list, not empty.
      await drag(cdp, GESTURES["panel open"]);
      await page.getByRole("dialog").getByText("Artifacts", { exact: true }).first().tap();
      await page.getByRole("dialog").getByRole("button", { name: "Close Artifacts" }).waitFor();
      await drag(cdp, GESTURES["panel close"]);
      // Closed and at rest: a sheet on its way out keeps the next finger.
      await NodeTimersPromises.setTimeout(600);
      builds.push({
        dir,
        page,
        cdp,
        got: new Map<string, ReturnType<typeof read>[]>(),
        stood: new Map<string, Awaited<ReturnType<typeof pictured>>[]>(),
      });
    }
    const traced = async (run: () => Promise<unknown>) => {
      const events: TraceEvent[] = [];
      const collect = ({ value }: { value: object[] }) =>
        void events.push(...(value as TraceEvent[]));
      tracing.on("Tracing.dataCollected", collect);
      await tracing.send("Tracing.start", {
        traceConfig: {
          includedCategories: [
            "devtools.timeline",
            "disabled-by-default-devtools.timeline",
            "disabled-by-default-devtools.timeline.frame",
            "blink.user_timing",
          ],
        },
      });
      await run();
      const done = new Promise((resolve) => tracing.once("Tracing.tracingComplete", resolve));
      await tracing.send("Tracing.end");
      await done;
      tracing.off("Tracing.dataCollected", collect);
      return events;
    };
    // The first round is not counted: it loads what a first opening loads. Each round goes through the
    // gestures twice, first timed and then in pictures, for a gesture starts where the last one ended.
    for (let turn = 0; turn < 2 * (Number(values.rounds) + 1); turn += 1) {
      const round = Math.floor(turn / 2);
      const isPictured = turn % 2 === 1;
      for (const [name, way] of gestures) {
        for (const at of builds.keys()) {
          const build = builds[(at + round) % builds.length]!;
          const go = async () => {
            if (isDrag(way)) await drag(build.cdp, way);
            else await tap(build, typeof way === "string" ? way : way.tap);
            await NodeTimersPromises.setTimeout(600);
            return atRest(
              movesSheet(way)
                ? lookAtSheet(build, !name.endsWith("close"))
                : lookAtCard(build, way.leaves),
              name,
            );
          };
          await build.page.bringToFront();
          await build.cdp.send("Emulation.setCPUThrottlingRate", { rate: SLOWED });
          if (!isPictured) {
            const got = read(await traced(go), !isDrag(way));
            if (round > 0) build.got.set(name, [...(build.got.get(name) ?? []), got]);
          } else if (movesSheet(way)) {
            const stood = await pictured(build, name, way, go);
            if (round > 0) build.stood.set(name, [...(build.stood.get(name) ?? []), stood]);
          } else await go();
          await build.cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
          // A closed card's inside is made anew a second later; the next opening finds it so.
          if (!movesSheet(way)) await NodeTimersPromises.setTimeout(1_000);
          if (typeof way === "string") {
            await build.page.goBack();
            await NodeTimersPromises.setTimeout(600);
            await atRest(lookAtSheet(build, false), `Back after ${name}`);
          }
        }
      }
    }
    console.log(
      "Lowest / median of the rounds. The page's thread first, at a quarter of this speed; then the screen, " +
        "which draws a glide off that thread on through a long task there. A wait or a stand-still counts " +
        "for the part it ends in, and starts with the first frame or movement.",
    );
    for (const [name, way] of gestures) {
      for (const { dir, got, stood } of builds) {
        const both = (all: ReadonlyArray<number>) => {
          const known = all.filter((ms) => !Number.isNaN(ms));
          const lost = all.length - known.length;
          const lowest = known.length ? Math.min(...known) : Number.NaN;
          return (
            `${lowest.toFixed(0)} / ${median(known).toFixed(0)}`.padStart(9) +
            (lost ? ` (none seen in ${lost} of ${all.length} rounds)` : "")
          );
        };
        const of = (key: keyof ReturnType<typeof read>) =>
          both((got.get(name) ?? []).map((run) => run[key]));
        const pictures = stood.get(name) ?? [];
        const sighted = pictures.filter(({ gap }) => gap <= BLIND_MS);
        const blind = pictures.length - sighted.length;
        const gaps = pictures.map(({ gap }) => gap).filter((gap) => !Number.isNaN(gap));
        const still = (key: keyof Awaited<ReturnType<typeof pictured>>) =>
          both(sighted.map((run) => run[key]));
        console.log(
          `${name.padEnd(13)} ${NodePath.basename(dir).padEnd(10)} first frame after ${of("first")} ms, worst ${of("worst")} ms, worst after the first ${of("later")} ms, ` +
            `${of("late")} over ${BUDGET_MS} ms, in all ${of("total")} ms, ${of("elements")} elements restyled, ` +
            `${of("renders")} renders of ChatView; the screen drew ` +
            (isDrag(way)
              ? `${of("fingerFrames")} frames under the finger, longest wait ${of("fingerWait")} ms, and `
              : "") +
            `${of("liftedFrames")} in the ${AFTER_LIFT_MS} ms after the lift, longest wait ${of("liftedWait")} ms` +
            (movesSheet(way)
              ? `; in pictures the sheet's edge first moved after ${still("first")} ms, then stood still for ` +
                (isDrag(way) ? `${still("finger")} ms under the finger and ` : "") +
                `${still("lifted")} ms after the lift, longest gap between two pictures ${longest(gaps).toFixed(0)} ms` +
                (blind
                  ? ` (${blind} of ${pictures.length} rounds left out: too few pictures)`
                  : "") +
                (sighted.length ? "" : ". Measure again: no round saw enough")
              : ""),
        );
      }
    }
  } finally {
    await browser.close();
  }
}

const [first, ...rest] = positionals;
if (first === "build" && rest[0]) build(rest[0]);
else if (first && first !== "build") await measure(positionals);
else throw new Error("measure.ts build <dir>, or measure.ts <dir> [<dir>…]");
