import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Fork-only, as 001: no foreign keys or triggers on upstream tables (MAIN-144). One row per message a
// person pinned in its thread; the message's text, author and time are read from the projection, so a
// pin keys on the message id alone and outlasts a compaction of the conversation.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS fork_thread_pinned_messages (
      thread_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      pinned_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, message_id)
    )
  `;
});
