import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { DelegateLaunches } from "./DelegateLaunches.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { routineSpan } from "@t3tools/shared/observability";
import { earlyResumeSince, limitRecoveryCommand, stoppedAt } from "./earlyResume.ts"; // Fork (Early resume on room)

// While a thread waits for its reset, its instance's usage is read this often even with
// no client open, since nothing else looks then.
const ROOM_CHECK_MS = 5 * 60_000;
// Early resumes on one account: the first goes alone for a minute, then one per 10 s, so one
// thread finds a refusal and not twenty.
const FIRST_EARLY_RESUME_ALONE_MS = 60_000;
const EARLY_RESUME_SPACING_MS = 10_000;
// An early run limited again within this window of its dispatch (not its start) was refused:
// its login waits 30 minutes from that stop. A login that refuses all night costs one thread
// one try each half hour until its reset. A restart forgets it: one more try per login.
const EARLY_REFUSAL_WINDOW_MS = 10 * 60_000;
const EARLY_REFUSAL_WAIT_MS = 30 * 60_000;
// A thread whose early dispatch threw or started no run waits this long before another.
const EARLY_DISPATCH_RETRY_MS = 15 * 60_000;
// DelegateLaunches handles the same provider change on its own fiber; keep sweeping for this
// long after one before trusting a "no room" enough to sleep. Every change restarts it; a sweep
// with twenty waiting threads took 1.1-1.7 ms (in-memory SQLite, 2026-12-25), so not capped.
const PROVIDER_CHANGE_SETTLE_MS = 10_000;

// Events that can make a thread a candidate or change its command; streaming items cannot.
const affectsLimitRecovery = (event: OrchestrationV2DomainEvent) =>
  event.type.startsWith("thread.") ||
  event.type === "run.created" ||
  event.type === "run.updated" ||
  event.type === "runtime-request.updated" ||
  event.type.startsWith("provider-session.") ||
  (event.type === "turn-item.updated" && event.payload.type === "error");

const makeSweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const launches = yield* DelegateLaunches;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const scope = yield* Effect.scope;
  const due = DueHint.make();
  const checkedAt = new Map<ProviderInstanceId, number>();
  const accounts = new Map<string, { refusedUntil: number; starts: number; lastStartAt: number }>();
  const accountState = (key: string) => {
    let state = accounts.get(key);
    if (!state) {
      state = { refusedUntil: 0, starts: 0, lastStartAt: -Infinity };
      accounts.set(key, state);
    }
    return state;
  };
  const earlyRuns = new Map<
    ThreadId,
    { readonly account: string; readonly sourceRunId: RunId; readonly startedAt: number }
  >();
  const dispatchFailedUntil = new Map<ThreadId, number>();
  let waiting = false;
  let changedAt = -Infinity;
  yield* forkParked(
    Stream.runForEach(orchestrator.streamReactorEvents("withTurnItems"), (event) =>
      affectsLimitRecovery(event) ? due.invalidate : Effect.void,
    ),
  );
  yield* forkParked(Stream.runForEach(settings.streamChanges, () => due.invalidate));
  yield* forkParked(
    Stream.runForEach(providers.streamChanges, () =>
      waiting
        ? DateTime.now.pipe(
            Effect.tap((now) => Effect.sync(() => (changedAt = DateTime.toEpochMillis(now)))),
            Effect.andThen(due.invalidate),
          )
        : Effect.void,
    ),
  );
  return Effect.fn("UsageLimitRecoveryWorker.sweep", { attributes: routineSpan })(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    if (yield* due.isIdle(nowMs)) return;
    const readVersion = yield* due.version;
    const preferences = yield* settings.getSettings;
    const candidates = yield* projections.getLimitRecoveryCandidates({
      now,
      autoResume: preferences.autoResumeLimitedThreads,
      snooze: preferences.snoozeLimitedThreads,
      includePendingResumes: true,
    });
    let acted = false;
    let wakeAt = Infinity;
    // Before any await, so a provider change that lands during this sweep is heard.
    const since = new Map(candidates.map((thread) => [thread.id, earlyResumeSince(thread, nowMs)]));
    waiting = since.values().some((value) => value !== null);
    for (const id of dispatchFailedUntil.keys()) if (!since.has(id)) dispatchFailedUntil.delete(id);
    // An early resume limited again within the window was refused; past it, it was not, and
    // the entry is only dropped.
    for (const [threadId, run] of earlyRuns) {
      const stopped = candidates.find(
        (thread) =>
          thread.id === threadId && thread.latestRunContinuationOfRunId === run.sourceRunId,
      );
      const stoppedMs = stopped ? stoppedAt(stopped) : Infinity;
      if (stoppedMs - run.startedAt < EARLY_REFUSAL_WINDOW_MS) {
        const state = accountState(run.account);
        // Its wait outlasts the quiet stretch below, so the next start on it goes alone.
        state.refusedUntil = Math.max(state.refusedUntil, stoppedMs + EARLY_REFUSAL_WAIT_MS);
      } else if (!stopped && nowMs - run.startedAt < EARLY_REFUSAL_WINDOW_MS) continue;
      earlyRuns.delete(threadId);
    }
    for (const thread of candidates) {
      const stopMs = since.get(thread.id) ?? null;
      let account: string | undefined;
      if (stopMs !== null) {
        const instance = thread.providerInstanceId;
        const lastCheck = checkedAt.get(instance) ?? -Infinity;
        if (nowMs - lastCheck >= ROOM_CHECK_MS) {
          checkedAt.set(instance, nowMs);
          yield* providers.refreshUsageLimits(instance).pipe(Effect.forkIn(scope));
        }
        wakeAt = Math.min(wakeAt, (checkedAt.get(instance) ?? nowMs) + ROOM_CHECK_MS);
        const failedUntil = dispatchFailedUntil.get(thread.id) ?? 0;
        if (failedUntil <= nowMs) dispatchFailedUntil.delete(thread.id);
        // A fault here reads as no room: the thread still has its reset.
        const roomKey =
          failedUntil > nowMs
            ? undefined
            : yield* launches.roomSince(instance, thread.resumeModel, stopMs, thread.cwd).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("orchestration-v2.limit-recovery.room-check-failed", {
                    threadId: thread.id,
                    cause,
                  }).pipe(Effect.as(undefined)),
                ),
              );
        if (failedUntil > nowMs) wakeAt = Math.min(wakeAt, failedUntil);
        if (roomKey !== undefined) {
          const state = accountState(roomKey);
          if (nowMs - state.lastStartAt >= EARLY_REFUSAL_WINDOW_MS) state.starts = 0;
          const nextAt = Math.max(
            state.refusedUntil,
            state.starts === 0
              ? 0
              : state.lastStartAt +
                  (state.starts === 1 ? FIRST_EARLY_RESUME_ALONE_MS : EARLY_RESUME_SPACING_MS),
          );
          if (nextAt > nowMs) wakeAt = Math.min(wakeAt, nextAt);
          else account = roomKey;
        }
      }
      const command = limitRecoveryCommand(
        thread,
        preferences.autoResumeLimitedThreads,
        nowMs,
        preferences.snoozeLimitedThreads,
        account !== undefined,
      );
      if (command === null) continue;
      acted = true;
      const result = yield* Effect.gen(function* () {
        if (command.type === "thread.metadata.update" && command.limitRecovery != null) {
          yield* orchestrator.autoArmLimitRecovery({
            commandId: command.commandId,
            threadId: command.threadId,
            limitRecovery: command.limitRecovery,
          });
          return undefined;
        }
        return yield* threads.dispatch(command);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.limit-recovery.dispatch-failed", {
            threadId: thread.id,
            cause,
          }).pipe(Effect.as(null)),
        ),
      );
      if (
        account === undefined ||
        command.type !== "message.dispatch" ||
        command.usageLimitContinuationOfRunId === undefined
      )
        continue;
      // The account's slot is taken only by a dispatch that started a run.
      const started =
        result != null && result.storedEvents.some(({ event }) => event.type === "run.created");
      if (!started) {
        dispatchFailedUntil.set(thread.id, nowMs + EARLY_DISPATCH_RETRY_MS);
        continue;
      }
      dispatchFailedUntil.delete(thread.id);
      const state = accountState(account);
      state.starts += 1;
      state.lastStartAt = nowMs;
      earlyRuns.set(thread.id, {
        account,
        sourceRunId: command.usageLimitContinuationOfRunId,
        startedAt: nowMs,
      });
    }
    // A sweep that acted, or failed to, re-checks on the next tick. So does one that may
    // have read the room before DelegateLaunches handled the same provider change.
    if (acted || nowMs - changedAt < PROVIDER_CHANGE_SETTLE_MS) return;
    const resetAt = yield* projections.getLimitRecoveryWakeAt(now);
    yield* due.record(readVersion, Math.min(resetAt ?? Infinity, wakeAt), nowMs);
  });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeSweep;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("usage-limit-recovery", sweep());
  }),
);
