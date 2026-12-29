// oxlint-disable t3code/no-mock-soup-in-tests -- a fork test from before upstream banned mocks in new tests (6068); upstream grandfathers its own the same way (legacy-mock-soup-allowlist.json).
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EventId, MessageId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { TextGenerationError } from "@t3tools/contracts/git";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { assert, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import {
  formatComposerContextReference,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionMaintenance from "../orchestration-v2/ProjectionMaintenance.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import { CLAUDE_MODEL_SELECTION } from "../../testkit/fixtures/shared.ts";
import * as ProviderSessionRuntime from "../persistence/ProviderSessionRuntime.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as AgentSessionImporter from "../project/AgentSessionImporter.ts";
import * as AgentSessionScanner from "../project/AgentSessionScanner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as DecisionJudge from "./DecisionJudge.ts";
import * as ThreadDecisions from "./ThreadDecisions.ts";
import { sweepDeletedThreads } from "./sweepDeletedThreads.ts";

// A deleted import: thread re-imported through AgentSessionImporter, as upstream's "re-import brings
// back a deleted import thread with its continued transcript" does, with the rows its delete kept.

const projectId = ProjectId.make("reimport-project");
const sessionId = "9c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f";
const threadId = ThreadId.make(`import:${CLAUDE_MODEL_SELECTION.instanceId}:${sessionId}`);

const stores = Layer.mergeAll(
  EventStore.layer,
  ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
).pipe(Layer.provideMerge(SqlitePersistence.layerMemory));
const persistence = Layer.mergeAll(
  stores,
  EventSink.layer.pipe(Layer.provide(stores)),
  ProviderSessionRuntime.layer.pipe(Layer.provide(SqlitePersistence.layerMemory)),
  IdAllocator.layer,
  ProjectionMaintenance.layer.pipe(Layer.provide(SqlitePersistence.layerMemory)),
);
// A model that cannot be reached: the rules alone read every message.
const decisions = ThreadDecisions.layer.pipe(
  Layer.provide(
    DecisionJudge.layer.pipe(
      Layer.provide(
        Layer.mock(TextGeneration.TextGeneration)({
          generateTranscriptionPostProcessing: () =>
            Effect.fail(
              new TextGenerationError({
                operation: "generateTranscriptionPostProcessing",
                detail: "offline",
              }),
            ),
        }),
      ),
      Layer.provide(
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
      ),
      Layer.provide(ServerSettings.layerTest()),
      Layer.provide(NodeServices.layer),
    ),
  ),
);

type Said = { readonly role: "user" | "assistant"; readonly text: string; readonly at: string };

// The session's transcript as the scanner reads it.
const transcript = (size: number, messages: ReadonlyArray<Said>) =>
  ({
    _tag: "Importable",
    source: {
      provider: "claudeAgent",
      providerInstanceId: CLAUDE_MODEL_SELECTION.instanceId,
      providerSessionId: sessionId,
      filePath: `/tmp/${sessionId}.jsonl`,
      size,
      mtimeMs: size,
      device: 3,
      inode: 4,
      birthtimeMs: 1,
    },
    thread: {
      source: "claudeAgent",
      providerInstanceId: CLAUDE_MODEL_SELECTION.instanceId,
      providerSessionId: sessionId,
      title: "Imported thread",
      model: CLAUDE_MODEL_SELECTION.model,
      contextTokens: null,
      createdAt: messages[0]?.at ?? "",
      updatedAt: messages.at(-1)?.at ?? "",
      omittedMessageCount: 0,
      messages: messages.map(({ role, text, at }) => ({ role, text, createdAt: at })),
    },
    worktree: null,
  }) satisfies AgentSessionScanner.AgentSessionRecentThread;

const importSession = Effect.fn("importSession")(function* (
  scanned: ReturnType<typeof transcript>,
) {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const context = yield* Layer.build(
    AgentSessionImporter.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(EventSink.EventSinkV2, yield* EventSink.EventSinkV2),
          ServerSettings.layerTest(),
          Layer.succeed(IdAllocator.IdAllocatorV2, yield* IdAllocator.IdAllocatorV2),
          Layer.succeed(
            ProjectionMaintenance.ProjectionMaintenanceV2,
            yield* ProjectionMaintenance.ProjectionMaintenanceV2,
          ),
          Layer.succeed(
            ProviderSessionRuntime.ProviderSessionRuntimeRepository,
            yield* ProviderSessionRuntime.ProviderSessionRuntimeRepository,
          ),
          Layer.mock(AgentSessionScanner.AgentSessionScanner)({
            recentThreads: () => Stream.make(scanned),
          }),
          Layer.mock(ProjectService.ProjectService)({
            getById: () =>
              Effect.succeedSome({
                id: projectId,
                title: "Project",
                workspaceRoot: "/workspace/project",
                defaultModelSelection: null,
                scripts: [],
                createdAt: scanned.thread.createdAt,
                updatedAt: scanned.thread.createdAt,
                deletedAt: null,
              }),
          }),
          Layer.mock(Orchestrator.OrchestratorV2)({
            getThreadRecords: (id, fields) =>
              projections
                .getThreadRecords(id, fields)
                .pipe(
                  Effect.mapError(
                    (cause) =>
                      new Orchestrator.OrchestratorProjectionError({ threadId: id, cause }),
                  ),
                ),
            getThreadLinkMetadata: (ids) =>
              projections.getThreadLinkMetadata(ids).pipe(Effect.orDie),
          }),
          Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({}),
          Layer.succeed(
            ThreadCommandExecutor.ThreadCommandExecutor,
            yield* ThreadCommandExecutor.make,
          ),
        ),
      ),
    ),
  );
  return yield* Context.get(context, AgentSessionImporter.AgentSessionImporter)
    .importRecentAgentThreads({ projectId })
    .pipe(Effect.orDie);
});

