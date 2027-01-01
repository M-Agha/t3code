// Fork (Tundra on the phone): a swipe over the page opens the sheet at that side, the swipe that
// closes it (swipe-sheet.tsx) backwards. FORK.md, "Tundra on the phone", "A swipe opens a sheet".
import { type RefObject, useEffect, useEffectEvent } from "react";
import { create } from "zustand";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { getClientSettings } from "~/hooks/useSettings";
import { focusRaisesKeyboard } from "~/lib/focusKeyboard";

export type SwipeSide = "left" | "right";
/**
 * Under the finger, or let go of and sliding to an end. "landing": let go of open, and a sheet kept
 * ready is on its own glide there (`followReady`).
 */
export type PullPhase = "following" | "opening" | "closing" | "landing";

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
  return phase !== null && phase !== "opening" && phase !== "landing";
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
/**
 * What dims the page behind each sheet kept ready (swipe-sheet.tsx): as strong as the sheet is far
 * in. Its own element, moved alone: a variable the sheet's parts inherit would restyle all of them.
 */
const dims = new Map<SwipeSide, HTMLElement>();
export const followDim = (side: SwipeSide, element: HTMLElement) => {
  dims.set(side, element);
  return () => {
    if (dims.get(side) === element) dims.delete(side);
  };
};
/** How far in the sheet is, to its dim: 0 closed, 1 open; null: as the sheet's own state has it. */
const dim = (side: SwipeSide, pull: number | null) => {
  const style = dims.get(side)?.style;
  if (pull === null) style?.removeProperty("opacity");
  else style?.setProperty("opacity", `${pull}`);
};
const popupAt = (side: SwipeSide) =>
  [...followers].find(([, follower]) => follower.side === side && follower.isPopup)?.[0];
/** Base UI's backdrop, which a sheet that is not nested in another has, and no dim of ours. */
const backdropAt = (side: SwipeSide) =>
  [...followers].find(([, follower]) => follower.side === side && !follower.isPopup)?.[0];

