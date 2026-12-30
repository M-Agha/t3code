// Fork (FORK.md, "Artifacts" and "Parked items"): the strip of a row's actions in both panels, built like
// the pull-request panel's. The row has its class, PULL_REQUEST_ROW_CLASS or `group/pr-row`.
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

/**
 * A row's actions: over its end on hover and keyboard focus, always there on a touch screen, which has
 * the room for one: there all but the "…" are hidden, and its menu holds what they do.
 */
export const RowActionStrip = (props: { readonly children: ReactNode }) => (
  <span
    className={cn(
      "absolute right-0 bottom-0.5 flex items-center gap-0.5 rounded-r-md bg-background pr-1 pl-5",
      "[mask-image:linear-gradient(to_right,transparent,black_1rem)]",
      // Hidden controls would intercept taps on the row on touch screens.
      "pointer-events-none opacity-0 group-hover/pr-row:pointer-events-auto group-hover/pr-row:opacity-100",
      "has-[[data-popup-open]]:pointer-events-auto has-[[data-popup-open]]:opacity-100",
      "has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:opacity-100",
      // No hover on touch: the actions stay shown, or the menu would hide behind a long press. Unfilled
      // and in the row's flow, so they never cover the row's time.
      "pointer-coarse:pointer-events-auto pointer-coarse:opacity-100",
      "pointer-coarse:static pointer-coarse:self-end pointer-coarse:bg-transparent pointer-coarse:pl-0 pointer-coarse:[mask-image:none]",
      // "…" alone there, its 44 px from the time's end and from its own row's foot up: the row's 4 px
      // under the button, and the button's border.
      "pointer-coarse:ml-1 pointer-coarse:[&>button]:after:-bottom-[5px]",
    )}
  >
    <span aria-hidden className="absolute inset-0 bg-accent/60 pointer-coarse:hidden" />
    {props.children}
  </span>
);
