// oxlint-disable t3code/no-mock-soup-in-tests -- a fork test from before upstream banned mocks in new tests (6068); upstream grandfathers its own the same way (legacy-mock-soup-allowlist.json).
import { EnvironmentId, EventId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { TextGenerationError } from "@t3tools/contracts/git";
import {
  type OrchestrationV2Run,
  type OrchestrationV2StoredEvent,
  parkRefusal,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  THREAD_ARTIFACTS_LIMIT,
  ThreadHandoffRows,
  THREAD_DECIDED_WITHOUT_ASKING_LIMIT,
  THREAD_DECISION_STALE_AFTER_MS,
  type ThreadDecisionsError,
} from "@t3tools/contracts/threadDecisions";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as DecisionJudge from "./DecisionJudge.ts";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as PhoneAlerts from "../push/PhoneAlerts.ts";
import * as PhoneAlertsStore from "../push/PhoneAlertsStore.ts";
import { makeStandInPushService, makeSubscriber } from "../push/testkit/standInPushService.ts";
import ForkMigration0006 from "../persistence/ForkMigrations/006_ThreadArtifactTypes.ts";
import * as ThreadDecisions from "./ThreadDecisions.ts";
import { handoffClock } from "./handoffRows.ts";
import { sweepDeletedThreads } from "./sweepDeletedThreads.ts";
import {
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import { FIND_SYSTEM, WITHDRAW_SYSTEM } from "@t3tools/shared/sessionKit/decisions";
import { parkKind } from "@t3tools/shared/sessionKit/parks";

const threadId = ThreadId.make("thread-decisions");

// The decision judge over a fake text generator: `answer` stands in for the model, given the prompt.
const judgeLayer = (answer: (prompt: string) => Effect.Effect<string, TextGenerationError>) =>
  DecisionJudge.layer.pipe(
    Layer.provide(
      Layer.mock(TextGeneration.TextGeneration)({
        generateTranscriptionPostProcessing: (input) =>
          answer(input.prompt).pipe(Effect.map((transcription) => ({ transcription }))),
      }),
    ),
    Layer.provide(
      Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
    ),
    Layer.provide(ServerSettings.layerTest()),
    Layer.provide(NodeServices.layer),
  );

// A model that cannot be reached: every message is closed by the rules, as before the judge.
const offline = () =>
  Effect.fail(
    new TextGenerationError({
      operation: "generateTranscriptionPostProcessing",
      detail: "offline",
    }),
  );

// Fork migration 005 records the judge taking over at the clock's time, TestClock's 1970 here, so every
// message these tests write is judged unless a test moves it (`judgeFrom`).
const decisionsWith = (answer: (prompt: string) => Effect.Effect<string, TextGenerationError>) =>
  ThreadDecisions.layer.pipe(
    Layer.provide(judgeLayer(answer)),
    Layer.provideMerge(SqlitePersistence.layerMemory),
  );

const withDecisions = decisionsWith(offline);

const REPLY = [
  "Migrated.",
  "",
  "**Decided without asking**",
  "- Kept the old index.",
  "",
  "Q4, follow continuation: Resume the run? My pick is yes: it stopped cleanly.",
  "Q5, table name: Rename it? My pick is no: nothing reads it yet.",
].join("\n");

const seed = Effect.fn("seed")(function* (
  deletedAt: string | null = null,
  id = threadId,
  payload: object = {},
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      created_at, updated_at, deleted_at, payload_json
    ) VALUES (${id}, 'project', 'Thread', 'codex', 'full-access', 'default',
      '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ${deletedAt},
      ${JSON.stringify(payload)})
  `;
});

// `startedAt`: the run began, as the orchestrator records it when it turns running; a queued run
// cancelled before that has none.
const run = Effect.fn("run")(function* (
  runId: string,
  ordinal: number,
  status: string,
  startedAt: string | null = null,
) {
  const sql = yield* SqlClient.SqlClient;
  const payload = JSON.stringify(startedAt === null ? {} : { startedAt });
  yield* sql`
    INSERT INTO orchestration_v2_projection_runs (
      run_id, thread_id, ordinal, provider, status, requested_at, payload_json
    ) VALUES (${runId}, ${threadId}, ${ordinal}, 'codex', ${status}, '2026-01-01T00:00:00.000Z',
      ${payload})
    ON CONFLICT (run_id) DO UPDATE SET status = excluded.status, payload_json = excluded.payload_json
  `;
});

// Every message and card a minute after the one before, so they sort as text in the order written.
let minute = 0;
const nextAt = () => {
  minute += 1;
  return DateTime.formatIso(DateTime.makeUnsafe(Date.UTC(2026, 0, 2, 0, minute)));
};

const message = Effect.fn("message")(function* (
  messageId: string,
  runId: string | null,
  role: "user" | "assistant",
  text: string,
  extra: Record<string, unknown> = {},
  streaming = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = nextAt();
  const payload = { text, createdBy: role === "user" ? "user" : "agent", ...extra };
  yield* sql`
    INSERT INTO orchestration_v2_projection_messages (
      message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json
    ) VALUES (${messageId}, ${threadId}, ${runId}, NULL, ${role}, ${streaming ? 1 : 0}, ${at}, ${at},
      ${JSON.stringify(payload)})
  `;
});

const question = Effect.fn("question")(function* (label: string) {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  return (yield* decisions.snapshot(threadId)).questions.find((q) => q.label === label);
});

const states = Effect.fn("states")(function* () {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  const snapshot = yield* decisions.snapshot(threadId);
  return Object.fromEntries(snapshot.questions.map((q) => [q.label, q.state]));
});

/** Dismiss's and Reopen's input for a question as the snapshot shows it now. */
const target = Effect.fn("target")(function* (label: string) {
  const shown = yield* question(label);
  assert.isDefined(shown, `${label} is not in the snapshot`);
  return { threadId, label, sourceMessageId: shown.sourceMessageId };
});

it.effect("tracks a thread's questions from its replies and the user's answers", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("u1", "r1", "user", "Migrate it.");
    // Not the run's reply: a later assistant message is.
    yield* message("a1", "r1", "assistant", "Checking.\n\nQ9, narration: Skip? My pick is no: x.");
    yield* message("a2", "r1", "assistant", REPLY);

    assert.isTrue(yield* decisions.sync(threadId));
    const snapshot = yield* decisions.snapshot(threadId);
    assert.deepEqual(
      snapshot.questions.map((q) => [q.label, q.keyWords, q.pick, q.sourceMessageId]),
      [
        ["Q4", "follow continuation", "yes", "a2"],
        ["Q5", "table name", "no", "a2"],
      ],
    );
    assert.deepEqual(
      snapshot.decidedWithoutAsking.map((item) => item.text),
      ["Kept the old index."],
    );

    yield* run("r2", 2, "running");
    yield* message("u2", "r2", "user", "What does the log say?");
    // Closes nothing, but read while questions are open it publishes: the composer shows them again once
    // the snapshot's watermark passes it.
    assert.isTrue(yield* decisions.sync(threadId));
    yield* message("u3", "r2", "user", "Q4: yes", { senderThreadId: "another-agent" });
    // An agent's t3_thread_send is role user, created by the agent.
    yield* message("u3b", "r2", "user", "Q4: yes", { createdBy: "agent", creationSource: "mcp" });
    assert.isFalse(yield* decisions.sync(threadId));
    yield* message("u4", "r2", "user", "Q4: yes");
    yield* message("u5", "r2", "user", "Q5: not a decision");
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* states(), { Q4: "answered", Q5: "dropped" });
    const q4 = (yield* decisions.snapshot(threadId)).questions.find((q) => q.label === "Q4");
    assert.deepEqual([q4?.answerText, q4?.answerMessageId], ["Q4: yes", "u4"]);

    // r2 is still running: its reply is read once the run ends, and once it stops streaming.
    yield* message(
      "a3",
      "r2",
      "assistant",
      "Q4, follow continuation: Resume now? My pick is yes: ok.",
      {},
      true,
    );
    assert.isFalse(yield* decisions.sync(threadId));
    // A completed turn is first persisted as waiting.
    yield* run("r2", 2, "waiting");
    assert.isFalse(yield* decisions.sync(threadId));
    yield* sql`UPDATE orchestration_v2_projection_messages SET streaming = 0 WHERE message_id = 'a3'`;
    assert.isTrue(yield* decisions.sync(threadId));
    const reasked = yield* question("Q4");
    assert.deepEqual(
      [reasked?.state, reasked?.question, reasked?.sourceMessageId, reasked?.answerText],
      ["open", "Resume now?", "a3", null],
    );

    yield* decisions.reopen(yield* target("Q5"));
    assert.deepEqual(yield* states(), { Q4: "open", Q5: "open" });
    // The watermark keeps the old "Q5: not a decision" from closing it again.
    assert.isFalse(yield* decisions.sync(threadId));
    const unknown = yield* Effect.flip(decisions.reopen({ ...(yield* target("Q5")), label: "Q9" }));
    assert.include(unknown.message, "Q9 is not a question in this thread");

    // The snapshot carries a preview of a long answer.
    yield* message("u6", "r2", "user", `Q4: yes, ${"x".repeat(400)}`);
    assert.isTrue(yield* decisions.sync(threadId));
    const long = (yield* question("Q4"))?.answerText ?? "";
    assert.deepEqual([long.length, long.at(-1)], [300, "…"]);

    // An unshaped line about a known label changes nothing: an agent echoing an answered label as it acts on
    // the answer ("Q7: nothing to change." right after the user's "Q7: yes", 2026-11-17) must not reopen it.
    const answered = yield* question("Q4");
    assert.equal(answered?.state, "answered");
    yield* run("r3", 3, "completed");
    yield* message("a4", "r3", "assistant", "Done.\n\nQ4: nothing to change, the log is in.");
    yield* decisions.sync(threadId);
    const status = yield* question("Q4");
    assert.deepEqual(
      [status?.state, status?.question, status?.sourceMessageId, status?.answerText],
      ["answered", answered?.question, answered?.sourceMessageId, answered?.answerText],
    );

    // Only the newest choices made without asking reach the snapshot.
    const bullets = Array.from({ length: 60 }, (_, n) => `- Choice ${n}.`);
    yield* run("r4", 4, "completed");
    yield* message("a5", "r4", "assistant", ["**Decided without asking**", ...bullets].join("\n"));
    assert.isTrue(yield* decisions.sync(threadId));
    const decided = (yield* decisions.snapshot(threadId)).decidedWithoutAsking;
    assert.deepEqual(
      [decided.length, decided[0]?.text],
      [THREAD_DECIDED_WITHOUT_ASKING_LIMIT, "Choice 0."],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("dismisses an open question without a message, and reopens it like any other", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* decisions.sync(threadId);

    const published = yield* decisions
      .subscribe(threadId)
      .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
    yield* Effect.yieldNow;
    yield* decisions.dismiss(yield* target("Q4"));
    const [, after] = yield* Fiber.join(published);
    assert.deepEqual(
      after?.questions.map((q) => [q.label, q.state, q.answerText, q.answerMessageId]),
      [
        ["Q4", "dismissed", null, null],
        ["Q5", "open", null, null],
      ],
    );
    assert.strictEqual(after?.openCount, 1);
    assert.isNotNull((yield* question("Q4"))?.resolvedAt);
    // Only an open question is dismissed.
    const refused = yield* Effect.flip(decisions.dismiss(yield* target("Q4")));
    assert.include(refused.message, "nothing was dismissed");

    // A later answer naming it does not touch it: it is no longer open.
    yield* run("r2", 2, "completed");
    yield* message("u1", "r2", "user", "Q4: yes");
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* states(), { Q4: "dismissed", Q5: "open" });

    yield* decisions.reopen(yield* target("Q4"));
    const reopened = yield* question("Q4");
    assert.deepEqual([reopened?.state, reopened?.resolvedAt], ["open", null]);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("reopens a dismissed question when a later reply asks it again, as any closed one", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* decisions.sync(threadId);
    yield* decisions.dismiss(yield* target("Q5"));

    // An unshaped echo leaves it dismissed; a shaped re-ask reopens and rewords it.
    yield* run("r2", 2, "completed");
    yield* message("a2", "r2", "assistant", "Q5: still thinking about the table name.");
    yield* decisions.sync(threadId);
    assert.strictEqual((yield* question("Q5"))?.state, "dismissed");
    yield* run("r3", 3, "completed");
    yield* message(
      "a3",
      "r3",
      "assistant",
      "Q5, table name: Rename it now? My pick is yes: it is read.",
    );
    assert.isTrue(yield* decisions.sync(threadId));
    const reasked = yield* question("Q5");
    assert.deepEqual(
      [reasked?.state, reasked?.question, reasked?.sourceMessageId, reasked?.resolvedAt],
      ["open", "Rename it now?", "a3", null],
    );
    // A fact question in the shape, with no pick, re-asks too.
    yield* decisions.dismiss(yield* target("Q5"));
    yield* run("r4", 4, "completed");
    yield* message("a4", "r4", "assistant", "Q5, table name: What should it be called?");
    assert.isTrue(yield* decisions.sync(threadId));
    const facted = yield* question("Q5");
    assert.deepEqual(
      [facted?.state, facted?.question, facted?.sourceMessageId],
      ["open", "What should it be called?", "a4"],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("acts only on the question as the user saw it, so a re-ask racing a click wins", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* decisions.sync(threadId);
    const seen = yield* target("Q4");
    // The next reply asks Q4 again before the click lands: the Dismiss is refused, Q4 stays open.
    yield* run("r2", 2, "completed");
    yield* message(
      "a2",
      "r2",
      "assistant",
      "Q4, resume: Resume it now? My pick is yes: it is safe.",
    );
    yield* decisions.sync(threadId);
    const refused = yield* Effect.flip(decisions.dismiss(seen));
    assert.include(refused.message, "nothing was dismissed");
    assert.deepEqual(
      [(yield* question("Q4"))?.state, (yield* question("Q4"))?.sourceMessageId],
      ["open", "a2"],
    );

    // Undo after a re-ask: Q4 is already open, which is what Undo asks for, so it succeeds.
    yield* decisions.dismiss(yield* target("Q5"));
    const dismissedQ5 = yield* target("Q5");
    yield* run("r3", 3, "completed");
    yield* message("a3", "r3", "assistant", "Q5, table: Rename it today? My pick is no: wait.");
    yield* decisions.sync(threadId);
    yield* decisions.reopen(dismissedQ5);
    assert.strictEqual((yield* question("Q5"))?.sourceMessageId, "a3");
    // A resolved question asked again since it was seen is not the one reopened.
    yield* run("r4", 4, "completed");
    yield* message("u4", "r4", "user", "Q5: no");
    yield* decisions.sync(threadId);
    const stale = yield* Effect.flip(decisions.reopen(dismissedQ5));
    assert.include(stale.message, "Q5 was asked again since; nothing was reopened");
    assert.strictEqual((yield* question("Q5"))?.state, "answered");
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("names the newest typed message read, past a user's message once it is judged", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const sql = yield* SqlClient.SqlClient;
    yield* seed();
    assert.isNull((yield* decisions.snapshot(threadId)).lastTypedMessageRead);
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* decisions.sync(threadId);
    assert.isNull((yield* decisions.snapshot(threadId)).lastTypedMessageRead);
    yield* run("r2", 2, "running");
    yield* message("u1", "r2", "user", "Tell me more first.");
    // The new run's reply streams after it, so u1 is read now, while the run still runs.
    yield* message("a2", "r2", "assistant", "Looking.", {}, true);
    const published = yield* decisions
      .subscribe(threadId)
      .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
    yield* Effect.yieldNow;
    yield* decisions.sync(threadId);
    const [, after] = yield* Fiber.join(published);
    assert.strictEqual(after?.lastTypedMessageRead, "u1");
    assert.deepEqual(yield* states(), { Q4: "open", Q5: "open" });

    // Sent mid-run, u2 queues behind r2; it is read when r2 ends, and the watermark moves on past it to
    // r2's last reply. The snapshot still names u2, the message the composer waits on.
    yield* run("r3", 3, "queued");
    yield* message("u2", "r3", "user", "And check the logs.");
    yield* message("a3", "r2", "assistant", "Done looking.");
    yield* sql`UPDATE orchestration_v2_projection_messages SET streaming = 0 WHERE message_id = 'a2'`;
    yield* run("r2", 2, "completed");
    yield* decisions.sync(threadId);
    const [watermark] = yield* sql<{ readonly id: string }>`
      SELECT after_message_id AS id FROM fork_thread_decision_sync WHERE thread_id = ${threadId}
    `;
    assert.strictEqual(watermark?.id, "a3");
    assert.strictEqual((yield* decisions.snapshot(threadId)).lastTypedMessageRead, "u2");
  }).pipe(Effect.provide(withDecisions)),
);

// The Orchestrator gives a queued run a new ordinal only when it starts, so a run that started ahead of a held
// one carries the higher ordinal; the queued answer is still unseen.
it.effect("keeps an answer whose run is still queued behind a run that started ahead of it", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const ask = "Q46, picks: Use my picks? My pick is yes: they match the boards.";
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", ask);
    yield* run("r2", 2, "queued");
    yield* message("u2", "r2", "user", "Q46: yes");
    yield* run("r3", 3, "completed", "2026-01-02T00:03:00.000Z");
    yield* message("u3", "r3", "user", "Check the colours.");
    yield* message("a3", "r3", "assistant", `Colours checked.\n\n${ask}`);
    yield* decisions.sync(threadId);
    const kept = yield* question("Q46");
    assert.deepEqual([kept?.state, kept?.answerMessageId], ["answered", "u2"]);
  }).pipe(Effect.provide(withDecisions)),
);

// Q46 (2026-11-19): "Q46: yes" was sent while the run was still working, so it queued as the next run, and
// that run's reply, which had not seen it, asked Q46 again and reopened it. The reply may be read only after
// the answer's run started (a backfill on subscribe): its later ordinal still says the reply never saw it.
it.effect("keeps an answer of a later run that started before the reply was read", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const ask = "Q46, picks: Use my picks? My pick is yes: they match the boards.";
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", ask);
    yield* run("r2", 2, "completed");
    yield* message("u2", "r2", "user", "Update the design.");
    yield* run("r3", 3, "running", "2026-01-02T00:05:00.000Z");
    yield* message("u3", "r3", "user", "Q46: yes");
    yield* message("a2", "r2", "assistant", `Boards updated.\n\n${ask}`);
    yield* decisions.sync(threadId);
    const kept = yield* question("Q46");
    assert.deepEqual([kept?.state, kept?.answerMessageId], ["answered", "u3"]);
  }).pipe(Effect.provide(withDecisions)),
);

// A queued answer counts as unseen only against a reply whose run is known.
it.effect("reopens by time order when the answer or the re-asking reply has no run", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const ask46 = "Q46, picks: Use my picks? My pick is yes: they match the boards.";
    const ask47 = "Q47, colours: Keep the colours? My pick is yes: they pass contrast.";
    const ask48 = "Q48, fonts: Keep the fonts? My pick is yes: they load fast.";
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", `${ask46}\n${ask47}\n${ask48}`);
    yield* message("u1", null, "user", "Q46: yes");
    yield* run("r2", 2, "completed");
    yield* message("u2", "r2", "user", "Q47: yes");
    yield* message("a2", "r2", "assistant", `Boards updated.\n\n${ask46}`);
    yield* run("r3", 3, "queued");
    yield* message("u3", "r3", "user", "Q48: yes");
    yield* message("a3", null, "assistant", `Imported.\n\n${ask47}\n${ask48}`);
    yield* decisions.sync(threadId);
    const [q46, q47, q48] = [
      yield* question("Q46"),
      yield* question("Q47"),
      yield* question("Q48"),
    ];
    assert.deepEqual(yield* states(), { Q46: "open", Q47: "open", Q48: "open" });
    assert.deepEqual(
      [q46?.sourceMessageId, q47?.sourceMessageId, q48?.sourceMessageId],
      ["a2", "a3", "a3"],
    );
  }).pipe(Effect.provide(withDecisions)),
);

// A run that ended before it started (cancelled while queued, or failed to start) never delivered its message;
// one cancelled after it started did.
it.effect("takes no message whose run never started as an answer", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message(
      "a1",
      "r1",
      "assistant",
      [
        "Q46, picks: Use my picks? My pick is yes: they fit.",
        "Q47, colours: Keep the colours? My pick is yes: they pass contrast.",
        "Q48, fonts: Keep the fonts? My pick is yes: they load fast.",
      ].join("\n"),
    );
    yield* run("r2", 2, "cancelled");
    yield* message("u2", "r2", "user", "Q46: yes");
    yield* run("r3", 3, "cancelled", "2026-01-02T00:03:00.000Z");
    yield* message("u3", "r3", "user", "Q47: yes");
    yield* run("r4", 4, "failed");
    yield* message("u4", "r4", "user", "Q48: yes");
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* states(), { Q46: "open", Q47: "answered", Q48: "open" });
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("serves each question its own part of the message that answered it", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* run("r2", 2, "completed");
    yield* message("u1", "r2", "user", "Why the index? q4: Yes Q5: No,\nkeep the name");
    yield* decisions.sync(threadId);
    assert.deepEqual(
      (yield* decisions.snapshot(threadId)).questions.map((q) => [q.label, q.answerText]),
      [
        ["Q4", "q4: Yes"],
        ["Q5", "Q5: No,\nkeep the name"],
      ],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("marks a choice vetoed once the user sends its Veto line, and publishes it", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const vetoed = Effect.fn("vetoed")(function* () {
      const snapshot = yield* decisions.snapshot(threadId);
      return snapshot.decidedWithoutAsking.map((item) => [item.text, item.vetoed]);
    });
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* vetoed(), [["Kept the old index.", false]]);

    // Not a line of its own, or not typed by the user: no veto.
    yield* run("r2", 2, "completed");
    yield* message("u1", "r2", "user", "Why not Veto: Kept the old index.?");
    yield* message("u2", "r2", "user", "Veto: Kept the old index.", { createdBy: "agent" });
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* vetoed(), [["Kept the old index.", false]]);

    // Closes no question, yet changes the snapshot, so subscribers get it. Lines are read trimmed, as
    // the panel reads its draft.
    yield* message("u3", "r2", "user", "Also rename it.\n  Veto: Kept the old index. ");
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* vetoed(), [["Kept the old index.", true]]);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("takes no Veto line from a message whose run never started", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* decisions.sync(threadId);
    yield* run("r2", 2, "failed");
    yield* message("u1", "r2", "user", "Veto: Kept the old index.");
    assert.isFalse(yield* decisions.sync(threadId));
    const snapshot = yield* decisions.snapshot(threadId);
    assert.deepEqual(
      snapshot.decidedWithoutAsking.map((item) => item.vetoed),
      [false],
    );
  }).pipe(Effect.provide(withDecisions)),
);

// Shapes copied from a Claude thread's projected Artifact tool calls; ids and paths shortened.
const artifactItem = Effect.fn("artifactItem")(function* (
  itemId: string,
  updatedAt: string,
  input: Record<string, unknown>,
  output: unknown,
  { status = "completed", toolName = "Artifact", driver = "claudeAgent", thread = threadId } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const payload = {
    id: itemId,
    threadId: thread,
    runId: "r1",
    nodeId: `node:${itemId}`,
    nativeItemRef: { driver, nativeId: itemId, strength: "strong" },
    parentItemId: null,
    ordinal: 1,
    status,
    title: null,
    startedAt: updatedAt,
    completedAt: status === "completed" ? updatedAt : null,
    updatedAt,
    type: "dynamic_tool",
    toolName,
    input,
    output,
  };
  yield* sql`
    INSERT INTO orchestration_v2_projection_turn_items (
      turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json
    ) VALUES (${itemId}, ${thread}, 'r1', 1, 'dynamic_tool', ${status}, ${updatedAt},
      ${JSON.stringify(payload)})
    ON CONFLICT (turn_item_id) DO UPDATE SET
      status = excluded.status, updated_at = excluded.updated_at,
      payload_json = excluded.payload_json
  `;
});

const PLAN_URL = "https://claude.ai/artifact/RMhcQqa7QJj15KA5R3kCxN";
const PLAN_UUID = "c53f3af9-93a3-4286-9581-8bf18386d46f";
const DRAFT_UUID = "1b2c3d4e-0000-4000-8000-000000000001";
const DRAFT_URL = `https://claude.ai/code/artifact/${DRAFT_UUID}`;
const publishOutput = (url: string, title: string, updated: boolean, artifactId = PLAN_UUID) => ({
  url,
  path: "/tmp/scratchpad/t3-decisions-plan.html",
  artifact_id: artifactId,
  title,
  updated,
  owned: true,
  audience: "owner",
  seq: 1,
  version: "1794495821-88bf",
  contract: "0.0.0",
  liveSubscription: "publish_context",
});

it.effect("collects a thread's artifacts from Artifact tool calls and reply links", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const artifacts = Effect.fn("artifacts")(function* () {
      const snapshot = yield* decisions.snapshot(threadId);
      return {
        count: snapshot.artifactCount,
        rows: snapshot.artifacts.map((a) => [
          a.id,
          a.url,
          a.title,
          a.description,
          a.mentionedOnly,
          a.updatedAt,
        ]),
      };
    });
    yield* seed();
    yield* run("r1", 1, "completed");
    // A thread whose decisions synced before artifacts existed still reads its links from the start.
    yield* sql`
      INSERT INTO fork_thread_decision_sync (thread_id, after_created_at, after_message_id)
      VALUES (${threadId}, '9999', 'm')
    `;
    yield* artifactItem(
      "publish",
      "2026-01-01T00:01:00.000Z",
      {
        file_path: "/tmp/scratchpad/t3-decisions-plan.html",
        icon: "map",
        description: "Plan for making end-of-reply questions native.",
      },
      publishOutput(PLAN_URL, "T3 Decisions Plan", false),
    );
    yield* artifactItem(
      "quickstart",
      "2026-01-01T00:02:00.000Z",
      { action: "quickstart", intent: "other" },
      {
        quickstart: {
          intent: "other",
          types: [{ title: "Data", type_url: "https://claude.ai/artifact/GZLZthZ2sQjn7T16skfdeF" }],
        },
      },
    );
    yield* artifactItem(
      "malformed",
      "2026-01-01T00:03:00.000Z",
      {},
      '{"url": "https://claude.ai/ar',
    );
    yield* artifactItem(
      "elsewhere",
      "2026-01-01T00:04:00.000Z",
      {},
      {
        url: "https://example.com/artifact/Elsewhere1",
      },
    );
    yield* message("u1", "r1", "user", "Is https://claude.ai/artifact/UserLink1 the one?");
    yield* artifactItem(
      "codex",
      "2026-01-01T00:05:00.000Z",
      {},
      publishOutput("https://claude.ai/artifact/Codex1", "Not Claude's", false),
      { driver: "codex" },
    );
    yield* message(
      "a1",
      "r1",
      "assistant",
      [
        `Published [the plan](${PLAN_URL}), also https://claude.ai/code/artifact/${PLAN_UUID}.`,
        "The mock-up is https://claude.ai/artifact/MockUp2?tab=2#top, the draft",
        `(${DRAFT_URL}). Not https://claude.ai/code/artifact/66a57730-… either.`,
      ].join(" "),
    );

    const [linked] = yield* sql<{ readonly at: string }>`
      SELECT created_at AS at FROM orchestration_v2_projection_messages WHERE message_id = 'a1'
    `;
    assert.isDefined(linked);
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* artifacts(), {
      count: 3,
      rows: [
        [DRAFT_UUID, DRAFT_URL, null, null, true, linked.at],
        ["MockUp2", "https://claude.ai/artifact/MockUp2", null, null, true, linked.at],
        [
          "RMhcQqa7QJj15KA5R3kCxN",
          PLAN_URL,
          "T3 Decisions Plan",
          "Plan for making end-of-reply questions native.",
          false,
          "2026-01-01T00:01:00.000Z",
        ],
      ],
    });
    assert.isFalse(yield* decisions.sync(threadId));
    // A later link moves a mentioned artifact's time, not when it was first seen.
    yield* message("a1b", "r1", "assistant", `The draft again: ${DRAFT_URL}`);
    const [relinked] = yield* sql<{ readonly at: string }>`
      SELECT created_at AS at FROM orchestration_v2_projection_messages WHERE message_id = 'a1b'
    `;
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual((yield* artifacts()).rows[0], [
      DRAFT_UUID,
      DRAFT_URL,
      null,
      null,
      true,
      relinked?.at,
    ]);

    // A republish stores its output as JSON text and leaves out the description.
    yield* artifactItem(
      "republish",
      "2026-01-03T00:00:00.000Z",
      { file_path: "/tmp/scratchpad/t3-decisions-plan.html" },
      JSON.stringify(publishOutput(PLAN_URL, "T3 Decisions Plan v2", true)),
    );
    assert.isTrue(yield* decisions.sync(threadId));
    // A publish of a linked artifact gives it a title; it arrives running, without output.
    // Its uuid is the draft's, so the draft's `code/artifact/` row folds into it.
    yield* artifactItem("late", "2026-01-03T00:01:00.000Z", {}, null, { status: "running" });
    assert.isFalse(yield* decisions.sync(threadId));
    yield* artifactItem(
      "late",
      "2026-01-03T00:02:00.000Z",
      { description: `Eight screens.${"x".repeat(1200)}` },
      publishOutput(
        "https://claude.ai/artifact/MockUp2",
        `Spending Canvas${"x".repeat(300)}`,
        false,
        DRAFT_UUID,
      ),
    );
    assert.isTrue(yield* decisions.sync(threadId));
    // Provider text is capped as it is stored.
    assert.deepEqual((yield* artifacts()).rows, [
      [
        "MockUp2",
        "https://claude.ai/artifact/MockUp2",
        `Spending Canvas${"x".repeat(185)}`,
        `Eight screens.${"x".repeat(986)}`,
        false,
        "2026-01-03T00:02:00.000Z",
      ],
      [
        "RMhcQqa7QJj15KA5R3kCxN",
        PLAN_URL,
        "T3 Decisions Plan v2",
        "Plan for making end-of-reply questions native.",
        false,
        "2026-01-03T00:00:00.000Z",
      ],
    ]);
    const firstSeen = yield* sql<{
      readonly id: string;
      readonly uuid: string;
      readonly at: string;
    }>`
      SELECT link_id AS id, artifact_id AS uuid, first_seen_at AS at
      FROM fork_thread_artifacts ORDER BY id
    `;
    assert.deepEqual(firstSeen, [
      { id: "MockUp2", uuid: DRAFT_UUID, at: linked.at },
      { id: "RMhcQqa7QJj15KA5R3kCxN", uuid: PLAN_UUID, at: "2026-01-01T00:01:00.000Z" },
    ]);

    // A link to a published artifact changes nothing; a streaming reply is read once it ends.
    const many = Array.from({ length: 55 }, (_, n) => `https://claude.ai/artifact/Many${n}`);
    yield* message("a2", "r1", "assistant", `Again: ${PLAN_URL}`);
    yield* message("a3", "r1", "assistant", many.join(" "), {}, true);
    assert.isFalse(yield* decisions.sync(threadId));
    yield* sql`UPDATE orchestration_v2_projection_messages SET streaming = 0 WHERE message_id = 'a3'`;
    assert.isTrue(yield* decisions.sync(threadId));
    const limited = yield* decisions.snapshot(threadId);
    assert.deepEqual(
      [limited.artifactCount, limited.artifacts.length],
      [57, THREAD_ARTIFACTS_LIMIT],
    );

    // Any tool call moves the watermark, so a thread without Artifact calls reads each item once.
    yield* artifactItem(
      "bash",
      "2026-01-04T00:00:00.000Z",
      {},
      { url: PLAN_URL },
      {
        toolName: "Bash",
      },
    );
    assert.isFalse(yield* decisions.sync(threadId));
    const [watermark] = yield* sql<{ readonly itemId: string }>`
      SELECT after_item_id AS "itemId" FROM fork_thread_artifact_sync
    `;
    assert.deepEqual(watermark, { itemId: "bash" });
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("publishes a decisions change when reading artifacts fails", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* sql`DROP TABLE fork_thread_artifact_sync`;
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(Object.keys(yield* states()), ["Q4", "Q5"]);
  }).pipe(Effect.provide(withDecisions)),
);

// claude.ai's answer to a read of a deleted artifact, as T3 stored the failed call (2026-11-19).
const NOT_FOUND_OUTPUT =
  "Error: artifact not found — it may have been deleted, or it has not been shared with you. If it was shared with you by email, accept the invitation in a browser first, and check that Claude Code is signed in to the invited account";
const DESIGN_TYPE = "https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd";
const ODD_TYPE = "https://claude.ai/artifact/OddType1";
const createOutput = (url: string, title: string, typeUrl: string) => ({
  created_from_type: true,
  url,
  version: "1795115338-5d3e",
  owned: true,
  title,
  type: { url: typeUrl, release: "1795108001-df11" },
  own_files: [],
  type_files: ["SKILL.md"],
});
const readOutput = (url: string, type?: { url: string; title: string }) => ({
  file_read: {
    url,
    title: "Board",
    path: "project/canvas.json",
    ...(type === undefined ? {} : { from_type: true, type }),
  },
});

/** Each artifact row by its id: what the panel groups and labels it by. */
const artifactsById = Effect.fn("artifactsById")(function* (thread = threadId) {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  const snapshot = yield* decisions.snapshot(thread);
  return Object.fromEntries(
    snapshot.artifacts.map((a) => [
      a.id,
      {
        url: a.url,
        title: a.title,
        mentionedOnly: a.mentionedOnly,
        linkedByUser: a.linkedByUser,
        type: a.type,
        notFoundAt: a.notFoundAt,
      },
    ]),
  );
});
const typeOf = Effect.fn("typeOf")(function* (id: string) {
  return (yield* artifactsById())[id]?.type;
});

it.effect(
  "names an artifact's type: a name any thread learned, then a core type's, else none",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const other = ThreadId.make("thread-other");
      yield* seed();
      yield* seed(null, other);
      yield* artifactItem(
        "create-design",
        "2026-01-01T00:01:00.000Z",
        { type_url: DESIGN_TYPE, title: "Board" },
        createOutput("https://claude.ai/artifact/Board1", "Board", DESIGN_TYPE),
      );
      // A create whose output leaves out `type` is typed by what it asked for.
      yield* artifactItem(
        "create-odd",
        "2026-01-01T00:02:00.000Z",
        { action: "publish", type_url: ODD_TYPE, title: "Odd" },
        { created_from_type: true, url: "https://claude.ai/artifact/Odd1", title: "Odd" },
      );
      yield* artifactItem(
        "page",
        "2026-01-01T00:03:00.000Z",
        { file_path: "/tmp/scratchpad/t3-decisions-plan.html" },
        publishOutput(PLAN_URL, "T3 Decisions Plan", false),
      );
      yield* artifactItem(
        "markdown",
        "2026-01-01T00:04:00.000Z",
        { file_path: "/tmp/scratchpad/notes.MD" },
        {
          ...publishOutput("https://claude.ai/artifact/Notes1", "Notes", false, DRAFT_UUID),
          path: "/tmp/scratchpad/notes.MD",
        },
      );
      // Other calls name no artifact: a failed list, a list of the person's artifacts, a quickstart.
      yield* artifactItem(
        "failed-list",
        "2026-01-01T00:05:00.000Z",
        { action: "list", scope: "types", limit: 5 },
        'Error: list with `scope: "types"` takes only `type_query` — remove limit.',
        { status: "failed" },
      );
      yield* artifactItem(
        "list-mine",
        "2026-01-01T00:06:00.000Z",
        { action: "list", limit: 5 },
        { artifacts: [{ url: "https://claude.ai/artifact/Mine1", title: "Mine" }], total: 1 },
      );
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(
        Object.fromEntries(
          Object.entries(yield* artifactsById()).map(([id, row]) => [id, row.type]),
        ),
        {
          Board1: { kind: "typed", url: DESIGN_TYPE, name: "Design" },
          Odd1: { kind: "typed", url: ODD_TYPE, name: null },
          RMhcQqa7QJj15KA5R3kCxN: { kind: "page", format: "html" },
          Notes1: { kind: "page", format: "markdown" },
        },
      );

      // Another thread lists the types: the names reach rows written before, here.
      yield* artifactItem(
        "types",
        "2026-01-02T00:00:00.000Z",
        { action: "list", scope: "types" },
        {
          artifact_types: [
            { title: "Odd Type", type_url: ODD_TYPE, description: "x", tier: "core" },
            { title: "Design (renamed)", type_url: DESIGN_TYPE, description: "x", tier: "core" },
            { title: "Nameless", type_url: "https://example.com/type" },
          ],
          docs_unfillable: false,
        },
        { thread: other },
      );
      assert.isTrue(yield* decisions.sync(other));
      assert.deepEqual(yield* artifactsById(other), {});
      assert.deepEqual(yield* typeOf("Odd1"), { kind: "typed", url: ODD_TYPE, name: "Odd Type" });
      assert.deepEqual(yield* typeOf("Board1"), {
        kind: "typed",
        url: DESIGN_TYPE,
        name: "Design (renamed)",
      });
      // A read names its type too, and the later name wins.
      yield* artifactItem(
        "read",
        "2026-01-03T00:00:00.000Z",
        { action: "read", url: "https://claude.ai/artifact/Odd1", path: "project/canvas.json" },
        readOutput("https://claude.ai/artifact/Odd1", { url: ODD_TYPE, title: "Odd Type v2" }),
      );
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(yield* typeOf("Odd1"), {
        kind: "typed",
        url: ODD_TYPE,
        name: "Odd Type v2",
      });
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "marks an artifact not found from claude.ai's answer, until a later read or publish",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const notFound = Effect.fn("notFound")(function* () {
        const rows = yield* artifactsById();
        return Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, row.notFoundAt]));
      });
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* artifactItem(
        "publish",
        "2026-01-01T00:01:00.000Z",
        {},
        publishOutput(PLAN_URL, "T3 Decisions Plan", false),
      );
      yield* message("a1", "r1", "assistant", "The mock-up: https://claude.ai/artifact/MockUp2");
      assert.isTrue(yield* decisions.sync(threadId));

      // The read named the published artifact by its `code/artifact/` link: its uuid finds the row.
      yield* artifactItem(
        "read-plan",
        "2026-01-03T00:00:00.000Z",
        { action: "read", url: `https://claude.ai/code/artifact/${PLAN_UUID}` },
        NOT_FOUND_OUTPUT,
        { status: "failed" },
      );
      // Any other failure says nothing about the artifact; a link no row lists gets none.
      yield* artifactItem(
        "delete-mockup",
        "2026-01-03T00:01:00.000Z",
        { action: "delete", url: "https://claude.ai/artifact/MockUp2" },
        "Error: Deleting an Artifact needs the user's confirmation, and no one can answer it in this session, so nothing was deleted.",
        { status: "failed" },
      );
      yield* artifactItem(
        "read-gone",
        "2026-01-03T00:02:00.000Z",
        { action: "read", url: "https://claude.ai/artifact/Gone1" },
        NOT_FOUND_OUTPUT,
        { status: "failed" },
      );
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(yield* notFound(), {
        MockUp2: null,
        RMhcQqa7QJj15KA5R3kCxN: "2026-01-03T00:00:00.000Z",
      });

      // A read that finds it clears it, whichever link form it used.
      yield* artifactItem(
        "read-mockup-missing",
        "2026-01-04T00:00:00.000Z",
        { action: "read", url: "https://claude.ai/artifact/MockUp2" },
        NOT_FOUND_OUTPUT,
        { status: "failed" },
      );
      assert.isTrue(yield* decisions.sync(threadId));
      assert.equal((yield* notFound()).MockUp2, "2026-01-04T00:00:00.000Z");
      yield* artifactItem(
        "read-mockup",
        "2026-01-04T00:01:00.000Z",
        { action: "read", url: "https://claude.ai/artifact/MockUp2?tab=2" },
        readOutput("https://claude.ai/artifact/MockUp2"),
      );
      // And a publish of it clears it.
      yield* artifactItem(
        "republish",
        "2026-01-04T00:02:00.000Z",
        {},
        publishOutput(PLAN_URL, "T3 Decisions Plan", true),
      );
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(yield* notFound(), { MockUp2: null, RMhcQqa7QJj15KA5R3kCxN: null });
      assert.equal((yield* decisions.snapshot(threadId)).artifactCount, 2);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("links an artifact by hand and unlinks only what the user linked", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const failure = (effect: Effect.Effect<void, ThreadDecisionsError>) =>
      Effect.flip(effect).pipe(Effect.map((error) => error.message));
    yield* seed();
    yield* artifactItem(
      "publish",
      "2026-01-01T00:01:00.000Z",
      {},
      publishOutput(PLAN_URL, "T3 Decisions Plan", false),
    );
    assert.isTrue(yield* decisions.sync(threadId));

    yield* decisions.linkArtifact({
      threadId,
      url: "https://claude.ai/artifact/Q3shipReview?tab=1#top",
      title: "Q3 shipping review",
    });
    const manual = {
      url: "https://claude.ai/artifact/Q3shipReview",
      title: "Q3 shipping review",
      mentionedOnly: true,
      linkedByUser: true,
      type: null,
      notFoundAt: null,
    };
    assert.deepEqual((yield* artifactsById()).Q3shipReview, manual);
    // A second link of a listed artifact reuses its row, by either link form, and keeps its title.
    yield* decisions.linkArtifact({ threadId, url: "https://claude.ai/artifact/Q3shipReview" });
    yield* decisions.linkArtifact({
      threadId,
      url: `https://claude.ai/code/artifact/${PLAN_UUID}`,
      title: "Another name",
    });
    const rows = yield* artifactsById();
    assert.deepEqual(Object.keys(rows).toSorted(), ["Q3shipReview", "RMhcQqa7QJj15KA5R3kCxN"]);
    assert.deepEqual(rows.Q3shipReview, manual);
    assert.include(rows.RMhcQqa7QJj15KA5R3kCxN, {
      title: "T3 Decisions Plan",
      linkedByUser: false,
      mentionedOnly: false,
    });

    assert.equal(
      yield* failure(decisions.linkArtifact({ threadId, url: "https://example.com/artifact/x" })),
      ThreadDecisions.NOT_AN_ARTIFACT_LINK,
    );
    assert.equal(
      yield* failure(decisions.unlinkArtifact({ threadId, id: "RMhcQqa7QJj15KA5R3kCxN" })),
      "Only an artifact you linked can be unlinked from this thread.",
    );
    yield* decisions.unlinkArtifact({ threadId, id: "Q3shipReview" });
    assert.deepEqual(Object.keys(yield* artifactsById()), ["RMhcQqa7QJj15KA5R3kCxN"]);

    // A `code/artifact/` link the user added folds into the publish that names its uuid.
    yield* decisions.linkArtifact({ threadId, url: DRAFT_URL });
    yield* artifactItem(
      "publish-draft",
      "2026-01-05T00:00:00.000Z",
      {},
      publishOutput("https://claude.ai/artifact/MockUp2", "Spending Canvas", false, DRAFT_UUID),
    );
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(Object.keys(yield* artifactsById()).toSorted(), [
      "MockUp2",
      "RMhcQqa7QJj15KA5R3kCxN",
    ]);
    assert.include((yield* artifactsById()).MockUp2, { linkedByUser: false, mentionedOnly: false });

    const deleted = ThreadId.make("thread-deleted");
    yield* seed("2026-01-02T00:00:00.000Z", deleted);
    assert.equal(
      yield* failure(decisions.linkArtifact({ threadId: deleted, url: PLAN_URL })),
      "This thread was not found.",
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "keeps the user's title and a known type, adopts a linked mention, and hides a type's own link",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const design = "https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd";
      yield* seed();
      // A reply naming the Design type's own link is not an artifact; the other link is a mention.
      yield* message(
        "a1",
        "r1",
        "assistant",
        `Made from ${design}: https://claude.ai/artifact/Mentioned9`,
      );
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(Object.keys(yield* artifactsById()), ["Mentioned9"]);
      assert.equal((yield* decisions.snapshot(threadId)).artifactCount, 1);

      // Linking a mentioned artifact makes it the user's: their title, and Unlink.
      yield* decisions.linkArtifact({
        threadId,
        url: "https://claude.ai/artifact/Mentioned9",
        title: "My name",
      });
      assert.include((yield* artifactsById()).Mentioned9, { title: "My name", linkedByUser: true });
      yield* decisions.unlinkArtifact({ threadId, id: "Mentioned9" });
      assert.deepEqual(Object.keys(yield* artifactsById()), []);

      // A title the user gave a code/artifact link survives the fold-in when the publish names none.
      yield* decisions.linkArtifact({ threadId, url: DRAFT_URL, title: "Kept title" });
      const { title: _untitled, ...untitled } = publishOutput(
        "https://claude.ai/artifact/MockUp3",
        "",
        false,
        DRAFT_UUID,
      );
      yield* artifactItem("publish-untitled", "2026-01-06T00:00:00.000Z", {}, untitled);
      assert.isTrue(yield* decisions.sync(threadId));
      assert.include((yield* artifactsById()).MockUp3, {
        title: "Kept title",
        linkedByUser: false,
      });

      // A type, once a publish names it, stays when a later publish names none.
      const typed = {
        ...publishOutput("https://claude.ai/artifact/Typed1", "Canvas", false, "typed-uuid"),
        type: { url: design, release: "r" },
      };
      yield* artifactItem("publish-typed", "2026-01-07T00:00:00.000Z", {}, typed);
      yield* artifactItem(
        "publish-typed-again",
        "2026-01-08T00:00:00.000Z",
        {},
        publishOutput("https://claude.ai/artifact/Typed1", "Canvas", true, "typed-uuid"),
      );
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual((yield* artifactsById()).Typed1?.type, {
        kind: "typed",
        url: design,
        name: "Design",
      });
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("reads every Artifact call again after fork migration 006, filling types and names", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* artifactItem(
      "types",
      "2026-01-01T00:00:00.000Z",
      { action: "list", scope: "types" },
      { artifact_types: [{ title: "Odd Type", type_url: ODD_TYPE }] },
    );
    yield* artifactItem(
      "create",
      "2026-01-01T00:01:00.000Z",
      { type_url: ODD_TYPE, title: "Odd" },
      createOutput("https://claude.ai/artifact/Odd1", "Odd", ODD_TYPE),
    );
    // As a build before 006 left it: the row without its type, the position past both calls.
    yield* sql`
      INSERT INTO fork_thread_artifacts (
        thread_id, link_id, url, title, source, first_seen_at, updated_at
      ) VALUES (${threadId}, 'Odd1', 'https://claude.ai/artifact/Odd1', 'Odd', 'tool',
        '2026-01-01T00:01:00.000Z', '2026-01-01T00:01:00.000Z')
    `;
    yield* sql`
      INSERT INTO fork_thread_artifact_sync (
        thread_id, after_message_created_at, after_message_id, after_item_updated_at, after_item_id
      ) VALUES (${threadId}, '', '', '2026-01-01T00:01:00.000Z', 'create')
    `;
    assert.isFalse(yield* decisions.sync(threadId));
    assert.isNull(yield* typeOf("Odd1"));

    yield* ForkMigration0006;
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* typeOf("Odd1"), { kind: "typed", url: ODD_TYPE, name: "Odd Type" });
    // The replay rewrote the row in place: one row, first seen when it was.
    const [row] = yield* sql<{ readonly firstSeenAt: string; readonly count: number }>`
      SELECT first_seen_at AS "firstSeenAt", COUNT(*) AS count FROM fork_thread_artifacts
    `;
    assert.deepEqual(row, { firstSeenAt: "2026-01-01T00:01:00.000Z", count: 1 });
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("keeps a type an older call named when 006's replay meets a later untyped publish", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* artifactItem(
      "create",
      "2026-01-01T00:01:00.000Z",
      { type_url: ODD_TYPE, title: "Odd" },
      createOutput("https://claude.ai/artifact/Odd1", "Odd", ODD_TYPE),
    );
    yield* artifactItem(
      "publish",
      "2026-01-01T00:02:00.000Z",
      {},
      publishOutput("https://claude.ai/artifact/Odd1", "Odd", true, "odd-uuid"),
    );
    // As a build before 006 left it: the row dated by the later publish, the position past both.
    yield* sql`
      INSERT INTO fork_thread_artifacts (
        thread_id, link_id, url, title, source, first_seen_at, updated_at
      ) VALUES (${threadId}, 'Odd1', 'https://claude.ai/artifact/Odd1', 'Odd', 'tool',
        '2026-01-01T00:01:00.000Z', '2026-01-01T00:02:00.000Z')
    `;
    yield* sql`
      INSERT INTO fork_thread_artifact_sync (
        thread_id, after_message_created_at, after_message_id, after_item_updated_at, after_item_id
      ) VALUES (${threadId}, '', '', '2026-01-01T00:02:00.000Z', 'publish')
    `;
    yield* ForkMigration0006;
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* typeOf("Odd1"), { kind: "typed", url: ODD_TYPE, name: null });
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("leaves a row first seen at a not-found's own time unmarked on 006's replay", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* artifactItem(
      "read-Tie1",
      "2026-01-01T00:01:00.000Z",
      { action: "read", url: "https://claude.ai/artifact/Tie1" },
      NOT_FOUND_OUTPUT,
      { status: "failed" },
    );
    // The read found no row; the user linked the artifact afterwards, at the read's own time.
    assert.isFalse(yield* decisions.sync(threadId));
    yield* sql`
      INSERT INTO fork_thread_artifacts (
        thread_id, link_id, url, title, source, first_seen_at, updated_at
      ) VALUES (${threadId}, 'Tie1', 'https://claude.ai/artifact/Tie1', 'Tie', 'manual',
        '2026-01-01T00:01:00.000Z', '2026-01-01T00:01:00.000Z')
    `;
    yield* ForkMigration0006;
    yield* decisions.sync(threadId);
    assert.isNull((yield* artifactsById()).Tie1?.notFoundAt);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("marks a not-found the same whether one sync or several read the reply first", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    // One catch-up sync: the reply linking it, then a read claude.ai no longer finds.
    // nextAt() for the calls too, so they sort among the messages in the order written.
    yield* message("a1", "r1", "assistant", "See https://claude.ai/artifact/Caught1");
    const caughtAt = nextAt();
    yield* artifactItem(
      "read-caught",
      caughtAt,
      { action: "read", url: "https://claude.ai/artifact/Caught1" },
      NOT_FOUND_OUTPUT,
      { status: "failed" },
    );
    // A reply still streaming holds the read after it until it is done.
    yield* message("a2", "r1", "assistant", "See https://claude.ai/artifact/Held1", {}, true);
    const heldAt = nextAt();
    yield* artifactItem(
      "read-held",
      heldAt,
      { action: "read", url: "https://claude.ai/artifact/Held1" },
      NOT_FOUND_OUTPUT,
      { status: "failed" },
    );
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(yield* artifactsById()).map(([id, row]) => [id, row.notFoundAt]),
      ),
      { Caught1: caughtAt },
    );
    yield* sql`UPDATE orchestration_v2_projection_messages SET streaming = 0 WHERE message_id = 'a2'`;
    assert.isTrue(yield* decisions.sync(threadId));
    assert.equal((yield* artifactsById()).Held1?.notFoundAt, heldAt);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("keeps a type's newest name when an older thread is read after it", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const older = ThreadId.make("thread-older");
    yield* seed();
    yield* seed(null, older);
    const types = (title: string) => ({ artifact_types: [{ title, type_url: ODD_TYPE }] });
    yield* artifactItem(
      "create",
      "2026-01-01T00:00:00.000Z",
      { type_url: ODD_TYPE, title: "Odd" },
      createOutput("https://claude.ai/artifact/Odd1", "Odd", ODD_TYPE),
    );
    yield* artifactItem("types-1", "2026-01-01T00:01:00.000Z", { action: "list" }, types("Odd"));
    assert.isTrue(yield* decisions.sync(threadId));
    // The same name again, later; then a thread renamed it in between, read only now.
    yield* artifactItem("types-3", "2026-01-03T00:00:00.000Z", { action: "list" }, types("Odd"));
    assert.isFalse(yield* decisions.sync(threadId));
    yield* artifactItem(
      "types-2",
      "2026-01-02T00:00:00.000Z",
      { action: "list" },
      types("Odd (old)"),
      { thread: older },
    );
    yield* decisions.sync(older);
    assert.deepEqual(yield* typeOf("Odd1"), { kind: "typed", url: ODD_TYPE, name: "Odd" });
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("lists a mention the user links among the newest rows, however old", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* sql`
      INSERT INTO fork_thread_artifacts (
        thread_id, link_id, url, source, first_seen_at, updated_at
      ) VALUES (${threadId}, 'Old1', 'https://claude.ai/artifact/Old1', 'mention',
        '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    `;
    for (let index = 0; index < THREAD_ARTIFACTS_LIMIT; index += 1) {
      yield* sql`
        INSERT INTO fork_thread_artifacts (
          thread_id, link_id, url, source, first_seen_at, updated_at
        ) VALUES (${threadId}, ${`New${index}`}, ${`https://claude.ai/artifact/New${index}`},
          'tool', '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z')
      `;
    }
    assert.notProperty(yield* artifactsById(), "Old1");
    yield* TestClock.setTime(Date.UTC(2026, 1, 1));
    yield* decisions.linkArtifact({ threadId, url: "https://claude.ai/artifact/Old1" });
    assert.include((yield* artifactsById()).Old1, { linkedByUser: true });
  }).pipe(Effect.provide(withDecisions)),
);

/** The ids the snapshot lists, and those it lists as hidden, each with its count. */
const shownAndHidden = Effect.fn("shownAndHidden")(function* (thread = threadId) {
  const snapshot = yield* (yield* ThreadDecisions.ThreadDecisions).snapshot(thread);
  return {
    shown: snapshot.artifacts.map((a) => a.id).toSorted(),
    count: snapshot.artifactCount,
    hidden: snapshot.hiddenArtifacts.map((a) => a.id).toSorted(),
    hiddenCount: snapshot.hiddenArtifactCount,
  };
});

it.effect(
  "keeps a hidden artifact hidden through a re-publish, a mention, a fold and a rewind",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const hide = (id: string, hidden = true) =>
        decisions.setArtifactHidden({ threadId, id, hidden });
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* artifactItem(
        "publish",
        "2026-01-01T00:01:00.000Z",
        {},
        publishOutput(PLAN_URL, "T3 Decisions Plan", false),
      );
      yield* message(
        "a1",
        "r1",
        "assistant",
        `See https://claude.ai/artifact/Mentioned9 and the draft ${DRAFT_URL}.`,
      );
      assert.isTrue(yield* decisions.sync(threadId));
      const plan = "RMhcQqa7QJj15KA5R3kCxN";
      assert.deepEqual(yield* shownAndHidden(), {
        shown: [DRAFT_UUID, "Mentioned9", plan],
        count: 3,
        hidden: [],
        hiddenCount: 0,
      });

      // A published row and a mentioned one each move to the hidden list.
      yield* hide(plan);
      yield* hide("Mentioned9");
      assert.deepEqual(yield* shownAndHidden(), {
        shown: [DRAFT_UUID],
        count: 1,
        hidden: ["Mentioned9", plan],
        hiddenCount: 2,
      });

      // A re-publish and a later mention keep each hidden; the row shows the publish's new title.
      yield* artifactItem(
        "republish",
        "2027-01-01T00:00:00.000Z",
        {},
        publishOutput(PLAN_URL, "T3 Decisions Plan v2", true),
      );
      yield* message("a2", "r1", "assistant", "Again: https://claude.ai/artifact/Mentioned9");
      assert.isTrue(yield* decisions.sync(threadId));
      const republished = yield* decisions.snapshot(threadId);
      assert.deepEqual(
        republished.hiddenArtifacts.map((a) => [a.id, a.title]),
        [
          [plan, "T3 Decisions Plan v2"],
          ["Mentioned9", null],
        ],
      );
      assert.equal(republished.artifactCount, 1);

      // A publish folding a hidden `code/artifact/` mention keeps the row it writes hidden.
      yield* hide(DRAFT_UUID);
      yield* artifactItem(
        "publish-draft",
        "2027-01-02T00:00:00.000Z",
        {},
        publishOutput("https://claude.ai/artifact/MockUp2", "Spending Canvas", false, DRAFT_UUID),
      );
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(yield* shownAndHidden(), {
        shown: [],
        count: 0,
        hidden: ["Mentioned9", "MockUp2", plan],
        hiddenCount: 3,
      });

      // A rewind leaves the rows, and the sync after it reads the next reply's links as any other.
      yield* rewind("r1");
      yield* run("r2", 2, "completed");
      yield* message(
        "a3",
        "r2",
        "assistant",
        `https://claude.ai/artifact/Mentioned9 and ${PLAN_URL} once more.`,
      );
      yield* decisions.sync(threadId);
      assert.deepEqual((yield* shownAndHidden()).hidden, ["Mentioned9", "MockUp2", plan]);

      yield* hide(plan, false);
      assert.deepEqual(yield* shownAndHidden(), {
        shown: [plan],
        count: 1,
        hidden: ["Mentioned9", "MockUp2"],
        hiddenCount: 2,
      });
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "refuses to hide the user's own link or an unknown row; linking a hidden one shows it",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const failure = (effect: Effect.Effect<void, ThreadDecisionsError>) =>
        Effect.flip(effect).pipe(Effect.map((error) => error.message));
      yield* seed();
      yield* artifactItem(
        "publish",
        "2026-01-01T00:01:00.000Z",
        {},
        publishOutput(PLAN_URL, "T3 Decisions Plan", false),
      );
      yield* message("a1", "r1", "assistant", "See https://claude.ai/artifact/Mentioned9.");
      assert.isTrue(yield* decisions.sync(threadId));
      yield* decisions.linkArtifact({ threadId, url: "https://claude.ai/artifact/Q3shipReview" });

      const refused = "Only an artifact this thread published or mentioned can be hidden or shown.";
      assert.equal(
        yield* failure(decisions.setArtifactHidden({ threadId, id: "Q3shipReview", hidden: true })),
        refused,
      );
      assert.equal(
        yield* failure(decisions.setArtifactHidden({ threadId, id: "Nowhere1", hidden: false })),
        refused,
      );
      assert.deepEqual((yield* shownAndHidden()).shown, [
        "Mentioned9",
        "Q3shipReview",
        "RMhcQqa7QJj15KA5R3kCxN",
      ]);

      // Hiding twice keeps the first time.
      const plan = "RMhcQqa7QJj15KA5R3kCxN";
      yield* decisions.setArtifactHidden({ threadId, id: plan, hidden: true });
      yield* TestClock.setTime(Date.UTC(2026, 1, 1));
      yield* decisions.setArtifactHidden({ threadId, id: plan, hidden: true });
      const [first] = yield* sql<{ readonly hiddenAt: string }>`
        SELECT hidden_at AS "hiddenAt" FROM fork_thread_artifacts WHERE link_id = ${plan}
      `;
      assert.equal(first?.hiddenAt, "1970-01-01T00:00:00.000Z");

      // Linking a hidden artifact again, by either link form, shows it: the user named it.
      yield* decisions.setArtifactHidden({ threadId, id: "Mentioned9", hidden: true });
      assert.deepEqual((yield* shownAndHidden()).hidden, ["Mentioned9", plan]);
      yield* decisions.linkArtifact({
        threadId,
        url: `https://claude.ai/code/artifact/${PLAN_UUID}`,
      });
      yield* decisions.linkArtifact({ threadId, url: "https://claude.ai/artifact/Mentioned9" });
      assert.deepEqual(yield* shownAndHidden(), {
        shown: ["Mentioned9", "Q3shipReview", plan],
        count: 3,
        hidden: [],
        hiddenCount: 0,
      });

      // One artifact published under both link forms: a link by its uuid shows the row that id names,
      // not the other row carrying it as its publish's uuid (that one sorts first by key).
      yield* artifactItem(
        "publish-by-uuid",
        "2026-01-02T00:00:00.000Z",
        {},
        publishOutput(`https://claude.ai/code/artifact/${PLAN_UUID}`, "By uuid", false),
      );
      assert.isTrue(yield* decisions.sync(threadId));
      yield* decisions.setArtifactHidden({ threadId, id: PLAN_UUID, hidden: true });
      yield* decisions.linkArtifact({
        threadId,
        url: `https://claude.ai/code/artifact/${PLAN_UUID}`,
      });
      assert.deepEqual((yield* shownAndHidden()).hidden, []);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("carries a folded mention's hide onto a tool row the replay's upsert skips", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    // As 006's replay finds them: a later untyped create wrote MockUp2 with no uuid, then a reply's
    // `code/artifact/` link listed the uuid apart, and the user hid it.
    yield* sql`
      INSERT INTO fork_thread_artifacts (
        thread_id, link_id, url, title, source, first_seen_at, updated_at, hidden_at
      ) VALUES
        (${threadId}, 'MockUp2', 'https://claude.ai/artifact/MockUp2', 'Canvas', 'tool',
          '2026-01-05T00:00:00.000Z', '2026-01-05T00:00:00.000Z', NULL),
        (${threadId}, ${DRAFT_UUID}, ${DRAFT_URL}, NULL, 'mention',
          '2026-01-06T00:00:00.000Z', '2026-01-06T00:00:00.000Z', '2026-01-07T00:00:00.000Z')
    `;
    yield* artifactItem(
      "older-publish",
      "2026-01-01T00:00:00.000Z",
      {},
      publishOutput("https://claude.ai/artifact/MockUp2", "Canvas", false, DRAFT_UUID),
    );
    assert.isTrue(yield* decisions.sync(threadId));
    const rows = yield* sql<{ readonly id: string; readonly updatedAt: string }>`
      SELECT link_id AS id, updated_at AS "updatedAt" FROM fork_thread_artifacts
    `;
    // The upsert skipped the newer row; the fold still took the mention.
    assert.deepEqual(rows, [{ id: "MockUp2", updatedAt: "2026-01-05T00:00:00.000Z" }]);
    assert.deepEqual((yield* shownAndHidden()).hidden, ["MockUp2"]);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("parks, edits, moves and resolves a thread's items", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    const sideChat = ThreadId.make("thread-side-chat");
    yield* seed(null, sideChat, { lineage: { sideChat: true } });
    const parked = Effect.fn("parked")(function* () {
      const snapshot = yield* decisions.snapshot(threadId);
      return {
        open: snapshot.parkedOpenCount,
        items: snapshot.parked.map((item) => [
          item.text,
          parkKind(item.kind),
          item.state,
          item.parkedBy,
        ]),
      };
    });

    yield* decisions.park({
      threadId,
      parkedBy: "user",
      items: [
        { kind: "me", text: " fix the flaky test " },
        { kind: "me", text: "look at CI caching" },
      ],
    });
    yield* decisions.park({
      threadId,
      parkedBy: "agent",
      items: [
        { kind: "agent", text: "Write the release notes" },
        { kind: "me", text: "check the deploy" },
      ],
    });
    assert.deepEqual(yield* parked(), {
      open: 4,
      items: [
        ["fix the flaky test", "me", "open", "user"],
        ["look at CI caching", "me", "open", "user"],
        ["Write the release notes", "agent", "open", "agent"],
        ["check the deploy", "me", "open", "agent"],
      ],
    });

    const [fix, ci, notes, deploy] = (yield* decisions.snapshot(threadId)).parked.map(
      (item) => item.id,
    );
    assert.isDefined(fix);
    assert.isDefined(ci);
    assert.isDefined(notes);
    assert.isDefined(deploy);
    yield* decisions.updateParked({ threadId, id: ci, action: "edit", text: "cache CI" });
    yield* decisions.updateParked({ threadId, id: fix, action: "done" });
    yield* decisions.updateParked({ threadId, id: ci, action: "drop" });
    yield* decisions.updateParked({ threadId, id: deploy, action: "move", kind: "agent" });
    // A row from before the chip, when the old Send button marked an item sent: no message keeps it
    // Sent, and a sync leaves it so.
    yield* sql`UPDATE fork_thread_parked_items SET state = 'sent', resolved_at = updated_at
      WHERE id = ${notes}`;
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* parked(), {
      open: 1,
      items: [
        ["check the deploy", "agent", "open", "agent"],
        // TestClock stands still, so resolved items tie and the newest id comes first.
        ["Write the release notes", "agent", "sent", "agent"],
        ["cache CI", "me", "dropped", "user"],
        ["fix the flaky test", "me", "done", "user"],
      ],
    });

    yield* decisions.updateParked({ threadId, id: ci, action: "reopen" });
    const reopened = (yield* decisions.snapshot(threadId)).parked.find((item) => item.id === ci);
    assert.deepEqual([reopened?.state, reopened?.resolvedAt], ["open", null]);

    const refusals = yield* Effect.forEach(
      [
        decisions.updateParked({ threadId, id: notes, action: "edit", text: "too late" }),
        decisions.updateParked({ threadId, id: deploy, action: "reopen" }),
        decisions.updateParked({ threadId: ThreadId.make("other"), id: deploy, action: "done" }),
        decisions.updateParked({ threadId, id: deploy, action: "edit", text: "TBD" }),
        decisions.updateParked({ threadId, id: notes, action: "move", kind: "me" }),
        decisions.park({ threadId, parkedBy: "agent", items: [{ kind: "me", text: "…" }] }),
        decisions.park({
          threadId: ThreadId.make("thread-missing"),
          parkedBy: "user",
          items: [{ kind: "me", text: "real" }],
        }),
        decisions.park({
          threadId: sideChat,
          parkedBy: "user",
          items: [{ kind: "me", text: "real" }],
        }),
      ],
      (refused) => Effect.flip(refused).pipe(Effect.map((error) => error.message)),
    );
    assert.deepEqual(refusals, [
      "This item is no longer open in this thread.",
      "This item is not resolved.",
      "This item is no longer open in this thread.",
      ThreadDecisions.PLACEHOLDER_PARK_MESSAGE,
      "This item is no longer open in this thread.",
      ThreadDecisions.PLACEHOLDER_PARK_MESSAGE,
      "This thread was not found.",
      ThreadDecisions.SIDE_CHAT_PARK_MESSAGE,
    ]);
    // A refused batch parks none of its items.
    yield* Effect.flip(
      decisions.park({
        threadId,
        parkedBy: "user",
        items: [
          { kind: "me", text: "real work" },
          { kind: "me", text: "placeholder" },
        ],
      }),
    );
    assert.strictEqual((yield* parked()).open, 2);
  }).pipe(Effect.provide(withDecisions)),
);

// park reads threadParks in SQL, from the stored payload: they must agree on every shape, and on
// parkRefusal's reason (a side chat, a thread another agent drives, a workflow step: MAIN-114; a move
// under way or made: the owner's Q101).
it.effect("refuses to park exactly the threads parkRefusal refuses", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const root = ThreadId.make("thread-root");
    const lineage = (relationshipToParent: "fork" | "subagent" | null, workflowStep?: boolean) => ({
      parentThreadId: relationshipToParent === null ? null : root,
      relationshipToParent,
      rootThreadId: root,
      ...(workflowStep === undefined ? {} : { workflowStep }),
    });
    const delegatedFrom = {
      environmentId: EnvironmentId.make("linked"),
      threadId: root,
      title: "Parent",
    };
    // As upstream's orchestrator stores a move on the source thread (OrchestrationV2ThreadHandoff).
    const move = {
      handoffId: "handoff-1",
      environmentId: EnvironmentId.make("laptop"),
      label: "Laptop",
    };
    const departed = {
      ...move,
      state: "departed" as const,
      threadId: ThreadId.make("thread:import:abc"),
    };
    const shapes: ReadonlyArray<Parameters<typeof parkRefusal>[0]> = [
      { lineage: lineage(null) },
      // As an MCP-launched thread stores it.
      { lineage: lineage(null), delegatedFrom: null },
      { lineage: lineage("fork") },
      { lineage: lineage("subagent") },
      { lineage: lineage(null), delegatedFrom },
      { lineage: lineage("fork"), delegatedFrom },
      // As the orchestrator stores an agent step's thread (Orchestrator.ts, `workflowRun`).
      { lineage: lineage(null, true) },
      { lineage: lineage(null, false) },
      { lineage: lineage("subagent", true) },
      { lineage: { ...lineage("fork"), sideChat: true } },
      // Waiting for its turn to end, a message keeps it here; a failed move released it.
      { lineage: lineage(null), handoff: { ...move, state: "pending" } },
      { lineage: lineage(null), handoff: { ...move, state: "failed", lastError: "refused" } },
      { lineage: lineage(null), handoff: { ...move, state: "departing" } },
      { lineage: lineage(null), handoff: { ...move, state: "departing", confirmingImport: true } },
      { lineage: lineage(null), handoff: departed },
      // A side chat's own reason first, as parkRefusal gives it.
      { lineage: { ...lineage("fork"), sideChat: true }, handoff: departed },
    ];
    const MESSAGES = {
      sideChat: ThreadDecisions.SIDE_CHAT_PARK_MESSAGE,
      subagent: ThreadDecisions.SUBAGENT_PARK_MESSAGE,
      workflowStep: ThreadDecisions.WORKFLOW_STEP_PARK_MESSAGE,
    };
    const park = (id: ThreadId) =>
      decisions
        .park({ threadId: id, parkedBy: "user", items: [{ kind: "me", text: "real" }] })
        .pipe(Effect.match({ onFailure: (error) => error.message, onSuccess: () => null }));
    for (const [index, shape] of shapes.entries()) {
      const id = ThreadId.make(`thread-shape-${index}`);
      yield* seed(null, id, shape);
      const refusal = parkRefusal(shape);
      assert.equal(
        yield* park(id),
        refusal === null
          ? null
          : typeof refusal === "string"
            ? MESSAGES[refusal]
            : ThreadDecisions.movedParkMessage(refusal.moved, "Thread"),
        JSON.stringify(shape),
      );
    }
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("a park on a moved thread names where it went, and its items stay workable", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* decisions.park({ threadId, parkedBy: "user", items: [{ kind: "me", text: "before" }] });
    const move = { handoffId: "handoff-1", environmentId: "laptop", label: "Laptop" };
    const moveTo = (handoff: object) =>
      sql`
        UPDATE orchestration_v2_projection_threads
        SET payload_json = ${JSON.stringify({ handoff })}
        WHERE thread_id = ${threadId}
      `;
    const park = decisions
      .park({ threadId, parkedBy: "agent", items: [{ kind: "agent", text: "after" }] })
      .pipe(Effect.match({ onFailure: (error) => error.message, onSuccess: () => null }));
    yield* moveTo({ ...move, state: "departing" });
    assert.equal(
      yield* park,
      "not parked: this thread is moving to Laptop; once the move is done, park it in the thread there.",
    );
    yield* moveTo({ ...move, state: "departed", threadId: "thread:import:abc" });
    assert.equal(
      yield* park,
      'not parked: this thread moved to Laptop, where it continues as "Thread" (thread thread:import:abc); park it there.',
    );
    const parked = (yield* decisions.snapshot(threadId)).parked;
    assert.deepEqual(
      parked.map((item) => item.text),
      ["before"],
    );
    const before = parked[0];
    assert.isDefined(before);
    // What was parked before the move stays workable here: when the rows did not travel (an official
    // or older peer, a sync that did not finish), this copy is their only home.
    yield* decisions.updateParked({ threadId, id: before.id, action: "done" });
    assert.equal((yield* decisions.snapshot(threadId)).parked[0]?.state, "done");
    yield* moveTo({ ...move, state: "failed", lastError: "refused" });
    assert.equal(yield* park, null);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("takes the older kind words from a client from before the rename", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* decisions.park({
      threadId,
      parkedBy: "user",
      items: [
        { kind: "prompt", text: "for the agent" },
        { kind: "later", text: "for me" },
      ],
    });
    const stored = sql<{ readonly kind: string }>`
      SELECT kind FROM fork_thread_parked_items ORDER BY id
    `;
    assert.deepEqual(yield* stored, [{ kind: "agent" }, { kind: "me" }]);
    const agent = (yield* decisions.snapshot(threadId)).parked.find(
      (item) => item.text === "for the agent",
    );
    yield* decisions.updateParked({ threadId, id: agent!.id, action: "move", kind: "todo" });
    assert.deepEqual(yield* stored, [{ kind: "me" }, { kind: "me" }]);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("says kinds in the older words, so a client from before the rename lists every row", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    // One parked in the new words, two an older build wrote in the old ones.
    yield* decisions.park({ threadId, parkedBy: "user", items: [{ kind: "agent", text: "new" }] });
    for (const [kind, text] of [
      ["prompt", "words for the agent"],
      ["later", "for me, later"],
    ]) {
      yield* sql`
        INSERT INTO fork_thread_parked_items (
          thread_id, kind, text, state, parked_by, created_at, updated_at
        ) VALUES (${threadId}, ${kind}, ${text}, 'open', 'user', '2026-01-01T00:00:00.000Z',
          '2026-01-01T00:00:00.000Z')
      `;
    }
    const snapshot = yield* decisions.snapshot(threadId);
    // What an older client's decoder takes (`todo`, `later`, `prompt`), each reading back right.
    const olderDecoder = Schema.decodeUnknownExit(Schema.Literals(["todo", "later", "prompt"]));
    assert.deepEqual(
      snapshot.parked.map((item) => [item.text, item.kind, olderDecoder(item.kind)._tag]),
      [
        ["new", "prompt", "Success"],
        ["words for the agent", "prompt", "Success"],
        ["for me, later", "todo", "Success"],
      ],
    );
  }).pipe(Effect.provide(withDecisions)),
);

// Add to draft attaches an item as a composer chip (MAIN-75): its reference in the message's text and
// its record in the message's context, as the web composer sends them.
// `itemThread` is the thread the chip was added in.
const parkedChip = (itemId: number, itemThread: ThreadId = threadId) => {
  const contextId = toKindScopedComposerContextId("parked", String(itemId));
  const text = `item ${itemId}`;
  return {
    reference: formatComposerContextReference({ kind: "parked", contextId, label: text }),
    record: {
      version: 1,
      kind: "parked",
      contextId,
      label: text,
      payload: { itemId, threadId: itemThread, text },
    },
  };
};

// A user message carrying these parked items' chips; `referenced` false leaves the chips out of its text.
const sendParked = Effect.fn("sendParked")(function* (
  messageId: string,
  runId: string,
  itemIds: ReadonlyArray<number>,
  referenced = true,
  itemThread: ThreadId = threadId,
) {
  const chips = itemIds.map((id) => parkedChip(id, itemThread));
  yield* message(
    messageId,
    runId,
    "user",
    ["Please do these:", ...(referenced ? chips.map((chip) => chip.reference) : [])].join(" "),
    { context: { version: 1, records: chips.map((chip) => chip.record) } },
  );
});

// Parks items for the agent; returns their ids in order.
const parkForAgent = Effect.fn("parkForAgent")(function* (...texts: ReadonlyArray<string>) {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  const before = new Set((yield* decisions.snapshot(threadId)).parked.map((item) => item.id));
  yield* decisions.park({
    threadId,
    parkedBy: "user",
    items: texts.map((text) => ({ kind: "agent" as const, text })),
  });
  return (yield* decisions.snapshot(threadId)).parked
    .map((item) => item.id)
    .filter((id) => !before.has(id));
});

// Each item's state and the message that keeps it Sent, by text, after a sync.
const parkedAfterSync = Effect.fn("parkedAfterSync")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  yield* decisions.sync(threadId);
  const rows = yield* sql<{ readonly text: string; readonly state: string; readonly by: string }>`
    SELECT text, state, COALESCE(sent_message_id, '-') AS by
    FROM fork_thread_parked_items WHERE thread_id = ${threadId} ORDER BY id
  `;
  return Object.fromEntries(rows.map((row) => [row.text, `${row.state} ${row.by}`]));
});

