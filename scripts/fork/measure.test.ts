// oxlint-disable effecttsgo/node-builtin-import -- a plain Node script's test, as the rest of scripts/fork.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { chromium } from "playwright-core";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

const ROOT = NodePath.resolve(import.meta.dirname, "../..");
let temp = "";
beforeEach(() => {
  temp = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "measure-test-")));
  // Stands in for Vite+: writes down where it was told to build.
  NodeFS.mkdirSync(NodePath.join(temp, "bin"));
  NodeFS.writeFileSync(
    NodePath.join(temp, "bin/vp"),
    `#!/bin/sh\nprintf %s "$MEASURE_OUT" > "${temp}/built"\n`,
    { mode: 0o755 },
  );
});
afterEach(() => NodeFS.rmSync(temp, { recursive: true }));

const run = (args: ReadonlyArray<string>, path = NodePath.join(temp, "bin")) =>
  NodeChildProcess.spawnSync(
    process.execPath,
    [NodeURL.fileURLToPath(new URL("./measure.ts", import.meta.url)), ...args],
    { cwd: temp, encoding: "utf8", env: { ...process.env, PATH: path } },
  );
const builtTo = () => {
  const file = NodePath.join(temp, "built");
  return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8") : null;
};

describe("measure.ts build", () => {
  it("builds into a new folder and into an empty one, by its real path", () => {
    NodeFS.mkdirSync(NodePath.join(temp, "empty"));
    NodeFS.symlinkSync("empty", NodePath.join(temp, "link"));
    for (const [dir, real] of [
      ["new", "new"],
      ["link", "empty"],
    ] as const) {
      expect(run(["build", dir])).toMatchObject({ status: 0, stderr: "" });
      expect(builtTo()).toBe(NodePath.join(temp, real));
    }
  });

  it("refuses a folder that holds anything, also through a link, and leaves it as it is", () => {
    const file = NodePath.join(temp, "kept/letter.txt");
    NodeFS.mkdirSync(NodePath.dirname(file));
    NodeFS.writeFileSync(file, "Dear");
    NodeFS.symlinkSync("kept", NodePath.join(temp, "link"));
    for (const dir of ["kept", "link", "."]) {
      const { status, stderr } = run(["build", dir]);
      expect(status).toBe(1);
      expect(stderr).toContain("is not empty");
    }
    expect(builtTo()).toBeNull();
    expect(NodeFS.readFileSync(file, "utf8")).toBe("Dear");
  });

  it("refuses this checkout, a folder above it and a new one in it, also through a link", () => {
    NodeFS.symlinkSync(ROOT, NodePath.join(temp, "link"));
    for (const [dir, why] of [
      [ROOT, "lies in this checkout"],
      [NodePath.join(ROOT, "measured-build"), "lies in this checkout"],
      ["link/measured-build", "lies in this checkout"],
      [NodePath.dirname(ROOT), "is not empty"],
    ] as const) {
      const { status, stderr } = run(["build", dir]);
      expect(status).toBe(1);
      expect(stderr).toContain(why);
    }
    expect(builtTo()).toBeNull();
  });

  it("says that there is no vp, where there is none", () => {
    const { status, stderr } = run(["build", "new"], NodePath.join(temp, "nowhere"));
    expect(status).toBe(1);
    expect(stderr).toContain("spawnSync vp ENOENT");
  });
});

const hasBrowser = NodeFS.existsSync(chromium.executablePath());
/** A page that looks as the app does while it is set up, whose sheet no finger moves by itself. */
const stillPage = (dialog: string) =>
  `<meta name="viewport" content="width=device-width"><p>A failed upload is kept</p>
  <button aria-label="Toggle main sidebar" onclick="history.pushState(null, '')">=</button>
  <div role="dialog" ${dialog}><span ontouchend="event.stopPropagation()">Artifacts</span>
  <button aria-label="Close Artifacts">x</button></div>`;
