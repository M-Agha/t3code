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
const median = (list: ReadonlyArray<number>) =>
  list.toSorted((a, b) => a - b)[Math.floor((list.length - 1) / 2)] ?? Number.NaN;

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

/** 120 moves a second, as the phone's screen reports them, over 0.3 s. */
async function drag(cdp: CDPSession, [from, to]: readonly [number, number]) {
  const send = (type: "touchStart" | "touchMove" | "touchEnd", x?: number) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: x === undefined ? [] : [{ x, y: 500 }],
    });
  const moves = 36;
  const sent = [send("touchStart", from)];
  for (let n = 1; n <= moves; n += 1) {
    await NodeTimersPromises.setTimeout(1000 / 120);
    sent.push(send("touchMove", from + ((to - from) * n) / moves));
  }
  await Promise.all(sent);
  await send("touchEnd");
}

async function tap({ page, cdp }: { page: Page; cdp: CDPSession }, name: string) {
  const box = await page.getByRole("button", { name }).first().boundingBox();
  if (!box) throw new Error(`No button "${name}".`);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/**
 * What the screen drew between two times, both in ms: how many frames, and the longest wait of one for the
 * next, by the part it ends in. Its limits: a frame says that something moved and not what, so a sheet can
 * stand still while something else is drawn, as the page's rubber band (pictures tell); a wait that
 * outlasts the part shows in the count alone; and rest before a late frame counts as a wait.
 */
const drawnIn = (shown: ReadonlyArray<number>, from: number, to: number) => {
  const waits = shown.flatMap((at, n) =>
    at > from && at <= to ? [at - (shown[n - 1] ?? at)] : [],
  );
  return { frames: waits.length, wait: Math.max(0, ...waits) };
};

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
  const end = isTap ? undefined : main.findLast(({ args }) => args.data?.type === "touchend");
  const lift = end ? (end.ts - first.ts) / 1000 : 0;
  const finger = drawnIn(shown, 0, lift);
  const lifted = drawnIn(shown, lift, lift + AFTER_LIFT_MS);
  return {
    first: ((drawn[0] ?? Number.NaN) - first.ts) / 1000,
    worst: Math.max(...frames),
    later: Math.max(0, ...frames.slice(1)),
    late: frames.filter((ms) => ms > BUDGET_MS).length,
    total: frames.reduce((sum, ms) => sum + ms, 0),
    fingerFrames: finger.frames,
    fingerWait: finger.wait,
    liftedFrames: lifted.frames,
    liftedWait: lifted.wait,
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

/** A gesture the page did not take would else be timed as a fast one. */
async function expectSheet(
  { page, dir }: { page: Page; dir: string },
  isOpen: boolean,
  by: string,
) {
  const open = await page.locator('[role="dialog"][data-open]').count();
  if (open === (isOpen ? 1 : 0)) return;
  throw new Error(`"${by}" left ${open} sheets open in ${dir}, not ${isOpen ? "one" : "none"}.`);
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
      });
    }
    const traced = async (run: () => Promise<void>) => {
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
    // The first round is not counted: it loads what a first opening loads.
    for (let round = 0; round <= Number(values.rounds); round += 1) {
      for (const [name, way] of gestures) {
        for (const at of builds.keys()) {
          const build = builds[(at + round) % builds.length]!;
          await build.page.bringToFront();
          await build.cdp.send("Emulation.setCPUThrottlingRate", { rate: SLOWED });
          const events = await traced(async () => {
            if (isDrag(way)) await drag(build.cdp, way);
            else await tap(build, typeof way === "string" ? way : way.tap);
            await NodeTimersPromises.setTimeout(600);
          });
          await build.cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
          if (typeof way === "object" && !isDrag(way)) {
            await build.page.getByRole("button", { name: way.leaves }).waitFor({ timeout: 1_000 });
            // A closed card's inside is made anew a second later; the next opening finds it so.
            await NodeTimersPromises.setTimeout(1_000);
          } else await expectSheet(build, !name.endsWith("close"), name);
          if (typeof way === "string") {
            await build.page.goBack();
            await NodeTimersPromises.setTimeout(600);
            await expectSheet(build, false, `Back after ${name}`);
          }
          const got = read(events, !isDrag(way));
          if (round > 0) build.got.set(name, [...(build.got.get(name) ?? []), got]);
        }
      }
    }
    console.log(
      "Lowest / median of the rounds. The page's thread first, at a quarter of this speed; then the screen, " +
        "which draws a glide off that thread on through a long task there.",
    );
    for (const [name, way] of gestures) {
      for (const { dir, got } of builds) {
        const runs = got.get(name) ?? [];
        const of = (key: keyof ReturnType<typeof read>) => {
          const all = runs.map((run) => run[key]);
          return `${Math.min(...all).toFixed(0)} / ${median(all).toFixed(0)}`.padStart(9);
        };
        console.log(
          `${name.padEnd(13)} ${NodePath.basename(dir).padEnd(10)} first frame after ${of("first")} ms, worst ${of("worst")} ms, worst after the first ${of("later")} ms, ` +
            `${of("late")} over ${BUDGET_MS} ms, in all ${of("total")} ms, ${of("elements")} elements restyled, ` +
            `${of("renders")} renders of ChatView; the screen drew ` +
            (isDrag(way)
              ? `${of("fingerFrames")} frames under the finger, longest wait ${of("fingerWait")} ms, and `
              : "") +
            `${of("liftedFrames")} in the ${AFTER_LIFT_MS} ms after the lift, longest wait ${of("liftedWait")} ms`,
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
