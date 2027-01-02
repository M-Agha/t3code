// Fork: what the fork's tests need of fakeEnvironment.ts beyond upstream's own helpers.
import {
  EventId,
  MessageId,
  NodeId,
  RunId,
  RuntimeRequestId,
  TurnItemId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { vi } from "vite-plus/test";

import {
  answerRpc,
  projectionOf,
  pushThreadEvent,
  threadWithHistory,
  type FakeThread,
} from "./fakeEnvironment";

const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");

/**
 * Answers one streaming RPC method with `first` until disposed; `push` sends each live subscription
 * the next value, as the server's later pushes.
 */
export function answerStreamRpc<A>(method: string, first: A) {
  const queues = new Set<Queue.Queue<A>>();
  const answer = answerRpc(method, () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const queue = yield* Queue.unbounded<A>();
        yield* Queue.offer(queue, first);
        queues.add(queue);
        yield* Effect.addFinalizer(() => Effect.sync(() => queues.delete(queue)));
        return Stream.fromQueue(queue);
      }),
    ),
  );
  return {
    push: async (value: A) => {
      for (const queue of queues) await Effect.runPromise(Queue.offer(queue, value));
    },
    [Symbol.dispose]: () => answer[Symbol.dispose](),
  };
}

/**
 * Serves `threads` with their last `kept` items only, and what is older in pages of `size` (one page
 * without it) once asked for, each after `ready`, until disposed. Install the fake environment first.
 */
export function servePaged(
  threads: ReadonlyArray<FakeThread>,
  kept: number,
  { size = Infinity, ready }: { size?: number; ready?: () => Promise<void> } = {},
) {
  const pages: string[] = [];
  const encode = Schema.encodeSync(OrchestrationV2ThreadHistoryPage);
  const stack = new DisposableStack();
  stack.use(
    answerRpc(
      ORCHESTRATION_V2_WS_METHODS.subscribeThread,
      ({ threadId }: { readonly threadId: ThreadId }) => {
        const thread = threads.find(({ id }) => id === threadId);
        if (thread === undefined) return Stream.never;
        const whole = projectionOf(thread);
        const more = whole.turnItems.length > kept;
        const first: ReadonlyArray<OrchestrationV2ThreadStreamItem> = [
          {
            kind: "snapshot",
            snapshotSequence: 1,
            projection: {
              ...whole,
              turnItems: whole.turnItems.slice(-kept),
              visibleTurnItems: whole.visibleTurnItems.slice(-kept),
            },
            historyCursor: more ? String(kept) : null,
            hasMoreHistory: more,
          },
          { kind: "synchronized" },
        ];
        return Stream.concat(Stream.fromIterable(first), Stream.never);
      },
    ),
  );
  const served = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const { pathname, searchParams } = new URL(
      input instanceof Request ? input.url : String(input),
      location.href,
    );
    const thread = threads.find(
      ({ id }) => pathname === `/api/orchestration/threads/${id}/history`,
    );
    if (thread === undefined) return served(input, init);
    pages.push(thread.id);
    await ready?.();
    // A cursor counts the items below it.
    const older = projectionOf(thread).visibleTurnItems.slice(
      0,
      -Number(searchParams.get("cursor")),
    );
    const more = older.length > size;
    const page = encode({
      snapshotSequence: 1,
      items: older.slice(more ? -size : 0),
      nextCursor: more ? String(Number(searchParams.get("cursor")) + size) : null,
      hasMoreHistory: more,
    });
    return Response.json(page);
  };
  stack.defer(() => void (globalThis.fetch = served));
  return {
    /** The thread of each page asked for so far. */
    pages,
    [Symbol.dispose]: () => stack.dispose(),
  };
}

type LiveEvent = OrchestrationV2DomainEvent extends infer Event
  ? Event extends {
      readonly type:
        | "run.updated"
        | "turn-item.updated"
        | "runtime-request.updated"
        | "provider-turn.updated";
      readonly payload: unknown;
    }
    ? Pick<Event, "type" | "payload">
    : never
  : never;
