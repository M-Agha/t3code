// Fork (Tracker): what the right panel's strip, Add menu and empty state show of the fork's own tabs.
// FORK.md, "The Tracker panel".
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { msg, useGT } from "gt-react";
import { ArchiveIcon, type LucideIcon, MessageCircleQuestionIcon, ShapesIcon } from "lucide-react";

import type { ForkRightPanelKind, ForkRightPanelSurface } from "../forkRightPanelSurfaces";
import type { MessageResolver } from "../i18n/messages";
import { type RightPanelSurface, useRightPanelStore } from "../rightPanelStore";
import { useDecisionsPanelTab } from "./chat/decisionsPanelTabStore";
import type { ChatShortcutCommands } from "./chat/useChatShortcuts";

const ICONS: Record<ForkRightPanelKind, LucideIcon> = {
  decisions: MessageCircleQuestionIcon,
  parked: ArchiveIcon,
  artifacts: ShapesIcon,
};

const TITLES: Record<ForkRightPanelKind, string> = {
  decisions: msg("Tracker"),
  parked: msg("Parked"),
  artifacts: msg("Artifacts"),
};

export const forkSurfaceTitle = (surface: ForkRightPanelSurface, resolve: MessageResolver) =>
  resolve(TITLES[surface.kind]);

export const ForkSurfaceIcon = ({ surface }: { readonly surface: ForkRightPanelSurface }) => {
  const Icon = ICONS[surface.kind];
  return <Icon className="size-3 shrink-0" />;
};

/** The add actions of the empty state and the Add menu, and the counts beside the tabs' titles. */
export interface ForkRightPanel {
  readonly addActions: ReturnType<typeof forkAddActions>;
  /** By surface id; shown and announced when above zero. */
  readonly counts: Readonly<Record<string, number>>;
}

/** Opens the Tracker on its questions, wherever it was left. */
export const openTracker = (threadRef: ScopedThreadRef) => {
  useDecisionsPanelTab.getState().setTab("questions");
  useRightPanelStore.getState().open(threadRef, "decisions");
};

/** The letters must differ from upstream's: the first match wins a key. */
export const forkAddActions = (threadRef: ScopedThreadRef, parks: boolean) => {
  const shared = { available: true, disabledReason: "" };
  const { open } = useRightPanelStore.getState();
  return [
    {
      ...shared,
      label: TITLES.decisions,
      description: msg("This thread's questions and decisions."),
      icon: ICONS.decisions,
      shortcut: "Q",
      onClick: () => openTracker(threadRef),
    },
    ...(parks
      ? [
          {
            ...shared,
            label: TITLES.parked,
            description: msg("What this thread set aside for later."),
            icon: ICONS.parked,
            shortcut: "K",
            onClick: () => open(threadRef, "parked"),
          },
        ]
      : []),
    {
      ...shared,
      label: TITLES.artifacts,
      description: msg("Pages this thread published to claude.ai or linked to."),
      icon: ICONS.artifacts,
      shortcut: "R",
      onClick: () => open(threadRef, "artifacts"),
    },
  ];
};

/** A tab's count: what its accessible name says and what stands beside its title. */
export const useForkTabCount = (title: string, count: number | undefined) => {
  const gt = useGT();
  if (count === undefined || count <= 0) return { label: undefined, badge: null };
  return {
    label: gt`${{ title }}, ${{ count }}`,
    badge: <span className="ms-1.5 shrink-0 tabular-nums opacity-80">{count}</span>,
  };
};

export const forkPanelShortcuts = (
  threadRef: ScopedThreadRef | null,
  activeSurface: RightPanelSurface | null,
) =>
  ({
    "decisions.toggle": () => {
      if (!threadRef) return false;
      const { open, close } = useRightPanelStore.getState();
      if (activeSurface?.kind === "decisions") return close(threadRef);
      open(threadRef, "decisions");
    },
  }) satisfies ChatShortcutCommands;