it.effect("marks an item Sent once a message carrying its chip is recorded, queued or not", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    const [now, later, untouched] = yield* parkForAgent("now", "later", "untouched");
    yield* run("r1", 1, "running", nextAt());
    yield* sendParked("u1", "r1", [now!]);
    // Queued behind r1: Sent already, before its run starts.
    yield* run("r2", 2, "queued");
    yield* sendParked("u2", "r2", [later!]);
    assert.deepEqual(yield* parkedAfterSync(), {
      now: "sent u1",
      later: "sent u2",
      untouched: "open -",
    });
    const snapshot = yield* decisions.snapshot(threadId);
    // Sent is resolved: out of the open count, under Resolved, at the time its message was sent.
    assert.strictEqual(snapshot.parkedOpenCount, 1);
    const sent = snapshot.parked.find((item) => item.text === "now");
    const [u1] = yield* sql<{ readonly createdAt: string }>`
      SELECT created_at AS "createdAt" FROM orchestration_v2_projection_messages
      WHERE message_id = 'u1'
    `;
    assert.deepEqual([sent?.state, sent?.resolvedAt], ["sent", u1?.createdAt]);
    assert.isDefined(untouched);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("puts an item back to Open when its queued message is cancelled before it starts", () =>
  Effect.gen(function* () {
    yield* seed();
    const [queued, started, failed] = yield* parkForAgent("queued", "started", "failed");
    yield* run("r1", 1, "queued");
    yield* sendParked("u1", "r1", [queued!]);
    yield* run("r2", 2, "running", nextAt());
    yield* sendParked("u2", "r2", [started!]);
    yield* run("r3", 3, "running", nextAt());
    yield* sendParked("u3", "r3", [failed!]);
    assert.deepEqual(yield* parkedAfterSync(), {
      queued: "sent u1",
      started: "sent u2",
      failed: "sent u3",
    });
    // Cancelled while queued: it never reached the agent. A run stopped once begun, or one that failed,
    // did deliver its message, so those stay Sent.
    yield* run("r1", 1, "cancelled");
    yield* run("r2", 2, "cancelled", "2026-01-02T00:03:00.000Z");
    yield* run("r3", 3, "failed", "2026-01-02T00:05:00.000Z");
    assert.deepEqual(yield* parkedAfterSync(), {
      queued: "open -",
      started: "sent u2",
      failed: "sent u3",
    });
    // A later message carrying it marks it again.
    yield* run("r4", 4, "queued");
    yield* sendParked("u4", "r4", [queued!]);
    assert.strictEqual((yield* parkedAfterSync()).queued, "sent u4");
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("keeps an item Sent while another message carrying it still stands", () =>
  Effect.gen(function* () {
    yield* seed();
    const [twice] = yield* parkForAgent("twice");
    yield* run("r1", 1, "queued");
    yield* sendParked("u1", "r1", [twice!]);
    yield* run("r2", 2, "queued");
    yield* sendParked("u2", "r2", [twice!]);
    assert.strictEqual((yield* parkedAfterSync()).twice, "sent u1");
    yield* run("r1", 1, "cancelled");
    assert.strictEqual((yield* parkedAfterSync()).twice, "sent u2");
    yield* run("r2", 2, "cancelled");
    assert.strictEqual((yield* parkedAfterSync()).twice, "open -");
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("reopens a Sent item for good: the messages that carried it no longer mark it", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    const [item] = yield* parkForAgent("reopened");
    yield* run("r1", 1, "running", nextAt());
    yield* sendParked("u1", "r1", [item!]);
    yield* run("r2", 2, "queued");
    yield* sendParked("u2", "r2", [item!]);
    assert.strictEqual((yield* parkedAfterSync()).reopened, "sent u1");
    yield* decisions.updateParked({ threadId, id: item!, action: "reopen" });
    assert.strictEqual((yield* parkedAfterSync()).reopened, "open -");
    // Nor does a cancel of one sent before the Reopen change it.
    yield* run("r2", 2, "cancelled");
    assert.strictEqual((yield* parkedAfterSync()).reopened, "open -");
    yield* run("r3", 3, "queued");
    yield* sendParked("u3", "r3", [item!]);
    assert.strictEqual((yield* parkedAfterSync()).reopened, "sent u3");
    // A message sent before the Reopen does not keep it Sent once u3 is cancelled.
    yield* run("r3", 3, "cancelled");
    assert.strictEqual((yield* parkedAfterSync()).reopened, "open -");
  }).pipe(Effect.provide(withDecisions)),
);

// Sol's round-1 P2 (S1): the Reopen reads the messages, not what a sync has already seen.
it.effect("stays Open after Reopen when a message recorded before it is synced after it", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    const [item] = yield* parkForAgent("twice sent");
    // Two clients send it: the first message is synced, the second is recorded but not yet synced.
    yield* run("r1", 1, "running", nextAt());
    yield* sendParked("u1", "r1", [item!]);
    assert.strictEqual((yield* parkedAfterSync())["twice sent"], "sent u1");
    yield* run("r2", 2, "queued");
    yield* sendParked("u2", "r2", [item!]);
    yield* decisions.updateParked({ threadId, id: item!, action: "reopen" });
    assert.strictEqual((yield* parkedAfterSync())["twice sent"], "open -");
  }).pipe(Effect.provide(withDecisions)),
);

// Sol's round-1 P2 (S2): a pair once read is read again on every sync.
it.effect("marks an item Sent again when its chip is put back on the queued message", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* seed();
    const [item] = yield* parkForAgent("put back");
    yield* run("r1", 1, "queued");
    yield* sendParked("u1", "r1", [item!]);
    assert.strictEqual((yield* parkedAfterSync())["put back"], "sent u1");
    const saveText = (text: string) => sql`
      UPDATE orchestration_v2_projection_messages
      SET payload_json = json_set(payload_json, '$.text', ${text})
      WHERE message_id = 'u1'
    `;
    // One client saves the queued message without the chip, another saves it with the chip again.
    yield* saveText("Please do these:");
    assert.strictEqual((yield* parkedAfterSync())["put back"], "open -");
    yield* saveText(`Please do these: ${parkedChip(item!).reference}`);
    assert.strictEqual((yield* parkedAfterSync())["put back"], "sent u1");
  }).pipe(Effect.provide(withDecisions)),
);

// Sol's round-2 S2, ruled on in R1 (no creation boundary): Sent means a message carrying the item has
// reached or will reach the agent. A queued message given its chip back after a Reopen (a second client
// saving its earlier copy) will deliver it, so it marks the item Sent; only the messages carrying the
// chip at the Reopen are set aside.
it.effect("marks an item Sent by a queued message given its chip back after a Reopen", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    const [item] = yield* parkForAgent("stale save");
    yield* run("r1", 1, "running", nextAt());
    yield* sendParked("u1", "r1", [item!]);
    yield* run("r2", 2, "queued");
    yield* sendParked("u2", "r2", [item!]);
    const saveU2 = (text: string) => sql`
      UPDATE orchestration_v2_projection_messages
      SET payload_json = json_set(payload_json, '$.text', ${text})
      WHERE message_id = 'u2'
    `;
    // One client edits the chip out of u2; u1 keeps the item Sent until the Reopen sets it aside.
    yield* saveU2("Please do these:");
    assert.strictEqual((yield* parkedAfterSync())["stale save"], "sent u1");
    yield* decisions.updateParked({ threadId, id: item!, action: "reopen" });
    assert.strictEqual((yield* parkedAfterSync())["stale save"], "open -");
    // Another client saves its earlier copy of u2, chip and all: u2 will deliver the item.
    yield* saveU2(`Please do these: ${parkedChip(item!).reference}`);
    assert.strictEqual((yield* parkedAfterSync())["stale save"], "sent u2");
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("marks only what a message's text still references, of this thread", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* seed();
    const other = ThreadId.make("thread-other");
    yield* seed(null, other);
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* decisions.park({
      threadId: other,
      parkedBy: "user",
      items: [{ kind: "agent", text: "o" }],
    });
    const [deleted, edited] = yield* parkForAgent("deleted chip", "edited out");
    const [otherItem] = (yield* decisions.snapshot(other)).parked.map((item) => item.id);
    // Its chip was deleted from the text before the send: the record rode along, the words did not.
    yield* run("r1", 1, "running", nextAt());
    yield* sendParked("u1", "r1", [deleted!], false);
    // A chip pasted from another thread names that thread's item, not this one's.
    yield* sendParked("u2", "r1", [otherItem!], true, other);
    yield* run("r2", 2, "queued");
    yield* sendParked("u3", "r2", [edited!]);
    assert.deepEqual(yield* parkedAfterSync(), {
      "deleted chip": "open -",
      "edited out": "sent u3",
    });
    assert.deepEqual(
      (yield* decisions.snapshot(other)).parked.map((item) => item.state),
      ["open"],
    );
    // The queued message edited to drop the chip no longer carries it: back to Open.
    yield* sql`
      UPDATE orchestration_v2_projection_messages
      SET payload_json = json_set(payload_json, '$.text', 'Please do these:')
      WHERE message_id = 'u3'
    `;
    assert.strictEqual((yield* parkedAfterSync())["edited out"], "open -");
  }).pipe(Effect.provide(withDecisions)),
);

