import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { threadMoveMessageId } from "@t3tools/contracts/orchestratorMcp";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { ThreadImportService } from "./ThreadImportService.ts";
import { ThreadManagementService } from "./ThreadManagementService.ts";

/** What one import runs on its thread before the first run; an import without it has nothing to run. */
export class BeforeFirstRun extends Context.Service<
  BeforeFirstRun,
  (threadId: ThreadId) => Effect.Effect<void>
>()("t3/orchestration-v2/beforeFirstRun") {}

const runBefore = (threadId: ThreadId) =>
  Effect.serviceOption(BeforeFirstRun).pipe(
    Effect.flatMap(
      Option.match({ onNone: () => Effect.void, onSome: (before) => before(threadId) }),
    ),
  );

/**
 * Fork (Tracker rows on a handoff): upstream's import service, running `BeforeFirstRun` just before it
 * dispatches the continuation, on a retry too, so a crash in between is made good. One import of a move
 * at a time: a second one without rows would start the run before the first's rows are written.
 */
export const withBeforeFirstRun = Effect.fn("ThreadImportService.withBeforeFirstRun")(function* <
  E,
  R,
>(make: Effect.Effect<ThreadImportService["Service"], E, R>) {
  const threads = yield* ThreadManagementService;
  const moves = yield* KeyedLock.make<string>();
  const dispatch: typeof threads.dispatch = (command) =>
    command.type === "message.dispatch" &&
    command.messageId === threadMoveMessageId(command.threadId)
      ? runBefore(command.threadId).pipe(Effect.andThen(threads.dispatch(command)))
      : threads.dispatch(command);
  const imports = yield* make.pipe(
    Effect.provideService(
      ThreadManagementService,
      ThreadManagementService.of({ ...threads, dispatch }),
    ),
  );
  const importThread: ThreadImportService["Service"]["importThread"] = (input) =>
    moves.withLock(
      `${input.source.environmentId}\n${input.source.threadId}\n${input.source.handoffId}`,
      imports.importThread(input).pipe(
        // Without a prompt nothing is dispatched.
        Effect.tap(({ threadId }) =>
          input.continuationPrompt === undefined ? runBefore(threadId) : Effect.void,
        ),
      ),
    );
  return { importThread };
});
