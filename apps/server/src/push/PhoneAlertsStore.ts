import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

// Fork-only (FORK.md, "Phone alerts"): the queries behind phone alerts, on fork migration 016's
// tables, plus two reads of upstream's (auth sessions, a run's request time), never a write to them.

export interface PushSubscriptionRow {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly sessionId: string;
  /** The server key the browser subscribed with. */
  readonly publicKey: string;
  readonly finished: boolean;
  readonly createdAt: string;
}

/** A device that has not sent its subscription for this long is dropped. */
export const SUBSCRIPTION_MAX_IDLE_MS = 30 * 24 * 60 * 60_000;

type Sql<A> = Effect.Effect<A, SqlError.SqlError>;

export class PhoneAlertsStore extends Context.Service<
  PhoneAlertsStore,
  {
    /** Adds or refreshes one browser's subscription; a refresh keeps when the device turned alerts on. */
    readonly upsert: (
      row: Omit<PushSubscriptionRow, "createdAt"> & { readonly now: string },
    ) => Sql<void>;
    readonly remove: (endpoint: string) => Sql<void>;
    /** Removes the subscription only if that session sent it; false when it did not. */
    readonly removeOwn: (endpoint: string, sessionId: string) => Sql<boolean>;
    /**
     * Every subscription but the caller's own (its endpoint, sent by its session): counted, and
     * deleted when `apply`. With no endpoint of its own, every subscription.
     */
    readonly others: (input: {
      readonly endpoint: string | null;
      readonly sessionId: string;
      readonly apply: boolean;
    }) => Sql<number>;
    /** Drops the rows made with another server key: the push service refuses them. */
    readonly removeOtherKeys: (publicKey: string) => Sql<void>;
    readonly get: (endpoint: string) => Sql<PushSubscriptionRow | undefined>;
    readonly count: Sql<number>;
    /**
     * Deletes the subscriptions whose auth session was revoked (a device removed in Settings, or
     * by `t3 auth session revoke`, expired first or not) or is gone, and those not sent again for
     * 30 days; returns those left. A session that merely ran out keeps its row.
     */
    readonly live: (idleBefore: string) => Sql<ReadonlyArray<PushSubscriptionRow>>;
    /** Records a thread's alert keys; returns the ones that were not recorded before. */
    readonly record: (input: {
      readonly threadId: ThreadId;
      readonly keys: ReadonlyArray<string>;
      readonly kind: string;
      readonly at: string;
    }) => Sql<ReadonlyArray<string>>;
    /** Holds keys while a device is in use; a key already held keeps its first time. */
    readonly hold: (input: {
      readonly threadId: ThreadId;
      readonly sourceId: ThreadId;
      readonly keys: ReadonlyArray<string>;
      readonly kind: string;
      readonly at: string;
    }) => Sql<void>;
    /** Every held thread, the one held first first. */
    readonly heldThreads: Sql<ReadonlyArray<ThreadId>>;
    /** A thread's held rows: what one release of it reads, decides and ends. */
    readonly heldRows: (
      threadId: ThreadId,
    ) => Sql<ReadonlyArray<{ readonly key: string; readonly sourceId: ThreadId }>>;
    /**
     * A release's one transaction: records these keys and deletes these held rows (the ones it
     * read). A key held meanwhile keeps its row. Returns the keys it recorded first.
     */
    readonly decide: (input: {
      readonly threadId: ThreadId;
      readonly record: ReadonlyArray<{ readonly key: string; readonly kind: string }>;
      readonly release: ReadonlyArray<string>;
      readonly at: string;
    }) => Sql<ReadonlySet<string>>;
    /**
     * The owner saw the thread at `before`: its keys held until then are recorded, and no longer
     * held, in one transaction. Returns how many.
     */
    readonly seen: (input: {
      readonly threadId: ThreadId;
      readonly before: string;
      readonly at: string;
    }) => Sql<number>;
    /** The keys among these already recorded for the thread. */
    readonly recorded: (
      threadId: ThreadId,
      keys: ReadonlyArray<string>,
    ) => Sql<ReadonlySet<string>>;
    readonly pruneAlerts: (before: string) => Sql<void>;
    /** When the run was asked for: a question asked since then is this run's. */
    readonly runRequestedAt: (runId: RunId) => Sql<string | undefined>;
  }
