// Fork (Pinned messages). FORK.md, "Pinned messages".
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { create } from "zustand";

import { makeRoomForChat } from "../../lib/makeRoomForChat";

/**
 * A jump to a message the citation reveal does not take, from a Pinned row or a message link
 * (FORK.md, "Message links"); the thread's timeline runs it (`usePinnedJump`). Its own module, as
 * decisionsPanelTabStore.ts is, so the Tracker does not import ThreadPinned.tsx, which imports it.
 */
interface PinnedJump {
  readonly threadKey: string;
  readonly messageId: string;
  readonly key: number;
}

/**
 * Fork (Message links): the row a jump landed on. It keeps focus (`tabIndex`) until the next jump;
 * `highlight` is its outline pulse, from the scroll's end on for LANDED_HIGHLIGHT_MS: a smooth scroll
 * over a long thread takes nearly as long as the pulse.
 */
interface LandedJump {
  readonly threadKey: string;
  readonly rowId: string;
  readonly key: number;
  readonly highlight: boolean;
}

export const LANDED_HIGHLIGHT_MS = 1600;
let landings = 0;
// Never reused either: a timeline tells one jump from the next by its key (pages asked, a fold opened).
let jumps = 0;

export const usePinnedJumpStore = create<{
  readonly jump: PinnedJump | null;
  readonly landed: LandedJump | null;
  readonly start: (threadKey: string, messageId: string) => void;
  readonly end: (key: number) => void;
  /** `arrived` settles once the scroll to the row has ended. */
  readonly land: (threadKey: string, rowId: string, arrived: Promise<void> | void) => void;
}>()((set, get) => ({
  jump: null,
  landed: null,
  // A new jump clears the last landing, so a jump that finds nothing marks no row.
  start: (threadKey, messageId) => {
    set({ jump: { threadKey, messageId, key: ++jumps }, landed: null });
    // None for a linked machine's thread, whose timeline is itself in a panel's tab.
    const threadRef = parseScopedThreadKey(threadKey);
    if (threadRef !== null) makeRoomForChat(threadRef);
  },
  end: (key) => set((state) => (state.jump?.key === key ? { jump: null } : state)),
  land: (threadKey, rowId, arrived) => {
    // Never reused, even after `start` clears the landing, so an older timer ends no newer pulse.
    const key = ++landings;
    set({ landed: { threadKey, rowId, key, highlight: false } });
    const outline = (highlight: boolean) => {
      const { landed } = get();
      if (landed?.key === key) set({ landed: { ...landed, highlight } });
    };
    const pulse = () => {
      outline(true);
      setTimeout(() => outline(false), LANDED_HIGHLIGHT_MS);
    };
    void Promise.resolve(arrived).then(pulse);
  },
}));

// Fork (Message links): the timelines open per thread key. A pending jump whose thread has none
// left ends, so coming back to that thread later does not jump.
const openTimelines = new Map<string, number>();

/** Counts a timeline of `threadKey` as open; the function it returns closes it (an effect's cleanup). */
export const openJumpTimeline = (threadKey: string) => {
  openTimelines.set(threadKey, (openTimelines.get(threadKey) ?? 0) + 1);
  return () => {
    const left = (openTimelines.get(threadKey) ?? 1) - 1;
    if (left > 0) openTimelines.set(threadKey, left);
    else openTimelines.delete(threadKey);
    // A timeline remounted in the same task (StrictMode, a re-keyed list) keeps its jump.
    setTimeout(() => {
      if (openTimelines.has(threadKey)) return;
      const { jump, end } = usePinnedJumpStore.getState();
      if (jump?.threadKey === threadKey) end(jump.key);
    }, 0);
  };
};
