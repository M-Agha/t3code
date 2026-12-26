import { MessageId } from "@t3tools/contracts/baseSchemas";
import {
  ENDED_RUN_STATUSES,
  THREAD_DECISION_STALE_AFTER_MS,
  ThreadDecisionOption,
  type ThreadDecisionQuestion,
} from "@t3tools/contracts/threadDecisions";
import { answerPart, closingFor, splitQuestion } from "@t3tools/shared/sessionKit/decisions";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { askedParts } from "./toolAsks.ts";

// Fork-only: how the decision tables' rows are read, for one thread's Tracker (ThreadDecisions.ts) and for
// every thread at once (../catchUp/CatchUpStore.ts), so both say the same of one question.

// The line the Tracker's Veto adds for a choice made without asking (`decisionMessages.veto`).
const VETO_PREFIX = "Veto: ";

// The full answer stays in the database; the snapshot carries a preview of the question's own part.
const ANSWER_TEXT_LIMIT = 300;

const preview = (text: string) =>
  text.length > ANSWER_TEXT_LIMIT ? `${text.slice(0, ANSWER_TEXT_LIMIT - 1)}…` : text;

/** A question's own part of the message that answered it (answerPart), cut to a preview. */
export const answerPreview = (message: string, label: string) =>
  preview(answerPart(message, label));

/**
 * When an open question reads as stale: N past its current wording's asking (`asked_at`, which a re-ask
 * moves to its newest revision) or past Keep, whichever is later.
 */
const staleAfter = (askedAt: string, keptAt: string | null) =>
  DateTime.formatIso(
    DateTime.add(DateTime.makeUnsafe(keptAt !== null && keptAt > askedAt ? keptAt : askedAt), {
      milliseconds: THREAD_DECISION_STALE_AFTER_MS,
    }),
  );

export interface QuestionRow {
  readonly label: string;
  readonly text: string;
  readonly sourceMessageId: string;
  readonly askedAt: string;
  readonly state: ThreadDecisionQuestion["state"];
  readonly answerText: string | null;
  readonly answerMessageId: string | null;
  readonly resolvedAt: string | null;
  /** 'agent' when t3_question settled it (fork migration 008); NULL otherwise. */
  readonly settledBy: string | null;
  /** Beside settled_by 'agent': 'replaced' or 'withdrawn' (fork migration 014); NULL otherwise. */
  readonly settledHow: ThreadDecisionQuestion["settledHow"];
  /** When the owner pressed Keep on it while stale (fork migration 014). */
  readonly keptAt: string | null;
  /** The columns fork migration 011 added: a tool-asked question's parts, NULL on a reply's. */
  readonly origin: "reply" | "tool";
  readonly optionsJson: string | null;
  readonly pick: string | null;
  readonly reason: string | null;
  readonly context: string | null;
  readonly blocks: string | null;
  readonly oneWay: number | null;
  readonly matchedOption: string | null;
  /** The run whose `ask` asked its current wording (`askingRun`); NULL for a reply's. */
  readonly askedInRun: string | null;
  /** That run's reply (`askingReply`); NULL until it has one to show. */
  readonly askedInRunReply: string | null;
}

// A tool-asked question's options as stored (fork migration 011); the server wrote them, from a checked ask.
const decodeOptions = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ThreadDecisionOption)),
);
export const optionsOf = (json: string | null) =>
  json === null ? null : Option.getOrNull(decodeOptions(json));