>()("t3/push/PhoneAlertsStore") {}

interface SubscriptionSqlRow {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly sessionId: string;
  readonly publicKey: string;
  readonly finished: number;
  readonly createdAt: string;
}

const toRow = (row: SubscriptionSqlRow): PushSubscriptionRow => ({
  ...row,
  finished: row.finished === 1,
});

const subscriptionColumns = `endpoint, p256dh, auth, session_id AS "sessionId", public_key AS "publicKey", finished, created_at AS "createdAt"`;

export const layer = Layer.effect(
  PhoneAlertsStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return PhoneAlertsStore.of({
      upsert: Effect.fn("PhoneAlertsStore.upsert")(function* (row) {
        yield* sql`
          INSERT INTO fork_push_subscriptions
            (endpoint, p256dh, auth, session_id, public_key, finished, created_at, updated_at)
          VALUES (${row.endpoint}, ${row.p256dh}, ${row.auth}, ${row.sessionId}, ${row.publicKey},
            ${row.finished ? 1 : 0}, ${row.now}, ${row.now})
          ON CONFLICT (endpoint) DO UPDATE SET
            p256dh = excluded.p256dh, auth = excluded.auth, session_id = excluded.session_id,
            public_key = excluded.public_key, finished = excluded.finished,
            updated_at = excluded.updated_at
        `;
      }),
      remove: Effect.fn("PhoneAlertsStore.remove")(function* (endpoint) {
        yield* sql`DELETE FROM fork_push_subscriptions WHERE endpoint = ${endpoint}`;
      }),
      removeOwn: Effect.fn("PhoneAlertsStore.removeOwn")(function* (endpoint, sessionId) {
        const rows = yield* sql`
          DELETE FROM fork_push_subscriptions
          WHERE endpoint = ${endpoint} AND session_id = ${sessionId}
          RETURNING endpoint
        `;
        return rows.length > 0;
      }),
      others: Effect.fn("PhoneAlertsStore.others")(function* (input) {
        const own = input.endpoint ?? "";
        const rows = input.apply
          ? yield* sql`
              DELETE FROM fork_push_subscriptions
              WHERE NOT (endpoint = ${own} AND session_id = ${input.sessionId})
              RETURNING endpoint
            `
          : yield* sql`
              SELECT endpoint FROM fork_push_subscriptions
              WHERE NOT (endpoint = ${own} AND session_id = ${input.sessionId})
            `;
        return rows.length;
      }),
      removeOtherKeys: Effect.fn("PhoneAlertsStore.removeOtherKeys")(function* (publicKey) {
        yield* sql`DELETE FROM fork_push_subscriptions WHERE public_key <> ${publicKey}`;
      }),
      get: Effect.fn("PhoneAlertsStore.get")(function* (endpoint) {
        const rows = yield* sql<SubscriptionSqlRow>`
          SELECT ${sql.literal(subscriptionColumns)} FROM fork_push_subscriptions
          WHERE endpoint = ${endpoint}
        `;
        return rows[0] === undefined ? undefined : toRow(rows[0]);
      }),
      count: sql<{ readonly n: number }>`SELECT COUNT(*) AS n FROM fork_push_subscriptions`.pipe(
        Effect.map((rows) => rows[0]?.n ?? 0),
      ),
      live: Effect.fn("PhoneAlertsStore.live")(function* (idleBefore) {
        const rows = yield* sql.withTransaction(
          sql`
            DELETE FROM fork_push_subscriptions
            WHERE updated_at < ${idleBefore}
              OR NOT EXISTS (
                SELECT 1 FROM auth_sessions
                WHERE auth_sessions.session_id = fork_push_subscriptions.session_id
                  AND auth_sessions.revoked_at IS NULL
              )
          `.pipe(
            Effect.andThen(
              sql<SubscriptionSqlRow>`
                SELECT ${sql.literal(subscriptionColumns)} FROM fork_push_subscriptions
              `,
            ),
          ),
        );
        return rows.map(toRow);
      }),
      // One transaction: two deliveries racing on one thread cannot each win a part of its keys.
      record: Effect.fn("PhoneAlertsStore.record")(function* (input) {
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const fresh: Array<string> = [];
            for (const key of input.keys) {
              const rows = yield* sql`
                INSERT INTO fork_push_alerts (thread_id, alert_key, kind, sent_at)
                VALUES (${input.threadId}, ${key}, ${input.kind}, ${input.at})
                ON CONFLICT (thread_id, alert_key) DO NOTHING
                RETURNING alert_key
              `;
              if (rows.length > 0) fresh.push(key);
            }
            return fresh;
          }),
        );
      }),
      hold: Effect.fn("PhoneAlertsStore.hold")(function* (input) {
        for (const key of input.keys) {
          yield* sql`
            INSERT INTO fork_push_held (thread_id, source_id, alert_key, kind, held_at)
            VALUES (${input.threadId}, ${input.sourceId}, ${key}, ${input.kind}, ${input.at})
            ON CONFLICT (thread_id, alert_key) DO NOTHING
          `;
        }
      }),
      heldThreads: sql<{ readonly threadId: ThreadId }>`
        SELECT thread_id AS "threadId" FROM fork_push_held
        GROUP BY thread_id ORDER BY MIN(held_at), thread_id
      `.pipe(Effect.map((rows) => rows.map((row) => row.threadId))),
      heldRows: Effect.fn("PhoneAlertsStore.heldRows")(function* (threadId) {
        return yield* sql<{ readonly key: string; readonly sourceId: ThreadId }>`
          SELECT alert_key AS key, source_id AS "sourceId"
          FROM fork_push_held WHERE thread_id = ${threadId}
          ORDER BY held_at, alert_key
        `;
      }),
      decide: Effect.fn("PhoneAlertsStore.decide")(function* (input) {
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const fresh = new Set<string>();
            for (const { key, kind } of input.record) {
              const rows = yield* sql`
                INSERT INTO fork_push_alerts (thread_id, alert_key, kind, sent_at)
                VALUES (${input.threadId}, ${key}, ${kind}, ${input.at})
                ON CONFLICT (thread_id, alert_key) DO NOTHING
                RETURNING alert_key
              `;
              if (rows.length > 0) fresh.add(key);
            }
            if (input.release.length > 0) {
              yield* sql`
                DELETE FROM fork_push_held
                WHERE thread_id = ${input.threadId} AND ${sql.in("alert_key", [...input.release])}
              `;
            }
            return fresh;
          }),
        );
      }),
      seen: Effect.fn("PhoneAlertsStore.seen")(function* (input) {
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql<{ readonly key: string; readonly kind: string }>`
              DELETE FROM fork_push_held
              WHERE thread_id = ${input.threadId} AND held_at <= ${input.before}
              RETURNING alert_key AS key, kind
            `;
            for (const row of rows) {
              yield* sql`
                INSERT INTO fork_push_alerts (thread_id, alert_key, kind, sent_at)
                VALUES (${input.threadId}, ${row.key}, ${row.kind}, ${input.at})
                ON CONFLICT (thread_id, alert_key) DO NOTHING
              `;
            }
            return rows.length;
          }),
        );
      }),
      recorded: Effect.fn("PhoneAlertsStore.recorded")(function* (threadId, keys) {
        if (keys.length === 0) return new Set<string>();
        const rows = yield* sql<{ readonly key: string }>`
          SELECT alert_key AS key FROM fork_push_alerts
          WHERE thread_id = ${threadId} AND ${sql.in("alert_key", [...keys])}
        `;
        return new Set(rows.map((row) => row.key));
      }),
      pruneAlerts: Effect.fn("PhoneAlertsStore.pruneAlerts")(function* (before) {
        yield* sql`DELETE FROM fork_push_alerts WHERE sent_at < ${before}`;
      }),
      runRequestedAt: Effect.fn("PhoneAlertsStore.runRequestedAt")(function* (runId) {
        const rows = yield* sql<{ readonly at: string }>`
          SELECT requested_at AS at FROM orchestration_v2_projection_runs WHERE run_id = ${runId}
        `;
        return rows[0]?.at;
      }),
    });
  }),
);
