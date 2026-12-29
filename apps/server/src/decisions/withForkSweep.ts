import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ProjectionMaintenanceV2 } from "../orchestration-v2/ProjectionMaintenance.ts";
import { sweepDeletedThreads } from "./sweepDeletedThreads.ts";

/**
 * Fork (Tracker): DatabaseStorage built over a maintenance whose event prune is followed by the
 * fork's sweep, so a deleted thread's Tracker, Parked and Artifacts rows go with its conversation.
 */
export const withForkSweep = Effect.provideServiceEffect(
  ProjectionMaintenanceV2,
  Effect.gen(function* () {
    const maintenance = yield* ProjectionMaintenanceV2;
    const sql = yield* SqlClient.SqlClient;
    return ProjectionMaintenanceV2.of({
      ...maintenance,
      pruneEventStore: Effect.fn("ProjectionMaintenance.pruneWithForkSweep")(
        function* (betweenPages, options) {
          const pruned = yield* maintenance.pruneEventStore(betweenPages, options);
          yield* sweepDeletedThreads.pipe(Effect.provideService(SqlClient.SqlClient, sql));
          return pruned;
        },
      ),
    });
  }),
);
