import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as McpSessionRegistryTestkit from "../mcp/McpSessionRegistry.testkit.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { fakeProviderInstanceRegistry } from "../../testkit/FakeProviderInstances.ts";
import * as RuntimeLayer from "./runtimeLayer.ts";
import * as ServerSettings from "../serverSettings.ts";
import { ClaudeProviderCapabilities } from "./Adapters/ClaudeAdapter.ts";
import * as DelegateLaunches from "./DelegateLaunches.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as UsageLimitRecoveryWorker from "./UsageLimitRecoveryWorker.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { earlyResumeSince, isArmSnooze, limitRecoveryCommand, stoppedAt } from "./earlyResume.ts";
import * as UsageLimitRecovery from "./usageLimitRecovery.ts";

// Fork-only: an early resume of a thread a usage limit stopped, once its account has room.

const HOUR_MS = 60 * 60 * 1000;
const nowMs = Date.parse("2026-10-19T12:00:00.000Z");

const failedThread = (failedAgoMs: number, resetAgoMs: number) => {
  const failedAt = DateTime.makeUnsafe(nowMs - failedAgoMs);
  const candidate: ProjectionStore.ProjectionLimitRecoveryCandidate = {
    id: ThreadId.make("thread:limited"),
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    status: "failed",
    lastErrorClass: "usage_limit",
    usageLimitResetAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs - resetAgoMs)),
    latestRunId: RunId.make("run:limited"),
    latestRunCompletedAt: failedAt,
    updatedAt: failedAt,
    archivedAt: null,
    settledOverride: null,
    pendingRuntimeRequest: null,
    limitRecovery: null,
    snoozedUntil: null,
    lineage: {
      parentThreadId: null,
      rootThreadId: ThreadId.make("thread:limited"),
      relationshipToParent: null,
    },
  };
  return candidate;
};

describe("earlyResumeSince", () => {
  const resetAt = DateTime.formatIso(DateTime.makeUnsafe(nowMs + 3 * HOUR_MS));
  const armed = (
    overrides: Partial<ProjectionStore.ProjectionLimitRecoveryCandidate> = {},
  ): ProjectionStore.ProjectionLimitRecoveryCandidate => ({
    ...failedThread(60_000, 0),
    usageLimitResetAt: resetAt,
    limitRecovery: { runId: RunId.make("run:limited"), resetAt, autoResume: true, snooze: false },
    ...overrides,
  });
  const stopMs = nowMs - 60_000;

  it("an armed thread before its reset can resume from its stop", () => {
    assert.equal(earlyResumeSince(armed(), nowMs), stopMs);
  });

  it("a snooze set by hand holds it; the arm's own, ending at the reset, does not", () => {
    const own = armed({
      limitRecovery: { runId: RunId.make("run:limited"), resetAt, autoResume: true, snooze: true },
      snoozedUntil: DateTime.makeUnsafe(Date.parse(resetAt)),
    });
    assert.equal(earlyResumeSince(own, nowMs), stopMs);
    const byHand = armed({ snoozedUntil: DateTime.makeUnsafe(nowMs + HOUR_MS) });
    assert.isNull(earlyResumeSince(byHand, nowMs));
  });

  it("a snooze is the arm's own only when it is armed with snooze and ends at the reset", () => {
    const recovery = { resetAt, snooze: true };
    assert.isTrue(isArmSnooze(recovery, Date.parse(resetAt)));
    assert.isFalse(isArmSnooze(recovery, Date.parse(resetAt) - HOUR_MS));
    assert.isFalse(isArmSnooze({ resetAt, snooze: false }, Date.parse(resetAt)));
    const elsewhere = armed({
      limitRecovery: { runId: RunId.make("run:limited"), resetAt, autoResume: true, snooze: true },
      snoozedUntil: DateTime.makeUnsafe(nowMs + HOUR_MS),
    });
    assert.isNull(earlyResumeSince(elsewhere, nowMs));
  });

  // stoppedAt repeats upstream's expression. A change of theirs that ours lacks fails here.
  const at = (agoMs: number) => DateTime.makeUnsafe(nowMs - agoMs);
  it.each([
    ["completed", { latestRunCompletedAt: at(2_000), latestRunRequestedAt: at(3_000) }],
    ["only requested", { latestRunCompletedAt: null, latestRunRequestedAt: at(3_000) }],
    ["only updated", { latestRunCompletedAt: null, latestRunRequestedAt: null }],
  ])("a run stopped when upstream says it did: %s", (_, run) => {
    const thread = { ...failedThread(0, 0), ...run, updatedAt: at(1_000) };
    const resetAfterStop = (ms: number) =>
      UsageLimitRecovery.limitRecoveryCommand(
        {
          ...thread,
          usageLimitResetAt: DateTime.formatIso(DateTime.makeUnsafe(stoppedAt(thread) + ms)),
        },
        true,
        nowMs,
      );
    assert.isNull(resetAfterStop(0));
    assert.isNotNull(resetAfterStop(1));
  });

  it("an early resume has its own command id, so its refusal cannot refuse the reset's", () => {
    const early = limitRecoveryCommand(armed(), true, nowMs, false, true);
    const atReset = limitRecoveryCommand(armed(), true, Date.parse(resetAt), false, false);
    assert.equal(early?.type, "message.dispatch");
    assert.equal(atReset?.type, "message.dispatch");
    assert.notEqual(early?.commandId, atReset?.commandId);
    assert(early?.type === "message.dispatch" && atReset?.type === "message.dispatch");
    assert.notEqual(early.messageId, atReset.messageId);
    assert.isNull(limitRecoveryCommand(armed(), true, nowMs, false, false));
  });

  // Each id stops a second command of its kind, so its text is part of what older servers stored.
  it.each([
    ["an arm", failedThread(60_000, -3 * HOUR_MS), nowMs, false, "limit-arm:", ""],
    ["a resume at the reset", armed(), Date.parse(resetAt), false, "limit-resume:", ":legacy"],
    ["an early resume", armed(), nowMs, true, "limit-early:", ":legacy"],
    [
      "an early resume of a request",
      armed({
        limitRecovery: {
          requestId: CommandId.make("command:asked"),
          runId: RunId.make("run:limited"),
          resetAt,
          autoResume: true,
          snooze: true,
        },
        snoozedUntil: DateTime.makeUnsafe(Date.parse(resetAt)),
      }),
      nowMs,
      true,
      "limit-early:",
      ":command:asked",
    ],
  ] as const)("%s keeps its command id", (_, thread, at, room, kind, request) => {
    const command = limitRecoveryCommand(thread, true, at, false, room);
    const id = `${kind}thread:limited:run:limited:${Date.parse(resetAt)}${request}`;
    assert.equal(command?.commandId, id);
    if (command?.type === "message.dispatch") assert.equal(command.messageId, id);
  });

  it("with no room every command is upstream's own", () => {
    const threads = [failedThread(60_000, -3 * HOUR_MS), failedThread(60_000, 1_000), armed()];
    const types = threads.flatMap((thread) =>
      [nowMs, Date.parse(resetAt)].flatMap((at) =>
        [true, false].map((autoResume) => {
          const ours = limitRecoveryCommand(thread, autoResume, at, true);
          assert.deepStrictEqual(
            ours,
            UsageLimitRecovery.limitRecoveryCommand(thread, autoResume, at, true),
          );
          return ours?.type;
        }),
      ),
    );
    assert.includeMembers(types, ["thread.metadata.update", "message.dispatch", undefined]);
  });
});