let emitted = 0;

/** Delivers one domain event, such as a run or turn-item update, to the thread's subscription. */
export async function emitThreadEvent(threadId: ThreadId, event: LiveEvent): Promise<void> {
  emitted += 1;
  const id = EventId.make(`fork-event-${emitted}`);
  // The Tracker's snapshot can show before the thread's own subscription is live.
  await vi.waitFor(() => pushThreadEvent({ ...event, id, threadId, occurredAt: AT }));
}

const itemOf = (threadId: ThreadId, runId: RunId, id: string, ordinal: number) => ({
  id: TurnItemId.make(id),
  threadId,
  runId,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status: "completed" as const,
  title: null,
  startedAt: AT,
  completedAt: AT,
  updatedAt: AT,
});

export function userItem(
  threadId: ThreadId,
  runId: RunId,
  id: string,
  ordinal: number,
  text: string,
): OrchestrationV2TurnItem {
  return {
    ...itemOf(threadId, runId, id, ordinal),
    type: "user_message",
    messageId: MessageId.make(id),
    text,
    attachments: [],
    inputIntent: "turn_start",
    createdBy: "user",
    creationSource: "web",
  };
}

export function runningRun(
  threadId: ThreadId,
  id: string,
  ordinal: number,
  userMessageId: string,
): OrchestrationV2Run {
  return {
    ...threadWithHistory(id, 1).runs[0]!,
    id: RunId.make(id),
    threadId,
    ordinal,
    userMessageId: MessageId.make(userMessageId),
    status: "running",
    completedAt: null,
  };
}

/** A one-turn thread whose agent waits on an answer to one question. */
export function threadWithQuestion(name: string, question: string): FakeThread {
  const thread = threadWithHistory(name, 1);
  const requestId = RuntimeRequestId.make(`${name}-request`);
  return {
    ...thread,
    items: [
      ...thread.items,
      {
        ...itemOf(thread.id, RunId.make(`${name}-run-0`), `${name}-question`, 2),
        type: "user_input_request",
        requestId,
        responseMode: "message",
        questions: [
          {
            id: "choice",
            header: "Choice",
            question,
            required: true,
            allowCustomAnswer: false,
            options: [{ label: "Continue", value: "continue", description: "Resume work" }],
          },
        ],
      },
    ],
    runtimeRequests: [
      {
        id: requestId,
        nodeId: NodeId.make(`${name}-node`),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: AT,
        resolvedAt: null,
      },
    ],
  };
}

/** A one-turn thread whose agent waits for leave to run a command. */
export function threadWithApproval(name: string): FakeThread {
  const thread = threadWithHistory(name, 1);
  const requestId = RuntimeRequestId.make(`${name}-request`);
  return {
    ...thread,
    items: [
      ...thread.items,
      {
        ...itemOf(thread.id, RunId.make(`${name}-run-0`), `${name}-approval`, 2),
        type: "approval_request",
        requestId,
        requestKind: "command",
        prompt: "ls",
      },
    ],
    runtimeRequests: [
      {
        id: requestId,
        nodeId: NodeId.make(`${name}-node`),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "command",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: AT,
        resolvedAt: null,
      },
    ],
  };
}

/**
 * Holds every request for the environment's descriptor until `release`, as a Mac that answers late
 * does: the app registers the Mac that serves it only from that answer. Install the fake
 * environment first; disposing releases it.
 */
export function holdEnvironmentDescriptor() {
  const serving = globalThis.fetch;
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalThis.fetch = (input, init) =>
    new URL(input instanceof Request ? input.url : String(input), window.location.href).pathname ===
    "/.well-known/t3/environment"
      ? released.then(() => serving(input, init))
      : serving(input, init);
  return {
    release: () => release(),
    [Symbol.dispose]: () => {
      release();
      if (globalThis.fetch !== serving) globalThis.fetch = serving;
    },
  };
}
