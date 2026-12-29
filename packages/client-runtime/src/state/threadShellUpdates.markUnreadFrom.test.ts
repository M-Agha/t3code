// Fork (Mark unread from here). FORK.md, "Mark unread from here".
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentThreads from "./environmentThreads.ts";
import * as ThreadCommandQueue from "./threadCommandQueue.ts";
import { createThreadEnvironmentAtoms } from "./threadCommands.ts";
import { markUnreadFrom } from "./threadUnreadFrom.ts";

const runEnd = DateTime.makeUnsafe("2026-11-21T10:00:10.000Z");
const shell = {
  id: ThreadId.make("thread"),
  lastVisitedAt: DateTime.makeUnsafe("2026-11-21T10:00:20.000Z"),
  latestRunCompletedAt: runEnd,
  snoozedUntil: null,
} as unknown as OrchestrationV2ThreadShell;
const now = DateTime.makeUnsafe("2026-11-21T10:01:00.000Z");
const shownFrom = (from?: string, thread = shell) => {
  const seen = markUnreadFrom(from === undefined ? {} : { from })(thread, now, false).lastVisitedAt;
  return seen == null ? seen : DateTime.formatIso(seen);
};

it("shows the row seen just before `from` or the latest run's end, whichever is earlier", () => {
  expect(shownFrom("2026-11-21T10:00:04.000Z")).toBe("2026-11-21T10:00:03.999Z");
  expect(shownFrom("2026-11-21T10:00:30.000Z")).toBe("2026-11-21T10:00:09.999Z");
  expect(shownFrom()).toBe("2026-11-21T10:00:09.999Z");
});

it("clamps `from` to the result before a quiet scheduled run, as the server does", () => {
  const quiet = {
    ...shell,
    latestRunQuiet: true,
    lastResultAt: DateTime.makeUnsafe("2026-11-21T10:00:05.000Z"),
  };
  expect(shownFrom("2026-11-21T10:00:08.000Z", quiet)).toBe("2026-11-21T10:00:04.999Z");
  expect(shownFrom("2026-11-21T10:00:04.000Z", quiet)).toBe("2026-11-21T10:00:03.999Z");
});

it("leaves a thread this client has never seen as it is", () => {
  const unseen = { ...shell, lastVisitedAt: undefined };
  expect(markUnreadFrom({ from: "2026-11-21T10:00:04.000Z" })(unseen, now, false)).toBe(unseen);
});

it("ends a snooze that is over, and keeps one that is not", () => {
  const snoozedUntil = (until: string) => {
    const snoozed = { ...shell, snoozedUntil: DateTime.makeUnsafe(until), snoozedAt: runEnd };
    const seen = markUnreadFrom({ from: "2026-11-21T10:00:04.000Z" })(snoozed, now, false);
    return seen.snoozedUntil == null ? null : DateTime.formatIso(seen.snoozedUntil);
  };
  expect(snoozedUntil("2026-11-21T10:00:30.000Z")).toBeNull();
  expect(snoozedUntil("2026-11-21T10:02:00.000Z")).toBe("2026-11-21T10:02:00.000Z");
});

it.effect("is what the markUnread command shows before the reply", () => {
  let shown: ThreadCommandQueue.ThreadShellUpdate | undefined;
  // Only the queue is asked; it keeps the row's update instead of sending the command.
  const layer = Layer.mergeAll(
    Layer.succeed(ThreadCommandQueue.ThreadCommandQueue, {
      optimistic: (_thread: unknown, update: ThreadCommandQueue.ThreadShellUpdate) => {
        shown = update;
        return Effect.succeed({ sequence: 1 });
      },
    } as unknown as ThreadCommandQueue.ThreadCommandQueue["Service"]),
    Layer.succeed(
      EnvironmentRegistry.EnvironmentRegistry,
      {} as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"],
    ),
    Layer.succeed(
      EnvironmentThreads.EnvironmentThreads,
      {} as unknown as EnvironmentThreads.EnvironmentThreads["Service"],
    ),
    Layer.succeed(
      SecureRandom.SecureRandom,
      SecureRandom.make((size) => new Uint8Array(size)),
    ),
  );
  const commands = createThreadEnvironmentAtoms(
    Atom.runtime(layer),
    () => Atom.make(null),
    () => Atom.make(undefined),
  );
  return Effect.gen(function* () {
    yield* commands.markUnread.run(AtomRegistry.make(), {
      environmentId: EnvironmentId.make("environment"),
      input: { threadId: shell.id, from: "2026-11-21T10:00:04.000Z" },
    });
    expect(shown?.(shell, now, false).lastVisitedAt).toEqual(
      DateTime.makeUnsafe("2026-11-21T10:00:03.999Z"),
    );
  });
});
