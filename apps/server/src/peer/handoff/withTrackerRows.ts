import { type EnvironmentId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestratorMcpImportedMessage,
  OrchestratorMcpThreadImportInput,
} from "@t3tools/contracts/orchestratorMcp";
import { THREAD_HANDOFF_ROWS_VERSION } from "@t3tools/contracts/threadDecisions";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ThreadDecisions from "../../decisions/ThreadDecisions.ts";
import { ProjectToolkit } from "../../mcp/toolkits/project/tools.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../PeerForwarding.ts";
import * as PeerLinks from "../PeerLinks.ts";

const { source, messages } = OrchestratorMcpThreadImportInput.fields;
const isImport = Schema.is(Schema.Struct({ source, messages }));

/**
 * The id here of each message `sent`, in its order: the rows point at messages by their place in it.
 * Both lists run the same way, so each message is the next stored one of its role, time and text. A
 * report has none here, and an id no row names holds its place.
 */
const sentMessageIds = (
  sent: ReadonlyArray<OrchestratorMcpImportedMessage>,
  stored: ReadonlyArray<{
    readonly id: MessageId;
    readonly role: string;
    readonly text: string;
    readonly createdAt: DateTime.Utc;
  }>,
): ReadonlyArray<MessageId> => {
  let next = 0;
  return sent.map((message, index) => {
    const at = stored.findIndex(
      ({ role, text, createdAt }, place) =>
        place >= next &&
        role === message.role &&
        DateTime.formatIso(createdAt) === message.createdAt &&
        text.slice(0, 200_000) === message.text,
    );
    const found = stored[at];
    if (found === undefined) return MessageId.make(`handoff-report:${index}`);
    next = at + 1;
    return found.id;
  });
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

    const rowsFor = Effect.fn("ThreadHandoff.trackerRows")(
      function* (
        environmentId: EnvironmentId,
        threadId: ThreadId,
        sent: ReadonlyArray<OrchestratorMcpImportedMessage>,
      ) {
        const peer = yield* links.resolve(environmentId);
        if (peer.capabilities.forkThreadRows !== THREAD_HANDOFF_ROWS_VERSION) return undefined;
        const stored = yield* threads.getThreadRecords(threadId, ["messages"], {
          messageRoles: ["user", "assistant"],
          recentMessageLimit: 2_000,
        });
        return yield* decisions.handoffRows(threadId, sentMessageIds(sent, stored.messages));
      },
      // The import that follows fails on a broken link or database itself, with its own words.
      (rows, environmentId, threadId) =>
        rows.pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("A moving thread's Tracker rows were not read", {
              environmentId,
              threadId,
              cause,
            }),
          ),
          Effect.option,
          Effect.map(Option.getOrUndefined),
        ),
    );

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
