import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Fork-only (FORK.md, "Phone alerts"): the devices alerts go to. A copy of the database that a trial runs
// on must not hold them, or the trial's server knows the owner's phone. No constant list of upstream's
// clears it, as a database from upstream has no such table.
export const PUSH_ADDRESSES = "fork_push_subscriptions";

/** Empties it in place, for a copy that was not made by `migrate-dev-db`. */
export const dropPushAddresses = Effect.fn("dropPushAddresses")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${PUSH_ADDRESSES}`;
  if (tables.length > 0) yield* sql`DELETE FROM ${sql(PUSH_ADDRESSES)}`;
});
