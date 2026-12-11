// Fork (Message links): FORK.md, "Message links". Kept out of TimelineUserMessageRow.tsx, whose
// FoldedMessageHeader renders this header and whose user row asks useOpenSender how to open the sender.
import type { OrchestrationV2LinkedSender, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, type LucideIcon } from "lucide-react";
import { use, type ComponentProps } from "react";

import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { openLinkedThreadRead } from "../../lib/sideChatPane";
import { cn } from "../../lib/utils";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { textDirection } from "../../textDirection";
import { TimelineRowCtx } from "./timelineRowContext";

/** The label as a button that opens the sender's thread, its handlers and accessible name. */
export interface OpenSenderLabel {
  readonly name: string;
  readonly handlers: ComponentProps<"button">;
}

/** A folded message's header whose sender label opens its thread; the toggle holds the summary alone. */
export function FoldedSenderHeader(props: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly fitLabel?: boolean | undefined;
  readonly summary: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly openLabel: OpenSenderLabel;
}) {
  const Icon = props.icon;
  return (
    <div className="flex w-full min-w-0 items-center gap-1.5 rounded-2xl px-3 py-2 text-sm">
      <Icon className="size-4 shrink-0 stroke-2 text-muted-foreground" />
      <button
        type="button"
        {...props.openLabel.handlers}
        aria-label={props.openLabel.name}
        // FoldedMessageHeader's label, as a button.
        className={cn(
          "shrink-0 text-muted-foreground",
          props.fitLabel !== true && "max-w-1/2 truncate",
          "rounded-sm underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring",
        )}
        dir={props.fitLabel === true ? undefined : textDirection(props.label)}
      >
        {props.label}
      </button>
      <button
        type="button"
        aria-expanded={props.expanded}
        // Still named for its sender, as the whole header is without the link.
        aria-label={`${props.label}, ${props.summary.normalize("NFC")}`}
        data-scroll-anchor-ignore
        onClick={props.onToggle}
        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring"
      >
        {/* FoldedMessageHeader's summary and chevron. */}
        <span className="min-w-0 flex-1 truncate" dir={textDirection(props.summary)}>
          {props.summary.normalize("NFC")}
        </span>
        <ChevronDownIcon
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            props.expanded && "rotate-180",
          )}
        />
      </button>
    </div>
  );
}

/**
 * How a folded message's sender opens: in its environment when this client is connected there,
 * else, for a sender on a linked machine, read through the link that names it (LEAD-190); null when
 * neither can.
 */
export function useOpenSender(input: {
  readonly folded: boolean;
  readonly senderRef: ScopedThreadRef | null;
  readonly canOpenSender: boolean;
  readonly linkedSender: OrchestrationV2LinkedSender | undefined;
}): ComponentProps<"button"> | null {
  const { senderRef, linkedSender } = input;
  const ctx = use(TimelineRowCtx);
  const readsSenderThroughLink = input.folded && linkedSender !== undefined && !input.canOpenSender;
  const senderLinkLabel = useLinkedEnvironments(
    readsSenderThroughLink ? ctx.activeThreadEnvironmentId : null,
    linkedSender?.environmentId,
  ).get(linkedSender?.environmentId ?? ctx.activeThreadEnvironmentId);
  const navigate = useNavigate();
  const sideThreadTrigger = useSideThreadTrigger();
  if (senderRef !== null && input.canOpenSender) {
    return { onClick: () => ctx.onOpenThread(senderRef.threadId, senderRef.environmentId) };
  }
  if (!readsSenderThroughLink || senderLinkLabel === undefined) return null;
  return sideThreadTrigger(
    (intent) =>
      openLinkedThreadRead({
        panelRef: ctx.threadRef,
        target: {
          viaEnvironmentId: ctx.activeThreadEnvironmentId,
          environmentId: linkedSender.environmentId,
          threadId: linkedSender.threadId,
          label: senderLinkLabel,
          title: linkedSender.title.trim() || null,
        },
        intent,
        navigate,
      }),
    { panel: ctx.threadRef !== null },
  );
}
