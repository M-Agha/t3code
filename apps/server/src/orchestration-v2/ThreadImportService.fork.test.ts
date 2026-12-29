import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { type CommandId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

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
    ThreadImportService.layer.pipe(
      Layer.provide(Layer.mergeAll(baseRuntime, recordedThreads, NodeCrypto.layer)),
    ),
  );
};

// (fork) The seam the Tracker's rows arrive through (FORK.md, "Tracker rows on a handoff").
it.effect(
  "afterHistory runs on the history before the first run, a retry's too after a crash",
  () =>
    Effect.gen(function* () {
      const dispatched = yield* Ref.make<ReadonlyArray<CommandId>>([]);
      yield* Effect.gen(function* () {
        const imports = yield* ThreadImportService.ThreadImportService;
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
        const crashed = yield* imports
          .importThread({ ...request, afterHistory: () => Effect.interrupt })
          .pipe(Effect.exit);
        assert.isTrue(Exit.hasInterrupts(crashed));
        assert.isEmpty(yield* Ref.get(dispatched));

        // The retry finds the thread and still runs the hook before the continuation; so does every
        // later one, after it (the hook does its work once).
        yield* imports.importThread({ ...request, afterHistory });
        yield* imports.importThread({ ...request, afterHistory });
        // By the later import the continuation's own message is in the history too.
        assert.deepEqual(yield* Ref.get(seen), [
          [history.length, 0],
          [history.length + 1, 1],
        ]);
      }).pipe(Effect.provide(layerFor(dispatched)));
    }),
);
