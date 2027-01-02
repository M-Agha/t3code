// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- a plain Node script, as the rest of scripts/fork.
// Fork: a production build, as full as the owner's, on a phone's screen with the processor slowed four
// times. FORK.md, "Before a change goes out". It measures GESTURES; what else moves gets a line there.
//   node scripts/fork/measure.ts build <dir>       builds this checkout for it, into a new or empty folder
//   node scripts/fork/measure.ts <dir> [<dir>…]    measures builds in turns, --rounds 5 --only card --size 360x780 --settings '{"panelAnimationDurationMs":200}'
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { type CDPSession, chromium, type Page } from "playwright-core";
import {
  atRest,
  drag,
  filmed,
  filmToEnd,
  lineOf,
  type Look,
  PHONE,
  type Picture,
  READ_PICTURES,
  timed,
  type TraceEvent,
} from "./recording.ts";

const SLOWED = 4;
const ORIGIN = "http://measured.test";

/**
 * A finger from one x to another, halfway up the page, or the name of the button it taps. Each starts
 * where the one before it ended; what a tap opened is closed by Back, unmeasured, or by its own button
 * where that has another name once it `leaves` (the question card). The message box closes by a tap on a
 * message, its `text`, and is `typed` in a key at a time, each round from empty.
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
  "box open": { tap: "Expand composer", leaves: "Submit message" },
  "box type": { typed: "Keep the failed uploads" },
  "box close": { text: /^A failed upload is kept/, leaves: "Expand composer" },
} as const;

type Way = (typeof GESTURES)[keyof typeof GESTURES];
const isDrag = (way: Way): way is Extract<Way, readonly [number, number]> => Array.isArray(way);
/** All but the question card and the message box, which have no edge to follow. */
const movesSheet = (
  way: Way,
): way is Exclude<Way, { readonly leaves: string } | { readonly typed: string }> =>
  typeof way === "string" || isDrag(way);

const heardAs = (way: Way) =>
  isDrag(way) ? "touchmove" : typeof way === "object" && "typed" in way ? "keydown" : "click";

/** One of the browser's pictures of the page, as `Page.screencastFrame` brings it. */
interface PictureEvent {
  readonly data: string;
  readonly metadata: { readonly timestamp?: number };
  readonly sessionId: number;
}

const { values, positionals } = NodeUtil.parseArgs({
  allowPositionals: true,
  options: {
    settings: { type: "string", default: "{}" },
    rounds: { type: "string", default: "5" },
    only: { type: "string", default: "" },
    size: { type: "string", default: `${PHONE.width}x${PHONE.height}` },
  },
});
if (!/^[1-9]\d*$/.test(values.rounds)) {
  throw new Error(`--rounds takes a whole number from 1 up, not "${values.rounds}".`);
}
const [, width, height] = /^(\d+)x(\d+)$/.exec(values.size) ?? [];
if (!width || !height) throw new Error(`--size takes 360x780, not "${values.size}".`);
const size = { width: Number(width), height: Number(height) };
const gestures = Object.entries(GESTURES).filter(([name]) => name.startsWith(values.only));
if (gestures.length === 0) throw new Error(`No gesture starts with "${values.only}".`);
// The swipes and the pictures of a sheet go by the width of PHONE.
if (size.width !== PHONE.width && gestures.some(([, way]) => movesSheet(way)))
  throw new Error(
    `The sheets are measured ${PHONE.width} px wide: --size needs --only card or box.`,
  );
for (const [name] of gestures) {
  const other = name.replace(/open$|close$/, (end) => (end === "open" ? "close" : "open"));
  if (!gestures.some(([one]) => one === other))
    throw new Error(`"${name}" starts where "${other}" ends: --only has to take both.`);
}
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

const wait = (ms: number) => NodeTimersPromises.setTimeout(ms);

const swipe = (cdp: CDPSession, way: readonly [number, number]) =>
  drag(
    (type, x) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: x === undefined ? [] : [{ x, y: 500 }],
      }),
    way,
    wait,
  );

