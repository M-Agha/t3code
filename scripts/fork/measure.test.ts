// oxlint-disable effecttsgo/node-builtin-import -- a plain Node script's test, as the rest of scripts/fork.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStreamConsumers from "node:stream/consumers";
import * as NodeURL from "node:url";
import { chromium } from "playwright-core";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const ROOT = NodePath.resolve(import.meta.dirname, "../..");
const SCRIPT = NodeURL.fileURLToPath(new URL("./measure.ts", import.meta.url));
let temp = "";
beforeEach(() => {
  const dir = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "measure-test-")),
  );
  temp = dir;
  // Stands in for Vite+: writes down where it was told to build.
  NodeFS.mkdirSync(NodePath.join(temp, "bin"));
  NodeFS.writeFileSync(
    NodePath.join(temp, "bin/vp"),
    `#!/bin/sh\nprintf %s "$MEASURE_OUT" > "${temp}/built"\n`,
    { mode: 0o755 },
  );
  // Its own folder: of cases side by side `temp` is the last one's.
  return () => NodeFS.rmSync(dir, { recursive: true });
});

const run = (args: ReadonlyArray<string>, path = NodePath.join(temp, "bin")) =>
  NodeChildProcess.spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: temp,
    encoding: "utf8",
    env: { ...process.env, PATH: path },
  });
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

/**
 * T3_FORK_MEASURED=1 times planted faults on a real page too, on a Mac that does nothing else: a busy one
 * draws late, so a push has the arithmetic from made-up recordings (recording.test.ts) and only events and
 * counts from the browser. FORK.md says when to run it.
 */
const IS_MEASURED = process.env.T3_FORK_MEASURED === "1";
const hasBrowser = NodeFS.existsSync(chromium.executablePath());
/** What a planted page does at each move of a gesture (true: it takes no notice) and once it is let go. */
interface Fault {
  readonly move?: string;
  readonly lift?: string;
}
/**
 * The app's two sheets, each cut off by its side of the screen, moved by a finger, by its button and by Back,
 * a card that its own button opens and closes, and a message box that a tap beside it closes.
 * A fault is code by the gesture's name; `n` counts that gesture, and two of them, timed and pictured, are a round.
 */
