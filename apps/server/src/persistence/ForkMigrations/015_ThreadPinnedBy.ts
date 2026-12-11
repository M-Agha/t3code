import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Fork-only, as 001 (FORK.md, "Pinned messages"). `pinned_by`: 'user' (the Pin button) or 'agent'
// (send_to_user's `pin`, t3_message_pin). `kind`: 'message', a projected message's id, or 'sent', a
// send_to_user turn item's id in `message_id`. The defaults read every earlier pin as the person's message.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql<{ readonly name: string }>`
    SELECT name FROM pragma_table_info('fork_thread_pinned_messages')
  `;
  if (!columns.some((column) => column.name === "pinned_by")) {
    yield* sql`
      ALTER TABLE fork_thread_pinned_messages ADD COLUMN pinned_by TEXT NOT NULL DEFAULT 'user'
    `;
  }
  if (!columns.some((column) => column.name === "kind")) {
    yield* sql`
      ALTER TABLE fork_thread_pinned_messages ADD COLUMN kind TEXT NOT NULL DEFAULT 'message'
    `;
  }
});
