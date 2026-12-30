// Fork (Tundra on the phone): the system Back closes an open sheet before it leaves the page.
// FORK.md, "Tundra on the phone", "Back closes an open sheet".
import { type RouterHistory, useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

import { countUse } from "../forkUse";
import {
  blockLast,
  isNavigationBeingAsked,
  onceNavigationSettled,
} from "../lib/navigationBlockers";
import { type SwipeSide, useSheetUndecided } from "../components/ui/swipe-open";
import { useMediaQuery } from "./useMediaQuery";

const SHEET_ENTRY_KEY = "__t3SheetEntry";
// The hook's own steps: no page's "leave without saving?" is asked for them.
const OWN_STEP = { ignoreBlocker: true };

const sheetEntryOf = (state: object): unknown => Reflect.get(state, SHEET_ENTRY_KEY);

/** Whether a history state is a sheet's own step, rather than a page's. */
export const isSheetStep = (state: object): boolean => sheetEntryOf(state) !== undefined;

/** Entries a mounted, open sheet owns. One that is not here was left behind by a closed sheet. */
const liveSheetEntries = new Set<string>();

/** Whether a history state is the step of a sheet that is open now, not one a closed sheet left. */
export const isLiveSheetStep = (state: object): boolean => {
  const entry = sheetEntryOf(state);
  return typeof entry === "string" && liveSheetEntries.has(entry);
};
let sheetEntryCount = 0;
// Unique across page loads too: history keeps entries a previous load pushed.
const nextSheetEntry = () => `${performance.timeOrigin}:${++sheetEntryCount}`;

const isStaleSheetEntry = (state: object) => {
  const entry = sheetEntryOf(state);
  return typeof entry === "string" && !liveSheetEntries.has(entry);
};

const guardedHistories = new WeakSet<RouterHistory>();

/**
 * One of the hook's own steps back at a time: the step-off and a closed sheet's pop can both see the
 * same leftover (Android's Back pressed while a page asks "leave?", then "stay"). The next history
 * event, the step landing, allows the next.
 */
const steppingHistories = new WeakSet<RouterHistory>();
const stepBack = (history: RouterHistory) => {
  if (steppingHistories.has(history)) return;
  steppingHistories.add(history);
  history.back(OWN_STEP);
};

/**
 * Steps back off an entry no sheet owns, which Forward or a reload lands on: it shows the same page
 * as the entry under it, so staying would cost a Back that does nothing. Once per history. Ceilings
 * (FORK.md): after a reload with a sheet open and a navigation on, Forward cannot pass that entry; a
 * sheet opening in the few milliseconds of this step takes the entry over and is closed by it.
 */
function stepOffStaleSheetEntries(history: RouterHistory) {
  if (guardedHistories.has(history)) return;
  guardedHistories.add(history);
  // A turn later, so a sheet that opens with the page (a reload) takes the entry over first.
  setTimeout(() => {
    if (isStaleSheetEntry(history.location.state)) stepBack(history);
  });
  history.subscribe(({ location }) => {
    steppingHistories.delete(history);
    if (isStaleSheetEntry(location.state)) stepBack(history);
  });
}

/**
 * On a touch screen an open sheet owns one history entry with the page's URL: Back pops it and
 * closes the sheet. Any other close pops it, a navigation from inside replaces it, a link to the
 * shown page only closes the sheet. With a mouse no sheet touches the history. A sheet that a swipe
 * opens names its side: it takes its entry once the finger has let go of it, open.
 */
export function useBackClosesSheet(
  open: boolean,
  close: () => void,
  swipeSide: SwipeSide | null = null,
): void {
  const router = useRouter();
  const coarsePointer = useMediaQuery({ pointer: "coarse" });
  const onClose = useEffectEvent(close);
  const undecided = useSheetUndecided(swipeSide);
  const active = open && coarsePointer && !undecided;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes, once per router history, the step off entries a closed sheet left behind
  useEffect(() => {
    if (!coarsePointer) return;
    stepOffStaleSheetEntries(router.history);
  }, [coarsePointer, router]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the router's history in step with the open sheet: one entry while it is open
  useEffect(() => {
    if (!active) return;
    const history = router.history;
    const entry = nextSheetEntry();
    const isSheetEntry = (state: object) => sheetEntryOf(state) === entry;
    const state = { ...history.location.state, [SHEET_ENTRY_KEY]: entry };
    // An entry a closed sheet has not popped yet (React's development double mount) is taken over
    // rather than stacked on.
    const takeOver = isStaleSheetEntry(history.location.state);
    liveSheetEntries.add(entry);
    // Read before the write: with a blocker in place, the write lands a microtask later.
    const entryIndex = history.location.state.__TSR_index + (takeOver ? 0 : 1);
    if (takeOver) history.replace(history.location.href, state, OWN_STEP);
    else history.push(history.location.href, state, OWN_STEP);

    const unsubscribe = history.subscribe(({ location, action }) => {
      // Back (or Go) to below the entry popped it: close the sheet and stay. A sheet opened on top
      // pushes above it, and a navigation from inside the sheet replaced it (the blocker below).
      if (
        (action.type === "BACK" || action.type === "GO") &&
        location.state.__TSR_index < entryIndex
      ) {
        countUse("phone-sheet-back");
        onClose();
      }
    });
    // Last, so a page's own "leave without saving?" is asked first, once, whenever it was added.
    const unblock = blockLast(history, {
      enableBeforeUnload: false,
      blockerFn: ({ currentLocation, nextLocation, action }) => {
        if (action !== "PUSH" || !isSheetEntry(currentLocation.state)) return false;
        if (nextLocation.href === currentLocation.href) {
          // A link to the page already shown closes the sheet; once its entry is popped, the page's
          // own entry takes the link's state ("Show in the chat" asking to reveal again).
          const off = history.subscribe(() => {
            off();
            history.replace(nextLocation.href, nextLocation.state, OWN_STEP);
          });
          onClose();
          return true;
        }
        // The destination takes the sheet's entry: Back from it returns to the page under the
        // sheet. The page's blockers have been asked already.
        queueMicrotask(() => history.replace(nextLocation.href, nextLocation.state, OWN_STEP));
        return true;
      },
    });
    return () => {
      liveSheetEntries.delete(entry);
      unblock();
      unsubscribe();
      // Closed by a tap, a swipe or Escape: pop the entry. A navigation made in the same handler
      // runs first, through the blocker above, so the check waits a turn for it, and while a page
      // still asks whether to leave, it waits for the answer (the navigation takes the entry).
      const popIfStillOnIt = () => {
        if (isNavigationBeingAsked(history)) return onceNavigationSettled(history, popIfStillOnIt);
        if (isSheetEntry(history.location.state)) stepBack(history);
      };
      setTimeout(popIfStillOnIt);
    };
  }, [active, router]);
}
