// Base UI asks for Android when its module is first evaluated, so this file reports Chrome on
// Android before any import runs.
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { emulateDevice, PHONE } from "../../../test/touchDevice";
import { Sheet, SheetPopup, SheetTitle } from "./sheet";

vi.hoisted(() => {
  Object.defineProperty(navigator, "userAgent", {
    value:
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
    configurable: true,
  });
  Object.defineProperty(navigator, "userAgentData", {
    value: { platform: "Android", brands: [], mobile: true },
    configurable: true,
  });
});

it.each([
  ["a sheet a swipe closes", "right"],
  ["a plain sheet", undefined],
] as const)("Android's Back closes %s once, by one close watcher", async (_, swipeToClose) => {
  const watchers = new Set<{ requestClose: () => void }>();
  const RealCloseWatcher = window.CloseWatcher as unknown as new () => EventTarget & {
    requestClose(): void;
    destroy(): void;
  };
  class CountedCloseWatcher extends RealCloseWatcher {
    constructor() {
      super();
      watchers.add(this);
    }
    override destroy() {
      watchers.delete(this);
      super.destroy();
    }
  }
  vi.stubGlobal("CloseWatcher", CountedCloseWatcher);
  using stubs = new DisposableStack();
  stubs.defer(() => vi.unstubAllGlobals());
  await using _phone = await emulateDevice(PHONE);
  const onOpenChange = vi.fn();
  await using _screen = await render(
    <Sheet open onOpenChange={onOpenChange} {...(swipeToClose ? { swipeToClose } : {})}>
      <SheetPopup keepMounted>
        <SheetTitle>Panel</SheetTitle>
      </SheetPopup>
    </Sheet>,
  );
  await vi.waitFor(() => expect(watchers.size).toBe(1));
  await act(() => [...watchers][0]!.requestClose());
  const heard = () => onOpenChange.mock.calls.map(([open]) => open);
  // A sheet a swipe closes glides out first: its owner hears a frame later.
  await vi.waitFor(() => expect(heard()).toEqual([false]));
  // And nothing more once that glide is over.
  await Promise.allSettled(document.getAnimations().map(({ finished }) => finished));
  expect(heard()).toEqual([false]);
});
