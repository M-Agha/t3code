// Fork (Tundra on the phone): the page's swipe to the left does what "Toggle right panel" does.
// FORK.md, "Tundra on the phone", "A swipe opens a sheet".
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { countUse } from "../../forkUse";
import { useRightPanelSheetLayout } from "../../hooks/useRightPanelSheetLayout";
import { focusActivePanelTerminal } from "../../lib/terminalFocus";
import {
  isRightPanelOpen,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../../rightPanelStore";
import { dockFloatingPreviewInPanel } from "../preview/agentOpenedPreviews";
import { useSwipeOpensSheet } from "../ui/swipe-open";

export function useSwipeOpensPanel(threadRef: ScopedThreadRef | null): void {
  const coversChat = useRightPanelSheetLayout();
  const isOpen = useRightPanelStore(
    ({ byThreadKey }) => selectThreadRightPanelState(byThreadKey, threadRef).isOpen,
  );
  const toggle = () => {
    if (threadRef) useRightPanelStore.getState().toggleVisibility(threadRef);
  };
  useSwipeOpensSheet(
    {
      side: "right",
      open: toggle,
      // Toggled back, not closed: closing would float the browser the panel had on show.
      close: () => {
        if (threadRef && isRightPanelOpen(threadRef)) toggle();
      },
      opened: () => {
        if (!threadRef) return;
        countUse("phone-swipe-panel");
        dockFloatingPreviewInPanel(threadRef);
        focusActivePanelTerminal(threadRef);
      },
    },
    {
      enabled: coversChat && threadRef !== null && !isOpen,
      // A chat drawn inside a panel has no button for one, and a thread with no project a dead one.
      isOffered: (page) => page.querySelector("[data-right-panel-toggle]:enabled") !== null,
    },
  );
}
