// Fork (FORK.md, "Cite with a finger"): the bar's place when no side of the selection has room.
import { expect, it } from "vite-plus/test";

import { resolveSelectionToolbarPosition } from "./selectionActions";

it("stands inside the chat when a finger's selection fills it", () => {
  const bounds = { left: 0, top: 50, right: 400, bottom: 700 };
  const { y } = resolveSelectionToolbarPosition({
    bounds,
    selection: { top: 40, bottom: 900 },
    anchorLeft: 16,
    touch: true,
    size: { width: 300, height: 54 },
    viewport: { width: 400, height: 800 },
  });
  expect(y).toBeGreaterThan(bounds.top);
  expect(y + 54).toBeLessThan(bounds.bottom);
});
