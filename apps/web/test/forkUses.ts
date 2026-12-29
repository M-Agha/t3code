// Fork (FORK.md, "The use counter"): what a test's actions counted, and what of it reached a server.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ForkUses, PhoneAlertsInUseInput } from "@t3tools/contracts/phoneAlerts";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";

import { takeUses } from "~/forkUse";
import { answerRpc } from "./fakeEnvironment";

const sum = (counts: ForkUses["counts"]) => {
  const sums: Record<string, number> = {};
  for (const { feature, count } of counts) sums[feature] = (sums[feature] ?? 0) + count;
  return sums;
};

/** Start it before the app opens; an earlier test's uses are dropped. */
export function recordUses() {
  takeUses();
  /** Every in-use a server was sent, with its uses or none. */
  const heard: Array<{ readonly environmentId: EnvironmentId; readonly uses?: ForkUses }> = [];
  const taken: Array<ForkUses["counts"][number]> = [];
  const answer = answerRpc(WS_METHODS.phoneAlertsInUse, (input, environmentId) => {
    const { uses } = input as PhoneAlertsInUseInput;
    heard.push(uses === undefined ? { environmentId } : { environmentId, uses });
    return Effect.void;
  });
  const arrived = () => heard.flatMap(({ uses }) => uses?.counts ?? []);
  return {
    heard,
    /** What reached a server, by name: this alone shows that the counter sends. */
    sent: () => sum(arrived()),
    /** Every use so far, by name. It takes what the page still holds, which then is never sent. */
    counted: () => {
      taken.push(...takeUses());
      return sum([...arrived(), ...taken]);
    },
    [Symbol.dispose]: () => answer[Symbol.dispose](),
  };
}
