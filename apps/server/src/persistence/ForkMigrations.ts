import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

import {
  BUILD_MIGRATION_HEAD,
  checkMigrations as checkUpstreamMigrations,
  migrationManifest,
  runMigrations as runUpstreamMigrations,
} from "./Migrations.ts";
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

// Fork-only schema, kept out of effect_sql_migrations: the Migrator skips every id up to the highest
// recorded, so a fork id there would make an official build skip its own migration with that id.
export const FORK_MIGRATIONS_TABLE = "fork_sql_migrations";

const forkMigrationEntries = [
  [1, "ThreadDecisions", ForkMigration0001],
  [2, "ThreadParked", ForkMigration0002],
  [3, "ThreadArtifacts", ForkMigration0003],
  [4, "ThreadDecisionCardSync", ForkMigration0004],
  [5, "DecisionJudgeCutoff", ForkMigration0005],
  [6, "ThreadArtifactTypes", ForkMigration0006],
  [7, "ThreadParkedSends", ForkMigration0007],
  [8, "ThreadDecisionAgentSettlements", ForkMigration0008],
  [9, "ThreadPinnedMessages", ForkMigration0009],
  [10, "ThreadDecisionFinderLines", ForkMigration0010],
  [11, "ThreadDecisionToolAsks", ForkMigration0011],
  [12, "ThreadHandoffRows", ForkMigration0012],
  [13, "ThreadArtifactHidden", ForkMigration0013],
  [14, "ThreadDecisionStaleQuestions", ForkMigration0014],
  [15, "ThreadPinnedBy", ForkMigration0015],
  [16, "PhoneAlerts", ForkMigration0016],
  [17, "CatchUp", ForkMigration0017],
] as const;

const UPSTREAM_MIGRATION_HEAD = Math.max(...migrationManifest.map(([id]) => id));

const FORK_MIGRATION_HEAD = Math.max(...forkMigrationEntries.map(([id]) => id));

const hasPendingForkMigrations = Effect.fn("hasPendingForkMigrations")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const ledger = yield* sql`
    SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ${FORK_MIGRATIONS_TABLE}
  `;
  if (ledger.length === 0) return true;
  const [latest] = yield* sql<{ readonly id: number | null }>`
    SELECT MAX(migration_id) AS id FROM ${sql(FORK_MIGRATIONS_TABLE)}
  `;
  return (latest?.id ?? 0) < FORK_MIGRATION_HEAD;
});

export const runForkMigrations = Effect.fn("runForkMigrations")(function* () {
  return yield* Migrator.make({})({
    table: FORK_MIGRATIONS_TABLE,
    loader: Migrator.fromRecord(
      Object.fromEntries(
        forkMigrationEntries.map(([id, name, migration]) => [`${id}_${name}`, migration]),
      ),
    ),
  });
});

/** Refuses a database an official build newer than this fork has migrated; its schema is unknown here. */
const assertDatabaseNotAheadOfFork = Effect.fn("assertDatabaseNotAheadOfFork")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const ledger = yield* sql`
    SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
  `;
  if (ledger.length === 0) return;
  const ahead = yield* sql<{ readonly migration_id: number; readonly name: string }>`
    SELECT migration_id, name FROM effect_sql_migrations
    WHERE migration_id > ${UPSTREAM_MIGRATION_HEAD}
    ORDER BY migration_id
  `;
  if (ahead.length === 0) return;
  return yield* new Migrator.MigrationError({
    kind: "BadState",
    message: `This database was migrated by a newer official T3 Code build (${ahead.map((row) => `${row.migration_id}_${row.name}`).join(", ")}), past this fork's last known migration ${UPSTREAM_MIGRATION_HEAD}. The fork will not run on a schema it does not know. Rebase the fork onto that release, or keep using the official build on this database.`,
  });
});

/** What Sqlite.ts runs to migrate: upstream's migrations, then the fork's. */
export const runMigrations = () =>
  runUpstreamMigrations().pipe(Effect.andThen(runForkMigrations()));

/**
 * What Sqlite.ts checks before it migrates. It migrates only when `latest` is behind the build, so a
 * database with only fork migrations left reports one behind; upstream's runner reads the ledger itself.
 */
export const checkMigrations = Effect.fn("checkForkMigrations")(function* () {
  yield* assertDatabaseNotAheadOfFork();
  const checked = yield* checkUpstreamMigrations();
  return checked.latest >= BUILD_MIGRATION_HEAD && (yield* hasPendingForkMigrations())
    ? { ...checked, latest: BUILD_MIGRATION_HEAD - 1 }
    : checked;
});
