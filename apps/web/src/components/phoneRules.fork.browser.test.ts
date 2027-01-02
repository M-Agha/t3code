// Fork (FORK.md, "Tundra on the phone", "Every main screen at phone size"): each rule for a phone
// screen finds its fault one step past its limit, and none at it; each exception forgives what it
// names and nothing else. The app's screens keep the rules, so they pass with a rule that finds nothing.
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { type Exceptions, type Fault, looseFloors, phoneFaults } from "../../test/phoneRules";
import type { Promised } from "../../test/phoneScreens";

const send = (rest: Partial<Promised> = {}): Promised => ({
  control: "Send",
  find: page.getByRole("button", { name: /^Send/ }),
  ...rest,
});
const button = (style = "width: 80px; height: 44px", text = "Send") =>
  `<button style="${style}; padding: 0; border: 0">${text}</button>`;
const sized = (width: number, height: number) => button(`width: ${width}px; height: ${height}px`);

interface RuleCase {
  readonly what: string;
  readonly rule: Fault["rule"];
  readonly control: string;
  readonly promises?: ReadonlyArray<Promised>;
  readonly exceptions?: Partial<Exceptions>;
  /** Two pages that differ in the fault alone. */
  readonly broken: string;
  readonly sound: string;
}

const inBox = (width: number, height: number) =>
  `<div style="width: ${width}px; height: ${height}px; overflow: hidden">${button("width: 80px; height: 60px; display: block")}</div>`;
const underPane = (top: number) =>
  `${button()}<div style="position: absolute; top: ${top}px; left: 0; width: 80px; height: 40px"></div>`;
/** The palette's row: what can be read of the name must not count the words around it. */
const named = (style: string) =>
  `<button style="width: 400px; height: 60px; padding: 0; border: 0; display: flex; gap: 8px">
    <span>Send to</span>
    <span style="overflow: hidden; flex: none; ${style}">Retry queue</span>
    <span>a long description and its shortcut</span>
  </button>`;
const RETRY = { name: { of: "Retry queue", least: 50 } } as const;
// The owner's fault: the chip ends where the toggle's box begins, though its icon is 14 px further.
const chipBeside = (gap: number, chip = "From Studio", style = "") =>
  `<div style="display: flex; align-items: center; gap: ${gap}px">
    <span style="background: rgb(200 220 255); height: 20px; ${style}">${chip}</span>
    <button aria-label="Toggle panel" style="width: 44px; height: 44px; padding: 14px; border: 0; background: none">
      <svg width="16" height="16" style="display: block"></svg>
    </button>
  </div>`;
/** All of a row, and nothing to see of it but what `inside` and `style` add. */
const rowToggle = (inside = "", style = "background: none") =>
  `<button aria-label="Show" style="width: 80px; height: 44px; padding: 0; border: 0; ${style}">${inside}</button>`;
/** An 80 px chip, and a button that starts at `left`. */
const chipUnder = (left: number, over: string) =>
  `<span style="position: absolute; top: 12px; left: 0; width: 80px; height: 20px; background: rgb(200 220 255)">From</span>
  <div style="position: absolute; top: 0; left: ${left}px">${over}</div>`;
/** A 28 px button that takes 44 of a finger, `top` px down a 100 px list that is cut off `after` px under it. */
const lowInList = (after: number, top = 68) =>
  `<div style="height: 100px; overflow: hidden auto"><div style="overflow: hidden; padding: ${top}px 0 ${after}px">
    <button style="position: relative; display: block; width: 80px; height: 28px; padding: 0; border: 0">Send
      <span style="position: absolute; inset: -8px 0"></span>
    </button>
  </div></div>`;
// A list's rows, one under the other from a fraction of a pixel on, and a footer, as the command
// palette draws them.
const rows = (middle: number, list = "") =>
  `<div style="position: absolute; top: 20.6875px"><div style="${list}">${["One", "Two", "Three"]
    .map((name) =>
      button(`width: 80px; height: ${name === "Two" ? middle : 44}px; display: block`, name),
    )
    .join("")}</div><p style="margin: 0">Footer</p></div>`;
/** Two icon buttons 2 px apart, their icons as wide as they are, of a list scrolled `by` px. */
const iconsIn = (by: number) =>
  `<div style="height: 100px; overflow: hidden"><div style="display: flex; gap: 2px; margin-top: ${-by}px">${[
    "Copy",
    "Pin",
  ]
    .map(
      (name) =>
        `<button aria-label="${name}" style="width: 44px; height: 44px; padding: 0 0 20px; border: 0; background: none"><svg style="display: block; width: 44px; height: 24px"></svg></button>`,
    )
    .join("")}</div></div>`;
