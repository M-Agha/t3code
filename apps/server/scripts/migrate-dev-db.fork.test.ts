// Fork-only (FORK.md, "Phone alerts"): what a trial's copy of the database leaves behind.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { runForkMigrations } from "../src/persistence/ForkMigrations.ts";
import { runMigrations } from "../src/persistence/Migrations.ts";
import { dropResumableFamilies, runMigrateDevDb } from "./migrate-dev-db.ts";

const inDatabase = <A, E>(filename: string, effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  effect.pipe(Effect.provide(NodeSqliteClient.layer({ filename })));

/** A T3 home whose database has one phone that takes alerts, and one mark of the catch-up page. */
const makeSource = Effect.fn("makeSource")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "migrate-dev-db-push-" });
  const source = path.join(home, "statev2.sqlite");
  yield* inDatabase(
    source,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      yield* runForkMigrations();
      yield* sql`INSERT INTO fork_push_subscriptions
        (endpoint, p256dh, auth, session_id, public_key, created_at, updated_at)
        VALUES ('https://push.example/phone', 'key', 'auth', 'session', 'public', '2026-08-01', '2026-08-01')`;
      yield* sql`INSERT INTO fork_catch_up (id, seen_at) VALUES (1, '2026-08-01')`;
    }),
  );
  return { home, source };
});
const rowsIn = (filename: string) =>
  inDatabase(
    filename,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [rows] = yield* sql<{ phones: number; marks: number }>`SELECT
        (SELECT COUNT(*) FROM fork_push_subscriptions) AS phones,
        (SELECT COUNT(*) FROM fork_catch_up) AS marks`;
      return { ...rows };
    }),
  );

it.layer(Layer.merge(NodeServices.layer, NodeCrypto.layerDigest))("a trial's database", (it) => {
  it.effect("has no phone's push address, and the fork's other rows", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { home, source } = yield* makeSource();
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "migrate-dev-db-trial-" });
      const { databasePath } = yield* runMigrateDevDb(
        { baseDir, source, projects: 5, threadsPerProject: 2 },
        { sharedHome: home },
      );
      assert.deepStrictEqual(yield* rowsIn(databasePath), { phones: 0, marks: 1 });
      assert.deepStrictEqual(yield* rowsIn(source), { phones: 1, marks: 1 }, "the source keeps it");
    }),
  );

  it.effect("loses it in place too, with no thread that a server would resume", () =>
    Effect.gen(function* () {
      const { home, source } = yield* makeSource();
      assert.equal(yield* dropResumableFamilies(source, { sharedHome: home }), 0);
      assert.deepStrictEqual(yield* rowsIn(source), { phones: 0, marks: 1 });
    }),
  );
});
