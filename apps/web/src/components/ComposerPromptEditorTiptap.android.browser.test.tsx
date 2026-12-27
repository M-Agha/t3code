import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import type { Editor } from "@tiptap/core";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { composerSubmissionIntentForKey } from "../composer-logic";
import {
  ComposerPromptEditorTiptap as ComposerPromptEditor,
  type ComposerPromptEditorHandle,
} from "./ComposerPromptEditorTiptap";

// ProseMirror picks its Android Enter path when its module is first evaluated, so this file reports
// Chrome on Android before any import runs.
vi.hoisted(() => {
  Object.defineProperty(navigator, "userAgent", {
    configurable: true,
    value:
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  });
});

// Fork (FORK.md, "Tundra on the phone"): the owner's phone sent on the on-screen keyboard's Enter.
it.each([true, false])(
  "on Android Enter adds a line, and Ctrl+Enter and Meta+Enter send (rich text: %s)",
  async (richTextEnabled) => {
    // Each Enter's intent, and whether it was the real event or ProseMirror's replay, a plain `Event`.
    const enters: Array<readonly [intent: string | null, event: "real" | "replayed"]> = [];
    await using screen = await render(
      <ComposerPromptEditor
        editorRef={createRef<ComposerPromptEditorHandle>()}
        value="first"
        cursor={5}
        richTextEnabled={richTextEnabled}
        contextRecords={new Map()}
        skills={[]}
        disabled={false}
        placeholder=""
        onChange={() => {}}
        onPaste={() => {}}
        onCommandKeyDown={(key, event) => {
          const intent = composerSubmissionIntentForKey({
            event,
            keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
            context: {},
            platform: "Linux armv81",
            isSoftwareKeyboardOpen: false,
            hasSoftwareKeyboard: true,
            isDraftThread: false,
          });
          if (key === "Enter") {
            enters.push([intent, event instanceof KeyboardEvent ? "real" : "replayed"]);
          }
          return intent !== null;
        }}
      />,
    );
    const { editor } = screen.container.querySelector<HTMLElement & { editor: Editor }>(".tiptap")!;
    await act(async () => editor.view.focus());

    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("second");
    await vi.waitFor(() => expect(editor.getText({ blockSeparator: "\n" })).toBe("first\nsecond"));
    expect(enters).toEqual([[null, "replayed"]]);

    enters.length = 0;
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
    await vi.waitFor(() =>
      expect(enters).toEqual([
        ["next", "real"],
        ["foreground", "real"],
      ]),
    );
    expect(editor.getText({ blockSeparator: "\n" })).toBe("first\nsecond");
  },
);
