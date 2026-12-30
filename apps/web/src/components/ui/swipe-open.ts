// Fork (Tundra on the phone): a swipe over the page opens the sheet at that side, the swipe that
// closes it (swipe-sheet.tsx) backwards. FORK.md, "Tundra on the phone", "A swipe opens a sheet".
import { type RefObject, useEffect, useEffectEvent } from "react";
import { create } from "zustand";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { focusRaisesKeyboard } from "~/lib/focusKeyboard";

export type SwipeSide = "left" | "right";
/** Under the finger, or let go of and sliding to an end. */
export type PullPhase = "following" | "opening" | "closing";

interface Pull {
  readonly side: SwipeSide;
  readonly phase: PullPhase;
  /** Undoes the opening, once the sheet has slid out again. */
  readonly close: () => void;
}
/** The one sheet a finger is opening: a page has one such touch, and no sheet opens over another. */
const usePullStore = create<{ readonly pull: Pull | null }>(() => ({ pull: null }));

export const usePullPhase = (side: SwipeSide | null): PullPhase | null =>
  usePullStore(({ pull }) => (pull?.side === side ? pull.phase : null));

/** Whether the sheet at `side` is open under a finger that may still let it go. */
export const useSheetUndecided = (side: SwipeSide | null): boolean => {
  const phase = usePullPhase(side);
  return phase !== null && phase !== "opening";
};

/** What follows the finger, by variables of its own: each drawn sheet's popup and its backdrop. */
const followers = new Map<HTMLElement, { readonly side: SwipeSide; readonly isPopup: boolean }>();
/** `--pull`: 0 closed, 1 open. `--pull-rest`: the part of the slide's time still to go. */
let shown = { "--pull": 0, "--pull-rest": 1 };
const show = (next: Partial<typeof shown>) => {
  shown = { ...shown, ...next };
  for (const element of followers.keys()) paint(element);
};
const paint = (element: HTMLElement) => {
  for (const [name, value] of Object.entries(shown)) element.style.setProperty(name, `${value}`);
};
const popupAt = (side: SwipeSide) =>
  [...followers].find(([, follower]) => follower.side === side && follower.isPopup)?.[0];

/** For a `ref`: a sheet drawn while the finger is on its way takes its place at once. */
export const followPull = (element: HTMLElement, side: SwipeSide, isPopup: boolean) => {
  followers.set(element, { side, isPopup });
  paint(element);
  return () => {
    followers.delete(element);
    // A turn later: React's development build takes a new element's ref off and on again. Another
    // popup there is another sheet, which no finger has.
    if (isPopup) queueMicrotask(() => popupAt(side) === element || endPull(side));
  };
};

/** The sheet is gone, or open and at rest: it is an ordinary sheet again. */
export const endPull = (side: SwipeSide) => {
  if (usePullStore.getState().pull?.side === side) usePullStore.setState({ pull: null });
};
/** The sheet let go of has slid to its end. A closing one is over once its owner has taken it away. */
const settlePull = (side: SwipeSide) => {
  const { pull } = usePullStore.getState();
  if (pull?.side !== side) return;
  if (pull.phase === "opening") endPull(side);
  if (pull.phase === "closing") pull.close();
};

/**
 * As the sheet's button would: to its first control, or to itself, unless it has the focus already.
 * To itself alone where that control could be a text field that brings the keyboard up.
 */
const focusInto = (popup: HTMLElement | null) => {
  // Closed again since: it is only sliding out.
  if (!popup?.hasAttribute("data-open")) return;
  const hasFocus = () => popup.contains(document.activeElement);
  if (focusRaisesKeyboard()) return hasFocus() || popup.focus({ preventScroll: true });
  for (const element of popup.querySelectorAll<HTMLElement>("*")) {
    if (hasFocus()) return;
    // What is hidden or disabled takes no focus: then the next one is asked.
    if (element.tabIndex >= 0) element.focus();
  }
  if (!hasFocus()) popup.focus();
};

/** The phase of a sheet's pull, for its popup, whose own slide ends it. */
export function usePulledPopup(side: SwipeSide, popup: RefObject<HTMLElement | null>) {
  const phase = usePullPhase(side);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for the browser's own transition, which has no event where there is none to run
  useEffect(() => {
    if (phase === null || phase === "following") return;
    // A frame later: the sheet's owner may have asked for a place in it (workspaceFocus.ts), which comes
    // first, as it does where a button opens the sheet.
    if (phase === "opening") requestAnimationFrame(() => focusInto(popup.current));
    let isCurrent = true;
    const slides = popup.current?.getAnimations() ?? [];
    void Promise.allSettled(slides.map(({ finished }) => finished)).then(() => {
      if (isCurrent) settlePull(side);
    });
    return () => {
      isCurrent = false;
    };
  }, [phase, popup, side]);
  return phase;
}

