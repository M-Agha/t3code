import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { isDelegatedAppThread } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as ThreadDecisions from "../../../decisions/ThreadDecisions.ts";
import { trimmedDecided } from "../../../decisions/toolAsks.ts";
import { assertSameLink } from "../../linkOrigin.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readableDelegatedTaskId, readCaller, unavailable } from "../../threadAccess.ts";
import type { forkThreadTools } from "./forkTools.ts";

export const CHILD_PARK_REFUSAL =
  "not parked: only the main thread parks on the user's list; put follow-ups in your report to your parent";

// The service refuses a thread that is not a main thread (ThreadDecisions' threadRole, as for parks), so
// the caller's thread is passed as it is.
const callerQuestions = Effect.fn("mcp.callerQuestions")(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "Settling questions");
  return { threadId: thread.threadId, decisions: yield* ThreadDecisions.ThreadDecisions };
});
const questionFailure = (error: { readonly message: string }) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message: error.message });

const required = <A>(value: A | undefined, name: string) =>
  value === undefined
    ? Effect.fail(
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message: `This action needs \`${name}\`.`,
        }),
      )
    : Effect.succeed(value);

type ForkThreadTools = {
  readonly [T in (typeof forkThreadTools)[number] as T["name"]]: T;
};

/** Fork: the handlers of `forkThreadTools`, spread last into ThreadToolkit's. */
export const forkThreadHandlers: McpToolAccess.Handlers<ForkThreadTools> = {
  t3_question: McpToolAccess.either(
    (input) => input.action === "list",
    McpToolAccess.readsAsCaller(() =>
      Effect.gen(function* () {
        const { threadId, decisions } = yield* callerQuestions();
        const questions = yield* decisions
          .agentQuestions(threadId)
          .pipe(Effect.mapError(questionFailure));
        return { questions };
      }),
    ),
    McpToolAccess.actsAsCaller((input) =>
      Effect.gen(function* () {
        const { threadId, decisions } = yield* callerQuestions();
        if (input.action === "ask") {
          const asked = yield* decisions
            .ask({ threadId, questions: yield* required(input.questions, "questions") })
            .pipe(Effect.mapError(questionFailure));
          return { asked };
        }
        if (input.action === "decided") {
          const items = yield* required(input.items, "items");
          yield* decisions.decided({ threadId, items }).pipe(Effect.mapError(questionFailure));
          const bare = trimmedDecided(items).filter((item) => item.headline === null).length;
          return {
            message: `Recorded in the user's Tracker under Decided without asking; they can veto each there.${bare === 0 ? "" : ` ${bare} had no \`headline\`, so the user's catch-up page shows its text; give each one next time.`}`,
          };
        }
        const question = {
          threadId,
          label: yield* required(input.label, "label"),
          askedIn: yield* required(input.askedIn, "askedIn"),
        };
        const message = yield* (
          input.action === "answer"
            ? decisions.settle({
                ...question,
                action: "answer",
                words: yield* required(input.words, "words"),
                source: input.source,
              })
            : decisions.settle({
                ...question,
                action: "drop",
                reason: yield* required(input.reason, "reason"),
              })
        ).pipe(Effect.mapError(questionFailure));
        return { message };
      }),
    ),
  ),
  t3_park: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "Parking");
      const { threads } = yield* readCaller();
      const caller = yield* threads
        .getThreadShell(thread.threadId)
        .pipe(Effect.mapError(unavailable));
      if (caller === null || caller.deletedAt !== null) {
        return yield* new OrchestratorMcpFailure({
          code: "thread_not_found",
          message: "The calling thread was not found.",
        });
      }
      if (isDelegatedAppThread(caller)) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: CHILD_PARK_REFUSAL,
        });
      }
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* decisions
        .park({
          threadId: caller.id,
          parkedBy: "agent",
          items: [{ kind: input.kind, text: input.text }],
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
          ),
        );
      return { message: "Parked in this thread's Parked tab; the user sees it there." };
    }),
  ),
  // Fork (Agent pins): any thread, own included, and even from a read-only or plan-mode agent, so
  // no mode limit applies; a fenced link still pins only threads it started (FORK.md, "Pinned messages").
  t3_message_pin: McpToolAccess.writes(
    (input) =>
      Effect.gen(function* () {
        const caller = yield* readCaller();
        const shell = (threadId: ThreadId) =>
          caller.threads.getThreadShell(threadId).pipe(Effect.mapError(unavailable));
        // A delegated task's id copied with raw colons names the stored one, as t3_thread_read reads it.
        const exact = yield* shell(input.threadId);
        const delegated = exact === null ? readableDelegatedTaskId(input.threadId) : null;
        const target = delegated === null ? exact : yield* shell(delegated);
        if (target === null || target.deletedAt !== null) {
          return yield* new OrchestratorMcpFailure({
            code: "thread_not_found",
            message: `Thread ${input.threadId} was not found.`,
          });
        }
        yield* assertSameLink(caller, target);
        const decisions = yield* ThreadDecisions.ThreadDecisions;
        const { messageId } = yield* decisions
          .agentPin({ threadId: target.id, itemId: input.itemId })
          .pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
            ),
          );
        return {
          messageId,
          link: McpInvocationContext.threadLinkFor(caller.scope, target.id, target.title),
          messageLink: McpInvocationContext.threadLinkFor(
            caller.scope,
            target.id,
            target.title,
            messageId,
          ),
        };
      }),
    { linkedCallers: "allowed" },
  ),
};
