import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { ThreadImportService } from "../orchestration-v2/ThreadImportService.ts";
import { handoffClock } from "./handoffRows.ts";
import { ThreadDecisions } from "./ThreadDecisions.ts";

/**
 * Fork (Tracker rows on a handoff): the import service, writing a move's Tracker rows between the
 * history and the first run, so the Tracker reads the continuation after them. Upstream's import does
 * both in one call, but a repeated call only starts the run: so the history goes first without its
 * prompt. A retry after a crash finds the rows undone; receiveHandoffRows does its work once.
 */
export const importsWithTrackerRows = Effect.gen(function* () {
  const imports = yield* ThreadImportService;
  const decisions = yield* ThreadDecisions;
  return ThreadImportService.of({
    ...imports,
    importThread: Effect.fn("ThreadImportService.withTrackerRows")(function* (input) {
      // One clock times the history and the rows, no later than now.
      const { messages, clock } = handoffClock(
        input.messages,
        input.forkThreadRows,
        yield* Clock.currentTimeMillis,
      );
      const timed = { ...input, messages };
      if (input.forkThreadRows === undefined) return yield* imports.importThread(timed);
      const { continuationPrompt: _later, ...history } = timed;
      const { threadId, created } = yield* imports.importThread(history);
      yield* decisions.receiveHandoffRows(threadId, input.forkThreadRows, clock, messages);
      return { ...(yield* imports.importThread(timed)), created };
    }),
  });
});

/** `McpToolAccess.startsThreads` for a tool that imports a thread, through `importsWithTrackerRows`. */
export const startsThreadsWithTrackerRows = <P, A, E, R>(
  modes: Parameters<typeof McpToolAccess.startsThreads<P, A, E, R>>[0],
  handle: Parameters<typeof McpToolAccess.startsThreads<P, A, E, R>>[1],
  linked: Parameters<typeof McpToolAccess.startsThreads<P, A, E, R>>[2],
) =>
  McpToolAccess.startsThreads(
    modes,
    (params: P, started) =>
      handle(params, started).pipe(
        Effect.provideServiceEffect(ThreadImportService, importsWithTrackerRows),
      ),
    linked,
  );
