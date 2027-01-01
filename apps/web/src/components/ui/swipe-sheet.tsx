// Fork (Tundra on the phone): what sheet.tsx has for Base UI's Dialog. Each part is the dialog's own
// until a sheet asks for `swipeToClose` on a touch screen; then it is one a finger can swipe closed.
// FORK.md, "Tundra on the phone", "A swipe closes a sheet".
import { Dialog } from "@base-ui/react/dialog";
import { Drawer } from "@base-ui/react/drawer";
import {
  Activity,
  type ComponentProps,
  type CSSProperties,
  createContext,
  type RefObject,
  type TouchEvent as ReactTouchEvent,
  use,
  useLayoutEffect,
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
  afterFrame,
  endLanding,
  endLeaving,
  endPull,
  followPull,
  followDim,
  glideByPress,
  glidesByPress,
  glideClosed,
  hearFinger,
  KEPT_MARK,
  landByPress,
  markOut,
  ownsFinger,
  type PullPhase,
  releasePointer,
  restKept,
  type SwipeSide,
  useKeptShown,
  usePulledPopup,
  usePullPhase,
  useSheetUndecided,
} from "./swipe-open";

/** The edge the enclosing sheet can be swiped to, or null where it is upstream's plain sheet. */
const SwipeSideContext = createContext<SwipeSide | null>(null);
/** Whether the enclosing sheet makes none of what it holds while closed (`restsClosed`). */
const RestsClosedContext = createContext(false);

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
  // What Base UI is told: on a touch screen a frame behind the sheet's owner. A button, Back or Escape
  // sends the sheet on its glide first, and what opening or closing costs the page comes behind it.
  const [told, setTold] = useState(open);
  // A sheet swiped closed has slid out before its owner heard: nothing is left to wait a frame for.
  if (leaving && !open && told) setTold(false);
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const pressedFrom = useRef<PressedFrom | null>(null);
  const glides = coarsePointer && open !== undefined;
  const waits = glides && told !== open && glidesByPress(side, open);
  // Nothing to glide (a sheet not drawn ahead, reduced motion): Base UI hears at once, as on a desktop.
  if (glides && told !== open && !waits) setTold(open);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the browser's own animation, then waits a frame for it: neither has a React event
  useLayoutEffect(() => {
    if (!waits) return;
    pressedFrom.current = { ...focusNow(), open };
    glideByPress(side, open);
    // Not taken back if the owner changes its mind within the frame: this runs again from there.
    afterFrame(() => {
      if (open) landByPress(side);
      setTold(open);
    });
  }, [waits, open, side]);
  const shown = waits ? told : open;
  return (
    <SwipeSideContext value={side}>
      <PressedFromContext value={pressedFrom}>
        <Drawer.Root
          {...props}
          open={shown && !leaving}
          swipeDirection={side}
          onOpenChange={(next, eventDetails) => {
            // Escape, a tap beside, its own button: the owner may refuse (a held key, a search that
            // Escape closes first), so it hears at once. Its close then glides as its own button's does.
            if (eventDetails.reason !== "swipe") return onOpenChange?.(next, eventDetails);
            // Android and iOS take a finger over for their own edge gesture with a touchcancel, which
            // Base UI ends like a release: the sheet would close and Back would then leave the page.
            if (eventDetails.event.type === "touchcancel") return eventDetails.cancel();
            countUse("phone-sheet-swipe");
            // The glide first, then what the close costs the page.
            glideClosed(side, eventDetails.event.timeStamp);
            afterFrame(() => setLeaving(eventDetails));
          }}
          onOpenChangeComplete={(next) => {
            // Before its owner hears: a sheet swiped out is closed, and no longer on its way.
            if (!next) endLeaving(side);
            if (leaving) onOpenChange?.(false, leaving);
            if (!next) endPull(side);
            if (!next) restKept(side);
            else markOut(side);
            if (next) endLanding(side);
            onOpenChangeComplete?.(next);
          }}
        />
      </PressedFromContext>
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

/**
 * What dims the page behind a sheet on a touch screen: the strength sheet.tsx gives its backdrop, which
 * Base UI draws for no sheet here (each is nested in the page's own dialog root). No blur: it would be
 * drawn anew at every frame the sheet moves. A layer of its own (`will-change`), or each step of its
 * fade draws the whole screen again; none while its sheet rests closed, where it has no box.
 */
const DIM_CLASS =
  "pointer-events-none absolute inset-0 bg-background/60 opacity-0 will-change-[opacity] in-data-open:opacity-100";

function SwipeViewport(props: Drawer.Viewport.Props) {
  const side = use(SwipeSideContext);
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const dims = coarsePointer ? side : null;
  return (
    <Drawer.Viewport
      {...props}
      // To Base UI: everything here handles up and down itself. So a finger's swipe waits until it
      // goes sideways (a terminal scrolls by its own moves, which Base UI does not see), and a mouse
      // or a pen, which select text, never swipe.
      data-base-ui-swipe-ignore="y"
      // Not `hidden`: a closed sheet is kept drawn. It takes no pointer: Base UI's style.
      render={({ onTouchStart, hidden: _hidden, children, ...viewport }, { nested }) => (
        <div
          {...viewport}
          onTouchStart={(event) => {
            if (!isTaken(event)) onTouchStart?.(event);
          }}
        >
          {/* A sheet that is not nested has Base UI's backdrop, which follows the finger itself. */}
          {dims && nested ? (
            <div
              aria-hidden
              data-slot="sheet-dim"
              ref={(element) => (element ? followDim(dims, element) : undefined)}
              className={DIM_CLASS}
            />
          ) : null}
          {children}
        </div>
      )}
    />
  );
}

/** The page above the on-screen keyboard: no browser of a phone says whether that is up. */
const visibleSize = () => {
  const { width = 0, height = 0, scale = 1 } = window.visualViewport ?? {};
  return { width: Math.round(width * scale), height: height * scale };
};
/** What has the focus, where, and how much of the page shows: what a sheet goes back to as it closes. */
const focusNow = () => ({
  element: document.activeElement,
  path: window.location.pathname,
  ...visibleSize(),
});
/**
 * The same as a press sent the sheet on its glide, in or out (`open`). Base UI asks a frame later. By
 * then the button pressed has lost the focus where the page leaves it out beside its open sheet, and
 * a closing press may have sent it on: upstream's close of the panel asks it for the chat.
 */
type PressedFrom = ReturnType<typeof focusNow> & { readonly open: boolean };
const PressedFromContext = createContext<RefObject<PressedFrom | null> | null>(null);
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
  const restsClosed = use(RestsClosedContext);
  const isShown = useKeptShown(side);
  const isUndecided = useSheetUndecided(side);
  const raisesKeyboard = useMediaQuery(focusRaisesKeyboardQuery());
  const pressedFromRef = use(PressedFromContext);
  const before = useRef<ReturnType<typeof focusNow>>({
    element: null,
    path: "",
    width: 0,
    height: 0,
  });
  /**
   * What had the focus before, if anything had: Base UI goes on to whatever had it last. On a phone a
   * text field only if the keyboard went down since: it would come up for someone who was not typing.
   */
  const focusBefore = () => {
    const { element, path, width, height } = before.current;
    const pressed = pressedFromRef?.current;
    if (pressedFromRef) pressedFromRef.current = null;
    const active = pressed?.open === false ? pressed.element : document.activeElement;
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
        const pressed = pressedFromRef?.current;
        before.current = pressed?.open ? pressed : focusNow();
        if (pressedFromRef) pressedFromRef.current = null;
        // A finger may still let it go: the message box would lose the focus, the phone its keyboard.
        if (isUndecided) return false;
        // The first control, as in the plain sheet. Not where that may be a text field; and there an
        // element, never `true` or null, for speed: Base UI finds the first control by asking each one
        // whether it shows, which lays out every row that `content-visibility` leaves out.
        return raisesKeyboard ? popup.current : true;
      }}
      finalFocus={focusBefore}
      // No CloseOnBack: the drawer holds Android's close watcher itself.
      render={({ hidden, children, ...popup }, { swiping }) => {
        const rests = restsClosed && hidden === true && !isShown;
        return (
          <ReleasesDrags
            {...popup}
            onTouchStartCapture={(event) => hearFinger(side, event.nativeEvent)}
            {...(hidden === true ? keptReady(side, popup.className) : {})}
            swiping={swiping}
          >
            {restsClosed ? (
              // Made ahead at low priority, with no effect running: nothing in it subscribes, asks,
              // counts or takes the focus until a finger or its button shows it.
              <Activity mode={rests ? "hidden" : "visible"}>{children}</Activity>
            ) : (
              children
            )}
          </ReleasesDrags>
        );
      }}
    />
  );
}

