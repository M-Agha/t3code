// oxlint-disable effecttsgo/node-builtin-import -- the test builds its temporary databases with synchronous Node file APIs.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import ForkMigration0001 from "./ForkMigrations/001_ThreadDecisions.ts";
import ForkMigration0002 from "./ForkMigrations/002_ThreadParked.ts";
import ForkMigration0003 from "./ForkMigrations/003_ThreadArtifacts.ts";
import ForkMigration0004 from "./ForkMigrations/004_ThreadDecisionCardSync.ts";
import ForkMigration0005 from "./ForkMigrations/005_DecisionJudgeCutoff.ts";
import ForkMigration0006 from "./ForkMigrations/006_ThreadArtifactTypes.ts";
import ForkMigration0007 from "./ForkMigrations/007_ThreadParkedSends.ts";
import ForkMigration0008 from "./ForkMigrations/008_ThreadDecisionAgentSettlements.ts";
import ForkMigration0009 from "./ForkMigrations/009_ThreadPinnedMessages.ts";
import ForkMigration0010 from "./ForkMigrations/010_ThreadDecisionFinderLines.ts";
import ForkMigration0011 from "./ForkMigrations/011_ThreadDecisionToolAsks.ts";
import ForkMigration0012 from "./ForkMigrations/012_ThreadHandoffRows.ts";
import ForkMigration0013 from "./ForkMigrations/013_ThreadArtifactHidden.ts";
import ForkMigration0014 from "./ForkMigrations/014_ThreadDecisionStaleQuestions.ts";
import ForkMigration0015 from "./ForkMigrations/015_ThreadPinnedBy.ts";
import ForkMigration0016 from "./ForkMigrations/016_PhoneAlerts.ts";
import ForkMigration0017 from "./ForkMigrations/017_CatchUp.ts";
import { FORK_MIGRATIONS_TABLE, runForkMigrations } from "./ForkMigrations.ts";
import { migrationManifest, runMigrations } from "./Migrations.ts";
import * as SqlitePersistence from "./Sqlite.ts";

const upstreamHead = Math.max(...migrationManifest.map(([id]) => id));

