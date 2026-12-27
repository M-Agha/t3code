import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import { emulateIpad } from "../../../test/touchDevice";
import { useRightPanelStore } from "../../rightPanelStore";
import { useFocusComposerOnThreadOpen } from "./useFocusComposerOnThreadOpen";

function ThreadProbe(props: { threadId: string }) {
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  useFocusComposerOnThreadOpen(
    scopeThreadRef(EnvironmentId.make("rename"), ThreadId.make(props.threadId)),
    root,
    true,
    false,
    () => composerRef.current?.focus(),
  );
  return (
    <div ref={setRoot}>
      <div data-sidebar-row="thread:beta">
        <input aria-label="Thread title" />
      </div>
      <textarea aria-label="Message" ref={composerRef} />
    </div>
  );
}

// regression: #27195 double-clicking another thread's row lost its rename field to the composer
it("keeps the sidebar rename input when a double-click opens another thread", async () => {
  // Focus lands immediately on mount and must not steal a rename input on the next frame either.
  using _frames = fakeTimers();
  await using screen = await render(<ThreadProbe threadId="alpha" />, {
    // A bare hook probe; nothing here navigates.
    router: false,
  });
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Message" }).element());

  const renameInput = screen.getByRole("textbox", { name: "Thread title" });
  renameInput.element().focus();
  await screen.rerender(<ThreadProbe threadId="beta" />);
  await act(() => vi.advanceTimersToNextFrame());
  await expect.element(renameInput).toHaveFocus();
});

// Fork (Tundra on the phone): FORK.md, "A mouse and keyboard on an iPad".
it.each([true, false])(
  "returning to a thread puts the cursor back in its side chat on an iPad (mouse: %s)",
  async (mouse) => {
    const initial = useRightPanelStore.getState();
    using _store = { [Symbol.dispose]: () => useRightPanelStore.setState(initial, true) };
    await using _device = await emulateIpad({ mouse });
    initial.openThread(
      scopeThreadRef(EnvironmentId.make("rename"), ThreadId.make(`with-side-chat-${mouse}`)),
      ThreadId.make("side"),
    );
    const ui = (threadId: string) => (
      <>
        <ThreadProbe threadId={threadId} />
        <div data-side-chat-pane="side">
          <div data-workspace-area="composer">
            <div
              aria-label="Side message"
              contentEditable
              role="textbox"
              suppressContentEditableWarning
              tabIndex={0}
            >
              Hi
            </div>
          </div>
        </div>
      </>
    );
    await using screen = await render(ui(`with-side-chat-${mouse}`), { router: false });
    const side = screen.getByRole("textbox", { name: "Side message" });
    await act(() => (side.element() as HTMLElement).focus());
    await screen.rerender(ui("other"));
    await act(() => (document.activeElement as HTMLElement | null)?.blur());
    await screen.rerender(ui(`with-side-chat-${mouse}`));
    expect(side.element() === document.activeElement).toBe(mouse);
  },
);
