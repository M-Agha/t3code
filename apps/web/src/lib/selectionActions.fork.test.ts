// Fork (FORK.md, "Cite with a finger"): the bar's place when no side of the selection has room.
import { expect, it } from "vite-plus/test";

import { resolveSelectionToolbarPosition } from "./selectionActions";

// The chat ends at 700, less an 8 px margin and the bar's own 54.
it.each([
  ["fills the chat", { top: 40, bottom: 900 }, 700, 638],
  ["lies past its end, under the composer", { top: 900, bottom: 920 }, 700, 638],
  // The keyboard leaves less than the bar's height: its top stays in the chat.
  ["is in a chat lower than the bar", { top: 60, bottom: 80 }, 100, 58],
])("stands at the foot of the chat when a finger's selection %s", (_, selection, bottom, foot) => {
  const bounds = { left: 0, top: 50, right: 400, bottom };
  const { y } = resolveSelectionToolbarPosition({
    bounds,
    selection,
    anchorLeft: 16,
    touch: true,
    size: { width: 300, height: 54 },
    viewport: { width: 400, height: 1000 },
  });
  expect(y).toBe(foot);
});
