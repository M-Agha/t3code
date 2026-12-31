// Fork (Tundra on the phone): what sheet.tsx has for Base UI's Dialog. Each part is the dialog's own
// until a sheet asks for `swipeToClose` on a touch screen; then it is one a finger can swipe closed.
// FORK.md, "Tundra on the phone", "A swipe closes a sheet".
import { Dialog } from "@base-ui/react/dialog";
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

import { countUse } from "~/forkUse";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { isEditableFocused } from "~/lib/editableFocus";
import { focusOptions, focusRaisesKeyboardQuery } from "~/lib/focusKeyboard";
import { cn } from "~/lib/utils";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import {
  endPull,
  followPull,
  ownsFinger,
  type PullPhase,
  releasePointer,
  type SwipeSide,
  usePulledPopup,
  usePullPhase,
  useSheetUndecided,
} from "./swipe-open";

/** The edge the enclosing sheet can be swiped to, or null where it is upstream's plain sheet. */
const SwipeSideContext = createContext<SwipeSide | null>(null);

/**
 * The side when the sheet mounts on a touch screen, else null. Read once: the swipe is another root
 * component, so following the pointer later would remount everything in the sheet.
 */
function useSwipeSideOnTouch(side: SwipeSide | undefined): SwipeSide | null {
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const [swipeSide] = useState(coarsePointer && side ? side : null);
  return swipeSide;
}

function SwipeRoot<Payload>({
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
          countUse("phone-sheet-swipe");
          setLeaving(eventDetails);
        }}
        onOpenChangeComplete={(next) => {
          if (leaving) onOpenChange?.(false, leaving);
          if (!next) endPull(side);
          onOpenChangeComplete?.(next);
        }}
      />
    </SwipeSideContext>
  );
}

/** Whether something under the finger keeps it from the browser: a drag handle, a remote screen. */
function isTaken(event: ReactTouchEvent<HTMLElement>): boolean {
  for (const node of event.nativeEvent.composedPath()) {
    if (node === event.currentTarget) return false;
    if (!(node instanceof Element)) continue;
    if (ownsFinger(getComputedStyle(node))) return true;
  }
  return false;
}

function SwipeViewport(props: Drawer.Viewport.Props) {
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
            if (!isTaken(event)) onTouchStart?.(event);
          }}
        />
      )}
    />
  );
}

/** The page above the on-screen keyboard: no browser of a phone says whether that is up. */
const visibleSize = () => {
  const { width = 0, height = 0, scale = 1 } = window.visualViewport ?? {};
  return { width: Math.round(width * scale), height: height * scale };
};
/** As softwareKeyboard.ts: a browser's own bars are lower, every keyboard is higher. */
const KEYBOARD_HEIGHT = 150;

function SwipePopup({
  side,
  className,
  ...props
}: Omit<Drawer.Popup.Props, "render" | "ref" | "className"> & {
  side: SwipeSide;
  className: string;
}) {
  const popup = useRef<HTMLElement>(null);
  const phase = usePulledPopup(side, popup);
  const isUndecided = useSheetUndecided(side);
  const raisesKeyboard = useMediaQuery(focusRaisesKeyboardQuery());
  const before = useRef<{ element: Element | null; path: string } & ReturnType<typeof visibleSize>>(
    { element: null, path: "", width: 0, height: 0 },
  );
  /**
   * What had the focus before, if anything had: Base UI goes on to whatever had it last. On a phone a
   * text field only if the keyboard went down since: it would come up for someone who was not typing.
   */
  const focusBefore = () => {
    const { element, path, width, height } = before.current;
    const active = document.activeElement;
    if (active !== document.body && !popup.current?.contains(active)) return false;
    if (!(element instanceof HTMLElement) || element === document.body) return false;
    if (!raisesKeyboard || !isEditableFocused(element)) {
      const options = focusOptions(element);
      if (options.focusVisible !== false) return element;
      // In a microtask, as Base UI does it: until then the page behind the sheet takes no focus.
      queueMicrotask(() => element.focus(options));
      return false;
    }
    const now = visibleSize();
    const wasTyping = now.width === width && now.height - height > KEYBOARD_HEIGHT;
    // By its area: the message box folds up meanwhile, and its text with it.
    const area = element.closest<HTMLElement>("[data-workspace-area]")?.dataset.workspaceArea;
    if (wasTyping && area) requestWorkspaceFocus({ area, typingAt: path });
    return false;
  };
  return (
    <Drawer.Popup
      {...props}
      ref={(element) => {
        popup.current = element;
        return element ? followPull(element, side, true) : undefined;
      }}
      className={
        phase ? cn(className, PULLED_CLASS[phase], PULLED_POPUP_CLASS[side][phase]) : className
      }
      initialFocus={() => {
        before.current = {
          element: document.activeElement,
          path: window.location.pathname,
          ...visibleSize(),
        };
        // A finger may still let it go: the message box would lose the focus, the phone its keyboard.
        if (isUndecided) return false;
        // The first control, as in the plain sheet. Not where that may be a text field; and there an
        // element, never `true` or null, for speed: Base UI finds the first control by asking each one
        // whether it shows, which lays out every row that `content-visibility` leaves out.
        return raisesKeyboard ? popup.current : true;
      }}
      finalFocus={focusBefore}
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
        releasePointer(target, { pointerId, pointerType, isPrimary });
      }}
    />
  );
}