const wide = (width: string) => `<div style="width: ${width}; height: 20px"></div>`;
const labelUnder = (name: string) =>
  `<span id="label" style="position: absolute; top: 12px; left: 8px">Retry cap</span>
  <button aria-label="${name}" style="position: absolute; inset: 0 auto auto 0; width: 200px; height: 44px; opacity: 0.01; background: none; border: 0"></button>`;
/** Two 18 px buttons, each with 44 px for a finger; the second one's reach the first one's middle from 35 on. */
const besideAt = (left: number) =>
  [`left: 13px`, `left: ${left}px`]
    .map(
      (at, index) =>
        `<nav><button style="position: absolute; top: 20px; ${at}; width: 18px; height: 18px; padding: 0; border: 0">${index === 0 ? "Send" : "Copy"}
          <span style="position: absolute; inset: -13px"></span></button></nav>`,
    )
    .join("");
/** A button across the end of a 100 px list, whose last 60 px lie under a pane; `after` px follow it. */
const underFooter = (after: number) =>
  `<div style="position: relative; width: 200px"><div style="height: 100px; overflow: hidden auto"><div style="padding: 57px 0 ${after}px">
    ${button("width: 80px; height: 44px; display: block")}
  </div></div><div style="position: absolute; inset: 40px 0 0"></div></div>`;
const formField = (width: number, hidden = 'aria-hidden="true"') =>
  `<input ${hidden} style="position: absolute; width: ${width}px; height: 1px; padding: 0; border: 0; clip-path: inset(50%)">`;
const label = (rest: Partial<Promised> = {}): Promised => ({
  control: "label",
  find: page.getByText("Retry cap"),
  ...rest,
});

const small = (least: readonly [number, number], from?: number) => ({
  small: [
    {
      because: "a page of its own",
      controls: [{ names: /^Send$/, inside: "nav", least, at: "", ...(from ? { from } : {}) }],
    },
  ],
});

