// Fork (Message links): FORK.md, "Message links". Upstream's ThreadNameLink opens a thread through
// `onOpenThread`; a t3_thread_send row's link also opens it at the message the send left there.
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { use } from "react";

import { openLinkedThreadRead } from "../../lib/sideChatPane";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import { usePinnedJumpStore } from "./pinnedJumpStore";
import { TimelineRowCtx } from "./timelineRowContext";

const NO_TARGET = Atom.make(null);

/**
 * Opens `target` at `messageId`, or null to leave the link to upstream. The jump starts under the
 * key of the timeline that opens: a thread on a linked machine this client is not connected to is
 * read through the link that names it, as upstream's opener reads it, else the thread's own.
 */
export function useOpenThreadAt(input: {
  readonly target: ScopedThreadRef | null;
  readonly title: string | null;
  readonly messageId: string | undefined;
}): (() => void) | null {
  const ctx = use(TimelineRowCtx);
  const navigate = useNavigate();
  const { target, messageId } = input;
  const remote = target !== null && target.environmentId !== ctx.activeThreadEnvironmentId;
  const phase = useAtomValue(
    remote ? environmentPresentations.presentationAtom(target.environmentId) : NO_TARGET,
    (environment) => environment?.connection.phase ?? null,
  );
  const throughLink = remote && phase !== "connected";
  const linkLabel = useLinkedEnvironments(
    throughLink ? ctx.activeThreadEnvironmentId : null,
    throughLink ? target.environmentId : undefined,
  ).get(target?.environmentId ?? ctx.activeThreadEnvironmentId);
  if (target === null || messageId === undefined) return null;
  if (throughLink && linkLabel !== undefined) {
    return () =>
      openLinkedThreadRead({
        panelRef: ctx.threadRef,
        target: {
          viaEnvironmentId: ctx.activeThreadEnvironmentId,
          environmentId: target.environmentId,
          threadId: target.threadId,
          label: linkLabel,
          title: input.title,
        },
        intent: "primary",
        navigate,
        messageId,
      });
  }
  return () => {
    // The thread's timeline lands the jump wherever it opens: here, in the panel or popped out.
    usePinnedJumpStore.getState().start(scopedThreadKey(target), messageId);
    ctx.onOpenThread(target.threadId, target.environmentId);
  };
}
