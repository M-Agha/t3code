import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Fork-only, as 001 (MAIN-152): one row per thread a move's Tracker rows were written to (FORK.md,
// "Tracker rows on a handoff"), in the same transaction as the rows, so the import's retry after a
// crash between its history and those rows writes them, and a later one writes nothing.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS fork_thread_handoff_rows (
      thread_id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `;
});