/**
 * What a scrolling browser does to the pointer it takes over: it ends the drags and presses waiting
 * under the finger. A swipe holds the browser off, so it sends that itself.
 */
export const releasePointer = (
  target: EventTarget,
  {
    pointerId,
    pointerType,
    isPrimary,
  }: Pick<PointerEvent, "pointerId" | "pointerType" | "isPrimary">,
) =>
  target.dispatchEvent(
    new PointerEvent("pointercancel", { bubbles: true, pointerId, pointerType, isPrimary }),
  );

/** Whether an element keeps the browser from panning sideways: a drag handle, a remote screen. */
export const ownsFinger = ({ touchAction }: CSSStyleDeclaration) =>
  !/auto|manipulation|pan-(x|left|right)/.test(touchAction);

/** Android's and iOS's own Back start at an edge; a finger there is theirs. */
const EDGE = 24;
/** Far enough to tell a direction; Chrome holds back the moves of its first 15 px anyway. */
const DECIDED_AT = 8;
/** As HistorySwipeNavigation: a scroll drifts sideways, so sideways has to win clearly. */
const DOMINANCE = 2;
/** Base UI's flick, a mean speed in px/ms, which the closing swipe goes by. */
const FLICK = 0.5;
/** And no flick is shorter than this part of the sheet: a jab is no wish to open one. */
const LEAST = 1 / 8;
/** Android's long press. A finger that rested this long selects, or holds the button it is on. */
const HELD_MS = 400;

/** Not a toast, which says so itself (`aria-modal="false"`), as in workspaceFocus.ts. */
const LAYERS =
  '[role="dialog"]:not([aria-modal="false"]), [role="alertdialog"]:not([aria-modal="false"]), [role="menu"], [role="listbox"]';
const isLayerOpen = () =>
  [...document.querySelectorAll(LAYERS)].some((layer) => layer.checkVisibility());
const isTextSelected = () => document.getSelection()?.isCollapsed === false;

/** Whether nothing under the finger has a use of its own for a sideways move. */
function isFree(event: PointerEvent, page: Element): boolean {
  // A second finger's press ends what waited under the first: they would be measured as one.
  if (event.pointerType !== "touch" || !event.isPrimary) return false;
  // A zoomed page is read by moving it about.
  if ((window.visualViewport?.scale ?? 1) > 1) return false;
  if (event.clientX < EDGE || event.clientX > window.innerWidth - EDGE) return false;
  for (const node of event.composedPath()) {
    if (node === page) break;
    if (!(node instanceof Element)) continue;
    // A terminal scrolls by its own pointer moves; a text field, once typed in, moves its caret.
    if (node.matches('[data-thread-terminal-drawer], input[type="range"], [role="slider"]')) {
      return false;
    }
    const isEditable = node instanceof HTMLElement && node.isContentEditable;
    const isField = isEditable || node.matches("input, textarea, select");
    if (isField && node.contains(document.activeElement)) return false;
    const style = getComputedStyle(node);
    if (ownsFinger(style)) return false;
    // At its end too: the flick that brings a wide code block there is often one of several.
    if (/auto|scroll/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1)
      return false;
  }
  return !isLayerOpen();
}

interface Opener {
  readonly side: SwipeSide;
  /** What its button does, as far as it can be taken back. The answer is about what this opened. */
  readonly open: () => {
    readonly undo: () => void;
    /** The rest, once the finger has let go of an open sheet. */
    readonly stayed: () => void;
  };
  /** Whose sheet it is, where the page can go to another one's under the finger. */
  readonly owner?: string | undefined;
}