// Sol's round-2 P2 (S1): item ids are per database, so a chip copied on one machine and pasted in a
// thread on another can name an item id this thread has; the record's thread tells them apart.
it.effect("ignores a record naming another thread, though this thread has an item of its id", () =>
  Effect.gen(function* () {
    yield* seed();
    const [item] = yield* parkForAgent("same id");
    yield* run("r1", 1, "running", nextAt());
    yield* sendParked("u1", "r1", [item!], true, ThreadId.make("thread-on-another-machine"));
    assert.strictEqual((yield* parkedAfterSync())["same id"], "open -");
    yield* run("r2", 2, "running", nextAt());
    yield* sendParked("u2", "r2", [item!]);
    assert.strictEqual((yield* parkedAfterSync())["same id"], "sent u2");
  }).pipe(Effect.provide(withDecisions)),
);

// Rows in every table the sweep deletes from, for `id`: a question (and its revision), a finder line,
// a decision and a pin on message 'm', a parked item set aside on `m-<id>`, three artifacts and both
// watermarks.
const forkRows = Effect.fn("forkRows")(function* (id: ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO fork_thread_decision_questions (
      thread_id, label, label_number, text, source_message_id, asked_at, state
    ) VALUES (${id}, 'Q1', 1, 'Q1: x', 'm', '2026-01-01T00:00:00.000Z', 'open')
  `;
  yield* sql`
    INSERT INTO fork_thread_parked_items (
      thread_id, kind, text, state, parked_by, created_at, updated_at
    ) VALUES (${id}, 'todo', 'x', 'open', 'user', '2026-01-01T00:00:00.000Z',
      '2026-01-01T00:00:00.000Z')
  `;
  yield* sql`
    INSERT INTO fork_thread_parked_set_aside (thread_id, item_id, message_id)
    VALUES (${id}, 1, ${`m-${id}`})
  `;
  // A mention, a link the user added with their title, and a published row the user titled.
  yield* sql`
    INSERT INTO fork_thread_artifacts (
      thread_id, link_id, url, title, source, first_seen_at, updated_at
    ) VALUES
      (${id}, 'a', 'https://claude.ai/artifact/a', NULL, 'mention', 'x', 'x'),
      (${id}, 'b', 'https://claude.ai/artifact/b', 'Mine', 'manual', 'x', 'x'),
      (${id}, 'c', 'https://claude.ai/artifact/c', 'Named', 'tool', 'x', 'x')
  `;
  yield* sql`
    INSERT INTO fork_thread_artifact_sync (
      thread_id, after_message_created_at, after_message_id, after_item_updated_at,
      after_item_id
    ) VALUES (${id}, '', '', '', '')
  `;
  yield* sql`
    INSERT INTO fork_thread_pinned_messages (thread_id, message_id, pinned_at)
    VALUES (${id}, 'm', '2026-01-01T00:00:00.000Z')
  `;
  yield* sql`
    INSERT INTO fork_thread_decision_finder_lines (
      thread_id, message_id, line_number, label, line, state
    ) VALUES (${id}, 'm', 1, 'Q1', 'Q1: x', 'unread')
  `;
  yield* sql`
    INSERT INTO fork_thread_decided_without_asking (thread_id, message_id, ordinal, text, created_at)
    VALUES (${id}, 'm', 1, 'x', '2026-01-01T00:00:00.000Z')
  `;
  yield* sql`
    INSERT INTO fork_thread_decision_sync (thread_id, after_created_at, after_message_id)
    VALUES (${id}, '2026-01-01T00:00:00.000Z', 'm')
  `;
  yield* sql`
    INSERT INTO fork_thread_decision_question_revisions (
      thread_id, label, revision, asked_in, asked_at, text, pick, reason, one_way
    ) VALUES (${id}, 'Q1', 1, 'm', '2026-01-01T00:00:00.000Z', 'Q1: x', 'yes', 'x', 0)
  `;
});

// The ten tables' rows as `<table> <thread>`, sorted.
const forkRowsLeft = Effect.fn("forkRowsLeft")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly row: string }>`
    SELECT 'question ' || thread_id AS row FROM fork_thread_decision_questions
    UNION ALL SELECT 'decided ' || thread_id FROM fork_thread_decided_without_asking
    UNION ALL SELECT 'sync ' || thread_id FROM fork_thread_decision_sync
    UNION ALL SELECT 'finder ' || thread_id FROM fork_thread_decision_finder_lines
    UNION ALL SELECT 'revision ' || thread_id FROM fork_thread_decision_question_revisions
    UNION ALL SELECT 'parked ' || thread_id FROM fork_thread_parked_items
    UNION ALL SELECT 'set-aside ' || thread_id FROM fork_thread_parked_set_aside
    UNION ALL SELECT 'artifact ' || thread_id || ' ' || link_id FROM fork_thread_artifacts
    UNION ALL SELECT 'artifact-sync ' || thread_id FROM fork_thread_artifact_sync
    UNION ALL SELECT 'pin ' || thread_id FROM fork_thread_pinned_messages
    ORDER BY row
  `;
  return rows.map(({ row }) => row);
});

it.effect("sweeps deleted threads' rows at start, keeping user-made rows of missing ones", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // Deleted 29 days before the start: an import: thread would keep its rows (next test); this one
    // is not one, so they go.
    yield* TestClock.setTime(Date.UTC(2026, 1, 1));
    const deleted = ThreadId.make("thread-deleted");
    yield* seed("2026-01-03T00:00:00.000Z", deleted);
    yield* seed();
    for (const id of [deleted, ThreadId.make("thread-missing"), threadId]) {
      yield* forkRows(id);
    }
    yield* Effect.provide(
      Effect.void,
      ThreadDecisions.layer.pipe(Layer.provide(judgeLayer(offline))),
    );
    const questions = yield* sql<{ readonly threadId: string }>`
      SELECT thread_id AS "threadId" FROM fork_thread_decision_questions
    `;
    assert.deepEqual(questions, [{ threadId }]);
    // The finder's lines are derived from replies, as the questions are: a missing thread's go too.
    const finderLines = yield* sql<{ readonly threadId: string }>`
      SELECT thread_id AS "threadId" FROM fork_thread_decision_finder_lines
    `;
    assert.deepEqual(finderLines, [{ threadId }]);
    const parked = yield* sql<{ readonly threadId: string }>`
      SELECT thread_id AS "threadId" FROM fork_thread_parked_items ORDER BY id
    `;
    assert.deepEqual(parked, [{ threadId: "thread-missing" }, { threadId }]);
    const sends = yield* sql<{ readonly threadId: string }>`
      SELECT thread_id AS "threadId" FROM fork_thread_parked_set_aside ORDER BY thread_id
    `;
    assert.deepEqual(sends, [{ threadId }, { threadId: "thread-missing" }]);
    const artifacts = yield* sql<{ readonly row: string }>`
      SELECT thread_id || ' ' || link_id || ' ' || source || ' ' || COALESCE(title, '-') AS row
      FROM fork_thread_artifacts ORDER BY thread_id, link_id
    `;
    assert.deepEqual(
      artifacts.map(({ row }) => row),
      [
        "thread-decisions a mention -",
        "thread-decisions b manual Mine",
        "thread-decisions c tool Named",
        "thread-missing a mention -",
        "thread-missing b manual Mine",
        "thread-missing c tool Named",
      ],
    );
    const artifactSync = yield* sql<{ readonly threadId: string }>`
      SELECT thread_id AS "threadId" FROM fork_thread_artifact_sync ORDER BY thread_id
    `;
    assert.deepEqual(artifactSync, [{ threadId }, { threadId: "thread-missing" }]);
    const pinned = yield* sql<{ readonly threadId: string }>`
      SELECT thread_id AS "threadId" FROM fork_thread_pinned_messages ORDER BY thread_id
    `;
    assert.deepEqual(pinned, [{ threadId }, { threadId: "thread-missing" }]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

// A re-import brings an import: thread back under its id (AgentSessionImporter), so its rows wait 30 days.
it.effect(
  "keeps a deleted import: thread's rows for 30 days after its delete, then sweeps them",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.UTC(2026, 1, 1));
      const recent = ThreadId.make("import:codex:recent");
      const old = ThreadId.make("import:codex:old");
      yield* seed("2026-01-02T00:00:00.001Z", recent);
      yield* seed("2026-01-02T00:00:00.000Z", old);
      yield* forkRows(recent);
      yield* forkRows(old);
      yield* sweepDeletedThreads;
      assert.deepEqual(yield* forkRowsLeft(), [
        "artifact import:codex:recent a",
        "artifact import:codex:recent b",
        "artifact import:codex:recent c",
        "artifact-sync import:codex:recent",
        "decided import:codex:recent",
        "finder import:codex:recent",
        "parked import:codex:recent",
        "pin import:codex:recent",
        "question import:codex:recent",
        "revision import:codex:recent",
        "set-aside import:codex:recent",
        "sync import:codex:recent",
      ]);
      yield* TestClock.adjust("1 millis");
      yield* sweepDeletedThreads;
      assert.deepEqual(yield* forkRowsLeft(), []);
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect(
  "a re-imported thread shows the rows its delete kept, but not a pin of a lost message",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.setTime(Date.UTC(2026, 1, 1));
      const imported = ThreadId.make("import:claudeAgent:session");
      yield* seed("2026-01-20T00:00:00.000Z", imported);
      yield* forkRows(imported);
      // Message 'm' comes back with the transcript; a message of T3's own run had a random id, which
      // the re-import replaces with the transcript's index, so a pin of it finds no message.
      yield* sql`
      INSERT INTO orchestration_v2_projection_messages (
        message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json
      ) VALUES ('m', ${imported}, NULL, NULL, 'assistant', 0, '2026-01-01T00:00:00.000Z',
        '2026-01-01T00:00:00.000Z', ${JSON.stringify({ text: "Pinned", createdBy: "agent" })})
    `;
      yield* sql`
      INSERT INTO fork_thread_pinned_messages (thread_id, message_id, pinned_at)
      VALUES (${imported}, 'message:t3-run', '2026-01-01T00:00:00.000Z')
    `;
      yield* Effect.gen(function* () {
        const decisions = yield* ThreadDecisions.ThreadDecisions;
        // The re-import's thread.created projects deletedAt: null over the tombstone (ProjectionStore).
        yield* sql`
        UPDATE orchestration_v2_projection_threads SET deleted_at = NULL WHERE thread_id = ${imported}
      `;
        const snapshot = yield* decisions.snapshot(imported);
        assert.deepEqual(
          {
            questions: snapshot.questions.map((q) => q.label),
            decided: snapshot.decidedWithoutAsking.map((item) => item.text),
            parked: snapshot.parked.map((item) => item.text),
            artifacts: snapshot.artifacts.map((artifact) => artifact.id),
            pinned: snapshot.pinned.map((pin) => pin.messageId),
          },
          {
            questions: ["Q1"],
            decided: ["x"],
            parked: ["x"],
            artifacts: ["a", "b", "c"],
            pinned: ["m"],
          },
        );
      }).pipe(Effect.provide(ThreadDecisions.layer.pipe(Layer.provide(judgeLayer(offline)))));
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

// A card read before any message leaves an empty message watermark, which names no message but marks
// no restore (reimportedThread.test.ts): nothing is skipped.
it.effect("a watermark only a card set reads every message after it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* sql`
      INSERT INTO fork_thread_decision_sync (
        thread_id, after_created_at, after_message_id, after_item_updated_at, after_item_id
      ) VALUES (${threadId}, '', '', '2026-01-01T00:00:00.000Z', 'card')
    `;
    yield* message("a1", null, "assistant", "Q3, index name: Keep it? My pick is yes: it is read.");
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* states(), { Q3: "open" });
  }).pipe(Effect.provide(withDecisions)),
);

const eventAt = DateTime.makeUnsafe("2026-01-02T00:00:00.000Z");
const stored = (event: OrchestrationV2StoredEvent["event"]): OrchestrationV2StoredEvent => ({
  sequence: 1,
  commandId: null,
  event,
});
const messageEvent = (id: string, role: "user" | "assistant", streaming: boolean) =>
  stored({
    id: EventId.make(id),
    type: "message.updated",
    threadId: ThreadId.make(id),
    occurredAt: eventAt,
    payload: {
      id: MessageId.make(id),
      threadId: ThreadId.make(id),
      runId: null,
      nodeId: null,
      role,
      text: "Q1: yes",
      attachments: [],
      streaming,
      createdBy: "user",
      creationSource: "web",
      createdAt: eventAt,
      updatedAt: eventAt,
    },
  });
const runEvent = (id: string, status: OrchestrationV2Run["status"]) =>
  stored({
    id: EventId.make(id),
    type: "run.updated",
    threadId: ThreadId.make(id),
    occurredAt: eventAt,
    payload: {
      id: RunId.make(id),
      threadId: ThreadId.make(id),
      ordinal: 1,
      providerInstanceId: ProviderInstanceId.make("codex"),
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.1-codex" },
      providerThreadId: null,
      userMessageId: MessageId.make(id),
      rootNodeId: null,
      activeAttemptId: null,
      status,
      requestedAt: eventAt,
      startedAt: eventAt,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    },
  });

// The listener over these events, with `sync` standing in for the service's.
const listen = (
  events: ReadonlyArray<OrchestrationV2StoredEvent>,
  sync: (id: ThreadId) => Effect.Effect<boolean>,
) =>
  Layer.build(
    ThreadDecisions.layerListener.pipe(
      Layer.provide(Layer.mock(ThreadDecisions.ThreadDecisions)({ sync })),
      Layer.provide(
        Layer.mock(EventSink.EventSinkV2)({
          latestSequence: () => Effect.succeed(0),
          stream: (input) =>
            Stream.fromIterable(events.filter((e) => e.event.type === input?.eventType)),
        }),
      ),
    ),
  );

it.effect("syncs a thread when a message finishes or its run ends", () => {
  const events = [
    messageEvent("user-streaming", "user", true),
    messageEvent("assistant-streaming", "assistant", true),
    messageEvent("assistant-done", "assistant", false),
    messageEvent("user-done", "user", false),
    runEvent("run-running", "running"),
    runEvent("run-waiting", "waiting"),
    runEvent("run-completed", "completed"),
  ];

  return Effect.gen(function* () {
    const synced = yield* Queue.unbounded<ThreadId>();
    yield* listen(events, (id) => Queue.offer(synced, id).pipe(Effect.as(true)));
    // Each stream is read in order, so its last syncing event comes after the ones it skips.
    const seen: string[] = [];
    while (!seen.includes("user-done") || !seen.includes("run-completed")) {
      seen.push(yield* Queue.take(synced));
    }
    // A reply can finish streaming after its run already reads as ended, so the finished assistant
    // message syncs too; a message still streaming never does.
    assert.sameMembers(seen, ["assistant-done", "user-done", "run-waiting", "run-completed"]);
  }).pipe(Effect.scoped);
});

// A judged sync can take seconds: other threads sync beside it, at most four at once.
it.effect("syncs at most four threads at once", () =>
  Effect.gen(function* () {
    const started = yield* Queue.unbounded<ThreadId>();
    const gate = yield* Deferred.make<void>();
    let running = 0;
    let most = 0;
    const events = [1, 2, 3, 4, 5, 6].map((n) => runEvent(`thread-${n}`, "completed"));
    yield* listen(events, (id) =>
      Effect.sync(() => {
        running += 1;
        most = Math.max(most, running);
      }).pipe(
        Effect.andThen(Queue.offer(started, id)),
        Effect.andThen(Deferred.await(gate)),
        Effect.ensuring(Effect.sync(() => (running -= 1))),
        Effect.as(true),
      ),
    );
    for (const _ of [1, 2, 3, 4]) yield* Queue.take(started);
    // The fifth waits for a slot, however long the four take: let every other fiber run first.
    for (let turn = 0; turn < 100; turn += 1) yield* Effect.yieldNow;
    assert.strictEqual(yield* Queue.size(started), 0);
    yield* Deferred.succeed(gate, undefined);
    for (const _ of [5, 6]) yield* Queue.take(started);
    assert.strictEqual(most, 4);
  }).pipe(Effect.scoped),
);

// An AskUserQuestion card as the orchestrator projects it once answered; `answers` null is a card
// resolved without answers. Ids default to the question text, as Claude's cards use.
const card = Effect.fn("card")(function* (
  itemId: string,
  runId: string,
  questions: ReadonlyArray<{ readonly id?: string; readonly question: string }>,
  answers: Record<string, unknown> | null,
  status = "completed",
) {
  const sql = yield* SqlClient.SqlClient;
  const at = nextAt();
  const requestId = `request-${itemId}`;
  const payload = {
    id: itemId,
    threadId,
    runId,
    type: "user_input_request",
    requestId,
    status,
    updatedAt: at,
    questions: questions.map((q) => ({
      id: q.id ?? q.question,
      header: q.question.slice(0, 3),
      question: q.question,
      options: [],
      multiSelect: false,
    })),
    ...(answers === null
      ? {}
      : { questionAnswer: { requestId, answers, attachmentsByQuestionId: {} } }),
  };
  yield* sql`
    INSERT INTO orchestration_v2_projection_turn_items (
      turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json
    ) VALUES (${itemId}, ${threadId}, ${runId}, 1, 'user_input_request', ${status}, ${at},
      ${JSON.stringify(payload)})
    ON CONFLICT (turn_item_id) DO UPDATE SET
      status = excluded.status, updated_at = excluded.updated_at,
      payload_json = excluded.payload_json
  `;
  return at;
});

const asks = (...labels: ReadonlyArray<string>) =>
  labels.map((label) => `${label}, key words: Settle ${label}? My pick is yes: why.`).join("\n");

const answers = Effect.fn("answers")(function* () {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  const snapshot = yield* decisions.snapshot(threadId);
  return Object.fromEntries(
    snapshot.questions.map((q) => [q.label, [q.state, q.answerText, q.answerMessageId]]),
  );
});

it.effect("closes questions answered on AskUserQuestion cards, each card once", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", asks("Q1", "Q2", "Q3", "Q4", "Q5", "Q6"));
    assert.isTrue(yield* decisions.sync(threadId));

    yield* run("r2", 2, "completed");
    // A selection that doubts or asks still answers the label its card names; only a drop drops it.
    yield* card("c8", "r2", [{ question: "Q5: Ship it?" }], {
      "Q5: Ship it?": "Wait (is CI green?)",
    });
    yield* card("c9", "r2", [{ question: "Q6: Tag it?" }], { "Q6: Tag it?": "Not a decision" });
    const shipped = yield* card("c1", "r2", [{ question: "Q1: Ship it now?" }], {
      "Q1: Ship it now?": "Yes, ship",
    });
    // Older cards key answers by the question's text, not its id.
    yield* card("c2", "r2", [{ id: "q-legacy", question: "Q4 Keep the old card?" }], {
      "Q4 Keep the old card?": ["Keep", " Note it "],
    });
    // Resolved without answers, an empty answer, an unusable one, and a card never answered.
    yield* card("c3", "r2", [{ question: "Q2: Update docs?" }], null);
    yield* card("c4", "r2", [{ question: "Q2: Update docs?" }], { "Q2: Update docs?": "" });
    yield* card("c5", "r2", [{ question: "Q3: Rename?" }], { "Q3: Rename?": [" "] });
    yield* card("c6", "r2", [{ question: "Q3: Rename?" }], { "Q3: Rename?": { label: "x" } });
    yield* card(
      "c7",
      "r2",
      [{ question: "Q2: Update docs?" }],
      { "Q2: Update docs?": "Yes" },
      "cancelled",
    );
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* answers(), {
      Q1: ["answered", "Q1: Yes, ship", null],
      Q2: ["open", null, null],
      Q3: ["open", null, null],
      Q4: ["answered", "Q4: Keep, Note it", null],
      Q5: ["answered", "Q5: Wait (is CI green?)", null],
      Q6: ["dropped", "Q6: Not a decision", null],
    });
    assert.strictEqual((yield* question("Q1"))?.resolvedAt, shipped);
    // Every card is read once: nothing left to change.
    assert.isFalse(yield* decisions.sync(threadId));
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "gathers a question asked in parts, in the card's order, only when every part is answered",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("a1", "r1", "assistant", asks("Q28", "Q29"));
      yield* decisions.sync(threadId);
      yield* run("r2", 2, "completed");
      const parts = (label: string) =>
        [1, 2, 3].map((n) => ({ question: `${label} (${n} of 3), part ${n}: which picks?` }));
      yield* card("c1", "r2", [...parts("Q28"), ...parts("Q29")], {
        // Answers listed out of order; the reply follows the card's questions.
        [`Q28 (3 of 3), part 3: which picks?`]: "Fable alone",
        [`Q28 (1 of 3), part 1: which picks?`]: ["Artifacts design", "Evals owed"],
        [`Q28 (2 of 3), part 2: which picks?`]: ["No core folder"],
        [`Q29 (1 of 3), part 1: which picks?`]: "One",
        [`Q29 (3 of 3), part 3: which picks?`]: "Three",
      });
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(yield* answers(), {
        Q28: ["answered", "Q28: Artifacts design, Evals owed; No core folder; Fable alone", null],
        Q29: ["open", null, null],
      });
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("reads a card's answer as the reply it stands for, for that question alone", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", asks("Q27", "Q28", "Q30", "Q31"));
    yield* decisions.sync(threadId);
    yield* run("r2", 2, "completed");
    yield* card(
      "c1",
      "r2",
      [{ question: "Q28: Which?" }, { question: "Q30: Which?" }, { question: "Q31: Which?" }],
      {
        "Q28: Which?": "Same as Q27",
        "Q30: Which?": "Not a decision",
        "Q31: Which?": "Go with your picks",
      },
    );
    assert.isTrue(yield* decisions.sync(threadId));
    // Q27, named in an option and swept by "your picks", stays open.
    assert.deepEqual(yield* answers(), {
      Q27: ["open", null, null],
      Q28: ["answered", "Q28: Same as Q27", null],
      Q30: ["dropped", "Q30: Not a decision", null],
      Q31: ["answered", "Q31: Go with your picks", null],
    });
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("leaves a question asked again after the card, or reopened by hand, open", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", asks("Q5", "Q6"));
    yield* decisions.sync(threadId);
    yield* run("r2", 2, "completed");
    yield* card("c1", "r2", [{ question: "Q5: Go?" }, { question: "Q6: Go?" }], {
      "Q5: Go?": "Yes",
      "Q6: Go?": "Yes",
    });
    yield* run("r3", 3, "completed");
    yield* message(
      "a2",
      "r3",
      "assistant",
      "Q5, key words: Settle Q5 again? My pick is no: changed.",
    );
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* answers(), {
      Q5: ["open", null, null],
      Q6: ["answered", "Q6: Yes", null],
    });
    assert.strictEqual((yield* question("Q5"))?.sourceMessageId, "a2");

    yield* decisions.reopen(yield* target("Q6"));
    assert.isFalse(yield* decisions.sync(threadId));
    assert.deepEqual((yield* answers()).Q6, ["open", null, null]);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("waits to read a card answered while its run still runs", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", asks("Q8"));
    yield* decisions.sync(threadId);
    yield* run("r2", 2, "running");
    yield* message("u1", "r2", "user", "Keep going.");
    // The running reply asks Q8 again before the card answers it; read first, it would reopen Q8.
    yield* message("a2", "r2", "assistant", "Q8, key words: Ship it now? My pick is yes: ready.");
    yield* card("c1", "r2", [{ question: "Q8: Ship it now?" }], { "Q8: Ship it now?": "Ship" });
    // u1 is read, which publishes while Q8 is open (the composer's hold ends there); the card waits.
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual((yield* answers()).Q8, ["open", null, null]);

    yield* run("r2", 2, "waiting");
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual((yield* answers()).Q8, ["answered", "Q8: Ship", null]);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("leaves a question its message-mode answer already closed to that message", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", asks("Q9"));
    yield* decisions.sync(threadId);
    yield* run("r2", 2, "completed");
    yield* card("c1", "r2", [{ question: "Q9: Ship?" }], { "Q9: Ship?": "Yes" });
    // The orchestrator sends a message-mode card's answers on as a user message.
    yield* message("async-answer:request-c1", "r2", "user", "Q9: Ship?\nYes", {
      creationSource: "server",
    });
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual((yield* answers()).Q9, [
      "answered",
      "Q9: Ship?\nYes",
      "async-answer:request-c1",
    ]);
    // Its first line asks ("Q9: Ship?"), so the rules read no explicit answer in it: the judge closes Q9
    // from the message, and the card, read after it, leaves Q9 as it is.
  }).pipe(Effect.provide(decisionsWith(() => Effect.succeed(verdict(["Q9"]))))),
);

// What the judge was asked: the message, and the open questions' labels, read back from its prompt.
const said = (prompt: string) => /Person's message:\n<<<\n([\s\S]*)\n>>>/.exec(prompt)?.[1];
const openIn = (prompt: string) =>
  [...(prompt.split("Open questions:\n")[1]?.split("\n\n")[0] ?? "").matchAll(/^(Q\d+)[,:]/gm)].map(
    (match) => match[1],
  );
// The decision judge's log lines, as [level, first message part], while `effect` ran.
const judgeLogs = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const logs: Array<readonly [string, string]> = [];
    const logger = Logger.make(({ logLevel, message }) => {
      const [first] = Array.isArray(message) ? message : [message];
      if (String(first).startsWith("Decision judge")) logs.push([logLevel, String(first)]);
    });
    const result = yield* effect.pipe(
      Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
    );
    return [result, logs] as const;
  });

const verdict = (answered: ReadonlyArray<string>, dropped: ReadonlyArray<string> = []) =>
  JSON.stringify({ answered, dropped });

it.effect("closes what the judge reads in a bare yes right after the question block", () => {
  const prompts: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    assert.isTrue(yield* decisions.sync(threadId));
    yield* run("r2", 2, "completed");
    yield* message("u1", "r2", "user", "yes");
    const [changed, logs] = yield* judgeLogs(decisions.sync(threadId));
    assert.isTrue(changed);
    assert.deepEqual(yield* answers(), {
      Q4: ["answered", "yes", "u1"],
      Q5: ["answered", "yes", "u1"],
    });
    assert.deepEqual(logs, [["Info", "Decision judge read a message"]]);
    // The judge read the reply the message follows: a bare yes assents to its block only.
    assert.deepEqual(prompts.map(said), ["yes"]);
    assert.include(prompts[0], "The assistant's last reply:\n<<<\nMigrated.");
    // Text generators enforce no schema, so the prompt spells out the envelope their reply is read as.
    assert.isTrue(
      prompts[0]?.endsWith(
        '\n\nReply with exactly {"transcription":"<that JSON object, as a string>"}, nothing else.',
      ),
    );
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.sync(() => {
          prompts.push(prompt);
          return verdict(["Q4", "Q5"]);
        }),
      ),
    ),
  );
});

it.effect("closes the label a mixed message names and the question its words answer", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message(
      "a1",
      "r1",
      "assistant",
      [
        "Q4, follow continuation: Resume? My pick is yes: it stopped cleanly.",
        "Q5, merge branch: Merge it? My pick is yes: CI is green.",
        "Q6, table name: Rename it? My pick is no: nothing reads it.",
      ].join("\n"),
    );
    assert.isTrue(yield* decisions.sync(threadId));
    yield* run("r2", 2, "completed");
    yield* message("u1", "r2", "user", "Q4: yes, and merge it");
    assert.isTrue(yield* decisions.sync(threadId));
    // The rules read only the label: Q4 alone. The judge's reading decides.
    assert.deepEqual(yield* states(), { Q4: "answered", Q5: "answered", Q6: "open" });
  }).pipe(Effect.provide(decisionsWith(() => Effect.succeed(verdict(["Q4", "Q5"]))))),
);

// Two messages after REPLY, synced by `drive`: "yes" closes nothing by the rules, "Q4: yes" closes Q4.
const fallsBack = <E, R>(
  drive: (
    sync: Effect.Effect<boolean, ThreadDecisionsError>,
  ) => Effect.Effect<boolean, E | ThreadDecisionsError, R>,
) =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    assert.isTrue(yield* decisions.sync(threadId));
    yield* run("r2", 2, "completed");
    yield* message("u1", "r2", "user", "yes");
    yield* message("u2", "r2", "user", "Q4: yes");
    const [changed, logs] = yield* judgeLogs(drive(decisions.sync(threadId)));
    assert.isTrue(changed);
    assert.deepEqual(yield* answers(), {
      Q4: ["answered", "Q4: yes", "u2"],
      Q5: ["open", null, null],
    });
    // A fallback is a warning: the rules read in the model's place.
    const fallback = ["Warn", "Decision judge gave no usable verdict; the rules decide"] as const;
    assert.deepEqual(logs, [fallback, fallback]);
  });

it.effect.each([
  { failure: "fails", answer: offline },
  { failure: "answers in prose", answer: () => Effect.succeed("Q4 is answered.") },
  {
    failure: "answers JSON of another shape",
    answer: () => Effect.succeed('{"closed":["Q4","Q5"]}'),
  },
])("falls back to the rules when the judge $failure", ({ answer }) =>
  fallsBack((sync) => sync).pipe(Effect.provide(decisionsWith(answer))),
);

it.effect("falls back to the rules when the judge does not answer within 20 s", () =>
  Effect.gen(function* () {
    const asked = yield* Queue.unbounded<void>();
    yield* fallsBack((sync) =>
      Effect.gen(function* () {
        const syncing = yield* Effect.forkChild(sync);
        // Each message waits on the judge in turn; past 20 s the rules decide.
        yield* Queue.take(asked);
        yield* TestClock.adjust("20 seconds");
        yield* Queue.take(asked);
        yield* TestClock.adjust("20 seconds");
        return yield* Fiber.join(syncing);
      }),
    ).pipe(
      Effect.provide(
        decisionsWith(() => Queue.offer(asked, undefined).pipe(Effect.andThen(Effect.never))),
      ),
    );
  }),
);

it.effect(
  "keeps only what the judge may close: a pick taken as a whole spares older questions",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("a1", "r1", "assistant", asks("Q1"));
      yield* run("r2", 2, "completed");
      yield* message("a2", "r2", "assistant", asks("Q4", "Q5"));
      yield* run("r3", 3, "completed");
      yield* message("u1", "r3", "user", "go with your picks");
      assert.isTrue(yield* decisions.sync(threadId));
      // scopeVerdict drops Q1: asked earlier, and neither the message nor the last reply names it.
      assert.deepEqual(yield* states(), { Q1: "open", Q4: "answered", Q5: "answered" });
    }).pipe(Effect.provide(decisionsWith(() => Effect.succeed(verdict(["Q1", "Q4", "Q5"]))))),
);

it.effect("asks the judge nothing for card answers, nor while no question is open", () => {
  const prompts: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("u1", "r1", "user", "Migrate it.");
    yield* message("a1", "r1", "assistant", asks("Q8"));
    assert.isTrue(yield* decisions.sync(threadId));
    yield* run("r2", 2, "completed");
    yield* card("c1", "r2", [{ question: "Q8: Ship?" }], { "Q8: Ship?": "Ship" });
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* answers(), { Q8: ["answered", "Q8: Ship", null] });
    assert.deepEqual(prompts, []);
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.sync(() => {
          prompts.push(prompt);
          return verdict(["Q8"]);
        }),
      ),
    ),
  );
});

it.effect("judges each message against the questions open when it was sent", () => {
  const prompts: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", asks("Q4", "Q5"));
    assert.isTrue(yield* decisions.sync(threadId));
    yield* run("r2", 2, "completed");
    yield* message("u1", "r2", "user", "yes to the first");
    yield* message("a2", "r2", "assistant", asks("Q6"));
    yield* run("r3", 3, "completed");
    yield* message("u2", "r3", "user", "Q5 and Q6: yes");
    // One sync reads the next three: u2's judge sees Q4 closed by u1 and Q6 asked after it.
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(prompts.map(openIn), [
      ["Q4", "Q5"],
      ["Q5", "Q6"],
    ]);
    assert.deepEqual(yield* answers(), {
      Q4: ["answered", "yes to the first", "u1"],
      Q5: ["answered", "Q5 and Q6: yes", "u2"],
      // Each question's own part: Q5's answer covers Q6 too.
      Q6: ["answered", "Q6: yes", "u2"],
    });
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.sync(() => {
          prompts.push(prompt);
          return said(prompt) === "yes to the first" ? verdict(["Q4"]) : verdict(["Q5", "Q6"]);
        }),
      ),
    ),
  );
});

it.effect("shows a subscriber the current rows while its backlog is judged", () =>
  Effect.gen(function* () {
    const asked = yield* Queue.unbounded<void>();
    const answer = yield* Deferred.make<string>();
    yield* Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("a1", "r1", "assistant", REPLY);
      assert.isTrue(yield* decisions.sync(threadId));
      // Sent while no client watched: the subscriber's backfill judges it.
      yield* run("r2", 2, "completed");
      yield* message("u1", "r2", "user", "yes");
      const snapshots = yield* Queue.unbounded<Record<string, string>>();
      yield* decisions.subscribe(threadId).pipe(
        Stream.runForEach((snapshot) =>
          Queue.offer(
            snapshots,
            Object.fromEntries(snapshot.questions.map((q) => [q.label, q.state])),
          ),
        ),
        Effect.forkScoped,
      );
      // The judge is still thinking, and the panel already has the rows.
      yield* Queue.take(asked);
      assert.deepEqual(yield* Queue.take(snapshots), { Q4: "open", Q5: "open" });
      yield* Deferred.succeed(answer, verdict(["Q4", "Q5"]));
      assert.deepEqual(yield* Queue.take(snapshots), { Q4: "answered", Q5: "answered" });
    }).pipe(
      Effect.provide(
        decisionsWith(() =>
          Queue.offer(asked, undefined).pipe(Effect.andThen(Deferred.await(answer))),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);

// Sol round 3, S6: the parked pass publishes on its own commit, so a Sent shows while the judge still
// reads the message that carried it (a judge that fails or never answers cannot hold it back).
it.effect("publishes a Sent at once, while the judge still reads the message carrying it", () =>
  Effect.gen(function* () {
    const asked = yield* Queue.unbounded<void>();
    const answer = yield* Deferred.make<string>();
    yield* Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("a1", "r1", "assistant", REPLY);
      assert.isTrue(yield* decisions.sync(threadId));
      const [shipIt] = yield* parkForAgent("ship it");
      const shipItStates = yield* Queue.unbounded<string | undefined>();
      yield* decisions.subscribe(threadId).pipe(
        Stream.runForEach((snapshot) => Queue.offer(shipItStates, snapshot.parked[0]?.state)),
        Effect.forkScoped,
      );
      assert.strictEqual(yield* Queue.take(shipItStates), "open");
      // With Q4 and Q5 open, the judge reads this message; it is still thinking when Sent publishes.
      yield* run("r2", 2, "running", nextAt());
      yield* sendParked("u1", "r2", [shipIt!]);
      yield* decisions.sync(threadId).pipe(Effect.forkScoped);
      yield* Queue.take(asked);
      assert.strictEqual(yield* Queue.take(shipItStates), "sent");
      yield* Deferred.succeed(answer, verdict([]));
    }).pipe(
      Effect.provide(
        decisionsWith(() =>
          Queue.offer(asked, undefined).pipe(Effect.andThen(Deferred.await(answer))),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);

// A compaction pass can sweep a thread deleted while its sync waits on the judge; the sync must not
// write the swept rows back.
it.effect("a sync read before its thread was deleted writes nothing once the sweep ran", () =>
  Effect.gen(function* () {
    const asked = yield* Queue.unbounded<void>();
    const answer = yield* Deferred.make<string>();
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("a1", "r1", "assistant", REPLY);
      assert.isTrue(yield* decisions.sync(threadId));
      // A judged answer, then a reply asking Q6: the rows the sync writes after the judge answers.
      yield* run("r2", 2, "completed");
      yield* message("u1", "r2", "user", "yes");
      yield* message("a2", "r2", "assistant", "Q6, next step: Ship it? My pick is yes: it passed.");
      const synced = yield* decisions.sync(threadId).pipe(Effect.forkScoped);
      yield* Queue.take(asked);
      yield* sql`
        UPDATE orchestration_v2_projection_threads SET deleted_at = '2026-01-05T00:00:00.000Z'
        WHERE thread_id = ${threadId}
      `;
      yield* sweepDeletedThreads;
      yield* Deferred.succeed(answer, verdict(["Q4", "Q5"]));
      yield* Fiber.join(synced);
      const rows = yield* sql<{ readonly row: string }>`
        SELECT 'question ' || label AS row FROM fork_thread_decision_questions
        WHERE thread_id = ${threadId}
        UNION ALL SELECT 'watermark' FROM fork_thread_decision_sync WHERE thread_id = ${threadId}
      `;
      assert.deepEqual(rows, []);
    }).pipe(
      Effect.provide(
        decisionsWith(() =>
          Queue.offer(asked, undefined).pipe(Effect.andThen(Deferred.await(answer))),
        ),
      ),
    );
  }).pipe(Effect.scoped),
);

// The judge took over at `at`: as if fork migration 005's first start ran then.
const judgeFrom = Effect.fn("judgeFrom")(function* (at: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE fork_decision_judge_cutoff SET judged_from = ${at}`;
});

