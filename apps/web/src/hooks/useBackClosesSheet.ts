// Fork (Tundra on the phone): the system Back closes an open sheet before it leaves the page.
// FORK.md, "Tundra on the phone", item 2.
import { useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

const SHEET_ENTRY_KEY = "__t3SheetEntry";

const sheetEntryOf = (state: object): unknown => Reflect.get(state, SHEET_ENTRY_KEY);

/** Entries a mounted, open sheet owns. One that is not here was left behind by a closed sheet. */
const liveSheetEntries = new Set<string>();
let sheetEntryCount = 0;
// Unique across page loads too: history keeps entries a previous load pushed.
const nextSheetEntry = () => `${performance.timeOrigin}:${++sheetEntryCount}`;

/**
 * While `open`, the sheet owns one history entry on top of the page's, with the same URL. Back
 * pops that entry and closes the sheet; the page stays. Closing the sheet any other way pops the
 * entry again, and a navigation made from inside the sheet replaces it, so neither leaves an extra
 * step behind.
 */
export function useBackClosesSheet(open: boolean, close: () => void): void {
  const router = useRouter();
  const onBack = useEffectEvent(close);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the router's history in step with the open sheet: one entry while it is open
  useEffect(() => {
    if (!open) return;
    const history = router.history;
    const entry = nextSheetEntry();
    const isSheetEntry = (state: object) => sheetEntryOf(state) === entry;
    const state = { ...history.location.state, [SHEET_ENTRY_KEY]: entry };
    const stale = sheetEntryOf(history.location.state);
    liveSheetEntries.add(entry);
    // An entry a closed sheet has not popped yet (React's development double mount, or Forward
    // back onto one) is taken over rather than stacked on.
    const takeOver = typeof stale === "string" && !liveSheetEntries.has(stale);
    // Read before the write: with a blocker in place, the write lands a microtask later.
    const entryIndex = history.location.state.__TSR_index + (takeOver ? 0 : 1);
    if (takeOver) history.replace(history.location.href, state);
    else history.push(history.location.href, state);

    const unsubscribe = history.subscribe(({ location, action }) => {
      // Back (or Go) to below the entry popped it: close the sheet and stay. A sheet opened on top
      // pushes above it, and a navigation from inside the sheet replaced it (the blocker below).
      if (
        (action.type === "BACK" || action.type === "GO") &&
        location.state.__TSR_index < entryIndex
      ) {
        onBack();
      }
    });
    const unblock = history.block({
      enableBeforeUnload: false,
      blockerFn: ({ currentLocation, nextLocation, action }) => {
        if (action !== "PUSH" || !isSheetEntry(currentLocation.state)) return false;
        // Another sheet opened over this one stacks its own entry.
        if (sheetEntryOf(nextLocation.state) !== undefined) return false;
        // The destination takes the sheet's entry: Back from it returns to the page under the sheet.
        queueMicrotask(() => history.replace(nextLocation.href, nextLocation.state));
        return true;
      },
    });
    return () => {
      liveSheetEntries.delete(entry);
      unblock();
      unsubscribe();
      // Closed by a tap, a swipe or Escape: pop the entry. A navigation made in the same handler
      // runs first, through the blocker above, so the check waits a turn for it.
      setTimeout(() => {
        if (isSheetEntry(history.location.state)) history.back();
      });
    };
  }, [open, router]);
}
