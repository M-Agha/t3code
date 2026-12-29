import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ThreadHandoffRows } from "@t3tools/contracts/threadDecisions";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import { importsWithTrackerRows } from "../decisions/importsWithTrackerRows.ts";
import * as DecisionJudge from "../decisions/DecisionJudge.ts";
import * as ThreadDecisions from "../decisions/ThreadDecisions.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ThreadImportService from "./ThreadImportService.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";

const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const history = [
  {
    role: "user" as const,
    text: "Find why the login test flakes.",
    createdAt: "2026-10-06T10:00:00.000Z",
  },
  {
    role: "assistant" as const,
    text: "The session cookie races the redirect.",
    createdAt: "2026-10-06T10:01:00.000Z",
  },
];
const request = {
  source: {
    environmentId: EnvironmentId.make("environment:laptop"),
    threadId: ThreadId.make("thread:on-the-laptop"),
    handoffId: "handoff-1",
  },
  projectId: ProjectId.make("project:box"),
  title: "Flaky login test",
  modelSelection,
  runtimeMode: "full-access" as const,
  interactionMode: "default" as const,
  linkOrigin: { sessionId: "session-laptop", label: "T3 Code · Laptop" },
  messages: history,
  continuationPrompt: "Carry on from where you stopped on the laptop.",
  forkThreadRows: { rows: "the Tracker's" },
};

const codexAdapter: ProviderAdapter.ProviderAdapter["Service"] = {
  instanceId: modelSelection.instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
  openSession: () => Effect.die("this test does not run the effect worker"),
};

/** The import service over a real runtime, noting each command it dispatches. */
const layerFor = (dispatched: Ref.Ref<ReadonlyArray<CommandId>>) => {
  const baseRuntime = ProviderReplayHarness.layerWithRegistry(
    { name: "thread-import-service-fork" },
    ProviderAdapterRegistry.layerFromAdapters([codexAdapter]),
    {
      databaseLayer: SqlitePersistence.layerMemory,
      runEffectWorker: false,
      settings: {
        providerInstances: {
          [modelSelection.instanceId]: { driver: codexAdapter.driver, enabled: true },
        },
      },
    },
  );
  const recordedThreads = Layer.effect(
    ThreadManagement.ThreadManagementService,
    Effect.map(ThreadManagement.ThreadManagementService, (threads) =>
      ThreadManagement.ThreadManagementService.of({
        ...threads,
        dispatch: (command) =>
          Ref.update(dispatched, (seen) => [...seen, command.commandId]).pipe(
            Effect.andThen(threads.dispatch(command)),
          ),
      }),
    ),
  ).pipe(Layer.provide(baseRuntime));
  return Layer.mergeAll(
    baseRuntime,
    ThreadDecisions.layer.pipe(
      Layer.provide(
        Layer.succeed(
          DecisionJudge.DecisionJudge,
          DecisionJudge.DecisionJudge.of({
            judge: () => Effect.undefined,
            find: () => Effect.undefined,
            withdrawn: () => Effect.undefined,
          }),
        ),
      ),
      Layer.provide(SqlitePersistence.layerMemory),
    ),
    ThreadImportService.layer.pipe(
      Layer.provide(Layer.mergeAll(baseRuntime, recordedThreads, NodeCrypto.layer)),
    ),
  );
};

/** One import by the fork's service, whose Tracker rows are given to `afterHistory`. */
const importWith = (afterHistory: (threadId: ThreadId) => Effect.Effect<void>) =>
  importsWithTrackerRows.pipe(
    Effect.flatMap((imports) => imports.importThread(request)),
    Effect.updateService(ThreadDecisions.ThreadDecisions, (real) =>
      ThreadDecisions.ThreadDecisions.of({ ...real, receiveHandoffRows: afterHistory }),
    ),
  );

/** The same with real rows, one parked item, once `before` has run between the history and them. */
const importAfter = (
  before: (threadId: ThreadId) => Effect.Effect<void>,
  changes: {
    readonly continuationPrompt?: undefined;
    readonly source?: typeof request.source;
  } = {},
) =>
  importsWithTrackerRows.pipe(
    Effect.flatMap((imports) =>
      imports.importThread({
        ...request,
        ...changes,
        forkThreadRows: {
          questions: [],
          revisions: [],
          decided: [],
          finderLines: [],
          readBackAt: null,
          parked: [
            {
              kind: "me",
              text: "Check the CI logs.",
              state: "open",
              parkedBy: "user",
              createdAt: "2026-10-06T10:02:00.000Z",
              updatedAt: "2026-10-06T10:02:00.000Z",
              resolvedAt: null,
            },
          ],
          artifacts: [],
          artifactTypeNames: [],
          pins: [],
        } satisfies ThreadHandoffRows,
      }),
    ),
    Effect.updateService(ThreadDecisions.ThreadDecisions, (real) =>
      ThreadDecisions.ThreadDecisions.of({
        ...real,
        receiveHandoffRows: (threadId, ...rest) =>
          before(threadId).pipe(Effect.andThen(real.receiveHandoffRows(threadId, ...rest))),
      }),
    ),
  );