const sheetsPage = (faults: Readonly<Record<string, Fault>>) =>
  `<meta name="viewport" content="width=device-width"><style>html { overflow: hidden; touch-action: none }
  [role=dialog] { position: fixed; top: 80px; height: 700px; background: silver }
  #beside { will-change: transform; position: fixed; bottom: 0; width: 9px; height: 9px; background: red }</style>
  <p>A failed upload is kept</p><i id="beside"></i>
  <button aria-label="Toggle main sidebar">=</button><button aria-label="Toggle right panel">=</button>
  <div role="dialog" id="threads" style="left: 0; width: 380px"></div>
  <div role="dialog" id="panel" style="right: 0; width: 400px"><span>Artifacts</span><button aria-label="Close Artifacts">x</button></div>
  <button id="q1" aria-label="Show Q1">Q1</button><div id="card" style="position: fixed; top: 80px; height: 90px">?</div>
  <div style="position: fixed; top: 300px"><button id="shut" aria-label="Expand composer">Ask</button>
    <div id="box" hidden><div id="text" contenteditable>.</div><button aria-label="Submit message">Send</button></div></div>
  <script>
  const WIDTH = { threads: 380, panel: 400, card: 300 }, sheets = { threads, panel, card }, counts = {};
  const FAULTS = { ${Object.entries(faults)
    .map(
      ([name, { move = "", lift = "await glide([[end, 300]])" }]) =>
        `"${name}": { move: (n, moves) => { ${move} }, lift: async (n, id, end, rested) => { ${lift} } }`,
    )
    .join(", ")} };
  let open = null, now = null, mark = null, hasFailed = false;
  addEventListener("error", () => { hasFailed = true; });
  const work = (ms) => { for (const end = performance.now() + ms; performance.now() < end; ); };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  /** The mark that dates the pictures is not in those between these two times. */
  const unseen = (from, to) => {
    const mark = window.legible?.clock.effect.target;
    if (mark) for (const [ms, opacity] of [[from, 0], [to, 1]]) setTimeout(() => { mark.style.opacity = opacity; }, ms);
  };
  /** Over before the next gesture: ending in the midst of that one's work it would be a wait there. */
  const spin = () => beside.animate({ transform: ["none", "rotate(1turn)"] }, 500);
  /** So many px of the sheet are off the screen. */
  const put = (id, out) => {
    sheets[id].out = out;
    sheets[id].style.transform = "translateX(" + (id === "threads" ? -out : out) + "px)";
    sheets[id].style.visibility = out < WIDTH[id] ? "visible" : "hidden";
  };
  put("threads", 380); put("panel", 400); put("card", 300);
  /** The browser alone draws it through these [px off the screen, ms]. */
  const glide = async (stops, { id } = now) => {
    const all = [[sheets[id].out, 0], ...stops], [end, duration] = all.at(-1);
    sheets[id].style.visibility = "visible";
    const one = sheets[id].animate({ offset: all.map(([, at]) => at / duration), transform: all.map(([out]) =>
      "translateX(" + (id === "threads" ? -out : out) + "px)") }, { duration, fill: "forwards" });
    await one.finished; put(id, end); one.cancel();
  };
  /** The page's thread draws it, and works for so long 80 ms into it. */
  const drawn = async (end, ms, { id } = now) => {
    const from = sheets[id].out; let start = performance.now(), worked = false;
    for (let part = 0; part < 1; ) {
      await new Promise(requestAnimationFrame);
      if (!worked && performance.now() - start > 80) { worked = true; work(ms); start += ms; }
      part = Math.min(1, (performance.now() - start) / 300); put(id, from + (end - from) * part);
    }
  };
  /** Once in a gesture, so many ms after its first move: moves are too few to count where frames are slow. */
  const isPast = (ms) => !now.isPast && last - now.begun > ms && (now.isPast = true);
  const begin = (id, how) => {
    // As an app might that finds what the last round's pictures left behind: a mark, a name, a listener.
    mark = window.legible?.clock ?? mark;
    performance.mark("ChatView renders");
    const isStuck = hasFailed || mark && !mark.effect.target.isConnected && (window.legible || mark.playState === "running");
    const name = id + " " + (how ?? (open ? "close" : "open"));
    counts[name] = (counts[name] ?? 0) + 1;
    now = { id, end: open ? WIDTH[id] : 0, moves: 0, fault: FAULTS[name], n: counts[name], isStuck };
  };
  const letGo = async (rested = 0) => {
    const { id, end, fault, n, isStuck } = now;
    if (isStuck) return;
    open = end ? null : id; sheets[id].toggleAttribute("data-open", !end);
    await (fault ? fault.lift(n, id, end, rested) : glide([[end, 300]]));
  };
  let from = 0, last = 0;
  addEventListener("touchstart", (event) => { from = event.touches[0].clientX; now = null; });
  addEventListener("touchmove", (event) => {
    const by = event.touches[0].clientX - from; last = event.timeStamp;
    if (!now) begin(open ?? (by > 0 ? "threads" : "panel"));
    now.moves += 1; now.begun ??= last;
    if (now.fault?.move(now.n, now.moves)) return;
    put(now.id, Math.max(0, now.end ? Math.abs(by) : WIDTH[now.id] - Math.abs(by)));
  });
  addEventListener("touchend", (event) => { if (now) void letGo(event.timeStamp - last); });
  document.querySelectorAll("[aria-label^=Toggle]").forEach((button, at) => button.addEventListener("click", () => {
    history.pushState(null, ""); begin(["threads", "panel"][at], "tap"); void letGo(); }));
  q1.addEventListener("click", () => { begin("card"); q1.ariaLabel = open ? "Show Q1" : "Hide Q1"; void letGo(); });
  const turn = (isOpen) => { performance.mark("ChatView renders"); box.hidden = !isOpen; shut.hidden = isOpen; };
  shut.addEventListener("click", () => { turn(true); text.textContent = ""; text.focus(); });
  document.querySelector("p").addEventListener("click", () => { text.blur(); turn(false); });
  text.addEventListener("keydown", () => { if (!text.textContent) performance.mark("ChatView renders"); });
  addEventListener("popstate", () => { begin(open, "Back"); void letGo(); });
  </script>`;