/** A question's row as the contract gives it. */
export const toThreadDecisionQuestion = (row: QuestionRow): ThreadDecisionQuestion => ({
  label: row.label,
  ...(row.origin === "tool"
    ? {
        ...askedParts(row.label, row.text, row.pick ?? "", row.reason ?? ""),
        pick: row.pick ?? "",
        reason: row.reason ?? "",
      }
    : splitQuestion(row.text)),
  sourceMessageId: MessageId.make(row.sourceMessageId),
  askedAt: row.askedAt,
  state: row.state,
  // A withdrawal's sentence, or "Replaced by Q<n>", is shown whole, never cut at a label it names.
  answerText:
    row.answerText === null
      ? null
      : row.settledHow === null
        ? answerPreview(row.answerText, row.label)
        : preview(row.answerText),
  answerMessageId: row.answerMessageId === null ? null : MessageId.make(row.answerMessageId),
  resolvedAt: row.resolvedAt,
  settledByAgent: row.settledBy === "agent",
  origin: row.origin,
  options: optionsOf(row.optionsJson),
  context: row.context,
  blocks: row.blocks,
  oneWay: row.oneWay === 1,
  matchedOption: row.matchedOption,
  askedInRun: row.askedInRun,
  askedInRunReply: row.askedInRunReply === null ? null : MessageId.make(row.askedInRunReply),
  settledHow: row.settledHow,
  staleAfter: row.state === "open" ? staleAfter(row.askedAt, row.keptAt) : null,
});

/** The SQL parts the readers share, over the table names each comment gives. */
export const decisionSql = (sql: SqlClient.SqlClient) => {
  // Upstream's user-authored test (ProjectionStore), plus the payloads that mark automation, over a
  // messages row named `message`.
  const userAuthored = () => sql`(
    json_extract(message.payload_json, '$.createdBy') = 'user'
    AND json_type(message.payload_json, '$.idleCompaction') IS NULL
    AND json_type(message.payload_json, '$.senderThreadId') IS NULL
    AND json_type(message.payload_json, '$.scheduledTaskId') IS NULL
    AND json_type(message.payload_json, '$.linkedSender') IS NULL
    AND json_type(message.payload_json, '$.delegatedCompletion') IS NULL
    AND json_type(message.payload_json, '$.notification') IS NULL
  )`;

  // A runs row named `run` that ended before it started: a queued run cancelled, or one that failed to start
  // (the Orchestrator's failQueuedRunStart marks it `failed`). The agent never received its messages. NULL
  // without a run.
  const neverStarted = () => sql`(
    run.status IN ('cancelled', 'failed') AND json_extract(run.payload_json, '$.startedAt') IS NULL
  )`;

  // True for a messages or turn-items row (its run joined as `run`, NULL without one) that no rewind took
  // out of the transcript. A rewind keeps the rows and marks the runs after the edited message
  // `rolled_back` (CheckpointRollbackService); upstream's timeline hides them
  // (createOrchestrationV2TurnItemVisibility), and the Tracker reads the same transcript.
  const inTranscript = () => sql`(run.status IS NOT 'rolled_back')`;

  // The run whose t3_question `ask` asked a question's current wording (its revision of that `askedIn`),
  // for the fork_thread_decision_questions row in scope; NULL for a reply's question, or an ask from no run.
  // One run's calls are one asking, as one reply's questions are: "go with your picks" and the composer's
  // card take them together.
  const askingRun = () => sql`(
    SELECT revision.run_id FROM fork_thread_decision_question_revisions AS revision
    WHERE revision.thread_id = fork_thread_decision_questions.thread_id
      AND revision.label = fork_thread_decision_questions.label
      AND revision.asked_in = fork_thread_decision_questions.source_message_id
  )`;

  // The reply of the row's asking run (askingRun) in scope, which the Tracker's Show jumps to: the run's
  // last assistant message, as syncMessages' replyByRun reads it, once that run has ended and the message
  // is done; NULL until then, after a rewind and without an asking run. The `+` keeps SQLite off the
  // thread's own message index, by which each question walked every message of its thread.
  const askingReply = () => sql`(
    SELECT CASE WHEN message.streaming = 0 THEN message.message_id END
    FROM orchestration_v2_projection_messages AS message
    JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
    WHERE +message.thread_id = fork_thread_decision_questions.thread_id
      AND message.run_id = ${askingRun()} AND message.role = 'assistant'
      AND run.status IN ${sql.in([...ENDED_RUN_STATUSES])} AND ${inTranscript()}
    ORDER BY message.created_at DESC, message.message_id DESC
    LIMIT 1
  )`;

  // A messages row (its run joined as `run`) that reached, or waits to reach, the agent: its run did not
  // end before it started, and no rewind took it out. Not runStarted: a send still queued counts here.
  const reached = () => sql`(${neverStarted()} IS NOT 1 AND ${inTranscript()})`;

  /** What `QuestionRow` holds, from a fork_thread_decision_questions row in scope. */
  const questionColumns = () => sql`
    label, text, source_message_id AS "sourceMessageId", asked_at AS "askedAt", state,
    answer_text AS "answerText",
    answer_message_id AS "answerMessageId",
    resolved_at AS "resolvedAt",
    settled_by AS "settledBy",
    CASE WHEN settled_by = 'agent' THEN settled_how END AS "settledHow", kept_at AS "keptAt",
    origin, options_json AS "optionsJson", pick, reason, context, blocks,
    one_way AS "oneWay", matched_option AS "matchedOption", ${askingRun()} AS "askedInRun",
    ${askingReply()} AS "askedInRunReply"
  `;

  /** The user's messages with a veto line that reached, or wait to reach, the agent; `where` over `message`. */
  const vetoMessages = (where: Statement.Fragment) => sql<UserMessage>`
    SELECT message.thread_id AS "threadId", message.created_at AS "createdAt",
      json_extract(message.payload_json, '$.text') AS text
    FROM orchestration_v2_projection_messages AS message
    LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
    WHERE ${where} AND message.role = 'user'
      AND ${userAuthored()}
      AND ${reached()}
      AND instr(json_extract(message.payload_json, '$.text'), ${VETO_PREFIX}) > 0
  `;

  return {
    userAuthored,
    neverStarted,
    inTranscript,
    askingRun,
    askingReply,
    reached,
    questionColumns,
    vetoMessages,
  };
};