const CASES: ReadonlyArray<RuleCase> = [
  {
    what: "a control that is not there",
    rule: "missing",
    control: "Send",
    promises: [send()],
    broken: "",
    sound: button(),
  },
  {
    what: "2 px cut at the side",
    rule: "outside",
    control: "Send",
    promises: [send()],
    broken: inBox(78, 60),
    sound: inBox(79, 60),
  },
  {
    what: "2 px cut below",
    rule: "outside",
    control: "Send",
    promises: [send()],
    broken: inBox(80, 58),
    sound: inBox(80, 59),
  },
  {
    what: "a pane over its middle",
    rule: "covered",
    control: "Send",
    promises: [send()],
    broken: underPane(0),
    sound: underPane(60),
  },
  {
    what: "a neighbour's target over its middle, though no screen promises it",
    rule: "covered",
    control: "Send",
    // At the limit half of its own 44 px are left.
    exceptions: small([22, 44]),
    broken: besideAt(35),
    sound: besideAt(36),
  },
  {
    what: "a pane over a control that takes no press for now",
    rule: "covered",
    control: "Send",
    broken: underPane(0).replace("padding", "pointer-events: none; padding"),
    sound: underPane(60).replace("padding", "pointer-events: none; padding"),
  },
  {
    what: "a pane over a control at the list's end, but not over one that can be scrolled out",
    rule: "covered",
    control: "Send",
    broken: underFooter(0),
    sound: underFooter(40),
  },
  {
    what: "a field that cannot be tapped, but not a form's hidden one",
    rule: "covered",
    control: "INPUT",
    broken: formField(2),
    sound: formField(1),
  },
  {
    what: "a field as small that is no form's hidden one",
    rule: "covered",
    control: "INPUT",
    broken: formField(1, ""),
    sound: formField(1),
  },
  {
    what: "a chip mostly under a button",
    rule: "covered",
    control: "From",
    broken: chipUnder(10, button()),
    sound: chipUnder(84, button()),
  },
  {
    what: "a chip under a button, but not under its own row's empty toggle",
    rule: "covered",
    control: "From",
    broken: chipUnder(0, button()),
    sound: chipUnder(0, rowToggle()),
  },
  {
    what: "a chip under a toggle that is an icon alone",
    rule: "covered",
    control: "From",
    broken: chipUnder(0, rowToggle('<svg width="16" height="16"></svg>')),
    sound: chipUnder(0, rowToggle()),
  },
  {
    what: "a chip under a painted button without a text",
    rule: "covered",
    control: "From",
    broken: chipUnder(0, rowToggle("", "background: rgb(200 200 200)")),
    sound: chipUnder(0, rowToggle()),
  },
  {
    what: "a chip under a button that is a text alone",
    rule: "covered",
    control: "From",
    broken: chipUnder(0, rowToggle("Show")),
    sound: chipUnder(0, rowToggle()),
  },
  {
    what: "43 px wide",
    rule: "small",
    control: "Send",
    broken: sized(43, 44),
    sound: sized(44, 44),
  },
  {
    what: "43 px high",
    rule: "small",
    control: "Send",
    broken: sized(80, 43),
    sound: sized(80, 44),
  },
  {
    what: "rows from a fraction of a pixel on",
    rule: "small",
    control: "Two",
    broken: rows(42),
    // From .6875 px on, 43.5 px are 44 pixels of the screen. The fold takes half a pixel of the last row.
    sound: rows(43.5, "height: 131px; overflow: hidden auto"),
  },
  {
    what: "a target cut where the scroll ends, but not one the fold cuts",
    rule: "small",
    control: "Send",
    broken: lowInList(4),
    sound: lowInList(40),
  },
  {
    what: "a promised target below the fold, with too little under it",
    rule: "small",
    control: "Send",
    promises: [send()],
    broken: lowInList(7, 120),
    sound: lowInList(8, 120),
  },
  {
    what: "49 px of a name beside other words",
    rule: "name",
    control: "Send",
    promises: [send(RETRY)],
    broken: named("width: 49px; white-space: nowrap"),
    sound: named("width: 50px; white-space: nowrap"),
  },
  {
    what: "a cut name, but not one on two lines",
    rule: "name",
    control: "Send",
    promises: [send(RETRY)],
    broken: named("width: 45px; white-space: nowrap"),
    sound: named("width: 45px"),
  },
  {
    what: "a name's second line, cut off below",
    rule: "name",
    control: "Send",
    promises: [send(RETRY)],
    // A quarter of its letters' height is left, and three quarters.
    broken: named("width: 45px; line-height: 20px; height: 26px"),
    sound: named("width: 45px; line-height: 20px; height: 34px"),
  },
  {
    what: "a name shorter than its least width, but not one shown whole",
    rule: "name",
    control: "Send",
    promises: [send({ name: { of: "Retry queue", least: 200 } })],
    broken: named("width: 60px; white-space: nowrap"),
    sound: named("white-space: nowrap"),
  },
  {
    what: "another name in its place",
    rule: "name",
    control: "Send",
    promises: [send(RETRY)],
    broken: named("").replace("Retry queue", "Untitled"),
    sound: named(""),
  },
  {
    what: "3 px between a chip and a toggle",
    rule: "gap",
    control: "From Studio | Toggle panel",
    broken: chipBeside(3),
    sound: chipBeside(4),
  },
  {
    what: "3 px beside a chip wider than half the window",
    rule: "gap",
    control: "From Studio | Toggle panel",
    broken: chipBeside(3, "From Studio", "width: 320px"),
    sound: chipBeside(4, "From Studio", "width: 320px"),
  },
  {
    what: "2 px between two icons, but not between the edges the fold leaves of them",
    rule: "gap",
    control: "Copy | Pin",
    broken: iconsIn(0),
    sound: iconsIn(30),
  },
  {
    what: "3 px wider than the page",
    rule: "sideways",
    control: "main.screen",
    broken: wide("calc(100% + 3px)"),
    sound: wide("calc(100% + 2px)"),
  },
  {
    what: "SMALL's `inside` ends at its container",
    rule: "small",
    control: "Send",
    exceptions: small([44, 30]),
    broken: sized(80, 30),
    sound: `<nav>${sized(80, 30)}</nav>`,
  },
  {
    what: "SMALL's `least` is a floor",
    rule: "small",
    control: "Send",
    exceptions: small([44, 30]),
    broken: `<nav>${sized(80, 29)}</nav>`,
    sound: `<nav>${sized(80, 30)}</nav>`,
  },
  {
    what: "SMALL's `names` leaves out the others",
    rule: "small",
    control: "Stop",
    exceptions: small([44, 30]),
    broken: `<nav>${button("width: 80px; height: 30px", "Stop")}</nav>`,
    sound: `<nav>${sized(80, 30)}</nav>`,
  },
  {
    what: "CLOSER's `least` is a floor",
    rule: "gap",
    control: "From Studio | Toggle panel",
    exceptions: { closer: [{ pair: /^From Studio \| Toggle panel$/, least: 2, at: "" }] },
    broken: chipBeside(1),
    sound: chipBeside(2),
  },
  {
    what: "CLOSER's `pair` leaves out the others",
    rule: "gap",
    control: "From Attic | Toggle panel",
    exceptions: { closer: [{ pair: /^From Studio \| Toggle panel$/, least: 2, at: "" }] },
    broken: chipBeside(3, "From Attic"),
    sound: chipBeside(3),
  },
  {
    what: "NOT_BESIDE leaves out the others",
    rule: "gap",
    control: "From Attic | Toggle panel",
    exceptions: { notBeside: /^From Studio$/ },
    broken: chipBeside(0, "From Attic"),
    sound: chipBeside(0),
  },
  {
    what: "`under` allows the control it names",
    rule: "covered",
    control: "label",
    promises: [label({ under: /^Show Q1$/ })],
    broken: labelUnder("Show Q2"),
    sound: labelUnder("Show Q1"),
  },
  {
    what: "`mayBeCut` allows a cut, not a control that is gone",
    rule: "outside",
    control: "Send",
    promises: [send({ mayBeCut: true })],
    broken: inBox(0, 60),
    sound: inBox(50, 60),
  },
];

