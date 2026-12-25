import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import { runForkMigrations } from "../persistence/ForkMigrations.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as PhoneAlertsStore from "./PhoneAlertsStore.ts";

const ROUNDS = 40;
const AT = "2026-12-24T12:00:00.000Z";
const LATER = "2026-12-24T12:00:10.000Z";

/** The store on a file database behind the writer worker, as the server opens it. */
const onFileDatabase = <A, E>(
  body: Effect.Effect<A, E, PhoneAlertsStore.PhoneAlertsStore | SqlClient.SqlClient>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-phone-alerts-store-" });
    const filename = path.join(directory, "state.sqlite");
    return yield* Effect.gen(function* () {
      yield* runMigrations();
      yield* runForkMigrations();
      return yield* body.pipe(Effect.provide(PhoneAlertsStore.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename, writerWorker: true })));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("records two racing decisions' keys all to one of them, never split", () =>
  onFileDatabase(
    Effect.gen(function* () {
      const store = yield* PhoneAlertsStore.PhoneAlertsStore;
      for (let round = 0; round < ROUNDS; round += 1) {
        const threadId = ThreadId.make(`thread-${round}`);
        const record = (keys: ReadonlyArray<string>) =>
          store.record({ threadId, keys, kind: "question", at: AT });
        // Opposite orders: without one transaction each, each wins its first key.
        const [first, second] = yield* Effect.all(
          [record(["q:2", "q:3"]), record(["q:3", "q:2"])],
          {
            concurrency: "unbounded",
          },
        );
        assert.deepStrictEqual(
          [first.length, second.length].sort(),
          [0, 2],
          `round ${round}: ${first} / ${second}`,
        );
      }
    }),
  ),
);

it.effect("never shows a seen key as neither held nor recorded to a read beside it", () =>
  onFileDatabase(
    Effect.gen(function* () {
      const store = yield* PhoneAlertsStore.PhoneAlertsStore;
      const sql = yield* SqlClient.SqlClient;
      const lost: Array<number> = [];
      for (let round = 0; round < ROUNDS; round += 1) {
        const threadId = ThreadId.make(`thread-${round}`);
        yield* store.hold({
          threadId,
          sourceId: threadId,
          keys: ["req:1"],
          kind: "answer",
          at: AT,
        });
        // One statement, so the read itself sees one moment.
        const missing = sql<{ readonly n: number }>`
          SELECT COUNT(*) AS n
          WHERE NOT EXISTS (SELECT 1 FROM fork_push_held WHERE thread_id = ${threadId})
            AND NOT EXISTS (SELECT 1 FROM fork_push_alerts WHERE thread_id = ${threadId})
        `.pipe(Effect.map((rows) => rows[0]?.n ?? 0));
        const [, reads] = yield* Effect.all(
          [
            store.seen({ threadId, before: LATER, at: LATER }),
            Effect.forEach(Array.from({ length: 6 }), () => missing),
          ],
          { concurrency: "unbounded" },
        );
        if (reads.some((n) => n > 0)) lost.push(round);
      }
      assert.deepStrictEqual(lost, []);
    }),
  ),
);

it.effect("ends only the held rows a release read: a key held meanwhile keeps its row", () =>
  onFileDatabase(
    Effect.gen(function* () {
      const store = yield* PhoneAlertsStore.PhoneAlertsStore;
      const threadId = ThreadId.make("thread-a");
      yield* store.hold({ threadId, sourceId: threadId, keys: ["req:1"], kind: "answer", at: AT });
      const read = yield* store.heldRows(threadId);
      yield* store.hold({
        threadId,
        sourceId: threadId,
        keys: ["q:2"],
        kind: "question",
        at: LATER,
      });
      yield* store.decide({
        threadId,
        record: [{ key: "req:1", kind: "answer" }],
        release: read.map((row) => row.key),
        at: LATER,
      });
      assert.deepStrictEqual(
        (yield* store.heldRows(threadId)).map((row) => row.key),
        ["q:2"],
      );
      assert.deepStrictEqual([...(yield* store.recorded(threadId, ["req:1", "q:2"]))], ["req:1"]);
    }),
  ),
);

it.effect("gives a release only the keys it recorded first: an alert going out has its own", () =>
  onFileDatabase(
    Effect.gen(function* () {
      const store = yield* PhoneAlertsStore.PhoneAlertsStore;
      const threadId = ThreadId.make("thread-a");
      yield* store.record({ threadId, keys: ["req:1"], kind: "answer", at: AT });
      const fresh = yield* store.decide({
        threadId,
        record: [
          { key: "req:1", kind: "answer" },
          { key: "q:2", kind: "question" },
        ],
        release: [],
        at: LATER,
      });
      assert.deepStrictEqual([...fresh], ["q:2"]);
    }),
  ),
);

it.effect("lists held threads by their first hold, which a later key does not move", () =>
  onFileDatabase(
    Effect.gen(function* () {
      const store = yield* PhoneAlertsStore.PhoneAlertsStore;
      const [a, b] = [ThreadId.make("thread-a"), ThreadId.make("thread-b")];
      yield* store.hold({ threadId: b, sourceId: b, keys: ["req:1"], kind: "answer", at: AT });
      yield* store.hold({ threadId: a, sourceId: a, keys: ["req:2"], kind: "answer", at: LATER });
      yield* store.hold({ threadId: b, sourceId: b, keys: ["q:3"], kind: "question", at: LATER });
      assert.deepStrictEqual(yield* store.heldThreads, [b, a]);
    }),
  ),
);
