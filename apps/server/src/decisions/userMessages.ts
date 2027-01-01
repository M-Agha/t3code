// Fork (The Messages tab): FORK.md, "Pinned messages".
import {
  GuestMessageId,
  MessageId,
  type ScheduledTaskId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import { isCompactionCommandMessage } from "@t3tools/contracts/orchestrationV2";
import type { ThreadUserMessage, ThreadUserMessages } from "@t3tools/contracts/threadDecisions";
import {
  assistantCitationsToPlainText,
  splitsSurrogatePair,
} from "@t3tools/shared/assistantCitations";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { imageMimeType } from "@t3tools/shared/image";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import { decisionSql } from "./questionRows.ts";

// More than two lines of the Tracker at its widest; the message itself is in the thread.
const PREVIEW_LIMIT = 400;

/** A message's text as the chat shows it: chips as their labels, a quote of the agent as its words. */
export const shownTextOf = (text: string) =>
  isAttachmentOnlyBootstrapPrompt(text)
    ? ""
    : assistantCitationsToPlainText(
        replaceComposerContextReferences(text, (reference) => reference.label),
      );

export const cutTo = (limit: number, text: string) => {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - (splitsSurrogatePair(text, limit - 1) ? 2 : 1))}…`;
};

interface UserMessageRow {
  readonly id: string;
  readonly text: string;
  readonly createdAt: string;
  readonly createdBy: "user" | "system" | null;
  readonly scheduledTaskId: ScheduledTaskId | null;
  readonly guestMessageId: string | null;
  readonly guestName: string | null;
  readonly attachments: string;
  readonly attached: number;
}

const decodeAttachments = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ChatAttachment)),
);

/**
 * The rows of `readUserMessages`: turn items, what the chat itself is drawn from, in its order and with its
 * time. What is hidden is `isOrchestrationV2TurnItemVisible` for a user message, an answer the web client
 * folds into its question's row (`foldedAnswerRunIdByMessageId`: both in one run), and, in
 * `readUserMessages`, a `/compact`.
 */
export const userMessageRows = (sql: SqlClient.SqlClient, threadId: ThreadId) =>
  sql<UserMessageRow>`
    SELECT json_extract(item.payload_json, '$.messageId') AS id,
      COALESCE(json_extract(item.payload_json, '$.startedAt'), item.updated_at) AS "createdAt",
      COALESCE(json_extract(item.payload_json, '$.text'), '') AS text,
      json_extract(item.payload_json, '$.createdBy') AS "createdBy",
      json_extract(item.payload_json, '$.scheduledTaskId') AS "scheduledTaskId",
      json_extract(item.payload_json, '$.context.guest.guestMessageId') AS "guestMessageId",
      json_extract(item.payload_json, '$.context.guest.name') AS "guestName",
      COALESCE(json_extract(item.payload_json, '$.attachments'), '[]') AS attachments,
      COALESCE(json_array_length(item.payload_json, '$.attachments'), 0) AS attached
    FROM orchestration_v2_projection_turn_items AS item
    LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
    WHERE item.thread_id = ${threadId} AND item.type = 'user_message'
      AND json_extract(item.payload_json, '$.createdBy') IS NOT 'agent'
      AND ${decisionSql(sql).inTranscript()}
      AND NOT (json_extract(item.payload_json, '$.messageId') GLOB 'async-answer:*' AND EXISTS (
        SELECT 1 FROM orchestration_v2_projection_turn_items AS question
        WHERE question.thread_id = item.thread_id AND question.type = 'user_input_request'
          AND question.run_id IS item.run_id
          AND 'async-answer:' || json_extract(question.payload_json, '$.questionAnswer.requestId')
            = json_extract(item.payload_json, '$.messageId')
      ))
      AND NOT (
        json_extract(item.payload_json, '$.inputIntent') IS 'queued_turn' AND (
          item.status = 'pending' OR run.status IS 'queued' OR (
            run.status IS 'cancelled' AND json_extract(run.payload_json, '$.startedAt') IS NULL
          )
        )
      )
    ORDER BY item.ordinal DESC, item.turn_item_id DESC
  `;

/**
 * The user messages that stand in a thread's chat, newest first, all but another agent's. What a fork or a
 * side chat inherited is in its parent's rows, not here.
 */
export const readUserMessages = Effect.fn("readUserMessages")(function* (
  sql: SqlClient.SqlClient,
  threadId: ThreadId,
) {
  const rows = yield* userMessageRows(sql, threadId);
  const messages = rows.flatMap((row): ThreadUserMessage[] => {
    if (row.attached === 0 && isCompactionCommandMessage({ role: "user", text: row.text })) {
      return [];
    }
    // One that no longer decodes still counts, as a file: it must not hide every other message.
    const pictures = Option.getOrElse(decodeAttachments(row.attachments), () => []).filter(
      (attachment) => attachment.type === "image" || imageMimeType(attachment) !== null,
    ).length;
    const isGuests = row.guestMessageId !== null && row.guestName !== null;
    return [
      {
        id: MessageId.make(row.id),
        text: isGuests ? "" : cutTo(PREVIEW_LIMIT, shownTextOf(row.text)),
        createdAt: row.createdAt,
        ...(row.createdBy !== null && { createdBy: row.createdBy }),
        ...(row.scheduledTaskId !== null && { scheduledTaskId: row.scheduledTaskId }),
        ...(isGuests && {
          context: {
            guest: {
              guestMessageId: GuestMessageId.make(row.guestMessageId),
              name: row.guestName,
              text: "",
            },
          },
        }),
        pictures,
        files: row.attached - pictures,
      },
    ];
  });
  return { messages } satisfies ThreadUserMessages;
});
