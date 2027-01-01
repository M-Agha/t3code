import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ThreadUserMessages } from "@t3tools/contracts/threadDecisions";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import { assert, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { readUserMessages, userMessageRows } from "./userMessages.ts";

// FORK.md, "Pinned messages": the list of the Tracker's Messages tab.

const threadId = ThreadId.make("thread-messages");

const at = (minute: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(Date.UTC(2026, 0, 2, 0, minute)));

const run = Effect.fn("run")(function* (
  runId: string,
  ordinal: number,
  status: string,
  startedAt: string | null = at(0),
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO orchestration_v2_projection_runs (
      run_id, thread_id, ordinal, provider, status, requested_at, payload_json
    ) VALUES (${runId}, ${threadId}, ${ordinal}, 'codex', ${status}, ${at(0)},
      ${JSON.stringify({ startedAt })})
  `;
});

/** A message as the chat has it: its turn item, at `place` in the thread. */
const message = Effect.fn("message")(function* (
  id: string,
  place: number,
  payload: Record<string, unknown>,
  {
    type = "user_message",
    status = "completed",
    runId = null as string | null,
    thread = threadId as string,
  } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const item = {
    messageId: id,
    createdBy: type === "user_message" ? "user" : "agent",
    inputIntent: "turn_start",
    text: id,
    startedAt: at(place),
    ...payload,
  };
  yield* sql`
    INSERT INTO orchestration_v2_projection_turn_items (
      turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json
    ) VALUES (${`item:${id}`}, ${thread}, ${runId}, ${place}, ${type}, ${status}, ${at(59)},
      ${JSON.stringify(item)})
  `;
});

const read = Effect.gen(function* () {
  const { messages } = yield* readUserMessages(yield* SqlClient.SqlClient, threadId);
  return messages;
});
const ids = Effect.map(read, (messages) => messages.map(({ id }) => id as string));

const attachment = (type: string, name: string, mimeType: string) => ({
  type,
  id: name.replaceAll(".", "-"),
  name,
  mimeType,
  sizeBytes: 12,
});

it.effect("gives all of a thread's user messages, newest first, and no other's", () =>
  Effect.gen(function* () {
    yield* message("second", 2, {});
    yield* message("newest", 4, {});
    yield* message("first", 1, {});
    yield* message("answer", 5, { createdBy: undefined }, { type: "assistant_message" });
    yield* message("elsewhere", 6, {}, { thread: "another-thread" });
    assert.deepStrictEqual(yield* ids, ["newest", "second", "first"]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("leaves out another agent's, and what the chat shows as no message of its own", () =>
  Effect.gen(function* () {
    yield* run("done", 1, "completed");
    yield* run("undone", 2, "rolled_back");
    yield* message("kept", 1, {}, { runId: "done" });
    yield* message("agent", 2, { createdBy: "agent", senderThreadId: "another-thread" });
    yield* message("rewound", 3, {}, { runId: "undone" });
    yield* message("compact", 6, { text: " /compact\n" });
    // Written before T3 Code stored who wrote a message.
    yield* message("old", 7, { createdBy: undefined });
    assert.deepStrictEqual(yield* ids, ["old", "kept"]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("leaves out an answer only where the chat folds it into its question's row", () =>
  Effect.gen(function* () {
    const asked = (requestId: string) => ({ questionAnswer: { requestId, answers: {} } });
    yield* run("asks", 1, "completed");
    yield* run("later", 2, "completed");
    const inRun = { runId: "asks" };
    yield* message("question-1", 1, asked("folded"), { ...inRun, type: "user_input_request" });
    yield* message("async-answer:folded", 2, {}, inRun);
    // Answered once the run had ended, which started another.
    yield* message("question-2", 3, asked("late"), { ...inRun, type: "user_input_request" });
    yield* message("async-answer:late", 4, {}, { runId: "later" });
    yield* message("question-3", 5, {}, { ...inRun, type: "user_input_request" });
    yield* message("async-answer:alone", 6, {}, inRun);
    // No run on either side is the same run to the chat.
    yield* message("question-4", 7, asked("no-run"), { type: "user_input_request" });
    yield* message("async-answer:no-run", 8, {});
    assert.deepStrictEqual(yield* ids, ["async-answer:alone", "async-answer:late"]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("has of a queued message what the chat has: nothing until it starts", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // Only a message's row, no turn item: waiting, removed from the queue, and failed to start.
    for (const id of ["waiting", "removed", "failed"]) {
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages (
          message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json
        ) VALUES (${id}, ${threadId}, ${id}, NULL, 'user', 0, ${at(1)}, ${at(1)},
          ${JSON.stringify({ createdBy: "user", text: id })})
      `;
    }
    yield* run("waiting", 1, "queued", null);
    yield* run("removed", 2, "cancelled", null);
    yield* run("failed", 3, "failed", null);
    // A steer that went back to the queue has its turn item already.
    const queued = { inputIntent: "queued_turn" };
    yield* run("waiting-again", 4, "queued", null);
    yield* message("steer-waiting", 1, queued, { runId: "waiting-again" });
    yield* run("removed-again", 5, "cancelled", null);
    yield* message("steer-removed", 2, queued, { runId: "removed-again" });
    yield* message("steer-pending", 3, queued, { runId: "no-run-yet", status: "pending" });
    // These the chat shows: the start failed beside its message, and one stopped after it had started.
    yield* run("failed-again", 6, "failed", null);
    yield* message("steer-failed", 4, queued, { runId: "failed-again", status: "failed" });
    yield* run("stopped", 7, "cancelled");
    yield* message("stopped", 5, queued, { runId: "stopped" });
    // Stopped before it started, but never queued.
    yield* run("typed", 8, "cancelled", null);
    yield* message("typed", 6, {}, { runId: "typed" });
    assert.deepStrictEqual(yield* ids, ["typed", "stopped", "steer-failed"]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("gives a message that waited its place and its time in the chat", () =>
  Effect.gen(function* () {
    yield* message("steer", 2, { startedAt: at(10) });
    // Queued at minute 0, before the steer; an item without a start has the time it was written.
    yield* message("waited", 3, { inputIntent: "queued_turn", startedAt: at(30) });
    yield* message("imported", 1, { startedAt: null });
    assert.deepStrictEqual(
      (yield* read).map(({ id, createdAt }) => [id as string, createdAt]),
      [
        ["waited", at(30)],
        ["steer", at(10)],
        ["imported", at(59)],
      ],
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("sends what the client tells whose it is by", () =>
  Effect.gen(function* () {
    const guest = { guestMessageId: "guest-1", name: "Robin", text: "A guest's own words" };
    yield* message("step", 1, { createdBy: "system" });
    yield* message("scheduled", 2, { scheduledTaskId: "task-1" });
    // As `decideGuestMessageSend` writes one.
    yield* message("guest", 3, {
      text: `Message from guest ${guest.name}, sent by the owner:\n\n${guest.text}`,
      context: { version: 1, guest, records: [] },
    });
    const messages = yield* read;
    assert.deepStrictEqual(
      messages.map(({ createdBy, scheduledTaskId, context }) => [
        createdBy,
        scheduledTaskId as string | undefined,
        context?.guest.name,
        context?.guest.text,
      ]),
      [
        ["user", undefined, "Robin", ""],
        ["user", "task-1", undefined, undefined],
        ["system", undefined, undefined, undefined],
      ],
    );
    assert.deepStrictEqual(
      messages.map(({ text }) => text),
      ["", "scheduled", "step"],
    );
    // As the socket sends and reads it.
    const wire = Schema.toCodecJson(ThreadUserMessages);
    const sent = yield* Schema.encodeEffect(wire)({ messages });
    assert.deepStrictEqual(yield* Schema.decodeEffect(wire)(sent), { messages });
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("counts the pictures and the files of a message, also of one without words", () =>
  Effect.gen(function* () {
    yield* message("bare", 1, {
      text: "",
      attachments: [
        attachment("image", "a.png", "image/png"),
        attachment("file", "b.webp", "application/octet-stream"),
        attachment("file", "c.pdf", "application/pdf"),
      ],
    });
    // `/compact` with a picture is a message: the chat shows it.
    yield* message("compact", 2, {
      text: "/compact",
      attachments: [attachment("image", "d.png", "image/png")],
    });
    // A picture this version cannot read, a part of its record gone.
    yield* message("broken", 3, {
      attachments: [{ type: "image", name: "e.png" }, attachment("image", "f.png", "image/png")],
    });
    assert.deepStrictEqual(
      (yield* read).map(({ text, pictures, files }) => ({ text, pictures, files })),
      [
        { text: "broken", pictures: 0, files: 2 },
        { text: "/compact", pictures: 1, files: 0 },
        { text: "", pictures: 2, files: 1 },
      ],
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("sends the text as the chat shows it, cut to a preview", () =>
  Effect.gen(function* () {
    const chip = formatComposerContextReference({
      kind: "file",
      contextId: toKindScopedComposerContextId("file", "chip-1"),
      label: "plan.md",
    });
    const quote = serializeAssistantCitation({
      version: 1,
      environmentId: EnvironmentId.make("environment-local"),
      threadId,
      messageId: MessageId.make("answer"),
      text: "The boats leave at nine.",
      start: 0,
      end: 24,
      prefix: "",
      suffix: "",
    });
    yield* message("chips", 1, { text: `Read ${chip} on ${quote}\n\nthen row.` });
    // The cut falls inside the last rowing boat, which is two code units.
    yield* message("long", 2, { text: `${"a".repeat(398)}🚣${"b".repeat(50)}` });
    yield* message("full", 3, { text: "c".repeat(400) });
    const [full, long, chips] = (yield* read).map(({ text }) => text);
    assert.strictEqual(full, "c".repeat(400));
    assert.strictEqual(long, `${"a".repeat(398)}…`);
    assert.match(chips ?? "", /^Read plan\.md on .*The boats leave at nine\..*\n\nthen row\.$/su);
    assert.notInclude(chips ?? "", "](");
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "finds the user's messages by an index of theirs, in order, not by reading the whole thread",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [query, parameters] = userMessageRows(sql, threadId).compile();
      const plan = yield* sql.unsafe<{ readonly detail: string }>(
        `EXPLAIN QUERY PLAN ${query}`,
        parameters,
      );
      const details = plan.map(({ detail }) => detail).join("\n");
      assert.match(
        details,
        /SEARCH item USING INDEX orchestration_v2_projection_turn_items_user_message_idx/,
      );
      assert.notInclude(details, "TEMP B-TREE");
      assert.match(details, /SEARCH question USING INDEX \w+ \(thread_id=\? AND type=\?/);
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