/**
 * A closed sheet stays drawn, beside the page, where `hidden` took it off (swipe-open.ts). To
 * everything but a finger's swipe it is as gone as before: nothing in it takes the focus, a key, a
 * pointer or a screen reader (`inert`), and it is no dialog to whoever looks for an open one.
 */
const keptReady = (side: SwipeSide, className: string | undefined) => ({
  [KEPT_MARK]: "",
  inert: true,
  "aria-hidden": true,
  role: undefined,
  "aria-modal": undefined,
  className: cn(className, KEPT_CLASS[side]),
});
// `pointer-events-auto`: Base UI gives a closed sheet's viewport none, which the whole sheet would
// inherit and restyle for as it opens, under its glide. Not important: a glide let go of is an
// animation, which an important rule overrides. By two attributes: Base UI leaves
// `data-swipe-dismiss` on a sheet swiped closed, and that rule's place (POPUP_SIDE_CLASS) has one.
const KEPT_CLASS: Record<SwipeSide, string> = {
  left: "pointer-events-auto translate-none! opacity-100! transition-none! data-kept-ready:data-closed:[transform:translateX(calc((var(--kept-pull,0)-1)*100%))]",
  right:
    "pointer-events-auto translate-none! opacity-100! transition-none! data-kept-ready:data-closed:[transform:translateX(calc((1-var(--kept-pull,0))*100%))]",
};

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
/**
 * `outline-none`: on a phone the popup itself has the focus. `data-glides-out` (swipe-open.ts): on
 * its glide out a sheet is closed for Base UI, which would fade and shift it under the glide.
 */
