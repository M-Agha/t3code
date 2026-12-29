// Fork (FORK.md, "Tundra on the phone", "Every main screen at phone size"): the tests of one half of
// the screens. Two test files call it, so two workers share the time.
import { afterAll, beforeAll, expect, it, vi } from "vite-plus/test";
import { cdp } from "vite-plus/test/browser";

import {
  layoutNow,
  looseFloors,
  phoneFaults,
  SCREEN_EXCEPTIONS,
  type Smallest,
} from "./phoneRules";
import { openScreen, PHONE_SCREENS, WIDTHS } from "./phoneScreens";

const look = (scheme: "light" | "dark") =>
  cdp().send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: scheme },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });

/** Until two looks in a row find every control in the same place, and nothing animating to an end. */
async function still() {
  let last = "";
  await vi.waitFor(
    () => {
      const now = layoutNow();
      const same = now === last && now !== "";
      last = now;
      expect(same).toBe(true);
      const moving = document
        .getAnimations()
        .filter((one) => one.playState === "running" && one.effect?.getTiming().iterations === 1);
      expect(moving).toHaveLength(0);
    },
    { timeout: 10_000, interval: 50 },
  );
}

export function checkPhoneScreens(half: 0 | 1) {
  vi.setSystemTime(new Date("2026-03-17T20:00:00.000Z"));
  beforeAll(() => look("light"));
  afterAll(() => cdp().send("Emulation.setEmulatedMedia", { features: [] }));

  const cases = PHONE_SCREENS.filter((_, at) => at % 2 === half).flatMap((screen) =>
    (screen.widths ?? WIDTHS).flatMap((width) =>
      (["ordinary", "long"] as const).map((length) => ({ screen, width, length })),
    ),
  );
  // By screen, and only of its cases that opened.
  const smallest = new Map<string, Smallest>();
  const opened = new Map<string, number>();
  it.each(cases)(
    "$screen.name, $width px wide, $length names",
    { timeout: 60_000 },
    async ({ screen, width, length }) => {
      await using open = await openScreen(screen, width, length);
      await vi
        .waitFor(() => {
          for (const { find } of open.promises) expect(find.elements().length).toBeGreaterThan(0);
        })
        // The rule says which one is missing.
        .catch(() => {});
      await still();

      const sizes: Smallest = smallest.get(screen.name) ?? new Map();
      smallest.set(screen.name, sizes);
      opened.set(screen.name, (opened.get(screen.name) ?? 0) + 1);
      const faults = phoneFaults(open.promises, SCREEN_EXCEPTIONS, sizes).map(
        ({ rule, control, measured }) => `${rule}: ${control}: ${measured}`,
      );
      // In the message too: a test report keeps no more, and `verify` tells two faults apart by it.
      expect(
        faults,
        `${screen.name}, ${width} px wide, ${length} names: ${faults.join("; ")}`,
      ).toEqual([]);
    },
  );
  // Last, once the screens are measured. A screen with a case left out has not shown its smallest.
  it("each exception is used, with no floor far under what its screen has", () => {
    const whole = [...opened].filter(
      ([name, count]) => count === cases.filter(({ screen }) => screen.name === name).length,
    );
    expect(whole.length).toBeGreaterThan(0);
    const loose = [
      ...looseFloors(SCREEN_EXCEPTIONS, null, new Map()),
      ...whole.flatMap(([name]) => looseFloors(SCREEN_EXCEPTIONS, name, smallest.get(name)!)),
    ];
    expect(loose, loose.join("; ")).toEqual([]);
  });
}
