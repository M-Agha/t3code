import type { CatchUpMark, QuestionThreadFacts } from "@t3tools/contracts/catchUp";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ThreadDecisionOrigin,
  ThreadDecisionQuestionInput,
} from "@t3tools/contracts/threadDecisions";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import { decisionSql, type QuestionRow, stillWaiting } from "../decisions/questionRows.ts";

// Fork-only (FORK.md, "The catch-up page"): the page's reads over every thread at once. Of upstream's tables
// it only reads. The fork's own hold hundreds of rows and are scanned; past tens of thousands, give the open
// questions a partial index.

type Sql<A> = Effect.Effect<A, SqlError.SqlError>;

export interface ThreadRow extends QuestionThreadFacts {
  readonly threadId: ThreadId;
  readonly threadTitle: string;
}

export interface CatchUpQuestionRow extends QuestionRow, ThreadRow {
  readonly headline: string | null;
}

export interface CatchUpDecidedRow extends ThreadRow {
  readonly messageId: string;
  readonly ordinal: number;
  readonly text: string;
  readonly createdAt: string;
  readonly origin: ThreadDecisionOrigin;
  readonly headline: string | null;
}

/** A reply's text past this is cut: the page shows its first sentence. */
const REPLY_TEXT_LIMIT = 600;

export class CatchUpStore extends Context.Service<
  CatchUpStore,
  {
    readonly mark: Sql<CatchUpMark | null>;
    /** Stores the mark if it is still `expected`; false when another device moved it. */
    readonly setMark: (input: {
      readonly mark: CatchUpMark | null;
      /** The `seenAt` of the one it replaces. */
      readonly expected: string | null;
    }) => Sql<boolean>;
    /** When the owner sent each of their own messages after `after`, oldest first. */
    readonly ownMessageTimes: (after: string) => Sql<ReadonlyArray<string>>;
    /** Those that wait on the owner still: one answered in a message the Tracker has yet to read does not. */
    readonly openQuestions: Sql<ReadonlyArray<CatchUpQuestionRow>>;
    /**
     * Questions their own agent closed as answered, learned after `after`, newest first. "Learned" is
     * when this server wrote the row, where that is later than the time it tells (`recorded_at`).
     */
    readonly agentAnswered: (after: string) => Sql<ReadonlyArray<CatchUpQuestionRow>>;
    /** Choices made without asking, learned after `after`, newest first. */
    readonly decided: (after: string) => Sql<ReadonlyArray<CatchUpDecidedRow>>;
    /**
     * The threads, of those with a question that is open or that their agent answered, where the Tracker has
     * yet to read a message of the owner. It may close a question brought back before then, so that waits.
     */
    readonly unreadThreads: Sql<ReadonlySet<string>>;
    /** Whether the question is still this asking, and closed by its own agent. */
    readonly isAgentAnswered: (input: ThreadDecisionQuestionInput) => Sql<boolean>;
    /** The choice, while its reply is still in the thread. */
    readonly choice: (input: {
      readonly threadId: string;
      readonly messageId: string;
      readonly ordinal: number;
    }) => Sql<{ readonly text: string; readonly createdAt: string } | undefined>;
    /** The user's messages after `after` with a veto line, in these threads. */
    readonly vetoes: (
      threadIds: ReadonlyArray<string>,
      after: string,
    ) => Sql<
      ReadonlyArray<{
        readonly threadId: string;
        readonly createdAt: string;
        readonly text: string;
      }>
    >;
    /** The start of the last reply of each unsettled thread in the owner's list that changed after `after`. */
    readonly replies: (
      after: string,
    ) => Sql<ReadonlyArray<{ readonly threadId: ThreadId; readonly text: string }>>;
    readonly pullRequestHeadlines: Sql<
      ReadonlyArray<{
        readonly host: string;
        readonly repository: string;
        readonly number: number;
        readonly headline: string;
      }>
    >;
    /** Keeps an agent's plain words for a pull request, over any earlier ones. */
    readonly setPullRequestHeadline: (input: {
      readonly host: string;
      readonly repository: string;
      readonly number: number;
      readonly headline: string;
    }) => Sql<void>;
    readonly parkedForYou: Sql<number>;
  }
>()("t3/catchUp/CatchUpStore") {}

const MergesJson = Schema.fromJsonString(Schema.Array(Schema.String));
const encodeMerges = Schema.encodeSync(MergesJson);
const decodeMerges = Schema.decodeSync(MergesJson);

type Flags = Record<keyof QuestionThreadFacts, number>;
const factsOf = (row: Flags): QuestionThreadFacts => ({
  gone: row.gone === 1,
  helper: row.helper === 1,
  helperLive: row.helperLive === 1,
  delegated: row.delegated === 1,
  sideChat: row.sideChat === 1,
  workflowStep: row.workflowStep === 1,
  settled: row.settled === 1,
});