/**
 * The popup follows the finger, then leaves by its own edge at the speed the finger had. Not
 * important: Base UI holds the drag's inline transform until it has written that speed.
 */
const POPUP_SIDE_CLASS: Record<SwipeSide, string> = {
  left: "data-swipe-dismiss:[transform:translateX(-100%)]",
  right: "data-swipe-dismiss:[transform:translateX(100%)]",
};
/** `outline-none`: on a phone the popup itself has the focus. */
const POPUP_CLASS =
  "outline-none transition-[opacity,translate,transform] motion-reduce:transition-none duration-[calc(var(--drawer-swipe-strength,1)*var(--sheet-duration,200ms))] data-swipe-dismiss:translate-none! data-swipe-dismiss:opacity-100! data-swipe-dismiss:ease-out";
const BACKDROP_CLASS =
  "opacity-[calc(1-var(--drawer-swipe-progress,0))] motion-reduce:transition-none duration-[var(--sheet-duration,200ms)] data-swiping:transition-none data-swipe-dismiss:opacity-0!";

/** Opened by a finger (swipe-open.ts): it has its place from `--pull`, then slides the rest. */
const PULLED_CLASS: Record<PullPhase, string> = {
  following: "transition-none!",
  opening: "duration-[calc(var(--pull-rest,1)*var(--sheet-duration,200ms))]! ease-out",
  closing: "ease-out",
};
const PULLED_POPUP_CLASS: Record<SwipeSide, Record<PullPhase, string>> = {
  left: {
    following: "translate-none! opacity-100! [transform:translateX(calc((var(--pull,0)-1)*100%))]!",
    opening: "translate-none! opacity-100! [transform:translateX(0)]!",
    closing: "translate-none! opacity-100! [transform:translateX(-100%)]!",
  },
  right: {
    following: "translate-none! opacity-100! [transform:translateX(calc((1-var(--pull,0))*100%))]!",
    opening: "translate-none! opacity-100! [transform:translateX(0)]!",
    closing: "translate-none! opacity-100! [transform:translateX(100%)]!",
  },
};
const PULLED_BACKDROP_CLASS: Record<PullPhase, string> = {
  following: "opacity-[var(--pull,0)]!",
  opening: "opacity-100!",
  closing: "opacity-0!",
};

/** What sheet.tsx passes the two parts that animate: a class list and a style, never a function. */
interface Animated {
  readonly className?: string | undefined;
  readonly style?: CSSProperties | undefined;
}

/** Classes of sheet.tsx's instant sheet that would also stop the swipe's own slide. */
const without = (className = "", ...dropped: ReadonlyArray<string>) =>
  className
    .split(" ")
    .filter((name) => !dropped.includes(name))
    .join(" ");

/**
 * sheet.tsx gives its duration as `transitionDuration`, and Base UI sets the `transition` shorthand
 * here, so it becomes a variable. "0ms" is panel animations off: all but the swipe is instant then,
 * and the swipe still ends its own slide.
 */
const swipeStyle = ({ transitionDuration, ...style }: CSSProperties = {}) => {
  const instant = transitionDuration === "0ms";
  const duration =
    transitionDuration === undefined || instant ? {} : { "--sheet-duration": transitionDuration };
  return { instant, style: { ...duration, ...style } as CSSProperties };
};