const parkedIn = (threadId: ThreadId) =>
  ThreadDecisions.ThreadDecisions.pipe(
    Effect.flatMap((decisions) => decisions.snapshot(threadId)),
    Effect.map((snapshot) => snapshot.parked.map((item) => item.text)),
  );

// (fork) The seam the Tracker's rows arrive through (FORK.md, "Tracker rows on a handoff").
it.effect(
  "afterHistory runs on the history before the first run, a retry's too after a crash",
  () =>
    Effect.gen(function* () {
      const dispatched = yield* Ref.make<ReadonlyArray<CommandId>>([]);
      yield* Effect.gen(function* () {
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const seen = yield* Ref.make<ReadonlyArray<readonly [number, number]>>([]);
        const afterHistory = (threadId: ThreadId) =>
          Effect.gen(function* () {
            const projection = yield* projections.getThreadProjection(threadId).pipe(Effect.orDie);
            const commands = (yield* Ref.get(dispatched)).length;
            yield* Ref.update(seen, (calls) => [
              ...calls,
              [projection.messages.length, commands] as const,
            ]);
          });

        // The import stops between its history and the hook: the thread is written, nothing sent.
        const crashed = yield* importWith(() => Effect.interrupt).pipe(Effect.exit);
        assert.isTrue(Exit.hasInterrupts(crashed));
        assert.isEmpty(yield* Ref.get(dispatched));

        // The retry finds the thread and still runs the hook before the continuation; so does every
        // later one, after it (the hook does its work once).
        const first = yield* importWith(afterHistory);
        const later = yield* importWith(afterHistory);
        // Each sees the thread the crashed import made, and only the first starts its run.
        assert.isFalse(first.created);
        assert.isFalse(later.created);
        assert.strictEqual(later.runId, first.runId);
        // By the later import the continuation's own message is in the history too.
        assert.deepEqual(yield* Ref.get(seen), [
          [history.length, 0],
          [history.length + 1, 1],
        ]);
      }).pipe(Effect.provide(layerFor(dispatched)));
    }),
);

// The source sends a move's import again when the reply is lost, while the first may still run here.
it.effect("two imports of one move at once write its rows once and start one first run", () =>
  Effect.gen(function* () {
    const dispatched = yield* Ref.make<ReadonlyArray<CommandId>>([]);
    yield* Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const atRows = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const first = yield* importAfter(() =>
        Deferred.succeed(atRows, undefined).pipe(Effect.andThen(Deferred.await(release))),
      ).pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.await(atRows);
      // The second carries no rows, as when the source's sync did not finish: started now, its run
      // would make the first's rows too late.
      const second = yield* importsWithTrackerRows.pipe(
        Effect.flatMap((imports) =>
          imports.importThread({ ...request, forkThreadRows: undefined }),
        ),
        Effect.forkChild({ startImmediately: true }),
      );
      for (let turn = 0; turn < 200; turn++) yield* Effect.yieldNow;
      assert.isEmpty(yield* Ref.get(dispatched));

      yield* Deferred.succeed(release, undefined);
      const made = yield* Fiber.join(first);
      const found = yield* Fiber.join(second);
      assert.isTrue(made.created);
      assert.isFalse(found.created);
      assert.strictEqual(found.runId, made.runId);
      assert.deepEqual(yield* parkedIn(made.threadId), ["Check the CI logs."]);
      const { runs, messages } = yield* projections.getThreadProjection(made.threadId);
      assert.lengthOf(runs, 1);
      assert.lengthOf(messages, history.length + 1);
    }).pipe(Effect.provide(layerFor(dispatched)));
  }),
);

// Upstream's import goes on when a tunnel cuts its request; its rows must too, or its run starts first.
it.effect("a request cut while its rows are held still writes them before the one first run", () =>
  Effect.gen(function* () {
    const dispatched = yield* Ref.make<ReadonlyArray<CommandId>>([]);
    yield* Effect.gen(function* () {
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const atRows = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const cut = yield* importAfter(() =>
        Deferred.succeed(atRows, undefined).pipe(Effect.andThen(Deferred.await(release))),
      ).pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.await(atRows);
      yield* Fiber.interrupt(cut);
      assert.isEmpty(yield* Ref.get(dispatched));

      yield* Deferred.succeed(release, undefined);
      // The source sends it again, here without rows: only the cut import can have written them.
      const found = yield* importsWithTrackerRows.pipe(
        Effect.flatMap((imports) =>
          imports.importThread({ ...request, forkThreadRows: undefined }),
        ),
      );
      assert.isFalse(found.created);
      assert.deepEqual(yield* parkedIn(found.threadId), ["Check the CI logs."]);
      const { runs } = yield* projections.getThreadProjection(found.threadId);
      assert.lengthOf(runs, 1);
    }).pipe(Effect.provide(layerFor(dispatched)));
  }),
);