// A message of T3's own run: a random id and T3's time.
const runMessage = (
  id: string,
  role: "user" | "assistant",
  text: string,
  at: string,
  context?: OrchestrationV2ConversationMessage["context"],
) => {
  const payload: OrchestrationV2ConversationMessage = {
    createdBy: role === "user" ? "user" : "agent",
    creationSource: role === "user" ? "web" : "server",
    id: MessageId.make(id),
    threadId,
    runId: RunId.make("run:t3"),
    nodeId: null,
    role,
    text,
    attachments: [],
    ...(context === undefined ? {} : { context }),
    streaming: false,
    createdAt: DateTime.makeUnsafe(at),
    updatedAt: DateTime.makeUnsafe(at),
  };
  return {
    id: EventId.make(`${id}:updated`),
    type: "message.updated",
    threadId,
    occurredAt: DateTime.makeUnsafe(at),
    payload,
  } satisfies OrchestrationV2DomainEvent;
};

const REPLY = [
  "Migrated.",
  "",
  "**Decided without asking**",
  "- Kept the old index.",
  "",
  "Q1, table name: Rename it? My pick is no: nothing reads it yet.",
].join("\n");

const fixIt: Said = { role: "user", text: "Fix it", at: "2026-09-01T10:00:00.000Z" };
const fixed: Said = { role: "assistant", text: "Fixed", at: "2026-09-01T10:00:01.000Z" };
const prompt: Said = { role: "user", text: "Migrate it.", at: "2026-09-01T10:05:00.000Z" };
// T3 stamps the reply when it starts; the transcript when it is written, a second later here.
const replyAt = "2026-09-01T10:05:10.000Z";
const replyCopyAt = "2026-09-01T10:05:11.000Z";

// The session's first import.
const importOnce = Effect.fn("importOnce")(function* () {
  assert.deepEqual(yield* importSession(transcript(100, [fixIt, fixed])), {
    importedCount: 1,
    skippedCount: 0,
  });
});

