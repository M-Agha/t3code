// Fork (FORK.md, "Cite with a finger"): the file viewer's Quote goes by the same observer.
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../../test/render";
import { emulateDevice, longPress, PHONE, tap } from "../../../test/touchDevice";
import { getSyntaxHighlighterPromise } from "~/lib/syntaxHighlighting";
import ReadOnlySourcePreview from "./ReadOnlySourcePreview";

it("a long press on a line shows Quote below it, and a tap quotes the line", async () => {
  await getSyntaxHighlighterPromise("text");
  await using _device = await emulateDevice(PHONE);
  const onQuoteSelection = vi.fn();
  await using screen = await render(
    <div className="flex h-100 flex-col">
      <ReadOnlySourcePreview
        name="readonly.txt"
        text={"line 1\nline 2\nline 3\nline 4\nline 5\nline 6\n"}
        onQuoteSelection={onQuoteSelection}
      />
    </div>,
  );
  const row = await vi.waitFor(() => {
    const found = screen.container
      .querySelector("diffs-container")
      ?.shadowRoot?.querySelector('[data-line="4"] span');
    expect(found).toBeTruthy();
    return found!;
    // The highlighter's workers start first.
  }, 10_000);
  const box = row.getBoundingClientRect();
  await longPress({ x: box.left + 10, y: box.top + box.height / 2 });
  const bar = page.getByRole("toolbar", { name: "Selection actions" });
  await expect.element(bar).toBeVisible();
  expect(bar.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(box.bottom + 30);
  const quote = bar.getByRole("button", { name: "Quote selection in composer" });
  const target = quote.element().getBoundingClientRect();
  expect(target.height).toBeGreaterThanOrEqual(44);
  await tap({ x: target.left + 20, y: target.top + 20 });
  await vi.waitFor(() =>
    expect(onQuoteSelection).toHaveBeenCalledWith(
      expect.objectContaining({ startLine: 4, endLine: 4 }),
    ),
  );
});
