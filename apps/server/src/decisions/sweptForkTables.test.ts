// A deleted thread's text must not outlive it in a fork table: upstream's purge (5258) and any later
// one names only upstream's tables, so ours are swept beside it. The tables come from a migrated
// database, and each has to be in one of the three lists here, so a new one cannot be forgotten.
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { sweepDeletedThreads } from "./sweepDeletedThreads.ts";

/** `sweepDeletedThreads` deletes a gone thread's rows of these. */
const SWEPT = [
  "fork_thread_artifact_sync",
  "fork_thread_artifacts",
  "fork_thread_decided_without_asking",
  "fork_thread_decision_finder_lines",
  "fork_thread_decision_question_revisions",
  "fork_thread_decision_questions",
  "fork_thread_decision_sync",
  "fork_thread_handoff_rows",
  "fork_thread_parked_items",
  "fork_thread_parked_set_aside",
  "fork_thread_pinned_messages",
];

/** It leaves a gone thread's rows of these, each with what takes them instead. */
const NOT_SWEPT: Record<string, string> = {
  fork_push_alerts: "Keys and times, no text; `pruneAlerts` deletes them by age.",
  fork_push_held:
    "Keys and times, no text; the next release decides a gone thread's rows and deletes them.",
};

/** These hold nothing of one thread, each with what they hold. */
const NO_THREAD: Record<string, string> = {
  fork_artifact_type_names: "A name per artifact type.",
  fork_catch_up: "One row: when the page was last seen, and the merges it lists.",
  fork_decision_judge_cutoff: "One row: a time.",
  fork_pull_request_headlines: "A line per pull request.",
  fork_push_subscriptions: "A device's push address.",
  fork_sql_migrations: "The fork's migrations that ran.",
};

it.effect("the sweep takes a deleted thread's rows from every fork table", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, deleted_at, payload_json
      ) VALUES ('deleted', 'project', 'Thread', 'codex', 'full-access', 'default', 'x', 'x', 'x', '{}')
    `;
    const columns = yield* sql<{
      readonly table: string;
      readonly column: string;
      readonly type: string;
    }>`
      SELECT tables.name AS "table", columns.name AS "column", columns.type
      FROM sqlite_schema AS tables, pragma_table_info(tables.name) AS columns
      WHERE tables.type = 'table' AND tables.name GLOB 'fork_*'
      ORDER BY tables.name, columns.cid
    `;
    const listed = [...SWEPT, ...Object.keys(NOT_SWEPT), ...Object.keys(NO_THREAD)];
    assert.deepEqual(
      [...new Set(columns.map(({ table }) => table))].sort(),
      listed.sort(),
      "Each fork table goes in one list of this test, and only once: SWEPT if a deleted thread's rows " +
        "go from it (name it in sweepDeletedThreads too), NOT_SWEPT if something else takes them, " +
        "NO_THREAD if it holds nothing of one thread.",
    );
    const naming = columns.filter(({ column }) => /thread/i.test(column));
    const tables = [...SWEPT, ...Object.keys(NOT_SWEPT)].sort();
    assert.deepEqual(
      naming.map(({ column, table }) => `${table}.${column}`),
      tables.map((table) => `${table}.thread_id`),
      "SWEPT and NOT_SWEPT hold the tables with a `thread_id`, by which this test reads what is left; " +
        "a table with one is not for NO_THREAD. If it names the thread in another column, call that " +
        "one `thread_id`, or teach this test its column.",
    );

    const unseeded: Array<string> = [];
    for (const table of tables) {
      const own = columns.filter((column) => column.table === table);
      const values = own.map(({ column, type }) =>
        column === "thread_id" ? "deleted" : type === "INTEGER" ? 1 : "x",
      );
      yield* sql
        .unsafe(
          `INSERT INTO ${table} (${own.map(({ column }) => column).join(", ")})
           VALUES (${own.map(() => "?").join(", ")})`,
          values,
        )
        .pipe(
          Effect.catch((error) =>
            Effect.sync(() => unseeded.push(`${table}: ${String(error.cause)}`)),
          ),
        );
    }
    assert.deepEqual(
      unseeded,
      [],
      "A table does not take this test's made-up row, so nothing shows whether it is swept. Give the " +
        "column that refuses it a value it accepts, in `values` above.",
    );

    yield* sweepDeletedThreads;

    const left: Array<string> = [];
    for (const table of tables) {
      const rows = yield* sql.unsafe(`SELECT 1 FROM ${table} WHERE thread_id = 'deleted'`);
      if (rows.length > 0) left.push(table);
    }
    assert.deepEqual(
      left,
      Object.keys(NOT_SWEPT).sort(),
      "A fork table keeps a deleted thread's rows. Name it in sweepDeletedThreads: in the first list " +
        "if the user made its rows, else in the second. If something else takes them, name it in " +
        "NOT_SWEPT with what does.",
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
