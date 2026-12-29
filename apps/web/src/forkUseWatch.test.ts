// Fork (FORK.md, "The use counter"): which of the router's own moves is the owner opening a page.
import type { AnyRouter } from "@tanstack/react-router";
import { expect, it } from "vite-plus/test";

import { takeUses } from "./forkUse";
import { watchUses } from "./forkUseWatch";

it.each([
  { from: undefined, to: "/catch-up", why: "a page load on it", counts: [] },
  // A launch whose server answers late can settle on / first.
  { from: "/", to: "/catch-up", why: "the launch, which shows it by itself", counts: [] },
  { from: "/catch-up", to: "/catch-up", why: "a sheet's step over it", counts: [] },
  { from: "/env/thread", to: "/catch-up", why: "opened from a thread", counts: ["catch-up-open"] },
  { from: "/env/thread", to: "/settings", why: "opened", counts: ["phone-settings-list"] },
  { from: "/settings/labs", to: "/settings", why: "back from a section", counts: [] },
  { from: "/env/thread", to: "/settings/labs", why: "straight to a section", counts: [] },
])("counts $counts from $from to $to: $why", ({ from, to, counts }) => {
  takeUses();
  const resolved: Array<(event: object) => void> = [];
  const router = {
    subscribe: (_event: string, listener: (event: object) => void) => {
      resolved.push(listener);
      return () => {};
    },
  } as unknown as AnyRouter;
  const stop = watchUses(router);
  for (const listener of resolved) {
    listener({
      fromLocation: from === undefined ? undefined : { pathname: from },
      toLocation: { pathname: to },
    });
  }
  stop();
  expect(takeUses().map(({ feature }) => feature)).toEqual(counts);
});
