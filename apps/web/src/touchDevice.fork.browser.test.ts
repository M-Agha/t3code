// Fork (FORK.md, "Tundra on the phone"): a case that hangs is ended by its limit with its finger still
// down, and never reaches its own `using`. The case after it must find none of that.
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { fakeTimers, stubGlobal } from "../test/render";
import {
  alsoAtTestEnd,
  emulateDevice,
  emulateIpad,
  emulateInstalledApp,
  emulateMouseBesideTouch,
  fingersDown,
  longPress,
  PHONE,
  swipe,
  tap,
} from "../test/touchDevice";

const AT = { x: 200, y: 300 };
const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });
const ownViewport = viewport();
/** The page has heard the finger. */
const landed = () =>
  new Promise<void>((resolve) =>
    window.addEventListener("touchstart", () => resolve(), { once: true }),
  );

/**
 * The finger the case before left down: it goes on in the next one. State between cases, against
 * 15_testing.md on purpose: what one case leaves to the next is what this file is about.
 */
let late: Promise<void> | undefined;

const zoom = () => window.top!.visualViewport!.scale;
/** Two fingers that move apart: the browser zooms its page. */
async function spread(fingers: ReturnType<typeof fingersDown>) {
  await fingers.put({ id: 0, ...AT });
  await fingers.put({ id: 1, x: 100, y: 100 });
  await fingers.move({ id: 0, x: 260, y: 400 }, { id: 1, x: 40, y: 40 });
  await fingers.move({ id: 0, x: 320, y: 500 }, { id: 1, x: 20, y: 20 });
  await expect.poll(zoom).toBeGreaterThan(1);
}

async function expectNothingLeft() {
  // Heard from the start: it stops as soon as this case has a finger down.
  const lateEnd = late?.then(() => "it went on", String);
  expect(vi.isFakeTimers(), "a stopped clock").toBe(false);
  expect(window.TouchEvent, "a stub").toBeDefined();
  expect(viewport(), "another screen's size").toEqual(ownViewport);
  expect(zoom(), "a zoomed page").toBe(1);
  expect(matchMedia("(pointer: coarse)").matches, "a touch screen").toBe(false);
  expect(matchMedia("(display-mode: standalone)").matches, "an installed app").toBe(false);
  expect("standalone" in navigator, "an iPad").toBe(false);
  const heard = vi.fn();
  using listening = new DisposableStack();
  for (const type of ["pointerdown", "touchstart", "pointerup"] as const) {
    const hear = (event: PointerEvent | TouchEvent) =>
      heard(type, event instanceof TouchEvent ? event.touches.length : event.pointerType);
    window.addEventListener(type, hear);
    listening.defer(() => window.removeEventListener(type, hear));
  }
  // Awaited after the look: a mouse that became a finger gets no answer. `then` starts it.
  const clicked = userEvent.click(page.elementLocator(document.body)).then(() => {});
  const byMouse = [
    ["pointerdown", "mouse"],
    ["pointerup", "mouse"],
  ];
  // Its own second is short for a first click on GitHub's runner.
  await vi.waitFor(() => expect(heard.mock.calls, "a mouse that is a finger").toEqual(byMouse), {
    timeout: 5_000,
  });
  await clicked;
  heard.mockClear();
  await using _phone = await emulateDevice(PHONE);
  expect(matchMedia("(any-hover: none)").matches, "a mouse beside the screen").toBe(true);
  // What a long press waits for before it lifts.
  window.dispatchEvent(new MouseEvent("contextmenu"));
  await tap(AT);
  expect(heard.mock.calls, "a finger still down, or one that lifts late").toEqual([
    ["pointerdown", "touch"],
    ["touchstart", 1],
    ["pointerup", "touch"],
  ]);
  if (lateEnd) {
    expect(await lateEnd).toBe("Error: The case ended with its finger on the screen.");
  }
}

/**
 * Each leaves its fingers where they are, as a wait that never ends does, and goes on once the next
 * case has a finger down or a menu, as a slow case does past its limit: it must leave that one alone.
 * The two stand-ins for `matchMedia` are never in one case: each would undo the other's.
 */
const hangs: Record<string, () => Promise<void>> = {
  "a finger down": async () => {
    emulateInstalledApp();
    const down = landed();
    late = swipe(AT, AT, { steps: 0, during: () => down.then(landed) });
    await down;
  },
  "two fingers down": async () => {
    emulateMouseBesideTouch();
    const fingers = fingersDown();
    await spread(fingers);
    late = landed().then(() => fingers.lift({ id: 0, ...AT }));
  },
  "a long press under way": async () => {
    late = longPress(AT);
    await landed();
  },
};

it.each([...Object.keys(hangs), "nothing"])(
  "nothing is left of the case before, and this one ends with %s",
  async (left) => {
    await expectNothingLeft();
    if (left === "nothing") return;
    // No `using`: a case that hangs does not reach it.
    await emulateIpad({ mouse: false });
    await hangs[left]!();
    alsoAtTestEnd(stubGlobal("TouchEvent", undefined));
    alsoAtTestEnd(fakeTimers());
  },
);

it("the page is as large as before once the two fingers that zoomed it are gone", async () => {
  // Held on: its own end changes the page's size, and with it takes a zoom back.
  await using _phone = await emulateDevice(PHONE);
  {
    await using fingers = fingersDown();
    await spread(fingers);
  }
  expect(zoom()).toBe(1);
});

it.each([
  { restMs: 0, flings: true },
  { restMs: 200, flings: false },
])("a finger that rests $restMs ms before it lifts flings the list: $flings", async (row) => {
  await using _phone = await emulateDevice(PHONE);
  using list = new DisposableStack();
  const scroller = document.createElement("div");
  scroller.style.cssText = "position: fixed; inset: 0; overflow-y: auto;";
  scroller.innerHTML = '<div style="height: 8000px"></div>';
  document.body.append(scroller);
  list.defer(() => scroller.remove());
  const atRest = () =>
    new Promise((resolve) => scroller.addEventListener("scrollend", resolve, { once: true }));
  const placed = atRest();
  scroller.scrollTop = 4000;
  await placed;
  const ended = atRest();
  await swipe(AT, { x: AT.x, y: AT.y + 120 }, { restMs: row.restMs });
  await ended;
  expect(scroller.scrollTop, "the pull itself").toBeLessThan(3910);
  expect(scroller.scrollTop < 3880, "farther than the finger went").toBe(row.flings);
});
