import type { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestratorMcpImportedMessage } from "@t3tools/contracts/orchestratorMcp";
import {
  type ThreadDecisionOrigin,
  type ThreadHandoffRef,
  ThreadHandoffRows,
  untravelledMessageId,
} from "@t3tools/contracts/threadDecisions";
import { parseArtifactLink } from "@t3tools/shared/sessionKit/artifacts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

// A thread's Tracker rows across a move to a linked environment (FORK.md, "Tracker rows on a
// handoff"): read on the source, checked and written on the thread the import made there. Both run in
// the caller's transaction; ThreadDecisions holds the thread's lock around each.

const decodeRows = Schema.decodeUnknownEffect(ThreadHandoffRows);
const decodeRowsOption = Schema.decodeUnknownOption(ThreadHandoffRows);

/** The id `t3_thread_import` gives message `index` of the thread it creates (importedHistory.ts). */
const importedMessageId = (threadId: ThreadId, index: number) =>
  `${threadId}:${String(index).padStart(6, "0")}`;

/** The id `newCallId` (ThreadDecisions.ts) gives an `ask` or `decided` call: an agent's row names one. */
const CALL_ID = /^ask-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every time `times` holds, before `now` (epoch ms), in their order: from the latest down, a time not
 * before the bound (`now`, then each moved time) takes 1 ms below it. Equal times stay equal; a past
 * time keeps its text unless within that cascade (as many ms below `now` as distinct times above it).
 */
const timesBefore = (times: ReadonlyArray<string>, now: number) => {
  const moved = new Map<number, string>();
  let bound = now;
  for (const at of [...new Set(times.map(Date.parse))].toSorted((a, b) => b - a)) {
    if (at < bound) break;
    bound -= 1;
    moved.set(at, DateTime.formatIso(DateTime.makeUnsafe(bound)));
  }
  return (time: string) => moved.get(Date.parse(time)) ?? time;
};

/** Every time a move's rows carry: what the receiver times before its now. Finder lines carry none. */
const rowTimes = (rows: ThreadHandoffRows) =>
  [
    ...rows.questions.flatMap((q) => [q.askedAt, q.resolvedAt, q.keptAt]),
    ...rows.revisions.map((r) => r.askedAt),
    ...rows.decided.map((d) => d.createdAt),
    rows.readBackAt,
    ...rows.parked.flatMap((p) => [p.createdAt, p.updatedAt, p.resolvedAt]),
    ...rows.artifacts.flatMap((a) => [a.firstSeenAt, a.updatedAt, a.notFoundAt, a.hiddenAt]),
    ...rows.artifactTypeNames.map((name) => name.learnedAt),
    ...rows.pins.map((pin) => pin.pinnedAt),
  ].filter((time) => time !== null);

/** An import's time, and the one mapping its history's times and its rows' take there. */
export interface HandoffClock {
  readonly now: string;
  readonly before: (time: string) => string;
}

/**
 * An import's `messages` and the clock for the rows `raw` it carries, before `now` (epoch ms): a time
 * from a source clock ahead would outlast what happens here next (FORK.md, "Clock skew"). One mapping
 * over both keeps a message and a row in order (a moved Veto after its choice); refused rows add none.
 */
export const handoffClock = <M extends { readonly createdAt: string }>(
  messages: ReadonlyArray<M>,
  raw: unknown,
  now: number,
): { readonly messages: ReadonlyArray<M>; readonly clock: HandoffClock } => {
  const rows = Option.getOrUndefined(decodeRowsOption(raw));
  const before = timesBefore(
    [
      ...messages.map((message) => message.createdAt),
      ...(rows === undefined ? [] : rowTimes(rows)),
    ],
    now,
  );
  return {
    messages: messages.map((message) => ({ ...message, createdAt: before(message.createdAt) })),
    clock: { now: DateTime.formatIso(DateTime.makeUnsafe(now)), before },
  };
};

/**
 * The thread's rows for an import carrying `sent`, its messages in order. A reply's question or choice
 * on a message that does not travel keeps its row (`untravelled`); pins and finder lines there stay
 * behind, logged. Decoded here, so a row the contract refuses fails this read, not the move's call.
 */
