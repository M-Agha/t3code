// Fork (FORK.md, "The use counter"): what a test's actions counted, whether it is still held by the
// page or already went out with the app's in-use.
import type { PhoneAlertsInUseInput } from "@t3tools/contracts/phoneAlerts";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";

import { takeUses } from "~/forkUse";
import { answerRpc } from "./fakeEnvironment";

/** Start it before the app opens; an earlier test's uses are dropped. */
export function recordUses() {
  takeUses();
  const sums: Record<string, number> = {};
  const add = (counts: ReturnType<typeof takeUses>) => {
    for (const { feature, count } of counts) sums[feature] = (sums[feature] ?? 0) + count;
  };
  const answer = answerRpc(WS_METHODS.phoneAlertsInUse, (input) => {
    add((input as PhoneAlertsInUseInput).uses?.counts ?? []);
    return Effect.void;
  });
  return {
    /** Every use so far, by name. */
    counted: () => {
      add(takeUses());
      return { ...sums };
    },
    [Symbol.dispose]: () => answer[Symbol.dispose](),
  };
}
