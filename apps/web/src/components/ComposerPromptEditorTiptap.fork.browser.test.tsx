// Fork (Parked): what the composer's editor does with a pasted parked chip. FORK.md, "Parked items".
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { act, render } from "../../test/render";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "./ComposerPromptEditorTiptap";

it("pastes only the words beside a parked chip into shown Markdown source", async () => {
  await using screen = await render(
    <ComposerPromptEditorTiptap
      editorRef={createRef<ComposerPromptEditorHandle>()}
      value="**bold** end"
      cursor={0}
      richTextEnabled
      contextRecords={new Map()}
      skills={[]}
      disabled={false}
      placeholder=""
      onChange={() => {}}
      onPaste={() => {}}
    />,
  );
  const editor = screen.container.querySelector<HTMLElement & { editor: Editor }>(
    ".tiptap",
  )!.editor;
  await act(() => editor.chain().focus().setTextSelection(3).run());
  await vi.waitFor(() => expect(editor.state.doc.textContent).toBe("**bold** end"));

  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", "[Add a check](t3-context://v1/parked/parked_7) new");
  await act(() =>
    editor.view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData, cancelable: true })),
  );
  expect(editor.state.doc.textContent).toBe("**newbold** end");
});