it.effect("runs fork migrations from their own ledger after upstream's", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    // Upstream already records ids 1..head; a shared ledger would skip fork id 1.
    assert.deepEqual(yield* runForkMigrations(), [
      [1, "ThreadDecisions"],
      [2, "ThreadParked"],
      [3, "ThreadArtifacts"],
      [4, "ThreadDecisionCardSync"],
      [5, "DecisionJudgeCutoff"],
      [6, "ThreadArtifactTypes"],
      [7, "ThreadParkedSends"],
      [8, "ThreadDecisionAgentSettlements"],
      [9, "ThreadPinnedMessages"],
      [10, "ThreadDecisionFinderLines"],
      [11, "ThreadDecisionToolAsks"],
      [12, "ThreadHandoffRows"],
      [13, "ThreadArtifactHidden"],
      [14, "ThreadDecisionStaleQuestions"],
      [15, "ThreadPinnedBy"],
      [16, "PhoneAlerts"],
      [17, "CatchUp"],
    ]);
    assert.deepEqual(yield* runForkMigrations(), []);

    const forkLedger = yield* sql.unsafe<{ readonly migration_id: number }>(
      `SELECT migration_id FROM ${FORK_MIGRATIONS_TABLE}`,
    );
    assert.deepEqual(
      forkLedger.map((row) => row.migration_id),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
    );
    const upstream = yield* sql<{ readonly latest: number; readonly forkRows: number }>`
      SELECT MAX(migration_id) AS latest, SUM(name = 'ThreadDecisions') AS forkRows
      FROM effect_sql_migrations
    `;
    assert.deepEqual(upstream[0], { latest: upstreamHead, forkRows: 0 });
    const tables = yield* sql<{ readonly name: string }>`
      SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'fork_thread_decision%'
      ORDER BY name
    `;
    assert.deepEqual(
      tables.map((row) => row.name),
      [
        "fork_thread_decision_finder_lines",
        "fork_thread_decision_question_revisions",
        "fork_thread_decision_questions",
        "fork_thread_decision_sync",
      ],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("runs only the later migrations on a database that already has 001 and 002", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    yield* Migrator.make({})({
      table: FORK_MIGRATIONS_TABLE,
      loader: Migrator.fromRecord({
        "1_ThreadDecisions": ForkMigration0001,
        "2_ThreadParked": ForkMigration0002,
      }),
    });
    yield* sql`
      INSERT INTO fork_thread_decision_questions (
        thread_id, label, label_number, text, source_message_id, asked_at, state
      ) VALUES ('t', 'Q1', 1, 'Q1: x', 'm', '2026-01-01T00:00:00.000Z', 'open')
    `;
    yield* sql`
      INSERT INTO fork_thread_parked_items (
        thread_id, kind, text, state, parked_by, created_at, updated_at
      ) VALUES ('t', 'todo', 'x', 'open', 'user', '2026-01-01T00:00:00.000Z',
        '2026-01-01T00:00:00.000Z')
    `;
    yield* sql`
      INSERT INTO fork_thread_decision_sync (thread_id, after_created_at, after_message_id)
      VALUES ('t', '2026-01-01T00:00:00.000Z', 'm')
    `;
    assert.deepEqual(yield* runForkMigrations(), [
      [3, "ThreadArtifacts"],
      [4, "ThreadDecisionCardSync"],
      [5, "DecisionJudgeCutoff"],
      [6, "ThreadArtifactTypes"],
      [7, "ThreadParkedSends"],
      [8, "ThreadDecisionAgentSettlements"],
      [9, "ThreadPinnedMessages"],
      [10, "ThreadDecisionFinderLines"],
      [11, "ThreadDecisionToolAsks"],
      [12, "ThreadHandoffRows"],
      [13, "ThreadArtifactHidden"],
      [14, "ThreadDecisionStaleQuestions"],
      [15, "ThreadPinnedBy"],
      [16, "PhoneAlerts"],
      [17, "CatchUp"],
    ]);
    // A thread's message watermark stays; its card watermark starts empty, so every card is read once.
    // 004 checks for its columns first, so running it again changes nothing.
    yield* ForkMigration0004;
    const sync = yield* sql`SELECT * FROM fork_thread_decision_sync`;
    assert.deepEqual(sync, [
      {
        thread_id: "t",
        after_created_at: "2026-01-01T00:00:00.000Z",
        after_message_id: "m",
        after_item_updated_at: "",
        after_item_id: "",
        read_back_at: null,
      },
    ]);
    const kept = yield* sql<{
      readonly questions: number;
      readonly parked: number;
      readonly artifacts: number;
    }>`
      SELECT
        (SELECT COUNT(*) FROM fork_thread_decision_questions) AS questions,
        (SELECT COUNT(*) FROM fork_thread_parked_items) AS parked,
        (SELECT COUNT(*) FROM fork_thread_artifacts) AS artifacts
    `;
    assert.deepEqual(kept[0], { questions: 1, parked: 1, artifacts: 0 });
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("006 keeps artifact rows and has every thread's Artifact calls read again", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    yield* Migrator.make({})({
      table: FORK_MIGRATIONS_TABLE,
      loader: Migrator.fromRecord({
        "1_ThreadDecisions": ForkMigration0001,
        "2_ThreadParked": ForkMigration0002,
        "3_ThreadArtifacts": ForkMigration0003,
        "4_ThreadDecisionCardSync": ForkMigration0004,
        "5_DecisionJudgeCutoff": ForkMigration0005,
      }),
    });
    yield* sql`
      INSERT INTO fork_thread_artifacts (
        thread_id, link_id, url, source, first_seen_at, updated_at
      ) VALUES ('t', 'Plan1', 'https://claude.ai/artifact/Plan1', 'tool', 'x', 'x')
    `;
    yield* sql`
      INSERT INTO fork_thread_artifact_sync (
        thread_id, after_message_created_at, after_message_id, after_item_updated_at, after_item_id
      ) VALUES ('t', '2026-01-02T00:00:00.000Z', 'm', '2026-01-01T00:00:00.000Z', 'item')
    `;
    assert.deepEqual(yield* runForkMigrations(), [
      [6, "ThreadArtifactTypes"],
      [7, "ThreadParkedSends"],
      [8, "ThreadDecisionAgentSettlements"],
      [9, "ThreadPinnedMessages"],
      [10, "ThreadDecisionFinderLines"],
      [11, "ThreadDecisionToolAsks"],
      [12, "ThreadHandoffRows"],
      [13, "ThreadArtifactHidden"],
      [14, "ThreadDecisionStaleQuestions"],
      [15, "ThreadPinnedBy"],
      [16, "PhoneAlerts"],
      [17, "CatchUp"],
    ]);
    // 006 checks for its columns first, so running it again only resets the position once more.
    yield* ForkMigration0006;
    const rows = yield* sql`
      SELECT link_id, type_url, page_format, not_found_at FROM fork_thread_artifacts
    `;
    assert.deepEqual(rows, [
      { link_id: "Plan1", type_url: null, page_format: null, not_found_at: null },
    ]);
    const sync = yield* sql`SELECT * FROM fork_thread_artifact_sync`;
    assert.deepEqual(sync, [
      {
        thread_id: "t",
        after_message_created_at: "2026-01-02T00:00:00.000Z",
        after_message_id: "m",
        after_item_updated_at: "",
        after_item_id: "",
      },
    ]);
    const names = yield* sql`SELECT * FROM fork_artifact_type_names`;
    assert.deepEqual(names, []);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("007 maps the old parked kinds to who acts on them and adds what marks one Sent", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    yield* Migrator.make({})({
      table: FORK_MIGRATIONS_TABLE,
      loader: Migrator.fromRecord({
        "1_ThreadDecisions": ForkMigration0001,
        "2_ThreadParked": ForkMigration0002,
        "3_ThreadArtifacts": ForkMigration0003,
        "4_ThreadDecisionCardSync": ForkMigration0004,
        "5_DecisionJudgeCutoff": ForkMigration0005,
        "6_ThreadArtifactTypes": ForkMigration0006,
      }),
    });
    for (const [kind, state] of [
      ["prompt", "open"],
      ["todo", "done"],
      ["later", "sent"],
    ]) {
      yield* sql`
        INSERT INTO fork_thread_parked_items (
          thread_id, kind, text, state, parked_by, created_at, updated_at
        ) VALUES ('t', ${kind}, ${kind}, ${state}, 'user', 'x', 'x')
      `;
    }
    assert.deepEqual(yield* runForkMigrations(), [
      [7, "ThreadParkedSends"],
      [8, "ThreadDecisionAgentSettlements"],
      [9, "ThreadPinnedMessages"],
      [10, "ThreadDecisionFinderLines"],
      [11, "ThreadDecisionToolAsks"],
      [12, "ThreadHandoffRows"],
      [13, "ThreadArtifactHidden"],
      [14, "ThreadDecisionStaleQuestions"],
      [15, "ThreadPinnedBy"],
      [16, "PhoneAlerts"],
      [17, "CatchUp"],
    ]);
    // 007 checks for its column first, and the old kinds are gone, so a re-run changes nothing.
    yield* ForkMigration0007;
    const rows = yield* sql`
      SELECT text, kind, state, sent_message_id FROM fork_thread_parked_items ORDER BY id
    `;
    // A `sent` row from the old Send button stays Sent, with no message to undo it.
    assert.deepEqual(rows, [
      { text: "prompt", kind: "agent", state: "open", sent_message_id: null },
      { text: "todo", kind: "me", state: "done", sent_message_id: null },
      { text: "later", kind: "me", state: "sent", sent_message_id: null },
    ]);
    assert.deepEqual(yield* sql`SELECT * FROM fork_thread_parked_set_aside`, []);
    // Each sync reads one thread's set-aside rows: a search on the key, not a scan of every thread's.
    const plan = yield* sql<{ readonly detail: string }>`
      EXPLAIN QUERY PLAN
      SELECT item_id, message_id FROM fork_thread_parked_set_aside WHERE thread_id = 't'
    `;
    assert.deepEqual(
      plan.map((step) => step.detail.split(" ")[0]),
      ["SEARCH"],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("008 marks no existing question settled by the agent, nor any thread read back", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    yield* Migrator.make({})({
      table: FORK_MIGRATIONS_TABLE,
      loader: Migrator.fromRecord({
        "1_ThreadDecisions": ForkMigration0001,
        "2_ThreadParked": ForkMigration0002,
        "3_ThreadArtifacts": ForkMigration0003,
        "4_ThreadDecisionCardSync": ForkMigration0004,
        "5_DecisionJudgeCutoff": ForkMigration0005,
        "6_ThreadArtifactTypes": ForkMigration0006,
        "7_ThreadParkedSends": ForkMigration0007,
      }),
    });
    yield* sql`
      INSERT INTO fork_thread_decision_questions (
        thread_id, label, label_number, text, source_message_id, asked_at, state
      ) VALUES ('t', 'Q1', 1, 'Q1: x', 'm', '2026-01-01T00:00:00.000Z', 'answered')
    `;
    yield* sql`
      INSERT INTO fork_thread_decision_sync (thread_id, after_created_at, after_message_id)
      VALUES ('t', '2026-01-01T00:00:00.000Z', 'm')
    `;
    assert.deepEqual(yield* runForkMigrations(), [
      [8, "ThreadDecisionAgentSettlements"],
      [9, "ThreadPinnedMessages"],
      [10, "ThreadDecisionFinderLines"],
      [11, "ThreadDecisionToolAsks"],
      [12, "ThreadHandoffRows"],
      [13, "ThreadArtifactHidden"],
      [14, "ThreadDecisionStaleQuestions"],
      [15, "ThreadPinnedBy"],
      [16, "PhoneAlerts"],
      [17, "CatchUp"],
    ]);
    // 008 checks for its columns first, so running it again changes nothing.
    yield* ForkMigration0008;
    assert.deepEqual(yield* sql`SELECT label, settled_by FROM fork_thread_decision_questions`, [
      { label: "Q1", settled_by: null },
    ]);
    assert.deepEqual(yield* sql`SELECT thread_id, read_back_at FROM fork_thread_decision_sync`, [
      { thread_id: "t", read_back_at: null },
    ]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("009 adds the pins table to a database at 008, and running it again keeps its rows", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    yield* Migrator.make({})({
      table: FORK_MIGRATIONS_TABLE,
      loader: Migrator.fromRecord({
        "1_ThreadDecisions": ForkMigration0001,
        "2_ThreadParked": ForkMigration0002,
        "3_ThreadArtifacts": ForkMigration0003,
        "4_ThreadDecisionCardSync": ForkMigration0004,
        "5_DecisionJudgeCutoff": ForkMigration0005,
        "6_ThreadArtifactTypes": ForkMigration0006,
        "7_ThreadParkedSends": ForkMigration0007,
        "8_ThreadDecisionAgentSettlements": ForkMigration0008,
      }),
    });
    assert.deepEqual(yield* runForkMigrations(), [
      [9, "ThreadPinnedMessages"],
      [10, "ThreadDecisionFinderLines"],
      [11, "ThreadDecisionToolAsks"],
      [12, "ThreadHandoffRows"],
      [13, "ThreadArtifactHidden"],
      [14, "ThreadDecisionStaleQuestions"],
      [15, "ThreadPinnedBy"],
      [16, "PhoneAlerts"],
      [17, "CatchUp"],
    ]);
    yield* sql`
      INSERT INTO fork_thread_pinned_messages (thread_id, message_id, pinned_at)
      VALUES ('t', 'm', '2026-01-01T00:00:00.000Z')
    `;
    // One pin per message of a thread.
    const twice = yield* Effect.flip(sql`
      INSERT INTO fork_thread_pinned_messages (thread_id, message_id, pinned_at)
      VALUES ('t', 'm', '2026-01-02T00:00:00.000Z')
    `);
    assert.strictEqual(twice.reason._tag, "ConstraintError");
    yield* ForkMigration0009;
    // 015 (run above) adds who pinned it and what it names, with defaults every earlier pin reads as.
    assert.deepEqual(yield* sql`SELECT * FROM fork_thread_pinned_messages`, [
      {
        thread_id: "t",
        message_id: "m",
        pinned_at: "2026-01-01T00:00:00.000Z",
        pinned_by: "user",
        kind: "message",
      },
    ]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect(
  "010 adds the finder's lines to a database at 009, and running it again keeps its rows",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      yield* Migrator.make({})({
        table: FORK_MIGRATIONS_TABLE,
        loader: Migrator.fromRecord({
          "1_ThreadDecisions": ForkMigration0001,
          "2_ThreadParked": ForkMigration0002,
          "3_ThreadArtifacts": ForkMigration0003,
          "4_ThreadDecisionCardSync": ForkMigration0004,
          "5_DecisionJudgeCutoff": ForkMigration0005,
          "6_ThreadArtifactTypes": ForkMigration0006,
          "7_ThreadParkedSends": ForkMigration0007,
          "8_ThreadDecisionAgentSettlements": ForkMigration0008,
          "9_ThreadPinnedMessages": ForkMigration0009,
        }),
      });
      assert.deepEqual(yield* runForkMigrations(), [
        [10, "ThreadDecisionFinderLines"],
        [11, "ThreadDecisionToolAsks"],
        [12, "ThreadHandoffRows"],
        [13, "ThreadArtifactHidden"],
        [14, "ThreadDecisionStaleQuestions"],
        [15, "ThreadPinnedBy"],
        [16, "PhoneAlerts"],
        [17, "CatchUp"],
      ]);
      yield* sql`
      INSERT INTO fork_thread_decision_finder_lines (
        thread_id, message_id, line_number, label, line, state
      ) VALUES ('t', 'm', 3, 'Q7', 'Q7, x: y?', 'unread')
    `;
      // One row per line and label of a reply: a line may name two questions the finder found.
      const twice = yield* Effect.flip(sql`
      INSERT INTO fork_thread_decision_finder_lines (
        thread_id, message_id, line_number, label, line, state
      ) VALUES ('t', 'm', 3, 'Q7', 'Q7, x: y?', 'pending')
    `);
      assert.strictEqual(twice.reason._tag, "ConstraintError");
      yield* sql`
      INSERT INTO fork_thread_decision_finder_lines (
        thread_id, message_id, line_number, label, line, state
      ) VALUES ('t', 'm', 3, 'Q8', 'Q8, z: w?', 'found')
    `;
      yield* ForkMigration0010;
      assert.deepEqual(yield* sql`SELECT * FROM fork_thread_decision_finder_lines ORDER BY label`, [
        {
          thread_id: "t",
          message_id: "m",
          line_number: 3,
          label: "Q7",
          line: "Q7, x: y?",
          state: "unread",
          cleared_by: null,
        },
        {
          thread_id: "t",
          message_id: "m",
          line_number: 3,
          label: "Q8",
          line: "Q8, z: w?",
          state: "found",
          cleared_by: null,
        },
      ]);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect(
  "011 marks every question and choice from before as a reply's, and running it again keeps its rows",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      yield* Migrator.make({})({
        table: FORK_MIGRATIONS_TABLE,
        loader: Migrator.fromRecord({
          "1_ThreadDecisions": ForkMigration0001,
          "2_ThreadParked": ForkMigration0002,
          "3_ThreadArtifacts": ForkMigration0003,
          "4_ThreadDecisionCardSync": ForkMigration0004,
          "5_DecisionJudgeCutoff": ForkMigration0005,
          "6_ThreadArtifactTypes": ForkMigration0006,
          "7_ThreadParkedSends": ForkMigration0007,
          "8_ThreadDecisionAgentSettlements": ForkMigration0008,
          "9_ThreadPinnedMessages": ForkMigration0009,
          "10_ThreadDecisionFinderLines": ForkMigration0010,
        }),
      });
      yield* sql`
        INSERT INTO fork_thread_decision_questions (
          thread_id, label, label_number, text, source_message_id, asked_at, state
        ) VALUES ('t', 'Q4', 4, 'Q4, a b: c? My pick is d: e.', 'm', '2026-01-01T00:00:00.000Z', 'open')
      `;
      yield* sql`
        INSERT INTO fork_thread_decided_without_asking (thread_id, message_id, ordinal, text, created_at)
        VALUES ('t', 'm', 0, 'Kept it.', '2026-01-01T00:00:00.000Z')
      `;
      assert.deepEqual(yield* runForkMigrations(), [
        [11, "ThreadDecisionToolAsks"],
        [12, "ThreadHandoffRows"],
        [13, "ThreadArtifactHidden"],
        [14, "ThreadDecisionStaleQuestions"],
        [15, "ThreadPinnedBy"],
        [16, "PhoneAlerts"],
        [17, "CatchUp"],
      ]);
      const read = Effect.all([
        sql`
          SELECT label, origin, options_json, pick, reason, context, blocks, one_way, matched_option
          FROM fork_thread_decision_questions
        `,
        sql`SELECT message_id, origin, run_id FROM fork_thread_decided_without_asking`,
      ]).pipe(Effect.map((rows): ReadonlyArray<unknown> => rows));
      const expected: ReadonlyArray<unknown> = [
        [
          {
            label: "Q4",
            origin: "reply",
            options_json: null,
            pick: null,
            reason: null,
            context: null,
            blocks: null,
            one_way: null,
            matched_option: null,
          },
        ],
        [{ message_id: "m", origin: "reply", run_id: null }],
      ];
      assert.deepEqual(yield* read, expected);
      yield* sql`
        INSERT INTO fork_thread_decision_question_revisions (
          thread_id, label, revision, asked_in, run_id, asked_at, text, pick, reason, one_way
        ) VALUES ('t', 'Q5', 1, 'ask-1', 'r1', '2026-01-02T00:00:00.000Z', 'Q5, f g: h?', 'i', 'j', 0)
      `;
      const twice = yield* Effect.flip(sql`
        INSERT INTO fork_thread_decision_question_revisions (
          thread_id, label, revision, asked_in, run_id, asked_at, text, pick, reason, one_way
        ) VALUES ('t', 'Q5', 1, 'ask-2', 'r1', '2026-01-02T00:00:00.000Z', 'Q5, f g: h?', 'i', 'j', 0)
      `);
      assert.strictEqual(twice.reason._tag, "ConstraintError");
      yield* ForkMigration0011;
      assert.deepEqual(yield* read, expected);
      assert.deepEqual(
        yield* sql`SELECT label, revision, asked_in FROM fork_thread_decision_question_revisions`,
        [{ label: "Q5", revision: 1, asked_in: "ask-1" }],
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect(
  "013 shows every artifact a database at 012 lists, and running it again keeps a hide",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      yield* Migrator.make({})({
        table: FORK_MIGRATIONS_TABLE,
        loader: Migrator.fromRecord({
          "1_ThreadDecisions": ForkMigration0001,
          "2_ThreadParked": ForkMigration0002,
          "3_ThreadArtifacts": ForkMigration0003,
          "4_ThreadDecisionCardSync": ForkMigration0004,
          "5_DecisionJudgeCutoff": ForkMigration0005,
          "6_ThreadArtifactTypes": ForkMigration0006,
          "7_ThreadParkedSends": ForkMigration0007,
          "8_ThreadDecisionAgentSettlements": ForkMigration0008,
          "9_ThreadPinnedMessages": ForkMigration0009,
          "10_ThreadDecisionFinderLines": ForkMigration0010,
          "11_ThreadDecisionToolAsks": ForkMigration0011,
          "12_ThreadHandoffRows": ForkMigration0012,
        }),
      });
      yield* sql`
      INSERT INTO fork_thread_artifacts (
        thread_id, link_id, url, source, first_seen_at, updated_at
      ) VALUES ('t', 'Plan1', 'https://claude.ai/artifact/Plan1', 'tool', 'x', 'x')
    `;
      assert.deepEqual(yield* runForkMigrations(), [
        [13, "ThreadArtifactHidden"],
        [14, "ThreadDecisionStaleQuestions"],
        [15, "ThreadPinnedBy"],
        [16, "PhoneAlerts"],
        [17, "CatchUp"],
      ]);
      assert.deepEqual(yield* sql`SELECT link_id, hidden_at FROM fork_thread_artifacts`, [
        { link_id: "Plan1", hidden_at: null },
      ]);
      yield* sql`UPDATE fork_thread_artifacts SET hidden_at = '2026-01-01T00:00:00.000Z'`;
      yield* ForkMigration0013;
      assert.deepEqual(yield* sql`SELECT link_id, hidden_at FROM fork_thread_artifacts`, [
        { link_id: "Plan1", hidden_at: "2026-01-01T00:00:00.000Z" },
      ]);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect(
  "014 leaves every question at 013 unsettled-how and unkept, and running it again keeps both",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      yield* Migrator.make({})({
        table: FORK_MIGRATIONS_TABLE,
        loader: Migrator.fromRecord({
          "1_ThreadDecisions": ForkMigration0001,
          "2_ThreadParked": ForkMigration0002,
          "3_ThreadArtifacts": ForkMigration0003,
          "4_ThreadDecisionCardSync": ForkMigration0004,
          "5_DecisionJudgeCutoff": ForkMigration0005,
          "6_ThreadArtifactTypes": ForkMigration0006,
          "7_ThreadParkedSends": ForkMigration0007,
          "8_ThreadDecisionAgentSettlements": ForkMigration0008,
          "9_ThreadPinnedMessages": ForkMigration0009,
          "10_ThreadDecisionFinderLines": ForkMigration0010,
          "11_ThreadDecisionToolAsks": ForkMigration0011,
          "12_ThreadHandoffRows": ForkMigration0012,
          "13_ThreadArtifactHidden": ForkMigration0013,
        }),
      });
      yield* sql`
      INSERT INTO fork_thread_decision_questions (
        thread_id, label, label_number, text, source_message_id, asked_at, state, settled_by
      ) VALUES ('t', 'Q1', 1, 'Q1, a b: c?', 'm', 'x', 'dropped', 'agent')
    `;
      assert.deepEqual(yield* runForkMigrations(), [
        [14, "ThreadDecisionStaleQuestions"],
        [15, "ThreadPinnedBy"],
        [16, "PhoneAlerts"],
        [17, "CatchUp"],
      ]);
      const read = sql`
        SELECT label, settled_how, settled_in, kept_at FROM fork_thread_decision_questions
      `;
      assert.deepEqual(yield* read, [
        { label: "Q1", settled_how: null, settled_in: null, kept_at: null },
      ]);
      yield* sql`
      UPDATE fork_thread_decision_questions
      SET settled_how = 'replaced', settled_in = 'ask-1', kept_at = '2026-01-01T00:00:00.000Z'
    `;
      yield* ForkMigration0014;
      assert.deepEqual(yield* read, [
        {
          label: "Q1",
          settled_how: "replaced",
          settled_in: "ask-1",
          kept_at: "2026-01-01T00:00:00.000Z",
        },
      ]);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect(
  "015 reads every pin at 014 as the person's pin of a message, and running it again keeps an agent's",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      yield* Migrator.make({})({
        table: FORK_MIGRATIONS_TABLE,
        loader: Migrator.fromRecord({
          "1_ThreadDecisions": ForkMigration0001,
          "2_ThreadParked": ForkMigration0002,
          "3_ThreadArtifacts": ForkMigration0003,
          "4_ThreadDecisionCardSync": ForkMigration0004,
          "5_DecisionJudgeCutoff": ForkMigration0005,
          "6_ThreadArtifactTypes": ForkMigration0006,
          "7_ThreadParkedSends": ForkMigration0007,
          "8_ThreadDecisionAgentSettlements": ForkMigration0008,
          "9_ThreadPinnedMessages": ForkMigration0009,
          "10_ThreadDecisionFinderLines": ForkMigration0010,
          "11_ThreadDecisionToolAsks": ForkMigration0011,
          "12_ThreadHandoffRows": ForkMigration0012,
          "13_ThreadArtifactHidden": ForkMigration0013,
          "14_ThreadDecisionStaleQuestions": ForkMigration0014,
        }),
      });
      yield* sql`
        INSERT INTO fork_thread_pinned_messages (thread_id, message_id, pinned_at)
        VALUES ('t', 'm', '2026-01-01T00:00:00.000Z')
      `;
      assert.deepEqual(yield* runForkMigrations(), [
        [15, "ThreadPinnedBy"],
        [16, "PhoneAlerts"],
        [17, "CatchUp"],
      ]);
      const read = sql`SELECT message_id, pinned_by, kind FROM fork_thread_pinned_messages`;
      assert.deepEqual(yield* read, [{ message_id: "m", pinned_by: "user", kind: "message" }]);
      yield* sql`UPDATE fork_thread_pinned_messages SET pinned_by = 'agent', kind = 'sent'`;
      yield* ForkMigration0015;
      assert.deepEqual(yield* read, [{ message_id: "m", pinned_by: "agent", kind: "sent" }]);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("016 creates the phone alerts tables, and running it again keeps their rows", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations();
    yield* runForkMigrations();
    yield* sql`
      INSERT INTO fork_push_subscriptions
        (endpoint, p256dh, auth, session_id, public_key, created_at, updated_at)
      VALUES ('https://fcm.googleapis.com/x', 'p', 'a', 's', 'k', 't', 't')
    `;
    yield* sql`
      INSERT INTO fork_push_alerts (thread_id, alert_key, kind, sent_at) VALUES ('t', 'k', 'answer', 't')
    `;
    yield* ForkMigration0016;
    assert.deepEqual(yield* sql`SELECT endpoint, finished FROM fork_push_subscriptions`, [
      { endpoint: "https://fcm.googleapis.com/x", finished: 0 },
    ]);
    assert.deepEqual(yield* sql`SELECT alert_key FROM fork_push_alerts`, [{ alert_key: "k" }]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect(
  "017 gives existing questions and choices no headline and no recorded time, and running it again keeps the mark",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      yield* runForkMigrations();
      yield* sql`
      INSERT INTO fork_thread_decision_questions
        (thread_id, label, label_number, text, source_message_id, asked_at, state)
      VALUES ('t', 'Q1', 1, 'Q1: Ship?', 'm', 't', 'open')
    `;
      yield* sql`
      INSERT INTO fork_thread_decided_without_asking (thread_id, message_id, ordinal, text, created_at)
      VALUES ('t', 'm', 0, 'Kept it.', 't')
    `;
      yield* sql`INSERT INTO fork_catch_up (id, seen_at, merges_json) VALUES (1, 'seen', '[]')`;
      yield* ForkMigration0017;
      assert.deepEqual(
        yield* sql`SELECT headline, recorded_at AS at FROM fork_thread_decision_questions`,
        [{ headline: null, at: null }],
      );
      assert.deepEqual(
        yield* sql`SELECT headline, recorded_at AS at FROM fork_thread_decided_without_asking`,
        [{ headline: null, at: null }],
      );
      assert.deepEqual(yield* sql`SELECT seen_at AS at, merges_json AS merges FROM fork_catch_up`, [
        { at: "seen", merges: "[]" },
      ]);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("refuses to start on a database a newer official build migrated", () => {
  const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fork-guard-"));
  const dbPath = NodePath.join(tempDir, "state.sqlite");
  const open = () =>
    SqlitePersistence.layerFromPath(dbPath).pipe(Layer.provide(NodeServices.layer));

  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name, created_at)
        VALUES (${upstreamHead + 1}, 'NewerOfficial', CURRENT_TIMESTAMP)
      `;
    }).pipe(Effect.provide(open()));

    const error = yield* Effect.flip(Effect.provide(Effect.void, open()));
    assert.include(String(error), `${upstreamHead + 1}_NewerOfficial`);
    assert.include(String(error), "newer official T3 Code build");
  }).pipe(
    Effect.ensuring(Effect.sync(() => NodeFS.rmSync(tempDir, { recursive: true, force: true }))),
  );
});

it.effect("a start with only the fork's migrations left runs them", () => {
  const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fork-pending-"));
  const dbPath = NodePath.join(tempDir, "state.sqlite");
  const ledger = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return (yield* sql.unsafe<{ readonly name: string }>(
      `SELECT name FROM ${FORK_MIGRATIONS_TABLE} ORDER BY migration_id`,
    )).map((row) => row.name);
  });
  const open = SqlitePersistence.layerFromPath(dbPath).pipe(Layer.provide(NodeServices.layer));

  return Effect.gen(function* () {
    // Upstream's newest build ran here, so its own check finds nothing to migrate.
    yield* runMigrations().pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
    const all = yield* ledger.pipe(Effect.provide(open));
    assert.include(all, "ThreadDecisions");

    // The usual case: a fork release with one more migration of its own.
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql.unsafe(`DELETE FROM ${FORK_MIGRATIONS_TABLE} WHERE name = '${all.at(-1)}'`);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
    assert.deepEqual(yield* ledger.pipe(Effect.provide(open)), all);
  }).pipe(
    Effect.ensuring(Effect.sync(() => NodeFS.rmSync(tempDir, { recursive: true, force: true }))),
  );
});

it.effect("writes when the decision judge took over once: a restart or a re-run keeps it", () => {
  const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fork-judge-cutoff-"));
  const dbPath = NodePath.join(tempDir, "state.sqlite");
  const open = () =>
    SqlitePersistence.layerFromPath(dbPath).pipe(Layer.provide(NodeServices.layer));
  const cutoff = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return (yield* sql<{ readonly judgedFrom: string }>`
      SELECT judged_from AS "judgedFrom" FROM fork_decision_judge_cutoff
    `).map((row) => row.judgedFrom);
  });

  return Effect.gen(function* () {
    yield* TestClock.setTime(Date.UTC(2026, 10, 19, 8, 0));
    const firstStart = DateTime.formatIso(yield* DateTime.now);
    assert.deepEqual(yield* cutoff.pipe(Effect.provide(open())), [firstStart]);

    yield* TestClock.adjust("1 hour");
    const later = yield* Effect.gen(function* () {
      yield* ForkMigration0005;
      return yield* cutoff;
    }).pipe(Effect.provide(open()));
    assert.deepEqual(later, [firstStart]);
  }).pipe(
    Effect.ensuring(Effect.sync(() => NodeFS.rmSync(tempDir, { recursive: true, force: true }))),
  );
});