type RootProps<Payload> = Omit<Dialog.Root.Props<Payload>, "handle" | "onOpenChange"> & {
  /**
   * A method, so that sheet.tsx may wrap it in a handler typed for the dialog's own reasons to close
   * and still hand on the drawer's two more ("swipe", "close-watcher") as they come.
   */
  onOpenChange?(open: boolean, eventDetails: Drawer.Root.ChangeEventDetails): void;
  /**
   * On a touch screen, a swipe to this edge closes the sheet. The sheet must be controlled (`open`),
   * or it is not told of a swipe; its popup must be `keepMounted` and takes no `render`: nothing
   * keeps the content while it closes otherwise.
   */
  swipeToClose?: SwipeSide;
};

function SheetRoot<Payload>({ swipeToClose, ...props }: RootProps<Payload>) {
  const swipeSide = useSwipeSideOnTouch(swipeToClose);
  if (swipeSide) return <SwipeRoot {...props} side={swipeSide} />;
  return (
    <SwipeSideContext value={null}>
      <Dialog.Root {...props} />
    </SwipeSideContext>
  );
}

function SheetBackdrop({ className, style, ...props }: SheetPrimitive.Backdrop.Props) {
  const swipe = swipeStyle(style);
  const swipeSide = use(SwipeSideContext);
  const phase = usePullPhase(swipeSide);
  if (!swipeSide) {
    return <Dialog.Backdrop {...props} className={className} style={style} />;
  }
  return (
    <Dialog.Backdrop
      {...props}
      ref={(element) => (element ? followPull(element, swipeSide, false) : undefined)}
      className={cn(
        swipe.instant
          ? cn(
              without(
                className,
                "transition-none!",
                "data-ending-style:opacity-100!",
                "data-starting-style:opacity-100!",
              ),
              BACKDROP_CLASS,
              "data-ending-style:opacity-100 data-starting-style:opacity-100",
            )
          : cn(className, BACKDROP_CLASS),
        phase && [PULLED_CLASS[phase], PULLED_BACKDROP_CLASS[phase]],
      )}
      style={swipe.style}
    />
  );
}

function SheetViewport(props: Dialog.Viewport.Props) {
  const Part = use(SwipeSideContext) ? SwipeViewport : Dialog.Viewport;
  return <Part {...props} />;
}

function SheetPopup({ className, style, ...props }: SheetPrimitive.Popup.Props) {
  const swipeSide = use(SwipeSideContext);
  const swipe = swipeStyle(style);
  if (!swipeSide) return <Dialog.Popup {...props} className={className} style={style} />;
  return (
    <SwipePopup
      {...props}
      side={swipeSide}
      className={
        swipe.instant
          ? cn(
              without(className, "transition-none!", "will-change-auto!"),
              POPUP_CLASS,
              POPUP_SIDE_CLASS[swipeSide],
              "transition-[transform]",
            )
          : cn(className, POPUP_CLASS, POPUP_SIDE_CLASS[swipeSide])
      }
      style={swipe.style}
    />
  );
}

/**
 * One object, not a name per part: a component this folder exports as `Root` is what the no-restyle
 * lint rule takes every other file's `<Root>` for.
 */
export const SheetPrimitive = {
  Root: SheetRoot,
  Backdrop: SheetBackdrop,
  Viewport: SheetViewport,
  Popup: SheetPopup,
  Portal: Dialog.Portal,
  Close: Dialog.Close,
  Title: Dialog.Title,
  Description: Dialog.Description,
};

// The types sheet.tsx names through it, as Base UI's Dialog has them.
export declare namespace SheetPrimitive {
  namespace Root {
    type Props<Payload> = RootProps<Payload>;
  }
  namespace Backdrop {
    type Props = Omit<Dialog.Backdrop.Props, keyof Animated> & Animated;
  }
  namespace Viewport {
    type Props = Dialog.Viewport.Props;
  }
  namespace Popup {
    type Props = Omit<Dialog.Popup.Props, keyof Animated> & Animated;
  }
  namespace Portal {
    type Props = Dialog.Portal.Props;
  }
  namespace Title {
    type Props = Dialog.Title.Props;
  }
  namespace Description {
    type Props = Dialog.Description.Props;
  }
}
