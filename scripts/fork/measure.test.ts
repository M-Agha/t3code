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
