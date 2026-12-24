// Fork (Message links): FORK.md, "Message links". Upstream's ThreadNameLink opens a thread through
// `onOpenThread`; a t3_thread_send row's link also opens it at the message the send left there.
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";

import { linkedThreadTimelineKey } from "../../linkedThreadSurface";
import { readLinkedThreadOpen } from "../../state/linkedThreadView";
import { usePinnedJumpStore } from "./pinnedJumpStore";

/**
 * Starts the jump to `messageId` under the key of the timeline upstream's opener shows `target` in:
 * read through a link, or the thread's own. Call it beside that opener, not before it: the opener
 * drops a click the user has moved on from, and a jump can start once its timeline is up.
 */
export const startJumpWhereOpened = async (
  viaEnvironmentId: EnvironmentId,
  target: ScopedThreadRef,
  messageId: string,
): Promise<void> => {
  const open = await readLinkedThreadOpen(viaEnvironmentId, target.environmentId);
  usePinnedJumpStore
    .getState()
    .start(
      open === "linked"
        ? linkedThreadTimelineKey({ viaEnvironmentId, ...target })
        : scopedThreadKey(target),
      messageId,
    );
};