export const readHandoffRows = Effect.fn("readHandoffRows")(function* (
  threadId: ThreadId,
  sent: ReadonlyArray<MessageId>,
) {
  const sql = yield* SqlClient.SqlClient;
  const indexOf = new Map<string, number>(sent.map((id, index) => [id, index]));
  const untravelled = new Map<string, number>();
  const messageRef = (id: string): ThreadHandoffRef => {
    const index = indexOf.get(id);
    if (index !== undefined) return index;
    const number = untravelled.get(id) ?? untravelled.size;
    untravelled.set(id, number);
    return { untravelled: number };
  };
  // A reply's row points at its message; an agent's (`t3_question`) at its call's id.
  const ref = (origin: string, id: string): ThreadHandoffRef =>
    origin === "tool" ? id : messageRef(id);

  // `settled_in` stays behind: what it names (an `ask` of a run, a reply) is never rewound there, as the
  // moved history and revisions have no runs.
  const questions = yield* sql<{
    readonly askedIn: string;
    readonly answerMessageId: string | null;
    readonly origin: string;
  }>`
    SELECT label, text, source_message_id AS "askedIn",
      asked_at AS "askedAt", state, answer_text AS "answerText",
      answer_message_id AS "answerMessageId", resolved_at AS "resolvedAt", settled_by AS "settledBy",
      origin, options_json AS "optionsJson", pick, reason, context, blocks, one_way AS "oneWay",
      matched_option AS "matchedOption", settled_how AS "settledHow", kept_at AS "keptAt", headline
    FROM fork_thread_decision_questions WHERE thread_id = ${threadId}
    ORDER BY label_number
  `;
  const revisions = yield* sql`
    SELECT label, revision, asked_in AS "askedIn", asked_at AS "askedAt", text,
      options_json AS "optionsJson", pick, reason, context, blocks, one_way AS "oneWay", headline
    FROM fork_thread_decision_question_revisions WHERE thread_id = ${threadId}
    ORDER BY label, revision
  `;
  const decided = yield* sql<{ readonly messageId: string; readonly origin: string }>`
    SELECT message_id AS "messageId", ordinal, text, created_at AS "createdAt", origin, headline
    FROM fork_thread_decided_without_asking WHERE thread_id = ${threadId}
    ORDER BY created_at, message_id, ordinal
  `;
  const finderLines = yield* sql<{ readonly messageId: string; readonly clearedBy: string | null }>`
    SELECT message_id AS "messageId", line_number AS "lineNumber", label, line, state,
      cleared_by AS "clearedBy"
    FROM fork_thread_decision_finder_lines WHERE thread_id = ${threadId}
  `;
  const [decisionSync] = yield* sql<{ readonly readBackAt: string | null }>`
    SELECT read_back_at AS "readBackAt" FROM fork_thread_decision_sync WHERE thread_id = ${threadId}
  `;
  // No sent message: one that carries a chip there would be needed to keep it Sent or set it aside, and
  // imported history carries text only. A null keeps a Sent item Sent (syncParkedSends).
  const parked = yield* sql`
    SELECT kind, text, state, parked_by AS "parkedBy", created_at AS "createdAt",
      updated_at AS "updatedAt", resolved_at AS "resolvedAt"
    FROM fork_thread_parked_items WHERE thread_id = ${threadId}
    ORDER BY id
  `;
  const artifacts = yield* sql`
    SELECT link_id AS "linkId", artifact_id AS "artifactId", url, title, description, source,
      first_seen_at AS "firstSeenAt", updated_at AS "updatedAt", type_url AS "typeUrl",
      page_format AS "pageFormat", not_found_at AS "notFoundAt", hidden_at AS "hiddenAt"
    FROM fork_thread_artifacts WHERE thread_id = ${threadId}
  `;
  // The names the snapshot joins on: a row's type, and a mention of a type's own URL, which it hides.
  const artifactTypeNames = yield* sql`
    SELECT type_url AS "typeUrl", title, learned_at AS "learnedAt"
    FROM fork_artifact_type_names
    WHERE type_url IN (
      SELECT type_url FROM fork_thread_artifacts WHERE thread_id = ${threadId}
      UNION SELECT url FROM fork_thread_artifacts WHERE thread_id = ${threadId}
    )
  `;
  // Fork (Agent pins): a `sent` pin names a send_to_user turn item, and the move carries messages only
  // (ThreadHandoff's `conversation`; importedHistory.ts makes no tool items): it stays behind, counted.
  const pins = yield* sql<{ readonly messageId: string; readonly kind: string }>`
    SELECT message_id AS "messageId", pinned_at AS "pinnedAt", pinned_by AS "pinnedBy", kind
    FROM fork_thread_pinned_messages WHERE thread_id = ${threadId}
  `;

  // A line cleared by an `ask` names its call; any other clearing is a reply's message.
  const askCalls = new Set(questions.flatMap((q) => (q.origin === "tool" ? [q.askedIn] : [])));
  const travelling = {
    finderLines: finderLines.flatMap(({ messageId, ...row }) => {
      const message = indexOf.get(messageId);
      return message === undefined
        ? []
        : [
            {
              ...row,
              message,
              clearedBy:
                row.clearedBy === null
                  ? null
                  : askCalls.has(row.clearedBy)
                    ? row.clearedBy
                    : messageRef(row.clearedBy),
            },
          ];
    }),
    pins: pins.flatMap(({ messageId, kind, ...row }) => {
      const message = kind === "message" ? indexOf.get(messageId) : undefined;
      return message === undefined ? [] : [{ ...row, message }];
    }),
  };
  const sentPins = pins.filter((pin) => pin.kind === "sent").length;
  const leftBehind = {
    finderLines: finderLines.length - travelling.finderLines.length,
    pins: pins.length - sentPins - travelling.pins.length,
    sentPins,
  };
  if (Object.values(leftBehind).some((count) => count > 0)) {
    yield* Effect.logInfo("A moving thread's rows on messages that do not travel stay behind", {
      threadId,
      ...leftBehind,
    });
  }

  return yield* decodeRows({
    questions: questions.map(({ answerMessageId, ...row }) => ({
      ...row,
      askedIn: ref(row.origin, row.askedIn),
      answerMessage: answerMessageId === null ? null : (indexOf.get(answerMessageId) ?? null),
    })),
    revisions,
    decided: decided.map(({ messageId, ...row }) => ({
      ...row,
      message: ref(row.origin, messageId),
    })),
    finderLines: travelling.finderLines,
    readBackAt: decisionSync?.readBackAt ?? null,
    parked,
    artifacts,
    artifactTypeNames,
    pins: travelling.pins,
  });
});

