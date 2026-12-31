// Fork (Mark unread from here). FORK.md, "Mark unread from here".
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg, useMessages } from "gt-react";

import { earlierTime } from "../components/chat/unreadFromHere.logic";
import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { readEnvironmentServerConfigLoaded, readThreadShell } from "../state/entities";
import { readEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { useUiStateStore } from "../uiStateStore";

/**
 * Upstream's private mark unread (useThreadActions.ts), and with `from`, an agent message's
 * createdAt, from that message on. A failure is toasted here; a read-only client sends nothing.
 */
export const useMarkUnreadFrom = () => {
  const m = useMessages();
  const markThreadUnread = useAtomCommand(threadEnvironment.markUnread, { reportFailure: false });
  const markThreadUnreadLocal = useUiStateStore((state) => state.markThreadUnread);
  return async (target: ScopedThreadRef, from?: string) => {
    const thread = readThreadShell(target);
    if (
      !readEnvironmentServerConfigLoaded(target.environmentId) ||
      (thread !== null && thread.lastVisitedAt === undefined)
    ) {
      const until = earlierTime(from, thread?.latestRun?.completedAt);
      markThreadUnreadLocal(scopedThreadKey(target), until);
      return undefined;
    }
    // The server refuses a read-only client, whose row must not change and then go back.
    if (!readEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope)) {
      return "skipped" as const;
    }
    const result = await markThreadUnread({
      environmentId: target.environmentId,
      input: { threadId: target.threadId, ...(from === undefined ? {} : { from }) },
    });
    if (result._tag === "Failure") {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Could not mark thread unread")),
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred.")),
        }),
      );
    }
    return result;
  };
};
