// Fork (The Messages tab): FORK.md, "Pinned messages".
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentThreadDetails, environmentThreadShells } from "./threads";

const newestUserItem = (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
  rows.findLast(({ item }) => item.type === "user_message")?.item.id;

/**
 * A thread's user messages, read when something first shows them, and again when one is sent (also into a
 * working run), when one leaves the queue, and at each rewind.
 */
export const threadUserMessages = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:thread-user-messages",
  tag: WS_METHODS.threadDecisionsUserMessages,
  // Only for what the trigger cannot tell; it also holds for a list nothing shows at the moment.
  staleTimeMs: 5_000,
  refreshTrigger: ({ environmentId, input }) => {
    const ref = scopeThreadRef(environmentId, input.threadId);
    const shell = environmentThreadShells.threadShellAtom(ref);
    const newest = environmentThreadDetails.quietVisibleTurnItemsValueAtom(ref, newestUserItem);
    return Atom.make((get) => {
      const thread = get(shell);
      // The run at work tells of one that leaves the queue. A rewind shows only in the count: it keeps its
      // runs and hides what they hold. Each step of an answer changes that count, so not while a run works.
      return [
        // No shell tells of a message into a subagent's working run; the open thread's own rows do.
        thread?.lineage.relationshipToParent === "subagent"
          ? get(newest)
          : thread?.latestUserAuthoredMessageAt,
        thread?.runtime?.activeRunId ?? thread?.visibleItemCount,
      ].join("|");
    });
  },
});
