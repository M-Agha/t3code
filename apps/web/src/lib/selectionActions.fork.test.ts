// Fork (FORK.md, "Cite with a finger"): the bar's place when the chat has no room where it would stand.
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

// The chat is 400 wide: the bar's 300 and an 8 px margin on each side leave its left edge 8 to 92.
it.each([
  ["near the chat's right side", 380, 92],
  ["left of the chat", -20, 8],
])("stays inside the chat when a finger's message starts %s", (_, anchorLeft, left) => {
  const { x } = resolveSelectionToolbarPosition({
    bounds: { left: 0, top: 50, right: 400, bottom: 700 },
    selection: { top: 100, bottom: 120 },
    anchorLeft,
    touch: true,
    size: { width: 300, height: 54 },
    viewport: { width: 400, height: 1000 },
  });
  expect(x).toBe(left);
});

// touchSelection.ts repeats upstream's four limits. A change of theirs that ours lacks fails here.
it.each([
  ["near the chat's right side", 380, 700],
  ["left of the chat", -20, 700],
  ["in a chat lower than the bar", 16, 100],
])("keeps a finger's bar as far inside the chat as a mouse's: %s", (_, anchorLeft, bottom) => {
  const place = (touch: boolean) =>
    resolveSelectionToolbarPosition({
      bounds: { left: 0, top: 50, right: 400, bottom },
      // No room under it nor over it, so both stand at a limit.
      selection: { top: 60, bottom: 900 },
      anchorLeft,
      touch,
      size: { width: 300, height: 54 },
      viewport: { width: 400, height: 1000 },
    });
  expect(place(true)).toEqual(place(false));
});
