// Fork (Own messages): FORK.md, "Own messages".
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";

import { cn } from "~/lib/utils";

import { resolveTimelineMinimapMarkIndex } from "./MessagesTimeline.logic";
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
 * The item a step from `from` goes to: the next of the owner's own, or in a thread without any the next.
 * Upwards with none of theirs left, the topmost. While the thread goes on above that, the very top of what
 * is loaded, which loads the next page, and every step up is at once: a page that arrives under a gliding
 * scroll would carry it past the message it was going to.
 */
export const stepItem = (items: Items, from: number, by: 1 | -1): TimelineMinimapItem | null => {
  const top = items[0];
  const atOnce = by === -1 && top?.hasOlder === true;
  for (let index = from + by; index >= 0 && index < items.length; index += by) {
    const item = items[index];
    if (item?.isOwn) return atOnce ? { ...item, atOnce } : item;
  }
  if (atOnce) return { ...top, rowIndex: 0, atOnce };
  if (!items.some((item) => item.isOwn)) return items[from + by] ?? null;
  return by === -1 && from > 0 ? (top ?? null) : null;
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