it.effect(
  "reads messages sent before the judge took over by the rules alone, later ones judged",
  () => {
    const prompts: string[] = [];
    return Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("a1", "r1", "assistant", REPLY);
      assert.isTrue(yield* decisions.sync(threadId));
      yield* run("r2", 2, "completed");
      // The judge would close Q4 and Q5 on this bare yes; the rules close nothing on it.
      yield* message("u1", "r2", "user", "yes");
      yield* message("u2", "r2", "user", "Q4: yes");
      yield* judgeFrom(nextAt());
      yield* message("u3", "r2", "user", "yes");
      const [changed, logs] = yield* judgeLogs(decisions.sync(threadId));
      assert.isTrue(changed);
      // One call, for u3 alone, which finds Q4 already closed by u2's label.
      assert.deepEqual(prompts.map(said), ["yes"]);
      assert.deepEqual(prompts.map(openIn), [["Q5"]]);
      assert.deepEqual(logs, [["Info", "Decision judge read a message"]]);
      assert.deepEqual(yield* answers(), {
        Q4: ["answered", "Q4: yes", "u2"],
        Q5: ["answered", "yes", "u3"],
      });
    }).pipe(
      Effect.provide(
        decisionsWith((prompt) =>
          Effect.sync(() => {
            prompts.push(prompt);
            return verdict(["Q4", "Q5"]);
          }),
        ),
      ),
    );
  },
);

it.effect(
  "asks the judge nothing for a never-read thread's backlog from before it took over",
  () => {
    const prompts: string[] = [];
    return Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("a1", "r1", "assistant", REPLY);
      yield* run("r2", 2, "completed");
      yield* message("u1", "r2", "user", "yes");
      yield* message("u2", "r2", "user", "go with 2");
      yield* message("a2", "r2", "assistant", asks("Q6", "Q7"));
      yield* run("r3", 3, "completed");
      yield* message("u3", "r3", "user", "Q6: not a decision");
      yield* message("u4", "r3", "user", "merge it");
      yield* judgeFrom(nextAt());
      const snapshots = yield* Queue.unbounded<Record<string, string>>();
      const [, logs] = yield* judgeLogs(
        Effect.gen(function* () {
          yield* decisions.subscribe(threadId).pipe(
            Stream.runForEach((snapshot) =>
              Queue.offer(
                snapshots,
                Object.fromEntries(snapshot.questions.map((q) => [q.label, q.state])),
              ),
            ),
            Effect.forkScoped,
          );
          // Nothing read yet, then the whole backlog, read by the rules with no model in between.
          assert.deepEqual(yield* Queue.take(snapshots), {});
          assert.deepEqual(yield* Queue.take(snapshots), {
            Q4: "open",
            Q5: "open",
            Q6: "dropped",
            Q7: "open",
          });
        }),
      );
      assert.deepEqual(logs, []);
      assert.deepEqual(prompts, []);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        decisionsWith((prompt) =>
          Effect.sync(() => {
            prompts.push(prompt);
            return verdict(["Q4", "Q5", "Q6", "Q7"]);
          }),
        ),
      ),
    );
  },
);

// Records each prompt the judge is given; its verdict closes Q4 and Q5.
const recording = (prompts: string[]) =>
  decisionsWith((prompt) =>
    Effect.sync(() => {
      prompts.push(prompt);
      return verdict(["Q4", "Q5"]);
    }),
  );

it.effect("judges a new thread's answers: its first pass runs before any question", () => {
  const prompts: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "running");
    // The listener syncs on the person's first message; no question is open yet.
    yield* message("u0", "r1", "user", "Migrate it.");
    yield* decisions.sync(threadId);
    yield* message("a1", "r1", "assistant", REPLY);
    yield* run("r1", 1, "completed");
    assert.isTrue(yield* decisions.sync(threadId));
    yield* run("r2", 2, "completed");
    yield* message("u1", "r2", "user", "yes");
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(prompts.map(said), ["yes"]);
    assert.deepEqual(yield* states(), { Q4: "answered", Q5: "answered" });
  }).pipe(Effect.provide(recording(prompts)));
});

it.effect(
  "asks the judge nothing for a never-read thread's backlog sent after it took over",
  () => {
    const prompts: string[] = [];
    return Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("a1", "r1", "assistant", REPLY);
      yield* run("r2", 2, "completed");
      // After the cutoff (TestClock's 1970), but the fork reads this thread for the first time: an
      // imported session, or one an official build ran.
      yield* message("u1", "r2", "user", "yes");
      yield* message("u2", "r2", "user", "Q4: yes");
      const [changed, logs] = yield* judgeLogs(decisions.sync(threadId));
      assert.isTrue(changed);
      assert.deepEqual(logs, []);
      assert.deepEqual(prompts, []);
      assert.deepEqual(yield* states(), { Q4: "answered", Q5: "open" });
      // Read once, the thread's next answer is judged.
      yield* message("u3", "r2", "user", "yes");
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(prompts.map(said), ["yes"]);
      assert.deepEqual(yield* states(), { Q4: "answered", Q5: "answered" });
    }).pipe(Effect.provide(recording(prompts)));
  },
);

it.effect("warns at start when the judge's cutoff row is missing", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM fork_decision_judge_cutoff`;
    const [, logs] = yield* judgeLogs(
      Effect.provide(Effect.void, ThreadDecisions.layer.pipe(Layer.provide(judgeLayer(offline)))),
    );
    assert.deepEqual(logs, [
      ["Warn", "Decision judge cutoff is missing, so the rules alone close questions"],
    ]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

// t3_question (MAIN-127): the agent settles its own thread's questions, as listed.
const listed = Effect.fn("listed")(function* (label: string) {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  const found = (yield* decisions.agentQuestions(threadId)).find((q) => q.label === label);
  assert.isDefined(found, `${label} is not listed`);
  return { threadId, label, askedIn: found.askedIn };
});

it.effect("lists the thread's questions for its agent, open first, closed newest first", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", asks("Q1", "Q2"));
    yield* run("r2", 2, "completed");
    yield* message("u1", "r2", "user", "Q2: no");
    yield* message("a2", "r2", "assistant", asks("Q3", "Q4"));
    yield* run("r3", 3, "completed");
    yield* message("u3", "r3", "user", "Q1: yes");
    yield* decisions.sync(threadId);
    const list = yield* decisions.agentQuestions(threadId);
    assert.deepEqual(
      list.map((q) => [q.label, q.state, q.askedIn]),
      [
        ["Q3", "open", "a2"],
        ["Q4", "open", "a2"],
        ["Q1", "answered", "a1"],
        ["Q2", "answered", "a1"],
      ],
    );
    assert.include(list[0]?.text, "Settle Q3?");
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("lists every open question and only the 50 newest closed ones", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const sql = yield* SqlClient.SqlClient;
    yield* seed();
    yield* run("r1", 1, "completed");
    const labels = Array.from({ length: 52 }, (_, index) => `Q${index + 1}`);
    yield* message("a1", "r1", "assistant", asks(...labels));
    yield* decisions.sync(threadId);
    // Q1 to Q51 closed a minute apart, Q1 first; Q52 stays open.
    yield* sql`
      UPDATE fork_thread_decision_questions
      SET state = 'answered', answer_text = 'yes',
        resolved_at = printf('2026-02-01T%02d:%02d:00.000Z', label_number / 60, label_number % 60)
      WHERE thread_id = ${threadId} AND label_number <= 51
    `;
    const list = yield* decisions.agentQuestions(threadId);
    assert.deepEqual(
      list.map((q) => q.label),
      ["Q52", ...labels.slice(1, 51).toReversed()],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("answers an open question with the user's words and drops one, as by the agent", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* run("r2", 2, "completed", nextAt());
    // The rules close nothing on this; the agent reads it as the answer to Q4.
    yield* message("u1", "r2", "user", "resume it, and stop asking");
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* states(), { Q4: "open", Q5: "open" });

    const published = yield* decisions
      .subscribe(threadId)
      .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
    yield* Effect.yieldNow;
    yield* decisions.settle({
      ...(yield* listed("Q4")),
      action: "answer",
      words: "resume it",
      source: "u1",
    });
    const [, after] = yield* Fiber.join(published);
    const q4 = after?.questions.find((q) => q.label === "Q4");
    assert.deepEqual(
      [q4?.state, q4?.answerText, q4?.answerMessageId, q4?.settledByAgent],
      ["answered", "resume it", "u1", true],
    );
    assert.isNotNull(q4?.resolvedAt);

    yield* decisions.settle({
      ...(yield* listed("Q5")),
      action: "drop",
      reason: "the table was removed in this change",
    });
    const q5 = yield* question("Q5");
    assert.deepEqual(
      [q5?.state, q5?.answerText, q5?.answerMessageId, q5?.settledByAgent],
      ["dropped", "the table was removed in this change", null, true],
    );
    // A question a person's message closed is not the agent's.
    yield* run("r3", 3, "completed");
    yield* message("a3", "r3", "assistant", asks("Q6"));
    yield* run("r4", 4, "completed");
    yield* message("u4", "r4", "user", "Q6: yes");
    yield* decisions.sync(threadId);
    assert.isFalse((yield* question("Q6"))?.settledByAgent);
    // Only an open one is settled; a closed one is reported, not refused.
    assert.strictEqual(
      yield* decisions.settle({ ...(yield* listed("Q6")), action: "drop", reason: "moot" }),
      `Q6 is already answered by the user's message u4: "Q6: yes". Nothing to settle.`,
    );
    assert.strictEqual((yield* question("Q6"))?.state, "answered");
    const unknown = yield* Effect.flip(
      decisions.settle({ threadId, label: "Q9", askedIn: "a1", action: "drop", reason: "moot" }),
    );
    assert.strictEqual(unknown.message, "not settled: Q9 is not a question in this thread.");
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("cites only a message the user typed in this thread as the answer's source", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const other = ThreadId.make("thread-other");
    yield* seed();
    yield* seed(null, other);
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* run("r2", 2, "completed");
    yield* message("u-scheduled", "r2", "user", "resume it", { scheduledTaskId: "task" });
    yield* message("u-agent", "r2", "user", "resume it", { createdBy: "agent" });
    yield* decisions.sync(threadId);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages (
        message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json
      ) VALUES ('u-elsewhere', ${other}, NULL, NULL, 'user', 0, ${nextAt()}, ${nextAt()},
        ${JSON.stringify({ text: "resume it", createdBy: "user" })})
    `;
    const target = yield* listed("Q4");
    for (const source of ["a1", "u-scheduled", "u-agent", "u-elsewhere", "missing"]) {
      const refused = yield* Effect.flip(
        decisions.settle({ ...target, action: "answer", words: "resume it", source }),
      );
      assert.strictEqual(
        refused.message,
        `not settled: ${source} is not a message the user typed in this thread that reached you; cite the user's own message.`,
      );
    }
    assert.strictEqual((yield* question("Q4"))?.state, "open");
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("answers only in the user's own words, from a message that reached the agent", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    // Said before Q4 was asked: a preference stated ahead of the question may answer it.
    yield* run("r0", 0, "completed", nextAt());
    yield* message("u0", "r0", "user", "If it stops cleanly,  Resume\n it  without asking me.");
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    // Queued, then cancelled before its run started: the agent never received it.
    yield* run("r2", 2, "cancelled");
    yield* message("u-unsent", "r2", "user", "resume it");
    // Still queued: the owner may cancel it, and t3_queue can rewrite it.
    yield* run("r3", 3, "queued");
    yield* message("u-queued", "r3", "user", "resume it");
    yield* decisions.sync(threadId);
    const q4 = yield* listed("Q4");
    for (const source of ["u-unsent", "u-queued"]) {
      const unsent = yield* Effect.flip(
        decisions.settle({ ...q4, action: "answer", words: "resume it", source }),
      );
      assert.strictEqual(
        unsent.message,
        `not settled: ${source} is not a message the user typed in this thread that reached you; cite the user's own message.`,
      );
    }
    const unrelated = yield* Effect.flip(
      decisions.settle({ ...q4, action: "answer", words: "rename the table", source: "u0" }),
    );
    assert.strictEqual(
      unrelated.message,
      "not settled: `words` are not in u0; quote the user's own words from it.",
    );
    assert.strictEqual((yield* question("Q4"))?.state, "open");
    // Cited by the agent, so the result names no message.
    assert.strictEqual(
      yield* decisions.settle({ ...q4, action: "answer", words: "resume it", source: "u0" }),
      "Q4 is closed in the user's Tracker as settled by you; they can undo it there.",
    );
    const answered = yield* question("Q4");
    assert.deepEqual(
      [answered?.state, answered?.answerText, answered?.answerMessageId],
      ["answered", "resume it", "u0"],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("refuses to settle a question asked again since the agent listed it", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* run("r2", 2, "completed", nextAt());
    yield* message("u1", "r2", "user", "resume it");
    yield* decisions.sync(threadId);
    const seen = yield* listed("Q4");
    yield* message(
      "a2",
      "r2",
      "assistant",
      "Q4, resume: Resume it now? My pick is yes: it is safe.",
    );
    yield* decisions.sync(threadId);
    for (const settlement of [
      { action: "answer", words: "resume it", source: "u1" },
      { action: "drop", reason: "moot" },
    ] as const) {
      const refused = yield* Effect.flip(decisions.settle({ ...seen, ...settlement }));
      assert.strictEqual(
        refused.message,
        "not settled: Q4 was asked again since you listed it; list again.",
      );
    }
    assert.deepEqual(
      [(yield* question("Q4"))?.state, (yield* question("Q4"))?.sourceMessageId],
      ["open", "a2"],
    );
  }).pipe(Effect.provide(withDecisions)),
);

// The work Mac's report: the parser closed Q1-Q3 from the user's message before the agent called `answer`,
// citing "latest", which no message is.
it.effect("reports a question already closed before checking the cited source", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", asks("Q1", "Q2", "Q3", "Q4", "Q5"));
    yield* run("r2", 2, "completed", nextAt());
    yield* message("u2", "r2", "user", "Q1: English\nQ2: Include him\nQ3: Leave it out");
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* states(), {
      Q1: "answered",
      Q2: "answered",
      Q3: "answered",
      Q4: "open",
      Q5: "open",
    });
    yield* decisions.settle({ ...(yield* listed("Q4")), action: "drop", reason: "moot" });
    yield* decisions.dismiss(yield* target("Q5"));
    const seen = yield* decisions.agentQuestions(threadId);
    assert.deepEqual(
      seen.filter((q) => q.label <= "Q3").map((q) => [q.label, q.answerMessageId, q.typedSince]),
      [
        ["Q1", "u2", []],
        ["Q2", "u2", []],
        ["Q3", "u2", []],
      ],
    );
    for (const [label, said] of [
      [
        "Q2",
        `Q2 is already answered by the user's message u2: "Q2: Include him". Nothing to settle.`,
      ],
      ["Q4", `Q4 is already dropped by you: "moot". Nothing to settle.`],
      ["Q5", "Q5 is already dismissed by the user. Nothing to settle."],
    ] as const) {
      const listedRow = seen.find((q) => q.label === label);
      assert.strictEqual(
        yield* decisions.settle({
          threadId,
          label,
          askedIn: listedRow?.askedIn ?? "",
          action: "answer",
          words: "Include him",
          source: "latest",
        }),
        said,
      );
    }
    // Closed is reported first, even when the question was asked again since the agent listed it.
    assert.strictEqual(
      yield* decisions.settle({
        threadId,
        label: "Q2",
        askedIn: "stale",
        action: "drop",
        reason: "moot",
      }),
      `Q2 is already answered by the user's message u2: "Q2: Include him". Nothing to settle.`,
    );
    assert.deepEqual(
      [(yield* question("Q2"))?.settledByAgent, (yield* question("Q5"))?.state],
      [false, "dismissed"],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "lists the user's messages since an open question was asked, and answers from the newest without a source",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r0", 0, "completed", nextAt());
      yield* message("u0", "r0", "user", "before anything was asked");
      yield* run("r1", 1, "completed");
      yield* message("a1", "r1", "assistant", REPLY);
      yield* decisions.sync(threadId);
      const [q4] = yield* decisions.agentQuestions(threadId);
      assert.deepEqual([q4?.label, q4?.typedSince], ["Q4", []]);
      // Nothing typed since it was asked: no source to read, and the error says so.
      const nothing = yield* Effect.flip(
        decisions.settle({ ...(yield* listed("Q4")), action: "answer", words: "before" }),
      );
      assert.strictEqual(
        nothing.message,
        "not settled: the user typed nothing that reached you since Q4 was asked; cite the message that answers it as `source`.",
      );
      yield* run("r2", 2, "completed", nextAt());
      for (const id of ["u1", "u2", "u3"]) yield* message(id, "r2", "user", `${id}: carry on`);
      yield* message("u4", "r2", "user", "resume it, and rename nothing");
      // Not the agent's to read: a send still queued, and an automation's message.
      yield* message("u-auto", "r2", "user", "resume it", { scheduledTaskId: "task" });
      yield* run("r3", 3, "queued");
      yield* message("u-queued", "r3", "user", "resume it");
      yield* decisions.sync(threadId);
      const listedRows = yield* decisions.agentQuestions(threadId);
      assert.deepEqual(
        listedRows.map((q) => [q.label, q.typedSince, q.answerMessageId]),
        [
          ["Q4", ["u4", "u3", "u2"], null],
          ["Q5", ["u4", "u3", "u2"], null],
        ],
      );
      // `words` are still quoted from the message read.
      const unquoted = yield* Effect.flip(
        decisions.settle({ ...(yield* listed("Q4")), action: "answer", words: "carry on" }),
      );
      // The newest may not be the one that answers: the error points at the others listed.
      assert.strictEqual(
        unquoted.message,
        "not settled: `words` are not in u4, the user's newest message since Q4 was asked; quote their words from it, or cite another from `typedSince` as `source`.",
      );
      // The agent cited no message, so the result names the one read.
      assert.strictEqual(
        yield* decisions.settle({ ...(yield* listed("Q4")), action: "answer", words: "resume it" }),
        "Q4 is closed in the user's Tracker as settled by you, citing u4; they can undo it there.",
      );
      const answered = yield* question("Q4");
      assert.deepEqual(
        [answered?.state, answered?.answerText, answered?.answerMessageId],
        ["answered", "resume it", "u4"],
      );
      const relisted = (yield* decisions.agentQuestions(threadId)).find((q) => q.label === "Q4");
      assert.deepEqual([relisted?.answerMessageId, relisted?.typedSince], ["u4", []]);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("Undo of an agent's settlement is Reopen, and a re-ask clears it too", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* decisions.sync(threadId);
    yield* decisions.settle({ ...(yield* listed("Q4")), action: "drop", reason: "moot" });
    yield* decisions.settle({ ...(yield* listed("Q5")), action: "drop", reason: "moot" });
    yield* decisions.reopen(yield* target("Q4"));
    const reopened = yield* question("Q4");
    assert.deepEqual(
      [reopened?.state, reopened?.answerText, reopened?.resolvedAt, reopened?.settledByAgent],
      ["open", null, null, false],
    );
    yield* run("r2", 2, "completed");
    yield* message("a2", "r2", "assistant", "Q5, table: Rename it today? My pick is no: wait.");
    yield* decisions.sync(threadId);
    const reasked = yield* question("Q5");
    assert.deepEqual([reasked?.state, reasked?.settledByAgent], ["open", false]);
  }).pipe(Effect.provide(withDecisions)),
);

// A server from before migration 008 reopens without clearing `settled_by`; a later closing by
// another path must not read as the agent's.
it.effect(
  "a question closed by the user's message or Dismiss is not the agent's, whatever came before",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const sql = yield* SqlClient.SqlClient;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("a1", "r1", "assistant", REPLY);
      yield* decisions.sync(threadId);
      yield* decisions.settle({ ...(yield* listed("Q4")), action: "drop", reason: "moot" });
      yield* decisions.settle({ ...(yield* listed("Q5")), action: "drop", reason: "moot" });
      yield* sql`
      UPDATE fork_thread_decision_questions
      SET state = 'open', answer_text = NULL, answer_message_id = NULL, resolved_at = NULL
      WHERE thread_id = ${threadId}
    `;
      yield* run("r2", 2, "completed");
      yield* message("u2", "r2", "user", "Q4: yes");
      yield* decisions.sync(threadId);
      yield* decisions.dismiss(yield* target("Q5"));
      const [q4, q5] = [yield* question("Q4"), yield* question("Q5")];
      assert.deepEqual(
        [q4?.state, q4?.settledByAgent, q5?.state, q5?.settledByAgent],
        ["answered", false, "dismissed", false],
      );
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("refuses t3_question's list, settle, ask and decided in every thread park refuses", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const root = ThreadId.make("thread-root");
    const lineage = { parentThreadId: root, rootThreadId: root };
    const shapes = [
      ["subagent", { lineage: { ...lineage, relationshipToParent: "subagent" } }],
      ["workflowStep", { lineage: { ...lineage, relationshipToParent: null, workflowStep: true } }],
      ["sideChat", { lineage: { ...lineage, relationshipToParent: "fork", sideChat: true } }],
    ] as const;
    for (const [refusal, shape] of shapes) {
      const id = ThreadId.make(`thread-${refusal}`);
      yield* seed(null, id, shape);
      const listing = yield* Effect.flip(decisions.agentQuestions(id));
      assert.strictEqual(listing.message, ThreadDecisions.QUESTION_REFUSAL[refusal]);
      const settling = yield* Effect.flip(
        decisions.settle({ threadId: id, label: "Q1", askedIn: "a1", action: "drop", reason: "x" }),
      );
      assert.strictEqual(settling.message, ThreadDecisions.QUESTION_REFUSAL[refusal]);
      const asking = yield* Effect.flip(decisions.ask({ threadId: id, questions: [ASKED] }));
      assert.strictEqual(asking.message, ThreadDecisions.QUESTION_REFUSAL[refusal]);
      const deciding = yield* Effect.flip(decisions.decided({ threadId: id, items: ["Kept A."] }));
      assert.strictEqual(deciding.message, ThreadDecisions.QUESTION_REFUSAL[refusal]);
      assert.deepEqual(yield* rowsOf(id), [0, 0]);
    }
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "reads back, once, the messages from before the judge took over, each against what it could answer",
  () => {
    const prompts: string[] = [];
    return Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r0", 0, "completed");
      // A question the rules closed is not offered; the message before any open question is not read back.
      yield* message("a0", "r0", "assistant", asks("Q8"));
      yield* message("u0", "r0", "user", "Q8: yes");
      yield* run("r1", 1, "completed");
      yield* message("a1", "r1", "assistant", REPLY);
      yield* run("r2", 2, "completed");
      // The rules close nothing on a bare yes; the judge would.
      yield* message("u1", "r2", "user", "yes");
      yield* message("a2", "r2", "assistant", asks("Q6", "Q7"));
      yield* run("r3", 3, "completed");
      yield* message("u2", "r3", "user", "yes");
      yield* judgeFrom(nextAt());
      yield* decisions.sync(threadId);
      assert.deepEqual(prompts, []);
      const before = yield* decisions.snapshot(threadId);
      assert.deepEqual(
        [before.questions.length, before.openCount, before.readBackCount],
        [5, 4, 4],
      );

      assert.deepEqual(yield* Fiber.join(yield* decisions.readBack(threadId)), {
        running: false,
        read: 2,
        total: 2,
        closed: 4,
        error: null,
      });
      // A message is judged only against the questions asked before it.
      assert.deepEqual(prompts.map(said), ["yes", "yes"]);
      assert.deepEqual(prompts.map(openIn), [
        ["Q4", "Q5"],
        ["Q6", "Q7"],
      ]);
      assert.deepEqual(yield* answers(), {
        Q4: ["answered", "yes", "u1"],
        Q5: ["answered", "yes", "u1"],
        Q6: ["answered", "yes", "u2"],
        Q7: ["answered", "yes", "u2"],
        Q8: ["answered", "Q8: yes", "u0"],
      });
      assert.strictEqual((yield* decisions.snapshot(threadId)).readBackCount, 0);

      // Once: reopened, a question from before the cutoff is not offered again, nor read again.
      yield* decisions.reopen(yield* target("Q4"));
      assert.strictEqual((yield* decisions.snapshot(threadId)).readBackCount, 0);
      const again = yield* Effect.flip(decisions.readBack(threadId));
      assert.strictEqual(again.message, "This thread's earlier messages were already read.");
      assert.strictEqual(prompts.length, 2);
    }).pipe(
      Effect.provide(
        decisionsWith((prompt) =>
          Effect.sync(() => {
            prompts.push(prompt);
            return verdict(openIn(prompt).filter((label) => label !== undefined));
          }),
        ),
      ),
    );
  },
);

it.effect("offers no read-back for questions asked after the judge took over", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* decisions.sync(threadId);
    const snapshot = yield* decisions.snapshot(threadId);
    assert.deepEqual([snapshot.openCount, snapshot.readBackCount], [2, 0]);
    const refused = yield* Effect.flip(decisions.readBack(threadId));
    assert.strictEqual(
      refused.message,
      "No open question in this thread was asked before the judge took over.",
    );
  }).pipe(Effect.provide(withDecisions)),
);

// The thread for the read-back tests: Q4 and Q5 asked in a1, then the user's "yes" (u1), then Q6 asked
// and a second "yes" (u2), and with `third` a third (u3), all before the judge took over.
const beforeTheJudge = Effect.fn("beforeTheJudge")(function* (third = false) {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  yield* seed();
  yield* run("r1", 1, "completed");
  yield* message("a1", "r1", "assistant", REPLY);
  yield* run("r2", 2, "completed");
  yield* message("u1", "r2", "user", "yes");
  yield* message("a2", "r2", "assistant", asks("Q6"));
  yield* run("r3", 3, "completed");
  yield* message("u2", "r3", "user", "yes");
  if (third) {
    yield* run("r4", 4, "completed");
    yield* message("u3", "r4", "user", "yes");
  }
  yield* judgeFrom(nextAt());
  yield* decisions.sync(threadId);
});

// Any end before the run is forked gives the claim back and says so: no client keeps a busy button.
it.effect(
  "gives the read-back's claim back, and publishes it, when loading its messages fails",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const sql = yield* SqlClient.SqlClient;
      yield* beforeTheJudge();
      const published = yield* decisions
        .subscribe(threadId)
        .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
      yield* Effect.yieldNow;
      // A run SQLite cannot read as JSON fails the read-back's message query, after the claim.
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'failed', payload_json = '{' WHERE run_id = 'r3'`;
      const failed = yield* Effect.flip(decisions.readBack(threadId));
      assert.strictEqual(failed.message, "Could not read this thread's earlier messages.");
      const [, after] = yield* Fiber.join(published);
      assert.deepEqual([after?.readBack, after?.readBackCount], [null, 3]);
      // Not left running: the next request is not refused as one already being read.
      const again = yield* Effect.flip(decisions.readBack(threadId));
      assert.strictEqual(again.message, "Could not read this thread's earlier messages.");
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("records no read-back when the judge did not answer, and offers it again", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* beforeTheJudge();
    assert.strictEqual((yield* decisions.snapshot(threadId)).readBackCount, 3);
    const failed = {
      running: false,
      read: 2,
      total: 2,
      closed: 0,
      error: "2 of 2 messages got no answer from the judge; nothing recorded, try again.",
    };
    assert.deepEqual(yield* Fiber.join(yield* decisions.readBack(threadId)), failed);
    const after = yield* decisions.snapshot(threadId);
    assert.deepEqual([after.readBackCount, after.readBack], [3, failed]);
    assert.deepEqual(yield* states(), { Q4: "open", Q5: "open", Q6: "open" });
    // Not recorded: the owner can try again.
    assert.strictEqual(
      (yield* Fiber.join(yield* decisions.readBack(threadId))).error,
      failed.error,
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "runs the read-back past its request, shows its progress, and refuses a second while it runs",
  () =>
    Effect.gen(function* () {
      const asked = yield* Queue.unbounded<void>();
      const answer = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const decisions = yield* ThreadDecisions.ThreadDecisions;
        yield* beforeTheJudge();
        // The request ends once the read-back has started, as an RPC's fiber does.
        const reading = yield* Fiber.join(yield* Effect.forkChild(decisions.readBack(threadId)));
        yield* Queue.take(asked);
        assert.deepEqual((yield* decisions.snapshot(threadId)).readBack, {
          running: true,
          read: 0,
          total: 2,
          closed: 0,
          error: null,
        });
        const second = yield* Effect.flip(decisions.readBack(threadId));
        assert.strictEqual(
          second.message,
          "This thread's earlier messages are already being read.",
        );
        yield* Deferred.succeed(answer, undefined);
        const done = yield* Fiber.join(reading);
        assert.deepEqual(done, { running: false, read: 2, total: 2, closed: 3, error: null });
        assert.deepEqual((yield* decisions.snapshot(threadId)).readBack, done);
        assert.strictEqual((yield* decisions.snapshot(threadId)).readBackCount, 0);
      }).pipe(
        Effect.provide(
          decisionsWith((prompt) =>
            Queue.offer(asked, undefined).pipe(
              Effect.andThen(Deferred.await(answer)),
              Effect.as(verdict(openIn(prompt).filter((label) => label !== undefined))),
            ),
          ),
        ),
      );
    }),
);

it.effect("leaves open a question the owner reopens while the read-back runs", () =>
  Effect.gen(function* () {
    const asked = yield* Queue.unbounded<string>();
    const gate = yield* Deferred.make<void>();
    yield* Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* beforeTheJudge(true);
      const reading = yield* decisions.readBack(threadId);
      // u1 closed Q4 and Q5; while u2 is judged, the owner takes Q4 back (Reopen waits on the lock).
      yield* Queue.take(asked);
      yield* Queue.take(asked);
      const reopening = yield* Effect.forkChild(decisions.reopen(yield* target("Q4")));
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(reopening);
      const done = yield* Fiber.join(reading);
      assert.deepEqual([done.read, done.total, done.error], [3, 3, null]);
      // u3 would close Q4 again: it is not put to the judge.
      assert.strictEqual(yield* Queue.size(asked), 0);
      assert.deepEqual(yield* states(), { Q4: "open", Q5: "answered", Q6: "answered" });
    }).pipe(
      Effect.provide(
        decisionsWith((prompt) =>
          Effect.gen(function* () {
            yield* Queue.offer(asked, prompt);
            if (openIn(prompt).includes("Q6")) yield* Deferred.await(gate);
            return verdict(openIn(prompt).filter((label) => label !== undefined));
          }),
        ),
      ),
    );
  }),
);

// An edit of an earlier message rewinds the runs after it: upstream keeps their rows, marked
// `rolled_back` (CheckpointRollbackService), and its timeline hides them.
const rewind = Effect.fn("rewind")(function* (...runIds: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE orchestration_v2_projection_runs SET status = 'rolled_back'
    WHERE ${sql.in("run_id", runIds)}
  `;
});