async function tap({ page, cdp }: { page: Page; cdp: CDPSession }, name: string | RegExp) {
  const target =
    typeof name === "string"
      ? page.getByRole("button", { name }).first()
      : page.getByText(name).last();
  const box = await target.boundingBox();
  if (!box) throw new Error(`Nothing to tap: ${name}.`);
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
  // Until then the browser may draw it as on its way, and once more from its start.
  return clock.ready.then(() => {});
})()`;
/** Runs a gesture in front of the browser's pictures, and reads those in `reader`, a page beside it. */
async function pictured(
  { page, cdp }: { page: Page; cdp: CDPSession },
  reader: Page,
  run: () => Promise<number | null>,
) {
  const taken: { readonly at: number; readonly data: string }[] = [];
  const keep = ({ data, metadata, sessionId }: PictureEvent) => {
    taken.push({ at: (metadata.timestamp ?? Number.NaN) * 1000, data });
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
  const [down, lift, started, origin] = await page.evaluate<[number, number, number, number]>(
    "[legible.touchstart, legible.touchend, legible.clock.startTime, performance.timeOrigin]",
  );
  const read = async () => {
    const more = taken.splice(0);
    const seen = await reader.evaluate<ReadonlyArray<Picture>>(
      `(${READ_PICTURES})(${JSON.stringify(more.map(({ data }) => data))})`,
    );
    return seen.map((one, n) => ({ ...one, at: more[n]!.at - origin }));
  };
  const film = await filmToEnd({ started, down, lift, rest }, read, wait);
  await cdp.send("Page.stopScreencast");
  cdp.off("Page.screencastFrame", keep);
  await page.evaluate("legible.remove()");
  return film;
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
/** What a gesture leaves there: a button of that name, or the text typed in. */
const lookAtCard =
  ({ page, dir }: { page: Page; dir: string }, name: string, isText = false) =>
  async (): Promise<Look> => {
    const tops = await (
      isText ? page.getByText(name) : page.getByRole("button", { name })
    ).evaluateAll((all) => all.map((one) => one.getBoundingClientRect().top));
    return { isThere: tops.length === 1, place: tops[0] ?? null, says: `no "${name}" in ${dir}` };
  };

async function measure(dirs: ReadonlyArray<string>) {
  const browser = await chromium.launch();
  try {
    const tracing = await browser.newBrowserCDPSession();
    const builds = [];
    for (const dir of dirs) {
      const context = await browser.newContext({
        viewport: size,
        deviceScaleFactor: 3,
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      await openPage(page, NodePath.resolve(dir));
      const cdp = await context.newCDPSession(page);
      // The panel as it is mostly left: on a list, not empty. Its swipes go by the width of PHONE.
      if (size.width === PHONE.width) {
        await swipe(cdp, GESTURES["panel open"]);
        await page.getByRole("dialog").getByText("Artifacts", { exact: true }).first().tap();
        await page.getByRole("dialog").getByRole("button", { name: "Close Artifacts" }).waitFor();
        await swipe(cdp, GESTURES["panel close"]);
        // Closed and at rest: a sheet on its way out keeps the next finger.
        await wait(600);
      }
      builds.push({
        dir,
        page,
        cdp,
        timed: new Map<string, ReturnType<typeof timed>[]>(gestures.map(([name]) => [name, []])),
        filmed: new Map<string, ReturnType<typeof filmed>[]>(gestures.map(([name]) => [name, []])),
      });
    }
    const reader = await browser.newPage();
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
    // One round more than asked for: the first is in no number (`lineOf`). Each goes through the
    // gestures twice, first timed and then in pictures, for a gesture starts where the last one ended.
    // Where no sheet moves there is nothing to picture.
    for (let turn = 0; turn < 2 * (Number(values.rounds) + 1); turn += 1) {
      const round = Math.floor(turn / 2);
      const isPictured = turn % 2 === 1;
      if (isPictured && !gestures.some(([, way]) => movesSheet(way))) continue;
      for (const [name, way] of gestures) {
        for (const at of builds.keys()) {
          const build = builds[(at + round) % builds.length]!;
          const go = async () => {
            if (isDrag(way)) await swipe(build.cdp, way);
            else if (typeof way === "string") await tap(build, way);
            else if ("typed" in way) await build.page.keyboard.type(way.typed, { delay: 60 });
            else await tap(build, "tap" in way ? way.tap : way.text);
            await wait(600);
            return atRest(
              movesSheet(way)
                ? lookAtSheet(build, !name.endsWith("close"))
                : "typed" in way
                  ? lookAtCard(build, way.typed, true)
                  : lookAtCard(build, way.leaves),
              name,
              wait,
            );
          };
          await build.page.bringToFront();
          await build.cdp.send("Emulation.setCPUThrottlingRate", { rate: SLOWED });
          if (!isPictured) {
            build.timed.get(name)!.push(timed(await traced(go), heardAs(way)));
          } else if (movesSheet(way)) {
            const film = await pictured(build, reader, go);
            build.filmed.get(name)!.push(filmed(film, name));
          } else await go();
          await build.cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
          if (typeof way === "object" && "typed" in way) {
            await build.page.keyboard.press("ControlOrMeta+A");
            await build.page.keyboard.press("Delete");
          }
          // A closed card's inside is made anew a second later; the next opening finds it so.
          if (!movesSheet(way)) await wait(1_000);
          if (typeof way === "string") {
            await build.page.goBack();
            await wait(600);
            await atRest(lookAtSheet(build, false), `Back after ${name}`, wait);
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
      for (const build of builds) {
        console.log(
          lineOf({
            name,
            build: NodePath.basename(build.dir),
            isDrag: isDrag(way),
            timed: build.timed.get(name)!,
            filmed: movesSheet(way) ? build.filmed.get(name)! : null,
          }),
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
