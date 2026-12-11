// Fork (Message links): FORK.md, "Message links". Kept out of TimelineWorkEntryRow.tsx, which
// renders it and reads threads through useThreadTarget.
import { useAtomValue } from "@effect/atom-react";
import { threadSendTarget } from "@t3tools/client-runtime/work-log/item-detail";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT } from "gt-react";
import { use } from "react";

import { linkedThreadRouteParams, linkedThreadTimelineKey } from "../../linkedThreadSurface";
import { startPoppedOutMessageJump } from "../../messageLinkRoute";
import { TimelineRowCtx, type TimelineWorkEntry } from "./timelineRowContext";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuerySelector } from "../../state/query";
import { environmentThreadShells } from "../../state/threads";
import { usePinnedJumpStore } from "./pinnedJumpStore";

const NO_TARGET = Atom.make(null);
const readShellTitle = (shell: { readonly title: string } | null) =>
  shell === null ? null : shell.title.trim();
const readThreadTitles = (result: AsyncResult.AsyncResult<Record<ThreadId, string>, unknown>) =>
  AsyncResult.getOrElse(result, () => null);

/** t3_thread_read's target lookup (upstream's useThreadReadTarget), shared with t3_thread_send's. */
export function useThreadTarget(
  target: { readonly ref: ScopedThreadRef; readonly title: string | null } | null,
  sourceEnvironmentId: EnvironmentId,
  canNavigate: boolean,
) {
  const ref = target?.ref ?? null;
  const remote = ref !== null && ref.environmentId !== sourceEnvironmentId;
  const connectionPhase = useAtomValue(
    canNavigate && remote
      ? environmentPresentations.presentationAtom(ref.environmentId)
      : NO_TARGET,
    (environment) => environment?.connection.phase ?? null,
  );
  const connected = connectionPhase === "connected";
  const shellTitle = useAtomValue(
    canNavigate && ref !== null ? environmentThreadShells.quietThreadShellAtom(ref) : NO_TARGET,
    readShellTitle,
  );
  const titles = useEnvironmentQuerySelector(
    canNavigate && ref && shellTitle === null && (!remote || connected)
      ? orchestrationEnvironment.threadTitles({
          environmentId: ref.environmentId,
          input: { threadIds: [ref.threadId] },
        })
      : null,
    readThreadTitles,
  );
  if (target === null) return null;
  const { environmentId, threadId } = target.ref;
  const lookedUpTitle = titles?.[threadId];
  const title =
    shellTitle || (typeof lookedUpTitle === "string" ? lookedUpTitle.trim() : "") || target.title;
  if (!title) return null;
  return {
    environmentId,
    threadId,
    sourceEnvironmentId,
    title,
    useLinkedRoute: remote && connectionPhase === null,
    checkLinkedRoute: remote && !connected,
  };
}

/**
 * Fork (Message links): a t3_thread_send row names the thread it reached, a link that opens it at
 * the message it left there (FORK.md, "Message links").
 */
export function ThreadSendLink({ entry }: { readonly entry: TimelineWorkEntry }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const navigate = useNavigate();
  const sent = threadSendTarget(entry.structuredPayload, ctx.activeThreadEnvironmentId);
  // A thread on a machine this client does not reach has no title to look up.
  const target = useThreadTarget(
    sent === null ? null : { ...sent, title: gt`Thread` },
    ctx.activeThreadEnvironmentId,
    ctx.threadRef !== null,
  );
  const links = useLinkedEnvironments(
    target?.checkLinkedRoute ? target.sourceEnvironmentId : null,
    target?.checkLinkedRoute ? target.environmentId : undefined,
  );
  if (sent === null || target === null || ctx.threadRef === null) return null;
  const className =
    "min-w-0 truncate rounded-sm text-foreground underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring";
  const linked = target.useLinkedRoute || links.has(target.environmentId);
  return (
    <span className="flex min-w-0 shrink text-secondary-label">
      <span className="shrink-0">“</span>
      {linked ? (
        <Link
          className={className}
          to="/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId"
          params={linkedThreadRouteParams({
            viaEnvironmentId: target.sourceEnvironmentId,
            environmentId: target.environmentId,
            threadId: target.threadId,
          })}
          onClick={(event) => {
            event.stopPropagation();
            // A modifier or middle click opens it in a new tab or window, which runs no jump of this
            // one. A middle click raises auxclick, but WebKit may still send click with button 1.
            if (event.button !== 0) return;
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            usePinnedJumpStore.getState().start(
              linkedThreadTimelineKey({
                viaEnvironmentId: target.sourceEnvironmentId,
                environmentId: target.environmentId,
                threadId: target.threadId,
              }),
              sent.messageId,
            );
          }}
          onKeyDown={stopRowToggle}
        >
          {target.title}
        </Link>
      ) : (
        <Link
          className={className}
          to="/$environmentId/$threadId"
          params={{ environmentId: target.environmentId, threadId: target.threadId }}
          search={{ message: sent.messageId }}
          onClick={(event) => {
            event.stopPropagation();
            const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
            if (event.button !== 0 || modified) return;
            const ref = { environmentId: target.environmentId, threadId: target.threadId };
            // A popped-out thread's window runs no route, so its jump starts here.
            if (!startPoppedOutMessageJump(ref, sent.messageId)) return;
            event.preventDefault();
            void navigate({ to: "/$environmentId/$threadId", params: ref });
          }}
          onKeyDown={stopRowToggle}
        >
          {target.title}
        </Link>
      )}
      <span className="shrink-0">”</span>
    </span>
  );
}

const stopRowToggle = (event: { stopPropagation: () => void }) => event.stopPropagation();
