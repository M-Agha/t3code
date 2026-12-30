// Fork (Tundra on the phone): upstream's right panel, which Back and a navigation close on a touch
// screen, as a sheet and maximized alike. FORK.md, "Back closes an open sheet".
import { useRouter } from "@tanstack/react-router";
import { type ComponentProps, useEffect, useEffectEvent } from "react";

import { isSheetStep, useBackClosesSheet } from "../../hooks/useBackClosesSheet";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useRightPanelSheetLayout } from "../../hooks/useRightPanelSheetLayout";
import { ChatRightPanel } from "./ChatRightPanel";

export const ForkChatRightPanel = (props: ComponentProps<typeof ChatRightPanel>) => {
  // Where the panel is a sheet, or drawn inline because it is maximized: it covers the chat either way,
  // and the hooks stay as it changes shape, so its step in the history does too.
  const coversChat = useRightPanelSheetLayout();
  // A closed panel is still drawn while it slides out: its step goes at once.
  const open = props.open === true && coversChat;
  useBackClosesSheet(open, props.onCloseSheet, "right");
  useCloseOnNavigation(open, props.onCloseSheet);
  return <ChatRightPanel {...props} />;
};

/**
 * On a touch screen a navigation closes the panel over the chat; another sheet's own step is none. A
 * jump that stays on the page closes it by itself (`makeRoomForChat`).
 */
const useCloseOnNavigation = (open: boolean, close: () => void) => {
  const router = useRouter();
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const onNavigation = useEffectEvent(close);
  const active = open && coarsePointer;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the router's history while the panel covers the chat, to close it on a navigation
  useEffect(() => {
    if (!active) return;
    return router.history.subscribe(({ location, action }) => {
      if (action.type !== "PUSH" && action.type !== "REPLACE") return;
      if (!isSheetStep(location.state)) onNavigation();
    });
  }, [active, router]);
};
