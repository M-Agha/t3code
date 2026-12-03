import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Fork-only, as 001. When the user hid an artifact from its thread's list (FORK.md, Artifacts, "Manual
// links and hiding"); null while shown. No sync names it, so a re-read or a replay keeps it.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`
    SELECT name FROM pragma_table_info('fork_thread_artifacts')
  `;
  if (columns.some((column) => column.name === "hidden_at")) return;
  yield* sql`ALTER TABLE fork_thread_artifacts ADD COLUMN hidden_at TEXT`;
});
