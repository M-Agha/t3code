import * as NodeUtil from "node:util";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Tracer from "effect/Tracer";
import * as SqlClient from "effect/sql/SqlClient";

import {
  makeProviderSession,
  makeRun,
  makeThread,
  makeTurnItem,
  runEvent,
  threadCreatedEvent,
  turnItemUpdatedEvent,
} from "../../testkit/PersistenceFixtures.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

// Fork-only: what the usage-limit sweep reads for a thread whose continuation was refused too.

const layerTest = Layer.mergeAll(
  ProjectionStore.layer.pipe(
    Layer.provide(NodeCrypto.layerDigest),
    Layer.provideMerge(SqlitePersistence.layerMemory),
  ),
  SqlitePersistence.layerMemory,
);
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.4",
} satisfies ModelSelection;
const driver = ProviderDriverKind.make("codex");
const providerInstanceId = modelSelection.instanceId;

const traceSqlStatements = () => {
  const statements: Array<string> = [];
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);
      const end = span.end.bind(span);
      span.end = (endTime, exit) => {
        end(endTime, exit);
        const query = span.attributes.get("db.query.text");
        if (typeof query === "string") {
          statements.push(query);
        }
      };
      return span;
    },
  });
  return { statements, tracer };
};

it.layer(layerTest)("a refused continuation's retry time", (it) => {
  const MINUTE = 60_000;
  // A thread stopped by a limit `sourceAgo` minutes ago with a reset `resetIn` minutes from
  // now, then continuations refused with no reset named at each of `refusedAgo`.
  const limitChain = Effect.fn("limitChain")(function* (
    suffix: string,
    resetIn: number,
    refusedAgo: ReadonlyArray<number>,
    sourceAgo = 60,
  ) {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const now = yield* DateTime.now;
    const minutes = (offset: number) =>
      DateTime.makeUnsafe(DateTime.toEpochMillis(now) + offset * MINUTE);
    const threadId = ThreadId.make(`thread:${suffix}`);
    yield* store.apply(
      threadCreatedEvent(
        `event:${suffix}:thread`,
        makeThread(threadId, minutes(-sourceAgo - 1), {
          projectId: ProjectId.make(`project:${suffix}`),
        }),
      ),
    );
    const runIds: Array<RunId> = [];
    const stop = Effect.fn(function* (index: number, ago: number, resetAt: string | null) {
      const runId = RunId.make(`run:${suffix}:${index}`);
      const nodeId = NodeId.make(`node:${suffix}:${index}`);
      const previous = runIds.at(-1);
      runIds.push(runId);
      yield* store.apply(
        runEvent(
          `event:${suffix}:run:${index}`,
          "run.created",
          makeRun(threadId, runId, minutes(-ago), {
            ordinal: index + 1,
            rootNodeId: nodeId,
            userMessageId: MessageId.make(`message:${suffix}:${index}`),
            status: "failed",
            completedAt: minutes(-ago),
            ...(previous && { usageLimitContinuationOfRunId: previous }),
          }),
          minutes(-ago),
        ),
      );
      yield* store.apply(
        turnItemUpdatedEvent(
          `event:${suffix}:error:${index}`,
          makeTurnItem(threadId, TurnItemId.make(`error:${suffix}:${index}`), minutes(-ago), {
            type: "error",
            runId,
            nodeId,
            ordinal: 1,
            status: "failed",
            title: "Usage limit reached",
            failure: {
              class: "usage_limit",
              message: "Plan limit reached.",
              resetAt,
              code: "usageLimitExceeded",
              retryable: null,
            },
          }),
          minutes(-ago),
        ),
      );
    });
    yield* stop(0, sourceAgo, DateTime.formatIso(minutes(resetIn)));
    for (const [index, ago] of refusedAgo.entries()) yield* stop(index + 1, ago, null);
    const setSourceReset = (resetMinutes: number) =>
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        sql`UPDATE orchestration_v2_projection_turn_items
          SET payload_json = json_set(payload_json, '$.failure.resetAt', ${DateTime.formatIso(minutes(resetMinutes))})
          WHERE turn_item_id = ${TurnItemId.make(`error:${suffix}:0`)}`.pipe(Effect.orDie),
      );
    // A source run whose payload no longer decodes, and back.
    const breakSource = (broken: boolean) =>
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        sql`UPDATE orchestration_v2_projection_runs
          SET payload_json = json_set(payload_json, '$.ordinal', ${broken ? "not a number" : 1})
          WHERE run_id = ${runIds[0]!}`.pipe(Effect.orDie),
      );
    const candidate = Effect.gen(function* () {
      const rows = yield* store.getLimitRecoveryCandidates({
        now,
        autoResume: true,
        snooze: false,
      });
      return rows.find((row) => row.id === threadId);
    });
    return { threadId, candidate, setSourceReset, breakSource, stop, minutes };
  });

  it.effect("is read once per run, and again when a later run is refused", () =>
    Effect.gen(function* () {
      const chain = yield* limitChain("read-once", 60, [30]);
      const first = yield* chain.candidate;
      assert.equal(first?.usageLimitResetAt, DateTime.formatIso(chain.minutes(60)));
      // A new read would see the later reset; the run's answer stands.
      yield* chain.setSourceReset(120);
      assert.equal(
        (yield* chain.candidate)?.usageLimitResetAt,
        DateTime.formatIso(chain.minutes(60)),
      );
      yield* chain.stop(2, 10, null);
      assert.equal(
        (yield* chain.candidate)?.usageLimitResetAt,
        DateTime.formatIso(chain.minutes(120)),
      );
    }),
  );

  it.effect("leaves out a thread whose recovery gave up, and does not read it again", () =>
    Effect.gen(function* () {
      // The reset passed 50 minutes ago; four refusals after it spend every retry.
      const chain = yield* limitChain("gave-up", -50, [40, 30, 20, 10]);
      assert.isUndefined(yield* chain.candidate);
      yield* chain.setSourceReset(60);
      assert.isUndefined(yield* chain.candidate);
    }),
  );

  it.effect(
    "reads only the history's failed errors, so nothing else there leaves the thread out",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const chain = yield* limitChain("other-items", 60, [30]);
        for (const [name, type, status] of [
          ["words", "reasoning", "failed"],
          ["settled", "error", "completed"],
        ] as const) {
          const itemId = TurnItemId.make(`item:other-items:${name}`);
          yield* store.apply(
            turnItemUpdatedEvent(
              `event:other-items:${name}`,
              makeTurnItem(chain.threadId, itemId, chain.minutes(-50), {
                type: "reasoning",
                text: name,
                streaming: false,
              }),
              chain.minutes(-50),
            ),
          );
          // One this build cannot decode.
          yield* sql`UPDATE orchestration_v2_projection_turn_items
          SET type = ${type}, status = ${status}, payload_json = '{}'
          WHERE turn_item_id = ${itemId}`;
        }
        assert.isDefined(yield* chain.candidate);
      }),
  );

  it.effect("each option of a read counts: the thread, a snooze, a resume still pending", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const armed = yield* limitChain("armed", 60, []);
      const beside = yield* limitChain("beside-armed", 60, []);
      const now = yield* DateTime.now;
      const none = { now, autoResume: false, snooze: false };
      const read = (options: Parameters<typeof store.getLimitRecoveryCandidates>[0]) =>
        store
          .getLimitRecoveryCandidates(options)
          .pipe(Effect.map((rows) => rows.map((row) => row.id)));

      assert.notInclude(yield* read(none), beside.threadId);
      assert.include(yield* read({ ...none, snooze: true }), beside.threadId);
      assert.deepEqual(yield* read({ ...none, snooze: true, threadId: beside.threadId }), [
        beside.threadId,
      ]);

      const limitRecovery = {
        runId: "run:armed:0",
        resetAt: DateTime.formatIso(armed.minutes(60)),
        autoResume: true,
      };
      yield* sql`UPDATE orchestration_v2_projection_threads
        SET payload_json = json_set(payload_json, '$.limitRecovery', json(${JSON.stringify(limitRecovery)}))
        WHERE thread_id = ${armed.threadId}`;
      assert.notInclude(yield* read({ ...none, autoResume: true }), armed.threadId);
      assert.include(yield* read({ ...none, includePendingResumes: true }), armed.threadId);
    }),
  );

  it.effect("names the folder a resume runs in: the thread's checkout, else its project's", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const chain = yield* limitChain("folder", 60, []);
      const cwd = Effect.map(chain.candidate, (row) => row?.cwd);
      assert.isNull(yield* cwd);
      yield* sql`
        INSERT INTO projection_projects
          (project_id, title, workspace_root, scripts_json, created_at, updated_at)
        VALUES ('project:folder', 'Folder', '/project', '[]', '2026-01-01', '2026-01-01')
      `;
      assert.equal(yield* cwd, "/project");
      yield* sql`
        UPDATE orchestration_v2_projection_threads
        SET payload_json = json_set(payload_json, '$.worktreePath', '/checkout')
        WHERE thread_id = 'thread:folder'
      `;
      assert.equal(yield* cwd, "/checkout");
      yield* sql`
        UPDATE orchestration_v2_projection_threads
        SET payload_json = json_set(payload_json, '$.worktreePath', NULL)
        WHERE thread_id = 'thread:folder'
      `;
      yield* sql`UPDATE projection_projects SET deleted_at = '2026-01-02' WHERE project_id = 'project:folder'`;
      assert.isNull(yield* cwd);
    }),
  );

  it.effect("two sweeps over one unreadable history log one line", () =>
    Effect.gen(function* () {
      const broken = yield* limitChain("logged-once", 60, [30]);
      yield* broken.breakSource(true);
      const lines: Array<string> = [];
      const logger = Logger.make(({ message }) => {
        const text = NodeUtil.inspect(message, { depth: null });
        if (text.includes("history-unreadable")) lines.push(text);
      });
      yield* Effect.provide(
        Effect.andThen(broken.candidate, broken.candidate),
        Logger.layer([logger], { mergeWithExisting: false }),
      );
      assert.lengthOf(lines, 1);
    }),
  );

  it.effect("a history that does not decode leaves out only its thread, until it reads", () =>
    Effect.gen(function* () {
      const broken = yield* limitChain("unreadable", 60, [30]);
      const beside = yield* limitChain("beside", 60, [30]);
      yield* broken.breakSource(true);
      assert.isUndefined(yield* broken.candidate);
      assert.isDefined(yield* beside.candidate);
      yield* broken.breakSource(false);
      assert.isDefined(yield* broken.candidate);
    }),
  );

  it.effect(
    "a thread row or failure item that does not decode leaves out only its thread, logged once",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const store = yield* ProjectionStore.ProjectionStoreV2;
        const badThread = yield* limitChain("bad-thread", 60, []);
        const badItem = yield* limitChain("bad-item", 60, []);
        const notJson = yield* limitChain("not-json", 60, []);
        const beside = yield* limitChain("beside-bad", 60, []);
        // Rows this build cannot decode, and back, so later reads of the shared database decode.
        const itemId = TurnItemId.make("error:bad-item:0");
        const threadPayload = (threadId: string) =>
          sql<{ readonly payload_json: string }>`SELECT payload_json
            FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}`.pipe(
            Effect.map(([row]) => row!.payload_json),
          );
        const [thread, malformed] = [
          yield* threadPayload(badThread.threadId),
          yield* threadPayload(notJson.threadId),
        ];
        const [item] = yield* sql<{ readonly payload_json: string }>`SELECT payload_json
        FROM orchestration_v2_projection_turn_items WHERE turn_item_id = ${itemId}`;
        const breakThread = (broken: boolean) =>
          sql`UPDATE orchestration_v2_projection_threads
            SET payload_json = ${
              broken
                ? sql`json_set(payload_json, '$.settledOverride', 'from-a-newer-build')`
                : thread
            }
            WHERE thread_id = ${badThread.threadId}`;
        const damage = (broken: boolean) =>
          Effect.all([
            breakThread(broken),
            sql`UPDATE orchestration_v2_projection_turn_items
            SET payload_json = ${
              broken ? sql`json_set(payload_json, '$.ordinal', 'not a number')` : item!.payload_json
            }
            WHERE turn_item_id = ${itemId}`,
            // Not JSON at all, which json_extract in the query itself would raise on.
            sql`UPDATE orchestration_v2_projection_threads
            SET payload_json = ${broken ? "{not json" : malformed}
            WHERE thread_id = ${notJson.threadId}`,
          ]);
        const lines: Array<string> = [];
        const logger = Logger.make(({ message }) => {
          const text = NodeUtil.inspect(message, { depth: null });
          if (text.includes("unreadable thread")) lines.push(text);
        });
        yield* Effect.provide(
          Effect.gen(function* () {
            yield* damage(true);
            const sweep = Effect.all([
              badThread.candidate,
              badItem.candidate,
              notJson.candidate,
              beside.candidate,
            ]);
            const first = yield* sweep;
            // A read of one other thread finds nothing damaged, and clears none of it.
            yield* store.getLimitRecoveryCandidates({
              now: yield* DateTime.now,
              autoResume: true,
              snooze: false,
              threadId: beside.threadId,
            });
            for (const [thread, item, malformedThread, other] of [first, yield* sweep]) {
              assert.isUndefined(thread);
              assert.isUndefined(item);
              assert.isUndefined(malformedThread);
              assert.isDefined(other);
            }
            assert.lengthOf(lines, 3);
            for (const threadId of [badThread.threadId, badItem.threadId, notJson.threadId])
              assert.isTrue(lines.some((line) => line.includes(threadId)));
            yield* damage(false);
            assert.isDefined(yield* badThread.candidate);
            assert.isDefined(yield* badItem.candidate);
            assert.isDefined(yield* notJson.candidate);
            // A thread that read again and breaks again is logged again, once.
            yield* breakThread(true);
            yield* badThread.candidate;
            yield* badThread.candidate;
            assert.lengthOf(lines, 4);
            yield* breakThread(false);
          }),
          Logger.layer([logger], { mergeWithExisting: false }),
        );
      }),
  );

  it.effect("a damaged earlier run leaves out only its thread, logged once, until it reads", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const damaged = yield* limitChain("damaged-run", 60, []);
      const beside = yield* limitChain("beside-damaged", 60, []);
      const earlier = RunId.make("run:damaged-run:earlier");
      yield* (yield* ProjectionStore.ProjectionStoreV2).apply(
        runEvent(
          "event:damaged-run:earlier",
          "run.created",
          makeRun(damaged.threadId, earlier, damaged.minutes(-90), {
            ordinal: 2,
            status: "completed",
            completedAt: damaged.minutes(-80),
          }),
          damaged.minutes(-90),
        ),
      );
      const [row] = yield* sql<{ readonly payload_json: string }>`SELECT payload_json
        FROM orchestration_v2_projection_runs WHERE run_id = ${earlier}`;
      const store = (payload: string) =>
        sql`UPDATE orchestration_v2_projection_runs SET payload_json = ${payload}
          WHERE run_id = ${earlier}`;
      const lines: Array<string> = [];
      const logger = Logger.make(({ message }) => {
        const text = NodeUtil.inspect(message, { depth: null });
        if (text.includes("damaged thread history")) lines.push(text);
      });
      assert.isDefined(yield* damaged.candidate);
      yield* store("{");
      yield* Effect.provide(
        Effect.gen(function* () {
          assert.isUndefined(yield* damaged.candidate);
          assert.isUndefined(yield* damaged.candidate);
          assert.isDefined(yield* beside.candidate);
        }),
        Logger.layer([logger], { mergeWithExisting: false }),
      );
      assert.lengthOf(lines, 1);
      yield* store(row!.payload_json);
      assert.isDefined(yield* damaged.candidate);
      // The query reads a cancelled run's payload unguarded: SQLite takes none that is not JSON.
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'cancelled'
        WHERE run_id = ${earlier}`;
      const refused = yield* Effect.flip(store("{"));
      assert.include(NodeUtil.inspect(refused, { depth: null }), "malformed JSON");
      assert.isDefined(yield* damaged.candidate);
    }),
  );

  it.effect("a parent whose row is not JSON leaves its subagent a candidate, and the others", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const parent = yield* limitChain("damaged-parent", 60, []);
      const child = yield* limitChain("child-of-damaged", 60, []);
      const beside = yield* limitChain("beside-parent", 60, []);
      yield* sql`UPDATE orchestration_v2_projection_threads
        SET payload_json = json_set(payload_json, '$.lineage.relationshipToParent', 'subagent',
          '$.lineage.parentThreadId', ${parent.threadId})
        WHERE thread_id = ${child.threadId}`;
      const [row] = yield* sql<{ readonly payload_json: string }>`SELECT payload_json
        FROM orchestration_v2_projection_threads WHERE thread_id = ${parent.threadId}`;
      const store = (payload: string) =>
        sql`UPDATE orchestration_v2_projection_threads SET payload_json = ${payload}
          WHERE thread_id = ${parent.threadId}`;
      yield* store("{");
      assert.isDefined(yield* child.candidate);
      assert.isDefined(yield* beside.candidate);
      yield* store(row!.payload_json);
    }),
  );

  it.effect("a provider session whose payload is not JSON leaves its thread a candidate", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      const chain = yield* limitChain("bad-session", 60, []);
      const sessionId = ProviderSessionId.make("session:bad-session");
      yield* store.apply({
        id: EventId.make("event:bad-session:bind"),
        type: "provider-session.attached",
        threadId: chain.threadId,
        driver,
        providerInstanceId,
        occurredAt: now,
        payload: makeProviderSession(sessionId, now, { lastError: "Plan limit reached." }),
      });
      const [row] = yield* sql<{ readonly payload_json: string }>`SELECT payload_json
        FROM orchestration_v2_projection_provider_sessions WHERE provider_session_id = ${sessionId}`;
      assert.equal((yield* chain.candidate)?.lastErrorClass, "usage_limit");
      yield* sql`UPDATE orchestration_v2_projection_provider_sessions SET payload_json = '{not json'
        WHERE provider_session_id = ${sessionId}`;
      assert.equal((yield* chain.candidate)?.lastErrorClass, "usage_limit");
      yield* sql`UPDATE orchestration_v2_projection_provider_sessions SET payload_json = ${row!.payload_json}
        WHERE provider_session_id = ${sessionId}`;
    }),
  );

  it.effect("reads the threads through their key, with no co-routine or materialized copy", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const chain = yield* limitChain("plan", 60, []);
      // The sweep, and one thread's read.
      for (const threadId of [undefined, chain.threadId]) {
        const trace = traceSqlStatements();
        yield* store
          .getLimitRecoveryCandidates({
            now: yield* DateTime.now,
            autoResume: true,
            snooze: false,
            ...(threadId === undefined ? {} : { threadId }),
          })
          .pipe(Effect.withTracer(trace.tracer));
        const query = trace.statements.find((statement) =>
          statement.includes("FROM orchestration_v2_projection_threads\n"),
        );
        assert.isDefined(query);
        const plan = (yield* sql.unsafe<{ readonly detail: string }>(`EXPLAIN QUERY PLAN ${query}`))
          .map((row) => row.detail)
          .join("\n");
        assert.notInclude(plan, "CO-ROUTINE");
        assert.notInclude(plan, "MATERIALIZE");
        assert.notMatch(plan, /SCAN orchestration_v2_projection_threads\b/);
        assert.match(
          plan,
          /SEARCH orchestration_v2_projection_threads USING INDEX \S+ \(thread_id=\?\)/,
        );
        assert.include(
          plan,
          "SEARCH latest USING INDEX orchestration_v2_projection_runs_last_executed_idx (thread_id=?)",
        );
      }
    }),
  );
});

// The fork runs forkLimitRecoveryCandidates.ts in its place, so git merges upstream's edits to this
// one without a word. When this fails: carry upstream's change over there, then take the new hash.
it.effect("upstream's candidates query is the one the fork's copy was made from", () =>
  Effect.gen(function* () {
    const files = yield* FileSystem.FileSystem;
    const crypto = yield* Digest.Digest;
    const text = yield* files.readFileString(`${import.meta.dirname}/ProjectionStore.ts`);
    const copied = [
      // The thread's fields it decodes: `CandidateThread` in the copy.
      ["\nconst LimitRecoveryThread = ", "\nconst decodeLimitRecoveryThread = "],
      ["\n    const mayBeExplicitResume = sql`", "\n    const getLimitRecoveryWakeAt = "],
    ].map(([start, end]) => {
      const from = text.indexOf(start!);
      const to = text.indexOf(end!);
      assert.isAbove(from, 0);
      assert.isAbove(to, from);
      return text.slice(from, to);
    });
    const hash = yield* crypto.digest(Digest.sha256, new TextEncoder().encode(copied.join("")));
    assert.strictEqual(Hex.encode(hash).slice(0, 16), "383e9ffa2dbfda19");
  }).pipe(Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layerDigest))),
);
