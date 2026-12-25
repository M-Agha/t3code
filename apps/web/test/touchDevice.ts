import { vi } from "vite-plus/test";
import { cdp, page } from "vite-plus/test/browser";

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
