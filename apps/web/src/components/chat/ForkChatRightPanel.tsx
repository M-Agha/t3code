// Fork (Tundra on the phone): upstream's right panel, which Back closes on a touch screen and which
// makes room for the chat on a jump into it. FORK.md, "Back closes an open sheet".
import { useRouter } from "@tanstack/react-router";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type ComponentProps, useEffect, useEffectEvent } from "react";

import { isSheetStep, useBackClosesSheet } from "../../hooks/useBackClosesSheet";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useRightPanelSheetLayout } from "../../hooks/useRightPanelSheetLayout";
import { assistantCitationFromLocation } from "../../lib/assistantCitationNavigation";
import { useRightPanelStore } from "../../rightPanelStore";
import { ChatRightPanel } from "./ChatRightPanel";
import { usePinnedJumpStore } from "./pinnedJumpStore";

export const ForkChatRightPanel = (props: ComponentProps<typeof ChatRightPanel>) => {
  const { threadRef, maximized, onCloseSheet } = props;
  const open = props.open === true;
  // Where the panel is a sheet, or drawn inline because it is maximized: it covers the chat either way,
  // and the hooks stay as it changes shape, so its step in the history does too.
  const coversChat = useRightPanelSheetLayout();
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const closes = coversChat && coarsePointer;
  useBackClosesSheet(open && coversChat, onCloseSheet);
  useMakeRoomOnJump(
    open && (closes || maximized),
    closes,
    scopedThreadKey(threadRef),
    closes ? onCloseSheet : () => useRightPanelStore.getState().setMaximized(threadRef, false),
  );
  return <ChatRightPanel {...props} />;
};

/**
 * Runs `makeRoom` on a jump into the chat: a pinned jump into this panel's thread, or a navigation.
 * Where the panel closes that is any navigation but another sheet's own step; elsewhere the page may
 * change under a maximized panel, so only a quote of this thread's.
 */
const useMakeRoomOnJump = (
  active: boolean,
  anyNavigation: boolean,
  threadKey: string,
  makeRoom: () => void,
) => {
  const router = useRouter();
  const onJump = useEffectEvent(makeRoom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the router's history and the pinned-jump store while the panel covers the chat, to make room on a jump
  useEffect(() => {
    if (!active) return;
    const offHistory = router.history.subscribe(({ location, action }) => {
      if (action.type !== "PUSH" && action.type !== "REPLACE") return;
      if (isSheetStep(location.state)) return;
      if (!anyNavigation) {
        const quote = assistantCitationFromLocation(location.href);
        if (quote === null) return;
        if (scopedThreadKey(scopeThreadRef(quote.environmentId, quote.threadId)) !== threadKey) {
          return;
        }
      }
      onJump();
    });
    const offJump = usePinnedJumpStore.subscribe((state, previous) => {
      if (state.jump === null || state.jump === previous.jump) return;
      if (state.jump.threadKey === threadKey) onJump();
    });
    return () => {
      offHistory();
      offJump();
    };
  }, [active, anyNavigation, router, threadKey]);
};
