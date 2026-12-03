import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Fork-only, as 001 (FORK.md, "Stale questions"). `settled_how`: 'replaced' or 'withdrawn' beside
// settled_by = 'agent', else NULL; a column, not new settled_by values, so an older build's handoff
// contract still reads the row. `settled_in`: the `ask` call or the reply that closed it so, which a
// rewind of it reopens. `kept_at`: when the owner pressed Keep on a stale question, or reopened it.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`
    SELECT name FROM pragma_table_info('fork_thread_decision_questions')
  `;
  for (const column of ["settled_how", "settled_in", "kept_at"]) {
    if (columns.some((existing) => existing.name === column)) continue;
    yield* sql.unsafe(`ALTER TABLE fork_thread_decision_questions ADD COLUMN ${column} TEXT`);
  }
});
