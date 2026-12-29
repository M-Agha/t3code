// Fork-only: FORK.md, "The use counter". `pushAlerts/phoneAlerts.ts` sends what is counted here.
import type { ForkUse, ForkUses } from "@t3tools/contracts/phoneAlerts";
import { useEffect } from "react";

/** Counted and not sent yet. What is here when the page goes for good is lost. */
const pending = new Map<ForkUse, number>();

/** Counts one use: call it where the owner acts, never where something mounts by itself. */
export const countUse = (feature: ForkUse): void => {
  pending.set(feature, (pending.get(feature) ?? 0) + 1);
};

/** Counts one use each time it comes on screen: for what is there only while the owner looks at it. */
export const CountShown = ({ use }: { readonly use: ForkUse }) => {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts a tooltip as it opens, for the use counter outside React
  useEffect(() => countUse(use), [use]);
  return null;
};

/** What was counted since the last call, for a message that is about to carry it. */
export const takeUses = (): ForkUses["counts"] => {
  const counts = [...pending].map(([feature, count]) => ({ feature, count }));
  pending.clear();
  return counts;
};
