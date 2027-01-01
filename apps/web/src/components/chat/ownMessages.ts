// Fork (Own messages): FORK.md, "Own messages".
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { useState } from "react";

import { cn } from "~/lib/utils";

import {
  resolveTimelineMinimapMarkIndex,
  TIMELINE_MINIMAP_TARGET_OFFSET,
} from "./MessagesTimeline.logic";
import type { TimelineMinimapItem } from "./timelineMinimapItems";

type UserMessage = Parameters<typeof resolveUserMessagePresentation>[0];

type Attribution = ReturnType<typeof resolveUserMessagePresentation>["attribution"];

/** A workflow step's prompt has no attribution either, but no person wrote it. */
const isOwn = (message: UserMessage, attribution: Attribution) =>
  attribution === null && message.createdBy !== "system";

export const isOwnMessage = (message: UserMessage) =>
  isOwn(message, resolveUserMessagePresentation(message).attribution);

// On these surfaces, the bubble and the file cards, no theme solves its link, muted and chip colours: there
// they take the message's text colour, and links an underline. Inline code stands on the plain surface, a
// block on the code surface (T3 Code's own dark gives it a see-through one). `!` outranks index.css, whose
// rules are in no layer.
const OWN_ROW =
  "[--plain-message-surface:var(--message-surface)] " +
  "[--plain-muted-foreground:var(--contrast-muted-foreground)] " +
  "[--own-message-surface:color-mix(in_srgb,var(--primary)_20%,var(--message-surface))] " +
  "[&_.bg-message]:[--message-surface:var(--own-message-surface)] " +
  "[&_.bg-message]:[--contrast-muted-foreground:var(--contrast-message-foreground)] " +
  // Inside the bubble but not on it: a code block, and the actions beside a grouped bubble.
  "[&_.bg-message_:is(.chat-markdown-codeblock,.end-full)]:[--contrast-muted-foreground:var(--plain-muted-foreground)] " +
  "[&_.bg-message]:[--context-chip-message:var(--contrast-message-foreground)] " +
  "[&_.bg-message]:[--context-chip-message-ink:var(--contrast-message-foreground)] " +
  "[&_.bg-message]:inset-ring [&_.bg-message]:inset-ring-primary/55 " +
  "[&_.bg-message_.chat-markdown_:not(pre)>code]:bg-(--plain-message-surface)! " +
  "[&_.bg-message_.chat-markdown-codeblock]:bg-code! " +
  "[&_.bg-message_.chat-markdown_a]:text-message-foreground! " +
  "[&_.bg-message_.chat-markdown_a:not(.chat-markdown-file-link,:has([data-slot=context-chip-label]),[data-markdown-image-link])]:underline!";

// A finger keeps the line as tall as the bubble was.
const AGENT_LINE =
  "[&_.bg-message]:bg-transparent [&_.bg-message]:text-muted-foreground " +
  "[&_.bg-message_.text-sm]:text-[0.8125rem] pointer-fine:[&_.bg-message_button.py-2]:py-0.5";

/** Classes for a user message's row: the owner's own in the accent, another agent's as a grey line while folded. */
export const messageRowClassName = (
  message: UserMessage,
  attribution: Attribution,
  expanded: boolean,
) => {
  if (isOwn(message, attribution)) return OWN_ROW;
  return attribution === "agent" && !expanded ? AGENT_LINE : undefined;
};

type Items = ReadonlyArray<TimelineMinimapItem>;

/**
 * Where the reader stands on the rail: at the current item's index, half more once its start has gone off
 * above the viewport, whose top is at `scroll`, a quarter less while its start is still below where a step
 * lands, and half less than the first item above that.
 */
export const railPlaceOf = (
  state: { readonly positionAtIndex: (index: number) => number | undefined },
  scroll: number,
  rowIndex: number | undefined,
  current: number | null,
) => {
  if (current === null || rowIndex === undefined) return -0.5;
  const start = (state.positionAtIndex(rowIndex) ?? scroll) - scroll;
  if (start < 0) return current + 0.5;
  // The pixel absorbs the rounding of a landing, as in the timeline's `currentInset`.
  return start > TIMELINE_MINIMAP_TARGET_OFFSET + 1 ? current - 0.25 : current;
};

/** The index of the current item at a place; -1 above the first. */
export const currentAt = (place: number) => Math.ceil(place - 0.5);

/**
 * The reader's place, moved along with the items when others are put in above them. The timeline measures it
 * anew only a frame later, and an arrow turned off for that frame loses the keyboard's focus.
 */
export const useHeldPlace = (
  items: Items,
  place: number | null,
  setPlace: (place: number | null) => void,
) => {
  const firstId = items[0]?.id;
  const [seenId, setSeenId] = useState(firstId);
  if (firstId === seenId) return place;
  setSeenId(firstId);
  const above = items.findIndex((item) => item.id === seenId);
  if (above < 1 || place === null) return place;
  setPlace(place + above);
  return place + above;
};

/**
 * The item a step from `place` goes to: the next of the owner's own, or in a thread without any the next.
 * Upwards with none left, the very top of what is loaded while the thread goes on above it, which loads the
 * next page; else, in a thread with some of the owner's, its first message.
 */
export const stepItem = (
  items: Items,
  place: number | null,
  by: 1 | -1,
): TimelineMinimapItem | null => {
  if (place === null) return null;
  for (let index = by === 1 ? Math.floor(place) + 1 : Math.ceil(place) - 1; ; index += by) {
    const item = items[index];
    if (!item) break;
    if (item.isOwn) return item;
  }
  const hasOwn = items.some((item) => item.isOwn);
  const next = hasOwn ? undefined : items[currentAt(place) + by];
  if (next || by === 1) return next ?? null;
  const top = items[0];
  if (top?.hasOlder) return { ...top, rowIndex: 0 };
  return hasOwn && place > 0 ? (top ?? null) : null;
};

/** The item a pointer at `index` means: on a line with some of the owner's own, the nearest of those. */
export const pointedIndex = (items: Items, index: number | null, lineCount: number) => {
  if (index === null) return null;
  const lineOf = (at: number) => resolveTimelineMinimapMarkIndex(at, items.length, lineCount);
  const onLine = (at: number) => items[at] !== undefined && lineOf(at) === lineOf(index);
  for (let away = 0; onLine(index - away) || onLine(index + away); away += 1) {
    const own = [index - away, index + away].find((at) => onLine(at) && items[at]?.isOwn);
    if (own !== undefined) return own;
  }
  return index;
};

/**
 * A line with one of the owner's own among its items: in the accent, and as long as the narrowest gutter
 * that keeps the lines lets it be beside the text. Under the pointer it grows as the others do.
 */
export const ownLineClassName = (items: Items, activeDistance: number | null) => {
  if (!items.some((item) => item.isOwn)) return undefined;
  const isNear = activeDistance !== null && activeDistance < 2;
  return cn("bg-primary after:bg-foreground/35", !isNear && "scale-x-[0.583]");
};
