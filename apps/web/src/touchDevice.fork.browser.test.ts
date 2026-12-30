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
  fingersDown,
  longPress,
  PHONE,
  swipe,
  tap,
} from "../test/touchDevice";

const AT = { x: 200, y: 300 };
/** The page has heard the finger. */
const landed = () =>
  new Promise<void>((resolve) =>
    window.addEventListener("touchstart", () => resolve(), { once: true }),
  );

async function expectNothingLeft() {
  expect(vi.isFakeTimers(), "a stopped clock").toBe(false);
  expect(window.TouchEvent, "a stub").toBeDefined();
  expect(matchMedia("(pointer: coarse)").matches, "a touch screen").toBe(false);
  expect(matchMedia("(display-mode: standalone)").matches, "an installed app").toBe(false);
  expect("standalone" in navigator, "an iPad").toBe(false);
  const heard = vi.fn();
  using listening = new DisposableStack();
  for (const type of ["pointerdown", "touchstart"] as const) {
    const hear = (event: PointerEvent | TouchEvent) =>
      heard(type, event instanceof TouchEvent ? event.touches.length : event.pointerType);
    window.addEventListener(type, hear);
    listening.defer(() => window.removeEventListener(type, hear));
  }
  // Awaited after the look: a mouse that became a finger gets no answer. `then` starts it.
  const clicked = userEvent.click(page.elementLocator(document.body)).then(() => {});
  const byMouse = [["pointerdown", "mouse"]];
  await vi.waitFor(() => expect(heard.mock.calls, "a mouse that is a finger").toEqual(byMouse));
  await clicked;
  heard.mockClear();
  await using _phone = await emulateDevice(PHONE);
  await tap(AT);
  expect(heard.mock.calls, "a finger still down").toEqual([
    ["pointerdown", "touch"],
    ["touchstart", 1],
  ]);
}

/**
 * Each leaves its fingers where they are, as a wait that never ends does. The first two go on once
 * the next case has a finger down, as a slow case does past its limit, and must leave that one alone.
 */
const hangs: Record<string, () => Promise<void>> = {
  "a finger down": async () => {
    const down = landed();
    swipe(AT, AT, { steps: 0, during: () => down.then(landed) }).catch(() => {});
    await down;
  },
  "two fingers down": async () => {
    const fingers = fingersDown();
    await fingers.put({ id: 0, ...AT });
    await fingers.put({ id: 1, x: 100, y: 100 });
    landed()
      .then(() => fingers.lift({ id: 0, ...AT }))
      .catch(() => {});
  },
  "a long press under way": async () => {
    longPress(AT).catch(() => {});
    await landed();
  },
};

it.each([...Object.keys(hangs), "nothing"])(
  "nothing is left of the case before, and this one ends with %s",
  async (left) => {
    await expectNothingLeft();
    if (left === "nothing") return;
    // No `using`: a case that hangs does not reach it.
    await emulateIpad({ mouse: true });
    emulateInstalledApp();
    await hangs[left]!();
    alsoAtTestEnd(stubGlobal("TouchEvent", undefined));
    alsoAtTestEnd(fakeTimers());
  },
);
