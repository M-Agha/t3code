// Fork (Tundra on the phone): the parts a sheet uses when a finger can swipe it closed.
// FORK.md, "Tundra on the phone", "A swipe closes a sheet".
import { Drawer } from "@base-ui/react/drawer";
import {
  type ComponentProps,
  type CSSProperties,
  createContext,
  type TouchEvent as ReactTouchEvent,
  use,
  useRef,
  useState,
} from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";

export type SwipeSide = "left" | "right";

export const SwipeSideContext = createContext<SwipeSide | null>(null);

/** The edge the enclosing sheet can be swiped to, or null where it is upstream's plain sheet. */
export const useSheetSwipeSide = () => use(SwipeSideContext);

/**
 * The side when the sheet mounts on a touch screen, else null. Read once: the swipe is another root
 * component, so following the pointer later would remount everything in the sheet.
 */
export function useSwipeSideOnTouch(side: SwipeSide | undefined): SwipeSide | null {
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const [swipeSide] = useState(coarsePointer && side ? side : null);
  return swipeSide;
}

export function SwipeSheetRoot<Payload>({
  side,
  open,
  onOpenChange,
  onOpenChangeComplete,
  ...props
}: Drawer.Root.Props<Payload> & { side: SwipeSide }) {
  // A swiped sheet slides out first and tells its owner after: with panel animations off, as they
  // are by default, the owner takes the panel off the page at once, under the finger.
  const [leaving, setLeaving] = useState<Drawer.Root.ChangeEventDetails | null>(null);
  if (leaving && !open) setLeaving(null);
  return (
    <SwipeSideContext value={side}>
      <Drawer.Root
        {...props}
        open={open && !leaving}
        swipeDirection={side}
        onOpenChange={(next, eventDetails) => {
          if (eventDetails.reason !== "swipe") return onOpenChange?.(next, eventDetails);
          // Android and iOS take a finger over for their own edge gesture with a touchcancel, which
          // Base UI ends like a release: the sheet would close and Back would then leave the page.
          if (eventDetails.event.type === "touchcancel") return eventDetails.cancel();
          setLeaving(eventDetails);
        }}
        onOpenChangeComplete={(next) => {
          if (leaving) onOpenChange?.(false, leaving);
          onOpenChangeComplete?.(next);
        }}
      />
    </SwipeSideContext>
  );
}

/** Whether something under the finger keeps it from the browser: a drag handle, a remote screen. */
function ownsFinger(event: ReactTouchEvent<HTMLElement>): boolean {
  for (const node of event.nativeEvent.composedPath()) {
    if (node === event.currentTarget) return false;
    if (!(node instanceof Element)) continue;
    const { touchAction } = getComputedStyle(node);
    if (!/auto|manipulation|pan-(x|left|right)/.test(touchAction)) return true;
  }
  return false;
}

export function SwipeSheetViewport(props: Drawer.Viewport.Props) {
  return (
    <Drawer.Viewport
      {...props}
      // To Base UI: everything here handles up and down itself. So a finger's swipe waits until it
      // goes sideways (a terminal scrolls by its own moves, which Base UI does not see), and a mouse
      // or a pen, which select text, never swipe.
      data-base-ui-swipe-ignore="y"
      render={({ onTouchStart, ...viewport }) => (
        <div
          {...viewport}
          onTouchStart={(event) => {
            if (!ownsFinger(event)) onTouchStart?.(event);
          }}
        />
      )}
    />
  );
}

export function SwipeSheetPopup(props: Omit<Drawer.Popup.Props, "render" | "ref">) {
  return (
    <Drawer.Popup
      {...props}
      // The first control, as in the plain sheet; the drawer's own default is the popup.
      initialFocus
      // No CloseOnBack: the drawer holds Android's close watcher itself.
      render={(popup, { swiping }) => <ReleasesDrags {...popup} swiping={swiping} />}
    />
  );
}

/**
 * A browser that scrolls with a finger cancels its pointer, which ends the row drags and presses
 * waiting under it. The swipe holds the browser off, so it sends that cancel itself.
 */
function ReleasesDrags({ swiping, ...props }: ComponentProps<"div"> & { swiping: boolean }) {
  const pressed = useRef<number | null>(null);
  return (
    <div
      {...props}
      onPointerDownCapture={(event) => {
        pressed.current = event.pointerId;
      }}
      onPointerMoveCapture={({ pointerId, pointerType, isPrimary, target }) => {
        if (!swiping || pressed.current !== pointerId) return;
        pressed.current = null;
        target.dispatchEvent(
          new PointerEvent("pointercancel", { bubbles: true, pointerId, pointerType, isPrimary }),
        );
      }}
    />
  );
}

/**
 * The popup follows the finger, then leaves by its own edge at the speed the finger had. Not
 * important: Base UI holds the drag's inline transform until it has written that speed.
 */
export const SWIPE_POPUP_CLASS: Record<SwipeSide, string> = {
  left: "data-swipe-dismiss:[transform:translateX(-100%)]",
  right: "data-swipe-dismiss:[transform:translateX(100%)]",
};
export const SWIPE_POPUP_BASE_CLASS =
  "transition-[opacity,translate,transform] motion-reduce:transition-none duration-[calc(var(--drawer-swipe-strength,1)*var(--sheet-duration,200ms))] data-swipe-dismiss:translate-none! data-swipe-dismiss:opacity-100! data-swipe-dismiss:ease-out";
export const SWIPE_BACKDROP_CLASS =
  "opacity-[calc(1-var(--drawer-swipe-progress,0))] motion-reduce:transition-none duration-[var(--sheet-duration,200ms)] data-swiping:transition-none data-swipe-dismiss:opacity-0!";
/** With panel animations off, all but the swipe is instant: it still ends its own slide. */
export const SWIPE_INSTANT_POPUP_CLASS = "transition-[transform]";
export const SWIPE_INSTANT_BACKDROP_CLASS =
  "data-ending-style:opacity-100 data-starting-style:opacity-100";
/** The sheet's own duration. Not `transitionDuration`: Base UI sets the `transition` shorthand here. */
export const swipeDurationStyle = (durationMs: number | undefined): CSSProperties =>
  (durationMs ? { "--sheet-duration": `${durationMs}ms` } : {}) as CSSProperties;
