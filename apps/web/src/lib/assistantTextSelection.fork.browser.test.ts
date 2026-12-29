// Fork (Tundra on the phone): FORK.md, "Back closes an open sheet". In a real page: the stand-in of
// assistantTextSelection.test.ts reads no `:has()`.
import { expect, it, onTestFinished } from "vite-plus/test";

import { captureAssistantTextSelection } from "./assistantTextSelection";

/** The text a selection of the whole reply quotes, in a page with this markup. */
const quoted = (html: string) => {
  const page = document.createElement("div");
  page.innerHTML = html;
  document.body.append(page);
  onTestFinished(() => page.remove());
  const selection = getSelection()!;
  selection.selectAllChildren(page.querySelector("[data-assistant-citation-source]")!);
  return captureAssistantTextSelection(page, selection)?.selector.text;
};

it("reads a reply behind an open sheet, and in it leaves out what is hidden from a screen reader", () => {
  const reply =
    '<div data-assistant-citation-source="m"><p>Run it<span aria-hidden="true"> (icon)</span> twice.</p></div>';
  expect(quoted(reply)).toBe("Run it twice.");
  expect(quoted(`<main aria-hidden="true">${reply}</main>`)).toBe("Run it twice.");
});
