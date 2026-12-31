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

/**
 * A sheet that a finger draws by the page, and that glides on for 300 ms once it has lifted: by its
 * `margin`, which the page's thread draws, or by its `transform`, which the browser draws without it.
 * 200 ms of work come in the middle of the one or the other, in a frame of the page, as a render does.
 * No rubber band after the lift: the browser would draw that through the work.
 */
const glidingPage = (glide: "margin" | "transform", workAt: "finger" | "glide") =>
  `${stillPage('style="width: 200px; background: silver"')}<style>html { overscroll-behavior: none }</style><script>
  const sheet = document.querySelector("[role=dialog]");
  const work = () => { for (const end = performance.now() + 200; performance.now() < end; ); };
  let from = 0, moves = 0;
  addEventListener("touchstart", (event) => { from = event.touches[0].clientX; moves = 0; });
  addEventListener("touchmove", (event) => {
    sheet.style.marginLeft = event.touches[0].clientX / 9 + "px";
    if ("${workAt}" === "finger" && ++moves === 9) work();
  });
  addEventListener("touchend", (event) => {
    sheet.toggleAttribute("data-open", event.changedTouches[0].clientX > from);
    sheet.animate("${glide}" === "margin" ? { marginLeft: ["0px", "150px"] }
      : { transform: ["none", "translateX(150px)"] }, 300);
    if ("${workAt}" === "glide") setTimeout(() => requestAnimationFrame(work), 80);
  });</script>`;
it.skipIf(!hasBrowser).each([
  ["a glide on the page's thread stands still for its work", "margin", "glide", "lifted"],
  ["a glide off the page's thread is drawn on through the same work", "transform", "glide", null],
  ["work under the finger is a wait there, not after it", "transform", "finger", "finger"],
] as const)("measure.ts tells what the screen draws: %s", (_, glide, workAt, stands) => {
  NodeFS.writeFileSync(NodePath.join(temp, "index.html"), glidingPage(glide, workAt));
  const { stdout, stderr } = run([".", "--rounds=3", "--only=threads open"]);
  expect(stderr).toBe("");
  const drew =
    /the screen drew +(\d+) .*? under the finger, longest wait +(\d+) .*? and +(\d+) .*? after the lift, longest wait +(\d+) /.exec(
      stdout,
    );
  const [fingerFrames, finger, liftedFrames, lifted] = (drew ?? []).slice(1).map(Number);
  expect(fingerFrames).toBeGreaterThan(2);
  expect(liftedFrames).toBeGreaterThan(2);
  // The lowest of three rounds: a busy machine adds to a wait and takes nothing from the 200 ms of work.
  for (const [part, wait] of Object.entries({ finger, lifted })) {
    if (part === stands) expect(wait, part).toBeGreaterThanOrEqual(190);
    else expect(wait, part).toBeLessThan(120);
  }
  // The page's thread says the same of all three.
  expect(Number(/worst after the first +(\d+)/.exec(stdout)?.[1])).toBeGreaterThanOrEqual(190);
});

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