/** Every finger opens or closes that sheet, and Back does nothing. */
const DEAF_TO_BACK = `<script>addEventListener("touchend", () =>
  document.querySelector("[role=dialog]").toggleAttribute("data-open"))</script>`;
it.skipIf(!hasBrowser).each([
  ["opens nothing", "", '"threads open" left 0 sheets open'],
  ["closes nothing", "data-open", '"threads close" left 1 sheets open'],
  ["Back does not undo", "", '"Back after threads tap" left 1 sheets open', DEAF_TO_BACK],
])("measure.ts stops at a gesture that %s, and names it", (_, dialog, why, script = "") => {
  NodeFS.writeFileSync(NodePath.join(temp, "index.html"), stillPage(dialog) + script);
  const { status, stdout, stderr } = run([".", "--rounds=1"]);
  expect(stderr).toContain(why);
  expect({ status, stdout }).toEqual({ status: 1, stdout: "" });
});

const SHEET = 'style="position: relative; width: 150px; height: 600px; background: silver"';
/** Goes most of its way, stands still for 280 ms this near its end, and goes the rest. */
const stopsShort = (px: number) =>
  `{ transform: ["none", "translateX(${150 - px}px)", "translateX(${150 - px}px)", "translateX(150px)"],
    offset: [0, 0.2, 0.9, 1] }, { duration: 400, fill: "forwards" }`;
const GLIDES = {
  margin: `{ marginLeft: ["0px", "150px"] }, { duration: 300, fill: "forwards" }`,
  transform: `{ transform: ["none", "translateX(150px)"] }, { duration: 300, fill: "forwards" }`,
  "3 px short": stopsShort(3),
  "1 px short": stopsShort(1),
};
/**
 * After the lift the page's thread draws a glide by `margin`, the browser alone one by `transform`.
 * Work comes in a frame of the page, as a render does; with none, the page draws once more 500 ms after the lift.
 * No rubber band: the browser would draw that through the work, as it does what turns `beside`.
 */
const glidingPage = (
  glide: keyof typeof GLIDES,
  workAt: "first move" | "finger" | "glide" | "none",
  beside: string,
) =>
  `${stillPage(SHEET)}${beside}<style>html { overscroll-behavior: none }</style><script>
  const sheet = document.querySelector("[role=dialog]");
  const work = (ms) => { for (const end = performance.now() + ms; performance.now() < end; ); };
  let from = 0, moves = 0;
  addEventListener("touchstart", (event) => {
    from = event.touches[0].clientX; moves = 0;
  });
  addEventListener("touchmove", (event) => {
    // Not when the finger lands: that would be drawn just before the first move's work, or just after.
    for (const over of sheet.getAnimations()) over.cancel();
    sheet.style.marginLeft = event.touches[0].clientX / 9 + "px";
    moves += 1;
    if ("${workAt}" === "first move" && moves === 1) work(150);
    if ("${workAt}" === "finger" && moves === 9) work(200);
  });
  addEventListener("touchend", (event) => {
    sheet.toggleAttribute("data-open", event.changedTouches[0].clientX > from);
    sheet.animate(${GLIDES[glide]});
    if ("${workAt}" === "glide") setTimeout(() => requestAnimationFrame(() => work(200)), 80);
    if ("${workAt}" === "none") setTimeout(() => {
      document.body.style.background = document.body.style.background ? "" : "tan";
    }, 500);
  });</script>`;
const BESIDE = `<i id="beside" style="position: absolute; right: 0; width: 9px; height: 9px; background: red"></i>
  <script>beside.animate({ transform: ["none", "rotate(1turn)"] }, { duration: 999, iterations: Infinity })</script>`;
