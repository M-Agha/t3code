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
