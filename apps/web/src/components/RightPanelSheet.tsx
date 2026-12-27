import { useRouter } from "@tanstack/react-router";
import { T } from "gt-react";
import { type ReactNode, useEffect, useEffectEvent } from "react";

import { isSheetStep, useBackClosesSheet } from "../hooks/useBackClosesSheet";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { usePinnedJumpStore } from "./chat/pinnedJumpStore";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "./ui/sheet";

export function RightPanelSheet(props: {
  animationDurationMs: number;
  children: ReactNode;
  open: boolean;
  onClose: () => void;
  /** The panel's thread: a pinned jump into another thread's chat leaves this sheet open. */
  threadKey: string;
}) {
  // Fork (Tundra on the phone): Back closes the Tracker (any right panel shown as a sheet).
  useBackClosesSheet(props.open, props.onClose);
  useCloseOnJumpIntoChat(props.open, props.threadKey, props.onClose);
  return (
    <Sheet
      swipeToClose="right"
      open={props.open}
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // Base UI's dismiss handler fires on held Esc repeats after a nested popup closes.
        if (eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
          return eventDetails.cancel();
        }
        props.onClose();
      }}
    >
      <SheetPopup
        transitionDurationMs={props.animationDurationMs}
        side="right"
        showCloseButton={false}
        keepMounted
        className="w-[min(42vw,28rem)] min-w-80 max-w-[28rem] max-[760px]:w-[min(88vw,24rem)] max-[760px]:min-w-0 wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>
            <T>Workspace panel</T>
          </SheetTitle>
        </SheetHeader>
        {props.children}
      </SheetPopup>
    </Sheet>
  );
}

/**
 * Fork (Tundra on the phone): on a touch screen, a jump into the chat (a navigation, or a pinned
 * jump into this panel's thread) closes the sheet over it; another sheet's own step is no jump.
 * FORK.md, "Back closes an open sheet".
 */
function useCloseOnJumpIntoChat(open: boolean, threadKey: string, close: () => void) {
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
}
