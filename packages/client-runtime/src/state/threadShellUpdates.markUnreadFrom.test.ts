// Fork (Mark unread from here). FORK.md, "Mark unread from here".
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { markUnread } from "./threadShellUpdates.ts";

const runEnd = DateTime.makeUnsafe("2026-11-21T10:00:10.000Z");
const shell = {
  id: ThreadId.make("thread"),
  lastVisitedAt: DateTime.makeUnsafe("2026-11-21T10:00:20.000Z"),
  latestRunCompletedAt: runEnd,
  snoozedUntil: null,
} as unknown as OrchestrationV2ThreadShell;
const now = DateTime.makeUnsafe("2026-11-21T10:01:00.000Z");
const shownFrom = (from?: string) => {
  const seen = markUnread(from === undefined ? {} : { from })(shell, now, false).lastVisitedAt;
  return seen == null ? seen : DateTime.formatIso(seen);
};

it("shows the row seen just before `from` or the latest run's end, whichever is earlier", () => {
  expect(shownFrom("2026-11-21T10:00:04.000Z")).toBe("2026-11-21T10:00:03.999Z");
  expect(shownFrom("2026-11-21T10:00:30.000Z")).toBe("2026-11-21T10:00:09.999Z");
  expect(shownFrom()).toBe("2026-11-21T10:00:09.999Z");
});