/** Runs measure.ts on a planted page in a folder of its own, so that two can run at once. */
const measured = async (page: string, ...args: ReadonlyArray<string>) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "measure-page-"));
  NodeFS.writeFileSync(NodePath.join(dir, "index.html"), page);
  const child = NodeChildProcess.spawn(process.execPath, [SCRIPT, dir, ...args]);
  const [stdout, stderr, status] = await Promise.all([
    NodeStreamConsumers.text(child.stdout),
    NodeStreamConsumers.text(child.stderr),
    new Promise((done) => child.once("close", done)),
  ]);
  NodeFS.rmSync(dir, { recursive: true });
  return { status, stdout, stderr };
};
vi.setConfig({ maxConcurrency: 2 });

const HALF_OUT = "put(id, 100)";
it.skipIf(!hasBrowser).concurrent.each<readonly [string, string, Record<string, Fault>]>([
  [
    "opens nothing",
    '"threads open" left 0 sheets open',
    {
      "threads open": {
        lift: "sheets[id].removeAttribute('data-open'); open = null; put(id, 380)",
      },
    },
  ],
  [
    "closes nothing",
    '"threads close" left 1 sheets open',
    {
      "threads close": { lift: "sheets[id].setAttribute('data-open', ''); open = id; put(id, 0)" },
    },
  ],
  [
    "Back does not undo",
    '"Back after threads tap" left 1 sheets open',
    { "threads Back": { lift: "sheets[id].setAttribute('data-open', '')" } },
  ],
  [
    "leaves half out",
    "not one, and 1 in view, its edges at 180 px together",
    { "threads open": { lift: HALF_OUT } },
  ],
  [
    "leaves half in",
    "not none, and 1 in view, its edges at 180 px together",
    { "threads close": { lift: HALF_OUT } },
  ],
  [
    "shows otherwise than the page says",
    '"threads open" ended at 380 px, and its last picture shows',
    {
      "threads open": {
        lift: "await glide([[end, 300]]); sheets[id].style.clipPath = 'inset(0 100px 0 0)'",
      },
    },
  ],
  [
    "does not move the card",
    '"card open" left no "Hide Q1"',
    { "card open": { lift: "q1.ariaLabel = 'Show Q1'" } },
  ],
])("measure.ts stops at a gesture that %s, and names it", async (_, why, faults) => {
  const only = Object.keys(faults)[0]!.split(" ")[0]!;
  const { status, stdout, stderr } = await measured(
    sheetsPage(faults),
    "--rounds=1",
    `--only=${only}`,
  );
  expect(stderr).toContain(why);
  expect({ status, stdout }).toEqual({ status: 1, stdout: "" });
});

