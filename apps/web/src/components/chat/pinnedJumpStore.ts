// Fork (Pinned messages). FORK.md, "Pinned messages".
import { create } from "zustand";

/**
 * A Pinned row's jump to a message the citation reveal does not take: the user's (it reveals only
 * agent messages), or an agent message with no text to quote. The Tracker starts it; the timeline of
 * that thread runs it (`usePinnedJump`). A module of its own, as decisionsPanelTabStore.ts is, so the
 * Tracker does not import ThreadPinned.tsx, which imports it.
 */
interface PinnedJump {
  readonly threadKey: string;
  readonly messageId: string;
  readonly key: number;
}

export const usePinnedJumpStore = create<{
  readonly jump: PinnedJump | null;
  readonly start: (threadKey: string, messageId: string) => void;
  readonly end: (key: number) => void;
}>()((set) => ({
  jump: null,
  start: (threadKey, messageId) =>
    set((state) => ({ jump: { threadKey, messageId, key: (state.jump?.key ?? 0) + 1 } })),
  end: (key) => set((state) => (state.jump?.key === key ? { jump: null } : state)),
}));