export const layer = Layer.effect(
  CatchUpStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { userAuthored, reached, questionColumns, vetoMessages } = decisionSql(sql);

    // Over a left-joined threads row named `thread`; IS keeps each 0 or 1 where a field, or the thread, is absent.
    // The statuses are ProjectionStore's ENDED_SUBAGENT_STATUSES: any other is a task still open.
    const threadColumns = (threadId: Statement.Fragment) => sql`
      ${threadId} AS "threadId", COALESCE(thread.title, '') AS "threadTitle",
      (thread.thread_id IS NULL OR thread.archived_at IS NOT NULL OR thread.deleted_at IS NOT NULL
        OR json_extract(thread.payload_json, '$.handoff.state') IS 'departed') AS gone,
      json_extract(thread.payload_json, '$.lineage.relationshipToParent') IS 'subagent' AS helper,
      EXISTS (
        SELECT 1 FROM orchestration_v2_projection_subagents AS task
        WHERE task.child_thread_id = ${threadId}
          AND task.status NOT IN ('completed', 'failed', 'cancelled', 'interrupted')
      ) AS "helperLive",
      json_extract(thread.payload_json, '$.delegatedFrom') IS NOT NULL AS delegated,
      json_extract(thread.payload_json, '$.lineage.sideChat') IS 1 AS "sideChat",
      json_extract(thread.payload_json, '$.lineage.workflowStep') IS 1 AS "workflowStep",
      json_extract(thread.payload_json, '$.settledOverride') IS 'settled' AS settled
    `;

    const questions = (where: Statement.Fragment) =>
      sql<Omit<CatchUpQuestionRow, keyof QuestionThreadFacts> & Flags>`
        SELECT ${questionColumns()}, headline,
          ${threadColumns(sql`fork_thread_decision_questions.thread_id`)}
        FROM fork_thread_decision_questions
        LEFT JOIN orchestration_v2_projection_threads AS thread
          ON thread.thread_id = fork_thread_decision_questions.thread_id
        WHERE ${where}
      `.pipe(Effect.map((rows) => rows.map((row) => ({ ...row, ...factsOf(row) }))));

    // The owner's messages past what the Tracker has read of each thread with a question below. CROSS JOIN
    // keeps that order, so each thread's index of messages starts at the message read last.
    const unreadMessages = sql<{
      readonly threadId: string;
      readonly createdAt: string;
      readonly text: string;
    }>`
      SELECT message.thread_id AS "threadId", message.created_at AS "createdAt",
        json_extract(message.payload_json, '$.text') AS text
      FROM (
        SELECT DISTINCT thread_id FROM fork_thread_decision_questions
        WHERE state = 'open' OR (state = 'answered' AND settled_by = 'agent')
      ) AS asked
      LEFT JOIN fork_thread_decision_sync AS sync ON sync.thread_id = asked.thread_id
      CROSS JOIN orchestration_v2_projection_messages AS message
        ON message.thread_id = asked.thread_id
        AND (message.created_at, message.message_id) >
          (COALESCE(sync.after_created_at, ''), COALESCE(sync.after_message_id, ''))
      LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
      WHERE message.role = 'user' AND ${userAuthored()} AND ${reached()}
        AND json_extract(message.payload_json, '$.text') IS NOT NULL
      ORDER BY message.created_at, message.message_id
    `;

    const mark = sql<{ readonly seenAt: string | null; readonly merges: string | null }>`
      SELECT seen_at AS "seenAt", merges_json AS merges FROM fork_catch_up WHERE id = 1
    `.pipe(
      Effect.map(([row]) =>
        row === undefined || row.seenAt === null
          ? null
          : { seenAt: row.seenAt, merges: decodeMerges(row.merges ?? "[]") },
      ),
    );

    return CatchUpStore.of({
      mark,
      setMark: Effect.fn("CatchUpStore.setMark")(function ({ mark: next, expected }) {
        // One statement, so two devices pressing at once cannot both pass the check.
        return sql`
          INSERT INTO fork_catch_up (id, seen_at, merges_json)
          SELECT 1, ${next?.seenAt ?? null}, ${next === null ? null : encodeMerges(next.merges)}
          WHERE (SELECT seen_at FROM fork_catch_up WHERE id = 1) IS ${expected}
          ON CONFLICT (id) DO UPDATE
          SET seen_at = excluded.seen_at, merges_json = excluded.merges_json
          RETURNING id
        `.pipe(Effect.map((rows) => rows.length > 0));
      }),
      // The first four conditions are migration 184's own, so its index holds only the owner's messages.
      ownMessageTimes: Effect.fn("CatchUpStore.ownMessageTimes")(function (after: string) {
        return sql<{ readonly at: string }>`
          SELECT message.created_at AS at
          FROM orchestration_v2_projection_threads AS thread
          CROSS JOIN orchestration_v2_projection_messages AS message
            INDEXED BY orchestration_v2_projection_messages_latest_authored_idx
            ON message.thread_id = thread.thread_id
          WHERE message.role = 'user' AND json_valid(message.payload_json)
            AND json_extract(message.payload_json, '$.createdBy') = 'user'
            AND json_extract(message.payload_json, '$.scheduledTaskId') IS NULL
            AND message.updated_at > ${after} AND message.created_at > ${after}
            AND ${userAuthored()}
          ORDER BY message.created_at
        `.pipe(Effect.map((rows) => rows.map((row) => row.at)));
      }),
      openQuestions: Effect.gen(function* () {
        // The messages first: one the Tracker reads in between is then also in the questions it closed.
        const unread = yield* unreadMessages;
        return stillWaiting(yield* questions(sql`state = 'open' ORDER BY asked_at`), unread);
      }).pipe(Effect.withSpan("CatchUpStore.openQuestions")),
      unreadThreads: Effect.map(
        unreadMessages,
        (messages) => new Set(messages.map(({ threadId }) => threadId)),
      ),
      agentAnswered: Effect.fn("CatchUpStore.agentAnswered")(function (after: string) {
        return questions(
          sql`state = 'answered' AND settled_by = 'agent'
            AND MAX(resolved_at, COALESCE(recorded_at, '')) > ${after}
            ORDER BY resolved_at DESC`,
        );
      }),
      decided: Effect.fn("CatchUpStore.decided")(function (after: string) {
        return sql<Omit<CatchUpDecidedRow, keyof QuestionThreadFacts> & Flags>`
          SELECT choice.message_id AS "messageId", choice.ordinal, choice.text,
            choice.created_at AS "createdAt", choice.origin, choice.headline,
            ${threadColumns(sql`choice.thread_id`)}
          FROM fork_thread_decided_without_asking AS choice
          LEFT JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = choice.thread_id
          WHERE MAX(choice.created_at, COALESCE(choice.recorded_at, '')) > ${after}
          ORDER BY MAX(choice.created_at, COALESCE(choice.recorded_at, '')) DESC,
            choice.created_at DESC, choice.ordinal
        `.pipe(Effect.map((rows) => rows.map((row) => ({ ...row, ...factsOf(row) }))));
      }),
      isAgentAnswered: Effect.fn("CatchUpStore.isAgentAnswered")(function ({
        threadId,
        label,
        sourceMessageId,
      }: ThreadDecisionQuestionInput) {
        return sql`
          SELECT 1 FROM fork_thread_decision_questions
          WHERE thread_id = ${threadId} AND label = ${label}
            AND source_message_id = ${sourceMessageId}
            AND state = 'answered' AND settled_by = 'agent'
        `.pipe(Effect.map((rows) => rows.length > 0));
      }),
      choice: Effect.fn("CatchUpStore.choice")(function ({ threadId, messageId, ordinal }) {
        return sql<{ readonly text: string; readonly createdAt: string }>`
          SELECT text, created_at AS "createdAt" FROM fork_thread_decided_without_asking
          WHERE thread_id = ${threadId} AND message_id = ${messageId} AND ordinal = ${ordinal}
        `.pipe(Effect.map(([row]) => row));
      }),
      vetoes: (threadIds, after) =>
        threadIds.length === 0
          ? Effect.succeed([])
          : vetoMessages(
              sql`message.thread_id IN ${sql.in(threadIds)} AND message.created_at > ${after}`,
            ),
      replies: Effect.fn("CatchUpStore.replies")(function (after: string) {
        return sql<{ readonly threadId: ThreadId; readonly text: string }>`
        SELECT thread.thread_id AS "threadId",
          substr(json_extract(message.payload_json, '$.text'), 1, ${REPLY_TEXT_LIMIT}) AS text
        FROM orchestration_v2_projection_threads AS thread
        JOIN orchestration_v2_projection_messages AS message ON message.message_id = (
          SELECT last.message_id FROM orchestration_v2_projection_messages AS last
          WHERE last.thread_id = thread.thread_id AND last.role = 'assistant' AND last.streaming = 0
          ORDER BY last.created_at DESC, last.message_id DESC
          LIMIT 1
        )
        WHERE thread.deleted_at IS NULL AND thread.archived_at IS NULL AND thread.updated_at > ${after}
          AND json_extract(thread.payload_json, '$.settledOverride') IS NOT 'settled'
          AND json_extract(thread.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
          AND json_extract(thread.payload_json, '$.lineage.sideChat') IS NOT 1
          AND json_extract(thread.payload_json, '$.lineage.workflowStep') IS NOT 1
          AND json_extract(message.payload_json, '$.text') <> ''
        `;
      }),
      pullRequestHeadlines: sql`
        SELECT host, repository, number, headline FROM fork_pull_request_headlines
      `,
      setPullRequestHeadline: Effect.fn("CatchUpStore.setPullRequestHeadline")(function* (input) {
        const { host, repository, number, headline } = input;
        const now = DateTime.formatIso(yield* DateTime.now);
        yield* sql`
          INSERT INTO fork_pull_request_headlines (host, repository, number, headline, updated_at)
          VALUES (${host}, ${repository}, ${number}, ${headline}, ${now})
          ON CONFLICT (host, repository, number)
          DO UPDATE SET headline = excluded.headline, updated_at = excluded.updated_at
        `;
      }),
      parkedForYou: sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM fork_thread_parked_items WHERE state = 'open' AND kind = 'me'
      `.pipe(Effect.map(([row]) => row?.count ?? 0)),
    });
  }),
);
