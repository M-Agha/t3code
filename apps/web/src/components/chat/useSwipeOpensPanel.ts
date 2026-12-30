// Fork (Tundra on the phone): the page's swipe to the left does what "Toggle right panel" does.
// FORK.md, "Tundra on the phone", "A swipe opens a sheet".
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { countUse } from "../../forkUse";
import { useRightPanelSheetLayout } from "../../hooks/useRightPanelSheetLayout";
import { focusRaisesKeyboard } from "../../lib/focusKeyboard";
import { focusActivePanelTerminal } from "../../lib/terminalFocus";
import { cancelWorkspaceFocusRequest, requestWorkspaceFocus } from "../../lib/workspaceFocus";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { dockFloatingPreviewInPanel } from "../preview/agentOpenedPreviews";
import { useSwipeOpensSheet } from "../ui/swipe-open";

/**
 * `chat` is this chat's whole area. The swipe starts in it, so not on the threads beside it on an
 * upright iPad, nor for a pop-out, which lies in another window; and it needs that chat's own button:
 * a side chat, drawn in its parent's panel, has none, and a thread with no project a dead one.
 */
export function useSwipeOpensPanel(threadRef: ScopedThreadRef | null, chat: Element | null): void {
  const coversChat = useRightPanelSheetLayout();
  const isOpen = useRightPanelStore(
    ({ byThreadKey }) => selectThreadRightPanelState(byThreadKey, threadRef).isOpen,
  );
  useSwipeOpensSheet(
    {
      side: "right",
      owner: threadRef ? scopedThreadKey(threadRef) : undefined,
      open: () => {
        if (threadRef) useRightPanelStore.getState().toggleVisibility(threadRef);
        // That asks for the focus, which stays where it is until the finger lets go of an open panel.
        cancelWorkspaceFocusRequest();
        return {
          // The store's close alone: the button's (closeRightPanel.ts) floats the panel's browser.
          undo: () => {
            if (threadRef) useRightPanelStore.getState().close(threadRef);
          },
          stayed: () => {
            if (!threadRef) return;
            countUse("phone-swipe-panel");
            requestWorkspaceFocus({ area: "panel" });
            dockFloatingPreviewInPanel(threadRef);
            if (!focusRaisesKeyboard()) focusActivePanelTerminal(threadRef);
          },
        };
      },
    },
    {
      enabled: coversChat && threadRef !== null && !isOpen,
      isOffered: (_, touched) =>
        chat?.contains(touched) === true &&
        chat.querySelector("[data-right-panel-toggle]:enabled") !== null,
    },
  );
}