// A run in T3 (its prompt and reply, random ids), read by a sync.
const runInT3 = Effect.fn("runInT3")(function* (
  promptText: string,
  reply: string,
  context?: OrchestrationV2ConversationMessage["context"],
) {
  const sink = yield* EventSink.EventSinkV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const tracker = yield* ThreadDecisions.ThreadDecisions;
  const { thread } = yield* projections.getThreadRecords(threadId, []);
  const at = DateTime.makeUnsafe(prompt.at);
  yield* sink.write({
    events: [
      {
        id: EventId.make("run:t3:updated"),
        type: "run.updated",
        threadId,
        occurredAt: at,
        payload: {
          id: RunId.make("run:t3"),
          threadId,
          ordinal: 1,
          providerInstanceId: thread.providerInstanceId,
          modelSelection: thread.modelSelection,
          providerThreadId: null,
          userMessageId: MessageId.make("message:t3-prompt"),
          rootNodeId: null,
          activeAttemptId: null,
          status: "completed",
          requestedAt: at,
          startedAt: at,
          completedAt: DateTime.makeUnsafe(replyAt),
          checkpointId: null,
          contextHandoffId: null,
        },
      },
      runMessage("message:t3-prompt", "user", promptText, prompt.at, context),
      runMessage("message:t3-reply", "assistant", reply, replyAt),
    ],
  });
  yield* tracker.sync(threadId);
});

// Deletes the thread, syncs part way through the purge, and sweeps a day later: the rows stay.
const deleteAndSweep = Effect.fn("deleteAndSweep")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { thread } = yield* (yield* ProjectionStore.ProjectionStoreV2).getThreadRecords(
    threadId,
    [],
  );
  const sink = yield* EventSink.EventSinkV2;
  const tracker = yield* ThreadDecisions.ThreadDecisions;
  const deletedAt = DateTime.makeUnsafe("2026-09-02T00:00:00.000Z");
  yield* sink.write({
    events: [
      {
        id: EventId.make(`${threadId}:deleted`),
        type: "thread.deleted",
        threadId,
        providerInstanceId: thread.providerInstanceId,
        occurredAt: deletedAt,
        payload: { ...thread, deletedAt, updatedAt: deletedAt },
      },
    ],
  });
  // A sync part way through the purge, which has taken T3's messages so far: the imported ones it
  // left come back under the same ids, so the watermark must not move to one of them.
  yield* sql`
    DELETE FROM orchestration_v2_projection_messages
    WHERE message_id IN ('message:t3-prompt', 'message:t3-reply')
  `;
  yield* tracker.sync(threadId);
  yield* TestClock.setTime(Date.UTC(2026, 8, 3));
  yield* sweepDeletedThreads;
});

// The transcript holds T3's run too, and a turn taken in the terminal after the delete.
const reimport = Effect.fn("reimport")(function* (
  promptText: string,
  reply: string,
  continuation: string | undefined,
) {
  const tracker = yield* ThreadDecisions.ThreadDecisions;
  const continued: ReadonlyArray<Said> =
    continuation === undefined
      ? []
      : [
          { role: "user", text: "Go on", at: "2026-09-02T09:00:00.000Z" },
          { role: "assistant", text: continuation, at: "2026-09-02T09:00:30.000Z" },
        ];
  const restored = yield* importSession(
    transcript(200, [
      fixIt,
      fixed,
      { ...prompt, text: promptText },
      { role: "assistant", text: reply, at: replyCopyAt },
      ...continued,
    ]),
  );
  assert.deepEqual(restored, { importedCount: 1, skippedCount: 0 });
  yield* tracker.sync(threadId);
  return yield* tracker.snapshot(threadId);
});

const withImporter = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    Layer.Success<typeof decisions> | Layer.Success<typeof persistence> | Scope.Scope
  >,
) =>
  effect.pipe(
    Effect.provide(
      decisions.pipe(
        Layer.provideMerge(persistence),
        Layer.provideMerge(NodeCrypto.layerSecureRandom),
      ),
    ),
    Effect.scoped,
  );

