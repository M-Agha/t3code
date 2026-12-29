// Fork (Message links): FORK.md, "Message links". Upstream's ThreadNameLink opens a thread through
// `onOpenThread`; a t3_thread_send row's link also opens it at the message the send left there.
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { threadSendMessageId } from "@t3tools/client-runtime/work-log/item-detail";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";

import { countUse } from "../../forkUse";
import { linkedThreadTimelineKey } from "../../linkedThreadSurface";
import { readLinkedThreadOpen } from "../../state/linkedThreadView";
import { usePinnedJumpStore } from "./pinnedJumpStore";
import type { TimelineRowSharedState } from "./timelineRowContext";

/**
 * Starts the jump under the key of the timeline upstream's opener shows `target` in. Call it beside
 * that opener, not before it: the opener drops a click the user has moved on from. "unavailable"
 * shows no timeline, and a jump left waiting would land long after, once that machine is paired.
 */
const startJumpWhereOpened = async (
  viaEnvironmentId: EnvironmentId,
  target: ScopedThreadRef,
  messageId: string,
): Promise<void> => {
  const open = await readLinkedThreadOpen(viaEnvironmentId, target.environmentId);
  if (open === "unavailable") return;
  // By name, so one more answer from upstream's opener (since 6800 it can say "unavailable") is a type
  // error here: give its timeline's key, or return above when it shows none.
  const timelineKey = {
    direct: scopedThreadKey(target),
    linked: linkedThreadTimelineKey({ viaEnvironmentId, ...target }),
  }[open];
  countUse("message-link");
  usePinnedJumpStore.getState().start(timelineKey, messageId);
};

/**
 * A row's context, whose opener also jumps to the message a t3_thread_send left in the thread. Only
 * the row's related threads open through it on such a row; any other row keeps `ctx` as it is.
 */
export const withSentMessageJump = (
  ctx: TimelineRowSharedState,
  item: OrchestrationV2TurnItem | undefined,
): TimelineRowSharedState => {
  const sentMessageId = threadSendMessageId(item);
  if (sentMessageId === null) return ctx;
  const onOpenThread: TimelineRowSharedState["onOpenThread"] = (
    threadId,
    environmentId,
    intent,
  ) => {
    ctx.onOpenThread(threadId, environmentId, intent);
    const via = ctx.activeThreadEnvironmentId;
    void startJumpWhereOpened(
      via,
      { environmentId: environmentId ?? via, threadId },
      sentMessageId,
    );
  };
  return { ...ctx, onOpenThread };
};
