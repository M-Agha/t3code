export const SELECTION_MULTI_CLICK_INTERVAL_MS = 500;
const SELECTION_SCROLL_SETTLE_MS = 150;
// Fork (Cite with a finger): how long a finger's selection stands still before its actions show.
const TOUCH_SELECTION_SETTLE_MS = 250;
// Fork: the room a touch browser's own bar takes above a selection, and its handles under each end.
const TOUCH_BROWSER_BAR = 64;
const TOUCH_HANDLE = 36;
const SELECTION_TOOLBAR_GAP = 6;
const SELECTION_TOOLBAR_MARGIN = 8;
// Where the cursor lands inside the toolbar: on its first action, past the border and padding.
const RELEASE_INSET = { x: 16, y: 14 };

export type SelectionPoint = { x: number; y: number };

type SelectionToolbarSpace = {
  bounds: SelectionRect;
  viewport: { width: number; height: number };
};

/** The widest a selection toolbar can be inside the visible part of `bounds`. */
export function resolveSelectionToolbarMaxWidth({ bounds, viewport }: SelectionToolbarSpace) {
  const width = Math.min(bounds.right, viewport.width) - Math.max(bounds.left, 0);
  return Math.max(0, width - 2 * SELECTION_TOOLBAR_MARGIN);
}

/**
 * Places a selection toolbar with its first action under `release`, where a mouse drag let go.
 * Near the right edge it drops just below `release` instead, so a later action is never under the
 * cursor. Without `release` (keyboard, touch, multi-click, scroll restore) it sits above the
 * selection at `anchorLeft`, or below it. It stays inside `bounds` and the window.
 */
export function resolveSelectionToolbarPosition(
  options: SelectionToolbarSpace & {
    selection: { top: number; bottom: number };
    anchorLeft: number;
    release?: SelectionPoint | null;
    /** Fork: below the selection's handles, or above the browser's own bar. */
    touch?: boolean;
    size: { width: number; height: number };
  },
) {
  const { bounds, selection, anchorLeft, release, size, viewport } = options;
  const minLeft = Math.max(bounds.left, 0) + SELECTION_TOOLBAR_MARGIN;
  const maxLeft = Math.min(bounds.right, viewport.width) - SELECTION_TOOLBAR_MARGIN - size.width;
  const minTop = Math.max(bounds.top, 0) + SELECTION_TOOLBAR_MARGIN;
  const maxTop = Math.min(bounds.bottom, viewport.height) - SELECTION_TOOLBAR_MARGIN - size.height;
  const x = Math.max(
    minLeft,
    Math.min(release ? release.x - RELEASE_INSET.x : anchorLeft, maxLeft),
  );
  if (release) {
    const onCursor = release.y - RELEASE_INSET.y;
    if (release.x - RELEASE_INSET.x <= maxLeft && onCursor >= minTop && onCursor <= maxTop) {
      return { x, y: onCursor };
    }
    const below = release.y + SELECTION_TOOLBAR_GAP;
    const above = release.y - SELECTION_TOOLBAR_GAP - size.height;
    // A drag can let go over the composer or above the timeline.
    return { x, y: Math.max(minTop, Math.min(below <= maxTop ? below : above, maxTop)) };
  }
  if (options.touch) {
    const under = Math.min(selection.bottom, bounds.bottom) + TOUCH_HANDLE;
    const over = Math.max(selection.top, bounds.top) - TOUCH_BROWSER_BAR - size.height;
    return { x, y: under <= maxTop ? under : over >= minTop ? over : Math.max(minTop, maxTop) };
  }
  const above = Math.max(selection.top, bounds.top) - SELECTION_TOOLBAR_GAP - size.height;
  const below = Math.min(selection.bottom, bounds.bottom) + SELECTION_TOOLBAR_GAP;
  return {
    x,
    // A selection that fills the viewport leaves room on neither side, so the toolbar pins to its top.
    y: above >= minTop ? above : below <= maxTop ? below : minTop,
  };
}

type SelectionRect = { left: number; top: number; right: number; bottom: number };

/** The boxes that clip `element`'s content, from itself up to but excluding `until`. */
export function selectionClipRects(element: Element | null, until: Element | null = null) {
  const clips: SelectionRect[] = [];
  for (let current = element; current && current !== until; current = current.parentElement) {
    const style = getComputedStyle(current);
    const clipX = style.overflowX !== "visible";
    const clipY = style.overflowY !== "visible";
    if (!clipX && !clipY) continue;
    const bounds = current.getBoundingClientRect();
    const left = bounds.left + current.clientLeft;
    const top = bounds.top + current.clientTop;
    clips.push({
      left: clipX ? left : -Infinity,
      right: clipX ? left + current.clientWidth : Infinity,
      top: clipY ? top : -Infinity,
      bottom: clipY ? top + current.clientHeight : Infinity,
    });
  }
  return clips;
}

