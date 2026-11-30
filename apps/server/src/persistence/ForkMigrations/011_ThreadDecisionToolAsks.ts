import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Fork-only, as 001 (MAIN-149): what t3_question's `ask` and `decided` record (FORK.md, "Asked through
// t3_question"). Rows from before are a reply's: `origin` defaults to 'reply'. `run_id` (a choice's, each
// revision's) is the calling run, which a rewind takes them out with.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const [table, column, type] of [
    ["fork_thread_decision_questions", "origin", "TEXT NOT NULL DEFAULT 'reply'"],
    ["fork_thread_decision_questions", "options_json", "TEXT"],
    ["fork_thread_decision_questions", "pick", "TEXT"],
    ["fork_thread_decision_questions", "reason", "TEXT"],
    ["fork_thread_decision_questions", "context", "TEXT"],
    ["fork_thread_decision_questions", "blocks", "TEXT"],
    ["fork_thread_decision_questions", "one_way", "INTEGER"],
    ["fork_thread_decision_questions", "matched_option", "TEXT"],
    ["fork_thread_decided_without_asking", "origin", "TEXT NOT NULL DEFAULT 'reply'"],
    ["fork_thread_decided_without_asking", "run_id", "TEXT"],
  ] as const) {
    const columns = yield* sql<{ readonly name: string }>`
      SELECT name FROM pragma_table_info(${table})
    `;
    if (columns.some((existing) => existing.name === column)) continue;
    yield* sql.unsafe(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  // One row per `ask` of a label, from 1; the question's row holds the newest one still in the transcript.
  yield* sql`
    CREATE TABLE IF NOT EXISTS fork_thread_decision_question_revisions (
      thread_id TEXT NOT NULL,
      label TEXT NOT NULL,
      revision INTEGER NOT NULL,
      asked_in TEXT NOT NULL,
      run_id TEXT,
      asked_at TEXT NOT NULL,
      text TEXT NOT NULL,
      options_json TEXT,
      pick TEXT NOT NULL,
      reason TEXT NOT NULL,
      context TEXT,
      blocks TEXT,
      one_way INTEGER NOT NULL,
      PRIMARY KEY (thread_id, label, revision)
    )
  `;
});