const decided = (text: string, labels: string) =>
  `**Decided without asking**\n- ${text}\n\n${labels}`;

it.effect(
  "follows the transcript after a rewind: what rewound messages asked or answered is undone",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed", nextAt());
      yield* message("a1", "r1", "assistant", decided("Kept A.", asks("Q1", "Q2", "Q3", "Q4")));
      yield* decisions.sync(threadId);
      yield* decisions.dismiss(yield* target("Q3"));
      yield* decisions.settle({ ...(yield* listed("Q4")), action: "drop", reason: "moot now" });
      yield* run("r2", 2, "completed", nextAt());
      yield* message("u2", "r2", "user", "Q1: yes");
      yield* message(
        "a2",
        "r2",
        "assistant",
        decided(
          "Kept B.",
          `Q2, key words: Settle Q2 now? My pick is no: changed.\n${asks("Q5", "Q6")}`,
        ),
      );
      yield* run("r3", 3, "completed", nextAt());
      yield* message("u3", "r3", "user", "Q6: yes");
      yield* message("a3", "r3", "assistant", "Done.");
      yield* decisions.sync(threadId);
      assert.deepEqual(yield* states(), {
        Q1: "answered",
        Q2: "open",
        Q3: "dismissed",
        Q4: "dropped",
        Q5: "open",
        Q6: "answered",
      });
      assert.strictEqual((yield* question("Q2"))?.pick, "no");

      // The owner edits u2: r2 and r3 leave the transcript.
      yield* rewind("r2", "r3");
      assert.isTrue(yield* decisions.sync(threadId));
      // Q5 and Q6 were asked by a rewound reply, open or closed: gone. Q1's answer was rewound: open again.
      // Q2 was asked again by a rewound reply: a1's again, as a1 asked it. Dismiss and the agent's drop stay.
      assert.deepEqual(yield* answers(), {
        Q1: ["open", null, null],
        Q2: ["open", null, null],
        Q3: ["dismissed", null, null],
        Q4: ["dropped", "moot now", null],
      });
      const q2 = yield* question("Q2");
      assert.deepEqual([q2?.sourceMessageId, q2?.pick], ["a1", "yes"]);
      const snapshot = yield* decisions.snapshot(threadId);
      assert.strictEqual(snapshot.openCount, 2);
      assert.deepEqual(
        snapshot.decidedWithoutAsking.map((item) => item.text),
        ["Kept A."],
      );
      assert.deepEqual((yield* decisions.agentQuestions(threadId)).map((q) => q.label).toSorted(), [
        "Q1",
        "Q2",
        "Q3",
        "Q4",
      ]);
      assert.isFalse(yield* decisions.sync(threadId));

      // The edited message, sent again, is read past the rewind: it closes the reopened Q1, and a reply
      // asking Q5 again asks a new question.
      yield* run("r4", 4, "completed", nextAt());
      yield* message("u4", "r4", "user", "Q1: no");
      yield* message("a4", "r4", "assistant", asks("Q5"));
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(yield* states(), {
        Q1: "answered",
        Q2: "open",
        Q3: "dismissed",
        Q4: "dropped",
        Q5: "open",
      });
      assert.deepEqual(
        [(yield* question("Q1"))?.answerMessageId, (yield* question("Q5"))?.sourceMessageId],
        ["u4", "a4"],
      );
      assert.strictEqual((yield* decisions.snapshot(threadId)).lastTypedMessageRead, "u4");
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "reopens what a rewound card or agent settlement closed, and judges nothing rewound",
  () => {
    const prompts: string[] = [];
    return Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const vetoed = Effect.fn("vetoed")(function* () {
        const snapshot = yield* decisions.snapshot(threadId);
        return snapshot.decidedWithoutAsking.map((item) => [item.text, item.vetoed]);
      });
      yield* seed();
      yield* run("r1", 1, "completed", nextAt());
      yield* message("a1", "r1", "assistant", decided("Kept A.", asks("Q1", "Q2", "Q3")));
      // A card in the transcript: its closing stays.
      yield* card("c0", "r1", [{ question: "Q3: Settle?" }], { "Q3: Settle?": "Yes" });
      yield* decisions.sync(threadId);
      yield* run("r2", 2, "completed", nextAt());
      yield* card("c1", "r2", [{ question: "Q1: Settle?" }], { "Q1: Settle?": "Yes" });
      yield* message("u2", "r2", "user", "keep it going\nVeto: Kept A.");
      yield* message("a2", "r2", "assistant", "Noted.");
      yield* decisions.sync(threadId);
      yield* decisions.settle({
        ...(yield* listed("Q2")),
        action: "answer",
        words: "keep it going",
        source: "u2",
      });
      assert.deepEqual(yield* states(), { Q1: "answered", Q2: "answered", Q3: "answered" });
      assert.deepEqual(yield* vetoed(), [["Kept A.", true]]);

      yield* rewind("r2");
      // Rewound before any sync read them: r3's answer and question are never read.
      yield* run("r3", 3, "completed", nextAt());
      yield* message("u3", "r3", "user", "Q3: no, and Q9 too");
      yield* card("c3", "r3", [{ question: "Q1: Settle?" }], { "Q1: Settle?": "No" });
      yield* message("a3", "r3", "assistant", asks("Q7"));
      yield* rewind("r3");
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(yield* answers(), {
        Q1: ["open", null, null],
        Q2: ["open", null, null],
        Q3: ["answered", "Q3: Yes", null],
      });
      assert.isFalse((yield* question("Q2"))?.settledByAgent);
      assert.deepEqual(yield* vetoed(), [["Kept A.", false]]);
      // The agent cannot cite the rewound message.
      const refused = yield* decisions
        .settle({
          ...(yield* listed("Q2")),
          action: "answer",
          words: "keep it going",
          source: "u2",
        })
        .pipe(Effect.flip);
      assert.include(refused.message, "is not a message the user typed in this thread");

      // The next message is judged after the reply still in the transcript, not a rewound one.
      yield* run("r4", 4, "completed", nextAt());
      yield* message("u4", "r4", "user", "go on");
      yield* decisions.sync(threadId);
      assert.deepEqual(prompts.map(said), ["keep it going\nVeto: Kept A.", "go on"]);
      assert.include(prompts[1], "The assistant's last reply:\n<<<\n**Decided without asking**");
    }).pipe(
      Effect.provide(
        decisionsWith((prompt) =>
          Effect.sync(() => {
            prompts.push(prompt);
            return verdict([]);
          }),
        ),
      ),
    );
  },
);

it.effect("keeps a re-asked question's closings that name no rewound message", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed", nextAt());
    yield* message("a1", "r1", "assistant", asks("Q1", "Q2", "Q3", "Q4"));
    yield* run("r2", 2, "completed", nextAt());
    yield* message("u2", "r2", "user", "I prefer the second one");
    yield* message("a2", "r2", "assistant", "Noted.");
    // An agent restates its open questions in each reply: the source moves to a3.
    yield* run("r3", 3, "completed", nextAt());
    yield* message("u3", "r3", "user", "go on");
    yield* message("a3", "r3", "assistant", asks("Q1", "Q2", "Q3", "Q4"));
    yield* decisions.sync(threadId);
    yield* decisions.dismiss(yield* target("Q1"));
    yield* decisions.settle({
      ...(yield* listed("Q2")),
      action: "answer",
      words: "I prefer the second one",
      source: "u2",
    });
    yield* decisions.settle({ ...(yield* listed("Q4")), action: "drop", reason: "moot now" });
    yield* run("r4", 4, "completed", nextAt());
    yield* message("u4", "r4", "user", "Q3: yes");
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* answers(), {
      Q1: ["dismissed", null, null],
      Q2: ["answered", "I prefer the second one", "u2"],
      Q3: ["answered", "Q3: yes", "u4"],
      Q4: ["dropped", "moot now", null],
    });

    // The owner edits u3: a3 and u4 leave the transcript, a1 still asks all four.
    yield* rewind("r3", "r4");
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* answers(), {
      Q1: ["dismissed", null, null],
      Q2: ["answered", "I prefer the second one", "u2"],
      Q3: ["open", null, null],
      Q4: ["dropped", "moot now", null],
    });
    assert.deepEqual(
      (yield* decisions.snapshot(threadId)).questions.map((q) => q.sourceMessageId),
      ["a1", "a1", "a1", "a1"],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("puts an item back to Open when the message that sent it is rewound", () =>
  Effect.gen(function* () {
    yield* seed();
    const [rewound, kept] = yield* parkForAgent("rewound", "kept");
    yield* run("r1", 1, "completed", nextAt());
    yield* sendParked("u1", "r1", [kept!]);
    yield* run("r2", 2, "completed", nextAt());
    yield* sendParked("u2", "r2", [rewound!]);
    assert.deepEqual(yield* parkedAfterSync(), { rewound: "sent u2", kept: "sent u1" });
    yield* rewind("r2");
    assert.deepEqual(yield* parkedAfterSync(), { rewound: "open -", kept: "sent u1" });
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("reads a card answered after a rewound message the sync never read", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed", nextAt());
    yield* message("a1", "r1", "assistant", asks("Q1"));
    yield* decisions.sync(threadId);
    yield* run("r2", 2, "completed", nextAt());
    yield* message("u2", "r2", "user", "hm");
    yield* rewind("r2");
    // No message after the rewind yet: the rewound one must not hold the card back.
    yield* run("r3", 3, "completed", nextAt());
    yield* card("c3", "r3", [{ question: "Q1: Settle?" }], { "Q1: Settle?": "Yes" });
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* answers(), { Q1: ["answered", "Q1: Yes", null] });
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("skips a message the read-back listed once a rewind takes it out", () =>
  Effect.gen(function* () {
    const asked = yield* Queue.unbounded<string>();
    const gate = yield* Deferred.make<void>();
    const prompts: string[] = [];
    yield* Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* beforeTheJudge(true);
      const before = yield* states();
      const reading = yield* decisions.readBack(threadId);
      // u1 is with the judge, u3 already listed: the owner edits u2, so r4 leaves the transcript.
      yield* Queue.take(asked);
      yield* rewind("r4");
      yield* Deferred.succeed(gate, undefined);
      const done = yield* Fiber.join(reading);
      assert.deepEqual([done.read, done.total, done.error], [3, 3, null]);
      assert.deepEqual(prompts.map(said), ["yes", "yes"]);
      assert.deepEqual(yield* states(), before);
    }).pipe(
      Effect.provide(
        decisionsWith((prompt) =>
          Queue.offer(asked, prompt).pipe(
            Effect.andThen(Deferred.await(gate)),
            Effect.andThen(
              Effect.sync(() => {
                prompts.push(prompt);
                // Only u3's verdict closes: a rewound message must not reach applyClosing.
                return verdict(
                  prompts.length === 3 ? openIn(prompt).filter((label) => label !== undefined) : [],
                );
              }),
            ),
          ),
        ),
      ),
    );
  }),
);

it.effect("reads back no rewound message", () => {
  const prompts: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* beforeTheJudge(true);
    yield* rewind("r4");
    const done = yield* Fiber.join(yield* decisions.readBack(threadId));
    assert.deepEqual([done.read, done.total, done.error], [2, 2, null]);
    assert.strictEqual(prompts.length, 2);
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.sync(() => {
          prompts.push(prompt);
          return verdict([]);
        }),
      ),
    ),
  );
});

const pins = Effect.fn("pins")(function* () {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  const snapshot = yield* decisions.snapshot(threadId);
  return snapshot.pinned.map((pin) => [pin.messageId, pin.role, pin.firstLine]);
});

const pin = Effect.fn("pin")(function* (messageId: string, pinned = true) {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  yield* decisions.setPinned({ threadId, messageId: MessageId.make(messageId), pinned });
});

it.effect(
  "pins and unpins a thread's messages, listed in transcript order with who wrote them",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("u1", "r1", "user", "\n  Ship the migration.  \nThen the docs.");
      yield* message("a1", "r1", "assistant", `${"Done. ".repeat(60)}\nMore.`);

      // Pinned agent-first, listed as the chat orders them; the snapshot publishes each change.
      const published = yield* decisions
        .subscribe(threadId)
        .pipe(Stream.take(3), Stream.runCollect, Effect.forkChild);
      yield* Effect.yieldNow;
      yield* pin("a1");
      yield* pin("u1");
      const [, , after] = yield* Fiber.join(published);
      const cut = `${"Done. ".repeat(60).trim().slice(0, 199)}…`;
      assert.deepEqual(
        after?.pinned.map((row) => [row.messageId, row.role, row.firstLine]),
        [
          ["u1", "user", "Ship the migration."],
          ["a1", "assistant", cut],
        ],
      );
      const [u1] = yield* sql<{ readonly createdAt: string }>`
      SELECT created_at AS "createdAt" FROM orchestration_v2_projection_messages
      WHERE message_id = 'u1'
    `;
      assert.strictEqual(after?.pinned[0]?.createdAt, u1?.createdAt);

      // Pinning again, or unpinning what is not pinned, changes nothing and is not refused.
      yield* pin("a1");
      const [count] = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM fork_thread_pinned_messages
    `;
      assert.strictEqual(count?.count, 2);
      yield* pin("u1", false);
      yield* pin("u1", false);
      assert.deepEqual(yield* pins(), [["a1", "assistant", cut]]);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "reads a pin's first line as the minimap reads a message: a quote as its text, past a code fence",
  () =>
    Effect.gen(function* () {
      yield* seed();
      yield* run("r1", 1, "completed");
      const quote = serializeAssistantCitation({
        version: 1,
        environmentId: EnvironmentId.make("environment-local"),
        threadId: ThreadId.make("thread-0f3c9a7e-5b1d-4c2a-9e8f-1a2b3c4d5e6f"),
        messageId: MessageId.make("message-7d6e5f4a-3b2c-4d1e-8f9a-0b1c2d3e4f5a"),
        text: "Cache the parsed config per worktree.",
        start: 120,
        end: 157,
        prefix: "We could ",
        suffix: " That keeps",
      });
      yield* message("u1", "r1", "user", `${quote}\n\nWhy per worktree?`);
      yield* message("a1", "r1", "assistant", "```ts\n\nconst cache = new Map();\n```\nThat's it.");
      yield* message("u2", "r1", "user", `${"a".repeat(198)}😀 and more`);
      for (const messageId of ["u1", "a1", "u2"]) yield* pin(messageId);
      assert.deepEqual(yield* pins(), [
        ["u1", "user", "Cache the parsed config per worktree."],
        ["a1", "assistant", "const cache = new Map();"],
        // The cut keeps the emoji whole rather than leave half of it.
        ["u2", "user", `${"a".repeat(198)}…`],
      ]);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "refuses to pin a message of another thread, a deleted thread, or not a chat message",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const other = ThreadId.make("thread-other");
      const deleted = ThreadId.make("thread-deleted");
      yield* seed();
      yield* seed(null, other);
      yield* seed("2026-01-01T00:00:00.000Z", deleted);
      for (const [messageId, thread, role] of [
        ["elsewhere", other, "user"],
        ["in-deleted", deleted, "user"],
        ["note", threadId, "system"],
      ] as const) {
        yield* sql`
        INSERT INTO orchestration_v2_projection_messages (
          message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json
        ) VALUES (${messageId}, ${thread}, NULL, NULL, ${role}, 0, ${nextAt()}, ${nextAt()},
          '{"text":"Not pinnable."}')
      `;
      }
      for (const messageId of ["elsewhere", "missing", "note"]) {
        const refused = yield* Effect.flip(pin(messageId));
        assert.include(refused.message, "not in this thread's chat");
      }
      const refused = yield* Effect.flip(
        decisions.setPinned({
          threadId: deleted,
          messageId: MessageId.make("in-deleted"),
          pinned: true,
        }),
      );
      assert.include(refused.message, "not in this thread's chat");
      // COUNT, not the snapshot: the snapshot's join would hide a stray row.
      const [count] = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM fork_thread_pinned_messages
    `;
      assert.strictEqual(count?.count, 0);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("drops a rewound message's pin at the next sync, and pins no rewound message", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed", nextAt());
    yield* message("u1", "r1", "user", "Keep this.");
    yield* run("r2", 2, "completed", nextAt());
    yield* message("u2", "r2", "user", "Try another way.");
    yield* message("a2", "r2", "assistant", "Tried it.");
    yield* decisions.sync(threadId);
    yield* pin("u1");
    yield* pin("a2");

    // The owner edits u2: r2 leaves the transcript, and its pins with it, listed no more even before the
    // sync deletes them; the sync says so.
    yield* rewind("r2");
    assert.deepEqual(yield* pins(), [["u1", "user", "Keep this."]]);
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(yield* pins(), [["u1", "user", "Keep this."]]);
    const refused = yield* Effect.flip(pin("u2"));
    assert.include(refused.message, "not in this thread's chat");
    assert.deepEqual(yield* pins(), [["u1", "user", "Keep this."]]);
  }).pipe(Effect.provide(withDecisions)),
);

// Fork (Agent pins). A send_to_user call as Claude's adapter stores it: the tool's input, as the model
// sent it, beside its output (ClaudeAdapterV2's dynamic_tool item; "keeps an MCP tool's input" upstream).
const sentItem = Effect.fn("sentItem")(function* (
  itemId: string,
  runId: string,
  text: string,
  input: Record<string, unknown> = {},
  { status = "completed", thread = threadId, toolName = "mcp__t3-code__send_to_user" } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const at = nextAt();
  const payload = {
    id: itemId,
    threadId: thread,
    runId,
    type: "dynamic_tool",
    status,
    startedAt: at,
    updatedAt: at,
    toolName,
    input: { message: text, ...input },
    ...(status === "completed"
      ? { output: { sentMessage: text, message: "Shown to the user. Don't repeat it." } }
      : {}),
  };
  yield* sql`
    INSERT INTO orchestration_v2_projection_turn_items (
      turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json
    ) VALUES (${itemId}, ${thread}, ${runId}, 1, 'dynamic_tool', ${status}, ${at},
      ${JSON.stringify(payload)})
    ON CONFLICT (turn_item_id) DO UPDATE SET
      status = excluded.status, updated_at = excluded.updated_at,
      payload_json = excluded.payload_json
  `;
});

/** A message's turn item, as t3_thread_read gives its `itemId`. */
const messageItem = Effect.fn("messageItem")(function* (
  itemId: string,
  messageId: string,
  runId: string,
  role: "user" | "assistant",
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO orchestration_v2_projection_turn_items (
      turn_item_id, thread_id, run_id, ordinal, type, status, updated_at, payload_json
    ) VALUES (${itemId}, ${threadId}, ${runId}, 1, ${`${role}_message`}, 'completed', ${nextAt()},
      ${JSON.stringify({ id: itemId, type: `${role}_message`, messageId })})
  `;
});

const pinsBy = Effect.fn("pinsBy")(function* () {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  return (yield* decisions.snapshot(threadId)).pinned.map((row) => [
    row.messageId,
    row.kind,
    row.pinnedBy,
    row.firstLine,
  ]);
});

it.effect(
  "pins a send_to_user message whose call asked to, as the agent's, once: an Unpin stays, a rewind drops it",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed", nextAt());
      yield* message("u1", "r1", "user", "Draft the diff.");
      yield* sentItem("s1", "r1", "## The diff\n\n```diff\n+a\n```", { pin: true });
      yield* sentItem("s2", "r1", "Plain status, no pin.");
      // Still running: read again once it finishes.
      yield* sentItem("s3", "r1", "Later.", { pin: true }, { status: "running" });
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(yield* pinsBy(), [["s1", "sent", "agent", "## The diff"]]);

      // The person unpins it: the next walk passes it, so it stays unpinned.
      yield* decisions.setPinned({
        threadId,
        messageId: MessageId.make("s1"),
        pinned: false,
        kind: "sent",
      });
      yield* sentItem("s3", "r1", "Later.", { pin: true });
      yield* decisions.sync(threadId);
      assert.deepEqual(yield* pinsBy(), [["s3", "sent", "agent", "Later."]]);
      yield* decisions.sync(threadId);
      assert.deepEqual(yield* pinsBy(), [["s3", "sent", "agent", "Later."]]);

      // A person may pin a sent row too; an edit that rewinds r1 takes both away.
      yield* decisions.setPinned({
        threadId,
        messageId: MessageId.make("s2"),
        pinned: true,
        kind: "sent",
      });
      assert.deepEqual(yield* pinsBy(), [
        ["s2", "sent", "user", "Plain status, no pin."],
        ["s3", "sent", "agent", "Later."],
      ]);
      yield* rewind("r1");
      assert.deepEqual(yield* pinsBy(), []);
      assert.isTrue(yield* decisions.sync(threadId));
      const sql = yield* SqlClient.SqlClient;
      const [count] = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM fork_thread_pinned_messages
      `;
      assert.strictEqual(count?.count, 0);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "pins by a t3_thread_read item a user message, a reply and a send_to_user message, and refuses the rest",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const other = ThreadId.make("thread-other");
      yield* seed();
      yield* seed(null, other);
      yield* run("r1", 1, "completed", nextAt());
      yield* message("u1", "r1", "user", "Ship it.");
      yield* messageItem("item-u1", "u1", "r1", "user");
      yield* message("a1", "r1", "assistant", "Shipped.");
      yield* messageItem("item-a1", "a1", "r1", "assistant");
      yield* sentItem("s1", "r1", "The release notes.");
      yield* sentItem("tool", "r1", "x", {}, { toolName: "mcp__t3-code__t3_thread_list" });
      yield* sentItem("elsewhere", "r1", "Theirs.", {}, { thread: other });
      // The person pinned u1 first: the agent's pin leaves it the person's.
      yield* pin("u1");

      const agentPin = (itemId: string) => decisions.agentPin({ threadId, itemId });
      assert.deepEqual(yield* agentPin("item-u1"), { messageId: MessageId.make("u1") });
      assert.deepEqual(yield* agentPin("item-a1"), { messageId: MessageId.make("a1") });
      assert.deepEqual(yield* agentPin("s1"), { messageId: MessageId.make("s1") });
      assert.deepEqual(yield* pinsBy(), [
        ["u1", "message", "user", "Ship it."],
        ["a1", "message", "agent", "Shipped."],
        ["s1", "sent", "agent", "The release notes."],
      ]);

      const refusal = (itemId: string) =>
        Effect.flip(agentPin(itemId)).pipe(Effect.map((e) => e.message));
      assert.include(yield* refusal("tool"), "is not a message in this thread's chat");
      assert.include(yield* refusal("missing"), "This thread has no item missing");
      assert.include(yield* refusal("elsewhere"), "This thread has no item elsewhere");
      yield* rewind("r1");
      assert.include(yield* refusal("item-a1"), "an edit rewound it");
      // A rewound send_to_user message is refused as rewound too, not as no message at all.
      assert.include(yield* refusal("s1"), "an edit rewound it");
      const [count] = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM fork_thread_pinned_messages
      `;
      assert.strictEqual(count?.count, 3);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("refuses a side chat's inherited item, naming the parent thread that holds it", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const side = ThreadId.make("thread-side");
    const family = { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId };
    yield* seed(null, threadId, { lineage: family });
    yield* seed(null, side, {
      lineage: {
        ...family,
        parentThreadId: threadId,
        relationshipToParent: "fork",
        sideChat: true,
      },
    });
    yield* run("r1", 1, "completed", nextAt());
    yield* message("a1", "r1", "assistant", "Shipped.");
    yield* messageItem("item-a1", "a1", "r1", "assistant");

    // t3_thread_read on the side chat lists item-a1 with `sourceThreadId` the parent.
    const refused = yield* Effect.flip(decisions.agentPin({ threadId: side, itemId: "item-a1" }));
    assert.include(refused.message, `Item item-a1 is in thread ${threadId}; pin it there`);
    assert.deepEqual(yield* decisions.agentPin({ threadId, itemId: "item-a1" }), {
      messageId: MessageId.make("a1"),
    });

    // A deleted parent is named nowhere: the refusal is the unknown item's.
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE orchestration_v2_projection_threads
      SET deleted_at = '2026-01-01T00:00:00.000Z' WHERE thread_id = ${threadId}
    `;
    const gone = yield* Effect.flip(decisions.agentPin({ threadId: side, itemId: "item-a1" }));
    assert.include(gone.message, "This thread has no item item-a1 to pin");
    assert.notInclude(gone.message, threadId);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("pins no send_to_user message whose run was rewound before the first walk", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed", nextAt());
    yield* message("u1", "r1", "user", "Draft the diff.");
    yield* sentItem("s1", "r1", "The diff.", { pin: true });
    yield* rewind("r1");
    yield* decisions.sync(threadId);
    const [count] = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM fork_thread_pinned_messages
    `;
    assert.strictEqual(count?.count, 0);
  }).pipe(Effect.provide(withDecisions)),
);

// Label lines the pattern cannot read (FORK.md, "Label lines the pattern cannot read"): the finder model
// reads such a reply, and a line nothing could read warns on the Tracker.
const isFind = (prompt: string) => prompt.startsWith(FIND_SYSTEM);
const finding = (...found: ReadonlyArray<{ label: string; keywords: string; text: string }>) =>
  JSON.stringify(found);
// A label line in no question's shape: a bold lead-in, which only the finder reads (a shaped line is read
// wherever it stands, so prose around one no longer hides it).
const Q7_LINE = "- **Push fork/main, Q7:** Force-push it?";
const ABOVE_PROSE = ["Rebased.", "", Q7_LINE, "", "I'll wait for your answer before pushing."].join(
  "\n",
);
// Q7 asked in the rule's shape, read by pattern.
const Q7_ASKED = "Q7, push fork/main: Force-push it? My pick is yes: the backup is pushed.";
const unreadLines = Effect.fn("unreadLines")(function* () {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  return (yield* decisions.snapshot(threadId)).unreadLines.map((line) => [
    line.messageId,
    line.label,
    line.line,
  ]);
});
// The thread's first pass, before any reply: a never-read thread's backlog goes to no model (Q38).
const firstPass = Effect.fn("firstPass")(function* () {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  yield* seed();
  yield* run("r1", 1, "completed");
  yield* message("u1", "r1", "user", "Rebase it.");
  yield* decisions.sync(threadId);
});

it.effect("asks the finder only about a reply with a label line the pattern did not read", () => {
  const finds: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* firstPass();
    // Every label line read by the pattern, or a label only inside a sentence: no call.
    yield* message("a1", "r1", "assistant", REPLY);
    yield* run("r2", 2, "completed");
    yield* message("a2", "r2", "assistant", "Done. As Q4 decided, the run resumed; Q5 waits.");
    assert.isTrue(yield* decisions.sync(threadId));
    assert.deepEqual(finds, []);

    // A bold lead-in: the finder is sent that line and the lines below it, not the reply, and lists it
    // in its key words and question, as the lead-in holds no line that starts with the label.
    yield* run("r3", 3, "completed");
    yield* message("a3", "r3", "assistant", ABOVE_PROSE);
    assert.isTrue(yield* decisions.sync(threadId));
    assert.strictEqual(finds.length, 1);
    assert.include(finds[0], `The reply:\n<<<\n${Q7_LINE}\n\nI'll wait`);
    assert.notInclude(finds[0], "Rebased.");
    assert.isTrue(
      finds[0]?.endsWith(
        '\n\nReply with exactly {"transcription":"<that JSON list, as a string>"}, nothing else.',
      ),
    );
    const q7 = yield* question("Q7");
    assert.deepEqual(
      [q7?.keyWords, q7?.question, q7?.pick, q7?.sourceMessageId, q7?.state],
      ["push fork/main", "Force-push it?", "", "a3", "open"],
    );

    // A status line of a label the thread has: no pick, so it could change nothing. No call (Fable's
    // P2-1, PR #28), and no warning.
    yield* run("r4", 4, "completed");
    yield* message("a4", "r4", "assistant", "Q5 is recorded.\n\nNothing else changed.");
    yield* decisions.sync(threadId);
    assert.strictEqual(finds.length, 1);
    assert.deepEqual(yield* unreadLines(), []);

    // A status line of a label it has not seen may still be a question: the finder reads it as asking
    // nothing, so no row and no warning. A label it lists that it was not sent (Q4's line lists a
    // label as still open, which session-kit reads as no question) is dropped.
    yield* decisions.dismiss(yield* target("Q4"));
    yield* run("r5", 5, "completed");
    yield* message("a5", "r5", "assistant", "Q9 is recorded.\n\nQ4 is still open.\n\nDone.");
    yield* decisions.sync(threadId);
    assert.strictEqual(finds.length, 2);
    assert.deepEqual(yield* states(), { Q7: "open", Q4: "dismissed", Q5: "open" });
    assert.deepEqual(yield* unreadLines(), []);
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.sync(() => {
          if (!isFind(prompt)) return verdict([]);
          finds.push(prompt);
          return prompt.includes(Q7_LINE)
            ? finding({ label: "Q7", keywords: "push fork/main", text: "Force-push it?" })
            : prompt.includes("Q4 is still open")
              ? finding({ label: "Q4", keywords: "follow", text: "Resume it?" })
              : finding();
        }),
      ),
    ),
  );
});

// session-kit's shapes as the panels get them: a list-marked line with a lowercase pick and no reason,
// read above a prose line, and a fact question, whose empty pick hides Accept.
it.effect(
  "reads every shaped line by pattern, a fact question and a list-marked one included",
  () => {
    const finds: string[] = [];
    return Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* firstPass();
      yield* message(
        "a1",
        "r1",
        "assistant",
        [
          "- Q4, merge: Merge now? my pick is yes.",
          "",
          "That is the last one.",
          "",
          "Q5, cluster: What is it called?",
        ].join("\n"),
      );
      yield* decisions.sync(threadId);
      const parts = (
        q: { keyWords: string; question: string; pick: string; reason: string } | undefined,
      ) => [q?.keyWords, q?.question, q?.pick, q?.reason];
      assert.deepEqual(parts(yield* question("Q4")), ["merge", "Merge now?", "yes", ""]);
      assert.deepEqual(parts(yield* question("Q5")), ["cluster", "What is it called?", "", ""]);
      assert.deepEqual(finds, []);
      assert.deepEqual(yield* unreadLines(), []);
    }).pipe(
      Effect.provide(
        decisionsWith((prompt) =>
          Effect.sync(() => {
            if (isFind(prompt)) finds.push(prompt);
            return isFind(prompt) ? finding() : verdict([]);
          }),
        ),
      ),
    );
  },
);

it.effect("warns of a label line no reading took, until a later reply asks it readably", () => {
  const finds: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* firstPass();
    yield* message("a1", "r1", "assistant", ABOVE_PROSE);
    assert.isTrue(yield* decisions.sync(threadId));
    assert.strictEqual(finds.length, 1);
    assert.deepEqual(yield* states(), {});
    assert.deepEqual(yield* unreadLines(), [["a1", "Q7", Q7_LINE]]);

    // A later reply asks Q7 as a fact question, read by pattern: recorded as a new label, that asking
    // clears it, with no call.
    yield* run("r2", 2, "completed");
    yield* message("a2", "r2", "assistant", "Done.\n\nQ7, push fork/main: Still waiting on you?");
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* states(), { Q7: "open" });
    assert.deepEqual(yield* unreadLines(), []);

    // Q7 now has a row, so a later unread line of it can change nothing: no call, and no warning (a
    // known label's unread line never warns, so nothing is left for a re-ask to clear).
    yield* run("r3", 3, "completed");
    yield* message("a3", "r3", "assistant", ABOVE_PROSE);
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* unreadLines(), []);
    assert.strictEqual(finds.length, 1);
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        isFind(prompt)
          ? Effect.sync(() => finds.push(prompt)).pipe(Effect.andThen(offline()))
          : Effect.succeed(verdict([])),
      ),
    ),
  );
});

// A label first asked earlier in the same batch has no row when its later unread line goes to the finder,
// so a reply's question can warn while it is open; its answer ends the warning, as for an asked question.
it.effect("ends a reply question's unread-line warning once the question is answered", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* firstPass();
    yield* message("a1", "r1", "assistant", `Rebased.\n\n${Q7_ASKED}`);
    yield* run("r2", 2, "completed");
    yield* message("a2", "r2", "assistant", ABOVE_PROSE);
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* states(), { Q7: "open" });
    assert.deepEqual(
      (yield* decisions.snapshot(threadId)).unreadLines.map((line) => [
        line.messageId,
        line.label,
        line.kind,
      ]),
      [["a2", "Q7", "unreadable"]],
    );
    yield* run("r3", 3, "completed");
    yield* message("u3", "r3", "user", "Q7: yes");
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* states(), { Q7: "answered" });
    assert.deepEqual(yield* unreadLines(), []);
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) => (isFind(prompt) ? offline() : Effect.succeed(verdict([])))),
    ),
  ),
);

// session-kit's findPrompt sends whole excerpts from the first, each cut to 600 characters, within 4000: a
// line whose excerpt did not fit warns, whatever the finder says.
it.effect("warns of a label line whose excerpt the finder is not sent", () => {
  const finds: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* firstPass();
    const long = Array.from({ length: 9 }, (_, n) => `Q${n + 1}: ${"x".repeat(700)}`).join("\n\n");
    yield* message("a1", "r1", "assistant", long);
    yield* decisions.sync(threadId);
    assert.strictEqual(finds.length, 1);
    assert.include(finds[0], "Q6: x");
    assert.notInclude(finds[0], "Q7: x");
    // Q1 is listed; Q2 to Q6 were sent and read as asking nothing; Q7 to Q9 never reached the finder.
    assert.deepEqual(Object.keys(yield* states()), ["Q1"]);
    assert.deepEqual(
      (yield* unreadLines()).map(([, label]) => label),
      ["Q7", "Q8", "Q9"],
    );
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.sync(() => {
          if (!isFind(prompt)) return verdict([]);
          finds.push(prompt);
          return finding({ label: "Q1", keywords: "long", text: "Long?" });
        }),
      ),
    ),
  );
});

