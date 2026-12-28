// The editor's library asks for Android when its module is first evaluated, and only there takes a
// paste into a word still being composed, so this file reports Chrome on Android before any import.
import { useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { emulateDevice, PHONE } from "../../../test/touchDevice";
import {
  type ComposerPromptEditorHandle,
  ComposerPromptEditorTiptap,
} from "../ComposerPromptEditorTiptap";
import { ComposerPasteButton } from "./ComposerPasteButton";

vi.hoisted(() => {
  Object.defineProperty(navigator, "userAgent", {
    value:
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
    configurable: true,
  });
});

function Composer() {
  const formRef = useRef<HTMLFormElement>(null);
  const editorRef = useRef<ComposerPromptEditorHandle>(null);
  const draftKeyRef = useRef("draft");
  const [prompt, setPrompt] = useState({ value: "", cursor: 0 });
  return (
    <form ref={formRef}>
      <ComposerPromptEditorTiptap
        editorRef={editorRef}
        value={prompt.value}
        cursor={prompt.cursor}
        contextRecords={new Map()}
        skills={[]}
        disabled={false}
        placeholder=""
        onChange={(value, cursor) => setPrompt({ value, cursor })}
        onPaste={() => {}}
      />
      <ComposerPasteButton formRef={formRef} draftKeyRef={draftKeyRef} />
    </form>
  );
}

const compose = (text: string) =>
  cdp().send("Input.imeSetComposition", {
    text,
    selectionStart: text.length,
    selectionEnd: text.length,
  });

it("the editor here runs its Android branch, which takes a paste into an open word", async () => {
  await using _screen = await render(<Composer />);
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await compose("this");
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", "pasted");
  const paste = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
  editor.element().dispatchEvent(paste);
  expect(paste.defaultPrevented).toBe(true);
});

it("on Android, Paste ends the word the keyboard is still composing before it pastes", async () => {
  await using _device = await emulateDevice(PHONE);
  await using _screen = await render(<Composer />);
  using _read = vi
    .spyOn(navigator.clipboard, "read")
    .mockResolvedValue([new ClipboardItem({ "text/plain": " pasted" })]);
  const editor = page.getByTestId("composer-editor");
  const events: string[] = [];
  for (const type of ["compositionend", "paste"]) {
    editor.element().addEventListener(type, () => events.push(type), true);
  }

  await userEvent.click(editor);
  await cdp().send("Input.insertText", { text: "look at " });
  await compose("this");
  await page.getByRole("button", { name: "Paste", exact: true }).click();
  await expect.element(editor).toHaveTextContent("look at this pasted");
  expect(events).toEqual(["compositionend", "paste"]);
  // The keyboard's next word is a new one.
  await compose(" and");
  await cdp().send("Input.insertText", { text: " and that" });
  await expect.element(editor).toHaveTextContent("look at this pasted and that");
});
