import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Fork-only, as 001 (FORK.md, "Phone alerts"). Subscriptions (with the session that last sent one
// and the key it was made with); alert keys sent or seen, once for every device; and keys held
// while a device is in use, with the thread to decide each from, kept across a restart.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS fork_push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      session_id TEXT NOT NULL,
      public_key TEXT NOT NULL,
      finished INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS fork_push_alerts (
      thread_id TEXT NOT NULL,
      alert_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, alert_key)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS fork_push_held (
      thread_id TEXT NOT NULL,
      source_id TEXT NOT NULL,
      alert_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      held_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, alert_key)
    )
  `;
});
