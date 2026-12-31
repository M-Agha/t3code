// Fork (Cite with a finger). FORK.md, "Tundra on the phone": where a finger's selection toolbar goes.

/** The room a touch browser's own bar takes above a selection, and its handles under each end. */
const BROWSER_BAR = 64;
const HANDLE = 36;
/** Upstream's SELECTION_TOOLBAR_MARGIN. */
const MARGIN = 8;

type Rect = { left: number; top: number; right: number; bottom: number };

/** Below the selection's handles, or above the browser's own bar, or else at the foot of `bounds`. */
export const touchToolbarPosition = ({
  bounds,
  selection,
  anchorLeft,
  size,
  viewport,
}: {
  bounds: Rect;
  selection: { top: number; bottom: number };
  anchorLeft: number;
  size: { width: number; height: number };
  viewport: { width: number; height: number };
}) => {
  const minLeft = Math.max(bounds.left, 0) + MARGIN;
  const maxLeft = Math.min(bounds.right, viewport.width) - MARGIN - size.width;
  const minTop = Math.max(bounds.top, 0) + MARGIN;
  const maxTop = Math.min(bounds.bottom, viewport.height) - MARGIN - size.height;
  const x = Math.max(minLeft, Math.min(anchorLeft, maxLeft));
  const under = Math.min(selection.bottom, bounds.bottom) + HANDLE;
  const over = Math.max(selection.top, bounds.top) - BROWSER_BAR - size.height;
  if (under <= maxTop) return { x, y: under };
  // The foot of the chat, also for a selection that lies past it, under the composer.
  return { x, y: Math.max(minTop, over < minTop ? maxTop : Math.min(over, maxTop)) };
};

/**
 * What a finger changes in the place of the chat's toolbar: it stays over the composer, which
 * `composerInset` measures from the chat's end.
 */
export const touchPlacement = (
  {
    touch,
    placement: { bounds },
    sourceAnchor: { viewport },
  }: {
    touch: boolean;
    placement: { bounds: Rect };
    sourceAnchor: { viewport: HTMLElement };
  },
  composerInset: number,
) => ({
  touch,
  bounds: touch
    ? { ...bounds, bottom: viewport.getBoundingClientRect().bottom - composerInset }
    : bounds,
});