/** The page at a phone's size, until the test ends. */
async function openPage() {
  await page.viewport(412, 915);
  const main = document.createElement("main");
  main.className = "screen";
  main.style.cssText = "position: fixed; inset: 0; overflow: auto; font: 14px sans-serif";
  document.body.append(main);
  return { main, [Symbol.dispose]: () => main.remove() };
}

const NONE: Exceptions = { small: [], closer: [], notBeside: null };

it.each(CASES)("$rule: $what", async (one) => {
  using open = await openPage();
  const exceptions = { ...NONE, ...one.exceptions };
  const faults = () => phoneFaults(one.promises ?? [], exceptions);
  open.main.innerHTML = one.broken;
  expect(
    faults().map(({ rule, control }) => `${rule}: ${control}`),
    "the page one step past the limit",
  ).toEqual([`${one.rule}: ${one.control}`]);

  open.main.innerHTML = one.sound;
  expect(faults(), "the page at the limit").toEqual([]);
});

it("small: a target that the fold cuts above is judged when it is scrolled to", async () => {
  using open = await openPage();
  open.main.innerHTML = lowInList(100, 4);
  const faults = () => phoneFaults([], NONE).map(({ rule, control }) => `${rule}: ${control}`);
  expect(faults(), "at the list's start, 4 px under its edge").toEqual(["small: Send"]);
  open.main.firstElementChild!.scrollTop = 1;
  expect(faults(), "1 px on, where scrolling back shows more of it").toEqual([]);
});

it("small: SMALL's `from` starts at its width", async () => {
  using open = await openPage();
  open.main.innerHTML = `<nav>${sized(80, 30)}</nav>`;
  expect(phoneFaults([], { ...NONE, ...small([44, 30], 412) })).toEqual([]);
  expect(phoneFaults([], { ...NONE, ...small([44, 30], 413) })).toHaveLength(1);
});

it("a floor over 2 px under the smallest that was measured is loose, and so is one of nothing", async () => {
  using open = await openPage();
  open.main.innerHTML = `<nav>${sized(80, 30)}</nav>${chipBeside(3)}`;
  const loose = (least: number, gap: number) => {
    const exceptions: Exceptions = {
      ...NONE,
      ...small([44, least]),
      closer: [{ pair: /^From Studio \| Toggle panel$/, least: gap, at: "" }],
    };
    const smallest = new Map();
    expect(phoneFaults([], exceptions, smallest)).toEqual([]);
    return looseFloors(exceptions, "", smallest);
  };
  expect(loose(28, 1)).toEqual([]);
  expect(loose(27, 0)).toEqual([
    "/^Send$/: 27 at least, the smallest has 30",
    "/^From Studio \\| Toggle panel$/: 0 at least, the smallest has 3",
  ]);
  // "" is no screen's name.
  expect(looseFloors({ ...NONE, ...small([44, 28]) }, null, new Map())).toHaveLength(1);
  open.main.innerHTML = "";
  expect(loose(28, 1)).toEqual([
    '/^Send$/: not on ""',
    '/^From Studio \\| Toggle panel$/: not on ""',
  ]);
});