it
  .skipIf(!hasBrowser)
  .concurrent.each<readonly [string, Record<string, "swipe" | "tap" | "card">]>([
    ["threads", { "threads open": "swipe", "threads close": "swipe", "threads tap": "tap" }],
    ["card", { "card open": "card", "card close": "card" }],
    ["box", { "box open": "card", "box type": "card", "box close": "card" }],
  ])("measure.ts ends with a line for each gesture: %s", async (only, kinds) => {
  const { status, stdout, stderr } = await measured(sheetsPage({}), "--rounds=1", `--only=${only}`);
  expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
  const count = (text: string, what: string) =>
    Number(new RegExp(`(\\d+) / +\\d+ ${what}`).exec(text)?.[1]);
  const lines = stdout.trim().split("\n").slice(1);
  expect(
    lines.map((line) => {
      const [thread = "", screen = "", pictures] = line.split("; ");
      return {
        name: line.slice(0, 13).trim(),
        renders: count(thread, "renders of ChatView"),
        isRestyled: count(thread, "elements restyled") > 0,
        // `Commit` and `RunTask` are in the trace: without the one there is no number, without the other each is 0.
        isTimed: !/NaN|Infinity/.test(thread) && Number(/in all +(\d+) /.exec(thread)?.[1]) > 0,
        // So is `DrawFrame`. How many came in time is the machine's: a busy one draws its first too late.
        isDrawn: /drew +\d+ /.test(screen) && count(screen, "in the 400 ms after the lift") >= 0,
        kind: !pictures ? "card" : screen.includes("under the finger") ? "swipe" : "tap",
        // A time on another clock has more digits. A busy machine may leave the one round out.
        isDated:
          !pictures ||
          pictures.includes("1 of 1 rounds left out") ||
          /first moved after +\d{1,4} \//.test(pictures),
      };
    }),
  ).toEqual(
    Object.entries(kinds).map(([name, kind]) => ({
      name,
      renders: 1,
      isRestyled: true,
      isTimed: true,
      isDrawn: true,
      kind,
      isDated: true,
    })),
  );
});