it.skipIf(!hasBrowser).each([
  [
    "a glide on the page's thread stands still for its work",
    "margin",
    "glide",
    "",
    ["lifted", "liftedEdge"],
  ],
  [
    "and stands no less where something beside it is drawn on",
    "margin",
    "glide",
    BESIDE,
    ["liftedEdge"],
  ],
  ["a glide off the page's thread goes on through the same work", "transform", "glide", "", []],
  [
    "work under the finger is a wait there, not after it",
    "transform",
    "finger",
    "",
    ["finger", "fingerEdge"],
  ],
  ["the time to the first frame is no wait of one for the next", "transform", "first move", "", []],
  ["what is drawn long after the lift is not the gesture's", "transform", "none", "", []],
  ["a stop just before the end is a stop", "3 px short", "none", BESIDE, ["liftedEdge"]],
  ["and the last pixel's creep is a soft landing", "1 px short", "none", BESIDE, []],
] as const)("measure.ts tells what the screen draws: %s", (_, glide, workAt, beside, stands) => {
  NodeFS.writeFileSync(NodePath.join(temp, "index.html"), glidingPage(glide, workAt, beside));
  const { stdout, stderr } = run([".", "--rounds=3", "--only=threads open"]);
  expect(stderr).toBe("");
  const drew =
    /the screen drew +(\d+) .*? under the finger, longest wait +(\d+) .*? and +(\d+) .*? after the lift, longest wait +(\d+) .*? stood still for +(\d+) .*? under the finger and +(\d+) /.exec(
      stdout,
    );
  const [fingerFrames, finger, liftedFrames, lifted, fingerEdge, liftedEdge] = (drew ?? [])
    .slice(1)
    .map(Number);
  expect(fingerFrames).toBeGreaterThan(2);
  expect(liftedFrames).toBeGreaterThan(2);
  // The lowest of three rounds: a busy machine adds to a wait and takes nothing from the 200 ms of work.
  const waits = { finger, lifted, fingerEdge, liftedEdge };
  for (const [part, wait] of Object.entries(waits)) {
    if (stands.some((name) => name === part)) expect(wait, part).toBeGreaterThanOrEqual(190);
    else expect(wait, part).toBeLessThan(120);
  }
  // The page's thread says the same of work that comes after its first frame.
  if (workAt === "finger" || workAt === "glide")
    expect(Number(/worst after the first +(\d+)/.exec(stdout)?.[1])).toBeGreaterThanOrEqual(190);
});

/** Its last moves cost the page 200 ms, and it opens only for a finger that has not rested before it lifts. */
const BUSY_AT_THE_END = `<style>html { overscroll-behavior: none }</style><script>
  const sheet = document.querySelector("[role=dialog]");
  let last, worked;
  addEventListener("touchstart", () => { worked = false; sheet.removeAttribute("data-open"); });
  addEventListener("touchmove", (event) => {
    last = event.timeStamp;
    if (worked || event.touches[0].clientX < 330) return;
    worked = true;
    for (const end = performance.now() + 200; performance.now() < end; );
  });
  addEventListener("touchend", (event) => {
    if (event.timeStamp - last < 100) sheet.setAttribute("data-open", "");
  });</script>`;
it.skipIf(!hasBrowser)(
  "measure.ts lifts its finger on time, whatever the page is busy with",
  () => {
    NodeFS.writeFileSync(NodePath.join(temp, "index.html"), stillPage(SHEET) + BUSY_AT_THE_END);
    const { stdout, stderr } = run([".", "--rounds=1", "--only=threads open"]);
    expect(stderr).toBe("");
    // This sheet opens where it is: an edge that no picture saw move is no edge that never stood still.
    expect(stdout).toMatch(
      /stood still for +NaN \/ +NaN ms under the finger and +NaN \/ +NaN ms after/,
    );
  },
);

it("measure.ts refuses an --only that no gesture starts with", () => {
  const { status, stderr } = run(["a-build", "--only=cart"]);
  expect(status).toBe(1);
  expect(stderr).toContain('No gesture starts with "cart".');
});

it.each(["0", "x", "2.5", "-1", ""])("measure.ts refuses --rounds=%s", (rounds) => {
  const { status, stderr } = run(["a-build", `--rounds=${rounds}`]);
  expect(status).toBe(1);
  expect(stderr).toContain("--rounds takes a whole number from 1 up");
});
