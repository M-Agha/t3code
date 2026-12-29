// Fork (Tundra on the phone): FORK.md, "Back closes an open sheet".
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { readRightPanelSheetLayout } from "../hooks/useRightPanelSheetLayout";
import {
  rightPanelHostRef,
  selectActiveRightPanelSurface,
  useRightPanelStore,
} from "../rightPanelStore";
import { threadPopoutWindow } from "../threadPopoutStore";
import { closeRightPanel } from "./closeRightPanel";

/**
 * Gives a thread's chat its place back for a jump into it: a maximized right panel leaves the chat no
 * width. Where the panel covers the chat on a touch screen it closes; anywhere else it takes its normal
 * size. In the store, since the jump may come from another page, before the thread's own is drawn.
 */
export const makeRoomForChat = (threadRef: ScopedThreadRef): void => {
  // This chat is a tab in another thread's panel, so its own panel is not over it. Known only while
  // that tab is drawn: a jump to one not drawn yet makes room in the chat's own panel, for nothing.
  if (rightPanelHostRef(threadRef) !== threadRef) return;
  const panels = useRightPanelStore.getState();
  const view = threadPopoutWindow(threadRef) ?? window;
  if (readRightPanelSheetLayout(view) && view.matchMedia("(pointer: coarse)").matches) {
    closeRightPanel(threadRef, selectActiveRightPanelSurface(panels.byThreadKey, threadRef));
  } else {
    panels.setMaximized(threadRef, false);
  }
};
