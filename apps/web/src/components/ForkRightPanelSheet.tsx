// Fork (Tundra on the phone): upstream's right panel sheet, which Back and a jump into the chat close.
// FORK.md, "Back closes an open sheet".
import { useRouter } from "@tanstack/react-router";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { type ComponentProps, useEffect, useEffectEvent } from "react";

import { isSheetStep, useBackClosesSheet } from "../hooks/useBackClosesSheet";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { usePinnedJumpStore } from "./chat/pinnedJumpStore";
import { RightPanelSheet } from "./RightPanelSheet";

export const ForkRightPanelSheet = ({
  threadRef,
  ...props
}: ComponentProps<typeof RightPanelSheet> & {
  /** The panel's thread: a pinned jump into another thread's chat leaves this sheet open. */
  readonly threadRef: ScopedThreadRef;
}) => {
  useBackClosesSheet(props.open, props.onClose);
  useCloseOnJumpIntoChat(props.open, scopedThreadKey(threadRef), props.onClose);
  return <RightPanelSheet {...props} />;
};

/**
 * Fork (Tundra on the phone): on a touch screen, a jump into the chat (a navigation, or a pinned
 * jump into this panel's thread) closes the sheet over it; another sheet's own step is no jump.
 * FORK.md, "Back closes an open sheet".
 */
const useCloseOnJumpIntoChat = (open: boolean, threadKey: string, close: () => void) => {
  const router = useRouter();
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const onJump = useEffectEvent(close);
  const active = open && coarsePointer;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to the router's history and the pinned-jump store while the sheet is open, to close it on a jump
  useEffect(() => {
    if (!active) return;
    const offHistory = router.history.subscribe(({ location, action }) => {
      if (action.type !== "PUSH" && action.type !== "REPLACE") return;
      if (!isSheetStep(location.state)) onJump();
    });
    const offJump = usePinnedJumpStore.subscribe((state, previous) => {
      if (state.jump === null || state.jump === previous.jump) return;
      if (state.jump.threadKey === threadKey) onJump();
    });
    return () => {
      offHistory();
      offJump();
    };
  }, [active, router, threadKey]);
};