it.effect(
  "a re-import does not read again what the deleted thread read, but reads its continuation",
  () =>
    withImporter(
      Effect.gen(function* () {
        const tracker = yield* ThreadDecisions.ThreadDecisions;
        yield* importOnce();
        yield* runInT3(prompt.text, REPLY);
        // Settled in the panel.
        yield* tracker.dismiss({
          threadId,
          label: "Q1",
          sourceMessageId: MessageId.make("message:t3-reply"),
        });
        yield* deleteAndSweep();
        const snapshot = yield* reimport(
          prompt.text,
          REPLY,
          "Done.\n\nQ2, index name: Keep it? My pick is yes: it is read.",
        );
        assert.deepEqual(
          {
            questions: snapshot.questions.map((q) => [q.label, q.state]),
            decided: snapshot.decidedWithoutAsking.map((item) => item.text),
          },
          {
            questions: [
              ["Q2", "open"],
              ["Q1", "dismissed"],
            ],
            decided: ["Kept the old index."],
          },
        );
      }),
    ),
);

it.effect(
  "a re-import keeps an unlinked artifact gone, and reads a link the continuation adds",
  () =>
    withImporter(
      Effect.gen(function* () {
        const tracker = yield* ThreadDecisions.ThreadDecisions;
        const reply = "Published https://claude.ai/artifact/Unlinked1";
        yield* importOnce();
        yield* runInT3(prompt.text, reply);
        // The user takes the mention as their own link, then unlinks it.
        yield* tracker.linkArtifact({ threadId, url: "https://claude.ai/artifact/Unlinked1" });
        yield* tracker.unlinkArtifact({ threadId, id: "Unlinked1" });
        assert.deepEqual((yield* tracker.snapshot(threadId)).artifacts, []);
        yield* deleteAndSweep();
        const snapshot = yield* reimport(
          prompt.text,
          reply,
          "Also https://claude.ai/artifact/Continued2",
        );
        assert.deepEqual(
          snapshot.artifacts.map((artifact) => artifact.id),
          ["Continued2"],
        );
      }),
    ),
);

// With no continuation nothing new is read, so the artifacts' move must be stored when found, as the
// decisions' is, or it is judged again against a later assistant-only tail.
it.effect("a re-import with no continuation stores both watermarks at the copied tail", () =>
  withImporter(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* importOnce();
      yield* runInT3(prompt.text, "Published https://claude.ai/artifact/Kept1");
      yield* deleteAndSweep();
      yield* reimport(prompt.text, "Published https://claude.ai/artifact/Kept1", undefined);
      const [decision] = yield* sql<{ readonly id: string }>`
        SELECT after_message_id AS id FROM fork_thread_decision_sync WHERE thread_id = ${threadId}
      `;
      const [artifact] = yield* sql<{ readonly id: string }>`
        SELECT after_message_id AS id FROM fork_thread_artifact_sync WHERE thread_id = ${threadId}
      `;
      assert.strictEqual(artifact?.id, decision?.id);
    }),
  ),
);

it.effect("a re-import keeps a parked item Sent by a message its delete purged", () =>
  withImporter(
    Effect.gen(function* () {
      const tracker = yield* ThreadDecisions.ThreadDecisions;
      yield* importOnce();
      yield* tracker.park({
        threadId,
        parkedBy: "user",
        items: [{ kind: "agent", text: "add the index" }],
      });
      const [item] = (yield* tracker.snapshot(threadId)).parked;
      assert.isDefined(item);
      // The chip as the web composer sends it: its reference in the text, its record in the context.
      const contextId = toKindScopedComposerContextId("parked", String(item.id));
      const reference = formatComposerContextReference({
        kind: "parked",
        contextId,
        label: item.text,
      });
      const sent = `${prompt.text} ${reference}`;
      yield* runInT3(sent, REPLY, {
        version: 1,
        records: [
          {
            version: 1,
            kind: "parked",
            contextId,
            label: item.text,
            payload: { itemId: item.id, threadId, text: item.text },
          },
        ],
      });
      const sentState = Effect.map(tracker.snapshot(threadId), (snapshot) =>
        snapshot.parked.map((parked) => parked.state),
      );
      assert.deepEqual(yield* sentState, ["sent"]);
      yield* deleteAndSweep();
      // The copy of the prompt carries no chips.
      yield* reimport(sent, REPLY, "Done.");
      assert.deepEqual(yield* sentState, ["sent"]);
    }),
  ),
);