const POPUP_CLASS =
  "outline-none transition-[opacity,translate,transform] motion-reduce:transition-none duration-[calc(var(--drawer-swipe-strength,1)*var(--sheet-duration,200ms))] data-swipe-dismiss:translate-none! data-swipe-dismiss:opacity-100! data-swipe-dismiss:ease-out data-glides-out:translate-none! data-glides-out:opacity-100! data-glides-out:transition-none!";
const BACKDROP_CLASS =
  "opacity-[calc(1-var(--drawer-swipe-progress,0))] motion-reduce:transition-none duration-[var(--sheet-duration,200ms)] data-swiping:transition-none data-swipe-dismiss:opacity-0!";

/** Opened by a finger (swipe-open.ts): it has its place from `--pull`, then slides the rest. */
const PULLED_CLASS: Record<PullPhase, string> = {
  following: "transition-none!",
  opening: "duration-[calc(var(--pull-rest,1)*var(--sheet-duration,200ms))]! ease-out",
  closing: "ease-out",
  landing: "transition-none!",
};
const PULLED_POPUP_CLASS: Record<SwipeSide, Record<PullPhase, string>> = {
  left: {
    following: "translate-none! opacity-100! [transform:translateX(calc((var(--pull,0)-1)*100%))]!",
    opening: "translate-none! opacity-100! [transform:translateX(0)]!",
    closing: "translate-none! opacity-100! [transform:translateX(-100%)]!",
    landing: "translate-none! opacity-100!",
  },
  right: {
    following: "translate-none! opacity-100! [transform:translateX(calc((1-var(--pull,0))*100%))]!",
    opening: "translate-none! opacity-100! [transform:translateX(0)]!",
    closing: "translate-none! opacity-100! [transform:translateX(100%)]!",
    landing: "translate-none! opacity-100!",
  },
};
const PULLED_BACKDROP_CLASS: Record<PullPhase, string> = {
  following: "opacity-[var(--pull,0)]!",
  opening: "opacity-100!",
  closing: "opacity-0!",
  landing: "opacity-100!",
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
  /**
   * Closed, the sheet is there for a finger but what it holds is neither drawn
   * nor running (React's `Activity`, hidden). For a sheet whose owner mounts it ahead.
   */
  restsClosed?: boolean;
};

function SheetRoot<Payload>({ swipeToClose, restsClosed = false, ...props }: RootProps<Payload>) {
  const swipeSide = useSwipeSideOnTouch(swipeToClose);
  if (swipeSide) {
    return (
      <RestsClosedContext value={restsClosed}>
        <SwipeRoot {...props} side={swipeSide} />
      </RestsClosedContext>
    );
  }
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