export function isSelectionRectVisible(rect: SelectionRect, clips: readonly SelectionRect[]) {
  const { left, top, right, bottom } = intersectSelectionRects(rect, clips);
  return right > left && bottom > top;
}

export function intersectSelectionRects(rect: SelectionRect, clips: readonly SelectionRect[]) {
  let { left, top, right, bottom } = rect;
  for (const clip of clips) {
    left = Math.max(left, clip.left);
    top = Math.max(top, clip.top);
    right = Math.min(right, clip.right);
    bottom = Math.min(bottom, clip.bottom);
  }
  return { left, top, right, bottom };
}

/**
 * Interactive popovers pass getActionElement to keep editing their fields from replacing the
 * captured source selection.
 */
export function observeSelectionActions({
  element,
  getActionElement,
  restoreAfterScroll = false,
  immediateMultiClick = false,
  onSelection,
  onDismiss,
}: {
  element: HTMLElement;
  getActionElement?: () => HTMLElement | null;
  restoreAfterScroll?: boolean;
  /**
   * Show double- and triple-click selections at once instead of waiting out the multi-click
   * interval. The action must then sit clear of the spot where a following click lands.
   */
  immediateMultiClick?: boolean;
  /**
   * `release` is where a single-click mouse or pen drag let go; null for every other selection.
   * Fork: `touch` says a finger made it, so the browser draws a bar and handles of its own.
   */
  onSelection: (release: SelectionPoint | null, touch: boolean) => void;
  onDismiss: (reason: "interaction" | "cancel") => void;
}) {
  const document = element.ownerDocument;
  const view = document.defaultView!;
  let pointerDown = false;
  let gestureActive = false;
  let dismissed = false;
  let restorable = false;
  let restoreOnFocus = false;
  let release: SelectionPoint | null = null;
  let timer: number | null = null;
  let frame: number | null = null;
  // Fork: the last press in `element` was a finger's. It sends no mouseup, its `contextmenu` comes
  // before, after or without the selection, and a dragged handle sends only `selectionchange`: the
  // selection alone decides, from its first change after the press (`dismissed`) until the next press.
  let touch = false;
  let actionPressed = false;
  let shownAtPress = false;

  const isActionTarget = (target: EventTarget | null) =>
    target !== null && (getActionElement?.()?.contains(target as Node) ?? false);

  const cancelPending = () => {
    if (timer !== null) view.clearTimeout(timer);
    if (frame !== null) view.cancelAnimationFrame(frame);
    timer = frame = null;
  };
  const cancel = () => {
    cancelPending();
    pointerDown = gestureActive = false;
    dismissed = true;
    restorable = restoreOnFocus = false;
  };
  const dismiss = () => {
    cancel();
    onDismiss("cancel");
  };
  const onContextMenu = () => {
    if (touch) return;
    cancel();
    onDismiss("interaction");
  };
  const schedule = (delay: number, point: SelectionPoint | null = null) => {
    restorable = true;
    release = point;
    cancelPending();
    timer = view.setTimeout(() => {
      timer = null;
      frame = view.requestAnimationFrame(() => {
        frame = null;
        onSelection(point, touch);
      });
    }, delay);
  };
  /** Fork: hides the actions until the finger is up and the selection has stood still. */
  const settleTouch = () => {
    cancelPending();
    onDismiss("cancel");
    dismissed = false;
    if (!pointerDown) schedule(TOUCH_SELECTION_SETTLE_MS);
  };
  const onPointerDown = (event: PointerEvent) => {
    if (!event.isPrimary) return;
    actionPressed = isActionTarget(event.target);
    if (actionPressed) {
      cancel();
      return;
    }
    cancelPending();
    pointerDown = event.button === 0;
    const inside = element.contains(event.target as Node);
    shownAtPress = touch && !dismissed;
    touch = inside && event.pointerType === "touch";
    gestureActive = false;
    dismissed = true;
    restorable = restoreOnFocus = false;
    if (inside) onDismiss("interaction");
    else if (getActionElement?.()) onDismiss("cancel");
  };
  const onSelectionStart = (event: PointerEvent) => {
    if (!event.isPrimary || touch) return;
    const target = event.target as Element | null;
    if (target?.closest("button, [role=button]")) return;
    gestureActive = event.button === 0 && !event.defaultPrevented;
    dismissed = !gestureActive;
  };
  const onPointerUp = (event: PointerEvent) => {
    // Preventing pointerdown (for example on a toolbar) can suppress mouseup.
    if (event.isPrimary && event.button === 0) pointerDown = false;
    if (event.isPrimary && touch && !dismissed) settleTouch();
  };
  const onPointerCancel = () => {
    if (!touch) return dismiss();
    pointerDown = false;
    // The browser took the finger over: for its selection, or for a scroll, which leaves one standing.
    if (!dismissed || shownAtPress) settleTouch();
  };
  const onMouseUp = (event: MouseEvent) => {
    if (event.button !== 0) return;
    pointerDown = false;
    if (!gestureActive) return;
    gestureActive = false;
    if (event.detail >= 2) {
      schedule(immediateMultiClick ? 0 : SELECTION_MULTI_CLICK_INTERVAL_MS);
    } else {
      schedule(0, { x: event.clientX, y: event.clientY });
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.currentTarget === document && event.composedPath().includes(element)) return;
    if (isActionTarget(event.target) && event.key !== "Escape") return;
    if (event.key === "Escape") {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (getActionElement?.()) {
        event.preventDefault();
        event.stopPropagation();
      }
      dismiss();
    } else if (!pointerDown) {
      cancelPending();
      gestureActive = false;
      dismissed = false;
    }
  };
  const onFocusIn = (event: FocusEvent) => {
    if (isActionTarget(event.target)) cancel();
    else if (!pointerDown && getActionElement?.()) dismiss();
  };
  const onBlur = () => {
    // Focus inside the action element cancels the observer while its actions stay shown.
    const restore = (!dismissed && restorable) || Boolean(getActionElement?.());
    dismiss();
    restoreOnFocus = restore;
  };
  const onFocus = () => {
    if (!restoreOnFocus) return;
    restoreOnFocus = dismissed = false;
    schedule(0, release);
  };
  const onScroll = () => {
    cancelPending();
    release = null;
    // Autoscroll during a drag must not cancel that gesture's eventual release.
    if (!pointerDown) {
      if (restoreAfterScroll && !dismissed && restorable) schedule(SELECTION_SCROLL_SETTLE_MS);
      else dismissed = true;
    }
    onDismiss("cancel");
  };

  // Fork: a finger's selection takes the focus from a field, and the keyboard's leaving resizes the page.
  const onResize = () => (touch && !dismissed ? settleTouch() : dismiss());

  document.addEventListener("pointerdown", onPointerDown, true);
  element.addEventListener("pointerdown", onSelectionStart);
  view.addEventListener("pointerup", onPointerUp);
  view.addEventListener("mouseup", onMouseUp);
  view.addEventListener("pointercancel", onPointerCancel);
  element.addEventListener("keydown", onKeyDown);
  document.addEventListener("keydown", onKeyDown);
  document.addEventListener("focusin", onFocusIn);
  element.addEventListener("contextmenu", onContextMenu, true);
  element.addEventListener("scroll", onScroll, true);
  view.addEventListener("blur", onBlur);
  view.addEventListener("focus", onFocus);
  view.addEventListener("resize", onResize);

  return {
    get pending() {
      return timer !== null || frame !== null;
    },
    cancel,
    selectionChanged() {
      if (isActionTarget(document.activeElement)) return;
      if (touch) {
        // A tap on an action can drop the selection that the action is about to use.
        if (!actionPressed || view.getSelection()?.isCollapsed === false) settleTouch();
        return;
      }
      if (pointerDown || gestureActive) {
        onDismiss("cancel");
      } else if (!dismissed && timer === null && frame === null) {
        schedule(0);
      }
    },
    dispose() {
      cancel();
      document.removeEventListener("pointerdown", onPointerDown, true);
      element.removeEventListener("pointerdown", onSelectionStart);
      view.removeEventListener("pointerup", onPointerUp);
      view.removeEventListener("mouseup", onMouseUp);
      view.removeEventListener("pointercancel", onPointerCancel);
      element.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      element.removeEventListener("contextmenu", onContextMenu, true);
      element.removeEventListener("scroll", onScroll, true);
      view.removeEventListener("blur", onBlur);
      view.removeEventListener("focus", onFocus);
      view.removeEventListener("resize", onResize);
    },
  };
}
