// Fork (FORK.md, "Artifacts" and "Parked items"): what a finger has of the "…" that ends a row of either
// panel on a touch screen (RowActionStrip.tsx).
import { expect } from "vite-plus/test";

/** All 44 px of `more` are its own, and none of them lies over the row's time or the row after it. */
export function expectOwnTarget(more: Element) {
  const row = more.closest("li")!.getBoundingClientRect();
  const time = more.closest("li")!.querySelector("span.tabular-nums")!.getBoundingClientRect();
  const { left, right } = more.getBoundingClientRect();
  const middle = (left + right) / 2;
  const isMore = (x: number, y: number) => more.contains(document.elementFromPoint(x, y));
  // Whole pixels: the browser rounds a point, so half a one inside an edge is outside it.
  const up = [1, 11, 22, 33, 44];
  expect(up.map((px) => isMore(middle, row.bottom - px))).toEqual(up.map(() => true));
  const across = [-22, -11, 0, 11, 21];
  expect(across.map((px) => isMore(middle + px, row.bottom - 22))).toEqual(across.map(() => true));
  expect(isMore(time.right - 1, (time.top + time.bottom) / 2), "over the time").toBe(false);
  expect(isMore(middle, row.bottom), "over the next row").toBe(false);
}