/**
 * `raw`, another machine's rows, as a thread with `messageCount` imported messages can hold them, timed
 * by `clock`: a payload the contract refuses fails this; a row naming nothing there (FORK.md, "Tracker
 * rows on a handoff") or repeating an Artifact's link is dropped and counted in `dropped`, a reference
 * that does not hold cleared.
 */
const admitHandoffRows = Effect.fn("admitHandoffRows")(function* (
  raw: unknown,
  messageCount: number,
  clock: HandoffClock,
) {
  const rows = yield* decodeRows(raw);
  const inHistory = (index: number) => index < messageCount;
  const anchors = (origin: ThreadDecisionOrigin, ref: ThreadHandoffRef) =>
    origin === "tool"
      ? typeof ref === "string" && CALL_ID.test(ref)
      : typeof ref === "number"
        ? inHistory(ref)
        : typeof ref === "object";

  const questions = rows.questions
    .filter((q) => anchors(q.origin, q.askedIn))
    .map((q) => ({
      ...q,
      answerMessage:
        q.answerMessage !== null && inHistory(q.answerMessage) ? q.answerMessage : null,
    }));
  const labels = new Set(questions.map((q) => q.label));
  const askCalls = new Set(
    questions.flatMap((q) => (typeof q.askedIn === "string" ? [q.askedIn] : [])),
  );
  const holds = (ref: ThreadHandoffRef) =>
    typeof ref === "string" ? askCalls.has(ref) : typeof ref === "number" ? inHistory(ref) : true;
  // Two rows whose URLs parse to one link (stored under an older parser) would fail the write on its
  // key and drop every row: the first stands.
  const linkIds = new Set<string>();
  const artifacts = rows.artifacts.flatMap((artifact) => {
    const link = parseArtifactLink(artifact.url);
    if (link === null || linkIds.has(link.id)) return [];
    linkIds.add(link.id);
    return [{ ...artifact, linkId: link.id, url: link.url }];
  });
  const named = new Set(
    artifacts.flatMap((artifact) =>
      artifact.typeUrl === null ? [artifact.url] : [artifact.url, artifact.typeUrl],
    ),
  );
  const revisions = rows.revisions.filter((r) => labels.has(r.label));
  const decided = rows.decided.filter((d) => anchors(d.origin, d.message));
  const artifactTypeNames = rows.artifactTypeNames.filter((name) => named.has(name.typeUrl));
  const pins = rows.pins.filter((pin) => inHistory(pin.message));
  const { before } = clock;
  const beforeOrNull = (time: string | null) => (time === null ? null : before(time));
  const admitted: ThreadHandoffRows = {
    questions: questions.map((q) => ({
      ...q,
      askedAt: before(q.askedAt),
      resolvedAt: beforeOrNull(q.resolvedAt),
      keptAt: beforeOrNull(q.keptAt),
    })),
    revisions: revisions.map((r) => ({ ...r, askedAt: before(r.askedAt) })),
    decided: decided.map((d) => ({ ...d, createdAt: before(d.createdAt) })),
    finderLines: rows.finderLines
      .filter((f) => inHistory(f.message))
      .map((f) => ({
        ...f,
        state: f.state === "pending" ? "unread" : f.state,
        clearedBy: f.clearedBy !== null && holds(f.clearedBy) ? f.clearedBy : null,
      })),
    readBackAt: beforeOrNull(rows.readBackAt),
    parked: rows.parked.map((p) => ({
      ...p,
      createdAt: before(p.createdAt),
      updatedAt: before(p.updatedAt),
      resolvedAt: beforeOrNull(p.resolvedAt),
    })),
    artifacts: artifacts.map((a) => ({
      ...a,
      firstSeenAt: before(a.firstSeenAt),
      updatedAt: before(a.updatedAt),
      notFoundAt: beforeOrNull(a.notFoundAt),
      hiddenAt: beforeOrNull(a.hiddenAt),
    })),
    artifactTypeNames: artifactTypeNames.map((name) => ({
      ...name,
      learnedAt: before(name.learnedAt),
    })),
    pins: pins.map((pin) => ({ ...pin, pinnedAt: before(pin.pinnedAt) })),
  };
  const dropped = {
    questions: rows.questions.length - admitted.questions.length,
    revisions: rows.revisions.length - admitted.revisions.length,
    decided: rows.decided.length - admitted.decided.length,
    finderLines: rows.finderLines.length - admitted.finderLines.length,
    artifacts: rows.artifacts.length - admitted.artifacts.length,
    artifactTypeNames: rows.artifactTypeNames.length - admitted.artifactTypeNames.length,
    pins: rows.pins.length - admitted.pins.length,
  };
  return { rows: admitted, dropped };
});