/** What a line says of each: the lowest of the rounds, and here and there the median. A tap has not all of them. */
const PARTS = {
  worst: /worst after the first +(\S+) /,
  fingerFrames: /drew +(\S+) .{0,9} frames under/,
  fingerMedian: /under the finger, longest wait +\S+ \/ +(\S+)/,
  finger: /under the finger, longest wait +(\S+) /,
  liftedFrames: / (\S+) \/ +\S+ in the 400 ms after/,
  lifted: /after the lift, longest wait +(\S+) /,
  liftedMedian: /after the lift, longest wait +\S+ \/ +(\S+)/,
  first: /first moved after +(\S+) /,
  fingerEdge: /stood still for +(\S+) [^,]* ms under/,
  liftedEdge: /(\S+) \/ +\S+(?: \([^)]*\))? ms after the lift, longest gap/,
  edgeMedian: /\S+ \/ +(\S+)(?: \([^)]*\))? ms after the lift, longest gap/,
  gap: /between two pictures +(\S+) ms/,
  lost: /none seen in (\d) of \d rounds/,
  blind: /(\d) of \d rounds left out/,
};
type Part = keyof typeof PARTS;
type Bounds = readonly [least: number, most: number];
type Long = Partial<Record<Exclude<Part, "blind">, number | Bounds>> & { readonly blind?: Bounds };
type Row = readonly [gesture: string, Fault, Long];
/** One round may lack pictures: another has its numbers. */
const BLIND: Bounds = [0, 1];
/** What else a part may be: under 50 ms, and drawn. */
const SHORT: Partial<Record<string, Bounds>> = {
  fingerFrames: [3, 99],
  liftedFrames: [3, 99],
  first: [0, 100],
  fingerMedian: [0, 9999],
  liftedMedian: [0, 9999],
  edgeMedian: [0, 9999],
  lost: [0, 0],
  gap: [0, 9999],
  blind: BLIND,
};
const STOPS = "await glide([[150, 80], [150, 300], [end, 400]])";
const RESTS = "await glide([[sheets[id].out, 10 * rested], [end, 10 * rested + 300]])";
/** So many rounds; then each line is a gesture, its fault, and what is not `SHORT`: the least, or that and the most. */
const RUNS: ReadonlyArray<readonly [rounds: 2 | 3, ...ReadonlyArray<Row>]> = [
  // A wait after the lift in the last two of three rounds, and under the finger in the last; a stop in each, of which one has no pictures, then none has.
  [
    3,
    [
      "threads open",
      { move: "if (n > 6 && isPast(60)) work(200)", lift: "await drawn(end, n > 4 ? 400 : 0)" },
      {
        fingerMedian: [0, 120],
        // One round has no work: a busy machine adds to it alone, as 124 ms once.
        lifted: [0, 200],
        liftedMedian: 390,
        liftedFrames: 0,
        liftedEdge: 0,
        worst: 0,
      },
    ],
    [
      "threads close",
      { lift: `if (n === 4) unseen(100, 300); ${STOPS}` },
      { lifted: 190, liftedEdge: 170, gap: 90, blind: [1, 2] },
    ],
    [
      "threads tap",
      { lift: `unseen(100, 200); ${STOPS}` },
      {
        lifted: 0,
        first: Number.NaN,
        liftedEdge: Number.NaN,
        edgeMedian: Number.NaN,
        gap: 90,
        blind: [3, 3],
      },
    ],
  ],
  // A sheet that stands ten times as long as the finger rested, 8 ms; a finger that does not wait for a page
  // that is busy; a sheet that swings past its place and is whole there too.
  [
    3,
    [
      "threads open",
      { lift: RESTS },
      { lifted: [0, 300], liftedEdge: [0, 300], edgeMedian: 40, liftedFrames: 0 },
    ],
    [
      "threads close",
      { move: "if (isPast(270)) work(100)", lift: RESTS },
      {
        finger: 0,
        fingerEdge: 0,
        lifted: [0, 300],
        liftedEdge: [0, 300],
        liftedFrames: 0,
        worst: 0,
      },
    ],
    ["threads tap", { lift: "await glide([[-30, 500], [end, 900]])" }, {}],
  ],
  // Work across the lift; a sheet that stops half out and is gone from there; work in the page's own glide.
  [
    2,
    [
      "threads open",
      { lift: "work(200); await glide([[end, 300]])" },
      { lifted: 190, liftedEdge: 170, worst: 190 },
    ],
    [
      "threads close",
      { lift: "put(id, 150); await wait(30); work(230); put(id, end)" },
      { lifted: 190, liftedEdge: 170, worst: 190, liftedFrames: 1 },
    ],
    [
      "threads tap",
      { lift: "await drawn(end, 200)" },
      { lifted: 190, liftedEdge: 170, worst: 190 },
    ],
  ],
  // A stop that outlasts the 400 ms; a stop beside something drawn on; a late frame that is not the gesture's.
  [
    2,
    ["panel open", { lift: "await drawn(end, 700)" }, { lifted: 600, liftedEdge: 600, worst: 600 }],
    ["panel close", { lift: "spin(); await drawn(end, 200)" }, { liftedEdge: 170, worst: 190 }],
    ["panel tap", { lift: "await glide([[end, 200]]); await wait(300); spin()" }, {}],
  ],
  // The soft landing of a sheet that no finger moves; one that takes no notice at first; work that begins 450 ms after the lift.
  [
    2,
    [
      "threads open",
      { move: "return true", lift: "spin(); await glide([[3, 80], [3, 360], [end, 400]])" },
      {
        fingerFrames: 0,
        finger: Number.NaN,
        fingerMedian: Number.NaN,
        fingerEdge: Number.NaN,
        first: 0,
        lost: 2,
      },
    ],
    [
      "threads close",
      {
        move: "if (moves === 1) { spin(); now.start = performance.now(); } return performance.now() - now.start < 200",
      },
      { first: 190 },
    ],
    [
      "threads tap",
      { lift: "await glide([[end, 450]]); work(200); beside.style.left = n + 'px'" },
      { worst: 0 },
    ],
  ],
  // No soft landing yet; work before the first frame; a stop that a picture's edge shifts in by a pixel.
  [
    2,
    [
      "panel open",
      { lift: "spin(); await glide([[4, 80], [4, 360], [end, 400]])" },
      { liftedEdge: 170 },
    ],
    ["panel close", { move: "if (moves === 1) work(150)" }, { first: 140, worst: 0 }],
    [
      "panel tap",
      {
        lift: "spin(); await glide([[60, 80], [61, 120], [60, 160], [61, 200], [60, 240], [61, 280], [60, 360], [end, 400]])",
      },
      { liftedEdge: 170 },
    ],
  ],
  // Work under the finger; work beside a glide the browser draws; a sheet that jumps in one of the two rounds.
  [
    2,
    [
      "threads open",
      { move: "if (isPast(60)) work(200)" },
      { finger: 190, fingerEdge: 170, worst: 190 },
    ],
    [
      "threads close",
      { lift: "setTimeout(() => work(200), 80); await glide([[end, 300]])" },
      { worst: 190 },
    ],
    [
      "threads tap",
      { lift: "if (n === 4) put(id, end); else await glide([[end, 300]])" },
      { lost: 1, blind: [0, 0] },
    ],
  ],
  // A card that freezes past the 600 ms after which a sheet or a card is first looked for.
  [
    2,
    ["card open", { lift: "await drawn(end, 700)" }, { lifted: 600, worst: 600 }],
    ["card close", {}, {}],
  ],
];
// One by one: two at once keep each other's pictures waiting.
it.skipIf(!hasBrowser || !IS_MEASURED).each(RUNS.map((run, n) => [n + 1, run] as const))(
  "measure.ts tells what the screen draws, run %i",
  async (_, [rounds, ...rows]) => {
    const only = rows[0]![0].split(" ")[0]!;
    const page = sheetsPage(Object.fromEntries(rows.map(([name, fault]) => [name, fault])));
    const { stdout, stderr } = await measured(page, `--rounds=${rounds}`, `--only=${only} `);
    expect(stderr).toBe("");
    const wrong = rows.flatMap(([name, , long]) => {
      const line = stdout.split("\n").find((one) => one.startsWith(name)) ?? "";
      const says = Object.entries(PARTS).flatMap(([part, pattern]) => {
        // The one part whose none is not printed.
        const text = pattern.exec(line)?.[1] ?? (part === "blind" ? "0" : undefined);
        const wanted = Object.entries(long).find(([one]) => one === part)?.[1];
        if (text === undefined) return wanted === undefined ? [] : [`${name}, no ${part}`];
        const [least, most] =
          typeof wanted === "number"
            ? [wanted, Number.POSITIVE_INFINITY]
            : (wanted ?? SHORT[part] ?? [0, 50]);
        const got = Number(text);
        return (Number.isNaN(least) ? Number.isNaN(got) : got >= least && got <= most)
          ? []
          : [`${name}, ${part}: ${text}`];
      });
      const isBlind = Number.isNaN(long.liftedEdge);
      return line.includes("Measure again: no round saw enough") === isBlind
        ? says
        : [...says, `${name}, whether to measure again`];
    });
    expect(wrong, [...wrong, stdout].join("\n")).toEqual([]);
  },
);

it("measure.ts refuses an --only that no gesture starts with", () => {
  const { status, stderr } = run(["a-build", "--only=cart"]);
  expect(status).toBe(1);
  expect(stderr).toContain('No gesture starts with "cart".');
});

it.each(["open", "close"])(
  "measure.ts refuses an --only of the %s without its other half",
  (half) => {
    const { status, stderr } = run(["a-build", `--only=threads ${half}`]);
    expect(status).toBe(1);
    expect(stderr).toContain("--only has to take both.");
  },
);

it.each([
  ["360x780", "--size needs --only card or box."],
  ["360", "--size takes 360x780"],
])("measure.ts refuses --size=%s for the sheets", (size, why) => {
  const { status, stderr } = run(["a-build", `--size=${size}`]);
  expect(status).toBe(1);
  expect(stderr).toContain(why);
});

it.each(["0", "x", "2.5", "-1", ""])("measure.ts refuses --rounds=%s", (rounds) => {
  const { status, stderr } = run(["a-build", `--rounds=${rounds}`]);
  expect(status).toBe(1);
  expect(stderr).toContain("--rounds takes a whole number from 1 up");
});