it.effect(
  "takes a rewound reply's unread lines out, and brings back one a rewound asking cleared",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* firstPass();
      yield* run("r2", 2, "completed", nextAt());
      yield* message("a2", "r2", "assistant", ABOVE_PROSE);
      yield* decisions.sync(threadId);
      assert.deepEqual(yield* unreadLines(), [["a2", "Q7", Q7_LINE]]);
      yield* run("r3", 3, "completed", nextAt());
      yield* message("a3", "r3", "assistant", `Rebased again.\n\n${Q7_ASKED}`);
      yield* decisions.sync(threadId);
      assert.deepEqual(yield* unreadLines(), []);

      // The asking that cleared a2's line is rewound: the warning is back, as Q7 is no longer asked.
      yield* rewind("r3");
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(yield* states(), {});
      assert.deepEqual(yield* unreadLines(), [["a2", "Q7", Q7_LINE]]);

      // a2 itself is rewound: shown no more even before the sync deletes it, and the sync says so.
      yield* rewind("r2");
      assert.deepEqual(yield* unreadLines(), []);
      assert.isTrue(yield* decisions.sync(threadId));
      const sql = yield* SqlClient.SqlClient;
      const [left] = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM fork_thread_decision_finder_lines
    `;
      assert.strictEqual(left?.count, 0);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("asks the finder once per reply, even when a restart cut the call short", () =>
  Effect.gen(function* () {
    const asked = yield* Queue.unbounded<void>();
    yield* Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* firstPass();
      yield* message("a1", "r1", "assistant", ABOVE_PROSE);
      // The server stops while the finder still thinks: nothing of the reply is applied.
      const syncing = yield* Effect.forkChild(decisions.sync(threadId));
      yield* Queue.take(asked);
      yield* Fiber.interrupt(syncing);
      assert.deepEqual(yield* unreadLines(), []);
      // The next sync reads the reply again, but does not ask again: the line warns instead.
      assert.isTrue(yield* decisions.sync(threadId));
      assert.deepEqual(yield* unreadLines(), [["a1", "Q7", Q7_LINE]]);
      assert.isFalse(yield* decisions.sync(threadId));
      assert.strictEqual(yield* Queue.size(asked), 0);
    }).pipe(
      Effect.provide(
        decisionsWith((prompt) =>
          isFind(prompt)
            ? Queue.offer(asked, undefined).pipe(Effect.andThen(Effect.never))
            : Effect.succeed(verdict([])),
        ),
      ),
    );
  }),
);

// Fable's P3 (PR #28, round 2): after the restart the line's label has a row, so no line is left to send;
// the reply was tried, and its `pending` line must still be ended.
it.effect("ends a cut-short reply's pending lines when their labels gained rows meanwhile", () =>
  Effect.gen(function* () {
    const asked = yield* Queue.unbounded<void>();
    yield* Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const sql = yield* SqlClient.SqlClient;
      yield* firstPass();
      yield* message("a1", "r1", "assistant", "Rebased.\n\nQ9: tidy it?\n\nDone.");
      const syncing = yield* Effect.forkChild(decisions.sync(threadId));
      yield* Queue.take(asked);
      yield* Fiber.interrupt(syncing);
      // An agent's tool records Q9 while the server is down.
      yield* sql`
        INSERT INTO fork_thread_decision_questions (
          thread_id, label, label_number, text, source_message_id, asked_at, state
        ) VALUES (${threadId}, 'Q9', 9, 'Q9: tidy it?', 'a1', '2026-01-01T00:00:00.000Z', 'open')
      `;
      yield* decisions.sync(threadId);
      const left = yield* sql<{ readonly state: string }>`
        SELECT state FROM fork_thread_decision_finder_lines WHERE thread_id = ${threadId}
      `;
      assert.deepEqual(left, []);
      assert.deepEqual(yield* unreadLines(), []);
      assert.strictEqual(yield* Queue.size(asked), 0);
    }).pipe(
      Effect.provide(
        decisionsWith((prompt) =>
          isFind(prompt)
            ? Queue.offer(asked, undefined).pipe(Effect.andThen(Effect.never))
            : Effect.succeed(verdict([])),
        ),
      ),
    );
  }),
);

it.effect("asks the finder nothing about a never-read thread's backlog", () => {
  const finds: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", ABOVE_PROSE);
    yield* decisions.sync(threadId);
    assert.deepEqual(finds, []);
    assert.deepEqual(yield* unreadLines(), []);
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.sync(() => {
          if (isFind(prompt)) finds.push(prompt);
          return verdict([]);
        }),
      ),
    ),
  );
});

// Sol's P1 (PR #28): a line of the label that does not hold the finder's question (a status line) never
// stands for it; the row is the finder's key words and question.
it.effect("records a found question in the finder's words when its line does not hold it", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* firstPass();
    yield* message(
      "a1",
      "r1",
      "assistant",
      "Q7 waits on the backup.\n\nI'll wait for your answer.",
    );
    yield* decisions.sync(threadId);
    const q7 = yield* question("Q7");
    assert.deepEqual(
      [q7?.keyWords, q7?.question, q7?.pick, q7?.sourceMessageId],
      ["push fork/main", "Force-push it?", "", "a1"],
    );
    assert.deepEqual(yield* unreadLines(), []);
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.succeed(
          isFind(prompt)
            ? finding({ label: "Q7", keywords: "push fork/main", text: "Force-push it?" })
            : verdict([]),
        ),
      ),
    ),
  ),
);

// Sol's P2 and Fable's P3 (PR #28): the rewind re-reads the replies left, and must see the finder's Q7.
it.effect("keeps a question the finder found when a later re-ask of it is rewound", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* firstPass();
    yield* run("r2", 2, "completed", nextAt());
    yield* message("a2", "r2", "assistant", ABOVE_PROSE);
    yield* decisions.sync(threadId);
    assert.strictEqual((yield* question("Q7"))?.sourceMessageId, "a2");
    yield* run("r3", 3, "completed", nextAt());
    yield* message(
      "a3",
      "r3",
      "assistant",
      "Rebased again.\n\nQ7, push fork/main: Push it now? My pick is no: wait for CI.",
    );
    yield* decisions.sync(threadId);
    assert.strictEqual((yield* question("Q7"))?.pick, "no");

    yield* rewind("r3");
    assert.isTrue(yield* decisions.sync(threadId));
    const q7 = yield* question("Q7");
    assert.deepEqual(
      [q7?.state, q7?.sourceMessageId, q7?.question, q7?.pick],
      ["open", "a2", "Force-push it?", ""],
    );

    // a2 itself is rewound: what the finder found in it goes with it, and Q7 with that.
    yield* rewind("r2");
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* states(), {});
    const sql = yield* SqlClient.SqlClient;
    const [left] = yield* sql<{ readonly count: number }>`
      SELECT COUNT(*) AS count FROM fork_thread_decision_finder_lines
    `;
    assert.strictEqual(left?.count, 0);
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.succeed(
          isFind(prompt)
            ? finding({ label: "Q7", keywords: "push fork/main", text: "Force-push it?" })
            : verdict([]),
        ),
      ),
    ),
  ),
);

// Fable's P2-2 (PR #28): a warning no asking will clear (a status line while the finder was down, or a
// question answered in the chat) has a way out.
it.effect("dismisses an unread line's warning, and refuses one that no longer warns", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* firstPass();
    yield* message("a1", "r1", "assistant", ABOVE_PROSE);
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* unreadLines(), [["a1", "Q7", Q7_LINE]]);
    const published = yield* decisions
      .subscribe(threadId)
      .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
    yield* Effect.yieldNow;
    const line = { threadId, messageId: MessageId.make("a1"), lineNumber: 3 };
    yield* decisions.dismissUnreadLine(line);
    const [, after] = yield* Fiber.join(published);
    assert.deepEqual(after?.unreadLines, []);
    assert.deepEqual(yield* unreadLines(), []);
    const again = yield* Effect.flip(decisions.dismissUnreadLine(line));
    assert.include(again.message, "no longer warns");

    // A later asking of Q7 records it, and leaves the dismissed line as it is.
    yield* run("r2", 2, "completed");
    yield* message("a2", "r2", "assistant", `Rebased again.\n\n${Q7_ASKED}`);
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* states(), { Q7: "open" });
    assert.deepEqual(yield* unreadLines(), []);
  }).pipe(Effect.provide(withDecisions)),
);

// A known label's unread line goes to no finder (readUnreadLines' known-label skip), so it cannot reopen
// an answer, Q46's or any other.
it.effect("leaves an answer as it is when a later reply's unread line names its label", () => {
  const finds: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* firstPass();
    yield* message("a1", "r1", "assistant", `Rebased.\n\n${Q7_ASKED}`);
    yield* decisions.sync(threadId);
    yield* run("r2", 2, "completed");
    yield* message("u2", "r2", "user", "Update the design.");
    yield* run("r3", 3, "running", "2026-01-02T00:05:00.000Z");
    yield* message("u3", "r3", "user", "Q7: yes");
    yield* message("a2", "r2", "assistant", ABOVE_PROSE);
    yield* decisions.sync(threadId);
    const kept = yield* question("Q7");
    assert.deepEqual([kept?.state, kept?.answerMessageId], ["answered", "u3"]);
    assert.deepEqual(finds, []);
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.sync(() => {
          if (!isFind(prompt)) return verdict(prompt.includes("Q7: yes") ? ["Q7"] : []);
          finds.push(prompt);
          return finding({ label: "Q7", keywords: "push fork/main", text: "Force-push it?" });
        }),
      ),
    ),
  );
});

// A question as an agent asks it through t3_question's `ask` (FORK.md, "Asked through t3_question").
const ASKED = {
  key: "cache database",
  question: "Which database should the cache use?",
  options: [{ label: "Postgres" }, { label: "SQLite", detail: "one file, no server" }],
  pick: "SQLite",
  reason: "nothing else needs a server.",
};

// What a thread holds of asked questions and recorded choices, by count.
const rowsOf = Effect.fn("rowsOf")(function* (id: ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  const [questions] = yield* sql<{ readonly n: number }>`
    SELECT COUNT(*) AS n FROM fork_thread_decision_questions WHERE thread_id = ${id}
  `;
  const [choices] = yield* sql<{ readonly n: number }>`
    SELECT COUNT(*) AS n FROM fork_thread_decided_without_asking WHERE thread_id = ${id}
  `;
  return [questions?.n, choices?.n];
});

// An agent's call, a minute after the last message, from the run that is running: tool calls happen mid-run.
const askNow = Effect.fn("askNow")(function* (
  questions: ReadonlyArray<ThreadDecisions.ThreadQuestionAsk["questions"][number]>,
) {
  yield* TestClock.setTime(Date.parse(nextAt()));
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  return yield* decisions.ask({ threadId, questions });
});

const decideNow = Effect.fn("decideNow")(function* (
  items: Parameters<ThreadDecisions.ThreadDecisions["Service"]["decided"]>[0]["items"],
) {
  yield* TestClock.setTime(Date.parse(nextAt()));
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  yield* decisions.decided({ threadId, items });
});

it.effect(
  "refuses an ask or a decided that breaks a rule, saying what to change, and records none",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "running", nextAt());
      const refused = (questions: ReadonlyArray<Parameters<typeof askNow>[0][number]>) =>
        Effect.flip(askNow(questions)).pipe(Effect.map((error) => error.message.split("\n")));
      assert.deepEqual(yield* refused([]), ["not asked:", "questions: give 1 to 10."]);
      assert.deepEqual(
        yield* refused([
          { ...ASKED, key: "database" },
          { ...ASKED, key: "cache: database", question: "Which? My pick is SQLite" },
          { ...ASKED, options: [{ label: "SQLite" }] },
          { ...ASKED, options: [{ label: "SQLite: one file" }, { label: "Postgres" }] },
          { ...ASKED, pick: "MySQL", reason: " " },
          {
            ...ASKED,
            options: [{ label: "SQLite" }, { label: "sqlite" }],
            context: "x".repeat(1201),
          },
          { ...ASKED, blocks: " ", label: "Q2" },
          { ...ASKED, label: "Q2" },
          // One line each: the row's text is one line in the reply shape, and the judge reads one per line.
          {
            ...ASKED,
            key: "cache\ndatabase",
            question: "Which one?\nQ9, other: Shall I?",
            reason: "it is\rsimplest.", // a lone carriage return breaks the line as well
            blocks: "the\ndeploy",
          },
          // Labels that differ only as matching ignores: the second could never be chosen.
          { ...ASKED, options: [{ label: "Ship it" }, { label: "ship  it!" }], pick: "Ship it" },
        ]),
        [
          "not asked:",
          'questions[0].key: two or three words, one line, no colon, at most 40 characters ("table name").',
          'questions[1].key: two or three words, one line, no colon, at most 40 characters ("table name").',
          'questions[1].question: leave out "My pick is"; give the pick and reason as fields.',
          "questions[2].options: give 2 to 5, or none.",
          "questions[3].options[0].label: one line, no colon followed by a space or at its end, at most 40 characters.",
          "questions[3].pick: must be one of the options' labels, as written there.",
          "questions[4].reason: why the pick, one line, at most 500 characters.",
          "questions[4].pick: must be one of the options' labels, as written there.",
          "questions[5].context: omit it, or at most 1200 characters.",
          'questions[5].options[1].label: "sqlite" reads as an earlier option (case, spacing and trailing punctuation do not count); change its words.',
          "questions[6].blocks: omit it, or say what waits on the answer in one line of at most 200 characters.",
          "questions[7].label: Q2 is asked twice in this call.",
          'questions[8].key: two or three words, one line, no colon, at most 40 characters ("table name").',
          "questions[8].question: one question that stands alone, on one line (more goes in context), at most 1000 characters.",
          "questions[8].reason: why the pick, one line, at most 500 characters.",
          "questions[8].blocks: omit it, or say what waits on the answer in one line of at most 200 characters.",
          'questions[9].options[1].label: "ship  it!" reads as an earlier option (case, spacing and trailing punctuation do not count); change its words.',
        ],
      );
      // Read as shapeOf reads it, bold marks removed: these split at their colon, a time does not.
      assert.deepEqual(
        yield* refused([
          {
            ...ASKED,
            options: [{ label: "**Option A:** Postgres" }, { label: "Wait for 08:00" }],
            pick: "Wait for 08:00",
          },
          { ...ASKED, options: [{ label: "foo:**" }, { label: "SQLite" }], pick: "foo:**" },
          // No "My pick is" as written, but read as the shape reads it (bold dropped, spaces collapsed) the
          // question holds one, so the line would split inside the question.
          { ...ASKED, question: "Which one, if my **pick** is wrong?" },
          { ...ASKED, question: "Which one, if my  pick is wrong?" },
        ]),
        [
          "not asked:",
          "questions[0].options[0].label: one line, no colon followed by a space or at its end, at most 40 characters.",
          "questions[1].pick: your recommended answer, one line with no colon followed by a space or at its end, at most 200 characters.",
          "questions[1].options[0].label: one line, no colon followed by a space or at its end, at most 40 characters.",
          'questions[2]: the line "Q<n>, <key>: <question> My pick is <pick>: <reason>" would read back as another pick or question; keep "my pick is" out of the question, however written, and give the pick in words.',
          'questions[3]: the line "Q<n>, <key>: <question> My pick is <pick>: <reason>" would read back as another pick or question; keep "my pick is" out of the question, however written, and give the pick in words.',
        ],
      );
      // A re-ask names a question this agent asked through `ask`: not one a reply asked, nor one never asked.
      yield* run("r0", 0, "completed");
      yield* message("a0", "r0", "assistant", asks("Q1"));
      yield* decisions.sync(threadId);
      assert.deepEqual(
        yield* refused([
          { ...ASKED, label: "Q1" },
          { ...ASKED, label: "Q9" },
        ]),
        [
          "not asked:",
          "Q1 was asked in a reply; ask it again there, or ask a new question without `label`.",
          "Q9 is not a question you asked in this thread; leave `label` out to ask a new one.",
        ],
      );
      const notRecorded = yield* Effect.flip(
        decisions.decided({ threadId, items: ["Kept the index.", "two\nlines", " "] }),
      );
      assert.deepEqual(notRecorded.message.split("\n"), [
        "not recorded:",
        "items[1]: one line saying what you chose, at most 300 characters.",
        "items[2]: one line saying what you chose, at most 300 characters.",
      ]);
      assert.deepEqual(yield* rowsOf(threadId), [1, 0]);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("numbers asked questions after every label the thread holds, asked in text or here", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const sql = yield* SqlClient.SqlClient;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* decisions.sync(threadId);
    yield* run("r2", 2, "running", nextAt());
    const first = yield* askNow([
      ASKED,
      {
        key: "merge now",
        question: "Merge it now?",
        pick: "yes",
        reason: "CI is green.",
        oneWay: true,
      },
    ]);
    const askedIn = first[0]?.askedIn ?? "";
    assert.match(askedIn, /^ask-/);
    assert.deepEqual(first, [
      { label: "Q6", askedIn, state: "open", answer: null, replaced: [] },
      { label: "Q7", askedIn, state: "open", answer: null, replaced: [] },
    ]);
    const q6 = yield* question("Q6");
    assert.deepEqual(
      [q6?.origin, q6?.keyWords, q6?.question, q6?.pick, q6?.reason, q6?.sourceMessageId],
      ["tool", "cache database", ASKED.question, "SQLite", ASKED.reason, askedIn],
    );
    // The pick's option first: the card numbers them in this order, and so do the judge and `list`.
    assert.deepEqual(q6?.options, [
      { label: "SQLite", detail: "one file, no server" },
      { label: "Postgres" },
    ]);
    const q7 = yield* question("Q7");
    assert.deepEqual([q7?.options, q7?.oneWay, q7?.context, q7?.blocks], [null, true, null, null]);
    // A reply's label after them, then a warned line's: each is taken.
    yield* run("r2", 2, "completed", nextAt());
    yield* run("r3", 3, "completed", nextAt());
    yield* message("a3", "r3", "assistant", asks("Q8"));
    yield* decisions.sync(threadId);
    yield* sql`
      INSERT INTO fork_thread_decision_finder_lines (thread_id, message_id, line_number, label, line, state)
      VALUES (${threadId}, 'a3', 9, 'Q12', 'Q12 is open', 'unread')
    `;
    yield* run("r4", 4, "running", nextAt());
    assert.deepEqual(
      (yield* askNow([ASKED])).map((asked) => asked.label),
      ["Q13"],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "closes an asked question from the user's message as a reply's, with the option it chose",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "running", nextAt());
      yield* askNow([
        ASKED,
        { ...ASKED, key: "log database" },
        { ...ASKED, key: "queue database" },
      ]);
      yield* run("r1", 1, "completed", nextAt());
      yield* message("a1", "r1", "assistant", "Asked in the Tracker.");
      yield* run("r2", 2, "completed", nextAt());
      // The option button's line, typed in another case; a bare yes; and words that are no option.
      yield* message("u2", "r2", "user", "Q1: postgres.\nQ2: yes\nQ3: whichever is cheaper");
      yield* decisions.sync(threadId);
      const closed = (yield* decisions.snapshot(threadId)).questions.map((q) => [
        q.label,
        q.state,
        q.matchedOption,
      ]);
      assert.deepEqual(closed, [
        ["Q1", "answered", "Postgres"],
        ["Q2", "answered", "SQLite"],
        ["Q3", "answered", null],
      ]);
      const [q1] = yield* decisions.agentQuestions(threadId);
      assert.deepEqual(
        [q1?.label, q1?.answer, q1?.matchedOption, q1?.answeredBy, q1?.pick, q1?.options],
        // Stored the pick first, as the card numbers them.
        [
          "Q1",
          "Q1: postgres.",
          "Postgres",
          "user",
          "SQLite",
          [{ label: "SQLite", detail: "one file, no server" }, { label: "Postgres" }],
        ],
      );
      // "Go with your picks" takes the newest asking's picks, as for a reply's questions; one run's calls,
      // each with its own `askedIn`, are one asking.
      yield* run("r3", 3, "running", nextAt());
      yield* askNow([{ ...ASKED, key: "next database" }]);
      yield* askNow([{ ...ASKED, key: "other database" }]);
      yield* run("r3", 3, "completed", nextAt());
      assert.deepEqual(
        (yield* decisions.snapshot(threadId)).questions
          .filter((q) => q.state === "open")
          .map((q) => [q.label, q.askedInRun]),
        [
          ["Q5", "r3"],
          ["Q4", "r3"],
        ],
      );
      yield* run("r4", 4, "completed", nextAt());
      yield* message("u4", "r4", "user", "go with your picks");
      yield* decisions.sync(threadId);
      const [q4, q5] = [yield* question("Q4"), yield* question("Q5")];
      assert.deepEqual(
        [q4?.state, q4?.matchedOption, q5?.state, q5?.matchedOption],
        ["answered", "SQLite", "answered", "SQLite"],
      );
      // The agent's answer in the user's words reads the same way.
      yield* run("r5", 5, "running", nextAt());
      yield* askNow([{ ...ASKED, key: "last database" }]);
      yield* run("r6", 6, "completed", nextAt());
      yield* message("u6", "r6", "user", "postgres, please");
      yield* decisions.settle({
        ...(yield* listed("Q6")),
        action: "answer",
        words: "postgres",
        source: "u6",
      });
      const q6 = (yield* decisions.agentQuestions(threadId)).find((q) => q.label === "Q6");
      assert.deepEqual(
        [q6?.matchedOption, q6?.answeredBy, q6?.answer],
        ["Postgres", "agent", "postgres"],
      );
    }).pipe(Effect.provide(withDecisions)),
);

// The Tracker's Show on an asking jumps to this reply (FORK.md, "Show for an asked question").
it.effect(
  "names an asking run's reply once the run ends and the reply is done, publishes it, and drops it on a rewind",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const sql = yield* SqlClient.SqlClient;
      const reply = Effect.fn("reply")(function* (label: string) {
        return (yield* question(label))?.askedInRunReply;
      });
      yield* seed();
      yield* run("r1", 1, "running", nextAt());
      yield* askNow([ASKED]);
      // Narration while the run goes on is no reply yet.
      yield* message("a1", "r1", "assistant", "Asked in the Tracker; reading the cache code.");
      yield* decisions.sync(threadId);
      assert.isNull(yield* reply("Q1"));
      // Ended, its last message still streaming: none until it is done.
      yield* run("r1", 1, "completed", nextAt());
      yield* message("a2", "r1", "assistant", "The cache code is read.", {}, true);
      assert.isNull(yield* reply("Q1"));
      yield* sql`UPDATE orchestration_v2_projection_messages SET streaming = 0 WHERE message_id = 'a2'`;
      // The reply changes no row, yet clients are told.
      assert.isTrue(yield* decisions.sync(threadId));
      assert.strictEqual(yield* reply("Q1"), "a2");
      // A steer the user sent after it is no reply (the role filter).
      yield* message("s1", "r1", "user", "Also look at the index.");
      assert.strictEqual(yield* reply("Q1"), "a2");
      // The run's last reply by time, though its id sorts first (the order).
      yield* message("a0", "r1", "assistant", "The index is read too.");
      assert.isTrue(yield* decisions.sync(threadId));
      assert.strictEqual(yield* reply("Q1"), "a0");
      // A later run's reply is not this asking's (the run filter), and its sync tells no one.
      yield* run("r2", 2, "completed", nextAt());
      yield* message("u2", "r2", "user", "Next.");
      yield* decisions.sync(threadId);
      yield* message("a3", "r2", "assistant", "Done.");
      assert.isFalse(yield* decisions.sync(threadId));
      assert.strictEqual(yield* reply("Q1"), "a0");
      // A call from no run has no reply.
      yield* askNow([{ ...ASKED, key: "log database" }]);
      assert.deepEqual([(yield* question("Q2"))?.askedInRun, yield* reply("Q2")], [null, null]);
      // A rewind takes the reply out of the transcript: shown before the next sync prunes the asking.
      yield* rewind("r1");
      assert.isNull(yield* reply("Q1"));
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "judges an asked question's answer with its options in the prompt, numbered as the card numbers them",
  () => {
    const prompts: string[] = [];
    return Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "running", nextAt());
      yield* askNow([ASKED]);
      yield* run("r1", 1, "completed", nextAt());
      // The judge reads a thread the fork has read before.
      yield* message("a1", "r1", "assistant", "Asked.");
      yield* decisions.sync(threadId);
      yield* run("r2", 2, "completed", nextAt());
      // The card shows the pick first, numbered 1, so "the first one" is the pick.
      yield* message("u2", "r2", "user", "the first one");
      yield* decisions.sync(threadId);
      const q1 = yield* question("Q1");
      assert.deepEqual([q1?.state, q1?.matchedOption], ["answered", null]);
      assert.include(
        prompts[0],
        "Which database should the cache use? My pick is SQLite: nothing else needs a server. (options: 1. SQLite; 2. Postgres)",
      );
      assert.deepEqual(
        (yield* decisions.agentQuestions(threadId))[0]?.options?.map((option) => option.label),
        ["SQLite", "Postgres"],
      );
    }).pipe(
      Effect.provide(
        decisionsWith((prompt) =>
          Effect.sync(() => {
            prompts.push(prompt);
            return verdict(["Q1"]);
          }),
        ),
      ),
    );
  },
);

it.effect(
  "leaves open a question asked again while the judge read the answer to its old wording",
  () => {
    // The agent's re-ask lands during the judge's call: `ask` takes no thread lock.
    let duringJudge: Effect.Effect<void> = Effect.void;
    return Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "running", nextAt());
      yield* askNow([ASKED]);
      yield* run("r1", 1, "completed", nextAt());
      yield* message("a1", "r1", "assistant", "Asked.");
      yield* decisions.sync(threadId);
      yield* run("r2", 2, "completed", nextAt());
      yield* message("u2", "r2", "user", "the second one");
      yield* TestClock.setTime(Date.parse(nextAt()));
      duringJudge = decisions
        .ask({
          threadId,
          questions: [{ ...ASKED, label: "Q1", question: "Which database for the shared cache?" }],
        })
        .pipe(Effect.asVoid, Effect.orDie);
      yield* decisions.sync(threadId);
      const q1 = yield* question("Q1");
      assert.deepEqual(
        [q1?.state, q1?.answerText, q1?.question],
        ["open", null, "Which database for the shared cache?"],
      );
    }).pipe(Effect.provide(decisionsWith(() => duringJudge.pipe(Effect.as(verdict(["Q1"]))))));
  },
);

it.effect(
  "re-asks an asked question as a new revision that reopens it, unless answered later",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const sql = yield* SqlClient.SqlClient;
      yield* seed();
      yield* run("r1", 1, "running", nextAt());
      const [first] = yield* askNow([ASKED]);
      yield* run("r1", 1, "completed", nextAt());
      yield* run("r2", 2, "completed", nextAt());
      yield* message("u2", "r2", "user", "Q1: Postgres");
      yield* decisions.sync(threadId);
      // A reply's line that the pattern skipped warns; the re-ask answers it.
      yield* sql`
      INSERT INTO fork_thread_decision_finder_lines (thread_id, message_id, line_number, label, line, state)
      VALUES (${threadId}, 'a9', 2, 'Q1', 'Q1 again', 'unread')
    `;
      yield* run("r3", 3, "running", nextAt());
      const [again] = yield* askNow([
        {
          ...ASKED,
          label: "Q1",
          question: "Which database should the cache use, now that it is shared?",
        },
      ]);
      assert.notStrictEqual(again?.askedIn, first?.askedIn);
      assert.deepEqual([again?.label, again?.state], ["Q1", "open"]);
      const q1 = yield* question("Q1");
      assert.deepEqual(
        [q1?.state, q1?.answerText, q1?.matchedOption, q1?.sourceMessageId, q1?.question],
        [
          "open",
          null,
          null,
          again?.askedIn,
          "Which database should the cache use, now that it is shared?",
        ],
      );
      assert.deepEqual((yield* decisions.snapshot(threadId)).unreadLines, []);
      const listedQ1 = (yield* decisions.agentQuestions(threadId)).find((q) => q.label === "Q1");
      assert.deepEqual(
        listedQ1?.revisions.map((revision) => revision.askedIn),
        [first?.askedIn, again?.askedIn],
      );
      assert.include(listedQ1?.revisions[0]?.text, "Which database should the cache use? My pick");
      // The first asking is no longer the question: settling it by that name is refused.
      const stale = yield* Effect.flip(
        decisions.settle({
          threadId,
          label: "Q1",
          askedIn: first?.askedIn ?? "",
          action: "drop",
          reason: "moot",
        }),
      );
      assert.strictEqual(
        stale.message,
        "not settled: Q1 was asked again since you listed it; list again.",
      );

      // An answer queued behind the calling run, which the agent has not seen, keeps the question closed.
      yield* run("r4", 4, "queued");
      yield* message("u4", "r4", "user", "Q1: SQLite");
      yield* run("r3", 3, "completed", nextAt());
      yield* decisions.sync(threadId);
      assert.strictEqual((yield* question("Q1"))?.state, "answered");
      // A question the kept re-ask below names in `replaces`: it stays open, as nothing asks in its place.
      const [other] = yield* askNow([{ ...ASKED, key: "other cache" }]);
      // Re-asked then, it stays as it is, wording and all, with no revision: the answer was to that wording.
      const rowOf = () =>
        sql`SELECT * FROM fork_thread_decision_questions WHERE thread_id = ${threadId} AND label = 'Q1'`;
      const revisionsOf = () =>
        sql`SELECT revision FROM fork_thread_decision_question_revisions WHERE thread_id = ${threadId}`;
      const [before, revisionsBefore] = [yield* rowOf(), yield* revisionsOf()];
      yield* run("r5", 5, "running", nextAt());
      yield* run("r4", 4, "queued");
      const [kept] = yield* askNow([
        {
          ...ASKED,
          label: "Q1",
          question: "Which database now?",
          options: [{ label: "Postgres" }, { label: "MySQL" }],
          pick: "Postgres",
          replaces: [other?.label ?? ""],
        },
      ]);
      assert.deepEqual(kept, {
        label: "Q1",
        askedIn: again?.askedIn ?? "",
        state: "answered",
        answer: "Q1: SQLite",
        replaced: [],
      });
      assert.deepEqual(yield* settledOf(other?.label ?? ""), ["open", null, false, null]);
      assert.deepEqual(yield* rowOf(), before);
      assert.deepEqual(yield* revisionsOf(), revisionsBefore);
      // So with no run running: the queued answer was still never seen.
      yield* run("r5", 5, "completed", nextAt());
      const [keptIdle] = yield* askNow([
        { ...ASKED, label: "Q1", question: "Which database now?" },
      ]);
      assert.strictEqual(keptIdle?.state, "answered");
      assert.deepEqual(yield* rowOf(), before);
      assert.deepEqual(yield* revisionsOf(), revisionsBefore);
    }).pipe(Effect.provide(withDecisions)),
);

// Only a colon and a space splits the reply shape, so a time in an option reads back whole.
it.effect("asks with a colon inside an option, and reads its pick back whole", () =>
  Effect.gen(function* () {
    yield* seed();
    yield* run("r1", 1, "running", nextAt());
    const options = [{ label: "Wait for 08:00" }, { label: "Install now" }];
    yield* askNow([{ ...ASKED, options, pick: "Wait for 08:00" }]);
    const asked = yield* question("Q1");
    assert.deepEqual([asked?.pick, asked?.reason], ["Wait for 08:00", ASKED.reason]);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("puts an asking's blocking questions first, across one run's ask calls", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "running", nextAt());
    yield* askNow([{ ...ASKED, blocks: "the deploy" }]);
    yield* askNow([{ ...ASKED, key: "log database" }]);
    yield* askNow([{ ...ASKED, key: "queue database", blocks: "the release" }]);
    // The card's order is newest first, the agent's list oldest first; blocking ones lead either way.
    assert.deepEqual(
      (yield* decisions.snapshot(threadId)).questions.map((q) => q.label),
      ["Q3", "Q1", "Q2"],
    );
    assert.deepEqual(
      (yield* decisions.agentQuestions(threadId)).map((q) => q.label),
      ["Q1", "Q3", "Q2"],
    );
  }).pipe(Effect.provide(withDecisions)),
);

const otherPickLines = Effect.fn("otherPickLines")(function* () {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  return (yield* decisions.snapshot(threadId)).unreadLines.map((line) => [
    line.messageId,
    line.lineNumber,
    line.label,
    line.kind,
  ]);
});

it.effect(
  "never rewrites an asked question from a reply's text, and warns only when a reply names another pick",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "running", nextAt());
      const [asked] = yield* askNow([ASKED]);
      yield* run("r1", 1, "completed", nextAt());
      // An echo of it in the reply's Q-block (the same pick, in any case) is quiet.
      yield* message(
        "a1",
        "r1",
        "assistant",
        "Asked.\n\nQ1, cache database: Which one? My pick is sqlite: it is simplest.",
      );
      yield* decisions.sync(threadId);
      const echoed = yield* question("Q1");
      assert.deepEqual(
        [echoed?.question, echoed?.reason, echoed?.sourceMessageId, echoed?.origin],
        [ASKED.question, ASKED.reason, asked?.askedIn, "tool"],
      );
      assert.deepEqual(yield* otherPickLines(), []);
      // A restatement in the shape with no pick is an echo too: the agent listing what it asked, as
      // bullets ending at the question (Q118 on the work Mac, 2026-12-01), or as a fact question.
      yield* run("r2", 2, "completed", nextAt());
      yield* message(
        "a2",
        "r2",
        "assistant",
        [
          "Asked through the card:",
          "",
          "- **Q1, cache database:** It holds the session rows. Which database should the cache use?",
          "",
          "Q1, cache database: Which one, given the load?",
        ].join("\n"),
      );
      yield* decisions.sync(threadId);
      assert.deepEqual(yield* otherPickLines(), []);
      assert.deepEqual(
        [(yield* question("Q1"))?.question, (yield* question("Q1"))?.state],
        [ASKED.question, "open"],
      );
      // A reply naming another pick changes nothing and warns of its line, as another pick.
      yield* run("r3", 3, "completed", nextAt());
      yield* message(
        "a3",
        "r3",
        "assistant",
        "Done.\n\nQ1, cache database: Which one now? My pick is Postgres: it scales.",
      );
      yield* decisions.sync(threadId);
      const q1 = yield* question("Q1");
      assert.deepEqual(
        [q1?.state, q1?.pick, q1?.sourceMessageId],
        ["open", "SQLite", asked?.askedIn],
      );
      assert.deepEqual(
        (yield* decisions.snapshot(threadId)).unreadLines.map((line) => [
          line.messageId,
          line.lineNumber,
          line.label,
          line.line,
          line.kind,
        ]),
        [
          [
            "a3",
            3,
            "Q1",
            "Q1, cache database: Which one now? My pick is Postgres: it scales.",
            "otherPick",
          ],
        ],
      );
      // Its answer ends that warning (the line was written before it). A reply asking it with another pick
      // after the answer changes nothing, and warns of its line, though the question stays answered.
      yield* run("r4", 4, "completed", nextAt());
      yield* message("u4", "r4", "user", "Q1: SQLite");
      yield* decisions.sync(threadId);
      assert.deepEqual(yield* otherPickLines(), []);
      yield* run("r5", 5, "completed", nextAt());
      yield* message(
        "a5",
        "r5",
        "assistant",
        "Done.\n\nQ1, cache database: Which one now? My pick is Postgres: it scales.",
      );
      yield* decisions.sync(threadId);
      const answered = yield* question("Q1");
      assert.deepEqual(
        [answered?.state, answered?.pick, answered?.sourceMessageId, answered?.matchedOption],
        ["answered", "SQLite", asked?.askedIn, "SQLite"],
      );
      assert.deepEqual(yield* otherPickLines(), [["a5", 3, "Q1", "otherPick"]]);
    }).pipe(Effect.provide(withDecisions)),
);

// Rulings 2 (2026-12-01): a warning says something only while its question is open. Read, not cleared, so a
// reopened question warns again, and rows stored before the rule need no pass.
it.effect(
  "ends an asked question's other-pick warning when it is answered, dropped, dismissed or re-asked",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "running", nextAt());
      yield* askNow(
        ["cache database", "log database", "queue database", "blob database"].map((key) => ({
          ...ASKED,
          key,
        })),
      );
      yield* run("r1", 1, "completed", nextAt());
      yield* message(
        "a1",
        "r1",
        "assistant",
        [1, 2, 3, 4]
          .map((n) => `Q${n}, some database: Which one? My pick is Postgres: it scales.`)
          .join("\n\n"),
      );
      yield* decisions.sync(threadId);
      const warned = () =>
        otherPickLines().pipe(Effect.map((lines) => lines.map(([, , label]) => label)));
      assert.deepEqual(yield* warned(), ["Q1", "Q2", "Q3", "Q4"]);

      // Answered by the owner's message.
      yield* run("r2", 2, "completed", nextAt());
      yield* message("u2", "r2", "user", "Q1: Postgres");
      yield* decisions.sync(threadId);
      assert.strictEqual((yield* question("Q1"))?.state, "answered");
      assert.deepEqual(yield* warned(), ["Q2", "Q3", "Q4"]);
      // Dropped by the agent, a minute on, as a call comes after the reply it follows.
      yield* TestClock.setTime(Date.parse(nextAt()));
      yield* decisions.settle({ ...(yield* listed("Q2")), action: "drop", reason: "moot" });
      assert.deepEqual(yield* warned(), ["Q3", "Q4"]);
      // Dismissed on the Tracker.
      yield* decisions.dismiss(yield* target("Q3"));
      assert.deepEqual(yield* warned(), ["Q4"]);
      // Asked again through `ask`.
      yield* askNow([{ ...ASKED, label: "Q4", pick: "Postgres" }]);
      assert.deepEqual(yield* warned(), []);
      // A reopened question warns again: its line still names another pick than the card.
      yield* decisions.reopen(yield* target("Q3"));
      assert.deepEqual(yield* warned(), ["Q3"]);
    }).pipe(Effect.provide(withDecisions)),
);

// The rows the work Mac stored before the rule (a no-pick restatement of an asked question) are held to the
// write's pick check when read: they warn no more, the question open or closed.
it.effect("shows no warning for a stored no-pick line of an asked question, open or closed", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "running", nextAt());
    yield* askNow([ASKED]);
    yield* run("r1", 1, "completed", nextAt());
    const line = "- **Q1, cache database:** Which database should the cache use?";
    const picked = "Q1, cache database: Which one? My pick is Postgres: it scales.";
    yield* message("a1", "r1", "assistant", `Asked:\n\n${line}\n\n${picked}`);
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* otherPickLines(), [["a1", 5, "Q1", "otherPick"]]);
    yield* sql`
      INSERT INTO fork_thread_decision_finder_lines (
        thread_id, message_id, line_number, label, line, state
      ) VALUES (${threadId}, 'a1', 3, 'Q1', ${line}, 'unread')
    `;
    assert.strictEqual((yield* question("Q1"))?.state, "open");
    assert.deepEqual(yield* otherPickLines(), [["a1", 5, "Q1", "otherPick"]]);
    yield* run("r2", 2, "completed", nextAt());
    yield* message("u2", "r2", "user", "Q1: SQLite");
    yield* decisions.sync(threadId);
    assert.strictEqual((yield* question("Q1"))?.state, "answered");
    assert.deepEqual(yield* otherPickLines(), []);
  }).pipe(Effect.provide(withDecisions)),
);

// `ask` numbers outside the thread's lock, so it can take a label between readUnreadLines' read of the known
// labels and its `pending` write: a line no reading took then sits under a tool-asked label, and its warning
// still says it could not be read, not that it names another pick.
it.effect("words an unreadable line under a label `ask` took meanwhile as unreadable", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "running", nextAt());
    yield* askNow([ASKED]);
    yield* run("r1", 1, "completed", nextAt());
    const line = "Q1 needs the load numbers before anything else.";
    yield* message("a1", "r1", "assistant", `Asked.\n\n${line}`);
    yield* sql`
      INSERT INTO fork_thread_decision_finder_lines (
        thread_id, message_id, line_number, label, line, state
      ) VALUES (${threadId}, 'a1', 3, 'Q1', ${line}, 'unread')
    `;
    assert.strictEqual((yield* question("Q1"))?.origin, "tool");
    assert.deepEqual(
      (yield* decisions.snapshot(threadId)).unreadLines.map((row) => [
        row.label,
        row.line,
        row.kind,
      ]),
      [["Q1", line, "unreadable"]],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("takes out what a rewound run asked or decided through t3_question", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "running", nextAt());
    const [first] = yield* askNow([ASKED, { ...ASKED, key: "log database" }]);
    yield* run("r1", 1, "completed", nextAt());
    yield* message("a1", "r1", "assistant", "Asked.");
    yield* run("r2", 2, "running", nextAt());
    yield* message("u2", "r2", "user", "Q1: Postgres");
    yield* askNow([{ ...ASKED, label: "Q2", question: "Which one for the logs, now?" }]);
    yield* decideNow(["Kept the old index."]);
    yield* run("r2", 2, "completed", nextAt());
    yield* message("a2", "r2", "assistant", "Done.");
    yield* decisions.sync(threadId);
    assert.deepEqual(
      [(yield* question("Q1"))?.matchedOption, (yield* question("Q2"))?.question],
      ["Postgres", "Which one for the logs, now?"],
    );
    assert.strictEqual((yield* decisions.snapshot(threadId)).decidedWithoutAsking.length, 1);

    // The owner edits u2: r2 leaves the transcript, with its answer, its re-ask and its choice.
    yield* rewind("r2");
    assert.isTrue(yield* decisions.sync(threadId));
    const [q1, q2] = [yield* question("Q1"), yield* question("Q2")];
    assert.deepEqual([q1?.state, q1?.matchedOption], ["open", null]);
    assert.deepEqual(
      [q2?.question, q2?.sourceMessageId],
      ["Which database should the cache use?", first?.askedIn],
    );
    assert.deepEqual(
      (yield* decisions.agentQuestions(threadId)).find((q) => q.label === "Q2")?.revisions.length,
      1,
    );
    assert.deepEqual((yield* decisions.snapshot(threadId)).decidedWithoutAsking, []);

    // Rewinding the run that asked them takes the questions out.
    yield* rewind("r1");
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* rowsOf(threadId), [0, 0]);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("records choices made without asking from decided, each one the user can veto", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "running", nextAt());
    const published = yield* decisions
      .subscribe(threadId)
      .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);
    yield* Effect.yieldNow;
    yield* decideNow(["Used SQLite for the cache.", " Kept the old index. "]);
    const [, after] = yield* Fiber.join(published);
    assert.deepEqual(
      after?.decidedWithoutAsking.map((item) => [item.text, item.origin, item.vetoed]),
      [
        ["Used SQLite for the cache.", "tool", false],
        ["Kept the old index.", "tool", false],
      ],
    );
    assert.match(after?.decidedWithoutAsking[0]?.messageId ?? "", /^ask-/);
    yield* run("r1", 1, "completed", nextAt());
    yield* run("r2", 2, "completed", nextAt());
    yield* message("u2", "r2", "user", "Veto: Used SQLite for the cache.");
    yield* decisions.sync(threadId);
    assert.deepEqual(
      (yield* decisions.snapshot(threadId)).decidedWithoutAsking.map((item) => item.vetoed),
      [true, false],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("lists a reply's question beside an asked one, and puts what blocks work first", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", asks("Q1"));
    yield* decisions.sync(threadId);
    yield* run("r2", 2, "running", nextAt());
    yield* askNow([ASKED, { ...ASKED, key: "deploy target", blocks: "the deploy step" }]);
    assert.deepEqual(
      (yield* decisions.snapshot(threadId)).questions.map((q) => [q.label, q.blocks]),
      [
        ["Q3", "the deploy step"],
        ["Q2", null],
        ["Q1", null],
      ],
    );
    const listedRows = yield* decisions.agentQuestions(threadId);
    assert.deepEqual(
      listedRows.map((q) => [q.label, q.origin, q.pick, q.options?.length ?? null, q.answeredBy]),
      [
        ["Q1", "reply", "yes", null, null],
        ["Q3", "tool", "SQLite", 2, null],
        ["Q2", "tool", "SQLite", 2, null],
      ],
    );
    assert.deepEqual(listedRows[0]?.revisions, []);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "(fork) gives a moved thread its source's rows at its own messages, past what a first sync read there",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      // The source: a reply asks Q4 and Q5, the user answers Q4, Q5 is dismissed, an agent asks Q6.
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("u1", "r1", "user", "Migrate it.");
      yield* message("a1", "r1", "assistant", REPLY);
      yield* run("r2", 2, "completed");
      yield* message("u2", "r2", "user", "Q4: yes");
      yield* message("a2", "r2", "assistant", "Done.");
      yield* decisions.sync(threadId);
      yield* decisions.dismiss(yield* target("Q5"));
      yield* askNow([ASKED]);
      yield* pin("a1");
      yield* pin("a2");
      yield* decisions.park({
        threadId,
        items: [
          { kind: "agent", text: "Rerun the backfill." },
          { kind: "agent", text: "Drop the old index." },
        ],
        parkedBy: "user",
      });
      // Sent with its chip in u3: the chip's record does not travel, so neither does its message.
      const dropIndex = (yield* decisions.snapshot(threadId)).parked.find(
        (item) => item.text === "Drop the old index.",
      );
      yield* run("r3", 3, "completed");
      yield* sendParked("u3", "r3", dropIndex === undefined ? [] : [dropIndex.id]);
      yield* decisions.sync(threadId);
      yield* decisions.linkArtifact({ threadId, url: "https://claude.ai/artifact/migrationPlan" });
      const source = yield* decisions.snapshot(threadId);

      // The move carries u1, a1 and u2 (a2 did not travel), by their places in it.
      const rows = yield* decisions.handoffRows(
        threadId,
        ["u1", "a1", "u2"].map((id) => MessageId.make(id)),
      );
      assert.isDefined(rows);
      if (rows === undefined) return;
      const askCall = source.questions.find((q) => q.label === "Q6")?.sourceMessageId ?? "";
      assert.deepEqual(
        rows.questions.map((q) => [q.label, q.askedIn, q.state, q.answerMessage]),
        [
          ["Q4", 1, "answered", 2],
          ["Q5", 1, "dismissed", null],
          ["Q6", askCall, "open", null],
        ],
      );
      assert.deepEqual(
        rows.revisions.map((r) => r.label),
        ["Q6"],
      );
      assert.deepEqual(
        rows.pins.map((p) => p.message),
        [1],
      );

      // There: the import wrote the same three messages, run-less, and a first sync read them.
      const there = ThreadId.make("thread:import:moved");
      yield* seed(null, there);
      const imported = [
        ["user", "Migrate it."],
        ["assistant", REPLY],
        ["user", "Q4: yes"],
      ] as const;
      for (const [index, [role, text]] of imported.entries()) {
        const at = nextAt();
        yield* sql`
          INSERT INTO orchestration_v2_projection_messages (
            message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at,
            payload_json
          ) VALUES (${`${there}:${String(index).padStart(6, "0")}`}, ${there}, NULL, NULL, ${role},
            0, ${at}, ${at},
            ${JSON.stringify({ text, createdBy: role === "user" ? "user" : "agent" })})
        `;
      }
      yield* decisions.sync(there);
      const firstSync = yield* decisions.snapshot(there);
      assert.deepEqual(
        firstSync.questions.map((q) => [q.label, q.state]),
        [
          ["Q4", "answered"],
          ["Q5", "open"],
        ],
      );

      yield* receiveRows(there, rows);
      const moved = yield* decisions.snapshot(there);
      assert.deepEqual(
        moved.questions.map((q) => [q.label, q.state, q.sourceMessageId, q.answerMessageId]),
        source.questions.map((q) => [
          q.label,
          q.state,
          q.origin === "tool" ? q.sourceMessageId : `${there}:000001`,
          q.answerMessageId === null ? null : `${there}:000002`,
        ]),
      );
      assert.deepEqual(
        moved.decidedWithoutAsking.map((d) => [d.messageId, d.text]),
        [[`${there}:000001`, "Kept the old index."]],
      );
      assert.deepEqual(
        moved.pinned.map((p) => p.messageId),
        [`${there}:000001`],
      );
      assert.deepEqual(moved.parked.map((p) => [p.text, p.state]).toSorted(), [
        ["Drop the old index.", "sent"],
        ["Rerun the backfill.", "open"],
      ]);
      assert.deepEqual(
        moved.artifacts.map((a) => a.url),
        ["https://claude.ai/artifact/migrationPlan"],
      );
      assert.isEmpty(
        moved.parked.filter((item) => source.parked.some((before) => before.id === item.id)),
      );

      // Its watermarks sit at the end of that history: the next sync reads nothing again.
      const [decisionSync] = yield* sql<{ readonly messageId: string }>`
        SELECT after_message_id AS "messageId" FROM fork_thread_decision_sync WHERE thread_id = ${there}
      `;
      const [artifactSync] = yield* sql<{ readonly messageId: string }>`
        SELECT after_message_id AS "messageId" FROM fork_thread_artifact_sync WHERE thread_id = ${there}
      `;
      assert.deepEqual(
        [decisionSync?.messageId, artifactSync?.messageId],
        [`${there}:000002`, `${there}:000002`],
      );
      assert.isFalse(yield* decisions.sync(there));
      assert.deepEqual(yield* decisions.snapshot(there), moved);
      // The source keeps every row it had.
      assert.deepEqual(yield* decisions.snapshot(threadId), source);
    }).pipe(Effect.provide(withDecisions)),
);

// (fork) The history an import wrote for `id` (importedHistory.ts): run-less messages at its ids.
const importedHistory = Effect.fn("importedHistory")(function* (
  id: ThreadId,
  messages: ReadonlyArray<{
    readonly role: "user" | "assistant";
    readonly text: string;
    readonly createdAt: string;
  }>,
) {
  const sql = yield* SqlClient.SqlClient;
  for (const [index, { role, text, createdAt }] of messages.entries()) {
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages (
        message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at,
        payload_json
      ) VALUES (${`${id}:${String(index).padStart(6, "0")}`}, ${id}, NULL, NULL, ${role}, 0,
        ${createdAt}, ${createdAt},
        ${JSON.stringify({ text, createdBy: role === "user" ? "user" : "agent" })})
    `;
  }
});
const importedMessage = (role: "user" | "assistant", text: string) => ({
  role,
  text,
  createdAt: nextAt(),
});

