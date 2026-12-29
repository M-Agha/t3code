import * as Layer from "effect/Layer";

import * as CatchUpStore from "../src/catchUp/CatchUpStore.ts";
import * as DecisionJudge from "../src/decisions/DecisionJudge.ts";
import * as ThreadDecisions from "../src/decisions/ThreadDecisions.ts";
import * as TextGeneration from "../src/textGeneration/TextGeneration.ts";

/**
 * Fork-only: what the fork's tool handlers need beyond upstream's services (FORK.md, "Parked items"
 * and "The catch-up page"). The judge's TextGeneration is the one the support graph already has:
 * layers memoize by reference.
 */
export const layerForkToolServices = Layer.mergeAll(
  ThreadDecisions.layer.pipe(
    Layer.provide(DecisionJudge.layer.pipe(Layer.provide(TextGeneration.layer))),
  ),
  CatchUpStore.layer,
);
