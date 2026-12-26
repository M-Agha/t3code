// Fork-only (FORK.md, "The catch-up page"): what was pressed on the page, sent once its Undo has passed.
// Kept above the page, so moving inside Tundra keeps the seconds, the toast and its Undo.
import { EnvironmentId, MessageId } from "@t3tools/contracts/baseSchemas";
import { CatchUpSend } from "@t3tools/contracts/catchUp";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { create } from "zustand";

import {
  getLocalStorageItem,
  removeLocalStorageItem,
  setLocalStorageItem,
} from "../../hooks/useLocalStorage";
import { toastManager } from "../ui/toast";

/** How long a press can be undone, wherever the user goes in the app meanwhile. */
export const UNDO_MS = 10_000;

const CatchUpPress = Schema.Struct({
  /** The row's key. */
  key: Schema.String,
  /** What the row says in place of its buttons. */
  says: Schema.String,
  /** The toast's words while it can be undone. */
  title: Schema.String,
  description: Schema.String,
  send: CatchUpSend,
});
export type CatchUpPress = typeof CatchUpPress.Type;

const HeldPress = Schema.Struct({
  environmentId: EnvironmentId,
  /** The id of the message it sends, if it sends one. */
  messageId: MessageId,
  /** When it was pressed, epoch ms. */
  at: Schema.Number,
  press: CatchUpPress,
});
export type HeldPress = typeof HeldPress.Type;
/** Sends it, or drops it and says why. True once it went out. */
type SendPress = (item: HeldPress) => Promise<boolean>;

interface PressedAction {
  readonly says: string;
  /** On its way, or gone out a moment ago. */
  readonly sent: boolean;
}

/** The pressed rows by key; one that is not here has its buttons. */
export const usePressedActions = create<ReadonlyMap<string, PressedAction>>(() => new Map());

const setPressed = (key: string, action: PressedAction | null) =>
  usePressedActions.setState((current) => {
    const next = new Map(current);
    if (action === null) next.delete(key);
    else next.set(key, action);
    return next;
  }, true);

/**
 * How long a row says "Sent" while the server's next reading takes it away. Then its buttons are back:
 * the same asking can return to the page (Reopen, a rewind), and must be answerable.
 */
const SENT_FOR_MS = 10_000;

interface Held {
  readonly item: HeldPress;
  readonly undo: () => void;
  /** Ends the hold, and says whether it still was one. */
  readonly release: () => boolean;
}
const held = new Map<string, Held>();

const LEFT_KEY = "t3code:catch-up-left-presses:v1";
const decodeLeft = Schema.decodeUnknownOption(HeldPress);

/** What pages left as they went. An entry that cannot be read is taken out, so it is told once. */
const readLeft = (): ReadonlyArray<HeldPress> => {
  try {
    const stored = getLocalStorageItem(LEFT_KEY, Schema.Array(Schema.Unknown)) ?? [];
    const items = stored.flatMap((entry) => Option.toArray(decodeLeft(entry)));
    if (items.length < stored.length) {
      console.warn("Dropped held presses of the catch-up page that could not be read");
      writeLeft(items);
    }
    return items;
  } catch (cause) {
    console.warn("Dropped the held presses of the catch-up page: they could not be read", cause);
    writeLeft([]);
    return [];
  }
};
const writeLeft = (items: ReadonlyArray<HeldPress>) => {
  if (items.length === 0) removeLocalStorageItem(LEFT_KEY);
  else setLocalStorageItem(LEFT_KEY, items, Schema.Array(HeldPress));
};

/**
 * With a storage that is full or closed there is no copy. A press on its way out still goes out; one held as
 * the page goes is lost, with this line alone.
 */
const changeLeft = (
  change: (items: ReadonlyArray<HeldPress>) => ReadonlyArray<HeldPress>,
): void => {
  try {
    writeLeft(change(readLeft()));
  } catch (cause) {
    console.warn("Could not store a press of the catch-up page", cause);
  }
};

/** Presses this page is sending now, by message id: stored too, and not to be sent again from there. */
const goingOut = new Set<string>();

/**
 * The one way out for a press: its time passed, or a page left it. It is stored until the server has
 * answered, so a page that goes in that moment leaves it to the next load; the server acts on it once.
 */
const goOut = async (item: HeldPress, send: SendPress) => {
  const { key, says } = item.press;
  const others = (items: ReadonlyArray<HeldPress>) =>
    items.filter(({ messageId }) => messageId !== item.messageId);
  setPressed(key, { says, sent: true });
  goingOut.add(item.messageId);
  changeLeft((items) => [...others(items), item]);
  const sent = await send(item);
  changeLeft(others);
  goingOut.delete(item.messageId);
  if (sent) setTimeout(() => setPressed(key, null), SENT_FOR_MS);
  else setPressed(key, null);
};

/**
 * The page goes (a reload, a quit). It cannot send any more, since a command takes tasks the browser no
 * longer runs, so it adds what is held to what other tabs left, for the next load to send. The rows get
 * their buttons back: the browser may keep this page whole and show it again.
 */
const leaveAll = () => {
  const items = [...held.values()].flatMap(({ item, release }) => (release() ? [item] : []));
  if (items.length === 0) return;
  for (const { press } of items) setPressed(press.key, null);
  changeLeft((left) => [...left, ...items]);
};

/**
 * Sends what pages left for the servers `due` names. One tab at a time: the next finds them gone. Over
 * plain HTTP a browser has no locks; there the server, which knows the message id, acts on one once.
 */
export const sendLeft = async (due: (item: HeldPress) => boolean, send: SendPress) => {
  if (readLeft().length === 0) return;
  const run = async () => {
    for (const item of readLeft().filter(due)) {
      if (!goingOut.has(item.messageId)) await goOut(item, send);
    }
  };
  await (navigator.locks === undefined ? run() : navigator.locks.request(LEFT_KEY, run));
};

export const undoPressed = (key: string) => held.get(key)?.undo();

/**
 * Sends after `UNDO_MS`, once. The clock is this module's, not the toast's: a toast waits while the
 * window is in the background, and an answer must not wait there with it.
 */
export const holdPress = (item: HeldPress, undoWord: string, send: SendPress) => {
  const { key, says, title, description } = item.press;
  if (usePressedActions.getState().has(key)) return;
  const entry: Held = {
    item,
    undo: () => {
      if (entry.release()) setPressed(key, null);
    },
    release: () => {
      // An older press's toast, still fading, holds nothing any more.
      if (held.get(key) !== entry) return false;
      held.delete(key);
      clearTimeout(timer);
      toastManager.close(toastId);
      return true;
    },
  };
  const timer = setTimeout(() => {
    if (entry.release()) void goOut(item, send);
  }, UNDO_MS);
  // No `type`: the info icon is a fixed blue no theme sets (FORK.md, Colours). ✕ cancels, as in the Tracker.
  const toastId = toastManager.add({
    title,
    description,
    timeout: 0,
    actionProps: { children: undoWord, onClick: entry.undo },
    data: { onClose: entry.undo },
  });
  held.set(key, entry);
  setPressed(key, { says, sent: false });
  window.addEventListener("pagehide", leaveAll);
};