// The warnings logged while `effect` ran.
const warnings = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const logs: Array<string> = [];
    const logger = Logger.make(({ logLevel, message }) => {
      const [first] = Array.isArray(message) ? message : [message];
      if (logLevel === "Warn") logs.push(String(first));
    });
    const result = yield* effect.pipe(
      Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
    );
    return [result, logs] as const;
  });

// Whether `id` was given a move's rows (fork migration 012).
const handoffApplied = Effect.fn("handoffApplied")(function* (id: ThreadId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ readonly n: number }>`
    SELECT COUNT(*) AS n FROM fork_thread_handoff_rows WHERE thread_id = ${id}
  `;
  return row?.n;
});

// `receiveHandoffRows` as an import calls it, timed by this server's clock, having sent the history
// the thread holds (`sent` names another).
const receiveRows = Effect.fn("receiveRows")(function* (
  id: ThreadId,
  raw: unknown,
  sent?: ReadonlyArray<{ readonly role: "user" | "assistant"; readonly text: string }>,
) {
  const sql = yield* SqlClient.SqlClient;
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  const { clock } = handoffClock([], raw, yield* Clock.currentTimeMillis);
  const held = yield* sql<{ readonly role: "user" | "assistant"; readonly text: string }>`
    SELECT role, json_extract(payload_json, '$.text') AS text
    FROM orchestration_v2_projection_messages WHERE thread_id = ${id} AND run_id IS NULL
    ORDER BY message_id
  `;
  yield* decisions.receiveHandoffRows(id, raw, clock, sent ?? held);
});

const NO_ROWS = {
  questions: [],
  revisions: [],
  decided: [],
  finderLines: [],
  readBackAt: null,
  parked: [],
  artifacts: [],
  artifactTypeNames: [],
  pins: [],
};
const parkedRow = (text: string, at = "2026-01-01T00:00:00.000Z") => ({
  kind: "me",
  text,
  state: "open",
  parkedBy: "user",
  createdAt: at,
  updatedAt: at,
  resolvedAt: null,
});
const questionRow = (
  label: string,
  origin: "reply" | "tool",
  askedIn: unknown,
  extra: Record<string, unknown> = {},
) => ({
  label,
  labelNumber: Number(label.slice(1)),
  text: `${label}, x: y? My pick is z: w.`,
  askedIn,
  askedAt: "2026-01-01T00:00:00.000Z",
  state: "open",
  answerText: null,
  answerMessage: null,
  resolvedAt: null,
  settledBy: null,
  origin,
  optionsJson: null,
  pick: null,
  reason: null,
  context: null,
  blocks: null,
  oneWay: null,
  matchedOption: null,
  ...extra,
});

it.effect("(fork) a moving thread's rows hold what a sync the move runs reads first", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("u1", "r1", "user", "Migrate it.");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* decisions.sync(threadId);
    // The answer is the last message before the move: no sync has read it yet.
    yield* run("r2", 2, "completed");
    yield* message("u2", "r2", "user", "Q4: yes");

    const rows = yield* decisions.handoffRows(
      threadId,
      ["u1", "a1", "u2"].map((id) => MessageId.make(id)),
    );
    assert.deepEqual(
      rows?.questions.map((q) => [q.label, q.state, q.answerMessage]),
      [
        ["Q4", "answered", 2],
        ["Q5", "open", null],
      ],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "(fork) a moved thread takes its rows once: a retry after a crash writes them, a later one nothing",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      // The import wrote the history and stopped before the rows.
      const there = ThreadId.make("thread:import:retried");
      yield* seed(null, there);
      yield* importedHistory(there, [importedMessage("user", "Park it.")]);
      assert.equal(yield* handoffApplied(there), 0);

      yield* receiveRows(there, {
        ...NO_ROWS,
        parked: [parkedRow("Rerun the backfill.")],
      });
      // A retry after a finished import: nothing written, and no failure to report.
      const [, logs] = yield* warnings(
        receiveRows(there, { ...NO_ROWS, parked: [parkedRow("Again.")] }),
      );
      assert.deepEqual(logs, []);
      assert.deepEqual(
        (yield* decisions.snapshot(there)).parked.map((item) => item.text),
        ["Rerun the backfill."],
      );
      assert.equal(yield* handoffApplied(there), 1);

      // One that has run since (its first write failed and the move's call came again) keeps its own.
      const ran = ThreadId.make("thread:import:ran");
      yield* seed(null, ran);
      yield* importedHistory(ran, [importedMessage("user", "Park it.")]);
      yield* sql`
        INSERT INTO orchestration_v2_projection_runs (
          run_id, thread_id, ordinal, provider, status, requested_at, payload_json
        ) VALUES ('run:continued', ${ran}, 1, 'codex', 'completed', '2026-01-01T00:00:00.000Z', '{}')
      `;
      yield* receiveRows(ran, {
        ...NO_ROWS,
        parked: [parkedRow("Rerun the backfill.")],
      });
      assert.isEmpty((yield* decisions.snapshot(ran)).parked);
      assert.equal(yield* handoffApplied(ran), 0);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("(fork) a moved thread reads its next reply when the source's clock runs ahead", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    // The import runs now; the source stamped its history a day ahead of this server.
    const now = Date.parse(nextAt());
    const ahead = DateTime.formatIso(DateTime.makeUnsafe(now + 24 * 60 * 60 * 1000));
    const { messages: history, clock } = handoffClock(
      [
        { role: "user" as const, text: "Migrate it.", createdAt: ahead },
        {
          role: "assistant" as const,
          text: "Q9, old question: Keep it? My pick is yes: it moved.",
          createdAt: ahead,
        },
      ],
      NO_ROWS,
      now,
    );
    yield* importedHistory(threadId, history);
    yield* decisions.receiveHandoffRows(threadId, NO_ROWS, clock, history);

    // The continuation's reply, a minute later on this server's clock.
    yield* run("r1", 1, "completed");
    yield* message(
      "a1",
      "r1",
      "assistant",
      `${REPLY}\n\nNotes: https://claude.ai/artifact/skewNotes`,
    );
    yield* decisions.sync(threadId);
    const snapshot = yield* decisions.snapshot(threadId);
    // Its questions and Artifact are read; the history, whose rows came with the move, is not again.
    assert.deepEqual(snapshot.questions.map((q) => q.label).toSorted(), ["Q4", "Q5"]);
    assert.deepEqual(
      snapshot.artifacts.map((artifact) => artifact.url),
      ["https://claude.ai/artifact/skewNotes"],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("(fork) a move's rows are checked as another machine's input", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const now = Date.parse(nextAt());
    yield* TestClock.setTime(now);
    const justBefore = DateTime.formatIso(DateTime.makeUnsafe(now - 1));
    const typeA = "https://claude.ai/artifact/typeA";
    const typeB = "https://claude.ai/artifact/typeB";
    // Names this server learned already: typeA before the move's, typeB after it.
    yield* sql`
      INSERT INTO fork_artifact_type_names (type_url, title, learned_at) VALUES
        (${typeA}, 'Old', '2025-01-01T00:00:00.000Z'),
        (${typeB}, 'Local', '2026-01-01T12:00:00.000Z')
    `;
    const there = ThreadId.make("thread:import:checked");
    yield* seed(null, there);
    yield* importedHistory(there, [
      importedMessage("user", "Migrate it."),
      importedMessage("assistant", REPLY),
    ]);
    const at = "2026-01-01T00:00:00.000Z";
    // An `ask` or `decided` call's id, as newCallId makes it.
    const call = (n: number) => `ask-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const artifact = (url: string, typeUrl: string | null) => ({
      linkId: "spoofed",
      artifactId: null,
      url,
      title: null,
      description: null,
      source: "mention",
      firstSeenAt: at,
      updatedAt: at,
      typeUrl,
      pageFormat: null,
      notFoundAt: null,
    });

    yield* receiveRows(there, {
      ...NO_ROWS,
      questions: [
        // A reply's question at a message there, its answer at an index past the history.
        // Its label's number is taken, not the one it carries.
        questionRow("Q1", "reply", 1, {
          state: "answered",
          answerText: "yes",
          answerMessage: 7,
          labelNumber: 999_999,
        }),
        questionRow("Q2", "reply", 9),
        // Another thread's message, and an agent's question naming a message.
        questionRow("Q3", "reply", "message:elsewhere"),
        questionRow("Q4", "tool", 0),
        // An agent's question naming a message there by its id: no call has that shape.
        questionRow("Q9", "tool", `${there}:000001`),
        questionRow("Q5", "tool", call(5)),
      ],
      revisions: [
        {
          label: "Q5",
          revision: 1,
          askedIn: call(5),
          askedAt: at,
          text: "Q5",
          optionsJson: null,
          pick: "a",
          reason: "b",
          context: null,
          blocks: null,
          oneWay: 0,
        },
        {
          label: "Q8",
          revision: 1,
          askedIn: call(8),
          askedAt: at,
          text: "Q8",
          optionsJson: null,
          pick: "a",
          reason: "b",
          context: null,
          blocks: null,
          oneWay: 0,
        },
      ],
      decided: [
        { message: 1, ordinal: 0, text: "Kept it.", createdAt: at, origin: "reply" },
        { message: "message:elsewhere", ordinal: 0, text: "No.", createdAt: at, origin: "reply" },
        { message: call(13), ordinal: 0, text: "Chose it.", createdAt: at, origin: "tool" },
      ],
      finderLines: [
        {
          message: 1,
          lineNumber: 1,
          label: "Q6",
          line: "Q6",
          state: "cleared",
          clearedBy: call(99),
        },
        {
          message: 1,
          lineNumber: 2,
          label: "Q7",
          line: "Q7",
          state: "cleared",
          clearedBy: call(5),
        },
        { message: 5, lineNumber: 1, label: "Q8", line: "Q8", state: "unread", clearedBy: null },
        // Its finder never answered there: unread, as nothing will.
        { message: 0, lineNumber: 1, label: "Q10", line: "Q10", state: "pending", clearedBy: null },
      ],
      artifacts: [
        artifact("https://claude.ai/artifact/goodOne", typeA),
        artifact("https://claude.ai/artifact/second", typeB),
        artifact("https://evil.example/artifact/x", null),
        // The same link again (an older parser kept its query): the first stands, the rest still land.
        artifact("https://claude.ai/artifact/goodOne?shared=1", null),
      ],
      artifactTypeNames: [
        { typeUrl: typeA, title: "New", learnedAt: "2099-01-01T00:00:00.000Z" },
        { typeUrl: typeB, title: "Carried", learnedAt: "2026-01-01T06:00:00.000Z" },
        { typeUrl: "https://claude.ai/artifact/unrelated", title: "Other", learnedAt: at },
      ],
      pins: [
        { message: 1, pinnedAt: at },
        { message: 2, pinnedAt: at },
      ],
    });

    const moved = yield* decisions.snapshot(there);
    assert.deepEqual(
      moved.questions
        .map((q) => [q.label, q.sourceMessageId, q.answerMessageId])
        .toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
      [
        ["Q1", `${there}:000001`, null],
        ["Q5", call(5), null],
      ],
    );
    const revisions = yield* sql<{ readonly label: string }>`
      SELECT label FROM fork_thread_decision_question_revisions WHERE thread_id = ${there}
    `;
    assert.deepEqual(
      revisions.map((r) => r.label),
      ["Q5"],
    );
    assert.deepEqual(moved.decidedWithoutAsking.map((d) => d.messageId).toSorted(), [
      call(13),
      `${there}:000001`,
    ]);
    const [labelNumber] = yield* sql<{ readonly n: number }>`
      SELECT label_number AS n FROM fork_thread_decision_questions
      WHERE thread_id = ${there} AND label = 'Q1'
    `;
    assert.equal(labelNumber?.n, 1);
    const lines = yield* sql<{
      readonly messageId: string;
      readonly lineNumber: number;
      readonly state: string;
      readonly clearedBy: string | null;
    }>`
      SELECT message_id AS "messageId", line_number AS "lineNumber", state, cleared_by AS "clearedBy"
      FROM fork_thread_decision_finder_lines WHERE thread_id = ${there}
      ORDER BY message_id, line_number
    `;
    assert.deepEqual(
      lines.map((l) => [l.messageId, l.lineNumber, l.state, l.clearedBy]),
      [
        [`${there}:000000`, 1, "unread", null],
        [`${there}:000001`, 1, "cleared", null],
        [`${there}:000001`, 2, "cleared", call(5)],
      ],
    );
    // An Artifact is keyed by its own link's id; a link that is no Artifact's, or repeats one, is dropped.
    assert.deepEqual(moved.artifacts.map((a) => [a.id, a.url]).toSorted(), [
      ["goodOne", "https://claude.ai/artifact/goodOne"],
      ["second", "https://claude.ai/artifact/second"],
    ]);
    // A name from the future is learned just before now; the newer name wins; a name nothing moved names is not learned.
    const names = yield* sql<{
      readonly typeUrl: string;
      readonly title: string;
      readonly learnedAt: string;
    }>`
      SELECT type_url AS "typeUrl", title, learned_at AS "learnedAt" FROM fork_artifact_type_names
      ORDER BY type_url
    `;
    assert.deepEqual(
      names.map((n) => [n.typeUrl, n.title, n.learnedAt]),
      [
        [typeA, "New", justBefore],
        [typeB, "Local", "2026-01-01T12:00:00.000Z"],
      ],
    );
    const pins = yield* sql<{ readonly messageId: string }>`
      SELECT message_id AS "messageId" FROM fork_thread_pinned_messages WHERE thread_id = ${there}
    `;
    assert.deepEqual(
      pins.map((p) => p.messageId),
      [`${there}:000001`],
    );
    assert.equal(yield* handoffApplied(there), 1);

    // A payload the contract refuses is dropped whole, and never fails the import.
    const refused = ThreadId.make("thread:import:refused");
    yield* seed(null, refused);
    yield* importedHistory(refused, [importedMessage("user", "Park it.")]);
    for (const payload of [
      "not rows",
      { ...NO_ROWS, parked: [parkedRow("x".repeat(20_001))] },
      { ...NO_ROWS, parked: Array.from({ length: 2_001 }, () => parkedRow("Rerun it.")) },
      { ...NO_ROWS, parked: [parkedRow("Rerun it.", "yesterday")] },
      // Times as every server sorts them as text: milliseconds, exactly three digits.
      { ...NO_ROWS, parked: [parkedRow("Rerun it.", "2026-01-01T00:00:00Z")] },
      { ...NO_ROWS, parked: [parkedRow("Rerun it.", "2026-01-01T00:00:00.5Z")] },
      // A label past six digits, on a question, a revision or a finder line, would set every later one.
      { ...NO_ROWS, questions: [questionRow("Q1234567", "reply", 0)] },
      {
        ...NO_ROWS,
        revisions: [
          {
            label: "Q1234567",
            revision: 1,
            askedIn: call(5),
            askedAt: at,
            text: "Q",
            optionsJson: null,
            pick: "a",
            reason: "b",
            context: null,
            blocks: null,
            oneWay: 0,
          },
        ],
      },
      ...["Q1234567", "Status"].map((label) => ({
        ...NO_ROWS,
        finderLines: [
          { message: 0, lineNumber: 1, label, line: label, state: "unread", clearedBy: null },
        ],
      })),
      // Past the 2 MiB of rows a move may carry, each row within its own caps.
      { ...NO_ROWS, parked: Array.from({ length: 150 }, () => parkedRow("x".repeat(15_000))) },
    ]) {
      yield* receiveRows(refused, payload);
      assert.isEmpty((yield* decisions.snapshot(refused)).parked);
      assert.equal(yield* handoffApplied(refused), 0);
    }
    // Six digits are a label.
    yield* receiveRows(refused, {
      ...NO_ROWS,
      questions: [questionRow("Q999999", "reply", 0)],
      finderLines: [
        {
          message: 0,
          lineNumber: 1,
          label: "Q999998",
          line: "Q999998",
          state: "unread",
          clearedBy: null,
        },
      ],
    });
    assert.deepEqual(
      (yield* decisions.snapshot(refused)).questions.map((q) => q.label),
      ["Q999999"],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "(fork) a reply's questions move without their message when it did not travel; its pins stay",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("u1", "r1", "user", "Migrate it.");
      yield* message("a1", "r1", "assistant", REPLY);
      yield* run("r2", 2, "completed");
      yield* message("u2", "r2", "user", "Q4: yes");
      yield* message("a2", "r2", "assistant", "Done.");
      yield* decisions.sync(threadId);
      yield* pin("a1");
      yield* sql`
        INSERT INTO fork_thread_decision_finder_lines (
          thread_id, message_id, line_number, label, line, state
        ) VALUES (${threadId}, 'a1', 9, 'Q9', 'Q9 maybe', 'unread')
      `;

      // Past the move's caps: only u2 and a2 travel.
      const rows = yield* decisions.handoffRows(
        threadId,
        ["u2", "a2"].map((id) => MessageId.make(id)),
      );
      assert.deepEqual(
        rows?.questions.map((q) => [q.label, q.askedIn, q.state, q.answerMessage]),
        [
          ["Q4", { untravelled: 0 }, "answered", 0],
          ["Q5", { untravelled: 0 }, "open", null],
        ],
      );
      assert.deepEqual(rows?.pins, []);
      assert.deepEqual(rows?.finderLines, []);

      const there = ThreadId.make("thread:import:capped");
      yield* seed(null, there);
      yield* importedHistory(there, [
        importedMessage("user", "Q4: yes"),
        importedMessage("assistant", "Done."),
      ]);
      yield* receiveRows(there, rows);
      yield* decisions.sync(there);
      const moved = yield* decisions.snapshot(there);
      assert.deepEqual(
        moved.questions.map((q) => [q.label, q.state, q.sourceMessageId, q.answerMessageId]),
        [
          ["Q4", "answered", `${there}:untravelled:0`, `${there}:000000`],
          ["Q5", "open", `${there}:untravelled:0`, null],
        ],
      );
      assert.deepEqual(
        moved.decidedWithoutAsking.map((d) => [d.messageId, d.text]),
        [[`${there}:untravelled:0`, "Kept the old index."]],
      );
      assert.isEmpty(moved.pinned);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("(fork) finder lines, type names and the read-back move with a thread", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("u1", "r1", "user", "Migrate it.");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* run("r2", 2, "completed");
    yield* message("a2", "r2", "assistant", "Done.");
    yield* decisions.sync(threadId);
    yield* askNow([ASKED]);
    const askCall = (yield* question("Q6"))?.sourceMessageId ?? "";
    // A line still unread, one a later reply cleared, one an agent's ask cleared.
    yield* sql`
      INSERT INTO fork_thread_decision_finder_lines (
        thread_id, message_id, line_number, label, line, state, cleared_by
      ) VALUES
        (${threadId}, 'a1', 1, 'Q7', 'Q7 maybe', 'unread', NULL),
        (${threadId}, 'a1', 2, 'Q8', 'Q8 maybe', 'cleared', 'a2'),
        (${threadId}, 'a2', 1, 'Q6', 'Q6 maybe', 'cleared', ${askCall})
    `;
    yield* sql`
      UPDATE fork_thread_decision_sync SET read_back_at = '2026-01-01T12:00:00.000Z'
      WHERE thread_id = ${threadId}
    `;
    yield* decisions.linkArtifact({ threadId, url: "https://claude.ai/artifact/boardOne" });
    const typeUrl = "https://claude.ai/artifact/boardType";
    yield* sql`UPDATE fork_thread_artifacts SET type_url = ${typeUrl} WHERE thread_id = ${threadId}`;
    yield* sql`
      INSERT INTO fork_artifact_type_names (type_url, title, learned_at)
      VALUES (${typeUrl}, 'Board', '2026-01-01T00:00:00.000Z')
    `;

    const rows = yield* decisions.handoffRows(
      threadId,
      ["u1", "a1", "a2"].map((id) => MessageId.make(id)),
    );
    assert.deepEqual(
      rows?.finderLines
        .map((f) => [f.message, f.lineNumber, f.state, f.clearedBy])
        .toSorted((a, b) => Number(a[0]) - Number(b[0]) || Number(a[1]) - Number(b[1])),
      [
        [1, 1, "unread", null],
        [1, 2, "cleared", 2],
        [2, 1, "cleared", askCall],
      ],
    );
    assert.deepEqual(rows?.artifactTypeNames, [
      { typeUrl, title: "Board", learnedAt: "2026-01-01T00:00:00.000Z" },
    ]);
    assert.equal(rows?.readBackAt, "2026-01-01T12:00:00.000Z");

    const there = ThreadId.make("thread:import:lines");
    yield* seed(null, there);
    yield* importedHistory(there, [
      importedMessage("user", "Migrate it."),
      importedMessage("assistant", REPLY),
      importedMessage("assistant", "Done."),
    ]);
    yield* sql`DELETE FROM fork_artifact_type_names`;
    yield* receiveRows(there, rows);
    const lines = yield* sql<{
      readonly messageId: string;
      readonly lineNumber: number;
      readonly clearedBy: string | null;
    }>`
      SELECT message_id AS "messageId", line_number AS "lineNumber", cleared_by AS "clearedBy"
      FROM fork_thread_decision_finder_lines WHERE thread_id = ${there}
      ORDER BY message_id, line_number
    `;
    assert.deepEqual(
      lines.map((l) => [l.messageId, l.lineNumber, l.clearedBy]),
      [
        [`${there}:000001`, 1, null],
        [`${there}:000001`, 2, `${there}:000002`],
        [`${there}:000002`, 1, askCall],
      ],
    );
    const [readBack] = yield* sql<{ readonly readBackAt: string | null }>`
      SELECT read_back_at AS "readBackAt" FROM fork_thread_decision_sync WHERE thread_id = ${there}
    `;
    assert.equal(readBack?.readBackAt, "2026-01-01T12:00:00.000Z");
    assert.deepEqual(
      (yield* decisions.snapshot(there)).artifacts.map((a) => a.type),
      (yield* decisions.snapshot(threadId)).artifacts.map((a) => a.type),
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "(fork) rows that cannot be read move without; rows that cannot be written leave a sync's, and a retry writes them",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* decisions.park({
        threadId,
        items: [{ kind: "agent", text: "Rerun the backfill." }],
        parkedBy: "user",
      });
      yield* sql`UPDATE fork_thread_parked_items SET kind = 'someday' WHERE thread_id = ${threadId}`;
      assert.isUndefined(yield* decisions.handoffRows(threadId, []));

      const there = ThreadId.make("thread:import:failed");
      yield* seed(null, there);
      yield* importedHistory(there, [
        importedMessage("user", "Migrate it."),
        importedMessage("assistant", REPLY),
      ]);
      yield* decisions.sync(there);
      const firstSync = yield* decisions.snapshot(there);
      // Two rows of one label: the write fails in its transaction, and the import goes on.
      yield* receiveRows(there, {
        ...NO_ROWS,
        questions: [questionRow("Q4", "reply", 1), questionRow("Q4", "reply", 1)],
      });
      assert.deepEqual(yield* decisions.snapshot(there), firstSync);
      assert.equal(yield* handoffApplied(there), 0);
      // Nothing marked it written, so the import's retry writes the rows.
      yield* receiveRows(there, {
        ...NO_ROWS,
        questions: [questionRow("Q4", "reply", 1, { state: "dismissed" })],
      });
      assert.deepEqual(
        (yield* decisions.snapshot(there)).questions.map((q) => [q.label, q.state]),
        [["Q4", "dismissed"]],
      );
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "(fork) a moved thread's rows from a clock ahead are timed before now there, in their order",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      // The import runs now; the source stamped its history and rows a day ahead of this server.
      const now = Date.parse(nextAt());
      yield* TestClock.setTime(now);
      const ahead = (ms: number) =>
        DateTime.formatIso(DateTime.makeUnsafe(now + 24 * 60 * 60 * 1000 + ms));
      const before = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(now - ms));
      const rows = {
        ...NO_ROWS,
        questions: [
          questionRow("Q4", "reply", 1, { askedAt: ahead(1) }),
          questionRow("Q5", "reply", 1, { askedAt: ahead(1) }),
        ],
        decided: [
          {
            message: 1,
            ordinal: 0,
            text: "Kept the old index.",
            createdAt: ahead(1),
            origin: "reply",
          },
        ],
        parked: [parkedRow("Rerun the backfill.", ahead(2))],
      };
      const { messages, clock } = handoffClock(
        [
          { role: "user" as const, text: "Migrate it.", createdAt: ahead(0) },
          { role: "assistant" as const, text: REPLY, createdAt: ahead(1) },
        ],
        rows,
        now,
      );
      yield* importedHistory(threadId, messages);
      yield* decisions.receiveHandoffRows(threadId, rows, clock, messages);
      // The latest, the park, just before now; the askings 1 ms before it, as they were before it.
      const [asked] = yield* sql<{ readonly askedAt: string }>`
        SELECT asked_at AS "askedAt" FROM fork_thread_decision_questions
        WHERE thread_id = ${threadId} AND label = 'Q4'
      `;
      assert.equal(asked?.askedAt, before(2));
      assert.deepEqual(
        (yield* decisions.snapshot(threadId)).parked.map((item) => item.createdAt),
        [before(1)],
      );

      // There, a minute on: the user answers Q4 and vetoes the carried choice, and an agent asks Q6,
      // the newest asking.
      yield* run("r1", 1, "completed");
      yield* message("u1", "r1", "user", "Q4: yes\n\nVeto: Kept the old index.");
      yield* decisions.sync(threadId);
      yield* askNow([ASKED]);
      const snapshot = yield* decisions.snapshot(threadId);
      assert.deepEqual(
        snapshot.questions.map((q) => [q.label, q.state]),
        [
          ["Q6", "open"],
          ["Q4", "answered"],
          ["Q5", "open"],
        ],
      );
      assert.deepEqual(
        snapshot.decidedWithoutAsking.map((d) => [d.text, d.vetoed]),
        [["Kept the old index.", true]],
      );
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "(fork) a Veto that moved in the history still vetoes its moved choice under a clock ahead; a past time keeps its text",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      // The source stamped everything a day ahead; the user vetoed the choice there, before the move.
      const now = Date.parse(nextAt());
      const ahead = (ms: number) =>
        DateTime.formatIso(DateTime.makeUnsafe(now + 24 * 60 * 60 * 1000 + ms));
      const past = "2026-01-01T00:00:00.000Z";
      const rows = {
        ...NO_ROWS,
        decided: [
          {
            message: 1,
            ordinal: 0,
            text: "Kept the old index.",
            createdAt: ahead(1),
            origin: "reply",
          },
        ],
        parked: [parkedRow("Rerun the backfill.", past)],
      };
      const { messages, clock } = handoffClock(
        [
          { role: "user" as const, text: "Migrate it.", createdAt: past },
          { role: "assistant" as const, text: REPLY, createdAt: ahead(1) },
          { role: "user" as const, text: "Veto: Kept the old index.", createdAt: ahead(5) },
        ],
        rows,
        now,
      );
      yield* importedHistory(threadId, messages);
      yield* decisions.receiveHandoffRows(threadId, rows, clock, messages);

      const snapshot = yield* decisions.snapshot(threadId);
      assert.deepEqual(
        snapshot.decidedWithoutAsking.map((d) => [d.text, d.vetoed]),
        [["Kept the old index.", true]],
      );
      // Exactly as sent, message and row alike.
      assert.equal(messages[0]?.createdAt, past);
      const [parked] = yield* sql<{ readonly createdAt: string }>`
        SELECT created_at AS "createdAt" FROM fork_thread_parked_items WHERE thread_id = ${threadId}
      `;
      assert.equal(parked?.createdAt, past);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "(fork) a thread whose sync did not finish moves without its rows, for the thread there to read",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed");
      yield* message("u1", "r1", "user", "Migrate it.");
      yield* message(
        "a1",
        "r1",
        "assistant",
        `${REPLY}\n\nNotes: https://claude.ai/artifact/unreadNotes`,
      );
      // The Artifacts' part fails, and catches its own failure; the questions' part reads the reply.
      yield* sql`DROP TABLE fork_thread_artifact_sync`;
      const [rows, logs] = yield* warnings(
        decisions.handoffRows(
          threadId,
          ["u1", "a1"].map((id) => MessageId.make(id)),
        ),
      );
      assert.isUndefined(rows);
      assert.include(
        logs,
        "A moving thread's sync did not finish; it moves without its Tracker rows, and the thread there reads its history",
      );
      // The sync's own callers see what they did: it succeeds, with what its other parts read.
      assert.isFalse(yield* decisions.sync(threadId));
      assert.deepEqual(
        (yield* decisions.snapshot(threadId)).questions.map((q) => q.label).toSorted(),
        ["Q4", "Q5"],
      );
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "(fork) a thread whose sync stopped before a message that may still grow moves without its rows",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const notFinished =
        "A moving thread's sync did not finish; it moves without its Tracker rows, and the thread there reads its history";
      const move = warnings(
        decisions.handoffRows(
          threadId,
          ["u1", "a1"].map((id) => MessageId.make(id)),
        ),
      );
      yield* seed();
      // The questions' part stops at a reply its run has not ended (a status the move counts as ended
      // and the Tracker does not, or one a crash left).
      yield* run("r1", 1, "running");
      yield* message("u1", "r1", "user", "Migrate it.");
      yield* message("a1", "r1", "assistant", REPLY);
      const [held, heldLogs] = yield* move;
      assert.isUndefined(held);
      assert.include(heldLogs, notFinished);
      yield* run("r1", 1, "completed");
      assert.isDefined((yield* move)[0]);

      // The Artifacts' part stops at any message still streaming; the questions' part skips one in a
      // rewound run.
      yield* run("r2", 2, "rolled_back");
      yield* message("a2", "r2", "assistant", "Partial", {}, true);
      const [streaming, streamingLogs] = yield* move;
      assert.isUndefined(streaming);
      assert.include(streamingLogs, notFinished);
    }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "(fork) a retry leaves a moved thread the pin, park or Artifact its user added since the failed write",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const uses = {
        pinned: (there: ThreadId) =>
          decisions.setPinned({
            threadId: there,
            messageId: MessageId.make(`${there}:000001`),
            pinned: true,
          }),
        parked: (there: ThreadId) =>
          decisions.park({
            threadId: there,
            items: [{ kind: "me", text: "Check the logs." }],
            parkedBy: "user",
          }),
        linked: (there: ThreadId) =>
          decisions.linkArtifact({
            threadId: there,
            url: "https://claude.ai/artifact/userLinked",
          }),
      };
      for (const [name, use] of Object.entries(uses)) {
        // The import wrote the history, its rows' write failed, and the user used the thread there.
        const there = ThreadId.make(`thread:import:used-${name}`);
        yield* seed(null, there);
        yield* importedHistory(there, [
          importedMessage("user", "Migrate it."),
          importedMessage("assistant", "Done."),
        ]);
        yield* use(there);
        const used = yield* decisions.snapshot(there);
        const [, logs] = yield* warnings(
          receiveRows(there, {
            ...NO_ROWS,
            parked: [parkedRow("Rerun the backfill.")],
            pins: [{ message: 0, pinnedAt: "2026-01-01T00:00:00.000Z" }],
          }),
        );
        assert.deepEqual(yield* decisions.snapshot(there), used, name);
        assert.equal(yield* handoffApplied(there), 0, name);
        assert.deepEqual(
          logs,
          ["A moved thread was used before its Tracker rows were written; it keeps its own"],
          name,
        );
      }
    }).pipe(Effect.provide(withDecisions)),
);

