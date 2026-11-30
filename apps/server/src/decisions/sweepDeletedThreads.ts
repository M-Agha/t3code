import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A deleted thread a re-import can bring back keeps its rows this long after its delete, so the
// re-import restores them (the owner's Q99: over keeping them for good, as the tables grow).
const IMPORTED_THREAD_RETENTION_DAYS = 30;

/**
 * Deletes the fork's rows of deleted threads; only a deleted thread drops what the user made (Parked,
 * artifacts, pins). An `import:` thread (AgentSessionImporter's id, which a re-import restores) keeps
 * all of them for IMPORTED_THREAD_RETENTION_DAYS after its `deleted_at`, which the purge leaves set.
 * Runs when ThreadDecisions starts and on each compaction pass (DatabaseStorage).
 */
export const sweepDeletedThreads = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const keptFrom = DateTime.formatIso(
    DateTime.subtract(yield* DateTime.now, { days: IMPORTED_THREAD_RETENTION_DAYS }),
  );
  // GLOB, not LIKE: the prefix is case-sensitive, as the importer writes it.
  const kept = `deleted_at IS NULL OR (thread_id GLOB 'import:*' AND deleted_at > ?)`;
  yield* Effect.forEach(
    [
      ...[
        "fork_thread_parked_items",
        "fork_thread_parked_set_aside",
        "fork_thread_artifacts",
        "fork_thread_artifact_sync",
        "fork_thread_pinned_messages",
      ].map(
        (table) => `DELETE FROM ${table} WHERE thread_id IN (
          SELECT thread_id FROM orchestration_v2_projection_threads WHERE NOT (${kept})
        )`,
      ),
      ...[
        "fork_thread_decision_questions",
        "fork_thread_decided_without_asking",
        "fork_thread_decision_sync",
        "fork_thread_decision_finder_lines",
        "fork_thread_decision_question_revisions",
        "fork_thread_handoff_rows",
      ].map(
        (table) => `DELETE FROM ${table} WHERE thread_id NOT IN (
          SELECT thread_id FROM orchestration_v2_projection_threads WHERE ${kept}
        )`,
      ),
    ],
    (statement) => sql.unsafe(statement, [keptFrom]),
    { discard: true },
  );
}).pipe(
  Effect.catchCause((cause) => Effect.logWarning("Failed to sweep orphaned decisions", { cause })),
);