const resumeText = "Continue where you left off.";

interface Room {
  /** What `roomSince` answers. */
  current: string | undefined;
  /** When set, only this model has room. */
  model?: string;
  /** When set, only a thread that runs in this folder has room. */
  cwd?: string;
  /** Runs once as the next sweep reads its candidates: mid-sweep. */
  during?: Effect.Effect<void>;
  /** `roomSince` dies instead of answering. */
  dies?: boolean;
  /** Runs once inside the next `roomSince`: in the sweep's loop. */
  duringCheck?: Effect.Effect<void>;
}

// Threads stopped by a usage limit three hours from its reset, armed by a first sweep. The
// worker reads the real candidates query and dispatches through the real decider; only its
// room answer, usage refreshes and provider changes are the test's.
const withArmedThreads = <A, E>(
  count: number,
  options: {
    readonly snooze?: boolean;
    /** The owner's "resume limited threads" setting; on unless given. */
    readonly autoResume?: boolean;
    /** Every early dispatch for this thread dies before it reaches the decider. */
    readonly earlyDispatchDies?: Set<ThreadId>;
    /**
     * The worker runs on the runtime's own wiring (`RuntimeLayer.layerUsageLimitRecoveryWorker`)
     * and the real `DelegateLaunches`, reading this snapshot; `room` is then unused.
     */
    readonly usage?: { current: ServerProvider };
    /** The worker sees these threads on another instance (its own reads only). */
    readonly instanceOf?: ReadonlyMap<ThreadId, ProviderInstanceId>;
    /** A usage read never returns. */
    readonly readHangs?: boolean;
  },
  body: (harness: {
    readonly threadIds: ReadonlyArray<ThreadId>;
    readonly room: Room;
    readonly refreshes: Array<ProviderInstanceId>;
    readonly providerChanged: Effect.Effect<void>;
    readonly sweep: Effect.Effect<void>;
    readonly resumes: (threadId: ThreadId) => Effect.Effect<number>;
    readonly resumed: Effect.Effect<number>;
    /** Fails the thread's latest turn with a usage limit, three hours away unless `none`. */
    readonly stopAgain: (threadId: ThreadId, reset?: "none") => Effect.Effect<void>;
    /** Completes the thread's running turn. */
    readonly finish: (threadId: ThreadId) => Effect.Effect<void>;
    /** Someone writes in the thread, and its turn starts. */
    readonly write: (threadId: ThreadId) => Effect.Effect<void>;
    readonly candidateReads: { count: number };
  }) => Effect.Effect<A, E, Orchestrator.OrchestratorV2 | EventSink.EventSinkV2>,
) =>
  Effect.gen(function* () {
    const driver = ProviderDriverKind.make("claudeAgent");
    const instanceId = ProviderInstanceId.make("claudeAgent");
    const modelSelection = { instanceId, model: "claude-test" };
    const cwd = yield* checkpointWorkspace("limit-recovery-early-resume");
    const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
    const adapter = McpToolkitSupport.makeScriptedProviderAdapter({
      instanceId,
      driver,
      model: modelSelection.model,
      cwd,
      capabilities: ClaudeProviderCapabilities,
      turns,
    });
    const sweeps = new Map<string, Effect.Effect<void>>();
    const room: Room = { current: undefined };
    const candidateReads = { count: 0 };
    const refreshes: Array<ProviderInstanceId> = [];
    const changes = yield* PubSub.unbounded<ReadonlyArray<ServerProvider>>();
    const providers = Layer.effect(
      ProviderRegistry.ProviderRegistry,
      Effect.map(ProviderRegistry.ProviderRegistry, (registry) =>
        ProviderRegistry.ProviderRegistry.of({
          ...registry,
          refreshUsageLimits: (id) =>
            Effect.andThen(
              Effect.sync(() => void (id && refreshes.push(id))),
              options.readHangs ? Effect.never : Effect.void,
            ),
          streamChanges: Stream.fromPubSub(changes),
          ...(options.usage && {
            getProviders: Effect.sync(() => [options.usage!.current]),
          }),
        }),
      ),
    ).pipe(Layer.provide(ProviderRegistry.layerEmpty));
    const launches = Layer.succeed(
      DelegateLaunches.DelegateLaunches,
      DelegateLaunches.DelegateLaunches.of({
        quotaBlocks: Effect.succeed([]),
        roomSince: (_, model, _since, cwd) =>
          room.dies
            ? Effect.die("room check dies")
            : Effect.suspend(() => {
                const answer =
                  (room.model ?? model) === model && (room.cwd ?? cwd) === cwd
                    ? room.current
                    : undefined;
                const during = room.duringCheck;
                delete room.duringCheck;
                return Effect.as(during ?? Effect.void, answer);
              }),
        acquire: () => Effect.die("unused"),
        accepted: () => Effect.void,
        observe: () => Effect.void,
        finish: () => Effect.void,
      }),
    );
    const settings = {
      autoResumeLimitedThreads: options.autoResume ?? true,
      snoozeLimitedThreads: options.snooze === true,
    };
    const base = Layer.mergeAll(
      ProviderReplayHarness.layerWithRegistry(
        { name: "limit-early-resume" },
        ProviderAdapterRegistry.layerSingle(adapter),
        {
          databaseLayer: SqlitePersistence.layerMemory,
          runEffectWorker: false,
          settings,
          ...(options.usage && {
            providerInstances: fakeProviderInstanceRegistry([options.usage.current], {
              read: () => Effect.sync(() => options.usage!.current),
            }),
          }),
        },
        // `DelegateLaunches` reads usage through the registry where it finds one.
      ).pipe(Layer.provide(options.usage ? providers : Layer.empty)),
      ServerSettings.layerTest(settings),
      providers,
    );
    const captureSweeps = Layer.succeed(Scheduler.Scheduler, {
      register: <E2, R>(name: string, work: Effect.Effect<void, E2, R>) =>
        Effect.gen(function* () {
          const context = yield* Effect.context<R>();
          sweeps.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
        }),
    });
    // The worker's orchestrator, thread service and DelegateLaunches are the ones `base` built
    // (layers memoize by reference); the other layers only satisfy their types.
    const layerReal = RuntimeLayer.layerUsageLimitRecoveryWorker.pipe(
      Layer.provide(
        Layer.mergeAll(
          captureSweeps,
          McpProviderSessions.layer,
          McpSessionRegistryTestkit.layer,
          CheckpointStore.layer.pipe(
            Layer.provide(VcsDriverRegistry.layer),
            Layer.provide(VcsProcess.layer),
          ),
          ProviderInstanceRegistry.layerEmpty,
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-limit-early-resume-" }),
          SqlitePersistence.layerMemory,
        ).pipe(Layer.provideMerge(Layer.merge(NodeServices.layer, NodeCrypto.layer))),
      ),
      Layer.provideMerge(base),
    );
    const layerStubbed = UsageLimitRecoveryWorker.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          launches,
          providers,
          Layer.effect(
            ThreadManagement.ThreadManagementService,
            Effect.map(ThreadManagement.ThreadManagementService, (service) =>
              ThreadManagement.ThreadManagementService.of({
                ...service,
                dispatch: (command) =>
                  command.type === "message.dispatch" &&
                  options.earlyDispatchDies?.has(command.threadId) === true &&
                  command.commandId.startsWith("limit-early:")
                    ? Effect.die("early dispatch dies")
                    : service.dispatch(command),
              }),
            ),
          ),
          // The worker's own reads only: the decider reads the store unwrapped.
          Layer.effect(
            ProjectionStore.ProjectionStoreV2,
            Effect.map(ProjectionStore.ProjectionStoreV2, (store) =>
              ProjectionStore.ProjectionStoreV2.of({
                ...store,
                getLimitRecoveryCandidates: (input) =>
                  Effect.suspend(() => {
                    candidateReads.count += 1;
                    const during = room.during;
                    delete room.during;
                    return Effect.andThen(
                      during ?? Effect.void,
                      store.getLimitRecoveryCandidates(input).pipe(
                        Effect.map((rows) =>
                          rows.map((row) => ({
                            ...row,
                            providerInstanceId:
                              options.instanceOf?.get(row.id) ?? row.providerInstanceId,
                          })),
                        ),
                      ),
                    );
                  }),
              }),
            ),
          ),
          captureSweeps,
        ),
      ),
      Layer.provideMerge(base),
    );
    const run = Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const watch = (predicate: (event: OrchestrationV2DomainEvent) => boolean) =>
        eventSink
          .latestSequence()
          .pipe(
            Effect.flatMap((afterSequence) =>
              orchestrator
                .streamDomainEventsFrom(afterSequence)
                .pipe(Stream.filter(predicate), Stream.take(1), Stream.runDrain, Effect.forkScoped),
            ),
          );
      // Fails the thread's latest turn with a usage limit three hours away.
      const endTurn = Effect.fn(function* (
        threadId: ThreadId,
        ending: "limit" | "limit-no-reset" | "completed",
      ) {
        // A resume just dispatched starts its turn on another fiber.
        const running = yield* watch(
          (event) =>
            event.type === "provider-turn.updated" &&
            event.threadId === threadId &&
            event.payload.status === "running",
        );
        let projection = yield* orchestrator.getThreadProjection(threadId);
        if (projection.providerTurns.at(-1)?.status === "running") yield* Fiber.interrupt(running);
        else {
          yield* Fiber.join(running);
          projection = yield* orchestrator.getThreadProjection(threadId);
        }
        const turn = turns.findLast((entry) => entry.turn.threadId === threadId)!;
        const providerTurn = projection.providerTurns.at(-1)!;
        const now = yield* DateTime.now;
        const ended = yield* watch(
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === turn.turn.runId &&
            event.payload.status === (ending === "completed" ? "completed" : "failed"),
        );
        const completed: ReadonlyArray<ProviderAdapter.ProviderAdapterEvent> = [
          {
            type: "turn.terminal",
            driver,
            providerThreadId: providerTurn.providerThreadId,
            providerTurnId: providerTurn.id,
            runOrdinal: turn.turn.runOrdinal,
            status: "completed",
            failure: null,
            threadDisposition: "reusable",
          },
        ];
        const limited: ReadonlyArray<ProviderAdapter.ProviderAdapterEvent> = [
          {
            type: "provider_turn.updated",
            driver,
            providerTurn: { ...providerTurn, status: "failed", completedAt: now },
          },
          {
            type: "turn.terminal",
            driver,
            providerThreadId: providerTurn.providerThreadId,
            providerTurnId: providerTurn.id,
            runOrdinal: turn.turn.runOrdinal,
            failureItemOrdinal: 1,
            status: "failed",
            failure: {
              class: "usage_limit",
              message: "Claude usage limit reached.",
              code: null,
              retryable: null,
              resetAt:
                ending === "limit-no-reset"
                  ? null
                  : DateTime.formatIso(DateTime.add(now, { hours: 3 })),
            },
            threadDisposition: "reusable",
          },
        ];
        yield* Effect.forEach(
          ending === "completed" ? completed : limited,
          (event) => Queue.offer(turn.events, event),
          { discard: true },
        );
        yield* Fiber.join(ended);
        yield* worker.drain();
      }, Effect.scoped);
      const write = Effect.fn(function* (threadId: ThreadId) {
        const running = yield* watch(
          (event) =>
            event.type === "provider-turn.updated" &&
            event.threadId === threadId &&
            event.payload.status === "running",
        );
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`write:${threadId}:${turns.length}`),
          threadId,
          messageId: MessageId.make(`message:write:${threadId}:${turns.length}`),
          text: "More work",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        yield* Fiber.join(running);
      }, Effect.scoped);
      const threadIds: Array<ThreadId> = [];
      for (let index = 0; index < count; index++) {
        const threadId = ThreadId.make(`thread:early-resume-${index}`);
        threadIds.push(threadId);
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`create-${index}`),
          threadId,
          projectId: ProjectId.make("project:early-resume"),
          title: "Limited",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
          createdBy: "user",
          creationSource: "web",
        });
        const running = yield* watch(
          (event) =>
            event.type === "provider-turn.updated" &&
            event.threadId === threadId &&
            event.payload.status === "running",
        );
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`start-${index}`),
          threadId,
          messageId: MessageId.make(`message:start-${index}`),
          text: "Work",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        yield* Fiber.join(running);
        yield* endTurn(threadId, "limit");
      }
      const sweep = Effect.andThen(
        Effect.suspend(() => sweeps.get("usage-limit-recovery")!),
        worker.drain(),
      ).pipe(
        // The usage refresh runs on its own fiber.
        Effect.andThen(Effect.yieldNow),
        Effect.orDie,
      );
      const resumes = (threadId: ThreadId) =>
        orchestrator.getThreadProjection(threadId).pipe(
          Effect.map(
            (projection) =>
              projection.messages.filter(
                (message) => message.role === "user" && message.text === resumeText,
              ).length,
          ),
          Effect.orDie,
        );
      // The first sweep arms every thread; none has room yet.
      yield* sweep;
      return yield* body({
        threadIds,
        room,
        refreshes,
        providerChanged: Effect.suspend(() =>
          PubSub.publish(changes, options.usage ? [options.usage.current] : []),
        ).pipe(Effect.andThen(Effect.yieldNow), Effect.asVoid),
        sweep,
        resumes,
        resumed: Effect.map(Effect.forEach(threadIds, resumes), (counts) =>
          counts.reduce((sum, n) => sum + n, 0),
        ),
        stopAgain: (threadId, reset) =>
          endTurn(threadId, reset === "none" ? "limit-no-reset" : "limit").pipe(Effect.orDie),
        finish: (threadId) => endTurn(threadId, "completed").pipe(Effect.orDie),
        write: (threadId) => write(threadId).pipe(Effect.orDie),
        candidateReads,
      });
    });
    return yield* options.usage
      ? run.pipe(Effect.provide(layerReal))
      : run.pipe(Effect.provide(layerStubbed));
  });

