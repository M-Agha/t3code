// A deleted thread's text must not outlive it in a fork table: upstream's purge (5258) and any later
// one names only upstream's tables, so ours are swept beside it. This reads the tables from a migrated
// database, so a new one cannot be forgotten.
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { sweepDeletedThreads } from "./sweepDeletedThreads.ts";

/** Fork tables with a thread id that the sweep leaves, each with what takes their rows instead. */
const NOT_SWEPT = [
  // Keys and times, no text; `pruneAlerts` deletes them by age.
  "fork_push_alerts",
  // Keys and times, no text; the next release decides a gone thread's rows and deletes them.
  "fork_push_held",
];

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
    const tables = [
      ...new Set(columns.flatMap(({ column, table }) => (column === "thread_id" ? [table] : []))),
    ];
    for (const table of tables) {
      const own = columns.filter((column) => column.table === table);
      const values = own.map(({ column, type }) =>
        column === "thread_id" ? "deleted" : type === "INTEGER" ? 1 : "x",
      );
      yield* sql.unsafe(
        `INSERT INTO ${table} (${own.map(({ column }) => column).join(", ")})
         VALUES (${own.map(() => "?").join(", ")})`,
        values,
      );
    }

    yield* sweepDeletedThreads;

    const left: Array<string> = [];
    for (const table of tables) {
      const rows = yield* sql.unsafe(`SELECT 1 FROM ${table} WHERE thread_id = 'deleted'`);
      if (rows.length > 0) left.push(table);
    }
    assert.deepEqual(
      left,
      NOT_SWEPT,
      "A fork table keeps a deleted thread's rows. Name it in sweepDeletedThreads: in the first list " +
        "if the user made its rows, else in the second. If something else takes them, name it in " +
        "NOT_SWEPT with what does.",
    );
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);