/** For a `ref`: a sheet drawn while the finger is on its way takes its place at once. */
export const followPull = (element: HTMLElement, side: SwipeSide, isPopup: boolean) => {
  followers.set(element, { side, isPopup });
  paint(element);
  return () => {
    followers.delete(element);
    // A turn later: React's development build takes a new element's ref off and on again. Another
    // popup there is another sheet, which no finger has, and which is neither out nor on a glide: a
    // sheet taken off the page while open would leave the next one there marked as still to be seen.
    if (!isPopup) return;
    queueMicrotask(() => {
      if (popupAt(side) === element) return;
      endPull(side);
      stopGlide(side);
      restKept(side);
    });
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
 * Base UI has the sheet open and at rest: a glide there (`followReady`, `glideByPress`) is over. Not
 * at the glide's own end: one that is over at once (reduced motion) ends before Base UI has drawn the
 * sheet open, and for that frame the sheet would be where Base UI's opening starts, and clear.
 */
export const endLanding = (side: SwipeSide) => {
  const { pull } = usePullStore.getState();
  if (pull?.side === side && pull.phase === "landing") endPull(side);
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
    // Not at "landing": its owner opens that sheet only now, and Base UI gives it the focus as it
    // does by a button, once it has noted what had it before.
    if (phase === "opening") requestAnimationFrame(() => focusInto(popup.current));
    let isCurrent = true;
    const slides = popup.current?.getAnimations() ?? [];
    void Promise.allSettled(slides.map(({ finished }) => finished)).then(() => {
      if (!isCurrent) return;
      if (phase !== "landing") return settlePull(side);
      // Its glide is over and Base UI has not opened it: its owner closed it in the turn that opened
      // it, and Base UI heard of neither. So nothing of Base UI's rests it, or ends its pull.
      if (!popup.current?.hasAttribute(KEPT_MARK)) return;
      restKept(side);
      endPull(side);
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
  /** Its button on the page, as a selector: a finger on it draws the sheet before the press. */
  readonly button?: string | undefined;
}

/**
 * A closed sheet is kept drawn beside the page, and what it holds is left out (`content-visibility`,
 * forkTouch.css) until a finger's move has decided for it or its button sends it in. Not from the
 * finger's landing, which drew it all at every tap. `inert` (`keptReady`) goes at a press, else with React.
 */
const KEPT_AWAKE = "data-kept-awake";
/** The sheets at rest that are still to be left out (`restKept`): a waking in that frame takes it back. */
const toSleep = new WeakSet<HTMLElement>();
const wakeKept = (side: SwipeSide) => {
  const popup = popupAt(side);
  if (!popup) return;
  toSleep.delete(popup);
  popup.setAttribute(KEPT_AWAKE, "");
};
const sleepLater = (side: SwipeSide) => {
  const popup = popupAt(side);
  if (!popup) return;
  toSleep.add(popup);
  afterFrame(() => {
    if (toSleep.delete(popup)) popup.removeAttribute(KEPT_AWAKE);
  });
};
/**
 * The closed sheet a finger has begun to pull or a press has sent in: one that draws none of what it
 * holds while closed (`restsClosed`) shows it from here on, in the glide's first frame.
 */
const useKeptStore = create<{
  readonly shown: SwipeSide | null;
  /** The sheet that is open or on its way, in or out: not closed and at rest. */
  readonly out: SwipeSide | null;
}>(() => ({ shown: null, out: null }));
export const useKeptShown = (side: SwipeSide): boolean =>
  useKeptStore(({ shown }) => shown === side);
/**
 * Whether the sheet is still to be seen, whatever its owner says: one a button has closed glides out
 * first, and shows what it held until it rests.
 */
export const useSheetOut = (side: SwipeSide): boolean => useKeptStore(({ out }) => out === side);
export const markOut = (side: SwipeSide) => {
  if (useKeptStore.getState().out !== side) useKeptStore.setState({ out: side });
};
/**
 * A finger is on the sheet's own button: all a press draws is drawn now, while the finger is still
 * down. Left to the press, it came before the glide's first frame.
 */
const drawAhead = (side: SwipeSide): boolean => {
  const popup = popupAt(side);
  if (!popup?.hasAttribute(KEPT_MARK) || isMotionReduced()) return false;
  wakeKept(side);
  popup.removeAttribute("inert");
  useKeptStore.setState({ shown: side });
  return true;
};
/** No press came of it, and no pull: neither has given the sheet a place. */
const restUnpressed = (side: SwipeSide) => {
  if (popupAt(side)?.style.getPropertyValue(KEPT_PULL) === "") restKept(side);
};
/** At rest and closed again: beside the page, and what it holds is left out again. */
export const restKept = (side: SwipeSide) => {
  const popup = popupAt(side);
  popup?.style.removeProperty(KEPT_PULL);
  // Taken off under a finger on its button: React puts it back only on a sheet Base UI has had open.
  if (popup?.hasAttribute(KEPT_MARK)) popup.inert = true;
  // Left out a frame later, once all it holds is styled as `inert`. Left out at once, that styling
  // waited for the waking: a finger's first move then styled the whole sheet before it could follow.
  sleepLater(side);
  // What it holds may stay in the page, hidden (`restsClosed`), and a hidden sound plays on.
  for (const playing of popup?.querySelectorAll<HTMLMediaElement>("audio, video") ?? [])
    playing.pause();
  dim(side, null);
  const { shown, out } = useKeptStore.getState();
  if (shown !== side && out !== side) return;
  useKeptStore.setState({ shown: shown === side ? null : shown, out: out === side ? null : out });
};
/**
 * Base UI registers a sheet's swipe variables as not inherited, so that a moving sheet restyles
 * itself alone. It does so when the first sheet of the page opens, and a registration restyles the
 * whole document, under that sheet's glide. So they are registered here as the page loads, in Base
 * UI's own terms (DrawerPopup's `removeCSSVariableInheritance`); its own attempt then finds them.
 */
for (const [name, syntax, initialValue] of [
  ["--drawer-swipe-movement-x", "<length>", "0px"],
  ["--drawer-swipe-movement-y", "<length>", "0px"],
  ["--drawer-snap-point-offset", "<length>", "0px"],
  ["--drawer-swipe-progress", "<number>", "0"],
  ["--drawer-swipe-strength", "<number>", "1"],
] as const) {
  try {
    CSS.registerProperty({ name, syntax, inherits: false, initialValue });
  } catch {
    // Registered already (a hot reload of this file), or a browser that registers none: Base UI's
    // own attempt is the same call, and nothing here depends on it having worked.
  }
}

/** On a popup that is closed and kept ready (swipe-sheet.tsx). */
export const KEPT_MARK = "data-kept-ready";
/** Its place while closed: 0 beside the page, 1 where it is when open. Registered in forkTouch.css. */
const KEPT_PULL = "--kept-pull";
/** On a sheet while it glides out (`leave`): whole and where its glide has it (swipe-sheet.tsx). */
const GLIDES_OUT = "data-glides-out";

/** In px: Chrome runs no animation off the page's thread whose transform depends on the box (a %). */
const placeAt = (side: SwipeSide, pull: number, width: number) =>
  `translateX(${(side === "left" ? pull - 1 : 1 - pull) * width}px)`;

/**
 * Spark's drawer, from the owner's recording: this curve over 350 ms, fast at once with a long soft
 * end. `least`: a sheet thrown hard is not there sooner than this.
 */
const SPARK = { ms: 350, least: 150, x1: 0.15, y1: 0.4, end: "0.3, 1" } as const;
/** For the setting that says so (AppearanceSettingsPanel.tsx). */
export const GLIDE_MS = SPARK.ms;
/**
 * How long a sheet glides: its own duration where its owner gave one (swipe-sheet.tsx's variable),
 * else T3 Code's "Panel animations" (the threads' sheet is given none), and Spark's where that is 0.
 */
const glideLength = (popup: HTMLElement) =>
  Number.parseFloat(popup.style.getPropertyValue("--sheet-duration")) ||
  getClientSettings().panelAnimationDurationMs ||
  SPARK.ms;
const isMotionReduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Glide {
  /** 0 closed, 1 open. */
  readonly from: number;
  readonly to: number;
  /** The finger's, in parts of the sheet's width a ms; null for a press, which has none. */
  readonly speed: number | null;
  /** The frame it is on its way from; null: from the next one. */
  readonly since: number | null;
}

/**
 * The release, in one place: from where the sheet is to an end, on Spark's curve. A finger's speed
 * towards that end is the curve's first slope (y1 / x1 = speed * length / way), so the sheet goes on
 * as it was let go of, and a fast one is there sooner. The browser runs it off the page's thread:
 * what the page does meanwhile cannot hold it up.
 */
const glide = (
  popup: HTMLElement,
  side: SwipeSide,
  { from, to, speed, since }: Glide,
): ReadonlyArray<Animation> | null => {
  const width = popup.offsetWidth;
  const way = Math.abs(to - from);
  if (isMotionReduced() || way * width < 0.5) return null;
  const length = glideLength(popup);
  const toward = speed === null ? null : Math.max(0, speed * Math.sign(to - from));
  const duration = toward
    ? Math.min(
        length,
        Math.max(Math.min(SPARK.least, length), (SPARK.y1 / SPARK.x1) * (way / toward)),
      )
    : length;
  const y1 = toward === null ? SPARK.y1 : Math.min(1, (SPARK.x1 * toward * duration) / way);
  const timing = {
    duration,
    easing: `cubic-bezier(${SPARK.x1}, ${y1.toFixed(3)}, ${SPARK.end})`,
    fill: "both",
  } as const;
  const slide = popup.animate(
    { transform: [placeAt(side, from, width), placeAt(side, to, width)] },
    timing,
  );
  // The page dims along with the sheet's edge, from the first frame to the last. On the way out that
  // is Base UI's own backdrop where the sheet has one: let go of, it would first dim again.
  const behind = dims.get(side) ?? (to === 0 ? backdropAt(side) : undefined);
  const shade = behind?.animate({ opacity: [from, to] }, timing);
  const parts = shade ? [slide, shade] : [slide];
  if (since !== null) for (const part of parts) part.startTime = since;
  return parts;
};

/** The glide each sheet is on, and where to. */
const glides = new Map<
  SwipeSide,
  { readonly to: number; readonly parts: ReadonlyArray<Animation> }
>();
/**
 * Starts a sheet's glide in place of the one it was on. `landed` runs once it is over, or at once
 * where nothing glides (reduced motion, no way to go); never for a glide another one took over. With
 * none, the glide has no end of its own: the sheet stays on its last frame until `stopGlide`.
 */
const startGlide = (
  popup: HTMLElement,
  side: SwipeSide,
  shape: Glide,
  landed: (() => void) | null,
) => {
  const before = glides.get(side);
  // Turned round on its way out: Base UI never closes it.
  if (before?.to === 0 && shape.to !== 0) endLeaving(side);
  const parts = glide(popup, side, shape);
  if (parts) glides.set(side, { to: shape.to, parts });
  else glides.delete(side);
  for (const part of before?.parts ?? []) part.cancel();
  const [slide] = parts ?? [];
  if (!landed) return;
  if (!parts || !slide) return landed();
  const done = () => {
    if (glides.get(side)?.parts !== parts) return;
    glides.delete(side);
    for (const part of parts) part.cancel();
    landed();
  };
  void slide.finished.then(done, done);
};
/** Off its glide, as a finger takes it: it is where its own rules draw it, and nothing lands. */
const stopGlide = (side: SwipeSide) => {
  const on = glides.get(side);
  glides.delete(side);
  for (const part of on?.parts ?? []) part.cancel();
};
/** Where the sheet is drawn right now, on a glide or not: 0 closed, 1 open. */
const placeOf = (popup: HTMLElement) => {
  const at = new DOMMatrixReadOnly(getComputedStyle(popup).transform).m41;
  return Math.max(0, Math.min(1, 1 - Math.abs(at) / popup.offsetWidth));
};

/** The speed over the last 100 ms of `samples` ([ms, place]), by least squares; 0 for a finger that stopped. */
const speedOf = (
  samples: ReadonlyArray<readonly [number, number]>,
  liftedAt: number,
  cap: number,
) => {
  const recent = samples.filter(([at]) => liftedAt - at <= 100);
  const first = recent[0];
  const last = recent.at(-1);
  if (!first || !last || recent.length < 3 || last[0] - first[0] < 16 || liftedAt - last[0] >= 50) {
    return 0;
  }
  const meanAt = recent.reduce((sum, [at]) => sum + at, 0) / recent.length;
  const meanPlace = recent.reduce((sum, [, place]) => sum + place, 0) / recent.length;
  const over = recent.reduce((sum, [at]) => sum + (at - meanAt) ** 2, 0);
  const slope =
    recent.reduce((sum, [at, place]) => sum + (at - meanAt) * (place - meanPlace), 0) / over;
  return Math.max(-cap, Math.min(cap, slope));
};

/** After the frame that is being made has been handed over: what would hold it up. */
export const afterFrame = (run: () => void) => requestAnimationFrame(() => setTimeout(run));

/** A finger on an open sheet: where it was ([ms, x]), for the speed it lets go at. */
const fingers = new Map<SwipeSide, Array<readonly [number, number]>>();
const lifts = new Map<SwipeSide, AbortController>();
/** The finger has left an open sheet. One that Base UI lets spring back open takes its dim with it. */
const letGo = (side: SwipeSide) =>
  afterFrame(() => {
    const shade = dims.get(side);
    if (!shade || glides.has(side)) return;
    const from = Number(shade.style.opacity || 1);
    dim(side, null);
    if (from < 1 && !isMotionReduced())
      shade.animate({ opacity: [from, 1] }, { duration: 200, easing: "ease-out" });
  });
/**
 * A finger has landed on an open sheet. Its moves and its lift are heard at the window, ahead of
 * the document: there Base UI takes each move of a swipe for itself, and React hears none of them.
 */
export const hearFinger = (side: SwipeSide, landed: TouchEvent) => {
  const at = ({ timeStamp, touches }: TouchEvent) => {
    const [touch] = touches;
    return touch ? ([timeStamp, touch.clientX] as const) : null;
  };
  const first = at(landed);
  if (!first) return;
  fingers.set(side, [first]);
  // A finger on a sheet still gliding open: Base UI moves the sheet under the glide, which is over it.
  // So the glide is there in a quarter of what it had left, and the finger has the sheet.
  const on = glides.get(side);
  if (on?.to === 1) for (const part of on.parts) part.updatePlaybackRate(4);
  lifts.get(side)?.abort();
  const lift = new AbortController();
  lifts.set(side, lift);
  const options = { capture: true, passive: true, signal: lift.signal };
  const onMove = (move: TouchEvent) => {
    const next = at(move);
    if (!next) return;
    fingers.set(side, [...(fingers.get(side) ?? []).slice(-24), next]);
    // Base UI moves the sheet after this; the dim goes where it has put it, in the same frame.
    const popup = popupAt(side);
    if (!popup || !dims.has(side) || glides.has(side)) return;
    requestAnimationFrame(() => glides.has(side) || dim(side, placeOf(popup)));
  };
  const onLift = () => {
    lift.abort();
    letGo(side);
  };
  window.addEventListener("touchmove", onMove, options);
  window.addEventListener("touchend", onLift, options);
  window.addEventListener("touchcancel", onLift, options);
};

/**
 * The closing swipe is Base UI's, and so is its slide: an eased one of 20 to 200 ms that starts
 * once the page has done its work for the close. This puts the same glide as the opening's over
 * it, from where the sheet is, at the finger's speed, before that work.
 */
export const glideClosed = (side: SwipeSide, liftedAt: number) => {
  const popup = popupAt(side);
  if (!popup) return;
  const width = popup.offsetWidth;
  const places = (fingers.get(side) ?? []).map(
    ([heardAt, x]) => [heardAt, (x / width) * (side === "left" ? 1 : -1)] as const,
  );
  // A finger that turned back at the last moment still closes it: `glide` counts a speed only towards its end.
  leave(popup, side, speedOf(places, liftedAt, 6 / width));
};
/** From where it is to its closed place. Over, it lies where Base UI's own rule has a closed sheet. */
const leave = (popup: HTMLElement, side: SwipeSide, speed: number | null) => {
  const from = placeOf(popup);
  // On its way out, it is no longer on its way in: a press that opens it again turns it round.
  endPull(side);
  // No slide or fade of Base UI's under the glide: a transition is above an animation. The sheet by
  // an attribute (swipe-sheet.tsx): Base UI puts a swiped sheet's own `transition` back as it was,
  // and its closed look, faded and shifted, would show at once where nothing eases into it.
  const backdrop = backdropAt(side);
  popup.setAttribute(GLIDES_OUT, "");
  backdrop?.style.setProperty("transition", "none", "important");
  const since = speed === null ? Number(document.timeline.currentTime) : null;
  dim(side, 0);
  // With no end of its own (`endLeaving`): Base UI closes the sheet a frame or more behind, and a
  // short glide is over first. Let go of there, the sheet was back whole until Base UI took it away.
  startGlide(popup, side, { from, to: 0, speed, since }, null);
};
/**
 * Its way out is over: Base UI has closed it (swipe-sheet.tsx), or a glide in has taken it over. It
 * eases and fades as Base UI has it again, and lies where its own rules put it.
 */
export const endLeaving = (side: SwipeSide) => {
  const popup = popupAt(side);
  if (!popup?.hasAttribute(GLIDES_OUT)) return;
  popup.removeAttribute(GLIDES_OUT);
  backdropAt(side)?.style.removeProperty("transition");
  stopGlide(side);
};
/**
 * Its owner has heard of a close that began with the glide (ForkChatRightPanel.tsx) and keeps the
 * sheet open: it comes back in. Open and out of sight, it would keep every touch from the page.
 */
export const glideBack = (side: SwipeSide) => {
  const popup = popupAt(side);
  if (!popup) return;
  dim(side, null);
  startGlide(popup, side, { from: placeOf(popup), to: 1, speed: null, since: null }, () => {});
};

/** Whether a press has a glide to start (`glideByPress`): asked before Base UI is kept waiting for one. */
export const glidesByPress = (side: SwipeSide, open: boolean): boolean => {
  const popup = popupAt(side);
  if (!popup || isMotionReduced() || !matchMedia("(pointer: coarse)").matches) return false;
  // A finger has this sheet. Drawn out as it opened (`follow`), the slide of that pull ends it. Let
  // go of open (`followReady`), it is on its glide, and its owner opens it behind that already: a
  // frame more, and a glide that was short would be over before Base UI has the sheet open.
  const { pull } = usePullStore.getState();
  if (pull?.side === side && (open || pull.phase !== "landing")) return false;
  // Open and at rest already, or not made yet: nothing to bring in. Closed already, as a sheet swiped
  // out is when its owner hears of it: nothing to send out, and a glide would bring it back first.
  if (glides.has(side)) return true;
  return popup.hasAttribute(open ? KEPT_MARK : "data-open");
};
/**
 * A button, Back, Escape or a tap beside, on a touch screen: the sheet glides first, from where it
 * is, and its owner opens or closes it a frame later, behind the glide. False where nothing glides,
 * and the sheet opens or closes as it does on a desktop: none kept ready there, a mouse, or reduced
 * motion.
 */
export const glideByPress = (side: SwipeSide, open: boolean): boolean => {
  const popup = popupAt(side);
  if (!popup || !glidesByPress(side, open)) return false;
  // Its owner hears a frame before Base UI does. What goes from the page or the sheet with that (the
  // button pressed, the sheet's own) leaves the focus on nothing for that frame, which
  // workspaceFocus.ts and Base UI each take for a loss and make good, in the sheet.
  if (!open) {
    // On its way out already: an owner may hear of a close a frame behind its glide (ForkChatRightPanel.tsx).
    if (glides.get(side)?.to === 0) return true;
    const active = document.activeElement;
    // On nothing already: React has taken the sheet's button off before this runs.
    if (active === document.body || popup.contains(active)) popup.focus({ preventScroll: true });
    leave(popup, side, null);
    return glides.has(side);
  }
  const from = placeOf(popup);
  wakeKept(side);
  // It opens for certain: reachable from here on, or the phone's sheet could not take the focus below.
  popup.removeAttribute("inert");
  // Shown at once: a sheet that holds nothing drawn until Base UI opens it glides in empty for a frame.
  useKeptStore.setState({ shown: side, out: side });
  // Where Base UI then finds it: on a phone the sheet itself (swipe-sheet.tsx, `initialFocus`).
  if (focusRaisesKeyboard()) popup.focus({ preventScroll: true });
  // What holds once the glide is over, should its owner not have opened it by then.
  popup.style.setProperty(KEPT_PULL, "1");
  dim(side, 1);
  startGlide(
    popup,
    side,
    { from, to: 1, speed: null, since: Number(document.timeline.currentTime) },
    () => {},
  );
  return glides.has(side);
};
/** Its owner opens the sheet a press has sent on its way: no slide of the sheet's own under the glide. */
export const landByPress = (side: SwipeSide) =>
  usePullStore.setState({ pull: { side, phase: "landing", close: () => {} } });

/**
 * The sheet is drawn already: the finger moves it, and nothing else happens until it lifts. Let go
 * open, it glides on and its owner opens it meanwhile; let go closed, it glides back and was never
 * open.
 */
function followReady(
  event: TouchEvent,
  { side, open }: Opener,
  isSameOwner: () => boolean,
  popup: HTMLElement,
) {
  const [finger] = event.changedTouches;
  const [target] = event.composedPath();
  if (!finger || !target) return;
  const startedAt = event.timeStamp;
  const width = popup.offsetWidth;
  const pulledBy = (touch: Touch) => (touch.clientX - finger.clientX) * (side === "left" ? 1 : -1);
  const sameFinger = ({ changedTouches }: TouchEvent) =>
    [...changedTouches].find(({ identifier }) => identifier === finger.identifier);
  const place = (pull: number) => {
    popup.style.setProperty(KEPT_PULL, `${pull}`);
    dim(side, pull);
  };
  // Its button, or whoever else, has opened it under the finger: that glide has the sheet, and the
  // finger lets go of nothing. No glide is on otherwise: this finger stopped the one it caught.
  const isTaken = () => popup.isConnected && (glides.has(side) || !popup.hasAttribute(KEPT_MARK));
  const samples: Array<readonly [number, number]> = [];
  // The frame a move was heard in, and the screen's own frame: the shortest step between two such.
  let heardIn: number | null = null;
  let frame = 1000 / 60;
  // Caught on its glide, a moment after it was let go of: it goes on from where it is.
  const caughtAt = glides.has(side) ? placeOf(popup) : 0;
  stopGlide(side);
  wakeKept(side);
  useKeptStore.setState({ shown: side });
  place(caughtAt);

  const gesture = new AbortController();
  const onMove = (move: TouchEvent) => {
    if (move.cancelable) move.preventDefault();
    move.stopPropagation();
    if (isTaken()) return gesture.abort();
    const touch = sameFinger(move);
    if (!touch) return;
    const pull = Math.max(0, Math.min(1, caughtAt + pulledBy(touch) / width));
    place(pull);
    samples.push([move.timeStamp, pull]);
    const now = Number(document.timeline.currentTime);
    if (heardIn !== null && now > heardIn) frame = Math.min(frame, now - heardIn);
    heardIn = now;
  };
  const onEnd = (end: TouchEvent) => {
    const touch = sameFinger(end);
    if (!touch) return;
    gesture.abort();
    if (isTaken()) return;
    const distance = pulledBy(touch);
    const mean = distance / (end.timeStamp - startedAt);
    const isFar = caughtAt * width + distance > width / 2;
    const isFarOrFast = isFar || (mean >= FLICK && distance >= width * LEAST);
    const isSideways = distance > Math.abs(touch.clientY - finger.clientY);
    const isStillThere = popup.isConnected && popup.hasAttribute(KEPT_MARK) && isSameOwner();
    const stays = end.type === "touchend" && isFarOrFast && isSideways && isStillThere;
    const from = samples.at(-1)?.[1] ?? caughtAt;
    const to = stays ? 1 : 0;
    const speed = speedOf(samples, end.timeStamp, 6 / width);
    // The last place is drawn in the frame after the one its move was heard in; a lift heard later starts now.
    const now = Number(document.timeline.currentTime);
    const since = speed !== 0 && heardIn !== null ? Math.max(heardIn + frame, now) : null;
    // What holds once the glide is over, should its owner not have opened it by then.
    place(to);
    startGlide(popup, side, { from, to, speed, since }, () => {
      if (!stays) restKept(side);
    });
    if (!stays) return;
    // The owner's opening is the page's heaviest moment here: after the glide's first frame is out.
    afterFrame(() => {
      // Another thread's by now: it was never open, and is at rest at once, not at this glide's end.
      if (!popup.isConnected || !isSameOwner()) {
        stopGlide(side);
        return restKept(side);
      }
      const opened = open();
      markOut(side);
      usePullStore.setState({ pull: { side, phase: "landing", close: opened.undo } });
      opened.stayed();
    });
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

/** From the move that decided: the sheet follows this finger until it lifts. */
function follow(event: TouchEvent, { side, open }: Opener, isSameOwner: () => boolean) {
  const kept = popupAt(side);
  if (kept?.hasAttribute(KEPT_MARK)) return followReady(event, { side, open }, isSameOwner, kept);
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
  const { side, button } = opener;
  const open = useEffectEvent(opener.open);
  const currentOwner = useEffectEvent(() => opener.owner);
  const offered = useEffectEvent(isOffered ?? (() => true));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- native touch listeners on the page: React's own are passive and cannot hold a scroll off
  useEffect(() => {
    const page = document.querySelector('[data-slot="sidebar-wrapper"]');
    if (!listening || !page) return;
    let pressed: PointerEvent | null = null;
    let isAhead = false;
    const onDown = (event: Event) => {
      if (!(event instanceof PointerEvent) || !(event.target instanceof Element)) return;
      pressed = isFree(event, page) && offered(page, event.target) ? event : null;
      isAhead = button !== undefined && event.target.closest(button) !== null && drawAhead(side);
    };
    // After the click, if one comes of it: by then its glide is on.
    const onUp = () => {
      if (isAhead) afterFrame(() => restUnpressed(side));
      isAhead = false;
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
    const heard = new AbortController();
    const how = { capture: true, passive: true, signal: heard.signal };
    page.addEventListener("pointerdown", onDown, how);
    page.addEventListener("pointerup", onUp, how);
    page.addEventListener("pointercancel", onUp, how);
    page.addEventListener("touchmove", onMove, { ...how, passive: false });
    return () => heard.abort();
  }, [listening, side, button]);
}
