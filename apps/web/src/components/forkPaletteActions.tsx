// Fork: the command palette's own rows. FORK.md, "The Tracker panel" and "The catch-up page".
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadParks } from "@t3tools/contracts/orchestrationV2";
import type { useNavigate } from "@tanstack/react-router";
import type { useGT } from "gt-react";
import { ArchiveIcon, ListChecksIcon, MessageCircleQuestionIcon, ShapesIcon } from "lucide-react";

import { useRightPanelStore } from "../rightPanelStore";
import type { SidebarThreadSummary } from "../types";
import { useDecisionsPanelTab } from "./chat/decisionsPanelTabStore";
import {
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
  ITEM_ICON_CLASS,
} from "./CommandPalette.logic";

type PaletteItem = CommandPaletteActionItem | CommandPaletteSubmenuItem;

/** Adds the fork's rows to upstream's finished list, each group after the upstream row it follows. */
export const insertForkPaletteActions = (
  items: PaletteItem[],
  // Its own parameter, not a field: the translation scan follows only that.
  gt: ReturnType<typeof useGT>,
  {
    activeThread,
    navigate,
  }: {
    readonly activeThread: SidebarThreadSummary | null;
    readonly navigate: ReturnType<typeof useNavigate>;
  },
) => {
  const insertAfter = (value: string, added: ReadonlyArray<PaletteItem>) => {
    const at = items.findIndex((item) => item.value === value);
    // Upstream renamed or dropped that row: the end of the list, rather than nowhere.
    items.splice(at === -1 ? items.length : at + 1, 0, ...added);
  };

  if (activeThread) {
    const threadRef = scopeThreadRef(activeThread.environmentId, activeThread.id);
    insertAfter("action:open-thread-subagents", [
      {
        kind: "action",
        value: "action:open-thread-decisions",
        searchTerms: [
          "tracker",
          "decisions",
          "questions",
          "open questions",
          "picks",
          "answer",
          "veto",
        ],
        title: gt`Show Tracker`,
        shortcutCommand: "decisions.toggle",
        icon: <MessageCircleQuestionIcon className={ITEM_ICON_CLASS} />,
        run: async () => {
          useDecisionsPanelTab.getState().setTab("questions");
          useRightPanelStore.getState().open(threadRef, "decisions");
        },
      },
      // A thread that never parks (ThreadDecisions.park) has no Parked tab to open.
      ...(threadParks(activeThread)
        ? [
            {
              kind: "action" as const,
              value: "action:open-thread-parked",
              searchTerms: ["parked", "park", "later", "todo", "set aside", "follow-ups"],
              title: gt`Show parked items`,
              icon: <ArchiveIcon className={ITEM_ICON_CLASS} />,
              run: async () => {
                useRightPanelStore.getState().open(threadRef, "parked");
              },
            },
          ]
        : []),
      {
        kind: "action",
        value: "action:open-thread-artifacts",
        searchTerms: ["artifacts", "artifact", "claude.ai", "published", "pages"],
        title: gt`Show artifacts`,
        icon: <ShapesIcon className={ITEM_ICON_CLASS} />,
        run: async () => {
          useRightPanelStore.getState().open(threadRef, "artifacts");
        },
      },
    ]);
  }

  insertAfter("action:wrapped", [
    {
      kind: "action",
      value: "action:catch-up",
      searchTerms: ["catch up", "status", "what needs me", "home", "summary", "decided"],
      title: gt`Open catch up`,
      icon: <ListChecksIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "catchUp.open",
      run: async () => {
        await navigate({ to: "/catch-up" });
      },
    },
  ]);
};
