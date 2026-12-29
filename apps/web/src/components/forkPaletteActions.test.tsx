// Fork: FORK.md, "The Tracker panel" and "The catch-up page". The rows in the palette itself, each
// after its upstream row, are ChatView.parked.browser.test.tsx's.
import type { useGT } from "gt-react";
import { expect, it, vi } from "vite-plus/test";

import { makeThreadFixture } from "../test-fixtures";
import type { CommandPaletteActionItem } from "./CommandPalette.logic";
import { insertForkPaletteActions } from "./forkPaletteActions";

const upstreamRow = (value: string): CommandPaletteActionItem => ({
  kind: "action",
  value,
  searchTerms: [],
  title: value,
  icon: null,
  run: async () => {},
});

it("puts the fork's rows last where upstream no longer has the rows they follow", () => {
  const items = [upstreamRow("action:new-thread"), upstreamRow("action:settings")];
  insertForkPaletteActions(items, String.raw as ReturnType<typeof useGT>, {
    activeThread: makeThreadFixture(),
    navigate: vi.fn(),
  });
  expect(items.map((item) => item.value)).toEqual([
    "action:new-thread",
    "action:settings",
    "action:open-thread-decisions",
    "action:open-thread-parked",
    "action:open-thread-artifacts",
    "action:catch-up",
  ]);
});