const threadNow = Effect.fn(function* (threadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  return (yield* orchestrator.getThreadProjection(threadId)).thread;
});

/** The owner presses "Resume at reset" on a thread's first limit, made a workflow's step first or not. */
const askToResume = Effect.fn(function* (threadId: ThreadId, workflowStep: boolean) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const thread = yield* threadNow(threadId);
  yield* eventSink.write({
    events: [
      {
        id: EventId.make("workflow-lineage"),
        type: "thread.metadata-updated",
        threadId,
        occurredAt: yield* DateTime.now,
        payload: { ...thread, lineage: { ...thread.lineage, workflowStep } },
      },
    ],
  });
  const { runs } = yield* orchestrator.getThreadProjection(threadId);
  yield* orchestrator.dispatch({
    type: "thread.metadata.update",
    commandId: CommandId.make("ask-to-resume"),
    threadId,
    limitRecovery: {
      runId: runs.at(-1)!.id,
      resetAt: DateTime.formatIso(DateTime.makeUnsafe(3 * HOUR_MS)),
      autoResume: true,
    },
  });
  return yield* threadNow(threadId);
});

describe("early resume when the account has room", () => {
  // The first thread an account resumed early: the one with a resume message.
  const firstResumed = (
    threadIds: ReadonlyArray<ThreadId>,
    resumes: (threadId: ThreadId) => Effect.Effect<number>,
  ) =>
    Effect.map(
      Effect.filter(threadIds, (id) => Effect.map(resumes(id), (n) => n > 0)),
      (ids) => ids[0]!,
    );

  it.effect("twenty threads: the first goes alone for a minute, then one per 10 s", () =>
    withArmedThreads(
      20,
      {},
      ({ threadIds, room, providerChanged, sweep, resumes, resumed, stopAgain }) =>
        Effect.gen(function* () {
          yield* sweep;
          assert.equal(yield* resumed, 0);
          // A usage check finds room.
          room.current = "account";
          yield* providerChanged;
          yield* sweep;
          assert.equal(yield* resumed, 1);
          for (let tick = 0; tick < 11; tick++) {
            yield* TestClock.adjust("5 seconds");
            yield* sweep;
          }
          assert.equal(yield* resumed, 1);
          yield* TestClock.adjust("5 seconds");
          yield* sweep;
          assert.equal(yield* resumed, 2);
          // Past the change's settle time, the sweep sleeps until the next one is due.
          yield* TestClock.adjust("5 seconds");
          yield* sweep;
          assert.equal(yield* resumed, 2);
          yield* TestClock.adjust("5 seconds");
          yield* sweep;
          assert.equal(yield* resumed, 3);
          // The first one is refused minutes after it started: no other starts on that account.
          yield* stopAgain(yield* firstResumed(threadIds, resumes));
          for (let tick = 0; tick < 12; tick++) {
            yield* TestClock.adjust("5 seconds");
            yield* sweep;
          }
          assert.equal(yield* resumed, 3);
        }),
    ),
  );

  it.effect("a refused login waits 30 minutes from the stop; another login goes at once", () =>
    withArmedThreads(3, {}, ({ threadIds, room, providerChanged, sweep, resumes, stopAgain }) =>
      Effect.gen(function* () {
        const [first, second, third] = threadIds as [ThreadId, ThreadId, ThreadId];
        const atMinute = (minute: number, key: string) =>
          Effect.gen(function* () {
            yield* TestClock.setTime(minute * 60_000);
            room.current = key;
            yield* providerChanged;
            yield* sweep;
          });
        yield* atMinute(0, "account");
        assert.equal(yield* resumes(first), 1);
        // Refused at once: that login is left alone for 30 minutes.
        yield* stopAgain(first);
        yield* sweep;
        yield* atMinute(2, "account");
        assert.equal(yield* resumes(second), 0);
        // The switcher moved to another login: the refused thread goes on there at once.
        yield* atMinute(2, "another-account");
        assert.equal(yield* resumes(first), 2);
        yield* atMinute(29, "account");
        assert.equal(yield* resumes(second), 0);
        yield* atMinute(30, "account");
        assert.equal(yield* resumes(second), 1);
        // Refused again: the same 30 minutes, not more.
        yield* stopAgain(second);
        yield* sweep;
        yield* atMinute(59, "account");
        assert.deepEqual([yield* resumes(second), yield* resumes(third)], [1, 0]);
        yield* atMinute(60, "account");
        assert.deepEqual([yield* resumes(second), yield* resumes(third)], [2, 0]);
      }),
    ),
  );

  it.effect("two refusals seen out of order hold the login 30 minutes from the later stop", () =>
    withArmedThreads(3, {}, ({ threadIds, room, providerChanged, sweep, resumes, stopAgain }) =>
      Effect.gen(function* () {
        const [first, second, third] = threadIds as [ThreadId, ThreadId, ThreadId];
        const atSecond = (second: number) =>
          Effect.gen(function* () {
            yield* TestClock.setTime(second * 1_000);
            yield* providerChanged;
            yield* sweep;
          });
        room.current = "account";
        yield* atSecond(0);
        yield* atSecond(60);
        assert.deepEqual([yield* resumes(first), yield* resumes(second)], [1, 1]);
        // The later start is refused first; both are seen by the same sweep.
        yield* TestClock.setTime(61_000);
        yield* stopAgain(second);
        yield* TestClock.setTime(62_000);
        yield* stopAgain(first);
        yield* atSecond(63);
        yield* atSecond(30 * 60 + 61);
        assert.deepEqual(
          [yield* resumes(first), yield* resumes(second), yield* resumes(third)],
          [1, 1, 0],
        );
      }),
    ),
  );

  it.effect("an early run limited ten minutes or more after its start marks nothing", () =>
    withArmedThreads(1, {}, ({ threadIds, room, providerChanged, sweep, resumes, stopAgain }) =>
      Effect.gen(function* () {
        const threadId = threadIds[0]!;
        room.current = "account";
        yield* providerChanged;
        yield* sweep;
        yield* TestClock.setTime(11 * 60_000);
        yield* stopAgain(threadId);
        yield* sweep;
        yield* TestClock.setTime(12 * 60_000);
        yield* providerChanged;
        yield* sweep;
        assert.equal(yield* resumes(threadId), 2);
      }),
    ),
  );

  it.effect("a limit on a later run of the same thread is not the early run's refusal", () =>
    withArmedThreads(
      2,
      {},
      ({ threadIds, room, providerChanged, sweep, resumed, stopAgain, finish, write }) =>
        Effect.gen(function* () {
          const [first] = threadIds as [ThreadId, ThreadId];
          room.current = "account";
          yield* providerChanged;
          yield* sweep;
          assert.equal(yield* resumed, 1);
          // The early run finishes; the next one someone wrote hits the limit within minutes.
          yield* finish(first);
          yield* write(first);
          yield* stopAgain(first);
          yield* TestClock.setTime(60_000);
          yield* providerChanged;
          yield* sweep;
          assert.equal(yield* resumed, 2);
        }),
    ),
  );

  it.effect("an early resume refused with no reset named resumes at the original reset", () =>
    withArmedThreads(1, {}, ({ threadIds, room, providerChanged, sweep, resumes, stopAgain }) =>
      Effect.gen(function* () {
        const threadId = threadIds[0]!;
        room.current = "account";
        yield* providerChanged;
        yield* sweep;
        assert.equal(yield* resumes(threadId), 1);
        yield* stopAgain(threadId, "none");
        room.current = undefined;
        yield* sweep;
        for (let minutes = 0; minutes < 175; minutes += 5) {
          yield* TestClock.adjust("5 minutes");
          yield* sweep;
        }
        assert.equal(yield* resumes(threadId), 1);
        yield* TestClock.adjust("6 minutes");
        yield* sweep;
        assert.equal(yield* resumes(threadId), 2);
      }),
    ),
  );

  // The clock stands still between the stop and the refusal unless `laterMs`, so a limit "three hours
  // away" names the same reset again; a minute later it names another one, as a new login does.
  const step = "a workflow step's resume";
  it.effect.each([
    { of: step, named: "none" as const, laterMs: 0, refusal: "naming no reset" },
    { of: step, named: undefined, laterMs: 0, refusal: "naming the same reset" },
    { of: step, named: undefined, laterMs: 60_000, refusal: "naming another reset" },
    {
      of: "with the setting off, a thread's own resume",
      named: undefined,
      laterMs: 60_000,
      refusal: "naming another reset",
    },
  ])("$of the user asked for outlives an early one refused $refusal", ({ of, named, laterMs }) =>
    withArmedThreads(
      1,
      { autoResume: of === step },
      ({ threadIds, room, providerChanged, sweep, resumes, stopAgain }) =>
        Effect.gen(function* () {
          const threadId = threadIds[0]!;
          const { limitRecovery: asked } = yield* askToResume(threadId, of === step);
          room.current = "account";
          yield* providerChanged;
          yield* sweep;
          assert.equal(yield* resumes(threadId), 1);
          yield* TestClock.adjust(laterMs);
          yield* stopAgain(threadId, named);
          room.current = undefined;
          yield* sweep;
          const { limitRecovery } = yield* threadNow(threadId);
          assert.notEqual(limitRecovery?.runId, asked?.runId);
          assert.equal(Date.parse(limitRecovery!.resetAt), 3 * HOUR_MS + laterMs);
          assert.isTrue(limitRecovery?.autoResume);
          assert.isTrue(limitRecovery?.explicitResume);
          yield* TestClock.setTime(3 * HOUR_MS + laterMs + 60_000);
          yield* sweep;
          assert.equal(yield* resumes(threadId), 2);
        }),
    ),
  );

  // Stopped at the very moment of the armed reset: the first one that no longer counts as refused.
  it.effect.each([
    { sent: "at the reset", setting: "on" },
    { sent: "early", setting: "on" },
    { sent: "early", setting: "off" },
  ])(
    "a resume sent $sent that a limit stops at the reset leaves the user's choice behind, the setting $setting",
    ({ sent, setting }) =>
      withArmedThreads(
        1,
        { autoResume: setting === "on" },
        ({ threadIds, room, providerChanged, sweep, resumes, stopAgain }) =>
          Effect.gen(function* () {
            const threadId = threadIds[0]!;
            const { limitRecovery: asked } = yield* askToResume(threadId, false);
            assert.isTrue(asked?.explicitResume);
            if (sent === "early") {
              room.current = "account";
              yield* providerChanged;
              yield* sweep;
              assert.equal(yield* resumes(threadId), 1);
            }
            yield* TestClock.setTime(3 * HOUR_MS);
            yield* sweep;
            assert.equal(yield* resumes(threadId), 1);
            yield* stopAgain(threadId);
            room.current = undefined;
            yield* sweep;
            const { limitRecovery } = yield* threadNow(threadId);
            // With the setting off the new limit is not armed: the query finds nothing to carry.
            if (setting === "off") return assert.deepEqual(limitRecovery, asked);
            // Armed again, but by the setting.
            assert.notEqual(limitRecovery?.runId, asked?.runId);
            assert.isTrue(limitRecovery?.autoResume);
            assert.isFalse(limitRecovery?.explicitResume);
          }),
      ),
  );

  it.effect("an early dispatch that dies frees the account; the thread resumes at its reset", () =>
    withArmedThreads(
      2,
      { earlyDispatchDies: new Set([ThreadId.make("thread:early-resume-0")]) },
      ({ threadIds, room, providerChanged, sweep, resumes }) =>
        Effect.gen(function* () {
          const [dies, starts] = threadIds;
          room.current = "account";
          yield* providerChanged;
          yield* sweep;
          assert.equal(yield* resumes(dies!), 0);
          assert.equal(yield* resumes(starts!), 1);
          room.current = undefined;
          yield* TestClock.adjust("3 hours");
          yield* sweep;
          assert.equal(yield* resumes(dies!), 1);
        }),
    ),
  );

  it.effect(
    "the hold the run path set at the stop keeps the worker waiting until a check lifts it",
    () => {
      const instanceId = ProviderInstanceId.make("claudeAgent");
      const withUsage = (checkedAtMs: number, usedPercent: number): ServerProvider => ({
        instanceId,
        driver: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
        installed: true,
        version: "test",
        status: "ready",
        auth: { status: "authenticated", type: "subscription", email: "a" },
        checkedAt: DateTime.formatIso(DateTime.makeUnsafe(checkedAtMs)),
        models: [{ slug: "claude-test", name: "claude-test", isCustom: false, capabilities: null }],
        slashCommands: [],
        skills: [],
        usageLimits: {
          checkedAt: DateTime.formatIso(DateTime.makeUnsafe(checkedAtMs)),
          windows: [
            {
              id: "five_hour",
              kind: "session",
              label: "five_hour",
              usedPercent,
              resetsAt: DateTime.formatIso(DateTime.makeUnsafe(3 * HOUR_MS)),
            },
          ],
        },
      });
      // Full as the stop lands, so the run path's observation keeps a hold.
      const usage = { current: withUsage(0, 100) };
      return withArmedThreads(1, { usage }, ({ providerChanged, sweep, resumed }) =>
        Effect.gen(function* () {
          // A newer read shows room, but DelegateLaunches has not handled it: the hold stands.
          yield* TestClock.adjust("10 seconds");
          usage.current = withUsage(10_000, 20);
          yield* sweep;
          assert.equal(yield* resumed, 0);
          // DelegateLaunches lifts the hold on its own fiber; the next tick sees it.
          yield* providerChanged;
          yield* sweep;
          yield* TestClock.adjust("5 seconds");
          yield* sweep;
          assert.equal(yield* resumed, 1);
        }),
      );
    },
  );

  it.effect("a thread whose early dispatch died is woken when its 15 minutes end", () => {
    const dies = new Set([ThreadId.make("thread:early-resume-0")]);
    return withArmedThreads(
      1,
      { earlyDispatchDies: dies },
      ({ room, providerChanged, sweep, resumed }) =>
        Effect.gen(function* () {
          const atSecond = (second: number) =>
            Effect.andThen(TestClock.setTime(second * 1_000), sweep);
          // The usage reads fall at 0, 5, 10 and 15 minutes; the dispatch dies at 2.
          yield* atSecond(0);
          yield* TestClock.setTime(120_000);
          room.current = "account";
          yield* providerChanged;
          yield* sweep;
          assert.equal(yield* resumed, 0);
          dies.clear();
          for (const second of [135, 300, 600, 900]) yield* atSecond(second);
          assert.equal(yield* resumed, 0);
          yield* atSecond(1_020);
          assert.equal(yield* resumed, 1);
        }),
    );
  });

  it.effect("after a quiet stretch, the first early resume goes alone again", () =>
    withArmedThreads(4, {}, ({ room, providerChanged, sweep, resumed }) =>
      Effect.gen(function* () {
        const atSecond = (second: number, key: string | undefined) =>
          Effect.gen(function* () {
            yield* TestClock.setTime(second * 1_000);
            room.current = key;
            yield* providerChanged;
            yield* sweep;
          });
        yield* atSecond(0, "account");
        yield* atSecond(60, "account");
        assert.equal(yield* resumed, 2);
        yield* atSecond(61, undefined);
        // Fifteen minutes without a start on the account.
        yield* atSecond(960, "account");
        assert.equal(yield* resumed, 3);
        yield* atSecond(970, "account");
        assert.equal(yield* resumed, 3);
        yield* atSecond(1_020, "account");
        assert.equal(yield* resumed, 4);
      }),
    ),
  );

  it.effect("four early resumes refused with no reset named still resume at the reset", () =>
    withArmedThreads(1, {}, ({ threadIds, room, providerChanged, sweep, resumes, stopAgain }) =>
      Effect.gen(function* () {
        const threadId = threadIds[0]!;
        room.current = "account";
        // Each refusal holds the login 30 minutes: starts at 0, 30, 60 and 90.
        for (const minute of [0, 30, 60, 90]) {
          yield* TestClock.setTime(minute * 60_000);
          yield* providerChanged;
          yield* sweep;
          yield* stopAgain(threadId, "none");
          yield* sweep;
        }
        assert.equal(yield* resumes(threadId), 4);
        room.current = undefined;
        yield* TestClock.setTime(181 * 60_000);
        yield* sweep;
        assert.equal(yield* resumes(threadId), 5);
      }),
    ),
  );

  it.effect("a room check that dies reads as no room; every thread keeps its reset", () =>
    withArmedThreads(2, {}, ({ room, providerChanged, sweep, resumed }) =>
      Effect.gen(function* () {
        room.dies = true;
        yield* providerChanged;
        yield* sweep;
        assert.equal(yield* resumed, 0);
        yield* TestClock.setTime(181 * 60_000);
        yield* sweep;
        assert.equal(yield* resumed, 2);
      }),
    ),
  );

  it.effect("each instance's usage is read on its own clock", () =>
    withArmedThreads(
      2,
      {
        instanceOf: new Map([
          [ThreadId.make("thread:early-resume-1"), ProviderInstanceId.make("claudeAgent-b")],
        ]),
      },
      ({ refreshes, sweep }) =>
        Effect.gen(function* () {
          yield* sweep;
          assert.deepEqual([...refreshes].sort(), [
            ProviderInstanceId.make("claudeAgent"),
            ProviderInstanceId.make("claudeAgent-b"),
          ]);
        }),
    ),
  );

  it.effect("a usage read that never returns does not hold the sweep", () =>
    withArmedThreads(1, { readHangs: true }, ({ room, providerChanged, sweep, resumed }) =>
      Effect.gen(function* () {
        room.current = "account";
        yield* providerChanged;
        yield* sweep;
        assert.equal(yield* resumed, 1);
      }),
    ),
  );

  it.effect("with no thread waiting, a provider change does not wake the sweep", () =>
    withArmedThreads(1, {}, ({ room, providerChanged, sweep, resumed, candidateReads }) =>
      Effect.gen(function* () {
        room.current = "account";
        yield* providerChanged;
        yield* sweep;
        assert.equal(yield* resumed, 1);
        // Past the settle time, the sweep finds nothing waiting and sleeps.
        yield* TestClock.adjust("15 seconds");
        yield* sweep;
        yield* TestClock.adjust("5 seconds");
        yield* sweep;
        const reads = candidateReads.count;
        yield* providerChanged;
        yield* TestClock.adjust("5 seconds");
        yield* sweep;
        assert.equal(candidateReads.count, reads);
      }),
    ),
  );

  it.effect("a sweep that reads no room before the provider change lands looks again", () =>
    withArmedThreads(1, {}, ({ room, refreshes, providerChanged, sweep, resumed }) =>
      Effect.gen(function* () {
        yield* TestClock.adjust("5 seconds");
        yield* sweep;
        assert.lengthOf(refreshes, 1);
        yield* providerChanged;
        // DelegateLaunches has not handled the change yet.
        yield* sweep;
        assert.equal(yield* resumed, 0);
        room.current = "account";
        yield* TestClock.adjust("5 seconds");
        yield* sweep;
        assert.equal(yield* resumed, 1);
      }),
    ),
  );

  it.effect("an idle thread's usage is read every five minutes while it waits", () =>
    withArmedThreads(1, {}, ({ refreshes, sweep }) =>
      Effect.gen(function* () {
        yield* sweep;
        assert.lengthOf(refreshes, 1);
        yield* TestClock.adjust("4 minutes");
        yield* sweep;
        assert.lengthOf(refreshes, 1);
        yield* TestClock.adjust("1 minute");
        yield* sweep;
        assert.lengthOf(refreshes, 2);
      }),
    ),
  );

  it.effect("a snooze the arm set itself does not hold an early resume", () =>
    withArmedThreads(1, { snooze: true }, ({ threadIds, room, providerChanged, sweep, resumed }) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const thread = yield* orchestrator.getThreadProjection(threadIds[0]!);
        assert.isTrue(thread.thread.limitRecovery?.snooze);
        assert.isNotNull(thread.thread.snoozedUntil);
        room.current = "account";
        yield* providerChanged;
        yield* sweep;
        assert.equal(yield* resumed, 1);
      }),
    ),
  );

  it.effect("room is asked for the folder the resume runs in", () =>
    withArmedThreads(1, {}, ({ threadIds, room, providerChanged, sweep, resumed }) =>
      Effect.gen(function* () {
        room.cwd = "/elsewhere";
        room.current = "account";
        yield* providerChanged;
        yield* sweep;
        assert.equal(yield* resumed, 0);
        room.cwd = (yield* threadNow(threadIds[0]!)).worktreePath!;
        yield* providerChanged;
        yield* sweep;
        assert.equal(yield* resumed, 1);
      }),
    ),
  );

  it.effect("room is asked for the model the resume starts with", () =>
    withArmedThreads(1, {}, ({ threadIds, room, providerChanged, sweep, resumed }) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        yield* orchestrator.dispatch({
          type: "thread.model-selection.set",
          commandId: CommandId.make("switch-model"),
          threadId: threadIds[0]!,
          modelSelection: {
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-other",
          },
        });
        room.model = "claude-other";
        room.current = "account";
        yield* providerChanged;
        yield* sweep;
        assert.equal(yield* resumed, 1);
      }),
    ),
  );

  it.effect("a provider change that lands mid-sweep is heard", () =>
    withArmedThreads(1, {}, ({ room, providerChanged, sweep, resumed }) =>
      Effect.gen(function* () {
        yield* sweep;
        // The next sweep is the five-minute usage read's.
        yield* TestClock.adjust("5 minutes");
        room.during = providerChanged;
        yield* sweep;
        assert.equal(yield* resumed, 0);
        // DelegateLaunches handles the change after that sweep.
        room.current = "account";
        yield* TestClock.adjust("5 seconds");
        yield* sweep;
        assert.equal(yield* resumed, 1);
      }),
    ),
  );

  it.effect("the first sweep that sees a waiting thread hears a change during its loop", () =>
    withArmedThreads(1, {}, ({ room, providerChanged, sweep, resumed }) =>
      Effect.gen(function* () {
        // The arming sweep saw nothing waiting; this one is the first that does.
        room.duringCheck = providerChanged;
        yield* sweep;
        assert.equal(yield* resumed, 0);
        room.current = "account";
        yield* TestClock.adjust("5 seconds");
        yield* sweep;
        assert.equal(yield* resumed, 1);
      }),
    ),
  );

  it.effect("a refusal seen 20 minutes late still holds the login 30 minutes from the stop", () =>
    withArmedThreads(2, {}, ({ threadIds, room, providerChanged, sweep, resumed, stopAgain }) =>
      Effect.gen(function* () {
        room.current = "account";
        yield* providerChanged;
        yield* sweep;
        yield* stopAgain(threadIds[0]!);
        const atMinute = (minute: number) =>
          Effect.gen(function* () {
            yield* TestClock.setTime(minute * 60_000);
            yield* providerChanged;
            yield* sweep;
          });
        yield* atMinute(20);
        yield* atMinute(29);
        assert.equal(yield* resumed, 1);
        yield* atMinute(30);
        assert.equal(yield* resumed, 2);
      }),
    ),
  );

  it.effect("an early resume the decider refuses frees the slot and waits 15 minutes", () =>
    withArmedThreads(2, {}, ({ threadIds, room, providerChanged, sweep, resumes }) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const [refused, next] = threadIds as [ThreadId, ThreadId];
        // Archived between its room check and its dispatch: refused, nothing dies.
        room.duringCheck = orchestrator
          .dispatch({
            type: "thread.archive",
            commandId: CommandId.make("archive"),
            threadId: refused,
          })
          .pipe(Effect.orDie, Effect.asVoid);
        room.current = "account";
        yield* providerChanged;
        yield* sweep;
        assert.deepEqual([yield* resumes(refused), yield* resumes(next)], [0, 1]);
        yield* orchestrator
          .dispatch({
            type: "thread.unarchive",
            commandId: CommandId.make("unarchive"),
            threadId: refused,
          })
          .pipe(Effect.orDie);
        const atMinute = (minute: number) =>
          Effect.gen(function* () {
            yield* TestClock.setTime(minute * 60_000);
            yield* providerChanged;
            yield* sweep;
          });
        yield* atMinute(14);
        assert.equal(yield* resumes(refused), 0);
        yield* atMinute(15);
        assert.equal(yield* resumes(refused), 1);
      }),
    ),
  );

  it.effect("a thread past its reset resumes without a usage read", () =>
    withArmedThreads(1, {}, ({ refreshes, sweep, resumed }) =>
      Effect.gen(function* () {
        yield* sweep;
        assert.lengthOf(refreshes, 1);
        yield* TestClock.adjust("3 hours");
        yield* sweep;
        assert.equal(yield* resumed, 1);
        assert.lengthOf(refreshes, 1);
      }),
    ),
  );

  // Sent straight to the decider, as a sweep that read the thread just before would send it.
  const sendResume = (threadId: ThreadId, label: string) =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const recovery = (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery!;
      yield* orchestrator
        .dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`limit-resume:${label}`),
          messageId: MessageId.make(`limit-resume:${label}`),
          threadId,
          usageLimitContinuationOfRunId: recovery.runId,
          ...(recovery.requestId === undefined
            ? {}
            : { usageLimitRecoveryRequestId: recovery.requestId }),
          text: resumeText,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "agent",
          creationSource: "server",
        })
        .pipe(Effect.orDie);
      return recovery;
    });

  it.effect("a resume sent to the decider before the reset resumes a thread nobody snoozed", () =>
    withArmedThreads(1, {}, ({ threadIds, resumed }) =>
      Effect.gen(function* () {
        yield* sendResume(threadIds[0]!, "unsnoozed");
        assert.equal(yield* resumed, 1);
      }),
    ),
  );

  it.effect("a hand snooze ending at the reset holds a resume sent to the decider", () =>
    withArmedThreads(1, { snooze: true }, ({ threadIds, resumed }) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threadId = threadIds[0]!;
        const { resetAt } = (yield* orchestrator.getThreadProjection(threadId)).thread
          .limitRecovery!;
        yield* orchestrator.dispatch({
          type: "thread.snooze",
          commandId: CommandId.make("snooze-to-reset"),
          threadId,
          snoozedUntil: resetAt,
        });
        yield* sendResume(threadId, "snoozed");
        assert.equal(yield* resumed, 0);
      }),
    ),
  );

  it.effect("an early resume refused on an archived thread leaves a fresh request", () =>
    withArmedThreads(1, {}, ({ threadIds }) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threadId = threadIds[0]!;
        yield* orchestrator.dispatch({
          type: "thread.archive",
          commandId: CommandId.make("archive"),
          threadId,
        });
        const before = yield* sendResume(threadId, "archived");
        const after = (yield* orchestrator.getThreadProjection(threadId)).thread.limitRecovery;
        assert.notEqual(after?.requestId, before.requestId);
      }),
    ),
  );

  it.effect("a thread snoozed by hand stays asleep with room", () =>
    withArmedThreads(1, {}, ({ threadIds, room, sweep, resumed }) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const now = yield* DateTime.now;
        yield* orchestrator.dispatch({
          type: "thread.snooze",
          commandId: CommandId.make("snooze"),
          threadId: threadIds[0]!,
          snoozedUntil: DateTime.formatIso(DateTime.add(now, { hours: 1 })),
        });
        room.current = "account";
        yield* TestClock.adjust("20 seconds");
        yield* sweep;
        assert.equal(yield* resumed, 0);
      }),
    ),
  );
});
