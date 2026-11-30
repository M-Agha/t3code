import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Fork-only, as 001: no foreign keys or triggers on upstream tables (MAIN-144). Label lines the pattern did
// not read (FORK.md, "Label lines the pattern cannot read"): `pending` before the finder's call, `unread`,
// `cleared` (by `cleared_by`), `dismissed`, and `found`, a question the finder found with its row's text in
// `line`, which a rewind's re-read of the replies needs. A line read as asking nothing leaves no row.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The label is in the key: one line can name two questions the finder found ("**Q6, Q7:**").
  yield* sql`
    CREATE TABLE IF NOT EXISTS fork_thread_decision_finder_lines (
      thread_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      line_number INTEGER NOT NULL,
      label TEXT NOT NULL,
      line TEXT NOT NULL,
      state TEXT NOT NULL,
      cleared_by TEXT,
      PRIMARY KEY (thread_id, message_id, line_number, label)
    )
  `;
});
