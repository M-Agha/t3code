import { type EnvironmentId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestratorMcpFailure,
  type OrchestratorMcpImportedMessage,
  OrchestratorMcpThreadImportInput,
} from "@t3tools/contracts/orchestratorMcp";
import {
  THREAD_HANDOFF_ROWS_VERSION,
  type ThreadHandoffRows,
} from "@t3tools/contracts/threadDecisions";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ThreadDecisions from "../../decisions/ThreadDecisions.ts";
import { ProjectToolkit } from "../../mcp/toolkits/project/tools.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../PeerForwarding.ts";
import * as PeerLinks from "../PeerLinks.ts";

const { source, messages } = OrchestratorMcpThreadImportInput.fields;
const isImport = Schema.is(Schema.Struct({ source, messages }));

interface ShownMessage extends Pick<OrchestratorMcpImportedMessage, "role" | "text" | "createdAt"> {
  readonly id: MessageId;
}

/**
 * The conversation as ThreadHandoff's `shownMessages` reads it, oldest first, with each message's id
 * here. A timeline item's time is not its message's: a steered message's item starts when it is sent on.
 */
const shownMessages = Effect.fnUntraced(function* (threadId: ThreadId) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const newestFirst: Array<ShownMessage> = [];
  let beforePosition = Number.POSITIVE_INFINITY;
  while (newestFirst.length < 2_000) {
    const page = yield* threads.getTimelinePage(threadId, {
      view: "messages",
      beforePosition,
      limit: 2_000,
    });
    for (const { item } of page.items.toReversed()) {
      if (
        (item.type !== "user_message" && item.type !== "assistant_message") ||
        (item.type === "assistant_message" && item.streaming) ||
        item.text.trim() === ""
      )
        continue;
      newestFirst.push({
        id: item.messageId,
        role: item.type === "user_message" ? "user" : "assistant",
        text: item.text.slice(0, 200_000),
        createdAt: DateTime.formatIso(item.startedAt ?? item.updatedAt),
      });
    }
    const [oldest] = page.items;
    if (!page.hasEarlier || oldest === undefined) break;
    beforePosition = oldest.position;
  }
  return newestFirst.toReversed();
});

/**
 * The id here of each message `sent`, in its order: the rows point at messages by their place in it.
 * A move sends the newest that fit, so both lists are matched from their newest end: an older twin
 * that did not fit never takes a sent one's place. A report has no message here, and an id no row
 * names holds its place.
 */
const sentMessageIds = (
  sent: ReadonlyArray<OrchestratorMcpImportedMessage>,
  stored: ReadonlyArray<ShownMessage>,
): ReadonlyArray<MessageId> => {
  let end = stored.length;
  return sent
    .toReversed()
    .map((message, index) => {
      const at = stored.findLastIndex(
        ({ role, text, createdAt }, place) =>
          place < end &&
          role === message.role &&
          createdAt === message.createdAt &&
          text === message.text,
      );
      const found = stored[at];
      if (found === undefined) return MessageId.make(`handoff-report:${index}`);
      end = at;
      return found.id;
    })
    .toReversed();
};

/**
 * Fork (Tracker rows on a handoff): ThreadHandoff built over a forwarding whose t3_thread_import
 * carries the thread's Tracker rows, for the messages that call sends. They go only to a peer that
 * reads them: an official build refuses an argument it does not know, which would fail the whole move.
 */
export const withTrackerRows = Effect.provideServiceEffect(
  PeerForwarding.PeerForwarding,
  Effect.gen(function* () {
    const forwarding = yield* PeerForwarding.PeerForwarding;
    const links = yield* PeerLinks.PeerLinks;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const threads = yield* ThreadManagement.ThreadManagementService;

    // A code ThreadHandoff takes for a move that was not sent: a first one ends as failed and the thread
    // stays, and one that may have landed is tried again. The rows are never dropped without a word.
    const notSent = (message: string) =>
      new OrchestratorMcpFailure({ code: "thread_not_sendable", message });
    // What each attempt sent, by its list of messages: a second send of it carries the same rows.
    const sentWith = new WeakMap<
      ReadonlyArray<OrchestratorMcpImportedMessage>,
      { readonly rows: ThreadHandoffRows | undefined }
    >();
    const rowsFor = Effect.fn("ThreadHandoff.trackerRows")(function* (
      environmentId: EnvironmentId,
      threadId: ThreadId,
      sent: ReadonlyArray<OrchestratorMcpImportedMessage>,
    ) {
      const earlier = sentWith.get(sent);
      if (earlier !== undefined) return earlier.rows;
      const peer = yield* links
        .resolve(environmentId)
        .pipe(Effect.mapError((error) => notSent(error.message)));
      if (peer.capabilities.forkThreadRows !== THREAD_HANDOFF_ROWS_VERSION) {
        sentWith.set(sent, { rows: undefined });
        return undefined;
      }
      const stored = yield* shownMessages(threadId).pipe(
        Effect.provideService(ThreadManagement.ThreadManagementService, threads),
        Effect.tapError((cause) =>
          Effect.logWarning("A moving thread's messages were not read for its Tracker rows", {
            threadId,
            cause,
          }),
        ),
        Effect.mapError(() => notSent("The conversation could not be read.")),
      );
      const rows = yield* decisions.handoffRows(threadId, sentMessageIds(sent, stored));
      sentWith.set(sent, { rows });
      return rows;
    });

    const call: PeerForwarding.PeerForwarding["Service"]["call"] = (
      scope,
      tool,
      environmentId,
      params,
    ) => {
      if (tool.name !== ProjectToolkit.tools.t3_thread_import.name || !isImport(params))
        return forwarding.call(scope, tool, environmentId, params);
      return rowsFor(environmentId, params.source.threadId, params.messages).pipe(
        Effect.flatMap((forkThreadRows) =>
          forwarding.call(
            scope,
            tool,
            environmentId,
            forkThreadRows === undefined ? params : { ...params, forkThreadRows },
          ),
        ),
      );
    };
    return PeerForwarding.PeerForwarding.of({ ...forwarding, call });
  }),
);
