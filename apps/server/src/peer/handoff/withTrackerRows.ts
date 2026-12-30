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
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ThreadDecisions from "../../decisions/ThreadDecisions.ts";
import { ProjectToolkit } from "../../mcp/toolkits/project/tools.ts";
import type { ProjectionTimelinePage } from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../PeerForwarding.ts";
import * as PeerLinks from "../PeerLinks.ts";

const { source, messages } = OrchestratorMcpThreadImportInput.fields;
const isImport = Schema.is(Schema.Struct({ source, messages }));

/**
 * How many threads' readings are kept: a failed move's stays for its retry, and no failure says it was
 * the last. Ceiling: of more moves than this between reading and sending, the earliest fail unsent;
 * should that happen, drop the reading of a move whose send failed before any other.
 */
const READINGS_KEPT = 10;

type ReadItem = ProjectionTimelinePage["items"][number];

/**
 * The id here of each message `sent`, in its order, told by what ThreadHandoff writes of an item it
 * `read`: role, cut text, start time. A move sends the newest that fit, so both are matched from their
 * newest end: an older twin that did not fit never takes a sent one's place. A report has no message
 * here, and an id no row names holds its place.
 */
const sentMessageIds = (
  sent: ReadonlyArray<OrchestratorMcpImportedMessage>,
  read: ReadonlyArray<ReadItem>,
): ReadonlyArray<MessageId> => {
  const stored = read.flatMap(({ item }) =>
    item.type === "user_message" || item.type === "assistant_message"
      ? [
          {
            id: item.messageId,
            role: item.type === "user_message" ? "user" : "assistant",
            text: item.text.slice(0, 200_000),
            createdAt: DateTime.formatIso(item.startedAt ?? item.updatedAt),
          },
        ]
      : [],
  );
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
 * It also reads the conversation through here, so the rows' messages are the very ones it read.
 */
export const withTrackerRows = Effect.provide(
  Layer.effectContext(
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
      // What a move last read of its thread, oldest first; dropped once an import of it succeeds, or
      // once `READINGS_KEPT` other threads were read since.
      const lastRead = new Map<ThreadId, ReadonlyArray<ReadItem>>();
      const getTimelinePage: typeof threads.getTimelinePage = (threadId, options) =>
        threads.getTimelinePage(threadId, options).pipe(
          Effect.tap(({ items }) =>
            Effect.sync(() => {
              // Pages come newest first; the first has no bound, so a new reading replaces the last.
              const { beforePosition = Number.POSITIVE_INFINITY } = options;
              const kept = lastRead.get(threadId);
              // Dropped between two of its pages: half a reading would lose pins without a word.
              if (kept === undefined && beforePosition !== Number.POSITIVE_INFINITY) return;
              const newer = (kept ?? []).filter(({ position }) => position >= beforePosition);
              lastRead.delete(threadId);
              lastRead.set(threadId, [...items, ...newer]);
              const [oldest] = lastRead.keys();
              if (lastRead.size > READINGS_KEPT && oldest !== undefined) lastRead.delete(oldest);
            }),
          ),
        );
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
        const read = lastRead.get(threadId);
        // Upstream reads the conversation another way: a move that fails says so, lost pins would not.
        if (read === undefined)
          return yield* notSent("The conversation could not be read. Move it again.");
        const rows = yield* decisions.handoffRows(threadId, sentMessageIds(sent, read));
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
          Effect.tap(() => Effect.sync(() => lastRead.delete(params.source.threadId))),
        );
      };
      return Context.make(PeerForwarding.PeerForwarding, { ...forwarding, call }).pipe(
        Context.add(ThreadManagement.ThreadManagementService, { ...threads, getTimelinePage }),
      );
    }),
  ),
);
