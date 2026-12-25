import type { HistoryState, RouterHistory } from "@tanstack/react-router";

type NavigationBlocker = Parameters<RouterHistory["block"]>[0];

type BlockedListener = (state: HistoryState) => void;
const listenersByHistory = new WeakMap<RouterHistory, Set<BlockedListener>>();

// Fork (Tundra on the phone): blockers that stay after every other, and whether a navigation is
// still being asked (useBackClosesSheet; FORK.md, "Back closes an open sheet").
interface LastBlocker {
  readonly blocker: NavigationBlocker;
  unblock: () => void;
}
const rawBlockByHistory = new WeakMap<RouterHistory, RouterHistory["block"]>();
const lastByHistory = new WeakMap<RouterHistory, Set<LastBlocker>>();
const askingByHistory = new WeakMap<RouterHistory, number>();
const settledByHistory = new WeakMap<RouterHistory, Set<() => void>>();

export function observeNavigationBlockers(history: RouterHistory) {
  if (listenersByHistory.has(history)) return history;
  const listeners = new Set<BlockedListener>();
  listenersByHistory.set(history, listeners);
  lastByHistory.set(history, new Set());
  settledByHistory.set(history, new Set());
  const block = history.block.bind(history);
  const wrap = (blocker: NavigationBlocker): NavigationBlocker => ({
    ...blocker,
    blockerFn: async (args) => {
      askingByHistory.set(history, (askingByHistory.get(history) ?? 0) + 1);
      try {
        const blocked = await blocker.blockerFn(args);
        if (blocked) {
          for (const listener of listeners) listener(args.nextLocation.state);
        }
        return blocked;
      } finally {
        const asking = (askingByHistory.get(history) ?? 1) - 1;
        askingByHistory.set(history, asking);
        // A turn later, once the navigation the blockers allowed has been written.
        if (asking === 0) setTimeout(() => settle(history));
      }
    },
  });
  const rawBlock = (blocker: NavigationBlocker) => block(wrap(blocker));
  rawBlockByHistory.set(history, rawBlock);
  history.block = (blocker) => {
    const unblock = rawBlock(blocker);
    // The history asks blockers in the order they came; those that must be last go again.
    for (const last of lastByHistory.get(history) ?? []) {
      last.unblock();
      last.unblock = rawBlock(last.blocker);
    }
    return unblock;
  };
  return history;
}

export function onNavigationBlocked(history: RouterHistory, listener: BlockedListener) {
  const listeners = listenersByHistory.get(history);
  listeners?.add(listener);
  return () => listeners?.delete(listener);
}

/** A blocker asked after every other the page has, whenever they were added. */
export function blockLast(history: RouterHistory, blocker: NavigationBlocker): () => void {
  const rawBlock = rawBlockByHistory.get(history);
  const lasts = lastByHistory.get(history);
  if (rawBlock === undefined || lasts === undefined) return history.block(blocker);
  const last: LastBlocker = { blocker, unblock: rawBlock(blocker) };
  lasts.add(last);
  return () => {
    last.unblock();
    lasts.delete(last);
  };
}

/** Whether some blocker is still deciding a navigation (a page's "leave?" waiting on an answer). */
export function isNavigationBeingAsked(history: RouterHistory): boolean {
  return (askingByHistory.get(history) ?? 0) > 0;
}

/** Calls `listener` once, a turn after the navigation being asked has been decided. */
export function onceNavigationSettled(history: RouterHistory, listener: () => void) {
  settledByHistory.get(history)?.add(listener);
}

function settle(history: RouterHistory) {
  if (isNavigationBeingAsked(history)) return;
  const listeners = settledByHistory.get(history);
  if (listeners === undefined) return;
  const due = [...listeners];
  listeners.clear();
  for (const listener of due) listener();
}
