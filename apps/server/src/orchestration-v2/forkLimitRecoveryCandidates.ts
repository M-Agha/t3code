import { RunId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestrationV2AppThreadJson,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import {
  threadErrorSummary,
  usageLimitRecoveryResetAt,
} from "@t3tools/shared/orchestrationV2ThreadError";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

import type { ProjectionStoreSetupError, ProjectionStoreV2Shape } from "./ProjectionStore.ts";

/** What the fork's rows carry past upstream's. */
export interface ForkLimitRecoveryRow {
  /** The model a resume starts with: the thread's own selection. */
  readonly resumeModel: string;
  /** The run the latest run continued after a usage limit, when it was such a continuation. */
  readonly latestRunContinuationOfRunId: RunId | null;
  /** The folder a resume runs in, as RuntimePolicy resolves it; null when the project is gone. */
  readonly cwd: string | null;
}

type Candidates = ProjectionStoreV2Shape["getLimitRecoveryCandidates"];
type Options = Parameters<Candidates>[0];
type Row = Effect.Success<ReturnType<Candidates>>[number];

/**
 * Upstream's `LimitRecoveryThread`, with the two fields the fork's columns are read from. The test that
 * pins upstream's query pins that text too.
 */
const CandidateThread = OrchestrationV2AppThreadJson.mapFields(
  ({
    id,
    lineage,
    providerInstanceId,
    updatedAt,
    archivedAt,
    settledOverride,
    limitRecovery,
    snoozedUntil,
    modelSelection,
    worktreePath,
  }) => ({
    id,
    lineage,
    providerInstanceId,
    updatedAt,
    archivedAt,
    settledOverride,
    limitRecovery,
    snoozedUntil,
    modelSelection,
    worktreePath,
  }),
);
const decodeCandidateThread = Schema.decodeUnknownEffect(Schema.fromJsonString(CandidateThread));

const booleanInt = (value: boolean): 0 | 1 => (value ? 1 : 0);

/**
 * Fork (Early resume on room): ProjectionStore's `getLimitRecoveryCandidates`, rewritten here so that
 * upstream's stays as upstream wrote it. `_upstream` is that one: never called, taken so the swap is
 * one entry there and it is not left unused. This copy hears of an upstream change through its row and
 * option types, and through the test that pins upstream's text ("upstream's candidates query").
 */
export const forkLimitRecoveryCandidates = (
  _upstream: (options: Options) => Effect.Effect<unknown, ProjectionStoreSetupError>,
  {
    sql,
    getThreadRecords,
    unusedThreadPaths,
    overlayThreadUpdatedAt,
    decodeTurnItemPayload,
    setupError,
  }: {
    readonly sql: SqlClient.SqlClient;
    readonly getThreadRecords: ProjectionStoreV2Shape["getThreadRecords"];
    readonly unusedThreadPaths: (used: object) => string;
    readonly overlayThreadUpdatedAt: <T extends { readonly updatedAt: DateTime.Utc }>(
      thread: T,
      updatedAtColumn: string,
    ) => T;
    readonly decodeTurnItemPayload: (
      payload: string,
    ) => Effect.Effect<OrchestrationV2TurnItem, Schema.SchemaError>;
    readonly setupError: (cause: unknown) => ProjectionStoreSetupError;
  },
): Candidates => {
  // A refused continuation's retry time by its run id: a pure function of a history that a
  // later run would change the id of. SQL cannot tell an early refusal from one after the
  // kept reset without walking the chain, so the walk is kept, read once per run. Only a read
  // that worked is remembered; one that failed is tried again and logged once per run.
  const refusedRetryAtByRun = new Map<string, string | null>();
  const unreadableRuns = new Set<string>();
  // Threads whose row, failure item or history is damaged, logged once until they read or leave the query.
  const unreadableThreads = new Set<string>();
  const unusedPaths = sql.literal(unusedThreadPaths(CandidateThread.fields));

  // Older servers did not record who asked. Arming the thread again reads that from its runs.
  const mayBeExplicitResume = sql`COALESCE(json_extract(t.payload_json, '$.limitRecovery.explicitResume'), 1) = 1`;

  // The latest run's usage-limit reset is after the run ended.
  const laterReset = sql`COALESCE(julianday(json_extract(item.payload_json, '$.failure.resetAt')) > julianday(COALESCE(r.completed_at, r.requested_at)), 0)`;
  // A resume sent before the reset can be refused with a reset named: the same one, or another
  // login's own. Ended before the armed reset it is a refusal too, so what the thread was armed with
  // carries over (`endedBeforeReset` in earlyResume.ts). Ended later, it is a new limit.
  const refusedContinuation = sql`(
    json_extract(r.payload_json, '$.usageLimitContinuationOfRunId') IS NOT NULL AND (
      NOT ${laterReset}
      OR (
        json_extract(t.payload_json, '$.limitRecovery.runId') IS json_extract(r.payload_json, '$.usageLimitContinuationOfRunId')
        AND COALESCE(julianday(COALESCE(r.completed_at, r.requested_at)) < julianday(json_extract(t.payload_json, '$.limitRecovery.resetAt')), 0)
      )
    )
  )`;
  const carriesRecovery = sql`(
    ${refusedContinuation}
    AND json_extract(t.payload_json, '$.limitRecovery.runId') IS json_extract(r.payload_json, '$.usageLimitContinuationOfRunId')
    AND json_extract(t.payload_json, '$.limitRecovery.autoResume') = 1
  )`;
  return Effect.fn("ProjectionStore.getLimitRecoveryCandidates")(function* (options: Options) {
    const rows = yield* sql<{
      readonly thread_id: string;
      readonly payload_json: string | null;
      readonly updated_at: string;
      readonly run_id: string;
      readonly completed_at: string | null;
      readonly requested_at: string;
      readonly failure_payload_json: string;
      readonly continuation_of_run_id: string | null;
      readonly refused: number;
      readonly damaged_history: number;
      readonly run_model: string;
      readonly last_error: string | null;
      readonly workspace_root: string | null;
    }>`
        SELECT t.thread_id, json_remove(t.payload_json, ${unusedPaths}) AS payload_json,
          t.updated_at, r.run_id, r.completed_at, r.requested_at,
          json_extract(r.payload_json, '$.modelSelection.model') AS run_model,
          item.payload_json AS failure_payload_json,
          json_extract(r.payload_json, '$.usageLimitContinuationOfRunId') AS continuation_of_run_id,
          ${refusedContinuation} AS refused,
          -- Resuming decodes every run and error of the thread, so one damaged row refuses it.
          (
            EXISTS (
              SELECT 1 FROM orchestration_v2_projection_runs damaged
              WHERE damaged.thread_id = t.thread_id AND NOT json_valid(damaged.payload_json)
            ) OR EXISTS (
              SELECT 1 FROM orchestration_v2_projection_turn_items damaged
              WHERE damaged.thread_id = t.thread_id AND damaged.type = 'error'
                AND NOT json_valid(damaged.payload_json)
            )
          ) AS damaged_history,
          (
            SELECT CASE WHEN json_valid(session.payload_json)
              THEN json_extract(session.payload_json, '$.lastError') END
            -- Keep bindings outermost: one provider instance can hold every session.
            FROM orchestration_v2_projection_provider_session_bindings binding
            CROSS JOIN orchestration_v2_projection_provider_sessions session
              ON session.provider_session_id = binding.provider_session_id
            WHERE binding.thread_id = t.thread_id
              AND session.provider_instance_id = t.provider_instance_id
            ORDER BY session.updated_at DESC, session.provider_session_id DESC
            LIMIT 1
          ) AS last_error,
          (
            SELECT project.workspace_root FROM projection_projects project
            WHERE project.project_id = json_extract(t.payload_json, '$.projectId')
              AND project.deleted_at IS NULL
          ) AS workspace_root
        -- A payload that is not JSON reads as null, so json_extract below cannot fail the whole
        -- sweep; the row's decode fails instead, and only its thread is left out.
        FROM (
          SELECT thread_id, provider_instance_id, updated_at, deleted_at, archived_at,
            CASE WHEN json_valid(payload_json) THEN payload_json END AS payload_json
          FROM orchestration_v2_projection_threads
        ) t
        INNER JOIN orchestration_v2_projection_runs r ON r.run_id = (
          SELECT latest.run_id FROM orchestration_v2_projection_runs latest
          WHERE latest.thread_id = t.thread_id
            AND latest.status <> 'queued'
            -- No json_valid here: 084's partial index has this very condition, so SQLite stores no
            -- cancelled run that is not JSON, and any other wording sorts every run of the thread.
            AND NOT (
              latest.status = 'cancelled'
              AND json_extract(latest.payload_json, '$.startedAt') IS NULL
            )
          -- latestExecutedRun: the run that ended last (runRanAfter).
          ORDER BY latest.completed_at IS NULL DESC, latest.completed_at DESC,
            latest.ordinal DESC, latest.run_id DESC
          LIMIT 1
        ) AND r.status = 'failed' AND json_valid(r.payload_json)
        INNER JOIN orchestration_v2_projection_turn_items item ON item.turn_item_id = (
          SELECT error.turn_item_id FROM orchestration_v2_projection_turn_items error
          WHERE error.thread_id = t.thread_id AND error.run_id = r.run_id
            AND error.type = 'error' AND error.status = 'failed'
            AND error.node_id IS json_extract(r.payload_json, '$.rootNodeId')
          ORDER BY error.updated_at DESC, error.ordinal DESC, error.turn_item_id DESC
          LIMIT 1
        )
        WHERE t.deleted_at IS NULL
          AND ${options.threadId === undefined ? sql`1` : sql`t.thread_id = ${options.threadId}`}
          AND t.provider_instance_id = r.provider_instance_id
          -- The sweep runs every scheduler tick. Without this list the latest-run
          -- lookup above sorts every run of every thread, tens of milliseconds
          -- for one long thread; only threads with a usage-limit failure qualify.
          AND t.thread_id IN (
            SELECT failure.thread_id FROM orchestration_v2_projection_turn_items failure
            -- Spelled as in 099_BackgroundRecoveryIndexes so the partial index serves it.
            WHERE failure.type = 'error' AND failure.status = 'failed'
              AND ${options.threadId === undefined ? sql`1` : sql`failure.thread_id = ${options.threadId}`}
              AND CASE WHEN json_valid(failure.payload_json) THEN
                json_extract(failure.payload_json, '$.failure.class') = 'usage_limit'
                ELSE 0 END
          )
          AND json_valid(item.payload_json)
          AND json_extract(item.payload_json, '$.failure.class') = 'usage_limit'
          AND ${
            options.activeLimitsOnly
              ? sql`(julianday(json_extract(item.payload_json, '$.failure.resetAt')) > julianday(${DateTime.formatIso(options.now)})
                OR (json_extract(item.payload_json, '$.failure.resetAt') IS NULL
                    AND julianday(r.completed_at) > julianday(${DateTime.formatIso(options.now)}, '-7 days')))`
              : sql`(${laterReset} OR ${refusedContinuation})
          AND t.archived_at IS NULL
          AND json_extract(t.payload_json, '$.settledOverride') IS NOT 'settled'
          AND json_extract(t.payload_json, '$.handoff.state') IS NOT 'departed'
          AND (
            (
              json_extract(t.payload_json, '$.limitRecovery.runId') IS r.run_id
              AND (
                json_extract(t.payload_json, '$.limitRecovery.resetAt') IS json_extract(item.payload_json, '$.failure.resetAt')
                OR NOT ${laterReset}
              )
              AND json_extract(t.payload_json, '$.limitRecovery.autoResume') = 1
              AND (
                ${booleanInt(options.includePendingResumes === true)}
                -- An older server armed it; the sweep keeps it only if the user asked for it.
                OR (
                  json_extract(t.payload_json, '$.lineage.workflowStep') = 1
                  AND json_extract(t.payload_json, '$.limitRecovery.explicitResume') IS NULL
                )
                OR (
                  julianday(json_extract(t.payload_json, '$.limitRecovery.resetAt')) <= julianday(${DateTime.formatIso(options.now)})
                  AND (
                    json_extract(t.payload_json, '$.snoozedUntil') IS NULL
                    OR julianday(json_extract(t.payload_json, '$.snoozedUntil')) <= julianday(${DateTime.formatIso(options.now)})
                  )
                )
              )
            )
            OR (
              (
                json_extract(t.payload_json, '$.limitRecovery.runId') IS NOT r.run_id
                OR (
                  json_extract(t.payload_json, '$.limitRecovery.resetAt') IS NOT json_extract(item.payload_json, '$.failure.resetAt')
                  AND ${laterReset}
                )
              )
              AND (
                -- The workflow owns its retries unless the user already chose to resume this run.
                (${booleanInt(options.autoResume)} AND json_extract(t.payload_json, '$.lineage.workflowStep') IS NOT 1)
                OR (${booleanInt(options.snooze)} AND julianday(json_extract(item.payload_json, '$.failure.resetAt')) > julianday(${DateTime.formatIso(options.now)}))
                -- A per-thread resume of the run a refused continuation retries carries over.
                OR (${carriesRecovery} AND (
                  json_extract(t.payload_json, '$.lineage.workflowStep') IS NOT 1 OR ${mayBeExplicitResume}
                ))
              )
              -- A subagent of a settled, archived or deleted parent is abandoned work.
              AND ((${carriesRecovery} AND ${mayBeExplicitResume}) OR NOT EXISTS (
                -- As for t above: a parent that is not JSON must not fail the sweep.
                SELECT 1 FROM (
                  SELECT thread_id, deleted_at,
                    CASE WHEN json_valid(payload_json) THEN payload_json END AS payload_json
                  FROM orchestration_v2_projection_threads
                ) parent
                WHERE json_extract(t.payload_json, '$.lineage.relationshipToParent') = 'subagent'
                  AND parent.thread_id = json_extract(t.payload_json, '$.lineage.parentThreadId')
                  AND (
                    json_extract(parent.payload_json, '$.settledOverride') = 'settled'
                    OR json_extract(parent.payload_json, '$.archivedAt') IS NOT NULL
                    OR parent.deleted_at IS NOT NULL
                  )
              ))
            )
          )
          AND NOT EXISTS (
            SELECT 1 FROM orchestration_v2_projection_runtime_requests request
            WHERE request.thread_id = t.thread_id AND request.status = 'pending'
          )`
          }
        ORDER BY t.thread_id
      `;
    const candidates: Array<Row> = [];
    const seenRefusedRuns = new Set<string>();
    const undecoded = new Set<string>();
    const warnOnce = (threadId: string, message: string, cause?: unknown) => {
      undecoded.add(threadId);
      if (unreadableThreads.has(threadId)) return Effect.void;
      unreadableThreads.add(threadId);
      return Effect.logWarning(message, { threadId, ...(cause === undefined ? {} : { cause }) });
    };
    for (const row of rows) {
      if (!options.activeLimitsOnly && row.damaged_history === 1) {
        yield* warnOnce(row.thread_id, "Skipped usage-limit recovery for damaged thread history");
        continue;
      }
      // One undecodable thread must not hide the others' limits, or stop the server from starting.
      const decoded = yield* Effect.all([
        // A payload that is not JSON came back as null, which does not decode either.
        decodeCandidateThread(row.payload_json ?? "null").pipe(
          Effect.map((thread) => overlayThreadUpdatedAt(thread, row.updated_at)),
        ),
        decodeTurnItemPayload(row.failure_payload_json),
      ]).pipe(
        Effect.tapError((cause) =>
          warnOnce(
            row.thread_id,
            "Skipped an unreadable thread during usage-limit recovery",
            cause,
          ),
        ),
        Effect.option,
      );
      if (Option.isNone(decoded)) continue;
      const [thread, item] = decoded.value;
      const summary = threadErrorSummary(
        item.type === "error" ? item.failure : null,
        row.last_error,
      );
      if (summary.lastErrorClass !== "usage_limit") continue;
      const refusedSource =
        !options.activeLimitsOnly && row.refused === 1 ? row.continuation_of_run_id : null;
      // A refused continuation retries on the decider's own schedule, or keeps the reset of
      // a resume refused before it; null once recovery gives up.
      let refusedRetryAt: string | null = null;
      if (refusedSource !== null) {
        seenRefusedRuns.add(row.run_id);
        const known = refusedRetryAtByRun.get(row.run_id);
        if (known !== undefined) refusedRetryAt = known;
        else {
          // A history that does not read leaves out this thread this time, not the others.
          const read = yield* getThreadRecords(thread.id, ["runs", "turnItems"], {
            turnItemTypes: ["error"],
            turnItemStatuses: ["failed"],
          }).pipe(
            Effect.map((records) =>
              usageLimitRecoveryResetAt(
                records.runs.find((run) => run.id === row.run_id) ?? null,
                records.runs,
                records.turnItems,
              ),
            ),
            Effect.exit,
          );
          if (read._tag === "Failure") {
            if (!unreadableRuns.has(row.run_id)) {
              unreadableRuns.add(row.run_id);
              yield* Effect.logWarning("orchestration-v2.limit-recovery.history-unreadable", {
                threadId: thread.id,
                cause: read.cause,
              });
            }
            continue;
          }
          refusedRetryAt = read.value;
          refusedRetryAtByRun.set(row.run_id, refusedRetryAt);
        }
        if (refusedRetryAt === null) continue;
      }
      candidates.push({
        id: thread.id,
        providerInstanceId: thread.providerInstanceId,
        status: "failed",
        lastErrorClass: summary.lastErrorClass,
        usageLimitResetAt: refusedSource !== null ? refusedRetryAt : summary.usageLimitResetAt,
        ...(refusedSource === null
          ? {}
          : { refusedContinuationOfRunId: RunId.make(refusedSource) }),
        latestRunId: RunId.make(row.run_id),
        ...(row.completed_at === null
          ? { latestRunRequestedAt: DateTime.makeUnsafe(row.requested_at) }
          : {}),
        latestRunModel: row.run_model,
        resumeModel: thread.modelSelection.model,
        latestRunContinuationOfRunId:
          row.continuation_of_run_id === null ? null : RunId.make(row.continuation_of_run_id),
        cwd: thread.worktreePath ?? row.workspace_root,
        latestRunCompletedAt:
          row.completed_at === null ? null : DateTime.makeUnsafe(row.completed_at),
        updatedAt: thread.updatedAt,
        archivedAt: thread.archivedAt,
        settledOverride: thread.settledOverride,
        pendingRuntimeRequest: null,
        limitRecovery: thread.limitRecovery ?? null,
        snoozedUntil: thread.snoozedUntil ?? null,
        lineage: thread.lineage,
      });
    }
    // A full read names every refused thread still waiting; the rest left the query.
    if (options.threadId === undefined && !options.activeLimitsOnly) {
      for (const runs of [refusedRetryAtByRun.keys(), unreadableRuns.values()])
        for (const runId of runs)
          if (!seenRefusedRuns.has(runId)) {
            refusedRetryAtByRun.delete(runId);
            unreadableRuns.delete(runId);
          }
      for (const threadId of unreadableThreads)
        if (!undecoded.has(threadId)) unreadableThreads.delete(threadId);
    }
    return candidates;
  }, Effect.mapError(setupError));
};