it.effect("an import without a prompt writes its rows and sends nothing", () =>
  Effect.gen(function* () {
    const dispatched = yield* Ref.make<ReadonlyArray<CommandId>>([]);
    yield* Effect.gen(function* () {
      const moved = yield* importAfter(() => Effect.void, { continuationPrompt: undefined });
      assert.isNull(moved.runId);
      assert.deepEqual(yield* parkedIn(moved.threadId), ["Check the CI logs."]);
      assert.isEmpty(yield* Ref.get(dispatched));
    }).pipe(Effect.provide(layerFor(dispatched)));
  }),
);

it.effect("an import held at its rows does not hold up another move's", () =>
  Effect.gen(function* () {
    const dispatched = yield* Ref.make<ReadonlyArray<CommandId>>([]);
    yield* Effect.gen(function* () {
      const atRows = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const held = yield* importAfter(() =>
        Deferred.succeed(atRows, undefined).pipe(Effect.andThen(Deferred.await(release))),
      ).pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.await(atRows);
      const other = yield* importAfter(() => Effect.void, {
        source: { ...request.source, handoffId: "handoff-2" },
      });
      assert.isNotNull(other.runId);
      assert.deepEqual(yield* parkedIn(other.threadId), ["Check the CI logs."]);
      assert.lengthOf(yield* Ref.get(dispatched), 1);
      yield* Deferred.succeed(release, undefined);
      assert.notStrictEqual((yield* Fiber.join(held)).threadId, other.threadId);
    }).pipe(Effect.provide(layerFor(dispatched)));
  }),
);

it.effect("rows from a clock ahead stay after the messages they came after, all before now", () =>
  Effect.gen(function* () {
    const dispatched = yield* Ref.make<ReadonlyArray<CommandId>>([]);
    yield* Effect.gen(function* () {
      // An hour before the first message's own time; the parked item is a minute after the last's.
      yield* TestClock.setTime(Date.parse("2026-10-06T09:00:00.000Z"));
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const { threadId } = yield* importAfter(() => Effect.void);
      const { messages } = yield* projections.getThreadProjection(threadId);
      assert.deepEqual(
        messages.slice(0, history.length).map(({ createdAt }) => DateTime.formatIso(createdAt)),
        ["2026-10-06T08:59:59.997Z", "2026-10-06T08:59:59.998Z"],
      );
      const { parked } = yield* decisions.snapshot(threadId);
      assert.deepEqual(
        parked.map((item) => item.createdAt),
        ["2026-10-06T08:59:59.999Z"],
      );
    }).pipe(Effect.provide(layerFor(dispatched)));
  }),
);

it.effect("a thread deleted before its rows are written is not made again", () =>
  Effect.gen(function* () {
    const dispatched = yield* Ref.make<ReadonlyArray<CommandId>>([]);
    yield* Effect.gen(function* () {
      const threads = yield* ThreadManagement.ThreadManagementService;
      const moved = yield* importAfter((threadId) =>
        threads
          .dispatch({
            type: "thread.delete",
            commandId: CommandId.make("command:owner-deletes"),
            threadId,
          })
          .pipe(Effect.orDie, Effect.asVoid),
      );
      assert.isTrue(moved.created);
      assert.isNull(moved.runId);
      assert.isNull(yield* threads.getThreadShell(moved.threadId));
    }).pipe(Effect.provide(layerFor(dispatched)));
  }),
);

it.effect(
  "the owner's message before the rows stays, and the move's prompt is still sent once",
  () =>
    Effect.gen(function* () {
      const dispatched = yield* Ref.make<ReadonlyArray<CommandId>>([]);
      yield* Effect.gen(function* () {
        const threads = yield* ThreadManagement.ThreadManagementService;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const { threadId } = yield* importAfter((threadId) =>
          threads
            .dispatch({
              type: "message.dispatch",
              createdBy: "user",
              creationSource: "web",
              commandId: CommandId.make("command:owner-writes"),
              threadId,
              messageId: MessageId.make("message:owner"),
              text: "Wait, look at CI first.",
              attachments: [],
              dispatchMode: { type: "start_immediately" },
            })
            .pipe(Effect.orDie, Effect.asVoid),
        );
        const { messages } = yield* projections.getThreadProjection(threadId);
        assert.deepEqual(
          messages.slice(history.length).map((message) => message.text),
          ["Wait, look at CI first.", request.continuationPrompt],
        );
        // The thread was used first, so it keeps what it holds (`writeHandoffRows`, "continued").
        assert.isEmpty(yield* parkedIn(threadId));
      }).pipe(Effect.provide(layerFor(dispatched)));
    }),
);