const decodeHandoffRows = Schema.decodeUnknownSync(ThreadHandoffRows);

it.effect("(fork) a hidden artifact moves hidden; rows from a build before hiding show", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message(
      "a1",
      "r1",
      "assistant",
      "https://claude.ai/artifact/Hidden1 and https://claude.ai/artifact/Shown1",
    );
    yield* decisions.sync(threadId);
    yield* decisions.setArtifactHidden({ threadId, id: "Hidden1", hidden: true });
    const rows = yield* decisions.handoffRows(threadId, [MessageId.make("a1")]);
    assert.isDefined(rows);
    assert.deepEqual(rows.artifacts.map((a) => [a.linkId, a.hiddenAt]).toSorted(), [
      ["Hidden1", "1970-01-01T00:00:00.000Z"],
      ["Shown1", null],
    ]);

    const there = ThreadId.make("thread:import:hidden");
    yield* seed(null, there);
    yield* importedHistory(there, [importedMessage("assistant", "Linked two.")]);
    yield* receiveRows(there, rows);
    assert.deepEqual(yield* shownAndHidden(there), {
      shown: ["Shown1"],
      count: 1,
      hidden: ["Hidden1"],
      hiddenCount: 1,
    });

    // An older build sends no hiddenAt: the row decodes shown.
    const [moved] = rows.artifacts;
    assert.isDefined(moved);
    const { hiddenAt: _hiddenAt, ...older } = moved;
    assert.deepEqual(
      decodeHandoffRows({ ...NO_ROWS, artifacts: [older] }).artifacts.map((a) => a.hiddenAt),
      [null],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "(fork) an agent's pin moves as the agent's; its sent pin stays behind, not moved as a message's",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* seed();
      yield* run("r1", 1, "completed", nextAt());
      yield* message("u1", "r1", "user", "Ship it.");
      yield* message("a1", "r1", "assistant", "Shipped.");
      yield* messageItem("item-a1", "a1", "r1", "assistant");
      yield* sentItem("s1", "r1", "The release notes.", { pin: true });
      yield* decisions.sync(threadId);
      yield* pin("u1");
      yield* decisions.agentPin({ threadId, itemId: "item-a1" });
      assert.deepEqual(
        (yield* pinsBy()).map(([id, kind, by]) => [id, kind, by]),
        [
          ["u1", "message", "user"],
          ["a1", "message", "agent"],
          ["s1", "sent", "agent"],
        ],
      );

      const rows = yield* decisions.handoffRows(
        threadId,
        ["u1", "a1"].map((id) => MessageId.make(id)),
      );
      assert.isDefined(rows);
      assert.deepEqual(rows.pins.map((p) => [p.message, p.pinnedBy]).toSorted(), [
        [0, "user"],
        [1, "agent"],
      ]);

      const there = ThreadId.make("thread:import:pins");
      yield* seed(null, there);
      yield* importedHistory(there, [
        importedMessage("user", "Ship it."),
        importedMessage("assistant", "Shipped."),
      ]);
      yield* receiveRows(there, rows);
      const moved = (yield* decisions.snapshot(there)).pinned;
      assert.deepEqual(
        moved.map((row) => [row.messageId, row.kind, row.pinnedBy, row.firstLine]),
        [
          [`${there}:000000`, "message", "user", "Ship it."],
          [`${there}:000001`, "message", "agent", "Shipped."],
        ],
      );

      // An older build sends no pinnedBy: its pins are the person's.
      assert.deepEqual(
        decodeHandoffRows({
          ...NO_ROWS,
          pins: [{ message: 0, pinnedAt: "2026-01-01T00:00:00.000Z" }],
        }).pins.map((p) => p.pinnedBy),
        ["user"],
      );
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("(fork) a sent pin whose item id is also a moving message's id stays behind", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed", nextAt());
    yield* message("u1", "r1", "user", "Ship it.");
    // Turn item ids and message ids are separate keys: one string can name both.
    yield* sentItem("u1", "r1", "The release notes.", { pin: true });
    yield* decisions.sync(threadId);
    assert.deepEqual(
      (yield* pinsBy()).map(([id, kind]) => [id, kind]),
      [["u1", "sent"]],
    );
    const rows = yield* decisions.handoffRows(threadId, [MessageId.make("u1")]);
    assert.isDefined(rows);
    assert.deepEqual(rows.pins, []);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("(fork) two retries of a move at once write its rows once", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const there = ThreadId.make("thread:import:twice");
    yield* seed(null, there);
    yield* importedHistory(there, [importedMessage("user", "Park it.")]);
    const [, logs] = yield* warnings(
      Effect.forEach(
        ["First.", "Second."],
        (text) => receiveRows(there, { ...NO_ROWS, parked: [parkedRow(text)] }),
        { concurrency: "unbounded" },
      ),
    );
    assert.deepEqual(logs, []);
    assert.lengthOf((yield* decisions.snapshot(there)).parked, 1);
    assert.equal(yield* handoffApplied(there), 1);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("(fork) a move's rows are checked against the history the import wrote", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const there = ThreadId.make("thread:import:counted");
    yield* seed(null, there);
    // One message written; a retry's call may name a longer history, and rows at its places.
    yield* importedHistory(there, [importedMessage("user", "Pin it.")]);
    const at = "2026-01-01T00:00:00.000Z";
    yield* receiveRows(there, {
      ...NO_ROWS,
      pins: [
        { message: 0, pinnedAt: at },
        { message: 1, pinnedAt: at },
      ],
    });
    // The table, not the snapshot: the snapshot's join hides a pin on a message the thread lacks.
    const pins = yield* sql<{ readonly messageId: string }>`
      SELECT message_id AS "messageId" FROM fork_thread_pinned_messages WHERE thread_id = ${there}
    `;
    assert.deepEqual(
      pins.map((pin) => pin.messageId),
      [`${there}:000000`],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("(fork) a retry whose history starts earlier than the import's writes no rows", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const there = ThreadId.make("thread:import:shifted");
    yield* seed(null, there);
    const written = [importedMessage("user", "Pin it."), importedMessage("assistant", "Pinned.")];
    yield* importedHistory(there, written);
    // The retry kept one older message, so its place 0 is not the import's.
    const [, logged] = yield* warnings(
      receiveRows(
        there,
        { ...NO_ROWS, pins: [{ message: 0, pinnedAt: "2026-01-01T00:00:00.000Z" }] },
        [importedMessage("user", "An older message."), ...written],
      ),
    );
    assert.deepEqual((yield* decisions.snapshot(there)).pinned, []);
    assert.isTrue(logged.some((line) => line.includes("name another history")));
  }).pipe(Effect.provide(withDecisions)),
);

// Stale questions (FORK.md, "Stale questions"): `replaces` on ask, Keep, withdrawals in a reply.

const settledOf = Effect.fn("settledOf")(function* (label: string) {
  const shown = yield* question(label);
  return [shown?.state, shown?.answerText, shown?.settledByAgent, shown?.settledHow];
});

it.effect("(fork) ask's replaces closes each named question as replaced by the new label", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r0", 0, "completed");
    yield* message("a0", "r0", "assistant", REPLY);
    yield* decisions.sync(threadId);
    yield* run("r1", 1, "running", nextAt());
    const asked = yield* askNow([{ ...ASKED, replaces: ["Q4", "Q5"] }]);
    assert.deepEqual(
      asked.map((q) => [q.label, q.state]),
      [["Q6", "open"]],
    );
    assert.deepEqual(yield* settledOf("Q4"), ["dropped", "Replaced by Q6", true, "replaced"]);
    assert.deepEqual(yield* settledOf("Q5"), ["dropped", "Replaced by Q6", true, "replaced"]);
    const listedQ4 = (yield* decisions.agentQuestions(threadId)).find((q) => q.label === "Q4");
    assert.deepEqual([listedQ4?.answeredBy, listedQ4?.answer], ["agent", "Replaced by Q6"]);
    // Undo is Reopen, and it clears how the agent closed it.
    yield* decisions.reopen(yield* target("Q4"));
    assert.deepEqual(yield* settledOf("Q4"), ["open", null, false, null]);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect(
  "(fork) ask refuses replaces naming another thread's, a closed, its own or a repeated label, writing nothing",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const sql = yield* SqlClient.SqlClient;
      yield* seed();
      const other = ThreadId.make("thread-decisions-other");
      yield* seed(null, other);
      yield* run("r0", 0, "completed");
      yield* message("a0", "r0", "assistant", REPLY);
      yield* decisions.sync(threadId);
      yield* decisions.dismiss(yield* target("Q5"));
      yield* run("r1", 1, "running", nextAt());
      yield* askNow([ASKED]);
      // Another thread's question has a label this thread never asked.
      const [elsewhere] = yield* decisions.ask({ threadId: other, questions: [ASKED] });
      assert.equal(elsewhere?.label, "Q1");
      const refused = (questions: ReadonlyArray<Parameters<typeof askNow>[0][number]>) =>
        Effect.flip(askNow(questions)).pipe(Effect.map((error) => error.message.split("\n")));
      const before = yield* rowsOf(threadId);
      // One good replace beside a bad one: nothing is written, the good one included.
      assert.deepEqual(
        yield* refused([
          { ...ASKED, replaces: ["Q4"] },
          { ...ASKED, replaces: ["Q1", "Q5"] },
        ]),
        [
          "not asked:",
          "replaces: Q1 is not a question in this thread; name only this thread's open questions.",
          "replaces: Q5 is already dismissed; it needs no replacing.",
        ],
      );
      assert.deepEqual(
        yield* refused([
          { ...ASKED, label: "Q6", replaces: ["Q6"] },
          { ...ASKED, replaces: ["Q4", "Q4"] },
        ]),
        [
          "not asked:",
          "questions[1].replaces[1]: Q4 is named twice in this call.",
          "replaces: Q6 is asked in this call; it cannot be replaced by it.",
        ],
      );
      assert.deepEqual(yield* rowsOf(threadId), before);
      assert.deepEqual(yield* states(), { Q6: "open", Q4: "open", Q5: "dismissed" });
      assert.equal((yield* decisions.snapshot(other)).questions[0]?.state, "open");

      // A write failing part way leaves no question replaced: the ask is one transaction.
      yield* sql`
        CREATE TRIGGER refuse_q8 BEFORE INSERT ON fork_thread_decision_questions
        WHEN NEW.label = 'Q8' BEGIN SELECT RAISE(ABORT, 'refused'); END
      `;
      yield* Effect.flip(askNow([{ ...ASKED, replaces: ["Q4"] }, ASKED]));
      assert.deepEqual(yield* states(), { Q6: "open", Q4: "open", Q5: "dismissed" });
    }).pipe(Effect.provide(withDecisions)),
);

it.effect("(fork) an open question reads stale N after its newest asking or its Keep", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "running", nextAt());
    const plus = (time: string, ms: number) =>
      DateTime.formatIso(DateTime.makeUnsafe(Date.parse(time) + ms));
    yield* askNow([ASKED]);
    const first = yield* question("Q1");
    assert.equal(first?.staleAfter, plus(first?.askedAt ?? "", THREAD_DECISION_STALE_AFTER_MS));
    // A re-ask is the newest revision: N runs from it.
    yield* askNow([{ ...ASKED, label: "Q1", question: "Which database now?" }]);
    const reaskedAt = DateTime.formatIso(yield* DateTime.now);
    assert.notEqual(reaskedAt, first?.askedAt);
    assert.equal(
      (yield* question("Q1"))?.staleAfter,
      plus(reaskedAt, THREAD_DECISION_STALE_AFTER_MS),
    );
    // Keep, five days on: N from then.
    const keptAt = plus(reaskedAt, 5 * 86_400_000);
    yield* TestClock.setTime(Date.parse(keptAt));
    yield* decisions.keepQuestion({ threadId, label: "Q1" });
    assert.equal((yield* question("Q1"))?.staleAfter, plus(keptAt, THREAD_DECISION_STALE_AFTER_MS));
    // Closed, it is no longer stale, and there is nothing to keep.
    yield* decisions.dismiss(yield* target("Q1"));
    assert.isNull((yield* question("Q1"))?.staleAfter);
    const refused = yield* Effect.flip(decisions.keepQuestion({ threadId, label: "Q1" }));
    assert.equal(refused.message, "Q1 is no longer open; nothing was kept.");
    // Reopened (Dismiss's Undo) a week on, it is kept from then, not stale at once.
    const reopenedAt = plus(keptAt, 7 * 86_400_000);
    yield* TestClock.setTime(Date.parse(reopenedAt));
    yield* decisions.reopen(yield* target("Q1"));
    assert.equal(
      (yield* question("Q1"))?.staleAfter,
      plus(reopenedAt, THREAD_DECISION_STALE_AFTER_MS),
    );
  }).pipe(Effect.provide(withDecisions)),
);

const isWithdraw = (prompt: string) => prompt.startsWith(WITHDRAW_SYSTEM);
const SENTENCES = "Sentences:\n<<<\n";
const sentSentences = (prompt: string) =>
  prompt.slice(prompt.indexOf(SENTENCES) + SENTENCES.length, prompt.indexOf("\n>>>")).split("\n");
// A model reading the plain forms: a label before "withdrawn", "replaced", "superseded" or "moot" in its
// clause, or after "replaces" or "dropping"; never in a conditional ("If …") or a refusal. It closes a
// re-ask that says "superseded", so the re-ask rule must hold against it.
const plainReading = (prompt: string) =>
  JSON.stringify(
    sentSentences(prompt).flatMap((sentence) =>
      /^if\b|won't/i.test(sentence)
        ? []
        : [
            ...sentence.matchAll(
              /\b(Q\d+)\b[^.;]*?\b(?:withdrawn|replaced|superseded|moot)\b|\b(?:replaces|dropping)\s+(Q\d+)/gi,
            ),
          ].map(([, before, after]) => ({ label: before ?? after, sentence })),
    ),
  );
// A model that closes every question it is sent, with the first sentence naming it: only the prefilter
// keeps anything open.
const OPEN_LINE = /^(Q\d+)[,:]/gm;
const closesAll = (prompt: string) =>
  JSON.stringify(
    [...prompt.slice(0, prompt.indexOf(SENTENCES)).matchAll(OPEN_LINE)].map(([, label]) => ({
      label,
      sentence: sentSentences(prompt).find((sentence) => sentence.includes(label ?? "")),
    })),
  );

it.effect("(fork) closes what a reply explicitly withdraws, and nothing a near miss names", () => {
  const withdrawals: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* firstPass();
    const other = ThreadId.make("thread-decisions-other");
    yield* seed(null, other);
    const [elsewhere] = yield* decisions.ask({ threadId: other, questions: [ASKED] });
    assert.equal(elsewhere?.label, "Q1");
    yield* run("r2", 2, "completed");
    yield* message("a2", "r2", "assistant", asks("Q557", "Q558", "Q574"));
    yield* decisions.sync(threadId);
    const reply = Effect.fn("reply")(function* (runId: string, ordinal: number, text: string) {
      yield* run(runId, ordinal, "completed");
      yield* message(`a-${runId}`, runId, "assistant", text);
      yield* decisions.sync(threadId);
    });

    // Near misses: no withdrawal word, a refusal, another thread's label, and a conditional, which
    // alone reaches the model, and the model keeps open.
    yield* reply(
      "r3",
      3,
      [
        "Q574 is still open.",
        "See Q574 for the cache.",
        "I won't drop Q574 yet.",
        "Q1 is withdrawn: it belongs to the other thread.",
        "If Q574 is withdrawn, the build skips the cache.",
      ].join("\n\n"),
    );
    assert.deepEqual(withdrawals.map(sentSentences), [
      ["If Q574 is withdrawn, the build skips the cache."],
    ]);
    assert.deepEqual(yield* states(), { Q557: "open", Q558: "open", Q574: "open" });
    assert.equal((yield* decisions.snapshot(other)).questions[0]?.state, "open");

    // A line asking Q574 again is a re-ask, never a withdrawal: the model is not asked.
    yield* reply(
      "r4",
      4,
      "Q574, cache plan: Is the old flow superseded now? My pick is yes: it is gone.",
    );
    assert.lengthOf(withdrawals, 1);
    assert.deepEqual(yield* states(), { Q557: "open", Q558: "open", Q574: "open" });

    // Mixed: the model reads both labels in the one sentence; only the withdrawn one closes, with it.
    yield* reply("r5", 5, "Q574 is still open; Q558 is withdrawn: the cache moved into the build.");
    assert.deepEqual(yield* settledOf("Q558"), [
      "dropped",
      "Q574 is still open; Q558 is withdrawn: the cache moved into the build.",
      true,
      "withdrawn",
    ]);
    assert.equal((yield* question("Q574"))?.state, "open");

    yield* reply("r6", 6, "Asked the cache question again below: this replaces Q574.");
    yield* reply("r7", 7, "Skipped the migration, dropping Q557.");
    assert.deepEqual(yield* settledOf("Q574"), [
      "dropped",
      "Asked the cache question again below: this replaces Q574.",
      true,
      "withdrawn",
    ]);
    assert.deepEqual(yield* settledOf("Q557"), [
      "dropped",
      "Skipped the migration, dropping Q557.",
      true,
      "withdrawn",
    ]);
    // Undo reopens it, and how it closed goes with it.
    yield* decisions.reopen(yield* target("Q557"));
    assert.deepEqual(yield* settledOf("Q557"), ["open", null, false, null]);
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.sync(() => {
          if (isFind(prompt)) return finding();
          if (!isWithdraw(prompt)) return verdict([]);
          withdrawals.push(prompt);
          return plainReading(prompt);
        }),
      ),
    ),
  );
});

it.effect("(fork) a withdrawal the model gives no usable answer for closes nothing", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* firstPass();
    yield* run("r2", 2, "completed");
    yield* message("a2", "r2", "assistant", asks("Q558"));
    yield* decisions.sync(threadId);
    yield* run("r3", 3, "completed");
    yield* message("a3", "r3", "assistant", "Q558 is withdrawn: the cache moved.");
    yield* decisions.sync(threadId);
    assert.equal((yield* question("Q558"))?.state, "open");
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("(fork) how the agent closed a question and its Keep move with a thread", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* seed();
    yield* run("r1", 1, "completed");
    yield* message("a1", "r1", "assistant", REPLY);
    yield* decisions.sync(threadId);
    yield* askNow([{ ...ASKED, replaces: ["Q4"] }]);
    yield* TestClock.setTime(Date.parse(nextAt()));
    const keptAt = DateTime.formatIso(yield* DateTime.now);
    yield* decisions.keepQuestion({ threadId, label: "Q5" });
    const rows = yield* decisions.handoffRows(threadId, [MessageId.make("a1")]);
    assert.isDefined(rows);
    assert.deepEqual(
      rows.questions.map((q) => [q.label, q.settledHow, q.keptAt]),
      [
        ["Q4", "replaced", null],
        ["Q5", null, keptAt],
        ["Q6", null, null],
      ],
    );

    const there = ThreadId.make("thread:import:stale");
    yield* seed(null, there);
    yield* importedHistory(there, [{ role: "assistant", text: REPLY, createdAt: nextAt() }]);
    yield* TestClock.setTime(Date.parse(nextAt()));
    yield* receiveRows(there, rows);
    const moved = (yield* decisions.snapshot(there)).questions;
    assert.deepEqual(
      moved.map((q) => [q.label, q.answerText, q.settledHow, q.staleAfter]),
      [
        [
          "Q6",
          null,
          null,
          DateTime.formatIso(
            DateTime.makeUnsafe(
              Date.parse(moved[0]?.askedAt ?? "") + THREAD_DECISION_STALE_AFTER_MS,
            ),
          ),
        ],
        ["Q4", "Replaced by Q6", "replaced", null],
        [
          "Q5",
          null,
          null,
          DateTime.formatIso(
            DateTime.makeUnsafe(Date.parse(keptAt) + THREAD_DECISION_STALE_AFTER_MS),
          ),
        ],
      ],
    );

    // A build from before them sends neither: the row reads settled by the agent, never kept.
    const [replaced] = rows.questions;
    assert.isDefined(replaced);
    const { settledHow: _settledHow, keptAt: _keptAt, ...older } = replaced;
    assert.deepEqual(
      decodeHandoffRows({ ...NO_ROWS, questions: [older] }).questions.map((q) => [
        q.settledBy,
        q.settledHow,
        q.keptAt,
      ]),
      [["agent", null, null]],
    );
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("(fork) records when it learned of a choice, once, and of what a move brings", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const sql = yield* SqlClient.SqlClient;
    const learned = Effect.fn("learned")(function* (id: ThreadId) {
      const rows = yield* sql<{ readonly at: string | null }>`
        SELECT recorded_at AS at FROM fork_thread_decided_without_asking WHERE thread_id = ${id}
        UNION ALL SELECT recorded_at FROM fork_thread_decision_questions WHERE thread_id = ${id}
      `;
      return rows.map((row) => row.at);
    });
    yield* seed();
    yield* run("r1", 1, "completed");
    const reply = decided("Kept the index.", asks("Q1"));
    yield* message("a1", "r1", "assistant", reply);
    // Read an hour after the reply began, then read again whole.
    yield* TestClock.setTime(Date.parse(nextAt()) + 3_600_000);
    const first = DateTime.formatIso(yield* DateTime.now);
    yield* decisions.sync(threadId);
    // The question tells its asking, which nothing compares with the mark.
    assert.deepEqual(yield* learned(threadId), [first, null]);
    yield* TestClock.adjust("1 hour");
    yield* sql`UPDATE fork_thread_decision_sync SET after_created_at = '', after_message_id = ''`;
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* learned(threadId), [first, null]);

    const rows = yield* decisions.handoffRows(threadId, [MessageId.make("a1")]);
    assert.isDefined(rows);
    const there = ThreadId.make("thread:import:learned");
    yield* seed(null, there);
    yield* importedHistory(there, [{ role: "assistant", text: reply, createdAt: nextAt() }]);
    yield* TestClock.adjust("1 hour");
    const moved = DateTime.formatIso(yield* DateTime.now);
    yield* receiveRows(there, rows);
    assert.deepEqual(yield* learned(there), [moved, moved]);
  }).pipe(Effect.provide(withDecisions)),
);

it.effect("(fork) keeps an agent's plain words through a re-ask, a rewind and a move", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const sql = yield* SqlClient.SqlClient;
    const headlines = Effect.fn("headlines")(function* (id: ThreadId) {
      const rows = yield* sql<{ readonly headline: string | null }>`
        SELECT headline FROM fork_thread_decision_questions WHERE thread_id = ${id}
        UNION ALL SELECT headline FROM fork_thread_decided_without_asking WHERE thread_id = ${id}
      `;
      return rows.map((row) => row.headline);
    });
    yield* seed();
    yield* run("r1", 1, "running", nextAt());
    const [asked] = yield* askNow([{ ...ASKED, headline: "  Where the page\nkeeps its data " }]);
    // As a session from before headlines sends a choice, and as one does now.
    yield* decideNow(["Kept the index.", { text: "Named it x.", headline: "It has a new name" }]);
    const first = ["Where the page keeps its data", null, "It has a new name"];
    assert.deepEqual(yield* headlines(threadId), first);

    yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed' WHERE run_id = 'r1'`;
    yield* run("r2", 2, "running", nextAt());
    yield* askNow([{ ...ASKED, label: asked!.label, headline: "Where it keeps its files" }]);
    assert.equal((yield* headlines(threadId))[0], "Where it keeps its files");
    yield* rewind("r2");
    yield* decisions.sync(threadId);
    assert.deepEqual(yield* headlines(threadId), first);

    const rows = yield* decisions.handoffRows(threadId, []);
    assert.isDefined(rows);
    const there = ThreadId.make("thread:import:headlines");
    yield* seed(null, there);
    yield* TestClock.setTime(Date.parse(nextAt()));
    yield* receiveRows(there, rows);
    assert.deepEqual(yield* headlines(there), first);

    // A build from before them sends none.
    const [choice] = rows.decided;
    assert.isDefined(choice);
    const { headline: _headline, ...older } = choice;
    assert.isNull(decodeHandoffRows({ ...NO_ROWS, decided: [older] }).decided[0]?.headline);
  }).pipe(Effect.provide(withDecisions)),
);

// Withdrawals under a model that closes whatever it is sent: the prefilter alone keeps these open.
const withdrawingThread = Effect.fn("withdrawingThread")(function* (
  ...labels: ReadonlyArray<string>
) {
  const decisions = yield* ThreadDecisions.ThreadDecisions;
  yield* firstPass();
  yield* run("r2", 2, "completed");
  yield* message("a2", "r2", "assistant", asks(...labels));
  yield* decisions.sync(threadId);
  return Effect.fn("reply")(function* (runId: string, ordinal: number, text: string) {
    yield* run(runId, ordinal, "completed");
    yield* message(`a-${runId}`, runId, "assistant", text);
    yield* decisions.sync(threadId);
  });
});

it.effect("(fork) never withdraws the question that replaces another", () => {
  const withdrawals: string[] = [];
  return Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const reply = yield* withdrawingThread("Q4", "Q7");
    yield* decisions.dismiss(yield* target("Q4"));
    yield* reply("r3", 3, "Q7 replaces Q4.");
    assert.deepEqual(withdrawals, []);
    assert.equal((yield* question("Q7"))?.state, "open");
    yield* decisions.reopen(yield* target("Q4"));
    yield* reply("r4", 4, "Q4: withdrawn, superseded by Q7.");
    assert.deepEqual(yield* settledOf("Q4"), [
      "dropped",
      "Q4: withdrawn, superseded by Q7.",
      true,
      "withdrawn",
    ]);
    assert.equal((yield* question("Q7"))?.state, "open");
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.sync(() => {
          if (isFind(prompt)) return finding();
          if (!isWithdraw(prompt)) return verdict([]);
          withdrawals.push(prompt);
          return closesAll(prompt);
        }),
      ),
    ),
  );
});

it.effect(
  "(fork) a rewind reopens what the rewound reply withdrew or the rewound ask replaced",
  () =>
    Effect.gen(function* () {
      const reply = yield* withdrawingThread("Q4", "Q5");
      yield* reply("r3", 3, "Q4 is withdrawn: the cache moved.");
      assert.deepEqual((yield* settledOf("Q4"))[3], "withdrawn");
      yield* run("r4", 4, "running", nextAt());
      const [asked] = yield* askNow([{ ...ASKED, replaces: ["Q5"] }]);
      assert.deepEqual(yield* settledOf("Q5"), [
        "dropped",
        `Replaced by ${asked?.label}`,
        true,
        "replaced",
      ]);
      yield* run("r4", 4, "completed", nextAt());
      yield* rewind("r3", "r4");
      // A month on: reopened, they are kept from then, not stale at once.
      yield* TestClock.setTime(Date.parse("2026-02-02T00:00:00.000Z"));
      yield* (yield* ThreadDecisions.ThreadDecisions).sync(threadId);
      assert.deepEqual(yield* settledOf("Q4"), ["open", null, false, null]);
      assert.equal((yield* question("Q4"))?.staleAfter, "2026-02-05T00:00:00.000Z");
      assert.deepEqual(yield* settledOf("Q5"), ["open", null, false, null]);
      assert.isUndefined(yield* question(asked?.label ?? ""));
    }).pipe(
      Effect.provide(
        decisionsWith((prompt) =>
          Effect.sync(() =>
            isWithdraw(prompt) ? closesAll(prompt) : isFind(prompt) ? finding() : verdict([]),
          ),
        ),
      ),
    ),
);

it.effect("(fork) a closing by the user never reads as the agent's withdrawal", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const reply = yield* withdrawingThread("Q4", "Q5");
    yield* reply("r3", 3, "Q4 is withdrawn: the cache moved.");
    // An older build's reopen clears settled_by and leaves settled_how; the user's answer then closes it.
    yield* sql`
      UPDATE fork_thread_decision_questions
      SET state = 'open', answer_text = NULL, resolved_at = NULL, settled_by = NULL
      WHERE thread_id = ${threadId} AND label = 'Q4'
    `;
    yield* run("r4", 4, "completed");
    yield* message("u4", "r4", "user", "Q4: yes");
    yield* (yield* ThreadDecisions.ThreadDecisions).sync(threadId);
    assert.deepEqual(yield* settledOf("Q4"), ["answered", "Q4: yes", false, null]);
    const [stored] = yield* sql<{ readonly how: string | null }>`
      SELECT settled_how AS how FROM fork_thread_decision_questions
      WHERE thread_id = ${threadId} AND label = 'Q4'
    `;
    assert.isNull(stored?.how);
    // A row an older build closed so reads as the user's too.
    yield* sql`
      UPDATE fork_thread_decision_questions SET state = 'answered', settled_how = 'withdrawn'
      WHERE thread_id = ${threadId} AND label = 'Q5'
    `;
    assert.isNull((yield* question("Q5"))?.settledHow);
  }).pipe(
    Effect.provide(
      decisionsWith((prompt) =>
        Effect.sync(() =>
          isWithdraw(prompt) ? closesAll(prompt) : isFind(prompt) ? finding() : verdict([]),
        ),
      ),
    ),
  ),
);

// Fork (FORK.md, "Phone alerts"): the alerts read questions from the real Tracker's rows, as its
// change hub announces them, mid-run.
it.effect(
  "phone alerts announce a question an agent asks mid-run, from the Tracker's own rows",
  () =>
    Effect.gen(function* () {
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const sql = yield* SqlClient.SqlClient;
      yield* seed();
      yield* run("r1", 1, "running", nextAt());
      yield* sql`
      INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
      VALUES ('session-1', 'owner', '[]', 'pairing', '1970-01-01T00:00:00.000Z',
        '2099-01-01T00:00:00.000Z')
    `;
      const phone = makeSubscriber("https://fcm.googleapis.com/fcm/send/phone");
      const service = makeStandInPushService([phone]);
      const thread = {
        id: threadId,
        title: "Thread",
        lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
        archivedAt: null,
        snoozedUntil: null,
        snoozedAt: null,
      } as never;
      const threads = { getAgentAwarenessSnapshot: () => Effect.succeed({ threads: [thread] }) };
      const alertsLayer = Layer.effect(
        PhoneAlerts.PhoneAlerts,
        PhoneAlerts.makeWithSource({ threads, decisions, addUses: () => Effect.void }),
      ).pipe(
        Layer.provideMerge(PhoneAlertsStore.layer),
        Layer.provide(
          Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
            getEnvironmentId: Effect.succeed(EnvironmentId.make("env-a")),
          }),
        ),
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(
          ServerSecretStore.layer.pipe(
            Layer.provideMerge(
              ServerConfig.layerTest(process.cwd(), { prefix: "t3-decisions-alerts-" }),
            ),
            Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
          ),
        ),
      );
      // A device subscribed just before the question, as the clock reads then.
      yield* TestClock.setTime(Date.parse(nextAt()));
      yield* Effect.gen(function* () {
        const alerts = yield* PhoneAlerts.PhoneAlerts;
        const publicKey = yield* alerts.publicKey;
        yield* alerts.subscribe(
          { endpoint: phone.endpoint, ...phone.keys, publicKey, finished: false },
          "session-1",
        );
        yield* PhoneAlerts.listen({
          events: { latestSequence: () => Effect.succeed(0), stream: () => Stream.never },
          threads,
          changedQuestions: decisions.changed,
        });
        for (let i = 0; i < 5; i += 1) yield* Effect.yieldNow;
        yield* askNow([ASKED]);
        for (let i = 0; i < 5; i += 1) yield* Effect.yieldNow;
        yield* TestClock.adjust(PhoneAlerts.QUESTION_SETTLE_MS);
        // The push key is read from a file here, which no number of yields waits for.
        yield* Effect.promise(() =>
          expect.poll(() => service.deliveries.length).toBeGreaterThanOrEqual(1),
        );
        for (let i = 0; i < 40; i += 1) yield* Effect.yieldNow;
      }).pipe(
        Effect.scoped,
        Effect.provide(alertsLayer),
        Effect.provideService(FetchHttpClient.Fetch, service.fetch),
      );
      assert.deepEqual(
        service.deliveries.map((delivery) => delivery.payload),
        [
          {
            v: 1,
            kind: "question",
            environmentId: "env-a",
            threadId,
            title: "Thread",
            detail: "Q1, cache database",
            question: "Which database should the cache use?\n• SQLite\n• Postgres",
            tag: `thread:env-a:${threadId}`,
          },
        ],
      );
    }).pipe(Effect.provide(withDecisions)),
);

// Fork (FORK.md, "Pinned messages"): `userMessages.fork.test.ts` has which messages these are.
it.effect("gives a thread's own messages to who asks for them", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const at = nextAt();
    const item = { messageId: "sent", createdBy: "user", text: "Is the harbour open?" };
    yield* sql`
      INSERT INTO orchestration_v2_projection_turn_items (
        turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
      ) VALUES ('item:sent', ${threadId}, 1, 'user_message', 'completed', ${at},
        ${JSON.stringify(item)})
    `;
    const { messages } = yield* decisions.userMessages(threadId);
    assert.deepEqual(
      messages.map(({ id, text, createdAt }) => ({ id: id as string, text, createdAt })),
      [{ id: "sent", text: "Is the harbour open?", createdAt: at }],
    );
  }).pipe(Effect.provide(withDecisions)),
);
