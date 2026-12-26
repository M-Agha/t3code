import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Fork-only, as 001 (FORK.md, "The catch-up page"). `fork_catch_up`: the page's one mark, moved only by
// "I've seen this" and its Undo; no row, or NULL, before the first. `headline`: an agent's plain words for
// a question (its revision's copy lets a rewind restore the earlier ones), a choice or a pull request; a
// pull request's by itself, since several threads link one.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS fork_catch_up (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      seen_at TEXT,
      merges_json TEXT
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS fork_pull_request_headlines (
      host TEXT NOT NULL,
      repository TEXT NOT NULL,
      number INTEGER NOT NULL,
      headline TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (host, repository, number)
    ) WITHOUT ROWID
  `;
  for (const [table, column] of [
    ["fork_thread_decision_questions", "headline"],
    ["fork_thread_decision_question_revisions", "headline"],
    ["fork_thread_decided_without_asking", "headline"],
    // When this server learned of the row, where that is later than the time it tells: a choice of a
    // reply read once its run ended, a moved thread's. The page's mark compares with this one.
    ["fork_thread_decision_questions", "recorded_at"],
    ["fork_thread_decided_without_asking", "recorded_at"],
  ] as const) {
    const columns = yield* sql.unsafe<{ readonly name: string }>(
      `SELECT name FROM pragma_table_info('${table}')`,
    );
    if (columns.some(({ name }) => name === column)) continue;
    yield* sql.unsafe(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
  }
});