/**
 * The open questions that wait on their user still. The Tracker reads a message sent while the agent works
 * once its run ends, so until then an answered question's row stays open: `unread`, its thread's messages it
 * has not read yet, oldest first, are read here by its own rules for an explicit answer (`closingFor`).
 */
export const stillWaiting = <
  Row extends Pick<QuestionRow, "label" | "sourceMessageId" | "askedAt" | "askedInRun"> & {
    readonly threadId: string;
  },
>(
  open: ReadonlyArray<Row>,
  unread: ReadonlyArray<UserMessage>,
): ReadonlyArray<Row> =>
  unread.reduce((left, message) => {
    const asked = left.filter(
      (row) => row.threadId === message.threadId && row.askedAt < message.createdAt,
    );
    const { answered, dropped } = closingFor(
      message.text,
      asked.map(({ label, askedAt, askedInRun, sourceMessageId }) => ({
        label,
        askedAt,
        turn: askedInRun ?? sourceMessageId,
      })),
    );
    const closed = new Set([...answered, ...dropped]);
    return left.filter((row) => !(asked.includes(row) && closed.has(row.label)));
  }, open);

interface UserMessage {
  readonly threadId: string;
  readonly createdAt: string;
  readonly text: string;
}

/**
 * Whether a choice is vetoed: a message its user sent after it holds the panel's line `Veto: <text>`,
 * trimmed as the panel reads its draft.
 */
export const vetoedBy = (messages: ReadonlyArray<UserMessage>) => {
  const read = messages.map((message) => ({
    ...message,
    lines: new Set(message.text.split("\n").map((line) => line.trim())),
  }));
  return (choice: {
    readonly threadId: string;
    readonly createdAt: string;
    readonly text: string;
  }): boolean =>
    read.some(
      (message) =>
        message.threadId === choice.threadId &&
        message.createdAt > choice.createdAt &&
        message.lines.has(`${VETO_PREFIX}${choice.text}`),
    );
};
