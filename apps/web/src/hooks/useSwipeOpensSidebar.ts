// Fork (Tundra on the phone): the page's swipe to the right does what "Toggle main sidebar" does.
// FORK.md, "Tundra on the phone", "A swipe opens a sheet".
import { type SwipeSide, useSwipeOpensSheet } from "../components/ui/swipe-open";
import { countUse } from "../forkUse";

/** Wrapped fills the window and hides the button; a page that is a dialog (settings) lies over it. */
const isButtonDrawn = (page: Element) =>
  page.querySelector("[data-sidebar-control] button")?.checkVisibility() === true;

export const useSwipeOpensSidebar = (
  side: SwipeSide,
  enabled: boolean,
  setOpen: (open: boolean) => void,
) =>
  useSwipeOpensSheet(
    {
      side,
      button: "[data-sidebar-control] button",
      open: () => {
        setOpen(true);
        return { undo: () => setOpen(false), stayed: () => countUse("phone-swipe-threads") };
      },
    },
    { enabled, isOffered: isButtonDrawn },
  );
