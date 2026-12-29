// Fork (Tundra on the phone): FORK.md, "Tundra on the phone", "A long press on Send".
import {
  alternateComposerDispatchAction,
  type ActiveTurnComposerAction,
} from "@t3tools/client-runtime/state/composer-dispatch";
import { useState, type CSSProperties, type PointerEventHandler } from "react";

import { countUse } from "~/forkUse";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isMacPlatform } from "~/lib/utils";

/** The phone apps' long press (`LONG_PRESS_SECONDS` in mobile-nitro's Pressable). */
const HOLD_MS = 500;

/** No text selection (Chromium reads Safari's name for it too) and no iOS callout under the finger. */
const HOLD_STYLE: CSSProperties = { WebkitTouchCallout: "none", WebkitUserSelect: "none" };

const holdClicks = new WeakSet<Event>();

/** Whether this click asks for the other action, for a button that gives a mouse's modifiers no meaning. */
export const isHoldClick = (event: { readonly nativeEvent: Event }) =>
  holdClicks.has(event.nativeEvent);

/** What a held Send does instead of the default, or null where it has only the one thing to do. */
export const heldSendAction = (input: {
  readonly running: boolean;
  readonly canSteer: boolean;
  readonly isEditingQueuedMessage: boolean;
  readonly followUpBehavior: "queue" | "steer";
}): ActiveTurnComposerAction | null =>
  input.running && input.canSteer && !input.isEditingQueuedMessage
    ? alternateComposerDispatchAction(input.followUpBehavior)
    : null;

/**
 * A finger held on Send: `held` once it passes the limit, and on release one click with the desktop's
 * modifier, or a plain one while Send has no other action. Sliding off or a scroll drops it. Before
 * the limit nothing is kept from the browser, which alone knows whether a finger that drifted made a
 * tap. `props` go on the button, after the `onPointerDown` they take over.
 */
export function useSendHold(
  action: ActiveTurnComposerAction | null,
  ownPointerDown?: PointerEventHandler<HTMLButtonElement>,
) {
  const [held, setHeld] = useState(false);
  // Read when it counts: a turn can end under the finger.
  const readAction = useStableCallback(() => action);

  const onPointerDown: PointerEventHandler<HTMLButtonElement> = (event) => {
    ownPointerDown?.(event);
    // Only a touch's own events tell of the lift.
    if (event.pointerType !== "touch" || !event.isPrimary || !window.TouchEvent) return;
    const button = event.currentTarget;
    const finger = new AbortController();
    const { signal } = finger;
    let state: "pressed" | "gone" | "held" | "dropped" = "pressed";
    const hold = () => {
      // A disabled button still hears a finger.
      if (state !== "pressed" || button.disabled) return;
      clearTimeout(timer);
      state = "held";
      setHeld(true);
      if (readAction() !== null) navigator.vibrate?.(10);
    };
    const timer = setTimeout(hold, HOLD_MS);
    const drop = () => {
      clearTimeout(timer);
      if (state === "pressed") state = "gone";
      if (state === "held") state = "dropped";
      setHeld(false);
    };
    const slide = (move: PointerEvent) => {
      // The button has the finger captured, so no pointerleave tells that it slid off.
      const { left, right, top, bottom } = button.getBoundingClientRect();
      const { clientX: x, clientY: y } = move;
      if (x < left || x > right || y < top || y > bottom) drop();
    };
    // The browser's own long press, which on Android comes after 400 ms and takes the click with it.
    const longPress = (menu: Event) => {
      menu.preventDefault();
      hold();
    };
    const lift = (touch: TouchEvent) => {
      const sends = state === "held";
      // The browser's own click: a second send after a hold, an unwanted one after a slide.
      if (sends || state === "dropped") touch.preventDefault();
      finger.abort();
      drop();
      if (!sends) return;
      const other = readAction() !== null;
      const modifier = isMacPlatform(navigator.platform) ? "metaKey" : "ctrlKey";
      const click = new MouseEvent("click", { bubbles: true, cancelable: true, [modifier]: other });
      if (other) {
        countUse("phone-send-hold");
        holdClicks.add(click);
      }
      button.dispatchEvent(click);
    };
    const taken = () => {
      finger.abort();
      drop();
    };
    button.addEventListener("pointermove", slide, { signal });
    // A scroll ends the pointer but not the touch; the system taking the finger ends both.
    button.addEventListener("pointercancel", drop, { signal });
    button.addEventListener("contextmenu", longPress, { signal });
    button.addEventListener("touchend", lift, { signal, passive: false });
    button.addEventListener("touchcancel", taken, { signal });
  };

  return { held, props: { onPointerDown, style: HOLD_STYLE } };
}