/**
 * Gives `threadId`, which an import made, the rows of `raw` (another machine's, so admitted first) in
 * place of what a first sync read of its history, and records that it did. `applied`: an earlier call
 * did (the move's call was sent again); `continued`: the thread has been used since, so what it holds
 * is its own. Watermarks go to the history's end; parked items take new ids, as their key is global.
 */
export const writeHandoffRows = Effect.fn("writeHandoffRows")(function* (
  threadId: ThreadId,
  raw: unknown,
  clock: HandoffClock,
  sent: ReadonlyArray<Pick<OrchestratorMcpImportedMessage, "role" | "text">>,
) {
  const sql = yield* SqlClient.SqlClient;
  const [applied] = yield* sql`
    SELECT 1 FROM fork_thread_handoff_rows WHERE thread_id = ${threadId}
  `;
  if (applied !== undefined) return "applied" as const;
  // Only after a write that failed, on the import's retry: a run (its continuation started), or a pin,
  // park or linked Artifact the user made on the thread in between, which the replace would delete. No
  // sync writes any of those.
  const [used] = yield* sql`
    SELECT 1 FROM orchestration_v2_projection_runs WHERE thread_id = ${threadId}
    UNION ALL SELECT 1 FROM fork_thread_pinned_messages WHERE thread_id = ${threadId}
    UNION ALL SELECT 1 FROM fork_thread_parked_items WHERE thread_id = ${threadId}
    UNION ALL SELECT 1 FROM fork_thread_artifacts WHERE thread_id = ${threadId} AND source = 'manual'
    LIMIT 1
  `;
  if (used !== undefined) return "continued" as const;
  // The history the import wrote, not the one this call names: a retry may name another.
  const [imported] = yield* sql<{ readonly count: number }>`
    SELECT COUNT(*) AS count FROM orchestration_v2_projection_messages
    WHERE thread_id = ${threadId} AND run_id IS NULL
      AND message_id BETWEEN ${importedMessageId(threadId, 0)} AND ${importedMessageId(threadId, 999_999)}
  `;
  const { rows, dropped } = yield* admitHandoffRows(raw, imported?.count ?? 0, clock);
  if (Object.values(dropped).some((count) => count > 0)) {
    yield* Effect.logWarning(
      "Dropped moved Tracker rows that name nothing here, or repeat a link",
      {
        threadId,
        ...dropped,
      },
    );
  }
  // A retry's conversation can differ from the first import's (its subagent reports, packed without
  // the checkout, share the caps), shifting the places the rows name: then none is written (`mismatched`).
  const named = Math.max(
    -1,
    ...[
      ...rows.questions.flatMap((q) => [q.askedIn, q.answerMessage]),
      ...rows.decided.map((d) => d.message),
      ...rows.finderLines.flatMap((f) => [f.message, f.clearedBy]),
      ...rows.pins.map((pin) => pin.message),
    ].filter((ref) => typeof ref === "number"),
  );
  if (named >= 0) {
    const stored = yield* sql<{ readonly role: string; readonly text: string }>`
      SELECT role, json_extract(payload_json, '$.text') AS text
      FROM orchestration_v2_projection_messages
      WHERE thread_id = ${threadId} AND run_id IS NULL
        AND message_id BETWEEN ${importedMessageId(threadId, 0)} AND ${importedMessageId(threadId, named)}
      ORDER BY message_id
    `;
    if (
      stored.some(
        (message, index) =>
          message.role !== sent[index]?.role || message.text !== sent[index]?.text,
      )
    ) {
      return "mismatched" as const;
    }
  }
  const resolve = (ref: ThreadHandoffRef) =>
    typeof ref === "number"
      ? importedMessageId(threadId, ref)
      : typeof ref === "string"
        ? ref
        : untravelledMessageId(threadId, ref.untravelled);

  for (const table of [
    "fork_thread_decision_questions",
    "fork_thread_decision_question_revisions",
    "fork_thread_decided_without_asking",
    "fork_thread_decision_finder_lines",
    "fork_thread_decision_sync",
    "fork_thread_parked_items",
    "fork_thread_parked_set_aside",
    "fork_thread_artifacts",
    "fork_thread_artifact_sync",
    "fork_thread_pinned_messages",
  ]) {
    yield* sql`DELETE FROM ${sql(table)} WHERE thread_id = ${threadId}`;
  }

  for (const q of rows.questions) {
    const answerMessageId =
      q.answerMessage === null ? null : importedMessageId(threadId, q.answerMessage);
    const labelNumber = Number(q.label.slice(1));
    yield* sql`
      INSERT INTO fork_thread_decision_questions (
        thread_id, label, label_number, text, source_message_id, asked_at, state, answer_text,
        answer_message_id, resolved_at, settled_by, origin, options_json, pick, reason, context,
        blocks, one_way, matched_option, settled_how, kept_at, recorded_at, headline
      ) VALUES (
        ${threadId}, ${q.label}, ${labelNumber}, ${q.text}, ${resolve(q.askedIn)}, ${q.askedAt},
        ${q.state}, ${q.answerText}, ${answerMessageId}, ${q.resolvedAt}, ${q.settledBy},
        ${q.origin}, ${q.optionsJson}, ${q.pick}, ${q.reason}, ${q.context}, ${q.blocks},
        ${q.oneWay}, ${q.matchedOption}, ${q.settledHow}, ${q.keptAt}, ${clock.now},
        ${q.headline}
      )
    `;
  }
  // No run here asked them: a rewind here never takes them, as it never takes the history.
  for (const r of rows.revisions) {
    yield* sql`
      INSERT INTO fork_thread_decision_question_revisions (
        thread_id, label, revision, asked_in, run_id, asked_at, text, options_json, pick, reason,
        context, blocks, one_way, headline
      ) VALUES (
        ${threadId}, ${r.label}, ${r.revision}, ${r.askedIn}, NULL, ${r.askedAt}, ${r.text},
        ${r.optionsJson}, ${r.pick}, ${r.reason}, ${r.context}, ${r.blocks}, ${r.oneWay},
        ${r.headline}
      )
    `;
  }
  for (const d of rows.decided) {
    yield* sql`
      INSERT INTO fork_thread_decided_without_asking (
        thread_id, message_id, ordinal, text, created_at, origin, run_id, recorded_at, headline
      ) VALUES (
        ${threadId}, ${resolve(d.message)}, ${d.ordinal}, ${d.text}, ${d.createdAt}, ${d.origin}, NULL,
        ${clock.now}, ${d.headline}
      )
    `;
  }
  for (const f of rows.finderLines) {
    const clearedBy = f.clearedBy === null ? null : resolve(f.clearedBy);
    yield* sql`
      INSERT INTO fork_thread_decision_finder_lines (
        thread_id, message_id, line_number, label, line, state, cleared_by
      ) VALUES (
        ${threadId}, ${importedMessageId(threadId, f.message)}, ${f.lineNumber}, ${f.label},
        ${f.line}, ${f.state}, ${clearedBy}
      )
    `;
  }
  for (const p of rows.parked) {
    yield* sql`
      INSERT INTO fork_thread_parked_items (
        thread_id, kind, text, state, parked_by, created_at, updated_at, resolved_at
      ) VALUES (
        ${threadId}, ${p.kind}, ${p.text}, ${p.state}, ${p.parkedBy}, ${p.createdAt}, ${p.updatedAt},
        ${p.resolvedAt}
      )
    `;
  }
  for (const a of rows.artifacts) {
    yield* sql`
      INSERT INTO fork_thread_artifacts (
        thread_id, link_id, artifact_id, url, title, description, source, first_seen_at, updated_at,
        type_url, page_format, not_found_at, hidden_at
      ) VALUES (
        ${threadId}, ${a.linkId}, ${a.artifactId}, ${a.url}, ${a.title}, ${a.description}, ${a.source},
        ${a.firstSeenAt}, ${a.updatedAt}, ${a.typeUrl}, ${a.pageFormat}, ${a.notFoundAt}, ${a.hiddenAt}
      )
    `;
  }
  // Global: the newer of the two names wins, as when a sync here learns one.
  for (const n of rows.artifactTypeNames) {
    yield* sql`
      INSERT INTO fork_artifact_type_names (type_url, title, learned_at)
      VALUES (${n.typeUrl}, ${n.title}, ${n.learnedAt})
      ON CONFLICT (type_url) DO UPDATE SET title = excluded.title, learned_at = excluded.learned_at
      WHERE excluded.learned_at > learned_at
    `;
  }
  for (const pin of rows.pins) {
    yield* sql`
      INSERT INTO fork_thread_pinned_messages (thread_id, message_id, pinned_at, pinned_by, kind)
      VALUES (
        ${threadId}, ${importedMessageId(threadId, pin.message)}, ${pin.pinnedAt}, ${pin.pinnedBy},
        'message'
      )
    `;
  }

  // The end of the history the import wrote, no later than the import's time (handoffClock),
  // so the continuation's messages sort after it. None: '' reads all. The item watermarks stay '':
  // imported history has no cards or tool calls, so '' reads the same and cannot skip the thread's own.
  const [lastMessage] = yield* sql<{ readonly createdAt: string; readonly messageId: string }>`
    SELECT created_at AS "createdAt", message_id AS "messageId"
    FROM orchestration_v2_projection_messages WHERE thread_id = ${threadId}
    ORDER BY created_at DESC, message_id DESC LIMIT 1
  `;
  yield* sql`
    INSERT INTO fork_thread_decision_sync (
      thread_id, after_created_at, after_message_id, after_item_updated_at, after_item_id, read_back_at
    ) VALUES (
      ${threadId}, ${lastMessage?.createdAt ?? ""}, ${lastMessage?.messageId ?? ""}, '', '',
      ${rows.readBackAt}
    )
  `;
  yield* sql`
    INSERT INTO fork_thread_artifact_sync (
      thread_id, after_message_created_at, after_message_id, after_item_updated_at, after_item_id
    ) VALUES (
      ${threadId}, ${lastMessage?.createdAt ?? ""}, ${lastMessage?.messageId ?? ""}, '', ''
    )
  `;
  yield* sql`
    INSERT INTO fork_thread_handoff_rows (thread_id, applied_at) VALUES (${threadId}, ${clock.now})
  `;
  return "written" as const;
});
