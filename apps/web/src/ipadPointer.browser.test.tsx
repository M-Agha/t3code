// Fork (Tundra on the phone): FORK.md, "Tundra on the phone", "A mouse and keyboard on an iPad".
import "~/index.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { createRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../test/render";
import { emulateDevice, emulateIpad, IPAD_PORTRAIT, isShown, DESKTOP } from "../test/touchDevice";
import ProjectScriptsControl from "./components/ProjectScriptsControl";
import { DiffCommentAnnotation } from "./components/diffs/DiffCommentAnnotation";
import { PreviewChromeRow } from "./components/preview/PreviewChromeRow";
import { PreviewRecentUrlCard } from "./components/preview/PreviewRecentUrlCard";
import { useComposerMenuProps } from "./components/chat/composerEventScope";
import { ComposerHandleContext } from "./composerHandleContext";

const ENVIRONMENT = EnvironmentId.make("ipad-pointer");
const THREAD = scopeThreadRef(ENVIRONMENT, ThreadId.make("ipad-pointer-thread"));

const touchButtons = [
  {
    name: "Delete comment",
    ui: (
      <DiffCommentAnnotation
        kind="comment"
        rangeLabel="3"
        text="Rename this"
        onCancel={() => {}}
        onComment={() => {}}
        onDelete={() => {}}
      />
    ),
  },
  {
    name: "Remove localhost:3000 from history",
    ui: (
      <PreviewRecentUrlCard
        threadRef={THREAD}
        entry={{ url: "http://localhost:3000/", title: "App", lastVisitedAt: 1 } as never}
        disabled={false}
        onOpen={() => {}}
        onRemove={() => {}}
      />
    ),
  },
  {
    name: "Open in system browser",
    ui: (
      <PreviewChromeRow
        url="http://localhost:3000/"
        loading={false}
        canGoBack={false}
        canGoForward={false}
        refreshDisabled={false}
        urlInputRef={createRef<HTMLInputElement>()}
        onBack={() => {}}
        onForward={() => {}}
        onRefresh={() => {}}
        onStopLoading={() => {}}
        onSubmit={() => {}}
        onOpenInBrowser={() => {}}
      />
    ),
  },
];

it.each(touchButtons)("$name needs no hover on a touch screen", async ({ name, ui }) => {
  await using _device = await emulateDevice(IPAD_PORTRAIT);
  await using _screen = await render(ui);
  await expect.poll(() => isShown(page.getByRole("button", { name }))).toBe(true);
});

it.each(touchButtons)("$name waits for the mouse on the desktop", async ({ name, ui }) => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  await using _screen = await render(ui);
  await userEvent.unhover(page.getByRole("button", { name }));
  await expect.poll(() => isShown(page.getByRole("button", { name }))).toBe(false);
});

it("a project script's Edit button needs no hover on a touch screen", async () => {
  await using _device = await emulateDevice(IPAD_PORTRAIT);
  const script = { id: "dev", name: "Dev", command: "pnpm dev", icon: "play" } as never;
  await using _screen = await render(
    <ProjectScriptsControl
      environmentId={ENVIRONMENT}
      scripts={[script]}
      onRunScript={() => {}}
      onAddScript={vi.fn()}
      onUpdateScript={vi.fn()}
      onDeleteScript={vi.fn()}
    />,
  );
  await userEvent.click(page.getByRole("button", { name: "Script actions" }));
  await expect.poll(() => isShown(page.getByRole("button", { name: "Edit Dev" }))).toBe(true);
});

it.each([true, false])(
  "a closing composer menu puts the cursor in the message box on an iPad (mouse: %s)",
  async (mouse) => {
    await using _device = await emulateIpad({ mouse });
    const Probe = () => (useComposerMenuProps().finalFocus ? "message box" : "menu button");
    await using _screen = await render(
      <ComposerHandleContext value={createRef()}>
        <Probe />
      </ComposerHandleContext>,
    );
    await expect.element(page.getByText(mouse ? "message box" : "menu button")).toBeVisible();
  },
);