/** From the move that decided: the sheet follows this finger until it lifts. */
function follow(event: TouchEvent, { side, open }: Opener, isSameOwner: () => boolean) {
  const [finger] = event.changedTouches;
  const [target] = event.composedPath();
  if (!finger || !target) return;
  const startedAt = event.timeStamp;
  const pulledBy = (touch: Touch) => (touch.clientX - finger.clientX) * (side === "left" ? 1 : -1);
  // No popup yet while the panel is still being drawn for the first time.
  const width = () => popupAt(side)?.offsetWidth || window.innerWidth;
  const sameFinger = ({ changedTouches }: TouchEvent) =>
    [...changedTouches].find(({ identifier }) => identifier === finger.identifier);

  show({ "--pull": 0, "--pull-rest": 1 });
  const opened = open();
  // In the same turn: the sheet is not drawn open before it knows that a finger has it.
  const pull: Pull = { side, phase: "following", close: opened.undo };
  usePullStore.setState({ pull });

  // On what was touched, not on the page: once React takes that away, its events go nowhere else.
  const gesture = new AbortController();
  const onMove = (move: TouchEvent) => {
    if (move.cancelable) move.preventDefault();
    // The chat takes a finger's moves for a scroll of its own, and stops following a reply.
    move.stopPropagation();
    const touch = sameFinger(move);
    if (touch) show({ "--pull": Math.min(1, pulledBy(touch) / width()) });
  };
  const onEnd = (end: TouchEvent) => {
    const touch = sameFinger(end);
    if (!touch) return;
    gesture.abort();
    // Its sheet went away under the finger, or shows another thread's panel by now, which stays.
    if (usePullStore.getState().pull !== pull || !isSameOwner()) {
      opened.undo();
      return endPull(side);
    }
    const distance = pulledBy(touch);
    const speed = distance / (end.timeStamp - startedAt);
    const isFarOrFast = distance > width() / 2 || (speed >= FLICK && distance >= width() * LEAST);
    // The whole pull: a thumb's arc is a swipe, a scroll that began sideways is none.
    const isSideways = distance > Math.abs(touch.clientY - finger.clientY);
    // The system takes a finger for its own gesture with a touchcancel: then nothing opens.
    const stays = end.type === "touchend" && isFarOrFast && isSideways;
    if (stays) show({ "--pull-rest": 1 - Math.min(0.9, distance / width()) });
    usePullStore.setState({ pull: { ...pull, phase: stays ? "opening" : "closing" } });
    if (stays) opened.stayed();
    if (popupAt(side)?.offsetWidth) return;
    settlePull(side);
    endPull(side);
  };
  const options = { signal: gesture.signal, passive: false, capture: true };
  for (const [type, listener] of [
    ["touchmove", onMove],
    ["touchend", onEnd],
    ["touchcancel", onEnd],
  ] as const) {
    target.addEventListener(
      type,
      (heard) => heard instanceof TouchEvent && listener(heard),
      options,
    );
  }
}

/**
 * On a touch screen, while `enabled` (the sheet is closed), a finger that goes over the page away from
 * `side` opens the sheet there. The move listener may stop the browser's scroll, so a scroll waits for
 * the page's thread to start, and it is here only while a sheet can open.
 */
export function useSwipeOpensSheet(
  opener: Opener,
  {
    enabled,
    isOffered,
  }: {
    readonly enabled: boolean;
    readonly isOffered?: (page: Element, touched: Node) => boolean;
  },
): void {
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const listening = enabled && coarsePointer;
  const { side } = opener;
  const open = useEffectEvent(opener.open);
  const currentOwner = useEffectEvent(() => opener.owner);
  const offered = useEffectEvent(isOffered ?? (() => true));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- native touch listeners on the page: React's own are passive and cannot hold a scroll off
  useEffect(() => {
    const page = document.querySelector('[data-slot="sidebar-wrapper"]');
    if (!listening || !page) return;
    let pressed: PointerEvent | null = null;
    const onDown = (event: Event) => {
      if (!(event instanceof PointerEvent) || !(event.target instanceof Node)) return;
      pressed = isFree(event, page) && offered(page, event.target) ? event : null;
    };
    const onMove = (event: Event) => {
      if (!pressed || !(event instanceof TouchEvent)) return;
      const [touch] = event.touches;
      const from = pressed;
      if (!touch) return;
      const along = (touch.clientX - from.clientX) * (side === "left" ? 1 : -1);
      const across = Math.abs(touch.clientY - from.clientY);
      const isOneFinger = event.touches.length === 1 && event.cancelable;
      if (isOneFinger && Math.hypot(along, across) < DECIDED_AT) return;
      // Decided once: whatever this finger does later, it stays the browser's or the sheet's.
      pressed = null;
      if (!isOneFinger || along < DOMINANCE * across) return;
      if (event.timeStamp - from.timeStamp > HELD_MS) return;
      if (isTextSelected()) return;
      releasePointer(event.composedPath()[0] ?? page, from);
      // Here, not only where the touch landed: that may be the page itself, whose listeners are set.
      event.preventDefault();
      const owner = currentOwner();
      follow(event, { side, open: () => open() }, () => currentOwner() === owner);
    };
    page.addEventListener("pointerdown", onDown, { capture: true, passive: true });
    page.addEventListener("touchmove", onMove, { capture: true, passive: false });
    return () => {
      page.removeEventListener("pointerdown", onDown, { capture: true });
      page.removeEventListener("touchmove", onMove, { capture: true });
    };
  }, [listening, side]);
}
