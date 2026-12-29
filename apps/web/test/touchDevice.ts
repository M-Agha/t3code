import { vi } from "vite-plus/test";
import { cdp, page, type Locator } from "vite-plus/test/browser";

export const PHONE = { width: 412, height: 915 } as const;
export const IPAD_PORTRAIT = { width: 820, height: 1180 } as const;
export const DESKTOP = { width: 1400, height: 900 } as const;

/**
 * A viewport of this size with a touch screen (`pointer: coarse`, `hover: none`), until disposed.
 * `touch: false` keeps the mouse, for the desktop's own behaviour.
 */
export async function emulateDevice(
  size: { readonly width: number; readonly height: number },
  { touch = true }: { readonly touch?: boolean } = {},
): Promise<AsyncDisposable> {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(size.width, size.height);
  if (touch) {
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  }
  return {
    [Symbol.asyncDispose]: async () => {
      if (touch) await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
      await page.viewport(viewport.width, viewport.height);
    },
  };
}

/**
 * An upright iPad as WebKit reports it: `navigator.standalone` exists, and the primary pointer is
 * coarse without hover. An attached mouse turns on `any-hover` alone (scripts' queries only here:
 * style rules keep Chromium's own answer, none).
 */
export async function emulateIpad({
  mouse,
}: {
  readonly mouse: boolean;
}): Promise<AsyncDisposable> {
  const device = new AsyncDisposableStack();
  device.use(await emulateDevice(IPAD_PORTRAIT));
  Object.defineProperty(navigator, "standalone", { value: false, configurable: true });
  device.defer(() => void Reflect.deleteProperty(navigator, "standalone"));
  if (mouse) device.use(emulateMouseBesideTouch());
  return device;
}

/** `any-hover: hover` beside a touch screen: an iPad's mouse, or the one some Samsung phones claim. */
export function emulateMouseBesideTouch(): Disposable {
  const realMatchMedia = window.matchMedia.bind(window);
  const spy = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query: string) =>
      realMatchMedia(query.replace("(any-hover: none)", "(max-width: 0px)")),
    );
  return { [Symbol.dispose]: () => spy.mockRestore() };
}

/** Reports `display-mode: standalone`, as an app added to the home screen does, until disposed. */
export function emulateInstalledApp(): Disposable {
  const realMatchMedia = window.matchMedia.bind(window);
  const spy = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query: string) =>
      query === "(display-mode: standalone)"
        ? realMatchMedia("(min-width: 0px)")
        : realMatchMedia(query),
    );
  return { [Symbol.dispose]: () => spy.mockRestore() };
}

/** Drawn and able to take a press: opacity and pointer events, through every ancestor. */
export const isShown = (locator: Locator) => {
  let opacity = 1;
  for (let node: Element | null = locator.element(); node; node = node.parentElement) {
    opacity *= Number(getComputedStyle(node).opacity);
  }
  return opacity === 1 && getComputedStyle(locator.element()).pointerEvents !== "none";
};

type Point = { readonly x: number; readonly y: number };

/**
 * A finger from one point to another, as the browser hears one: hit-testing, native scrolling and
 * pointer cancels included. `during` runs before the finger lifts; `end: "touchCancel"` is the
 * system taking the finger over, as for Android's edge gesture.
 */
export async function swipe(
  from: Point,
  to: Point,
  {
    steps = 12,
    stepMs = 16,
    during,
    end = "touchEnd",
  }: {
    readonly steps?: number;
    readonly stepMs?: number;
    readonly during?: () => void | Promise<void>;
    readonly end?: "touchEnd" | "touchCancel";
  } = {},
): Promise<void> {
  // CDP counts from the browser page; the tests run in a frame of it.
  const frame = window.frameElement?.getBoundingClientRect();
  const scale = frame ? frame.width / window.innerWidth : 1;
  const at = ({ x, y }: Point) => ({
    x: (frame?.left ?? 0) + x * scale,
    y: (frame?.top ?? 0) + y * scale,
  });
  // Each event says when it happened, so a flick is as fast as asked however slowly CDP answers.
  let timestamp = Date.now() / 1000;
  const send = (
    type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
    touchPoints: Point[],
  ) => cdp().send("Input.dispatchTouchEvent", { type, touchPoints, timestamp });
  await send("touchStart", [at(from)]);
  for (let step = 1; step <= steps; step++) {
    timestamp += stepMs / 1000;
    const along = step / steps;
    await send("touchMove", [
      at({ x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along }),
    ]);
  }
  await during?.();
  // On the window, after every handler of the page: what the lift does has been done.
  const lifted = new Promise((resolve) =>
    window.addEventListener(end.toLowerCase(), resolve, { once: true }),
  );
  await send(end, []);
  await lifted;
}

/** A finger held on a point and lifted, through the browser's own gesture: it selects, or opens a menu. */
export async function press(point: Point, holdMs: number): Promise<void> {
  const frame = window.frameElement?.getBoundingClientRect();
  const scale = frame ? frame.width / window.innerWidth : 1;
  await cdp().send("Input.synthesizeTapGesture", {
    x: Math.round((frame?.left ?? 0) + point.x * scale),
    y: Math.round((frame?.top ?? 0) + point.y * scale),
    duration: holdMs,
    tapCount: 1,
    gestureSourceType: "touch",
  });
}
