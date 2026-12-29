import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { LANDED_HIGHLIGHT_MS, usePinnedJumpStore } from "./pinnedJumpStore";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  usePinnedJumpStore.setState({ landed: null });
});

const outlined = () => {
  const { landed } = usePinnedJumpStore.getState();
  return landed?.highlight === true ? landed.rowId : null;
};

// Fork (Message links): FORK.md, "Message links".
it("outlines a landing once its scroll has ended, and an older landing's timer ends no newer one", async () => {
  const { land } = usePinnedJumpStore.getState();
  land("thread", "first");
  await vi.advanceTimersByTimeAsync(0);
  expect(outlined()).toBe("first");

  const scroll = Promise.withResolvers<void>();
  land("thread", "second", scroll.promise);
  await vi.advanceTimersByTimeAsync(LANDED_HIGHLIGHT_MS - 100);
  expect(outlined()).toBeNull();
  scroll.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(outlined()).toBe("second");
  // The first landing's time is up.
  await vi.advanceTimersByTimeAsync(200);
  expect(outlined()).toBe("second");
  await vi.advanceTimersByTimeAsync(LANDED_HIGHLIGHT_MS - 200);
  expect(outlined()).toBeNull();
  expect(usePinnedJumpStore.getState().landed?.rowId).toBe("second");
});
