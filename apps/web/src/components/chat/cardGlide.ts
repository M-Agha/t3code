// Fork (Questions and decisions): the question card opens and closes in one layout, and what is seen
// glides there. FORK.md, "Questions and decisions", "The card glides".
import { observeResize } from "~/lib/observeResize";

/** The length it had as a height transition (ui/collapsible.tsx), for the whole way. */
const GLIDE_MS = 200;
/** One frame at 60 Hz: the first picture shows the card on its way, where its start would show nothing. */
const AHEAD_MS = 1000 / 60;
/** The curve the composer below it grows and shrinks on (useComposerRestingTransition.ts). */
const EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
/** What the card's surface leaves clear of the composer it is tucked under (ComposerBanner's mask). */
const TUCKED = 16;
/** Room for the shadow over the card, inside what cuts it off below. */
const SHADOW = 24;
/** In px: so near its end the list still follows it (TIMELINE_FOLLOW_REARM_THRESHOLD_PX). */
const AT_END = 40;

/** The page as a tap finds it. */
interface Found {
  /** Where each thing is seen, on its way or not. */
  readonly seen: ReadonlyMap<Element, number>;
  /** The card's height at rest, and whether the chat is at its end there. */
  readonly height: number;
  readonly atEnd: boolean;
}
interface Running {
  /** What a tap found whose card is not laid out yet; null once it is. */
  waiting: Found | null;
  readonly stop: () => void;
}
const running = new WeakMap<Element, Running>();

const topOf = (element: Element) => element.getBoundingClientRect().top;
/** Not `offsetHeight`, which rounds: the overlay would change by the rest, and the chat be laid out twice. */
const heightOf = (element: Element) => element.getBoundingClientRect().height;
const move = (element: Element, from: number, to: number, duration: number) => {
  const moving = element.animate(
    { transform: [`translateY(${from}px)`, `translateY(${to}px)`] },
    { duration, easing: EASING, fill: "both" },
  );
  moving.currentTime = Math.min(AHEAD_MS, duration);
  return moving;
};

/** Every element that stands before `element` on the way up to `root`: what a taller one pushes up. */
const before = (element: Element, root: Element) => {
  const found: Element[] = [];
  for (let at = element; at !== root && at.parentElement; at = at.parentElement) {
    for (let it = at.previousElementSibling; it; it = it.previousElementSibling) found.push(it);
  }
  return found;
};

/**
 * Called as the card is told to open or close, by any part of it. The change is laid out once, in the
 * page's next frame: the overlay's observer hears the new height, ChatView draws the chat for it once
 * (ChatView.tsx, `publishComposerOverlayHeight`), and only then, still before that frame is shown, the
 * card, what stands over it and the chat start from where they were. The browser moves them by itself.
 */
export const glideCard = (part: Element) => {
  const place = part.closest<HTMLElement>('[data-slot="composer-banner-attachment"]');
  const overlay = place?.closest<HTMLElement>('[data-chat-composer-overlay="true"]');
  const card = place?.firstElementChild;
  const panel = card?.querySelector<HTMLElement>('[data-slot="collapsible-panel"]');
  if (!place || !overlay || !card || !panel) return;
  const list = overlay.parentElement?.querySelector<HTMLElement>(".messages-timeline-scroll");
  const others = before(place, overlay);
  const chat = list?.querySelector(":scope > :not([data-timeline-minimap-portal])");
  if (chat) others.push(chat);
  const toEnd = overlay.parentElement?.querySelector("[data-scroll-to-end]")?.parentElement;
  if (toEnd) others.push(toEnd);

  const last = running.get(place);
  const seen = new Map([card, ...others].map((element) => [element, topOf(element)]));
  // Only then: on its way a closing card is held as tall as it was open, and the chat's end is moved.
  last?.stop();
  const found = last?.waiting ?? {
    seen,
    height: heightOf(card),
    atEnd: list != null && list.scrollHeight - list.clientHeight - list.scrollTop <= AT_END,
  };
  // A thread in a window of its own: that window's answer.
  const view = place.ownerDocument.defaultView;
  if (view?.matchMedia("(prefers-reduced-motion: reduce)").matches !== false) return;

  const moves: Animation[] = [];
  let unobserve = () => {};
  const glide: Running = {
    waiting: found,
    stop: () => {
      if (running.get(place) === glide) running.delete(place);
      unobserve();
      for (const one of moves) one.cancel();
      for (const name of ["height", "margin-top", "margin-bottom", "padding-top", "overflow-y"])
        place.style.removeProperty(name);
      panel.style.removeProperty("display");
    },
  };
  running.set(place, glide);

  const start = () => {
    if (running.get(place) !== glide || !glide.waiting) return;
    glide.waiting = null;
    // The list follows a taller card a frame later; here it is there at once, so that it glides along.
    if (list && found.atEnd) list.scrollTop = list.scrollHeight;
    const opens = !panel.hidden;
    const way = Math.abs(heightOf(card) - found.height);
    if (way < 1 || !card.isConnected) return glide.stop();
    const taller = Math.max(heightOf(card), found.height);
    const goals = others.map((element) => [element, topOf(element)] as const);
    // Through the whole glide the card stands in the page as tall as it is open, cut off where the
    // composer begins. It takes the room of the card as it will be.
    panel.style.setProperty("display", "block", "important");
    const { marginBottom } = getComputedStyle(place);
    Object.assign(place.style, {
      height: `${taller - TUCKED + SHADOW}px`,
      marginTop: `${-SHADOW - (opens ? 0 : way)}px`,
      marginBottom: `${Number.parseFloat(marginBottom) + TUCKED}px`,
      paddingTop: `${SHADOW}px`,
      overflowY: "clip",
    });
    const from = (found.seen.get(card) ?? 0) - topOf(card);
    const to = opens ? 0 : way;
    const duration = (GLIDE_MS * Math.min(way, Math.abs(to - from))) / way;
    if (duration < 1) return glide.stop();
    moves.push(move(card, from, to, duration));
    let chatMoves = false;
    for (const [element, goal] of goals) {
      const off = (found.seen.get(element) ?? goal) - goal;
      if (Math.abs(off) < 0.5) continue;
      moves.push(move(element, off, 0, duration));
      if (element === chat) chatMoves = true;
    }
    void moves[0]?.finished.then(
      () => {
        glide.stop();
        // What follows the chat (a citation's comment, a selection's actions, the reading position) heard
        // its scroll while it was still on its way: it looks again, now that it is there.
        if (chatMoves) list?.dispatchEvent(new Event("scroll"));
      },
      () => {},
    );
  };
  // Heard in the same turn as ChatView's own; React has drawn the chat anew once that turn is over.
  unobserve = observeResize(overlay, () => queueMicrotask(start));
};
