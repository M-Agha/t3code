// oxlint-disable t3code/no-mock-soup-in-tests -- cases that stood in ChatView.browser.test.tsx, with the two mocks upstream grandfathers there (legacy-mock-soup-allowlist.json); and one spy that runs the real hook.
// Fork: the fork's cases of the whole chat view, beside upstream's ChatView.browser.test.tsx.
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import {
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { CatchUpError, CatchUpReading, type CatchUpSendInput } from "@t3tools/contracts/catchUp";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { VcsStatusStreamEvent } from "@t3tools/contracts/git";
import type { TerminalMetadataStreamEvent } from "@t3tools/contracts/terminal";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type {
  ThreadDecisionQuestion,
  ThreadDecisionsSnapshot,
  ThreadPinnedMessage,
} from "@t3tools/contracts/threadDecisions";
import { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import "~/components/catchUp/CatchUpPage";
import { startMainAppLocationTracking } from "~/components/sidebar/mainAppLocation";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { serverEnvironment } from "~/state/server";
import { terminalEnvironment } from "~/state/terminal";
import { environmentSession, readEnvironmentScope } from "~/state/session";
import { composerTargetKey, DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { chatThreadOf } from "~/pushAlerts/phoneAlerts.logic";
import { openAssistantCitation } from "~/lib/assistantCitationNavigation";
import { isEditableFocused } from "~/lib/editableFocus";
import { focusRaisesKeyboardQuery } from "~/lib/focusKeyboard";
import { isRightPanelOpen, useRightPanelStore } from "~/rightPanelStore";
import { openCommandPalette } from "~/commandPaletteBus";
import { useThreadUndoNotice } from "~/hooks/showThreadUndoNotice";
import { UNDO_MS, usePressedActions } from "~/components/catchUp/pressedActions";
import { armFreshSession, disarmFreshSession } from "~/components/chat/freshSessionArms";
import { ChatRightPanel } from "~/components/chat/ChatRightPanel";
import { useForkChatView } from "~/components/chat/useForkChatView";
import { useForkPanelPresence } from "~/components/chat/useForkPanelPresence";
import { RENDER_MARKDOWN_STORAGE_KEY } from "~/components/files/filePreviewMode";
import { pendingDraftWork } from "~/components/chat/pendingDraftWork";
import { useDecisionsPanelTab } from "~/components/chat/decisionsPanelTabStore";
import { usePinnedJumpStore } from "~/components/chat/pinnedJumpStore";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { applyThemePalette } from "~/themePalette";
import { useTerminalUiStateStore } from "~/terminalUiStateStore";
import { openThreadPopout, threadPopoutWindow } from "~/threadPopoutStore";
import { getWorkspaceFocusRequestVersion, startWorkspaceFocus } from "~/lib/workspaceFocus";
import { browserMiniPlayerSource, usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { applyPreviewServerSnapshot, clearThreadPreviewState } from "~/previewStateStore";
import { __resetLaunchThreadForTests } from "~/lastShownThread";
import { openApp } from "../../test/forkApp";
import {
  answerStreamRpc,
  emitThreadEvent,
  servePaged,
  threadWithQuestion,
} from "../../test/forkEnvironment";
import { type ForkFakeThread, serverTakesNoFiles } from "../../test/forkFixtures";
import { recordUses } from "../../test/forkUses";
import { saveMachine } from "../../test/savedMachine";
import {
  alsoAtTestEnd,
  DESKTOP,
  eachFrame,
  emulateDevice,
  emulateInstalledApp,
  emulateIpadMouse,
  emulateIpad,
  emulateMouseBesideTouch,
  fingersDown,
  heldFrames,
  IPAD_PORTRAIT,
  isOnScreen,
  isSheetClosed,
  isShown,
  longPress,
  paintsOf,
  PHONE,
  reduceMotion,
  sheetMotion,
  swipe,
  tap,
  undoneByTestEnd,
} from "../../test/touchDevice";
import appCss from "../index.css?inline";
import { act, fakeTimers, render, stubGlobal } from "../../test/render";
import { PanelLayoutControls } from "~/components/chat/PanelLayoutControls";

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ),
  (char) => char.charCodeAt(0),
);

/** Accepts every attachment upload without sending its bytes, until disposed. */
function acceptAttachmentUploads(): Disposable {
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // Sending verifies each ready upload still exists on the server.
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  const status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  return {
    [Symbol.dispose]: () => {
      send.mockRestore();
      status.mockRestore();
      mint[Symbol.dispose]();
      verify[Symbol.dispose]();
    },
  };
}

// One input event, where typing a key at a time takes seconds on a loaded CI runner.
const insertText = (text: string) => cdp().send("Input.insertText", { text });

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// Null runs the real compression; a test sets it to hold an image in preparation.
const compression = vi.hoisted(() => ({ gate: null as Promise<void> | null }));
vi.mock(import("~/lib/imageCompression"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    prepareImageForAttachment: async (...args) => {
      await compression.gate;
      return actual.prepareImageForAttachment(...args);
    },
  };
});

// A spy, for the cases of what ChatView gives the hook: it records each call and runs the real hook.
vi.mock("~/components/chat/useForkChatView", { spy: true });
// Fork (Tundra on the phone): how often the panel renders, for a closed one made ahead.
vi.mock("~/components/chat/ChatRightPanel", { spy: true });

/** The browser's own clipboard, with the page's leave to read it as given, until disposed. */
async function clipboardAccess(setting: "granted" | "denied"): Promise<AsyncDisposable> {
  const { targetInfo } = await cdp().send("Target.getTargetInfo");
  const browserContextId = targetInfo.browserContextId!;
  for (const [name, value] of [
    ["clipboard-write", "granted"],
    ["clipboard-read", setting],
  ] as const) {
    await cdp().send("Browser.setPermission", {
      browserContextId,
      permission: { name, allowWithoutSanitization: false },
      setting: value,
    });
  }
  return {
    [Symbol.asyncDispose]: async () =>
      void (await cdp().send("Browser.resetPermissions", { browserContextId })),
  };
}

/** Fork (Tundra on the phone): a thread on the phone, for "A Paste button" (FORK.md). */
async function openPhoneComposer(
  name: string,
  {
    open = true,
    touch = true,
    takesFiles = true,
    device = PHONE as Parameters<typeof emulateDevice>[0],
  } = {},
) {
  const stack = new AsyncDisposableStack();
  const thread = threadWithHistory(name, 1);
  const other = threadWithHistory(`${name}-other`, 1);
  if (!takesFiles) stack.use(serverTakesNoFiles());
  stack.use(installFakeEnvironment([thread, other], { acceptCommands: true }));
  stack.use(injectAppCss());
  stack.use(await emulateDevice(device, { touch }));
  const app = stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  stack.use(acceptAttachmentUploads());
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByTestId("composer-editor");
  const closed = page.getByRole("button", { name: "Expand composer" });
  if (open) await userEvent.click(closed);
  // A phone has it in the menu of its + ("The message box is one row"), a wider screen beside the paperclip.
  const isPhone = device.width < 640;
  const pasteButton = page.getByRole(isPhone ? "menuitem" : "button", {
    name: "Paste",
    exact: true,
  });
  const showPaste = async () => {
    if (isPhone) await page.getByRole("button", { name: "Attach", exact: true }).click();
    await expect.element(pasteButton, { timeout: 5_000 }).toBeVisible();
  };
  return {
    app,
    isPhone,
    other,
    editor,
    closed,
    draftKey: composerTargetKey(scopeThreadRef(ENVIRONMENT_ID, thread.id)),
    pasteButton,
    showPaste,
    paste: async () => {
      await showPaste();
      await pasteButton.click();
    },
    picture: page.getByRole("button", { name: "Preview image.png" }),
    /** As a dialog of the browser does. A blur while the composer still opens is ignored, so again. */
    closeByBlur: () =>
      vi.waitFor(() => {
        if (closed.query() === null) {
          const element = editor.element() as HTMLElement;
          element.focus();
          element.blur();
        }
        expect(closed.query()).not.toBeNull();
      }),
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

const NOTHING_TO_PASTE = "Nothing to paste. Attach a picture instead.";
const NOTHING_WAS_PASTED = "Nothing was pasted. Attach a picture instead.";
const CLIPBOARD_REFUSED =
  "The browser did not let Tundra read the clipboard. Attach the picture instead.";
/**
 * Paste's own line, word for word. Found by its start, and kept once seen, since a toast leaves: other
 * words then fail as words and not by the clock.
 */
const pasteSays = (line: string) => {
  const said = new Set<string>();
  const start = page.getByText(/^(Nothing to paste|Nothing was pasted|The browser did not let)/);
  return vi.waitFor(() => {
    for (const element of start.elements()) {
      if (element.checkVisibility()) said.add(element.textContent);
    }
    expect([...said]).toContain(line);
  });
};

/** Tundra goes out of sight and comes back. */
const hideApp = () => {
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  visibility.mockRestore();
};

it.each([
  ["open", true],
  ["closed", false],
] as const)("Paste attaches the clipboard's picture (composer %s)", async (state, open) => {
  using uses = recordUses();
  await using view = await openPhoneComposer(`thread-paste-${state}`, { open });
  await using _access = await clipboardAccess("granted");
  window.focus();
  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": new Blob([PNG], { type: "image/png" }) }),
  ]);
  await view.paste();
  await expect.element(view.picture).toBeVisible();
  // Fork (use counter): the whole app, whose server has the use once Tundra is hidden.
  hideApp();
  await vi.waitFor(() => expect(uses.sent()).toEqual({ "phone-paste": 1 }));
  expect(uses.counted()).toEqual({ "phone-paste": 1 });
});

it("Paste puts the clipboard's text at the caret and keeps the keyboard", async () => {
  await using view = await openPhoneComposer("thread-paste-text");
  await using _access = await clipboardAccess("granted");
  await insertText("before after");
  for (let i = 0; i < "after".length; i++) await userEvent.keyboard("{ArrowLeft}");
  await navigator.clipboard.writeText("pasted ");
  await view.paste();
  await expect.element(view.editor).toHaveTextContent("before pasted after");
  expect(page.getByText(/^Nothing was pasted\./).query()).toBeNull();
  await expect.element(view.editor).toHaveFocus();
});

it("Paste ends the word the keyboard is still composing, and the composer stays open", async () => {
  await using view = await openPhoneComposer("thread-paste-composing");
  await using _access = await clipboardAccess("granted");
  const compose = (text: string) =>
    cdp().send("Input.imeSetComposition", {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    });
  await navigator.clipboard.writeText(" pasted");
  await insertText("look at ");
  await compose("this");
  await view.paste();
  await expect.element(view.editor).toHaveTextContent("look at this pasted");
  await compose(" and");
  await insertText(" and that");
  await expect.element(view.editor).toHaveTextContent("look at this pasted and that");
  expect(view.closed.query()).toBeNull();
});

it("Paste on an iPad leaves the keyboard down when nobody was typing", async () => {
  await using view = await openPhoneComposer("thread-paste-ipad", {
    open: false,
    device: IPAD_PORTRAIT,
  });
  await using _access = await clipboardAccess("granted");
  window.focus();
  await navigator.clipboard.writeText("pasted");
  (document.activeElement as HTMLElement | null)?.blur();
  await view.paste();
  await expect.element(view.editor).toHaveTextContent("pasted");
  await expect.element(view.editor).not.toHaveFocus();
});

it("Paste takes a clipboard that holds only formatted text", async () => {
  await using view = await openPhoneComposer("thread-paste-html");
  await using _access = await clipboardAccess("granted");
  await navigator.clipboard.write([new ClipboardItem({ "text/html": "<b>bold</b> words" })]);
  await view.paste();
  await expect.element(view.editor).toHaveTextContent("bold words");
});

it("Paste into the closed composer brings the text with its links", async () => {
  await using view = await openPhoneComposer("thread-paste-link", { open: false });
  await using _access = await clipboardAccess("granted");
  window.focus();
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/plain": "see the docs",
      "text/html": 'see <a href="https://example.com/docs">the docs</a>',
    }),
  ]);
  await view.paste();
  await expect.element(view.closed).toHaveTextContent("see [the docs](https://example.com/docs)");
});

it("a message sent while Paste still reads is stopped, not sent without the picture", async () => {
  await using view = await openPhoneComposer("thread-paste-send");
  await insertText("Look at this");
  using _read = vi
    .spyOn(navigator.clipboard, "read")
    .mockImplementation(() => Promise.withResolvers<ClipboardItems>().promise);
  await view.paste();
  await page.getByRole("button", { name: "Submit message" }).click();
  await expect.element(page.getByText(/^Still bringing attached context/)).toBeVisible();
  await expect.element(view.editor).toHaveTextContent("Look at this");
});

it("Paste folds a long text into a file, as an ordinary paste does", async () => {
  await using view = await openPhoneComposer("thread-paste-long");
  await using _access = await clipboardAccess("granted");
  await navigator.clipboard.writeText("a long line of a log\n".repeat(2_000));
  await view.paste();
  await expect.element(page.getByRole("button", { name: /pasted-text\.txt/ })).toBeVisible();
  expect(view.editor.element().textContent).not.toContain("a long line");
});

it("Paste says so when the clipboard is empty, and when it may not be read", async () => {
  await using view = await openPhoneComposer("thread-paste-nothing");
  {
    await using _access = await clipboardAccess("granted");
    await navigator.clipboard.writeText("");
    await view.paste();
    await pasteSays(NOTHING_TO_PASTE);
  }
  await using _access = await clipboardAccess("denied");
  await view.paste();
  await pasteSays(CLIPBOARD_REFUSED);
  await expect.element(view.picture).not.toBeInTheDocument();
});

it("Paste calls a clipboard that holds an empty text empty, as another browser may give it", async () => {
  await using view = await openPhoneComposer("thread-paste-empty-text");
  using _read = vi
    .spyOn(navigator.clipboard, "read")
    .mockResolvedValue([new ClipboardItem({ "text/plain": "" })]);
  await view.paste();
  await pasteSays(NOTHING_TO_PASTE);
});

it.each(["same chat", "another chat", "a page without a chat"] as const)(
  "a picture that arrives after the browser asked goes to the draft it was pasted in (%s)",
  async (then) => {
    await using view = await openPhoneComposer(`thread-paste-asked-${then.replaceAll(" ", "-")}`);
    const answered = Promise.withResolvers<void>();
    using read = vi.spyOn(navigator.clipboard, "read").mockImplementation(async () => {
      await answered.promise;
      return [new ClipboardItem({ "image/png": new Blob([PNG], { type: "image/png" }) })];
    });
    await view.showPaste();
    (view.pasteButton.element() as HTMLElement).click();
    // Within the tap itself: a browser refuses a read that comes later.
    expect(read).toHaveBeenCalledOnce();
    // The browser's question blurs the editor, which closes the phone's composer.
    await view.closeByBlur();
    if (then === "another chat") {
      await view.app.router.navigate({ to: `/${ENVIRONMENT_ID}/${view.other.id}` });
      await expect.element(page.getByText(`Answer 0 for ${view.other.id}.`)).toBeVisible();
    }
    if (then === "a page without a chat") {
      await view.app.router.navigate({ to: "/welcome" });
      await expect.element(view.editor).not.toBeInTheDocument();
    }
    // Typing in the other chat is not interrupted. In the first one the editor has no focus here.
    const left = vi.fn();
    if (then === "another chat") {
      await userEvent.click(view.closed);
      await expect.element(view.editor).toHaveFocus();
      view.editor.element().addEventListener("blur", left);
    }
    const pasted = vi.fn();
    window.addEventListener("paste", pasted, true);
    using _listener = {
      [Symbol.dispose]: () => window.removeEventListener("paste", pasted, true),
    };
    expect(pendingDraftWork.has(view.draftKey)).toBe(true);
    await act(async () => answered.resolve());
    await vi.waitFor(() => expect(pendingDraftWork.has(view.draftKey)).toBe(false));
    expect(pasted).toHaveBeenCalledTimes(then === "same chat" ? 1 : 0);
    expect(left).not.toHaveBeenCalled();
    if (then === "same chat") {
      await expect.element(view.picture).toBeVisible();
      expect(page.getByText(/^Nothing was pasted\./).query()).toBeNull();
    } else await pasteSays(NOTHING_WAS_PASTED);
  },
);

it("a send that waits for a picture survives a Paste with nothing in it", async () => {
  await using view = await openPhoneComposer("thread-paste-held");
  await using _access = await clipboardAccess("granted");
  const compressed = Promise.withResolvers<void>();
  compression.gate = compressed.promise;
  using _compression = { [Symbol.dispose]: () => (compression.gate = null) };
  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": new Blob([PNG], { type: "image/png" }) }),
  ]);
  await view.paste();
  await insertText("Look at this");
  await page.getByRole("button", { name: "Submit message" }).click();
  await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
  await navigator.clipboard.writeText("");
  for (const [setting, line] of [
    ["granted", NOTHING_TO_PASTE],
    ["denied", CLIPBOARD_REFUSED],
  ] as const) {
    await using _reading = await clipboardAccess(setting);
    await view.paste();
    await pasteSays(line);
  }
  compressed.resolve();
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        attachments: [expect.objectContaining({ type: "image" })],
      }),
    ),
  );
});

/** A finger held for as long as a long press; `end` is how it leaves. */
async function holdOn(
  button: Element,
  end: "touchEnd" | "touchCancel",
  whileHeld: () => void,
): Promise<void> {
  const { left, top, width, height } = button.getBoundingClientRect();
  const middle = { x: left + width / 2, y: top + height / 2 };
  using _timers = alsoAtTestEnd(fakeTimers());
  const during = async () => {
    await act(() => void vi.advanceTimersByTime(500));
    whileHeld();
  };
  await swipe(middle, middle, { steps: 0, end, during });
}

async function holdSend(name: string, end: "touchEnd" | "touchCancel", whileHeld: () => void) {
  const send = page.getByRole("button", { name, exact: true });
  await expect.element(send).toBeEnabled();
  await holdOn(send.element(), end, whileHeld);
}

/** A phone on a thread whose one turn has this status, with a draft that is not sent yet. */
async function openPhoneDraft(
  name: string,
  status: "running" | "starting",
  draft: string,
  {
    followUpBehavior = "steer",
    queued = [],
  }: {
    readonly followUpBehavior?: "steer" | "queue";
    readonly queued?: FakeThread["runs"];
  } = {},
) {
  const stack = new AsyncDisposableStack();
  // Also when a wait in here fails or the case ends by its limit: the next must not find this app.
  onTestFinished(() => stack.disposeAsync());
  const history = threadWithHistory(name, 1);
  const run = { ...history.runs[0]!, status, completedAt: null };
  const thread = { ...history, runs: [run, ...queued] };
  stack.use(installFakeEnvironment([thread], { acceptCommands: true }));
  stack.use(injectAppCss());
  stack.use(await emulateDevice(PHONE));
  stack.use(
    // Before the first render: this setter tells no component that is already drawn.
    await openApp(`/${ENVIRONMENT_ID}/${history.id}`, () =>
      __setClientSettingsForTests({
        ...DEFAULT_CLIENT_SETTINGS,
        onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
        followUpBehavior,
      }),
    ),
  );
  // The first app of a run can take seconds on a loaded machine.
  await expect
    .element(page.getByRole("button", { name: "Expand composer" }), { timeout: 10_000 })
    .toBeVisible();
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, history.id);
  await act(() => useComposerDraftStore.getState().setPrompt(threadRef, draft));
  return stack;
}

// Fork (FORK.md, "Tundra on the phone", "A long press on Send"): both Send buttons a phone shows, over
// a turn whose default is to steer. The closed composer's takes no press while a turn runs, only
// while one starts.
const dispatchedMessages = () =>
  dispatchedCommands().filter(({ type }) => type === "message.dispatch");
/** The closed composer's Send. Read with no wait: the clock is stopped while a finger is down. */
const closedSend = () =>
  document.querySelector<HTMLButtonElement>(
    'button[data-chat-composer-transition-actions="true"]',
  )!;

// A steer finds no turn to steer until the one that starts runs, so it starts at once.
it.each([
  ["open", "running", "steer", "Steer message", "Queue message", "queue_after_active"],
  ["closed", "starting", "steer", "Send message", "Queue message", "queue_after_active"],
  ["closed", "starting", "queue", "Send message", "Steer message", "start_immediately"],
] as const)(
  "a long press on the %s composer's Send, a turn %s and %s the default, does the other",
  async (composer, status, followUpBehavior, byDefault, held, mode) => {
    const name = `thread-hold-${composer}-${followUpBehavior}`;
    using uses = recordUses();
    await using _phone = await openPhoneDraft(name, status, "Then the docs", { followUpBehavior });
    if (composer === "open") {
      await userEvent.click(page.getByRole("button", { name: "Expand composer" }));
    }
    let shown: Element | null = null;
    await holdSend(byDefault, "touchEnd", () => {
      shown = page.getByRole("button", { name: held, exact: true }).query();
    });
    expect(shown).not.toBeNull();
    await vi.waitFor(() => expect(dispatchedMessages()).toHaveLength(1));
    expect(dispatchedMessages()[0]).toMatchObject({
      text: "Then the docs",
      dispatchMode: { type: mode },
    });
    await vi.waitFor(() => expect(uses.counted()).toEqual({ "phone-send-hold": 1 }));
  },
);

it("a mouse's click on the closed Send is the default send, whatever keys are down", async () => {
  await using _phone = await openPhoneDraft("thread-hold-mouse", "starting", "Then the docs");
  await expect.element(page.getByRole("button", { name: "Send message" })).toBeEnabled();
  const init = { bubbles: true, cancelable: true, pointerType: "mouse" };
  const down = new PointerEvent("pointerdown", init);
  closedSend().dispatchEvent(down);
  // Or the press takes the focus, and with it a phone's keyboard.
  expect(down.defaultPrevented).toBe(true);
  closedSend().dispatchEvent(new MouseEvent("click", { ...init, metaKey: true, ctrlKey: true }));
  await vi.waitFor(() => expect(dispatchedMessages()).toHaveLength(1));
  expect(dispatchedMessages()[0]).toMatchObject({ dispatchMode: { type: "start_immediately" } });
});

it("a finger held on the closed Send while a turn runs, which disables it, does nothing", async () => {
  await using _phone = await openPhoneDraft("thread-hold-disabled", "running", "Then the docs");
  const vibrate = vi.spyOn(navigator, "vibrate").mockReturnValue(true);
  onTestFinished(() => vibrate.mockRestore());
  await vi.waitFor(() => expect(closedSend().disabled).toBe(true));
  const before = closedSend().outerHTML;
  let during = "";
  await holdOn(closedSend(), "touchEnd", () => (during = closedSend().outerHTML));
  expect(during).toBe(before);
  expect(vibrate).not.toHaveBeenCalled();
  expect(dispatchedMessages()).toEqual([]);
});

it.each([
  ["open", "steer"],
  ["open", "queue"],
  ["closed", "steer"],
  ["closed", "queue"],
] as const)(
  "on the %s composer, with %s the default, a held Send only updates the queued message that is edited",
  async (composer, followUpBehavior) => {
    const name = `thread-hold-edit-${composer}-${followUpBehavior}`;
    const queued = {
      ...threadWithHistory(name, 1).runs[0]!,
      id: RunId.make(`${name}-queued`),
      ordinal: 2,
      userMessageId: MessageId.make(`${name}-queued-user`),
      status: "queued" as const,
      startedAt: null,
      completedAt: null,
    };
    // A turn that starts is one a queued message can be steered into.
    await using _phone = await openPhoneDraft(name, "starting", "", {
      followUpBehavior,
      queued: [queued],
    });
    await userEvent.click(page.getByRole("button", { name: "Expand composer" }));
    await userEvent.click(page.getByLabelText("Edit queued message"));
    const update = page.getByRole("button", { name: "Update queued message" });
    await expect.element(update).toBeEnabled();
    if (composer === "closed") {
      // The edit stays open when the composer closes.
      await userEvent.click(page.getByText(`Answer 0 for ${name}.`));
      await expect.element(page.getByRole("button", { name: "Expand composer" })).toBeVisible();
      await vi.waitFor(() => expect(closedSend().disabled).toBe(false));
    }
    const send = composer === "closed" ? closedSend() : update.element();
    const label = send.getAttribute("aria-label");
    let held: string | null = null;
    await holdOn(send, "touchEnd", () => (held = send.getAttribute("aria-label")));
    expect(held).toBe(label);
    const sent = () =>
      dispatchedCommands().flatMap(({ type }) => (type.startsWith("queued-") ? [type] : []));
    await vi.waitFor(() => expect(sent()).toContain("queued-run.edit"));
    // The edit closes as it is saved, which is when a modifier would steer the message as well.
    await expect.element(page.getByLabelText("Edit queued message")).toBeVisible();
    await expect.element(update).not.toBeInTheDocument();
    expect(sent()).toEqual(["queued-run.edit"]);
  },
);

it.each([
  // A running turn cannot be forked, which the app says, as it does to a tap.
  ["/fork", "Cannot fork from the last response."],
  ["/clear", "Your next message starts a fresh session"],
])("a held Send gives %s to the app, as a tap does, while a turn runs", async (draft, answer) => {
  using uses = recordUses();
  const name = `thread-hold-local-${draft.slice(1)}`;
  await using _phone = await openPhoneDraft(name, "running", draft);
  await userEvent.click(page.getByRole("button", { name: "Expand composer" }));
  let label: string | null = null;
  await holdSend("Submit message", "touchEnd", () => {
    label = document.querySelector('button[type="submit"]')!.getAttribute("aria-label");
  });
  expect(label).toBe("Submit message");
  await expect.element(page.getByText(answer)).toBeVisible();
  expect(dispatchedMessages()).toEqual([]);
  // Fork (use counter): the hold did what a tap does.
  expect(uses.counted()).toEqual({});
});

it("the closed Send shows no other action for a draft that runs in the app", async () => {
  await using _phone = await openPhoneDraft("thread-hold-local", "starting", "/fork");
  let label: string | null = null;
  await holdSend("Send message", "touchCancel", () => {
    label = closedSend().getAttribute("aria-label");
  });
  expect(label).toBe("Send message");
});

it("Paste says so when the message box takes no text", async () => {
  // A new chat whose project is gone: its box is closed to text until another is picked.
  using _environment = installFakeEnvironment([]);
  using _css = injectAppCss();
  await using _device = await emulateDevice(PHONE, { touch: true });
  const draftId = DraftId.make("draft-paste-no-project");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(
      scopeProjectRef(ENVIRONMENT_ID, ProjectId.make("project-gone")),
      draftId,
      { threadId: ThreadId.make("thread-paste-no-project") },
    );
  await using _app = await openApp(`/draft/${draftId}`);
  await using _access = await clipboardAccess("granted");
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveAttribute("contenteditable", "false");
  window.focus();
  await navigator.clipboard.writeText("pasted");
  await page.getByRole("button", { name: "Attach", exact: true }).click();
  await page.getByRole("menuitem", { name: "Paste", exact: true }).click();
  await pasteSays(NOTHING_WAS_PASTED);
  await expect.element(editor).not.toHaveTextContent("pasted");
});

it("there is no + and so no Paste where the server takes no files", async () => {
  await using view = await openPhoneComposer("thread-paste-no-files", {
    open: false,
    takesFiles: false,
  });
  const attach = page.getByRole("button", { name: "Attach", exact: true });
  await expect.element(view.closed).toBeVisible();
  expect(attach.query()).toBeNull();
  await userEvent.click(view.closed);
  await expect.element(page.getByRole("button", { name: "Submit message" })).toBeVisible();
  expect(attach.query()).toBeNull();
});

it.each([
  ["a phone", PHONE],
  ["an upright iPad", IPAD_PORTRAIT],
] as const)(
  "there is no Paste with a mouse, nor where the browser cannot read the clipboard (%s's width)",
  async (_name, device) => {
    const isPhone = device === PHONE;
    const shown = isPhone
      ? page.getByRole("menuitem", { name: "Files", exact: true })
      : page.getByRole("button", { name: "Attach files" });
    const openMenu = async () => {
      if (isPhone) await page.getByRole("button", { name: "Attach", exact: true }).click();
      await expect.element(shown).toBeVisible();
    };
    {
      await using view = await openPhoneComposer(`thread-paste-mouse-${device.width}`, {
        touch: false,
        open: false,
        device,
      });
      await openMenu();
      expect(view.pasteButton.query()).toBeNull();
    }
    using _clipboard = vi
      .spyOn(Navigator.prototype, "clipboard", "get")
      .mockReturnValue({} as Clipboard);
    await using view = await openPhoneComposer(`thread-paste-unread-${device.width}`, {
      open: false,
      device,
    });
    await openMenu();
    expect(view.pasteButton.query()).toBeNull();
  },
);

/** Reports Chrome on an Android phone to the page, until disposed. */
const reportAndroid = (): Disposable =>
  vi
    .spyOn(navigator, "userAgent", "get")
    .mockReturnValue(
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
    );

/** Which inputs asked for the system's file picker, which stays shut, until disposed. */
function holdFilePicker(): Disposable & { readonly asked: HTMLInputElement[] } {
  const asked: HTMLInputElement[] = [];
  const hold = (event: MouseEvent) => {
    if (event.target instanceof HTMLInputElement && event.target.type === "file") {
      event.preventDefault();
      asked.push(event.target);
    }
  };
  window.addEventListener("click", hold, true);
  return { asked, [Symbol.dispose]: () => window.removeEventListener("click", hold, true) };
}

/** What attaches on Android: items of the + menu on a phone, buttons of their own on a wider screen. */
async function androidAttach(name: "Photos" | "Files", isPhone: boolean) {
  if (!isPhone) {
    return page.getByRole("button", { name: name === "Photos" ? "Add a picture" : "Attach files" });
  }
  await page.getByRole("button", { name: "Attach", exact: true }).click();
  return page.getByRole("menuitem", { name, exact: true });
}

it.each([
  ["in an open box on a phone", PHONE, true],
  ["in the phone's row", PHONE, false],
  ["on an upright tablet", IPAD_PORTRAIT, false],
] as const)(
  "on Android pictures have their own way in, which takes Paste's place (%s)",
  async (_name, device, open) => {
    using uses = recordUses();
    using _android = reportAndroid();
    await using view = await openPhoneComposer(`thread-picture-${device.width}-${open}`, {
      open,
      device,
    });
    using picker = holdFilePicker();
    const button = await androidAttach("Photos", view.isPhone);
    await expect.element(button, { timeout: 5_000 }).toBeVisible();
    expect(view.pasteButton.query()).toBeNull();
    const { width, height } = button.element().getBoundingClientRect();
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);

    await button.click();
    expect(picker.asked).toHaveLength(1);
    const input = picker.asked[0]!;
    // Pictures only opens Android's picture picker; one picture makes a single tap enough there.
    expect([input.accept, input.multiple]).toEqual(["image/*", false]);

    // The picker blurs the editor, which closes the phone's composer.
    if (view.isPhone) await view.closeByBlur();
    const files = new DataTransfer();
    files.items.add(new File([PNG], "image.png", { type: "image/png" }));
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await expect.element(view.picture).toBeVisible();
    await vi.waitFor(() => expect(uses.counted()).toEqual({ "phone-picture": 1 }));
  },
);

it.each([
  ["a phone", PHONE],
  ["an upright tablet", IPAD_PORTRAIT],
] as const)("on Android any file can still be picked, and several (%s)", async (_name, device) => {
  using _android = reportAndroid();
  await using view = await openPhoneComposer(`thread-picture-files-${device.width}`, {
    open: false,
    device,
  });
  using picker = holdFilePicker();
  await (await androidAttach("Files", view.isPhone)).click();
  expect(picker.asked.map((input) => [input.accept, input.multiple])).toEqual([["", true]]);
});

it.each([
  ["a phone", PHONE],
  ["an upright tablet", IPAD_PORTRAIT],
] as const)(
  "on Android pictures need no clipboard, which a page on plain HTTP lacks (%s)",
  async (_name, device) => {
    using _android = reportAndroid();
    using _clipboard = vi
      .spyOn(Navigator.prototype, "clipboard", "get")
      .mockReturnValue({} as Clipboard);
    await using view = await openPhoneComposer(`thread-picture-no-clipboard-${device.width}`, {
      open: false,
      device,
    });
    const pictures = await androidAttach("Photos", view.isPhone);
    await expect.element(pictures, { timeout: 5_000 }).toBeVisible();
  },
);

it("on Android there is no picture button with a mouse, nor where the server takes no files", async () => {
  using _android = reportAndroid();
  const button = page.getByRole("button", { name: "Add a picture" });
  {
    await using _view = await openPhoneComposer("thread-picture-mouse", {
      open: false,
      touch: false,
      device: IPAD_PORTRAIT,
    });
    await expect.element(page.getByRole("button", { name: "Attach files" })).toBeVisible();
    expect(button.query()).toBeNull();
  }
  await using view = await openPhoneComposer("thread-picture-no-files", {
    open: false,
    takesFiles: false,
    device: IPAD_PORTRAIT,
  });
  await expect.element(view.editor).toBeVisible();
  expect(button.query()).toBeNull();
});

// Fork (Tundra on the phone), item 1: an installed app reopens where it was.
/** Shows `thread` once, as this device last did, then launches the app at / as a new page load. */
async function launchAfterShowing(
  thread: FakeThread,
  launch: {
    readonly installed: "display-mode" | "navigator.standalone" | false;
    readonly at?: FakeThread[];
  },
) {
  {
    using _environment = installFakeEnvironment([thread]);
    await using _shown = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
    await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  }
  const stack = new AsyncDisposableStack();
  try {
    stack.use(installFakeEnvironment(launch.at ?? [thread]));
    if (launch.installed === "display-mode") stack.use(emulateInstalledApp());
    if (launch.installed === "navigator.standalone") {
      stack.use(stubNavigatorStandalone());
    }
    __resetLaunchThreadForTests();
    const app = stack.use(await openApp("/"));
    return { app, [Symbol.asyncDispose]: () => stack.move().disposeAsync() };
  } catch (error) {
    await stack.disposeAsync();
    throw error;
  }
}

/** Safari's mark of a Home Screen app, alone: no `display-mode` match. */
function stubNavigatorStandalone(): Disposable {
  Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
  return { [Symbol.dispose]: () => Reflect.deleteProperty(navigator, "standalone") };
}

const atDraft = (app: {
  readonly router: { readonly state: { readonly location: { readonly pathname: string } } };
}) => vi.waitFor(() => expect(app.router.state.location.pathname).toMatch(/^\/draft\//));

it.each([
  ["phone", PHONE],
  ["upright iPad", IPAD_PORTRAIT],
] as const)(
  "an installed app launched at / reopens the thread it last showed (%s)",
  async (_, size) => {
    const thread = threadWithHistory("thread-last-shown", 1);
    await using _device = await emulateDevice(size);
    await using launched = await launchAfterShowing(thread, { installed: "display-mode" });

    await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
    expect(launched.app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`);
  },
);

it("a Home Screen app on the iPad, known only by navigator.standalone, reopens its last thread", async () => {
  const thread = threadWithHistory("thread-standalone", 1);
  await using _device = await emulateDevice(IPAD_PORTRAIT);
  await using launched = await launchAfterShowing(thread, { installed: "navigator.standalone" });

  await vi.waitFor(() =>
    expect(launched.app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`),
  );
});

it("an installed app reopens a settled thread outside the thread list", async () => {
  const thread = { ...threadWithHistory("thread-older-settled", 1), olderSettled: true as const };
  await using _device = await emulateDevice(PHONE);
  await using launched = await launchAfterShowing(thread, { installed: "display-mode" });

  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  expect(launched.app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`);
});

it("an installed app opens a draft when the thread it last showed was deleted", async () => {
  const thread = threadWithHistory("thread-deleted", 1);
  await using _device = await emulateDevice(PHONE);
  await using launched = await launchAfterShowing(thread, {
    installed: "display-mode",
    at: [{ ...thread, deleted: true }],
  });

  await atDraft(launched.app);
});

it("an installed app opens a draft when the thread it last showed is on a Mac no longer paired", async () => {
  const thread = threadWithHistory("thread-unpaired", 1);
  await using _device = await emulateDevice(PHONE);
  {
    using _environment = installFakeEnvironment([thread]);
    await using _shown = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
    await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  }
  localStorage.setItem(
    "t3code:last-shown-thread:v1",
    JSON.stringify({ environmentId: "environment-unpaired", threadId: thread.id }),
  );
  using _environment = installFakeEnvironment([thread]);
  using _installed = emulateInstalledApp();
  __resetLaunchThreadForTests();
  await using app = await openApp("/");

  await atDraft(app);
});

it("an installed app whose page load starts on a thread opens a draft at its first /", async () => {
  const thread = threadWithHistory("thread-load-elsewhere", 1);
  using _environment = installFakeEnvironment([thread]);
  await using _device = await emulateDevice(PHONE);
  using _installed = emulateInstalledApp();
  // A reload on the thread: this device last showed it.
  localStorage.setItem(
    "t3code:last-shown-thread:v1",
    JSON.stringify({ environmentId: ENVIRONMENT_ID, threadId: thread.id }),
  );
  __resetLaunchThreadForTests();
  await using app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  await act(() => app.router.navigate({ to: "/" }));
  await atDraft(app);
});

it("an installed app launched on a first entry a sheet left goes to its thread, not a blank page", async () => {
  const thread = threadWithHistory("thread-first-leftover", 1);
  using _environment = installFakeEnvironment([thread]);
  // With a mouse: no step-off, whose back() from a first entry would leave the test page.
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using _installed = emulateInstalledApp();
  localStorage.setItem(
    "t3code:last-shown-thread:v1",
    JSON.stringify({ environmentId: ENVIRONMENT_ID, threadId: thread.id }),
  );
  __resetLaunchThreadForTests();
  await using app = await openApp("/", undefined, {
    history: "browser",
    onFirstEntryLeftover: true,
  });

  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`);
});

it("after the launch, a visit to / in the installed app opens a draft", async () => {
  const thread = threadWithHistory("thread-launch-once", 1);
  await using _device = await emulateDevice(PHONE);
  await using launched = await launchAfterShowing(thread, { installed: "display-mode" });
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  await act(() => launched.app.router.navigate({ to: "/" }));
  await atDraft(launched.app);
});

// Fork (Catch up): FORK.md, "The catch-up page".
it("a page load at / shows the catch-up page, and every later / opens a draft", async () => {
  const thread = threadWithHistory("thread-desktop-index", 1);
  using uses = recordUses();
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  await using launched = await launchAfterShowing(thread, { installed: false });
  const { router } = launched.app;

  await expect.element(page.getByRole("heading", { name: "Catch up", level: 1 })).toHaveFocus();
  expect(router.state.location.pathname).toBe("/catch-up");
  // Fork (use counter): an input, so the app's in-use has gone out; the launch opened the page.
  await userEvent.keyboard("{Shift}");
  expect(uses.counted()).toEqual({});

  await act(() => router.navigate({ to: "/" }));
  await atDraft(launched.app);
  // The page's key, from the draft's composer.
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}u{/Shift}{/ControlOrMeta}");
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/catch-up"));
  await vi.waitFor(() => expect(uses.counted()).toEqual({ "catch-up-open": 1 }));
});

it("the page's key pressed in a thread pop-out opens it in the main window", async () => {
  const thread = threadWithHistory("thread-catch-up-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef) as typeof window;
  await vi.waitFor(() => expect(popout.document.querySelector("[contenteditable]")).not.toBeNull());

  const mod = navigator.platform.startsWith("Mac") ? "metaKey" : "ctrlKey";
  const chord = { key: "u", code: "KeyU", shiftKey: true, [mod]: true, cancelable: true };
  await act(() => void popout.dispatchEvent(new popout.KeyboardEvent("keydown", chord)));
  await vi.waitFor(() => expect(app.router.state.location.pathname).toBe("/catch-up"));
});

const decodeReading = Schema.decodeUnknownSync(CatchUpReading);
const READ_AT = "2026-12-25T20:00:00.000Z";

/** What the server sends the page, with `part` in place of its empty lists. */
const readingOf = (part: object = {}, behind = false) => {
  const none = { settled: 0, helperEnded: 0, helperAsking: 0, delegated: 0, sideChat: 0 };
  return decodeReading({
    behind,
    snapshot: {
      readAt: READ_AT,
      mark: null,
      knownMerges: [],
      since: { at: READ_AT, from: "day" },
      questions: [],
      notYours: { ...none, workflowStep: 0, gone: 0 },
      decided: [],
      decidedTotal: 0,
      decidedByHelpers: 0,
      agentAnswered: [],
      merged: [],
      mergedTotal: 0,
      openPullRequests: 0,
      replies: [],
      parkedForYou: 0,
      ...part,
    },
  });
};

/** The page's server part. The registry outlives a test's app, so an earlier subscription is dropped. */
const catchUpReads = (first: CatchUpReading) => {
  const answer = answerStreamRpc(WS_METHODS.catchUpSubscribe, first);
  appAtomRegistry.refresh(
    serverEnvironment.catchUpLive({ environmentId: ENVIRONMENT_ID, input: {} }),
  );
  return answer;
};

it("marks the reading shown, not the press, and its Undo puts the old mark back", async () => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  await using _environment = installFakeEnvironment([]);
  const mark = { seenAt: "2026-12-25T09:00:00.000Z", merges: ["old"] };
  using reads = catchUpReads(readingOf({ mark, knownMerges: ["old", "new"] }));
  const moves: Array<unknown> = [];
  using _moves = answerRpc(WS_METHODS.catchUpSetMark, (input) =>
    Effect.sync(() => void moves.push(input)),
  );
  await using _app = await openApp("/catch-up");
  const seen = page.getByRole("button", { name: "I’ve seen this" });
  await seen.click();
  const next = { seenAt: READ_AT, merges: ["old", "new"] };
  await vi.waitFor(() => expect(moves).toEqual([{ mark: next, expected: mark.seenAt }]));
  // Until the server's next reading, a second press could only be refused.
  await expect.element(seen).toBeDisabled();

  await page.getByRole("button", { name: "Undo" }).click();
  await vi.waitFor(() => expect(moves.slice(1)).toEqual([{ mark, expected: READ_AT }]));
  await reads.push(readingOf({ readAt: "2026-12-25T20:00:01.000Z", mark }));
  await expect.element(seen).toBeEnabled();
});

it("says that the page is behind while its server cannot read, and stops once it can", async () => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  await using _environment = installFakeEnvironment([]);
  using reads = catchUpReads(readingOf());
  await using _app = await openApp("/catch-up");
  await expect.element(page.getByRole("button", { name: "I’ve seen this" })).toBeVisible();
  await expect.element(page.getByText(/not up to date/)).not.toBeInTheDocument();
  await reads.push(readingOf({}, true));
  await expect.element(page.getByText(/not up to date: its last reading is from/)).toBeVisible();
  await reads.push(readingOf());
  await expect.element(page.getByText(/not up to date/)).not.toBeInTheDocument();
});

/** A question of `thread` as the server sends it. */
const askedBy = (
  thread: FakeThread,
  label: string,
  options: ReadonlyArray<string>,
  state = {},
) => ({
  threadId: thread.id,
  threadTitle: "The asking thread",
  headline: null,
  question: {
    label,
    keyWords: "ship it",
    question: `Shall I ship ${label}?`,
    pick: options[0],
    reason: "it passed",
    sourceMessageId: `ask-${label}`,
    askedAt: READ_AT,
    state: "open",
    answerText: null,
    answerMessageId: null,
    resolvedAt: null,
    origin: "tool",
    options: options.map((one) => ({ label: one })),
    ...state,
  },
});

/** The page with Q7 and Q8 open and Q9 answered by its agent; `sends` is what it sent. */
const catchUpPressing = (name: string, sent: boolean | "lost" = true) => {
  const thread = threadWithHistory(name, 1);
  const stack = new DisposableStack();
  stack.use(installFakeEnvironment([thread]));
  stack.use(
    catchUpReads(
      readingOf({
        questions: [
          askedBy(thread, "Q7", ["yes", "not yet"]),
          askedBy(thread, "Q8", ["keep", "drop"]),
        ],
        agentAnswered: [
          {
            ...askedBy(thread, "Q9", ["go", "stop"], { state: "answered", resolvedAt: READ_AT }),
            canBringBack: true,
          },
        ],
        decided: [
          {
            threadId: thread.id,
            threadTitle: "The asking thread",
            headline: null,
            choice: {
              messageId: "reply-choice",
              ordinal: 0,
              text: "Kept the old index.",
              createdAt: READ_AT,
              vetoed: false,
              origin: "reply",
            },
          },
        ],
        decidedTotal: 1,
      }),
    ),
  );
  const sends: Array<CatchUpSendInput["send"]> = [];
  stack.use(
    answerRpc(WS_METHODS.catchUpSend, (input) =>
      Effect.suspend(() => {
        sends.push((input as CatchUpSendInput).send);
        return sent === "lost"
          ? Effect.fail(new CatchUpError({ message: "The server went away." }))
          : Effect.succeed({ sent });
      }),
    ),
  );
  stack.defer(() => {
    usePressedActions.setState(new Map(), true);
    localStorage.removeItem("t3code:catch-up-left-presses:v1");
  });
  const asking = (label: string) => ({
    threadId: thread.id,
    label,
    sourceMessageId: `ask-${label}`,
  });
  return {
    thread,
    sends,
    asking,
    notYet: { kind: "answer", ...asking("Q7"), choice: "not yet" },
    [Symbol.dispose]: () => stack.dispose(),
  };
};

it("keeps a held answer and its Undo while the user reads another page, then sends it once", async () => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using pressing = catchUpPressing("thread-catch-up-held");
  using uses = recordUses();
  const { thread, sends, notYet } = pressing;
  await using app = await openApp("/catch-up");
  await expect.element(page.getByRole("button", { name: "not yet" })).toBeVisible();

  using _timers = fakeTimers({ shouldAdvanceTime: true });
  await page.getByRole("button", { name: "not yet" }).click();
  await vi.waitFor(() => expect(uses.counted()).toEqual({ "catch-up-answer": 1 }));
  await page.getByRole("button", { name: "keep" }).click();
  await act(() =>
    app.router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
    }),
  );
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await expect.element(page.getByText("Q7: not yet (to The asking thread)")).toBeInTheDocument();
  expect(sends).toEqual([]);

  // The newest toast is the second answer's.
  await page.getByRole("button", { name: "Undo" }).first().click();
  await act(() => vi.advanceTimersByTimeAsync(UNDO_MS));
  await vi.waitFor(() => expect(sends).toEqual([notYet]));
  await act(() => app.router.navigate({ to: "/catch-up" }));
  await expect.element(page.getByText("Sent: not yet")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "keep" })).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(UNDO_MS));
  expect(sends).toHaveLength(1);
});

it("brings a question back from its agent, and says so when it had changed", async () => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using pressing = catchUpPressing("thread-catch-up-changed", false);
  using uses = recordUses();
  await using _app = await openApp("/catch-up");
  const back = page.getByRole("button", { name: /^Bring back/ });
  await expect.element(back).toBeVisible();
  using _timers = fakeTimers({ shouldAdvanceTime: true });
  await back.click();
  await expect.element(back).not.toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(UNDO_MS));
  await vi.waitFor(() =>
    expect(pressing.sends).toEqual([{ kind: "reopen", ...pressing.asking("Q9") }]),
  );
  await expect.element(page.getByText("Not sent: this question has changed")).toBeInTheDocument();
  await expect.element(back).toBeVisible();
  expect(uses.counted()).toEqual({ "catch-up-bring-back": 1 });
});

// Fork (FORK.md, "The use counter").
it("does not count Wrong, whose message to the thread is its trace", async () => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using pressing = catchUpPressing("thread-catch-up-wrong");
  using uses = recordUses();
  await using _app = await openApp("/catch-up");
  await page.getByRole("button", { name: /^Wrong/ }).click();
  using _timers = fakeTimers({ shouldAdvanceTime: true });
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await act(() => vi.advanceTimersByTimeAsync(UNDO_MS));
  await vi.waitFor(() => expect(pressing.sends).toMatchObject([{ kind: "wrong" }]));
  expect(uses.counted()).toEqual({});
});

it("does not say Sent of a press whose reply never came", async () => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using pressing = catchUpPressing("thread-catch-up-lost", "lost");
  await using _app = await openApp("/catch-up");
  const notYet = page.getByRole("button", { name: "not yet" });
  await expect.element(notYet).toBeVisible();
  using _timers = fakeTimers({ shouldAdvanceTime: true });
  await notYet.click();
  await act(() => vi.advanceTimersByTimeAsync(UNDO_MS));
  await expect.element(page.getByText("It may not have been sent")).toBeInTheDocument();
  // At once, not after the 10 s that "Sent" would stand.
  await expect.element(notYet, { timeout: 2_000 }).toBeVisible();
  expect(pressing.sends).toHaveLength(1);
});

it("drops and tells a press left over 5 minutes ago, whether its server is here or not", async () => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using pressing = catchUpPressing("thread-catch-up-left-late");
  const { thread, sends, notYet } = pressing;
  const LEFT = "t3code:catch-up-left-presses:v1";
  const pressText = { says: "not yet", title: "Sending your answer", description: "Q7: not yet" };
  localStorage.setItem(
    LEFT,
    JSON.stringify([
      {
        environmentId: "a-server-not-connected",
        messageId: "left-late",
        // Long ago.
        at: 0,
        press: { key: "left-late", ...pressText, send: notYet },
      },
    ]),
  );
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect
    .element(page.getByText("Not sent: it waited for over 5 minutes"))
    .toBeInTheDocument();
  await vi.waitFor(() => expect(localStorage.getItem(LEFT)).toBeNull());
  expect(sends).toEqual([]);
});

it("sends nothing pressed over 5 minutes ago, as a phone locked meanwhile would, and says so", async () => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using pressing = catchUpPressing("thread-catch-up-late");
  await using _app = await openApp("/catch-up");
  const notYet = page.getByRole("button", { name: "not yet" });
  await expect.element(notYet).toBeVisible();
  using _timers = fakeTimers({ shouldAdvanceTime: true });
  await notYet.click();
  // The clock went on; the page's timers did not.
  vi.setSystemTime(Date.now() + 5 * 60_000);
  await act(() => vi.advanceTimersByTimeAsync(UNDO_MS));
  await expect
    .element(page.getByText("Not sent: it waited for over 5 minutes"))
    .toBeInTheDocument();
  await expect.element(notYet).toBeVisible();
  expect(pressing.sends).toEqual([]);
});

it("sends an answer still held as the page goes: by the next load, or itself once shown again", async () => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using pressing = catchUpPressing("thread-catch-up-left");
  const { thread, sends, notYet } = pressing;
  const shown = (persisted: boolean) =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted }));
  {
    await using _going = await openApp("/catch-up");
    await page.getByRole("button", { name: "not yet" }).click();
    window.dispatchEvent(new Event("pagehide"));
  }
  expect(sends).toEqual([]);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await vi.waitFor(() => expect(sends).toEqual([notYet]));

  await act(() => app.router.navigate({ to: "/catch-up" }));
  await page.getByRole("button", { name: "keep" }).click();
  window.dispatchEvent(new Event("pagehide"));
  shown(false);
  // Behind whoever would be sending it now.
  await navigator.locks.request("t3code:catch-up-left-presses:v1", () => {});
  expect(sends).toHaveLength(1);
  shown(true);
  await vi.waitFor(() => expect(sends).toHaveLength(2));
});

// Fork (Tundra on the phone), item 2: Back closes an open sheet first. On the page's real history,
// where Back is a popstate and blockers are asked as in the app.
const mobileSidebarOpen = () =>
  document.querySelector('[data-slot="sidebar"][data-mobile="true"]')?.hasAttribute("data-open") ===
  true;

/** Two threads, the second opened from the first, so Back has somewhere to go. */
async function openSecondThread(
  size: { readonly width: number; readonly height: number },
  options: {
    readonly touch?: boolean;
    readonly settings?: Record<string, unknown>;
    readonly second?: string;
    /** The second thread's project is gone. */
    readonly noProject?: boolean;
    readonly turns?: number;
    /** A side chat of the second thread. */
    readonly sideChat?: ForkFakeThread;
    /** One more thread of the machine's. */
    readonly also?: ForkFakeThread;
    /** The items the server sends at first; the older ones come as a page. */
    readonly kept?: number;
  } = {},
) {
  const first = threadWithHistory("thread-back-first", 1);
  const turns = options.turns ?? 1;
  const second: ForkFakeThread = {
    ...threadWithHistory(options.second ?? "thread-back-second", turns),
    ...(options.noProject ? { inProject: ProjectId.make("project-gone") } : {}),
  };
  const stack = new AsyncDisposableStack();
  try {
    stack.use(
      installFakeEnvironment(
        [
          first,
          second,
          ...[options.sideChat, options.also].filter((thread) => thread !== undefined),
        ],
        options.settings ? { settings: options.settings } : undefined,
      ),
    );
    const served =
      options.kept === undefined ? null : stack.use(servePaged([first, second], options.kept));
    // The right panel's open state is stored per thread and outlives the app.
    stack.defer(() =>
      useRightPanelStore.getState().close(scopeThreadRef(ENVIRONMENT_ID, second.id)),
    );
    stack.use(await emulateDevice(size, options));
    const app = stack.use(
      await openApp(`/${ENVIRONMENT_ID}/${first.id}`, undefined, { history: "browser" }),
    );
    await expect.element(page.getByText(`Answer 0 for ${first.id}.`)).toBeVisible();
    await act(() =>
      app.router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENVIRONMENT_ID, threadId: second.id },
      }),
    );
    await expect.element(page.getByText(`Answer ${turns - 1} for ${second.id}.`)).toBeVisible();
    // The system Back: the page's history steps, and the router hears it as a popstate.
    const step = async (move: "back" | "forward") => {
      await act(async () => {
        const popped = new Promise((resolve) =>
          window.addEventListener("popstate", resolve, { once: true }),
        );
        window.history[move]();
        await popped;
      });
    };
    return {
      app,
      first: `/${ENVIRONMENT_ID}/${first.id}`,
      second: `/${ENVIRONMENT_ID}/${second.id}`,
      firstTitle: first.title,
      secondTitle: second.title,
      secondRef: scopeThreadRef(ENVIRONMENT_ID, second.id),
      back: () => step("back"),
      forward: () => step("forward"),
      at: () => app.router.state.location.pathname,
      paged: () => served?.pages ?? [],
      /** The entry's place in the app's history: 1 is the second thread with nothing over it. */
      index: () => app.router.state.location.state.__TSR_index,
      [Symbol.asyncDispose]: () => stack.move().disposeAsync(),
    };
  } catch (error) {
    await stack.disposeAsync();
    throw error;
  }
}

/** A second machine this app has saved. */
const saveOtherMachine = (httpBaseUrl: string) =>
  saveMachine(appAtomRegistry, "environment-other-phone", httpBaseUrl);

/** Where the open sheet rests once it has slid in. */
const restingSheet = async () => {
  const sheet = await vi.waitFor(() => {
    const open = openedSheet();
    expect(open).not.toBeNull();
    return open!;
  });
  await vi.waitFor(() => expect(sheet.getAnimations()).toHaveLength(0));
  return sheet.getBoundingClientRect();
};

const openSidebarSheet = async () => {
  await page.getByRole("button", { name: "Toggle main sidebar" }).first().click();
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(true));
};

it("Back closes the phone's sidebar sheet and stays on the thread", async () => {
  using uses = recordUses();
  await using view = await openSecondThread(PHONE);
  await openSidebarSheet();
  await vi.waitFor(() => expect(view.index()).toBe(2));

  await view.back();
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
  expect(view.at()).toBe(view.second);
  // The sheet's step is gone: the next Back leaves the thread.
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
  // Fork (use counter): the Back that left the thread closed no sheet.
  await vi.waitFor(() => expect(uses.counted()).toEqual({ "phone-sheet-back": 1 }));
});

it("closing the phone's sidebar sheet without Back, or by opening a thread in it, leaves no extra step", async () => {
  await using view = await openSecondThread(PHONE);
  await openSidebarSheet();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
  await vi.waitFor(() => expect(view.index()).toBe(1));

  await openSidebarSheet();
  await page.getByRole("dialog").getByText(view.firstTitle, { exact: true }).click();
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
  // The thread took the sheet's own entry, over the second thread's.
  expect(view.index()).toBe(2);
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.second));
});

it("a link to the thread already shown only closes the phone's sidebar sheet, asking a page once", async () => {
  await using view = await openSecondThread(PHONE);
  await openSidebarSheet();
  using blocker = countingBlocker(view.app.router);
  await page.getByRole("dialog").getByText(view.secondTitle, { exact: true }).click();

  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
  await vi.waitFor(() => expect(view.index()).toBe(1));
  expect(view.at()).toBe(view.second);
  // Once for the tap; the page's entry taking the link's state asks nothing.
  expect(blocker.asked()).toBe(1);
  blocker[Symbol.dispose]();
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
});

it("a page's own blocker is not asked for the sheet's steps, and once for a navigation from it", async () => {
  await using view = await openSecondThread(PHONE);
  let asked = 0;
  const unblock = view.app.router.history.block({
    enableBeforeUnload: false,
    blockerFn: () => {
      asked += 1;
      return false;
    },
  });
  using _blocker = { [Symbol.dispose]: unblock };

  await openSidebarSheet();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(view.index()).toBe(1));
  expect(asked).toBe(0);
  await openSidebarSheet();
  await page.getByRole("dialog").getByText(view.firstTitle, { exact: true }).click();
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
  expect(asked).toBe(1);
});

it("Forward onto the step of a sheet closed by Back steps off it again, asking no page for its step", async () => {
  await using view = await openSecondThread(PHONE);
  await openSidebarSheet();
  await view.back();
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
  using blocker = countingBlocker(view.app.router);

  await view.forward();
  await vi.waitFor(() => expect(view.index()).toBe(1));
  // Asked once, for the person's own Forward; not for the step back off it.
  expect(blocker.asked()).toBe(1);
  expect(mobileSidebarOpen()).toBe(false);
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
});

/** Counts how often a page's own blocker is asked, as unsaved work would ask "leave?". */
function countingBlocker(
  router: {
    readonly history: {
      readonly block: (blocker: {
        enableBeforeUnload: boolean;
        blockerFn: () => boolean | Promise<boolean>;
      }) => () => void;
    };
  },
  answer: () => boolean | Promise<boolean> = () => false,
) {
  let asked = 0;
  const unblock = router.history.block({
    enableBeforeUnload: false,
    blockerFn: () => {
      asked += 1;
      return answer();
    },
  });
  return { asked: () => asked, [Symbol.dispose]: unblock };
}

it("a page blocker added after the sheet opened is asked once for a navigation from it", async () => {
  await using view = await openSecondThread(PHONE);
  await openSidebarSheet();
  using blocker = countingBlocker(view.app.router);

  await page.getByRole("dialog").getByText(view.firstTitle, { exact: true }).click();
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
  expect(blocker.asked()).toBe(1);
  expect(view.index()).toBe(2);
});

it('a page that answers its "leave?" late leaves the history\'s index at the real place', async () => {
  await using view = await openSecondThread(PHONE);
  let answer: (leave: boolean) => void = () => {};
  using blocker = countingBlocker(
    view.app.router,
    () => new Promise<boolean>((resolve) => (answer = (leave) => resolve(!leave))),
  );
  await openSidebarSheet();
  await page.getByRole("dialog").getByText(view.firstTitle, { exact: true }).click();
  await vi.waitFor(() => expect(blocker.asked()).toBe(1));
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));

  await act(() => answer(true));
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
  // The thread took the sheet's entry: 2, the place the browser is at.
  expect(view.index()).toBe(2);
  // The page saved: its blocker goes, so Back is not held by a question nobody answers.
  blocker[Symbol.dispose]();
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.second));
  expect(view.index()).toBe(1);
});

it('a page that answers "stay" late keeps the thread, and the closed sheet\'s step goes', async () => {
  await using view = await openSecondThread(PHONE);
  let answer: (leave: boolean) => void = () => {};
  using blocker = countingBlocker(
    view.app.router,
    () => new Promise<boolean>((resolve) => (answer = (leave) => resolve(!leave))),
  );
  await openSidebarSheet();
  await page.getByRole("dialog").getByText(view.firstTitle, { exact: true }).click();
  await vi.waitFor(() => expect(blocker.asked()).toBe(1));
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));

  await act(() => answer(false));
  await vi.waitFor(() => expect(view.index()).toBe(1));
  expect(view.at()).toBe(view.second);
  blocker[Symbol.dispose]();
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
});

it('Android\'s Back while a page asks "leave?" from a sheet\'s link, then "stay", keeps the page', async () => {
  await using view = await openSecondThread(PHONE);
  const answers: Array<(leave: boolean) => void> = [];
  using blocker = countingBlocker(
    view.app.router,
    () => new Promise<boolean>((resolve) => answers.push((leave) => resolve(!leave))),
  );
  await openSidebarSheet();
  await page.getByRole("dialog").getByText(view.firstTitle, { exact: true }).click();
  await vi.waitFor(() => expect(blocker.asked()).toBe(1));
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));

  // Back while the question is up: the page asks again.
  window.history.back();
  await vi.waitFor(() => expect(blocker.asked()).toBe(2));
  await act(() => {
    for (const answer of answers) answer(false);
  });

  // The owner stays on the page, asked twice. Known limit (FORK.md): the closed sheet's step stays,
  // because the browser drops its step back while it undoes the refused Back, so one later Back
  // does nothing visible.
  await vi.waitFor(() => expect(view.at()).toBe(view.second));
  expect(mobileSidebarOpen()).toBe(false);
  expect(blocker.asked()).toBe(2);
  // The router and the browser agree on the place, whatever is left under it.
  await vi.waitFor(() =>
    expect(view.index()).toBe(Reflect.get(window.history.state as object, "__TSR_index")),
  );
  blocker[Symbol.dispose]();
  await view.back();
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
  expect(view.index()).toBe(Reflect.get(window.history.state as object, "__TSR_index"));
  // The next sheet still closes by Back.
  await openSidebarSheet();
  await view.back();
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
  expect(view.at()).toBe(view.first);
});

it("closing the phone's sidebar sheet twice by Escape pops its step each time", async () => {
  await using view = await openSecondThread(PHONE);
  for (const _ of [1, 2]) {
    await openSidebarSheet();
    await vi.waitFor(() => expect(view.index()).toBe(2));
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
    await vi.waitFor(() => expect(view.index()).toBe(1));
  }
});

it("a sheet opening over the right panel's sheet leaves the panel open", async () => {
  await using view = await openSecondThread(PHONE);
  await act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
  await vi.waitFor(() => expect(view.index()).toBe(2));

  await act(() =>
    useRightPanelStore.getState().setThreadPanelOpen(view.secondRef, "popover", true),
  );
  await vi.waitFor(() => expect(view.index()).toBe(3));
  expect(isRightPanelOpen(view.secondRef)).toBe(true);
});

it("a pinned jump into another thread leaves the right panel's sheet open; one into its own closes it", async () => {
  await using view = await openSecondThread(PHONE);
  await act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
  await vi.waitFor(() => expect(view.index()).toBe(2));

  await act(() =>
    usePinnedJumpStore
      .getState()
      .start(
        scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("thread-back-first"))),
        "m",
      ),
  );
  expect(isRightPanelOpen(view.secondRef)).toBe(true);
  await act(() => usePinnedJumpStore.getState().start(scopedThreadKey(view.secondRef), "m"));
  await vi.waitFor(() => expect(isRightPanelOpen(view.secondRef)).toBe(false));
});

it("on a phone a plain navigation from the right panel's sheet closes it", async () => {
  await using view = await openSecondThread(PHONE);
  await act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
  await vi.waitFor(() => expect(view.index()).toBe(2));
  await act(() => view.app.router.navigate({ to: view.first }));
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
  expect(isRightPanelOpen(view.secondRef)).toBe(false);
});

it("a right panel's sheet that is still sliding out has no step left for Back", async () => {
  await using view = await openSecondThread(PHONE);
  await act(() =>
    __setClientSettingsForTests({ ...getClientSettings(), panelAnimationDurationMs: 2_000 }),
  );
  await act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
  await vi.waitFor(() => expect(view.index()).toBe(2));
  await act(() => useRightPanelStore.getState().close(view.secondRef));
  await vi.waitFor(() => expect(view.index()).toBe(1));
  expect(document.querySelector('[data-slot="sheet-popup"]')).not.toBeNull();
});

it("with a mouse in a narrow desktop window, a navigation leaves the right panel's sheet open", async () => {
  await using view = await openSecondThread({ width: 900, height: 800 }, { touch: false });
  await act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="sheet-popup"]')).not.toBeNull(),
  );

  await act(() =>
    view.app.router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("thread-back-second") },
      hash: "elsewhere",
    }),
  );
  expect(view.app.router.state.location.hash).toBe("elsewhere");
  expect(isRightPanelOpen(view.secondRef)).toBe(true);
});

it("Go two steps back from an open sheet closes it", async () => {
  await using view = await openSecondThread(PHONE);
  await openSidebarSheet();
  await vi.waitFor(() => expect(view.index()).toBe(2));

  await act(async () => {
    const popped = new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
    window.history.go(-2);
    await popped;
  });
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
});

it("a reload on the step a sheet left steps back off it, asking no page", async () => {
  const thread = threadWithHistory("thread-reload-leftover", 1);
  using _environment = installFakeEnvironment([thread]);
  await using _device = await emulateDevice(PHONE);
  let blocker: ReturnType<typeof countingBlocker> | undefined;
  await using app = await openApp(
    `/${ENVIRONMENT_ID}/${thread.id}`,
    (router) => {
      blocker = countingBlocker(router);
    },
    { history: "browser", onLeftoverSheetEntry: true },
  );
  using _blocker = blocker!;

  await vi.waitFor(() => expect(app.router.state.location.state.__TSR_index).toBe(0));
  expect(blocker!.asked()).toBe(0);
});

it("a sheet open at a reload takes over the step it left, asking no page, and Back closes it", async () => {
  const thread = threadWithHistory("thread-reload-takeover", 1);
  using _environment = installFakeEnvironment([thread]);
  await using _device = await emulateDevice(PHONE);
  const ref = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  await act(() => useRightPanelStore.getState().open(ref, "diff"));
  using _panel = { [Symbol.dispose]: () => useRightPanelStore.getState().close(ref) };
  let blocker: ReturnType<typeof countingBlocker> | undefined;
  await using app = await openApp(
    `/${ENVIRONMENT_ID}/${thread.id}`,
    (router) => {
      blocker = countingBlocker(router);
    },
    { history: "browser", onLeftoverSheetEntry: true },
  );
  using _blocker = blocker!;
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="sheet-popup"]')).not.toBeNull(),
  );
  expect(app.router.state.location.state.__TSR_index).toBe(1);
  expect(blocker!.asked()).toBe(0);

  await act(async () => {
    const popped = new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
    window.history.back();
    await popped;
  });
  await vi.waitFor(() => expect(isRightPanelOpen(ref)).toBe(false));
  expect(app.router.state.location.state.__TSR_index).toBe(0);
});

it.each([
  ["phone", PHONE],
  ["upright iPad", IPAD_PORTRAIT],
] as const)("Back closes the right panel's sheet and stays on the thread (%s)", async (_, size) => {
  await using view = await openSecondThread(size);
  await act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="sheet-popup"]')).not.toBeNull(),
  );
  await vi.waitFor(() => expect(view.index()).toBe(2));

  await view.back();
  await vi.waitFor(() => expect(isRightPanelOpen(view.secondRef)).toBe(false));
  expect(view.at()).toBe(view.second);
});

// Fork (FORK.md, "Back closes an open sheet"): a maximized panel leaves the chat no width, so a jump
// into it must give the chat its place back first.
const LONG_TURNS = 40;
const PINS = [
  { of: "a reply", item: "assistant-6", role: "assistant" },
  { of: "a message of yours", item: "user-4", role: "user" },
] as const;
type Pin = (typeof PINS)[number];

const pinOf = (threadId: ThreadId, { item, role }: Pin): ThreadPinnedMessage => ({
  messageId: MessageId.make(`${threadId}-${item}`),
  role,
  firstLine: role === "user" ? `${threadId}: question 4` : `Answer 6 for ${threadId}.`,
  createdAt: "2026-01-01T00:00:00.000Z",
  pinnedBy: "user",
  kind: "message",
});
// One for each case: a thread opens again where it was left.
let longThreads = 0;

/** The long thread, its Tracker maximized on the Messages tab. */
async function openMaximizedPins(
  size: { readonly width: number; readonly height: number },
  options: { readonly touch?: boolean; readonly kept?: number } = {},
) {
  const stack = new AsyncDisposableStack();
  onTestFinished(() => stack.disposeAsync());
  stack.use(injectAppCss());
  const threadId = ThreadId.make(`thread-long-${++longThreads}`);
  const pins = PINS.map((pin) => pinOf(threadId, pin));
  // Asked in the pinned reply, whose line is the label its button quotes.
  const { messageId: sourceMessageId, firstLine: label } = pinOf(threadId, PINS[0]);
  stack.use(
    answerDecisions(threadId, pins, { ...OPEN_QUESTION, label, keyWords: "", sourceMessageId }),
  );
  // Once the app is gone: stored per thread, as the panel's open state is.
  stack.defer(() => {
    useDecisionsPanelTab.setState({ tab: "questions" });
    const ref = scopeThreadRef(ENVIRONMENT_ID, threadId);
    useRightPanelStore.getState().setMaximized(ref, false);
  });
  const view = stack.use(
    await openSecondThread(size, { second: threadId, turns: LONG_TURNS, ...options }),
  );
  await act(() => {
    useDecisionsPanelTab.setState({ tab: "pinned" });
    useRightPanelStore.getState().open(view.secondRef, "decisions");
  });
  await page.getByRole("button", { name: /^Maximize panel/ }).click();
  await vi.waitFor(() => expect(maximized()).toBe(true));
  return {
    view,
    threadId,
    row: (pin: Pin) => pinnedRow(pinOf(threadId, pin)),
    shown: (pin: Pin) => expectShownInChat(pinOf(threadId, pin)),
  };
}

const chatColumn = () => document.querySelector("[data-chat-column]")!.getBoundingClientRect();
const pinnedRow = ({ firstLine }: ThreadPinnedMessage) =>
  page.getByRole("button", { name: `Show in the chat: ${firstLine}`, exact: false });

/** The message has its outline, and lies in the chat's open part with nothing over it. */
const expectShownInChat = async (pin: ThreadPinnedMessage) => {
  const message = () =>
    document.querySelector<HTMLElement>(`[data-chat-column] [data-message-id="${pin.messageId}"]`);
  await vi.waitFor(
    () => {
      const row = message();
      const outlined =
        row?.dataset.jumpLanded === "highlight" ||
        row?.querySelector("[data-citation-highlighted]");
      expect(outlined, "the message has its outline").toBeTruthy();
    },
    // A page may have to come first, on a slow runner.
    { timeout: 5_000 },
  );
  const box = message()!.getBoundingClientRect();
  const list = chatList().getBoundingClientRect();
  const text = message()!.querySelector("p")!.getBoundingClientRect();
  const at = document.elementsFromPoint(text.left + 4, text.top + text.height / 2);
  // In a narrow window with a mouse the panel is a sheet again and stays, over part of the chat.
  const over = document.querySelector('[data-slot="sheet-popup"]') === null ? at.slice(0, 1) : at;
  const inView = over.some((element) => message()!.contains(element));
  expect(inView, "the message is in view").toBe(true);
  // Near the top, where a jump puts it: aimed with the rows' heights as they are now.
  expect(box.top - list.top, "the message is at the top of the chat").toBeLessThan(list.height / 2);
};

const chatList = () => {
  let node = document.querySelector<HTMLElement>("[data-chat-column] [data-timeline-root]");
  while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
  return node!;
};
const maximized = () => chatColumn().width === 0;

/** Animated, the way there takes about a second, and on a slow phone it may end far from the message. */
const expectNoScrollOnTheWay = async (jump: () => Promise<void>) => {
  using scrollTo = vi.spyOn(Element.prototype, "scrollTo");
  await jump();
  const list = chatList();
  const asked = scrollTo.mock.calls
    .filter((_, call) => scrollTo.mock.contexts[call] === list)
    .map(([to]: ReadonlyArray<unknown>) =>
      to instanceof Object && "behavior" in to ? to.behavior : undefined,
    );
  expect(asked, "the chat's list was scrolled").not.toHaveLength(0);
  expect(asked, "the chat's list was scrolled at once").not.toContain("smooth");
};

it.each(PINS)("on a phone a tap on $of pinned shows it from a maximized panel", async (pin) => {
  const { view, row, shown } = await openMaximizedPins(PHONE);
  await expectNoScrollOnTheWay(async () => {
    await row(pin).click();
    await shown(pin);
  });
  expect(isRightPanelOpen(view.secondRef)).toBe(false);
});

it("on a phone Show in the chat on a question shows its reply from a maximized panel", async () => {
  const { view, shown } = await openMaximizedPins(PHONE);
  await act(() => useDecisionsPanelTab.setState({ tab: "questions" }));
  await page.getByRole("button", { name: /^Show the .* in the chat$/ }).click();
  await shown(PINS[0]);
  expect(isRightPanelOpen(view.secondRef)).toBe(false);
});

const ROOM = [
  ["on an iPad on its side", { width: 1180, height: 820 }, true],
  ["with a mouse on the desktop", DESKTOP, false],
  ["with a mouse in a narrow window", { width: 900, height: 800 }, false],
] as const;
it.each(ROOM.flatMap((device) => PINS.map((pin) => [device[0], pin.of, device, pin] as const)))(
  "%s a click on %s pinned shows it and leaves the panel open at its normal size",
  async (_, _of, [, size, touch], pin) => {
    const { view, row, shown } = await openMaximizedPins(size, { touch });
    const steps = view.index();
    await row(pin).click();
    await shown(pin);
    expect(isRightPanelOpen(view.secondRef)).toBe(true);
    // A quote is an address of its own; the panel adds no step.
    expect(view.index()).toBe(pin.of === "a reply" ? steps + 1 : steps);
    if (pin.of !== "a reply") return;
    // The same quote again, from the panel maximized again.
    await page.getByRole("button", { name: /^Maximize panel/ }).click();
    await vi.waitFor(() => expect(maximized()).toBe(true));
    await row(pin).click();
    await vi.waitFor(() => expect(maximized()).toBe(false));
    // Back to the first one is no jump.
    await page.getByRole("button", { name: /^Maximize panel/ }).click();
    await vi.waitFor(() => expect(maximized()).toBe(true));
    const last = view.index();
    await view.back();
    expect(view.index()).toBe(last - 1);
    expect(maximized()).toBe(true);
  },
);

it.each(PINS)("a tap on $of pinned that is not loaded yet fetches it and shows it", async (pin) => {
  const { view, threadId, row, shown } = await openMaximizedPins(PHONE, { kept: 12 });
  expect(view.paged()).toEqual([]);
  await expectNoScrollOnTheWay(async () => {
    await row(pin).click();
    await shown(pin);
  });
  expect(view.paged()).toEqual([threadId]);
});

// Fork (The Messages tab): a row under the pins goes the same way.
it("a tap on one of yours that is not loaded yet fetches it and shows it", async () => {
  const sent = (threadId: ThreadId, turn: number) => ({
    id: MessageId.make(`${threadId}-user-${turn}`),
    text: `${threadId}: question ${turn}`,
    createdAt: "2026-01-01T00:00:00.000Z",
    createdBy: "user" as const,
    pictures: 0,
    files: 0,
  });
  using _messages = answerRpc(
    WS_METHODS.threadDecisionsUserMessages,
    ({ threadId }: { readonly threadId: ThreadId }) =>
      Effect.succeed({ messages: [9, 4, 2].map((turn) => sent(threadId, turn)) }),
  );
  const { view, threadId, shown } = await openMaximizedPins(PHONE, { kept: 12 });
  const own = page.getByRole("button", { name: /question 4, by you, .*\d:\d\d/ });
  using uses = recordUses();
  await expectNoScrollOnTheWay(async () => {
    await own.click();
    await shown(PINS[1]);
  });
  expect(view.paged()).toEqual([threadId]);
  expect(isRightPanelOpen(view.secondRef)).toBe(false);
  expect(uses.counted()).toEqual({ "pinned-jump": 1 });
});

it("a message link to the open thread shows the message from a maximized panel", async () => {
  const { view, threadId, shown } = await openMaximizedPins(DESKTOP, { touch: false });
  await act(() =>
    view.app.router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId },
      search: { message: pinOf(threadId, PINS[1]).messageId },
    }),
  );
  await shown(PINS[1]);
  expect(isRightPanelOpen(view.secondRef)).toBe(true);
});

const quoteOf = (threadId: ThreadId, item: string, text: string) => ({
  version: 1 as const,
  environmentId: ENVIRONMENT_ID,
  threadId,
  messageId: MessageId.make(item),
  text,
  start: 0,
  end: text.length,
  prefix: "",
  suffix: "",
});
// Read as this thread's page opens, before its panel is drawn.
it.each(
  (
    [
      ["on a phone", PHONE, true],
      ["on the desktop", DESKTOP, false],
    ] as const
  ).flatMap((device) =>
    PINS.map(
      (pin) => [device[0], pin.role === "user" ? "message link" : "quote", device, pin] as const,
    ),
  ),
)(
  "%s a %s from another thread shows its message where that thread's panel was left maximized",
  async (_, _kind, [, size, touch], pin) => {
    const { view, threadId, shown } = await openMaximizedPins(size, { touch });
    const goTo = (id: ThreadId, search = {}) =>
      act(() =>
        view.app.router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: ENVIRONMENT_ID, threadId: id },
          search,
        }),
      );
    await goTo(ThreadId.make("thread-back-first"));
    await vi.waitFor(() => expect(view.at()).toBe(view.first));
    // As the sidebar on a Mac, or a reload on a phone, leaves it.
    await act(() => {
      useRightPanelStore.getState().open(view.secondRef, "decisions");
      useRightPanelStore.getState().setMaximized(view.secondRef, true);
    });
    const { messageId, firstLine } = pinOf(threadId, pin);
    if (pin.role === "user") await goTo(threadId, { message: messageId });
    else {
      await act(() =>
        openAssistantCitation(
          view.app.router.navigate,
          quoteOf(threadId, messageId, firstLine),
          null,
        ),
      );
    }
    await shown(pin);
    expect(isRightPanelOpen(view.secondRef)).toBe(!touch);
  },
);

it("a jump into another thread's chat, or a plain step to this one, leaves a maximized panel as it is", async () => {
  const { view, threadId } = await openMaximizedPins(DESKTOP, { touch: false });
  const first = ThreadId.make("thread-back-first");
  await act(() =>
    usePinnedJumpStore
      .getState()
      .start(scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, first)), "m"),
  );
  // As a quote of a side chat's, which its tab in this panel shows.
  await act(() =>
    openAssistantCitation(view.app.router.navigate, quoteOf(first, "m", "a"), threadId),
  );
  await vi.waitFor(() => expect(view.index()).toBe(2));
  // Nor does this thread's own page, as its row in the sidebar opens it.
  await act(() =>
    view.app.router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId },
    }),
  );
  await vi.waitFor(() => expect(view.index()).toBe(3));
  expect(maximized()).toBe(true);
});

it("on a phone Back closes a maximized panel first, and its step outlasts maximizing and back", async () => {
  using uses = recordUses();
  const { view } = await openMaximizedPins(PHONE);
  expect(view.index()).toBe(2);
  await page.getByRole("button", { name: /^Restore panel size/ }).click();
  await vi.waitFor(() => expect(maximized()).toBe(false));
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="sheet-popup"]')).not.toBeNull(),
  );
  await page.getByRole("button", { name: /^Maximize panel/ }).click();
  await vi.waitFor(() => expect(maximized()).toBe(true));
  expect(view.index()).toBe(2);

  await view.back();
  await vi.waitFor(() => expect(isRightPanelOpen(view.secondRef)).toBe(false));
  expect(view.at()).toBe(view.second);
  expect(maximized()).toBe(false);
  expect(view.index()).toBe(1);
  await vi.waitFor(() => expect(uses.counted()).toMatchObject({ "phone-sheet-back": 1 }));
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
});

it("on an iPad on its side a maximized panel adds no step for Back", async () => {
  const { view } = await openMaximizedPins({ width: 1180, height: 820 });
  expect(view.index()).toBe(1);
});

// Fork (FORK.md, "Cite with a finger").
/** `second` is the case's own thread: a draft outlives its app. */
async function openReplyToHold(second: string) {
  const stack = new AsyncDisposableStack();
  onTestFinished(() => stack.disposeAsync());
  stack.use(injectAppCss());
  const view = stack.use(await openSecondThread(PHONE, { second, turns: 3 }));
  stack.defer(() => void window.getSelection()?.removeAllRanges());
  const reply = page.getByText(`Answer 1 for ${second}.`).element().getBoundingClientRect();
  return { view, word: { x: reply.left + 20, y: reply.top + reply.height / 2 } };
}
const selectionBar = page.getByRole("toolbar", { name: "Selection actions" });
const centreOf = (element: Element) => {
  const box = element.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
};

const citeButton = selectionBar.getByRole("button", { name: "Cite selection in composer" });
const quoted = page.getByTestId("composer-editor");
const barBox = () => selectionBar.element().getBoundingClientRect();
const selectedText = () => String(window.getSelection()).trim();
const composerTop = () =>
  document.querySelector("[data-chat-composer-overlay]")!.getBoundingClientRect().top;
/** Clear of the browser's own bar over the selection, of its handles under it, and of the composer. */
const expectBarOutOfTheWay = () => {
  const bar = barBox();
  const selected = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
  const clear = bar.top >= selected.bottom + 30 || bar.bottom <= selected.top - 60;
  expect(clear, "clear of the browser's bar and handles").toBe(true);
  expect(bar.top).toBeGreaterThanOrEqual(chatList().getBoundingClientRect().top);
  expect(bar.bottom).toBeLessThanOrEqual(composerTop());
  expect(bar.left).toBeGreaterThanOrEqual(0);
  expect(bar.right).toBeLessThanOrEqual(window.innerWidth);
};

it("a long press on a reply shows Cite below the word, and a tap on it quotes the word", async () => {
  const { word } = await openReplyToHold("thread-cite-a");
  await longPress(word);
  expect(selectedText()).toBe("Answer");
  await expect.element(selectionBar).toBeVisible();
  expectBarOutOfTheWay();
  expect(barBox().top).toBeGreaterThan(word.y);
  const sizes = [...selectionBar.element().querySelectorAll("button")].map((button) => {
    const { width, height } = button.getBoundingClientRect();
    return Math.min(width, height);
  });
  expect(sizes.length).toBeGreaterThan(1);
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
  await tap(centreOf(citeButton.element()));
  await expect.element(quoted).toHaveTextContent("Answer");
  await expect.element(selectionBar).not.toBeInTheDocument();
});

it("a tap on Cite quotes the word though the turn ends under the finger", async () => {
  const name = "thread-cite-d";
  const phone = await openPhoneDraft(name, "running", "");
  phone.defer(() => void window.getSelection()?.removeAllRanges());
  const working = page.getByText(/^Working/);
  await expect.element(working).toBeVisible();
  const reply = page.getByText(`Answer 0 for ${name}.`).element().getBoundingClientRect();
  await longPress({ x: reply.left + 20, y: reply.top + reply.height / 2 });
  await expect.element(selectionBar).toBeVisible();
  const cite = centreOf(citeButton.element());
  const { id, runs } = threadWithHistory(name, 1);
  await swipe(cite, cite, {
    steps: 1,
    during: async () => {
      await act(() => emitThreadEvent(id, { type: "run.updated", payload: runs[0]! }));
      await vi.waitFor(() => expect(working.query()).toBeNull(), { interval: 10 });
      // Here and not after: a lift from a button that is gone reaches no one.
      expect(citeButton.query(), "Cite, still under the finger").not.toBeNull();
    },
  });
  await expect.element(quoted).toHaveTextContent("Answer");
});

const chatAtRest = () => {
  let last = Number.NaN;
  return vi.waitFor(
    () => {
      const now = chatList().scrollTop;
      const moved = now !== last;
      last = now;
      expect(moved).toBe(false);
    },
    { timeout: 5_000, interval: 100 },
  );
};

it.each([
  ["", "thread-cite-b"],
  [", a terminal open below", "thread-cite-f"],
])(
  "a word right above the composer has the bar over the browser's own%s",
  async (below, second) => {
    const { view } = await openReplyToHold(second);
    if (below) {
      const { setTerminalOpen } = useTerminalUiStateStore.getState();
      onTestFinished(() => setTerminalOpen(view.secondRef, false));
      await act(() => setTerminalOpen(view.secondRef, true));
      await vi.waitFor(() => expect(composerTop()).toBeLessThan(window.innerHeight - 250));
      await chatAtRest();
    }
    const line = page.getByText(`Answer 2 for ${second}.`).element();
    const room = () => composerTop() - line.getBoundingClientRect().bottom;
    // A finger's scroll first, so the list lets go of its end. No fling: one still running eats the hold below.
    await swipe({ x: 200, y: 300 }, { x: 200, y: 340 }, { restMs: 200 });
    await chatAtRest();
    chatList().scrollTop -= room() - 20;
    await vi.waitFor(() => expect(room()).toBeCloseTo(20, 0));
    const box = line.getBoundingClientRect();
    await longPress({ x: box.left + 20, y: box.top + 11 });
    await expect.element(selectionBar).toBeVisible();
    expect(selectedText()).not.toBe("");
    expectBarOutOfTheWay();
    expect(barBox().bottom).toBeLessThan(line.getBoundingClientRect().top);
  },
);

it("a mouse's word right above the composer has the bar below it, over the composer", async () => {
  using _styles = injectAppCss();
  const second = "thread-cite-g";
  await using _view = await openSecondThread(DESKTOP, { second, turns: 12, touch: false });
  await chatAtRest();
  const line = page.getByText(`Answer 11 for ${second}.`);
  const bottom = () => line.element().getBoundingClientRect().bottom;
  // The wheel first, so the list lets go of its end.
  await userEvent.wheel(line, { delta: { y: -40 } });
  await chatAtRest();
  chatList().scrollTop -= composerTop() - bottom() - 20;
  await vi.waitFor(() => expect(composerTop() - bottom()).toBeCloseTo(20, 0));
  await userEvent.dblClick(line, { position: { x: 20, y: 11 } });
  await expect.element(selectionBar).toBeVisible();
  expect(selectedText()).toBe("Answer");
  expect(barBox().top).toBeGreaterThanOrEqual(bottom());
  expect(barBox().bottom).toBeGreaterThan(composerTop());
  window.getSelection()?.removeAllRanges();
});

const commentBox = page.getByRole("textbox", { name: /comment/i });
const saveComment = page.getByRole("button", { name: /^Save/ });
const expectCommentBoxInReach = () =>
  vi.waitFor(() => {
    const box = commentBox.element().getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
    const save = saveComment.element();
    const { x, y } = centreOf(save);
    expect(save.contains(document.elementFromPoint(x, y)), "Save is in reach").toBe(true);
  });

it("the comment box of a quote takes words with the keyboard up", async () => {
  const { view, word } = await openReplyToHold("thread-cite-c");
  await longPress(word);
  await expect.element(selectionBar).toBeVisible();
  await tap(centreOf(citeButton.element()));
  await expect.element(commentBox).toBeVisible();
  await page.viewport(PHONE.width, 520);
  await expectCommentBoxInReach();
  await commentBox.fill("too vague");
  await expectCommentBoxInReach();
  await saveComment.click();
  await expect.element(commentBox).not.toBeInTheDocument();
  // The composer is open or closed by now; its draft has the comment either way.
  const draft = useComposerDraftStore.getState().getComposerDraft(view.secondRef);
  expect(draft?.prompt).toContain("comment=too+vague");
});

it.each([
  ["scrolled away", () => {}],
  ["gone", (line: Element) => void ((line.firstChild as Text).data = "Something else.")],
])("the comment box stands on the composer that closes under it, its quote %s", async (_, lose) => {
  await openReplyToHold("thread-cite-e");
  // A phone on its side has the composer open.
  await page.viewport(PHONE.height, PHONE.width);
  const line = page.getByText("Answer 0 for thread-cite-e.").element();
  const word = () => {
    const box = line.getBoundingClientRect();
    return { x: box.left + 20, y: box.top + box.height / 2 };
  };
  await chatAtRest();
  line.scrollIntoView({ block: "center" });
  await chatAtRest();
  await longPress(word());
  await expect.element(selectionBar).toBeVisible();
  await tap(centreOf(citeButton.element()));
  await expect.element(commentBox).toBeVisible();
  const closed = () => document.querySelector('[data-chat-composer-mobile-collapsed="true"]');
  expect(closed()).toBeNull();
  lose(line);
  // Upright with the keyboard up, the quote scrolled away; then the field lets go of the keyboard.
  await page.viewport(PHONE.width, 520);
  await chatAtRest();
  chatList().scrollTop = chatList().scrollHeight;
  await chatAtRest();
  await act(() => commentBox.element().blur());
  await vi.waitFor(() => expect(closed()).not.toBeNull());
  // The page moves once more, so the box is not where it was placed before.
  await page.viewport(PHONE.width, 480);
  await vi.waitFor(() => {
    const above = composerTop() - saveComment.element().getBoundingClientRect().bottom;
    expect(above, "the box stands on the composer").toBeGreaterThan(0);
    expect(above, "the box stands on the composer").toBeLessThan(40);
  });
  await expectCommentBoxInReach();
});

// Fork (FORK.md, "A swipe closes a sheet"): with the app's styles, so the sheets have their size.
it.each([
  ["phone", PHONE],
  ["upright iPad", IPAD_PORTRAIT],
] as const)(
  "a swipe closes the right panel's sheet and leaves no extra step (%s)",
  async (_, size) => {
    using _styles = injectAppCss();
    using uses = recordUses();
    await using view = await openSecondThread(size);
    await act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
    await vi.waitFor(() => expect(view.index()).toBe(2));
    const sheet = await restingSheet();
    const y = sheet.top + sheet.height * 0.6;
    await swipe({ x: sheet.left + 40, y }, { x: sheet.right - 10, y }, { stepMs: 8 });
    await vi.waitFor(() => expect(isRightPanelOpen(view.secondRef)).toBe(false));
    await vi.waitFor(() => expect(uses.counted()).toEqual({ "phone-sheet-swipe": 1 }));
    await vi.waitFor(() => expect(view.index()).toBe(1));
    expect(view.at()).toBe(view.second);
    await view.back();
    await vi.waitFor(() => expect(view.at()).toBe(view.first));
  },
);

it("a finger along the panel's row of two tabs moves a tab and leaves the sheet open", async () => {
  using _styles = injectAppCss();
  // A thread of its own: its two tabs outlive the case.
  await using view = await openSecondThread(PHONE, { second: "thread-tab-row" });
  await act(() => {
    useRightPanelStore.getState().open(view.secondRef, "diff");
    useRightPanelStore.getState().open(view.secondRef, "decisions");
  });
  const sheet = await restingSheet();
  const names = () =>
    [...document.querySelectorAll("[data-right-panel-tab-list] [data-active-tab]")].map(
      (tab) => tab.textContent,
    );
  const before = names();
  expect(before).toHaveLength(2);
  const first = document.querySelector("[data-right-panel-tab-list] [data-active-tab]")!;
  const from = centreOf(first);
  await swipe(from, { x: sheet.right - 10, y: from.y }, { steps: 20, stepMs: 8 });
  await vi.waitFor(() => expect(names()).toEqual(before.toReversed()));
  expect(isRightPanelOpen(view.secondRef)).toBe(true);
});

it("a swipe on a thread's row closes the phone's sidebar, opens nothing and drags nothing", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThread(PHONE);
  await openSidebarSheet();
  await vi.waitFor(() => expect(view.index()).toBe(2));
  const sheet = await restingSheet();
  const row = page.getByRole("dialog").getByText(view.firstTitle, { exact: true }).element();
  const box = row.getBoundingClientRect();
  const y = box.top + box.height / 2;
  let dragged = false;
  using watch = new DisposableStack();
  const observer = watch.adopt(
    new MutationObserver(() => {
      // What dnd-kit tells a screen reader once a drag has started.
      const said = document.querySelector('[id^="DndLiveRegion"]')?.textContent ?? "";
      dragged ||= /Picked up|was moved/.test(said);
    }),
    (it) => it.disconnect(),
  );
  observer.observe(document.body, { subtree: true, characterData: true, childList: true });
  await swipe({ x: sheet.right - 30, y }, { x: sheet.left + 10, y }, { steps: 20, stepMs: 8 });
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
  await vi.waitFor(() => expect(view.index()).toBe(1));
  expect(view.at()).toBe(view.second);
  expect(dragged).toBe(false);
});

// Fork (FORK.md, "A swipe opens a sheet"): the same swipe backwards, anywhere on the page.
/** Open, or drawn ahead and on the screen under a finger or a glide: its owner hears of it later. */
function openedSheet() {
  const sheets = document.querySelectorAll<HTMLElement>('[data-slot="sheet-popup"], [data-mobile]');
  return [...sheets].find((sheet) => sheet.hasAttribute("data-open") || isOnScreen(sheet)) ?? null;
}
const sheetOpen = {
  threads: mobileSidebarOpen,
  panel: (view: { readonly secondRef: Parameters<typeof isRightPanelOpen>[0] }) =>
    isRightPanelOpen(view.secondRef),
};

it.each([
  ["threads", "phone", PHONE],
  ["panel", "phone", PHONE],
  ["panel", "upright iPad", IPAD_PORTRAIT],
] as const)(
  "a swipe over the chat opens the %s, one Back closes it (%s)",
  async (which, _, size) => {
    using _styles = injectAppCss();
    using uses = recordUses();
    await using view = await openSecondThread(size);
    await chatAtRest();
    const isOpen = () => sheetOpen[which](view);
    const y = size.height / 2;
    const [near, far] = [size.width * 0.12, size.width * 0.88];
    const [from, to] = which === "threads" ? [near, far] : [far, near];
    // Slow and short of the middle: it follows the finger, and is gone again without a trace.
    await swipe(
      { x: from, y },
      { x: from + (to - from) * 0.3, y },
      {
        stepMs: 60,
        during: async () => {
          await vi.waitFor(() => expect(openedSheet()).not.toBeNull());
          const { left, right, width } = openedSheet()!.getBoundingClientRect();
          const drawn = which === "threads" ? right : size.width - left;
          expect(drawn / width).toBeCloseTo((Math.abs(to - from) * 0.3) / width, 1);
          expect(view.index()).toBe(1);
        },
      },
    );
    await vi.waitFor(() => expect(isOpen()).toBe(false));
    await vi.waitFor(() => expect(openedSheet()).toBeNull());
    expect(view.index()).toBe(1);
    expect(uses.counted()).toEqual({});

    await swipe({ x: from, y }, { x: to, y }, { stepMs: 8 });
    await vi.waitFor(() => expect(isOpen()).toBe(true));
    const rest = await restingSheet();
    expect(which === "threads" ? rest.left : size.width - rest.right).toBe(0);
    await vi.waitFor(() => expect(view.index()).toBe(2));
    const name = which === "threads" ? "phone-swipe-threads" : "phone-swipe-panel";
    await vi.waitFor(() => expect(uses.counted()).toEqual({ [name]: 1 }));
    await view.back();
    await vi.waitFor(() => expect(isOpen()).toBe(false));
    expect(view.at()).toBe(view.second);
    await view.back();
    await vi.waitFor(() => expect(view.at()).toBe(view.first));
  },
);

it.each([
  ["threads", 50, 362],
  ["panel", 362, 50],
] as const)(
  "one Back while the swiped %s still slides open closes it and stays on the thread",
  async (which, from, to) => {
    using _styles = injectAppCss();
    await using view = await openSecondThread(PHONE);
    await chatAtRest();
    // The slide is over within 0.4 s at most, so it is held until Back has come.
    const slides: Animation[] = [];
    using held = new DisposableStack();
    const hold = ({ target }: TransitionEvent) => {
      for (const slide of (target as Element).getAnimations()) {
        slide.pause();
        slides.push(slide);
      }
    };
    document.addEventListener("transitionrun", hold);
    held.defer(() => document.removeEventListener("transitionrun", hold));
    await swipe({ x: from, y: 457 }, { x: to, y: 457 }, { stepMs: 8 });
    await vi.waitFor(() => expect(view.index()).toBe(2));
    expect(openedSheet()!.getAnimations()).not.toHaveLength(0);
    held.dispose();
    await view.back();
    await vi.waitFor(() => expect(sheetOpen[which](view)).toBe(false));
    expect(view.at()).toBe(view.second);
    for (const slide of slides) slide.finish();
    await view.back();
    await vi.waitFor(() => expect(view.at()).toBe(view.first));
  },
);

/** From one side of the phone to the other, at the height of its middle. */
const acrossPhone = (to: "left" | "right") => {
  const [left, right] = [50, 362];
  return swipe(
    { x: to === "left" ? right : left, y: 457 },
    { x: to === "left" ? left : right, y: 457 },
    { stepMs: 8 },
  );
};

it("the threads swiped open over a maximized panel leave it its own Back", async () => {
  using uses = recordUses();
  const { view } = await openMaximizedPins(PHONE);
  expect(view.index()).toBe(2);
  await acrossPhone("right");
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(true));
  await vi.waitFor(() => expect(view.index()).toBe(3));
  await restingSheet();
  await view.back();
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
  expect(isRightPanelOpen(view.secondRef)).toBe(true);
  expect(maximized()).toBe(true);
  expect(view.index()).toBe(2);
  await view.back();
  await vi.waitFor(() => expect(isRightPanelOpen(view.secondRef)).toBe(false));
  expect(view.at()).toBe(view.second);
  await vi.waitFor(() =>
    expect(uses.counted()).toMatchObject({ "phone-swipe-threads": 1, "phone-sheet-back": 2 }),
  );
});

it("a swipe to the left over a maximized panel leaves it as it is", async () => {
  using uses = recordUses();
  const { view } = await openMaximizedPins(PHONE);
  await acrossPhone("left");
  expect(isRightPanelOpen(view.secondRef)).toBe(true);
  expect(maximized()).toBe(true);
  expect(uses.counted()).not.toHaveProperty("phone-swipe-panel");
});

it("a swipe to the left over a side chat leaves the panel it is drawn in", async () => {
  using _styles = injectAppCss();
  using uses = recordUses();
  const second = ThreadId.make("thread-with-side-chat");
  const sideChat = { ...threadWithHistory("thread-swiped-side-chat", 1), sideChatOf: second };
  await using view = await openSecondThread(PHONE, { second, sideChat });
  using left = new DisposableStack();
  left.defer(() => useRightPanelStore.getState().removeThread(view.secondRef));
  await act(() => {
    useRightPanelStore.getState().openThread(view.secondRef, sideChat.id);
    useRightPanelStore.getState().setMaximized(view.secondRef, true);
  });
  await expect.element(page.getByText(`Answer 0 for ${sideChat.id}.`)).toBeVisible();
  await vi.waitFor(() => expect(maximized()).toBe(true));
  const under = document.elementFromPoint(362, 457);
  expect(under?.closest('[data-testid="side-thread-pane"]')).not.toBeNull();
  await acrossPhone("left");
  expect(isRightPanelOpen(view.secondRef)).toBe(true);
  expect(maximized()).toBe(true);
  expect(uses.counted()).toEqual({});
});

it("on an upright iPad a swipe over the threads beside the chat opens no panel", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThread(IPAD_PORTRAIT);
  await chatAtRest();
  const threads = document.querySelector('[data-slot="sidebar-container"]')!;
  const { right } = threads.getBoundingClientRect();
  const from = { x: right - 20, y: 590 };
  expect(threads.contains(document.elementFromPoint(from.x, from.y))).toBe(true);
  await swipe(from, { x: 30, y: 590 }, { stepMs: 8 });
  expect(isRightPanelOpen(view.secondRef)).toBe(false);
  expect(openedSheet()).toBeNull();
});

it.each([
  ["threads", "in the message box", false, "Toggle main sidebar", 50, 362],
  ["threads", "nowhere", false, "Toggle main sidebar", 50, 362],
  ["panel", "in the message box", false, "Toggle right panel", 362, 50],
  ["panel", "nowhere", false, "Toggle right panel", 362, 50],
  ["panel", "nowhere", true, "Toggle right panel", 780, 300],
] as const)(
  "until the swiped %s stay open the focus stays where it was, %s (an iPad's mouse: %s)",
  async (which, start, mouse, button, from, to) => {
    using _styles = injectAppCss();
    using _mouse = mouse ? emulateIpadMouse() : undefined;
    await using view = await openSecondThread(mouse ? IPAD_PORTRAIT : PHONE);
    using left = new DisposableStack();
    // As appInit.tsx does: it moves the focus into a panel that opens, and finds it again when lost.
    left.defer(startWorkspaceFocus(view.app.router));
    await chatAtRest();
    const box = page.getByTestId("composer-editor");
    const startOver = async () => {
      // On a phone it is closed until a tap, and has the focus as long as it is open.
      const closed = document.querySelector("[data-chat-composer-mobile-collapsed=true]");
      await (closed ? tap(centreOf(closed)) : box.click());
      await expect.element(box).toHaveFocus();
      if (start === "in the message box") return;
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      if (closed) await expect.element(box).not.toBeVisible();
      expect(document.activeElement).toBe(document.body);
    };
    // What the button gives the focus to.
    await startOver();
    await page.getByRole("button", { name: button }).first().click();
    await restingSheet();
    await vi.waitFor(() => expect(openedSheet()!.contains(document.activeElement)).toBe(true));
    const focused = () => {
      const element = document.activeElement!;
      return `${element.tagName} ${element.ariaLabel ?? element.textContent}`;
    };
    const byButton = focused();
    await view.back();
    await vi.waitFor(() => expect(openedSheet()).toBeNull());
    await chatAtRest();

    await startOver();
    const moved: string[] = [];
    const listening = new AbortController();
    left.defer(() => listening.abort());
    for (const type of ["focusin", "focusout"]) {
      document.addEventListener(type, () => moved.push(`${type} ${focused()}`), listening);
    }
    await swipe(
      { x: from, y: 300 },
      { x: from + (to - from) * 0.3, y: 300 },
      {
        stepMs: 60,
        during: async () => {
          await vi.waitFor(() => expect(openedSheet()?.querySelector("button")).toBeTruthy());
          await restingSheet();
          expect(moved).toEqual([]);
        },
      },
    );
    await vi.waitFor(() => expect(openedSheet()).toBeNull());
    expect(sheetOpen[which](view)).toBe(false);
    await chatAtRest();
    expect(moved).toEqual([]);
    listening.abort();

    await swipe({ x: from, y: 300 }, { x: to, y: 300 }, { stepMs: 8 });
    await restingSheet();
    await vi.waitFor(() => expect(focused()).toBe(byButton));
  },
);

// With a slide the first thread's sheet is still there when the next one's opens, in the same place.
it("a thread left in the middle of a swipe leaves the next one its own open panel", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThread(PHONE);
  await act(() =>
    __setClientSettingsForTests({ ...getClientSettings(), panelAnimationDurationMs: 300 }),
  );
  await chatAtRest();
  const firstRef = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("thread-back-first"));
  using left = new DisposableStack();
  left.defer(() => useRightPanelStore.getState().removeThread(firstRef));
  await act(() => useRightPanelStore.getState().open(firstRef, "diff"));
  await swipe(
    { x: 362, y: 457 },
    { x: 262, y: 457 },
    {
      stepMs: 60,
      during: async () => {
        await vi.waitFor(() => expect(isRightPanelOpen(view.secondRef)).toBe(true));
        await act(() => view.app.router.navigate({ to: view.first }));
        await vi.waitFor(() => expect(view.at()).toBe(view.first));
      },
    },
  );
  // Closed by leaving its thread, as any panel over the chat.
  expect(isRightPanelOpen(view.secondRef)).toBe(false);
  expect(isRightPanelOpen(firstRef)).toBe(true);
  await vi.waitFor(() => expect(openedSheet()).not.toBeNull());
  await vi.waitFor(() =>
    expect(openedSheet()!.getBoundingClientRect().right).toBeCloseTo(PHONE.width, 0),
  );
});

it("a swipe opens no panel for a thread with no project, whose button is dead", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThread(PHONE, { noProject: true });
  await chatAtRest();
  await expect.element(page.getByRole("button", { name: "Toggle right panel" })).toBeDisabled();
  await swipe({ x: 362, y: 457 }, { x: 50, y: 457 }, { stepMs: 8 });
  expect(isRightPanelOpen(view.secondRef)).toBe(false);
  expect(openedSheet()).toBeNull();
});

it("a floating browser goes into the swiped panel, and a panel that springs back floats none", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThread(PHONE);
  await chatAtRest();
  const { secondRef } = view;
  using left = new DisposableStack();
  left.defer(() => {
    clearThreadPreviewState(secondRef);
    usePreviewMiniPlayerStore.getState().close(secondRef);
    useRightPanelStore.getState().removeThread(secondRef);
  });
  await act(() => {
    applyPreviewServerSnapshot(secondRef, {
      threadId: secondRef.threadId,
      tabId: "tab-swipe",
      navStatus: { _tag: "Loading", url: "http://localhost:5173/", title: "" },
      canGoBack: false,
      canGoForward: false,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    useRightPanelStore.getState().openBrowser(secondRef, "tab-swipe");
    useRightPanelStore.getState().close(secondRef);
  });
  const floating = () =>
    usePreviewMiniPlayerStore.getState().byThreadKey[scopedThreadKey(secondRef)] !== undefined;
  await swipe({ x: 362, y: 457 }, { x: 262, y: 457 }, { stepMs: 60 });
  await vi.waitFor(() => expect(openedSheet()).toBeNull());
  expect(isRightPanelOpen(secondRef)).toBe(false);
  expect(floating()).toBe(false);

  await act(() =>
    usePreviewMiniPlayerStore.getState().open(secondRef, browserMiniPlayerSource("tab-swipe")),
  );
  // Above the floating browser, which keeps its own finger.
  await swipe({ x: 362, y: 200 }, { x: 50, y: 200 }, { stepMs: 8 });
  await vi.waitFor(() => expect(isRightPanelOpen(secondRef)).toBe(true));
  await vi.waitFor(() => expect(floating()).toBe(false));
});

const SHEET_BUTTON = {
  threads: '[aria-label="Toggle main sidebar"]',
  panel: '[aria-label="Toggle right panel"]',
};
/** By a finger: a mouse leaves the focus where a finger moves it. */
const openSheetBy = {
  "its button": (which: "threads" | "panel") =>
    tap(centreOf(document.querySelector(SHEET_BUTTON[which])!)),
  "a swipe": (which: "threads" | "panel") => {
    const [from, to] = which === "panel" ? [362, 50] : [50, 362];
    return swipe({ x: from, y: 300 }, { x: to, y: 300 }, { stepMs: 8 });
  },
};

/** The four ways to close it again. The button is a second one, drawn in the sheet. */
const closeSheetBy = {
  Back: (_: "threads" | "panel", view: { readonly back: () => Promise<void> }) => view.back(),
  "its button": (which: "threads" | "panel") =>
    tap(centreOf(openedSheet()!.querySelector(SHEET_BUTTON[which])!)),
  "a swipe": (which: "threads" | "panel") => {
    const [from, to] = which === "panel" ? [90, 400] : [280, 20];
    return swipe({ x: from, y: 500 }, { x: to, y: 500 }, { stepMs: 8 });
  },
  "a tap beside it": () => {
    const { left, right } = openedSheet()!.getBoundingClientRect();
    return tap({ x: left > 0 ? left / 2 : (right + window.innerWidth) / 2, y: 500 });
  },
};
const CLOSERS = ["Back", "its button", "a swipe", "a tap beside it"] as const;
/** Slid out and no longer drawn: whatever its closing asks to have the focus has got it by then. */
const sheetGone = async () => {
  const sheets = () =>
    document.querySelectorAll<HTMLElement>('[data-slot="sheet-popup"], [data-mobile]');
  await vi.waitFor(() => expect([...sheets()].every(isSheetClosed)).toBe(true));
  await chatAtRest();
};

/** The phone's closed panel once it is made ahead for a finger, a moment after the thread is at rest. */
const panelMadeAhead = () =>
  vi.waitFor(
    () => {
      const sheet = document.querySelector<HTMLElement>('[data-slot="sheet-popup"]');
      expect(sheet?.hidden).toBe(false);
      expect(isSheetClosed(sheet!)).toBe(true);
      return sheet!;
    },
    { timeout: 5_000 },
  );

/** A second thread whose panel holds the Tracker, with the caret in its open message box. */
async function openMessageBox() {
  const stack = undoneByTestEnd();
  stack.use(injectAppCss());
  const view = stack.use(await openSecondThread(PHONE, { second: "thread-message-box-open" }));
  stack.defer(() => useRightPanelStore.getState().removeThread(view.secondRef));
  await act(() => {
    useRightPanelStore.getState().open(view.secondRef, "decisions");
    useRightPanelStore.getState().close(view.secondRef);
  });
  stack.defer(startWorkspaceFocus(view.app.router));
  await chatAtRest();
  await tap(centreOf(document.querySelector("[data-chat-composer-mobile-collapsed=true]")!));
  const box = page.getByTestId("composer-editor");
  await expect.element(box).toHaveFocus();
  return { view, box, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

/** The text fields that take the focus from here on: each brings a phone's keyboard up. */
function recordKeyboard() {
  const raisedBy: string[] = [];
  const listening = new AbortController();
  document.addEventListener(
    "focusin",
    (event) => {
      const [field] = event.composedPath();
      if (field instanceof HTMLElement && isEditableFocused(field)) raisedBy.push(field.outerHTML);
    },
    { signal: listening.signal, capture: true },
  );
  return { raisedBy, [Symbol.dispose]: () => listening.abort() };
}

/** What a sheet opens on, and the text field in it that would take the focus. */
const SHEETS: ReadonlyArray<
  readonly [name: string, field: string | null, open: null | ((ref: ScopedThreadRef) => void)]
> = [
  ["the threads", '[aria-label="Search threads"]', null],
  ["the panel's list of tabs", null, () => {}],
  [
    "a terminal",
    "textarea",
    (ref) => useRightPanelStore.getState().openTerminal(ref, "terminal-swipe"),
  ],
  [
    "a side chat",
    '[contenteditable="true"]',
    (ref) =>
      useRightPanelStore.getState().openThread(ref, ThreadId.make("thread-swiped-side-chat")),
  ],
  ["the files", "input", (ref) => useRightPanelStore.getState().open(ref, "files")],
  ["the parked list", "textarea", (ref) => useRightPanelStore.getState().open(ref, "parked")],
];

// The owner (2026-12-30): "when I swipe from right to left to open the side panel, it automatically
// opens the keyboard, which is annoying."
it.each(
  SHEETS.flatMap(([name, field, open]) =>
    (["its button", "a swipe"] as const).map((how) => [name, how, field, open] as const),
  ),
)(
  "%s opened by %s leaves the phone's keyboard down, and so does closing it",
  async (_, how, field, open) => {
    // The panel asks for the focus for two seconds: the first load of this part must not use them up.
    await import("./files/FilePreviewPanel");
    using _styles = injectAppCss();
    const second = ThreadId.make("thread-keyboard-stays-down");
    const sideChat = { ...threadWithHistory("thread-swiped-side-chat", 1), sideChatOf: second };
    await using view = await openSecondThread(PHONE, { second, sideChat });
    using left = new DisposableStack();
    left.defer(() => useRightPanelStore.getState().removeThread(view.secondRef));
    await act(() => {
      open?.(view.secondRef);
      useRightPanelStore.getState().close(view.secondRef);
    });
    left.defer(startWorkspaceFocus(view.app.router));
    await chatAtRest();
    using keyboard = recordKeyboard();
    await openSheetBy[how](open ? "panel" : "threads");
    const sheet = await vi.waitFor(() => openedSheet()!);
    await restingSheet();
    // The panel's own part is drawn after the sheet, and the focus goes on to it.
    const into = open ? '[data-workspace-area="panel"]' : '[role="dialog"]';
    await vi.waitFor(() => expect(document.activeElement?.closest(into)).toBeTruthy(), {
      timeout: 5_000,
    });
    if (field) {
      await vi.waitFor(() => expect(sheet.querySelector(field)).toBeTruthy(), { timeout: 5_000 });
      // A terminal's frame hands the focus on to its text field, once it is drawn.
      expect(sheet.querySelector(field)!.parentElement).not.toBe(document.activeElement);
    }
    expect(sheet.contains(document.activeElement)).toBe(true);
    await view.back();
    await sheetGone();
    expect(keyboard.raisedBy).toEqual([]);
  },
);

// The owner's recording (2026-12-30): the caret in the message box, the keyboard put away by Back, then
// the panel's button twice. The keyboard came up as the panel had gone.
it.each(
  (["threads", "panel"] as const).flatMap((which) =>
    (["its button", "a swipe"] as const).flatMap((how) =>
      CLOSERS.map((close) => [which, how, close] as const),
    ),
  ),
)(
  "with the message box open and the keyboard down, the %s opened by %s and closed by %s leave it down",
  async (which, how, close) => {
    await using open = await openMessageBox();
    using keyboard = recordKeyboard();
    await openSheetBy[how](which);
    await vi.waitFor(() => expect(openedSheet()?.contains(document.activeElement)).toBe(true));
    await restingSheet();
    await closeSheetBy[close](which, open.view);
    await sheetGone();
    expect(keyboard.raisedBy).toEqual([]);
    expect(document.querySelector("[data-chat-composer-mobile-collapsed=true]")).not.toBeNull();
  },
);

it.each(
  (["threads", "panel"] as const).flatMap((which) =>
    CLOSERS.map((close) => [which, close] as const),
  ),
)(
  "when the swiped %s close by %s, the keyboard comes back up with the message box of someone typing",
  async (which, close) => {
    await using open = await openMessageBox();
    // The keyboard takes its room from the page.
    await page.viewport(PHONE.width, 560);
    await chatAtRest();
    await openSheetBy["a swipe"](which);
    await restingSheet();
    await vi.waitFor(() => expect(openedSheet()!.contains(document.activeElement)).toBe(true));
    await page.viewport(PHONE.width, PHONE.height);
    using keyboard = recordKeyboard();
    await closeSheetBy[close](which, open.view);
    await vi.waitFor(() => expect(openedSheet()).toBeNull());
    await expect.element(open.box).toHaveFocus();
    expect(keyboard.raisedBy).toHaveLength(1);
  },
);

it.each([
  ["a browser's own bar has gone", [PHONE.width, PHONE.height - 56]],
  ["the phone was turned", [700, PHONE.width]],
] as const)(
  "a page that is higher when the swiped threads close, since %s, brings no keyboard up",
  async (_, [width, height]) => {
    await using open = await openMessageBox();
    await page.viewport(width, height);
    await chatAtRest();
    await openSheetBy["a swipe"]("threads");
    await restingSheet();
    await vi.waitFor(() => expect(openedSheet()!.contains(document.activeElement)).toBe(true));
    await page.viewport(PHONE.width, PHONE.height);
    using keyboard = recordKeyboard();
    const asked = getWorkspaceFocusRequestVersion();
    await open.view.back();
    await sheetGone();
    expect(getWorkspaceFocusRequestVersion()).toBe(asked);
    expect(keyboard.raisedBy).toEqual([]);
  },
);

it.each([
  ["another thread", "/thread-back-first"],
  ["Settings", "/settings"],
] as const)(
  "%s picked in the swiped threads brings no keyboard up over it, though someone was typing",
  async (what, path) => {
    await using open = await openMessageBox();
    await page.viewport(PHONE.width, 560);
    await chatAtRest();
    await openSheetBy["a swipe"]("threads");
    await restingSheet();
    await vi.waitFor(() => expect(openedSheet()!.contains(document.activeElement)).toBe(true));
    await page.viewport(PHONE.width, PHONE.height);
    using keyboard = recordKeyboard();
    const sheet = page.getByRole("dialog");
    const target =
      what === "Settings"
        ? sheet.getByRole("button", { name: what, exact: true })
        : sheet.getByText(open.view.firstTitle, { exact: true });
    await tap(centreOf(target.element()));
    await vi.waitFor(() => expect(open.view.at()).toContain(path));
    await sheetGone();
    expect(keyboard.raisedBy).toEqual([]);
  },
);

it("a sheet opened with the focus nowhere leaves it nowhere, whatever had it before", async () => {
  using _styles = injectAppCss();
  await using _device = await emulateIpad({ mouse: false });
  await using view = await openSecondThread(IPAD_PORTRAIT);
  await chatAtRest();
  const box = page.getByTestId("composer-editor");
  await tap(centreOf(box.element()));
  await expect.element(box).toHaveFocus();
  using keyboard = recordKeyboard();
  // From the second time on nothing has the focus. The box, still open here, had it last. After a key
  // Base UI would go on to the page's first control.
  for (const close of [view.back, view.back, () => userEvent.keyboard("{Escape}")]) {
    await swipe({ x: 780, y: 300 }, { x: 300, y: 300 }, { stepMs: 8 });
    await vi.waitFor(() => expect(openedSheet()?.contains(document.activeElement)).toBe(true));
    await restingSheet();
    await close();
    await sheetGone();
    expect(document.activeElement).toBe(document.body);
  }
  expect(keyboard.raisedBy).toEqual([]);
});

/** Pinched to `scale`. Every frame of a page but the outermost says 1 however far it is zoomed. */
const zoomTo = (scale: number) =>
  alsoAtTestEnd(
    vi.spyOn(window, "visualViewport", "get").mockReturnValue(
      Object.assign(new EventTarget(), {
        scale,
        width: window.innerWidth / scale,
        height: window.innerHeight / scale,
      }) as VisualViewport,
    ),
  );

it("a zoom that ends while the panel is open is not taken for a keyboard that went away", async () => {
  await using open = await openMessageBox();
  {
    using _zoom = zoomTo(2);
    // Not by a swipe: a zoomed page keeps the finger.
    await act(() => useRightPanelStore.getState().toggleVisibility(open.view.secondRef));
    await vi.waitFor(() => expect(openedSheet()?.contains(document.activeElement)).toBe(true));
    await restingSheet();
  }
  const asked = getWorkspaceFocusRequestVersion();
  await open.view.back();
  await sheetGone();
  expect(getWorkspaceFocusRequestVersion()).toBe(asked);
});

it("the keyboard comes back for someone typing though they zoomed meanwhile", async () => {
  await using open = await openMessageBox();
  await page.viewport(PHONE.width, 560);
  await chatAtRest();
  await openSheetBy["a swipe"]("threads");
  await restingSheet();
  await vi.waitFor(() => expect(openedSheet()!.contains(document.activeElement)).toBe(true));
  await page.viewport(PHONE.width, PHONE.height);
  using _zoom = zoomTo(2);
  await open.view.back();
  await expect.element(open.box, { timeout: 5_000 }).toHaveFocus();
});

it("a tab closed in the open panel leaves the keyboard down, though a terminal shows in its place", async () => {
  await using open = await openMessageBox();
  await act(() => {
    const panel = useRightPanelStore.getState();
    panel.openTerminal(open.view.secondRef, "terminal-behind-a-tab");
    panel.open(open.view.secondRef, "decisions");
    panel.close(open.view.secondRef);
  });
  using keyboard = recordKeyboard();
  await openSheetBy["a swipe"]("panel");
  await restingSheet();
  await vi.waitFor(() => expect(openedSheet()!.contains(document.activeElement)).toBe(true));
  const sheet = page.getByRole("dialog");
  await tap(centreOf(sheet.getByRole("button", { name: "Close Tracker" }).element()));
  const terminal = () => openedSheet()!.querySelector("textarea");
  await vi.waitFor(() => expect(terminal()).toBeTruthy(), { timeout: 5_000 });
  // Its frame hands the focus on to its text field, once it is drawn.
  expect(terminal()!.parentElement).not.toBe(document.activeElement);
  expect(isRightPanelOpen(open.view.secondRef)).toBe(true);
  await vi.waitFor(() => expect(openedSheet()!.contains(document.activeElement)).toBe(true));
  expect(keyboard.raisedBy).toEqual([]);
  // Its own tab still gives it the focus, and that asks for the keyboard.
  await tap(
    centreOf(
      sheet
        .getByRole("button", { name: /^terminal/i })
        .first()
        .element(),
    ),
  );
  await vi.waitFor(() => expect(document.activeElement).toBe(terminal()));
});

it("on an iPad with a mouse a closed panel gives the message box its focus back", async () => {
  using _styles = injectAppCss();
  using _mouse = emulateIpadMouse();
  await using view = await openSecondThread(IPAD_PORTRAIT);
  await chatAtRest();
  const box = page.getByTestId("composer-editor");
  await box.click();
  // A mouse that rests on the box has its model picker made ready, which a swipe takes for a menu.
  await userEvent.unhover(box);
  await vi.waitFor(() => expect(document.querySelector('[role="listbox"]')).toBeNull());
  await expect.element(box).toHaveFocus();
  await swipe({ x: 780, y: 300 }, { x: 300, y: 300 }, { stepMs: 8 });
  await vi.waitFor(() => expect(openedSheet()?.contains(document.activeElement)).toBe(true));
  await restingSheet();
  await view.back();
  await expect.element(box, { timeout: 5_000 }).toHaveFocus();
});

it("the panel closed by its own button leaves a phone's focus in the chat, at once and with no ring", async () => {
  await using open = await openMessageBox();
  await openSheetBy["a swipe"]("panel");
  await restingSheet();
  await vi.waitFor(() => expect(openedSheet()!.contains(document.activeElement)).toBe(true));
  await closeSheetBy["its button"]("panel");
  // Sooner than the two seconds a request that finds nothing goes on for.
  const chat = document.querySelector('[data-workspace-area="conversation"]')!;
  await vi.waitFor(() => expect(chat.contains(document.activeElement)).toBe(true));
  expect(document.querySelector("[data-workspace-keyboard-focus]")).toBeNull();
  expect(isRightPanelOpen(open.view.secondRef)).toBe(false);
});

/** What draws a focus ring. An area of the workspace does so by its mark alone (index.css). */
const ringed = () =>
  [...document.querySelectorAll<HTMLElement>(":focus-visible, [data-workspace-keyboard-focus]")]
    .filter((element) =>
      element.matches("[data-slot='sheet-popup'], [data-mobile]")
        ? getComputedStyle(element).outlineStyle !== "none"
        : element.hasAttribute("data-workspace-keyboard-focus") ||
          !element.matches("[data-workspace-area], .messages-timeline-scroll"),
    )
    .map((element) => `${element.tagName} ${element.ariaLabel ?? element.className}`);

// The owner (2026-12-30), of the ring on the first button of threads they had swiped open: "Why do I
// see this purple focus when I swipe right?" A browser draws it for a focus given by a script once a
// key was pressed, on the screen's keyboard too, until the next tap.
it.each(
  (["threads", "panel"] as const).flatMap((which) =>
    (["its button", "a swipe"] as const).flatMap((how) =>
      CLOSERS.map((close) => [which, how, close] as const),
    ),
  ),
)("the %s opened by %s and closed by %s draw no focus ring", async (which, how, close) => {
  await using open = await openMessageBox();
  await userEvent.keyboard("a");
  await act(() => open.box.element().blur());
  await expect.element(open.box).not.toBeVisible();
  await act(() => {
    useRightPanelStore.getState().open(open.view.secondRef, "parked");
    useRightPanelStore.getState().close(open.view.secondRef);
  });
  await openSheetBy[how](which);
  await vi.waitFor(() => expect(openedSheet()?.contains(document.activeElement)).toBe(true));
  await restingSheet();
  const field = which === "threads" ? '[aria-label="Search threads"]' : "textarea";
  await vi.waitFor(() => expect(openedSheet()!.querySelector(field)).toBeTruthy());
  expect(ringed()).toEqual([]);
  await tap(centreOf(openedSheet()!.querySelector(field)!));
  await userEvent.keyboard("a{Backspace}");
  await closeSheetBy[close](which, open.view);
  await sheetGone();
  expect(ringed()).toEqual([]);
  // The panel's button is drawn anew: the header leaves it out while the panel has its own.
  if (how === "its button" && which === "threads") {
    expect(document.activeElement).toBe(document.querySelector(SHEET_BUTTON[which]));
  }
});

it.each(["threads", "panel"] as const)(
  "a key on their button that opens the %s still draws the focus ring",
  async (which) => {
    await using open = await openMessageBox();
    const button = document.querySelector<HTMLElement>(SHEET_BUTTON[which])!;
    button.focus();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(openedSheet()?.contains(document.activeElement)).toBe(true));
    await restingSheet();
    if (which === "panel") {
      // On the control in it that took the focus.
      await vi.waitFor(() => expect(ringed()).toHaveLength(1));
      return;
    }
    await closeSheetBy.Back(which, open.view);
    await sheetGone();
    expect(document.activeElement).toBe(button);
    expect(ringed()).toHaveLength(1);
  },
);

it("Escape in the threads' search a finger opened shows where the focus goes back to", async () => {
  await using _open = await openMessageBox();
  await openSheetBy["its button"]("threads");
  await restingSheet();
  await tap(centreOf(openedSheet()!.querySelector('[aria-label="Search threads"]')!));
  await userEvent.keyboard("a{Backspace}{Escape}");
  await sheetGone();
  expect(document.activeElement).toBe(document.querySelector(SHEET_BUTTON.threads));
  expect(ringed()).toHaveLength(1);
});

it("on a phone the threads closed by Back give the focus back to the button that opened them", async () => {
  await using open = await openMessageBox();
  const button = document.querySelector<HTMLElement>(SHEET_BUTTON.threads)!;
  button.focus();
  await openSheetBy["its button"]("threads");
  await restingSheet();
  await vi.waitFor(() => expect(openedSheet()!.contains(document.activeElement)).toBe(true));
  await closeSheetBy.Back("threads", open.view);
  await sheetGone();
  expect(document.activeElement).toBe(button);
});

// Fork (FORK.md, "The sheets glide"): the chat renders with handlers made anew, and a closed panel
// made ahead would render with it.
it("what renders the chat, a key or its message box folding, renders nothing of the closed panel made ahead", async () => {
  await using open = await openMessageBox();
  await panelMadeAhead();
  const panel = () => vi.mocked(ChatRightPanel).mock.calls.length;
  const chat = () => vi.mocked(useForkChatView).mock.calls.length;
  const before = { panel: panel(), chat: chat() };
  // The thread's draft outlives a test: what an earlier one typed is in the box already.
  const draft = open.box.element().textContent;
  await userEvent.keyboard("abcdefghij");
  await expect.element(open.box).toHaveTextContent(`${draft}abcdefghij`);
  // A tap on the chat folds the box, one on the folded box opens it: the chat renders for each.
  await tap({ x: 200, y: 300 });
  const folded = await vi.waitFor(() => {
    const box = document.querySelector("[data-chat-composer-mobile-collapsed=true]");
    expect(box).not.toBeNull();
    return box!;
  });
  await tap(centreOf(folded));
  await expect.element(open.box).toHaveFocus();
  expect(chat()).toBeGreaterThan(before.chat + 1);
  expect(panel()).toBe(before.panel);
});

// A terminal starts work by being there, so none is made behind a closed panel. Its owner hears of
// the close a frame after the glide starts, and the page takes fingers again from then.
it("a terminal stays drawn while its panel glides out, whatever is tapped meanwhile, and is gone once that has closed", async () => {
  // Its thread never comes to rest here: the panel is made by its button alone, and stays for its glide.
  vi.stubGlobal("requestIdleCallback", () => 0);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  using _styles = injectAppCss();
  await using view = await openSecondThread(PHONE, { second: "thread-terminal-goes" });
  using left = new DisposableStack();
  left.defer(() => useRightPanelStore.getState().removeThread(view.secondRef));
  await act(() => {
    useRightPanelStore.getState().openTerminal(view.secondRef, "terminal-goes");
    useRightPanelStore.getState().close(view.secondRef);
  });
  await chatAtRest();
  await openSheetBy["its button"]("panel");
  const sheet = await vi.waitFor(() => openedSheet()!);
  await restingSheet();
  await vi.waitFor(() => expect(sheet.querySelector("textarea")).toBeTruthy(), { timeout: 5_000 });
  await view.back();
  const glide = await vi.waitFor(() => {
    const [moving] = sheet.getAnimations();
    expect(moving).toBeDefined();
    return moving!;
  });
  // Held near its end, where most of the page is free again.
  glide.pause();
  glide.currentTime = 300;
  await vi.waitFor(() => expect(isRightPanelOpen(view.secondRef)).toBe(false));
  await vi.waitFor(() => expect(sheet.hasAttribute("data-closed")).toBe(true));
  await tap({ x: 60, y: 300 });
  expect(sheet.querySelector("textarea")).toBeTruthy();
  for (const moving of sheet.getAnimations()) moving.finish();
  await sheetGone();
  // The terminal's own frame, which React draws: its text field is made by an effect, and one hidden
  // behind a closed panel would have none either.
  expect(
    document.querySelector('[data-slot="sheet-popup"] [data-thread-terminal-drawer]'),
  ).toBeNull();
});

// The glide and the dim's own fade are animations a script starts: no `transitionrun` tells of them.
it.each(["threads", "panel"] as const)(
  "with reduced motion the %s and the dim behind move with no animation, by a finger and by their button",
  async (which) => {
    await reduceMotion();
    await using _open = await openMessageBox();
    if (which === "panel") await panelMadeAhead();
    const moving = sheetMotion();
    await openSheetBy["a swipe"](which);
    await restingSheet();
    // A short slow pull on the open sheet, which springs back and takes its dim with it.
    const back = which === "panel" ? 30 : -30;
    await swipe({ x: 200, y: 500 }, { x: 200 + back, y: 500 }, { stepMs: 40 });
    await restingSheet();
    await closeSheetBy["a swipe"](which);
    await sheetGone();
    // Nothing glided out, and nothing is left of a way out: no mark on the sheet, no dim held off.
    const left = () => [
      document.querySelector("[data-glides-out]"),
      ...new Set(
        [...document.querySelectorAll<HTMLElement>('[data-slot="sheet-dim"]')].map(
          (dim) => dim.style.opacity,
        ),
      ),
    ];
    expect(left()).toEqual([null, ""]);
    await openSheetBy["its button"](which);
    await restingSheet();
    await closeSheetBy["a tap beside it"]();
    await sheetGone();
    expect(left()).toEqual([null, ""]);
    expect(moving.started()).toEqual([]);
  },
);

// Asked first, the chat closed its panel inside the tap, and rendered itself before the sheet moved.
// Swiped out, the panel came back and glided out again as the chat heard of it.
it.each(["a tap beside it", "Back", "a swipe"] as const)(
  "closed by %s, the panel glides a frame before the chat hears of it, on one glide",
  async (closer) => {
    await using open = await openMessageBox();
    await panelMadeAhead();
    await openSheetBy["its button"]("panel");
    await restingSheet();
    const moving = sheetMotion();
    const heard = useRightPanelStore.subscribe(() => {
      if (!isRightPanelOpen(open.view.secondRef)) moving.note("the chat");
    });
    onTestFinished(heard);
    const sheet = openedSheet()!;
    const kept = new MutationObserver(() => {
      if (sheet.hasAttribute("data-kept-ready")) moving.note("kept");
    });
    kept.observe(sheet, { attributeFilter: ["data-kept-ready"] });
    onTestFinished(() => kept.disconnect());
    await closeSheetBy[closer]("panel", open.view);
    await sheetGone();
    expect(moving.frameOutBefore("the chat")).toBe(true);
    expect(moving.glides()).toHaveLength(1);
    // Swiped out, the sheet is closed as the chat hears, in the same turn: its close waits for no frame.
    expect(moving.fromGlideTo("the chat")).not.toContain("kept");
    // What its way out put on the sheet is off again.
    expect(document.querySelector("[data-glides-out]")).toBeNull();
  },
);

/** "Panel animations" at so many ms, until the case ends. */
const panelAnimationsAt = (ms: number) => {
  const settings = getClientSettings();
  onTestFinished(() => __setClientSettingsForTests(settings));
  return act(() => __setClientSettingsForTests({ ...settings, panelAnimationDurationMs: ms }));
};

// Base UI hears of a close a frame or more behind the glide. A glide shorter than that was over
// first, and the sheet came back whole until Base UI took it away. At the default too, for a fast
// finger: its glide is as short as its speed makes it.
it.each([
  ...(["threads", "panel"] as const).flatMap((which) =>
    (["a tap beside it", "Back", "its button"] as const).flatMap((closer) =>
      [20, 100].map((ms) => ({ which, closer, ms })),
    ),
  ),
  { which: "threads", closer: "a swipe", ms: 0 },
  { which: "panel", closer: "a swipe", ms: 0 },
] as const)(
  "the $which closed by $closer at $ms ms, out before the page has closed them, are never in sight again",
  async ({ which, closer, ms }) => {
    await using open = await openMessageBox();
    await panelAnimationsAt(ms);
    if (which === "panel") await panelMadeAhead();
    await openSheetBy["its button"](which);
    await restingSheet();
    const sheet = openedSheet()!;
    const moving = sheetMotion();
    // From the lift on, for a swipe: Base UI follows the finger by frames.
    let frames: ReturnType<typeof heldFrames> | undefined;
    const hold = () => void (frames = heldFrames());
    if (closer === "a swipe") {
      const [from, to] = which === "panel" ? [90, 400] : [280, 20];
      await swipe({ x: from, y: 500 }, { x: to, y: 500 }, { stepMs: 8, during: hold });
    } else {
      hold();
      await closeSheetBy[closer](which, open.view);
    }
    await vi.waitFor(() => expect(moving.glides()).toHaveLength(1));
    await moving.glides()[0]!.finished;
    const inSight = eachFrame(() => isOnScreen(sheet));
    expect(isOnScreen(sheet)).toBe(false);
    frames!.run();
    await sheetGone();
    inSight.stop();
    expect(inSight.seen.length).toBeGreaterThan(0);
    expect(inSight.seen).not.toContain(true);
    // On one glide; what its way out put on the sheet is off again, and nothing holds it out.
    expect(moving.glides()).toHaveLength(1);
    expect(document.querySelector("[data-glides-out]")).toBeNull();
    expect(sheet.getAnimations()).toEqual([]);
  },
);

it("a panel its chat keeps open glides out at a tap beside it, and is back once the chat has answered", async () => {
  await using _open = await openMessageBox();
  await panelAnimationsAt(20);
  await panelMadeAhead();
  await openSheetBy["its button"]("panel");
  const rest = await restingSheet();
  const sheet = openedSheet()!;
  // The chat's close that does nothing, as with no thread to close the panel of.
  const { close } = useRightPanelStore.getState();
  // Put back before the thread is left, which closes its panel.
  using asking = new DisposableStack();
  asking.defer(() => useRightPanelStore.setState({ close }));
  const asked = vi.fn();
  useRightPanelStore.setState({ close: asked });
  const moving = sheetMotion();
  const frames = heldFrames();
  await closeSheetBy["a tap beside it"]();
  await vi.waitFor(() => expect(moving.glides()).toHaveLength(1));
  await moving.glides()[0]!.finished;
  expect(isOnScreen(sheet)).toBe(false);
  expect(asked).not.toHaveBeenCalled();
  frames.run();
  await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(sheet.hasAttribute("data-glides-out")).toBe(false));
  // In on a glide, from the edge it was held at: not at once.
  expect(moving.glides()).toHaveLength(2);
  const [from, to] = (moving.glides()[1]!.effect as KeyframeEffect)
    .getKeyframes()
    .map((frame) => new DOMMatrixReadOnly(String(frame.transform)).m41);
  expect([from, to]).toEqual([sheet.offsetWidth, 0]);
  expect(await restingSheet()).toEqual(rest);
  expect(sheet.hasAttribute("data-open")).toBe(true);
  // Its own dim, beside it: the threads' closed sheet has one too.
  const dim = sheet.parentElement!.querySelector('[data-slot="sheet-dim"]')!;
  expect(getComputedStyle(dim).opacity).toBe("1");
});

/** What the panel's sheet holds of the tab it shows: nothing, where that tab is made only once open. */
const heldInPanel = (sheet: HTMLElement) =>
  sheet.querySelector("[data-right-panel-surface-content]")?.childElementCount ?? 0;

// No Safari has `requestIdleCallback`: the chat fell to the error page as its thread was left.
it("with no idle callback, as on an iPhone, a thread can be left, and its closed panel is made ahead by the wait alone", async () => {
  for (const name of ["requestIdleCallback", "cancelIdleCallback"]) vi.stubGlobal(name, undefined);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  await using open = await openMessageBox();
  const { view } = open;
  await act(() => view.app.router.navigate({ to: view.first }));
  await expect.element(page.getByText("Answer 0 for thread-back-first.")).toBeVisible();
  await act(() => view.app.router.navigate({ to: view.second }));
  await expect.element(page.getByText("Answer 0 for thread-message-box-open.")).toBeVisible();
  await panelMadeAhead();
});

// A desktop's panel is upstream's: closing, it keeps what it shows while it slides away.
it.each([
  ["with a mouse in a wide window", DESKTOP, false],
  [
    "with a mouse in a narrow window, where the panel is a sheet",
    { width: 800, height: 900 },
    false,
  ],
  // An iPad on its side: no sheet, so nothing of it is kept ahead or left out while closed.
  ["by touch on a screen wide enough for the panel beside the chat", DESKTOP, true],
] as const)(
  "%s a closing panel keeps its terminal while it slides away",
  async (_, size, touch) => {
    using _styles = injectAppCss();
    await using view = await openSecondThread(size, {
      touch,
      second: "thread-terminal-stays",
    });
    using left = new DisposableStack();
    const settings = getClientSettings();
    left.defer(() => __setClientSettingsForTests(settings));
    left.defer(() => useRightPanelStore.getState().removeThread(view.secondRef));
    await act(() => {
      __setClientSettingsForTests({ ...settings, panelAnimationDurationMs: 400 });
      useRightPanelStore.getState().openTerminal(view.secondRef, "terminal-stays");
    });
    const terminal = () =>
      document.querySelector("[data-right-panel-surface-content] [data-thread-terminal-drawer]");
    await vi.waitFor(() => expect(terminal()).not.toBeNull(), { timeout: 5_000 });
    await act(() => useRightPanelStore.getState().close(view.secondRef));
    expect(isRightPanelOpen(view.secondRef)).toBe(false);
    expect(terminal()).not.toBeNull();
  },
);

// The floating browser asks what is on screen, and a closed panel made ahead is not.
it("a browser floated as its panel closed stays in sight once that closed panel is made ahead", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThread(PHONE, { second: "thread-floats" });
  const { secondRef } = view;
  using left = new DisposableStack();
  left.defer(() => {
    clearThreadPreviewState(secondRef);
    usePreviewMiniPlayerStore.getState().close(secondRef);
    useRightPanelStore.getState().removeThread(secondRef);
  });
  await act(() => {
    applyPreviewServerSnapshot(secondRef, {
      threadId: secondRef.threadId,
      tabId: "tab-floats",
      navStatus: { _tag: "Loading", url: "http://localhost:5173/", title: "" },
      canGoBack: false,
      canGoForward: false,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    useRightPanelStore.getState().openBrowser(secondRef, "tab-floats");
    useRightPanelStore.getState().close(secondRef);
    usePreviewMiniPlayerStore.getState().open(secondRef, browserMiniPlayerSource("tab-floats"));
  });
  const floating = () => document.querySelector("[data-preview-mini-player]");
  await vi.waitFor(() => expect(floating()).not.toBeNull());
  // Its tab is a browser, which is made only once the panel is open.
  expect(heldInPanel(await panelMadeAhead())).toBe(0);
  expect(floating()).not.toBeNull();
});

// A file by its kind: text and pictures only draw. Sound and film play, a page, a PDF or a document
// runs in a frame, and hidden they would go on; those are made once the panel is open.
it("a closed panel is made ahead with a file of text or a picture, and not with one that plays or runs in a frame, which goes as the panel closes", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThread(PHONE, { second: "thread-file-kinds" });
  using left = new DisposableStack();
  left.defer(() => useRightPanelStore.getState().removeThread(view.secondRef));
  const show = (path: string) =>
    act(() => {
      useRightPanelStore.getState().openFile(view.secondRef, path);
      useRightPanelStore.getState().close(view.secondRef);
    });
  await show("notes/plan.md");
  const sheet = await panelMadeAhead();
  for (const [path, made] of [
    ["notes/plan.md", true],
    ["src/main.ts", true],
    ["art/logo.png", true],
    ["sound/voice.mp3", false],
    ["film/demo.mp4", false],
    ["site/index.html", false],
    ["paper/report.pdf", false],
    ["paper/slides.pptx", false],
  ] as const) {
    await show(path);
    await vi.waitFor(() => {
      expect(sheet.querySelector("[data-right-panel-tab-list]")?.textContent).toContain(
        path.split("/").at(-1),
      );
      expect([path, heldInPanel(sheet) > 0]).toEqual([path, made]);
    });
  }
  // A message's own file is a text by its name, and may be anything: not made ahead either.
  await show("notes/plan.md");
  await vi.waitFor(() => expect(heldInPanel(sheet)).toBeGreaterThan(0));
  await act(() => {
    useRightPanelStore.getState().openAttachment(view.secondRef, {
      type: "file",
      id: "attachment-sent",
      name: "sent-notes.md",
      mimeType: "text/markdown",
      sizeBytes: 12,
    });
    useRightPanelStore.getState().close(view.secondRef);
  });
  await vi.waitFor(() => {
    expect(sheet.querySelector("[data-right-panel-tab-list]")?.textContent).toContain(
      "sent-notes.md",
    );
    expect(heldInPanel(sheet)).toBe(0);
  });
  // Open, it is there; closed again, it is gone, and with it whatever it played.
  await openSheetBy["its button"]("panel");
  await restingSheet();
  await vi.waitFor(() => expect(heldInPanel(sheet)).toBeGreaterThan(0));
  await closeSheetBy["its button"]("panel");
  await sheetGone();
  expect(heldInPanel(sheet)).toBe(0);
});

// The chat makes the terminals' names anew at each render, in a Map, which has no keys to compare.
it("a closed panel made ahead takes a terminal's new name", async () => {
  using names = answerStreamRpc<TerminalMetadataStreamEvent>(WS_METHODS.subscribeTerminalMetadata, {
    type: "snapshot",
    terminals: [],
  });
  // The registry outlives a test's app: an earlier test's subscription would go on, and hear nothing.
  appAtomRegistry.refresh(
    terminalEnvironment.metadata({ environmentId: ENVIRONMENT_ID, input: null }),
  );
  using _styles = injectAppCss();
  await using view = await openSecondThread(PHONE, { second: "thread-terminal-named" });
  using left = new DisposableStack();
  left.defer(() => useRightPanelStore.getState().removeThread(view.secondRef));
  const named = (label: string): TerminalMetadataStreamEvent => ({
    type: "upsert",
    terminal: {
      threadId: view.secondRef.threadId,
      terminalId: "terminal-named",
      cwd: "/workspace",
      worktreePath: null,
      status: "running",
      pid: 1,
      exitCode: null,
      exitSignal: null,
      hasRunningSubprocess: true,
      label,
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  });
  await names.push(named("pnpm dev"));
  await act(() => {
    useRightPanelStore.getState().openTerminal(view.secondRef, "terminal-named");
    useRightPanelStore.getState().open(view.secondRef, "decisions");
    useRightPanelStore.getState().close(view.secondRef);
  });
  const sheet = await panelMadeAhead();
  const tabs = () => sheet.querySelector("[data-right-panel-tab-list]")?.textContent;
  await vi.waitFor(() => expect(tabs()).toContain("pnpm dev"));
  await names.push(named("pnpm test"));
  await vi.waitFor(() => expect(tabs()).toContain("pnpm test"));
  expect(isSheetClosed(sheet)).toBe(true);
});

// The chat keeps the files with a save under way in a Set, which has no keys to compare either.
it("a closed panel made ahead drops a file's mark once the save that outlived the panel has ended", async () => {
  using _read = answerRpc(WS_METHODS.projectsReadFile, () =>
    Effect.succeed({
      relativePath: "notes/todo.md",
      contents: "- [ ] water the plants\n",
      byteLength: 23,
      truncated: false,
      exists: true,
    }),
  );
  const save = Promise.withResolvers<{ relativePath: string }>();
  using _write = answerRpc(WS_METHODS.projectsWriteFile, () => Effect.promise(() => save.promise));
  using _styles = injectAppCss();
  await using view = await openSecondThread(PHONE, { second: "thread-file-saving" });
  using left = new DisposableStack();
  left.defer(() => useRightPanelStore.getState().removeThread(view.secondRef));
  await act(() => useRightPanelStore.getState().openFile(view.secondRef, "notes/todo.md"));
  await restingSheet();
  const sheet = openedSheet()!;
  // Drawn as a page, its list can be ticked: a change, and a save of it.
  left.defer(() => localStorage.removeItem(RENDER_MARKDOWN_STORAGE_KEY));
  const found = <Found extends Element>(selector: string) =>
    vi.waitFor(() => {
      const part = sheet.querySelector<Found>(selector);
      expect(part).not.toBeNull();
      return part!;
    });
  await tap(centreOf(await found('[aria-label="Show rendered markdown"]')));
  const box = await found('input[type="checkbox"]');
  /** The dot on a tab whose file has a save under way. */
  const mark = () => sheet.querySelector("[data-right-panel-tab-list] .rounded-full.bg-current");
  expect(mark()).toBeNull();
  await tap(centreOf(box));
  await vi.waitFor(() => expect(mark()).not.toBeNull());
  await act(() => useRightPanelStore.getState().close(view.secondRef));
  await sheetGone();
  expect(mark()).not.toBeNull();
  save.resolve({ relativePath: "notes/todo.md" });
  await vi.waitFor(() => expect(mark()).toBeNull());
  expect(isSheetClosed(sheet)).toBe(true);
});

// Where a closed panel is kept ahead: a sheet that a finger can pull. A mouse's panel is upstream's,
// in a narrow window too, and waits for nothing.
it.each([
  ["on a phone", 1, PHONE, true],
  ["with a mouse in a narrow window", 0, { width: 800, height: 900 }, false],
  ["with a mouse in a wide one", 0, DESKTOP, false],
] as const)(
  "%s a closed panel's thread is waited on to rest %i time",
  async (_, waits, size, touch) => {
    await using _device = await emulateDevice(size, { touch });
    const timers = vi.spyOn(window, "setTimeout");
    onTestFinished(() => timers.mockRestore());
    const Closed = () => {
      const { present } = useForkPanelPresence(false, {}, false, "a thread", 0);
      return <output>{String(present)}</output>;
    };
    await using _view = await render(<Closed />);
    // The wait before the closed panel is made (`AT_REST_MS`).
    expect(timers.mock.calls.filter(([, ms]) => ms === 1000)).toHaveLength(waits);
  },
);

// Maximized, the panel is no sheet: made ahead, a closed one would be drawn in the page.
it("a closed panel that was left maximized is not made ahead", async () => {
  const idle = vi.fn((run: IdleRequestCallback, _options?: IdleRequestOptions) => {
    run({ didTimeout: false, timeRemaining: () => 50 });
    return 1;
  });
  vi.stubGlobal("requestIdleCallback", idle);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  using _styles = injectAppCss();
  await using view = await openSecondThread(PHONE, { second: "thread-maximized-closed" });
  using left = new DisposableStack();
  left.defer(() => useRightPanelStore.getState().removeThread(view.secondRef));
  await act(() => {
    useRightPanelStore.getState().open(view.secondRef, "decisions");
    useRightPanelStore.getState().setMaximized(view.secondRef, true);
    useRightPanelStore.getState().close(view.secondRef);
  });
  const panel = () => vi.mocked(ChatRightPanel).mock.calls.length;
  const before = panel();
  // The moment a closed panel is made ahead: the thread's first second is over, the browser idle.
  await vi.waitFor(
    () => expect(idle.mock.calls.some(([, options]) => options?.timeout === 2000)).toBe(true),
    { timeout: 5_000 },
  );
  await act(async () => {});
  expect(panel()).toBe(before);
  expect(document.querySelector("[data-right-panel-tabbar]")).toBeNull();
});

// The owner (2026-12-30), of a drawer whose page dims with its edge: "It felt really good."
it.each(["threads", "panel"] as const)(
  "the page behind the %s dims with the sheet's edge, in the theme's own colour; a tap on the dim closes the sheet, and closed it has no box",
  async (which) => {
    await using open = await openMessageBox();
    if (which === "panel") await panelMadeAhead();
    const drawn = () =>
      [...document.querySelectorAll<HTMLElement>('[data-slot="sheet-dim"]')].filter((dim) =>
        dim.checkVisibility(),
      );
    // At rest: no box, so no layer, and nothing a finger could land on.
    expect(document.querySelector('[data-slot="sheet-dim"]')).not.toBeNull();
    expect(drawn()).toEqual([]);
    const [from, to] = which === "panel" ? [362, 50] : [50, 362];
    await swipe(
      { x: from, y: 300 },
      { x: from + (to - from) * 0.3, y: 300 },
      {
        stepMs: 60,
        during: async () => {
          const { left, right, width } = (
            await vi.waitFor(() => openedSheet()!)
          ).getBoundingClientRect();
          const part = (which === "threads" ? right : PHONE.width - left) / width;
          expect(part).toBeGreaterThan(0.1);
          expect(Number(getComputedStyle(drawn()[0]!).opacity)).toBeCloseTo(part, 1);
        },
      },
    );
    await vi.waitFor(() => expect(drawn()).toEqual([]));

    const moving = sheetMotion();
    await openSheetBy["its button"](which);
    await restingSheet();
    const [dim, ...others] = drawn();
    expect(others).toEqual([]);
    const style = getComputedStyle(dim!);
    expect(style.opacity).toBe("1");
    expect(style.pointerEvents).toBe("none");
    // By a button too it comes with the sheet's edge: one glide for both, on one clock.
    const [glide, fade] = [moving.glides().at(-1)!.effect!, moving.fades().at(-1)!.effect!];
    expect(fade.getTiming()).toEqual(glide.getTiming());
    if (!(fade instanceof KeyframeEffect)) throw new Error("The dim's fade has no keyframes.");
    const [clear, whole] = fade.getKeyframes().map((frame) => frame.opacity);
    expect(Number(clear)).toBeCloseTo(0, 1);
    expect(whole).toBe("1");
    // The theme's background at the strength of sheet.tsx's own backdrop, never a fixed black.
    using probed = new DisposableStack();
    const probe = document.createElement("div");
    probe.className = "bg-background/60";
    document.body.append(probe);
    probed.defer(() => probe.remove());
    const isDark = document.documentElement.classList.contains("dark");
    probed.defer(() => document.documentElement.classList.toggle("dark", isDark));
    const colours = [false, true].map((dark) => {
      document.documentElement.classList.toggle("dark", dark);
      expect(style.backgroundColor).toBe(getComputedStyle(probe).backgroundColor);
      return style.backgroundColor;
    });
    expect(colours[0]).toMatch(/\/ 0\.6\)$/);
    expect(colours[1]).not.toBe(colours[0]);
    probed.dispose();

    // A finger that pulls the open sheet takes the dim along; let go short of the middle, the sheet
    // springs back and the dim is whole again.
    const back = which === "panel" ? 60 : -60;
    await swipe(
      { x: 200, y: 500 },
      { x: 200 + back, y: 500 },
      {
        stepMs: 40,
        during: () => vi.waitFor(() => expect(Number(style.opacity)).toBeLessThan(1)),
      },
    );
    await restingSheet();
    await vi.waitFor(() => {
      expect(dim!.getAnimations()).toEqual([]);
      expect(dim!.style.opacity).toBe("");
    });
    expect(style.opacity).toBe("1");

    await closeSheetBy["a tap beside it"]();
    await sheetGone();
    expect(sheetOpen[which](open.view)).toBe(false);
    expect(drawn()).toEqual([]);
  },
);

/** Where a finger's pull of a sheet starts and ends, across the screen. */
const PULLS = {
  threads: { open: [50, 362], closed: [280, 20] },
  panel: { open: [362, 50], closed: [90, 400] },
} as const;
/** A finger on the page or on the open sheet, let down and moved on by sixteenths of its pull. */
async function pullingFinger(which: "threads" | "panel", way: "open" | "closed") {
  const [from, to] = PULLS[which][way];
  const at = (step: number) => ({ id: 0, x: from + ((to - from) * step) / 16, y: 400 });
  const hand = fingersDown();
  await hand.put(at(0));
  // Enough for the swipe to be the sheet's: it follows from here on.
  for (const step of [1, 2, 3, 4]) await hand.move(at(step));
  return {
    moves: [5, 6, 7, 8, 9, 10, 11, 12].map((step) => () => hand.move(at(step))),
    [Symbol.asyncDispose]: () => hand[Symbol.asyncDispose](),
  };
}

// A move writes the sheet's place on it. The threads have the theme's grain, a noise filter the
// browser ran over the whole sheet again at each such write (forkTouch.css); the dim drew the screen.
it.each([
  ["threads", "open"],
  ["threads", "closed"],
  ["panel", "open"],
  ["panel", "closed"],
] as const)(
  "a finger pulling the %s %s paints none of the sheet anew, and the threads keep the theme's grain",
  async (which, way) => {
    await using _open = await openMessageBox();
    if (which === "panel") await panelMadeAhead();
    if (way === "closed") {
      await openSheetBy["its button"](which);
      await restingSheet();
    }
    await using finger = await pullingFinger(which, way);
    const sheet = await vi.waitFor(() => {
      expect(openedSheet()).not.toBeNull();
      return openedSheet()!;
    });
    const from = sheet.getBoundingClientRect().left;
    expect(await paintsOf(sheet, finger.moves)).toBe(0);
    expect(sheet.getBoundingClientRect().left).not.toBe(from);
    // The dim has a layer of its own while it has a box. Read back, not counted: a fade without one
    // makes no Paint event (this page's trace has none in any of the four pulls). It is drawn again
    // as raster, which a trace tells by layer for the whole browser, with no frame to know ours by.
    const viewport = sheet.parentElement!;
    const dim = viewport.querySelector('[data-slot="sheet-dim"]')!;
    expect(getComputedStyle(dim).willChange).toBe("opacity");
    if (which === "panel") return;
    // The grain the page itself has, and none of it drawn by what only hands it on.
    expect(getComputedStyle(sheet).backgroundImage).toBe(
      getComputedStyle(document.body).backgroundImage,
    );
    expect(getComputedStyle(sheet).backgroundImage).toContain("feTurbulence");
    expect(getComputedStyle(viewport).backgroundSize).toBe("0px 0px");
  },
);

/** Of a thread's row and of its surface: the one or the other is what upstream draws only near the screen. */
const drawnOf = (row: Element) =>
  [row, row.querySelector("[data-sidebar-row]")!].map(
    (part) => getComputedStyle(part).contentVisibility,
  );
const AS_UPSTREAM = {
  "sidebar-row-card": ["auto", "visible"],
  "sidebar-row-outline": ["visible", "auto"],
} as const;
/** The threads' list with a card and, for a thread in a group, an outline row. */
async function openThreadRows(size: typeof PHONE | typeof DESKTOP, touch: boolean) {
  const stack = undoneByTestEnd();
  stack.use(injectAppCss());
  const grouped = { ...threadWithHistory("thread-in-a-group", 1), inGroup: "a-group" };
  stack.use(
    await openSecondThread(size, {
      touch,
      also: grouped,
      settings: { threadGroupsEnabled: true },
    }),
  );
  const rows = [...document.querySelectorAll('[data-sidebar="sidebar"] li[data-thread-item]')];
  const kinds = rows.map((row) =>
    row.querySelector("[data-sidebar-row]")!.getAttribute("data-testid"),
  );
  expect(new Set(kinds)).toEqual(new Set(Object.keys(AS_UPSTREAM)));
  return { rows, asUpstream: kinds.map((kind) => Reflect.get(AS_UPSTREAM, kind ?? "")) };
}

// Upstream draws a row only near the screen, which a closed sheet is not: its rows came under the glide.
it("the threads' first rows are drawn with the closed sheet, and those past the 30th only near the screen", async () => {
  const { rows, asUpstream } = await openThreadRows(PHONE, true);
  expect(rows[0]!.closest('[data-mobile="true"]')).not.toBeNull();
  for (const row of rows) expect(drawnOf(row)).toEqual(["visible", "visible"]);
  // Each kind of row again as the list's 30th child, then as its 31st.
  const list = rows[0]!.parentElement!;
  const put = (stack: DisposableStack, row: Node, before: Element | null = null) => {
    const child = list.insertBefore(row, before);
    stack.defer(() => void list.removeChild(child));
  };
  using fillers = new DisposableStack();
  while (list.children.length < 29) put(fillers, document.createElement("li"));
  for (const [place, row] of rows.entries()) {
    using added = new DisposableStack();
    put(added, row.cloneNode(true));
    const again = list.lastElementChild!;
    expect(drawnOf(again)).toEqual(["visible", "visible"]);
    put(added, document.createElement("li"), again);
    expect(drawnOf(again)).toEqual(asUpstream[place]);
  }
});

// A mouse's window as narrow as a phone has the threads in upstream's own sheet: none of this is there.
it.each([
  ["wide", DESKTOP],
  ["narrow", PHONE],
] as const)(
  "a computer's list of threads draws its rows as upstream has them (a %s window)",
  async (width, size) => {
    const { rows, asUpstream } = await openThreadRows(size, false);
    if (width === "wide") return expect(rows.map(drawnOf)).toEqual(asUpstream);
    await openSidebarSheet();
    await restingSheet();
    const sheet = openedSheet()!;
    expect(rows.every((row) => sheet.contains(row))).toBe(true);
    expect(rows.map(drawnOf)).toEqual(asUpstream);
    // And the grain is the sheet's own, as upstream's class gives it.
    expect(getComputedStyle(sheet).backgroundImage).toContain("feTurbulence");
    expect(getComputedStyle(sheet.parentElement!).backgroundImage).toBe("none");
  },
);

// What the rule in forkTouch.css is for, and that a paint is counted at all. Once this browser no
// longer paints the sheet here, that rule can go.
it("with the grain as the sheet's own variable, a finger's moves paint the threads anew", async () => {
  await using _open = await openMessageBox();
  using styles = new DisposableStack();
  const asUpstream = document.head.appendChild(document.createElement("style"));
  styles.defer(() => asUpstream.remove());
  asUpstream.textContent =
    '[data-slot="sheet-viewport"] > .surface-grain { background-image: var(--surface-grain) }';
  await using finger = await pullingFinger("threads", "open");
  const sheet = await vi.waitFor(() => {
    expect(openedSheet()).not.toBeNull();
    return openedSheet()!;
  });
  expect(await paintsOf(sheet, finger.moves)).toBeGreaterThan(3);
});

it("a swiped panel that closes takes no focus back from where it has gone meanwhile", async () => {
  await using open = await openMessageBox();
  await page.viewport(PHONE.width, 560);
  await chatAtRest();
  await openSheetBy["a swipe"]("panel");
  await restingSheet();
  await vi.waitFor(() => expect(openedSheet()!.contains(document.activeElement)).toBe(true));
  await page.viewport(PHONE.width, PHONE.height);
  using keyboard = recordKeyboard();
  const elsewhere = document.querySelector<HTMLElement>(SHEET_BUTTON.threads)!;
  await act(() => {
    useRightPanelStore.getState().close(open.view.secondRef);
    elsewhere.focus();
  });
  await sheetGone();
  expect(document.activeElement).toBe(elsewhere);
  expect(keyboard.raisedBy).toEqual([]);
});

it.each([
  ["/catch-up", true],
  ["/usage", false],
  ["/settings/general", false],
  ["/wrapped", false],
])("the threads open by a swipe where their button is (%s)", async (path, offered) => {
  using _styles = injectAppCss();
  // Wrapped marks itself opened, and later tests look for the dot that takes away.
  using left = new DisposableStack();
  left.defer(() => localStorage.removeItem("t3code:wrapped-2026-opened"));
  await using view = await openSecondThread(PHONE);
  await act(() => view.app.router.navigate({ to: path }));
  await vi.waitFor(() => expect(view.at()).toBe(path));
  // The button can be pressed: drawn, and under no page that is a dialog.
  await vi.waitFor(() => {
    const button = document.querySelector('[aria-label="Toggle main sidebar"]')!;
    const { left, top, width, height } = button.getBoundingClientRect();
    const above = document.elementFromPoint(left + width / 2, top + height / 2);
    expect(width > 0 && button.contains(above)).toBe(offered);
  });
  await swipe({ x: 60, y: 500 }, { x: 360, y: 500 }, { stepMs: 8 });
  // Drawn ahead, the sheet is on the screen by the lift, and its owner opens it a frame later.
  expect(openedSheet() !== null).toBe(offered);
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(offered));
});

it("on a tablet with both panels beside the chat a swipe moves neither", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThread(DESKTOP, { touch: true });
  const chat = page.getByText("Answer 0 for thread-back-second.").element();
  const wide = () => chat.closest("[data-timeline-root], main")!.getBoundingClientRect().width;
  const before = wide();
  await swipe({ x: 700, y: 400 }, { x: 1200, y: 400 }, { stepMs: 8 });
  await swipe({ x: 1200, y: 400 }, { x: 700, y: 400 }, { stepMs: 8 });
  expect(openedSheet()).toBeNull();
  expect(isRightPanelOpen(view.secondRef)).toBe(false);
  expect(wide()).toBe(before);
});

// Fork (Tundra on the phone): a phone has no shortcut for the command palette, the other way in.
it("on a phone the sidebar opens Workflows, where a machine runs them", async () => {
  using _styles = injectAppCss();
  using uses = recordUses();
  await using view = await openSecondThread(PHONE, { settings: { workflowsEnabled: true } });
  await openSidebarSheet();
  const link = page.getByRole("button", { name: "Workflows", exact: true });
  await expect.element(link).toBeVisible();
  const footer = link.element().closest("[data-sidebar=footer]")!.getBoundingClientRect();
  for (const button of link.element().closest("ul")!.querySelectorAll("button")) {
    expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(footer.right);
  }
  await link.click();
  await vi.waitFor(() => expect(view.at()).toBe("/workflows"));
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
  await vi.waitFor(() => expect(uses.counted()).toEqual({ "phone-workflows": 1 }));
  // With a second machine the page's bar has the picker too, and all of it still fits.
  await page.viewport(360, 780);
  await using _other = await saveOtherMachine("https://other.example");
  const machines = page.getByRole("combobox", { name: "Environment" });
  await expect.element(machines).toBeVisible();
  expect(machines.element().getBoundingClientRect().width).toBeGreaterThan(80);
  for (const name of ["Needs you", "All runs", "Definitions"]) {
    const button = page.getByRole("button", { name, exact: true });
    await expect.element(button).toBeVisible();
    expect(button.element().getBoundingClientRect().right, name).toBeLessThanOrEqual(360);
  }
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.second));
});

// Fork (FORK.md, "The use counter"): from the sheet the page takes the sheet's own history step.
it("counts the catch-up page opened from the phone's sidebar once", async () => {
  using _styles = injectAppCss();
  using uses = recordUses();
  await using view = await openSecondThread(PHONE);
  await openSidebarSheet();
  await page.getByRole("button", { name: "Catch up", exact: true }).click();
  await vi.waitFor(() => expect(view.at()).toBe("/catch-up"));
  await vi.waitFor(() => expect(uses.counted()).toEqual({ "catch-up-open": 1 }));
  // The sheet's step over the page lands on the same page.
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
  // The page's own button is drawn again once the sheet has glided out (AppSidebarLayout.tsx).
  await vi.waitFor(() => expect(openedSheet()).toBeNull());
  await openSidebarSheet();
  await vi.waitFor(() => expect(view.index()).toBe(3));
  expect(uses.counted()).toEqual({ "catch-up-open": 1 });
});

it.each([
  ["a phone whose machines run no workflows", PHONE, true, false],
  ["the desktop", DESKTOP, false, true],
] as const)("the sidebar has no Workflows link on %s", async (_, size, touch, workflowsEnabled) => {
  await using _view = await openSecondThread(size, { touch, settings: { workflowsEnabled } });
  if (touch) await openSidebarSheet();
  await expect.element(page.getByRole("button", { name: "Catch up" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Workflows", exact: true }))
    .not.toBeInTheDocument();
});

it("Back closes the thread details on a phone and stays on the thread", async () => {
  await using view = await openSecondThread(PHONE);
  // On a phone's touch screen the details toggle is in the header's menu.
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Thread details" }).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();

  await view.back();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(view.at()).toBe(view.second);
});

/** Most tests here run without the app's styles; those that measure the page add them. */
function injectAppCss(): Disposable {
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = appCss;
  return { [Symbol.dispose]: () => style.remove() };
}

// Fork (FORK.md, "Settings on a phone"): below md the sections are a page of their own.
const settingsSection = (name: string) =>
  page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name });
const backToSettings = page.getByRole("button", { name: "Back to all settings" });
/** `openSecondThread`, with the app's record of what each history entry shows, as the app starts it. */
async function openSecondThreadForSettings(
  ...args: Parameters<typeof openSecondThread>
): ReturnType<typeof openSecondThread> {
  const view = await openSecondThread(...args);
  const stop = startMainAppLocationTracking(view.app.router);
  return {
    ...view,
    [Symbol.asyncDispose]: async () => {
      stop();
      await view[Symbol.asyncDispose]();
    },
  };
}

it("on a phone settings opens on its list, and a section opens over it on the whole width", async () => {
  using _styles = injectAppCss();
  using uses = recordUses();
  await using view = await openSecondThreadForSettings(PHONE);
  await act(() => view.app.router.navigate({ to: "/settings" }));
  const labs = settingsSection("Labs");
  await expect.element(labs).toBeVisible();
  expect(view.at()).toBe("/settings");
  expect(view.index()).toBe(2);
  await expect.element(backToSettings).not.toBeInTheDocument();
  const row = labs.element().getBoundingClientRect();
  expect(row.width).toBeGreaterThan(PHONE.width * 0.9);
  expect(row.height).toBeGreaterThanOrEqual(44);

  await labs.click();
  const setting = page.getByRole("heading", { name: "Thread groups", exact: true });
  await expect.element(setting).toBeVisible();
  expect(view.at()).toBe("/settings/labs");
  await expect.element(labs).not.toBeInTheDocument();
  const settingRow = setting.element().closest("[data-slot=settings-row]")!;
  expect(settingRow.getBoundingClientRect().width).toBeGreaterThan(PHONE.width * 0.85);
  // The switch is beside the setting's name, and the text is a size up.
  const name = setting.element().getBoundingClientRect();
  const toggle = settingRow.querySelector("[data-slot=switch]")!.getBoundingClientRect();
  expect(toggle.left).toBeGreaterThanOrEqual(name.right);
  expect(toggle.top).toBeLessThan(name.bottom);
  expect(getComputedStyle(setting.element()).fontSize).toBe("16px");
  expect(getComputedStyle(settingRow.querySelector("p")!).fontSize).toBe("14px");

  // Back and the arrow both return to the list's own entry; one more Back leaves settings.
  await view.back();
  await expect.element(labs).toBeVisible();
  await expect.element(labs).toHaveFocus();
  const list = labs.element().closest("[data-slot=scroll-area-viewport]")!;
  const scrolled = list.scrollTop;
  expect(scrolled).toBeGreaterThan(0);
  await labs.click();
  await expect.element(page.getByRole("region", { name: "Settings content" })).toHaveFocus();
  await backToSettings.click();
  await vi.waitFor(() => expect(list.checkVisibility({ visibilityProperty: true })).toBe(true));
  expect(list.scrollTop).toBe(scrolled);
  await expect.element(labs).toBeVisible();
  await vi.waitFor(() => expect(view.index()).toBe(2));
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.second));
  // Fork (use counter): one visit, however often it comes back from a section.
  await vi.waitFor(() => expect(uses.counted()).toEqual({ "phone-settings-list": 1 }));
});

it("on a phone the arrow finds the list the app started on, and forgets one that was widened away", async () => {
  using _styles = injectAppCss();
  // The tab's record, which the tests before this one wrote to.
  sessionStorage.clear();
  await using view = await openSecondThread(PHONE);
  await act(() => view.app.router.navigate({ to: "/settings" }));
  using _tracking = { [Symbol.dispose]: startMainAppLocationTracking(view.app.router) };
  await settingsSection("Labs").click();
  await vi.waitFor(() => expect(view.at()).toBe("/settings/labs"));
  // A page opened from a section is one more step above the list.
  await act(() => view.app.router.navigate({ to: "/settings/about" }));
  await vi.waitFor(() => expect(view.index()).toBe(4));
  // Leaving settings and coming back starts its layout afresh.
  await act(() => view.app.router.navigate({ to: "/usage" }));
  await view.back();
  await backToSettings.click();
  await expect.element(settingsSection("Labs")).toBeVisible();
  await vi.waitFor(() => expect(view.index()).toBe(2));

  // Turned sideways, the list's entry becomes General's.
  await page.viewport(DESKTOP.width, DESKTOP.height);
  await vi.waitFor(() => expect(view.at()).toBe("/settings/general"));
  await expect
    .element(page.getByRole("heading", { name: "Thread notifications", exact: true }))
    .toBeVisible();
  await expect.element(page.getByRole("region", { name: "Settings content" })).not.toHaveFocus();
  await act(() => view.app.router.navigate({ to: "/settings/labs" }));
  await page.viewport(PHONE.width, PHONE.height);
  await vi.waitFor(() => expect(view.index()).toBe(3));
  await backToSettings.click();
  await expect.element(settingsSection("Labs")).toBeVisible();
  expect(view.at()).toBe("/settings");
});

// The address is what is carried; that no such project exists here does not matter to it.
const chosen = { project: "a-project", machine: ENVIRONMENT_ID, checkout: "a-checkout" };

it("on a phone the machine chosen in one section is kept for the next one", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThreadForSettings(PHONE);
  await act(() => view.app.router.navigate({ to: "/settings" }));
  await settingsSection("General").click();
  await vi.waitFor(() => expect(view.at()).toBe("/settings/general"));
  await act(() =>
    view.app.router.navigate({
      to: "/settings/general",
      search: chosen,
      replace: true,
    }),
  );
  await backToSettings.click();
  await settingsSection("Threads").click();
  await vi.waitFor(() => expect(view.at()).toBe("/settings/threads"));
  expect(view.app.router.state.location.search).toEqual(chosen);

  // The search and a turned phone take it along too.
  await backToSettings.click();
  await page.getByRole("combobox", { name: "Search settings" }).fill("labs");
  await page.getByRole("option", { name: /Thread groups/ }).click();
  await vi.waitFor(() => expect(view.at()).toBe("/settings/labs"));
  expect(view.app.router.state.location.search).toEqual(chosen);
  await backToSettings.click();
  await vi.waitFor(() => expect(view.at()).toBe("/settings"));
  await page.viewport(DESKTOP.width, DESKTOP.height);
  await vi.waitFor(() => expect(view.at()).toBe("/settings/general"));
  expect(view.app.router.state.location.search).toEqual(chosen);
});

it("on a phone 'All' chosen in a section is kept for the next one, over the list's own machine", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThreadForSettings(PHONE);
  // A section a link opened gives its entry, scope and all, to the list.
  await act(() => view.app.router.navigate({ to: "/settings/general", search: chosen }));
  await backToSettings.click();
  await settingsSection("Threads").click();
  await vi.waitFor(() => expect(view.at()).toBe("/settings/threads"));
  await act(() =>
    view.app.router.navigate({
      to: "/settings/threads",
      search: { project: undefined, machine: undefined, checkout: undefined },
      replace: true,
    }),
  );
  await backToSettings.click();
  await vi.waitFor(() => expect(view.at()).toBe("/settings"));
  expect(view.app.router.state.location.search).toEqual(chosen);
  await settingsSection("General").click();
  await vi.waitFor(() => expect(view.at()).toBe("/settings/general"));
  for (const [axis, value] of Object.entries(chosen)) {
    expect(view.app.router.state.location.search).not.toHaveProperty(axis, value);
  }
});

it("on a phone the settings list says nothing of a project that is gone, which a section's page does", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThreadForSettings(PHONE);
  await act(() => view.app.router.navigate({ to: "/settings/threads", search: chosen }));
  const content = page.getByRole("region", { name: "Settings content" });
  await expect.element(content.getByText("This project is no longer available.")).toBeVisible();
  await backToSettings.click();
  await vi.waitFor(
    () => {
      expect(view.at()).toBe("/settings");
      expect(content.element().textContent).toBe("Settings");
    },
    { timeout: 5_000 },
  );
  await expect.element(settingsSection("Labs")).toBeVisible();
  expect(view.app.router.state.location.search).toEqual(chosen);
});

it("on a phone a settings page's smallest text is a size up too, and its header has the phone's margin", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThreadForSettings(PHONE);
  await act(() => view.app.router.navigate({ to: "/settings/about" }));
  const content = page.getByRole("region", { name: "Settings content" });
  await expect.element(content.getByRole("button", { name: /^Copy version / })).toBeVisible();
  expect(getComputedStyle(content.element().querySelector("header")!).paddingLeft).toBe("16px");
  const version = content.element().querySelector("#app-version code")!;
  const { fontSize, lineHeight } = getComputedStyle(version);
  expect({ fontSize, lineHeight: Math.round(parseFloat(lineHeight)) }).toEqual({
    fontSize: "14px",
    lineHeight: 19,
  });
  // Text with a line height of its own, as the pills on the environments map have, keeps it.
  const pill = document.createElement("span");
  pill.className = "text-2xs leading-none";
  version.parentElement!.append(pill);
  expect(getComputedStyle(pill).lineHeight).toBe("14px");
  pill.remove();

  await page.viewport(DESKTOP.width, DESKTOP.height);
  await vi.waitFor(() => expect(getComputedStyle(version).fontSize).toBe("11px"));
  expect(getComputedStyle(content.element().querySelector("header")!).paddingLeft).toBe("20px");
});

it("a setting found from the phone's list has the focus and its highlight; a detail page returns to its section", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThreadForSettings(PHONE);
  await act(() => view.app.router.navigate({ to: "/settings" }));
  await page.getByRole("combobox", { name: "Search settings" }).fill("thread groups");
  const found = page.getByRole("option", { name: /Thread groups/ });
  // The list's text is a size up too: a setting's name, and its section's.
  const size = (of: Element) => getComputedStyle(of).fontSize;
  expect(size(found.getByText("Thread groups", { exact: true }).element())).toBe("16px");
  expect(size(found.getByText("Labs", { exact: true }).element())).toBe("14px");
  await found.click();
  await vi.waitFor(() => expect(view.at()).toBe("/settings/labs"));
  await vi.waitFor(() => {
    const target = document.activeElement;
    expect(target?.textContent).toContain("Thread groups");
    expect([...(target?.classList ?? [])]).toContain("settings-search-target-pulse");
  });

  await act(() => view.app.router.navigate({ to: "/settings/diagnostics" }));
  await vi.waitFor(() => expect(view.index()).toBe(4));
  await backToSettings.click();
  await expect.element(settingsSection("Maintenance")).toHaveFocus();
});

it("the Decision judge's model picker says which setting it is", async () => {
  using _environment = installFakeEnvironment([threadWithHistory("thread-judge", 1)], {
    settings: { decisionJudgeModelSelection: { instanceId: "codex", model: "gpt-5.5" } },
  });
  await using _app = await openApp("/settings/threads");
  await expect.element(page.getByRole("button", { name: "Decision judge: GPT-5.5" })).toBeVisible();
});

it("Escape on the phone's settings list closes settings", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThreadForSettings(PHONE);
  await act(() => view.app.router.navigate({ to: "/settings" }));
  await page.getByRole("combobox", { name: "Search settings" }).click();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(view.at()).toBe(view.second));
});

it("on a phone a section opened by a link gives its own entry to the list", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThreadForSettings(PHONE);
  // A link that names a setting goes to the page that holds it, not to the list.
  await act(() => view.app.router.navigate({ href: "/settings#authorized-clients" }));
  await vi.waitFor(() => expect(view.at()).toBe("/settings/access"));
  await backToSettings.click();
  await expect.element(settingsSection("Labs")).toBeVisible();
  expect(view.at()).toBe("/settings");
  expect(view.index()).toBe(2);
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.second));
});

it("on a small phone a saved machine's row shows its state, routes and permissions whole", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThreadForSettings({ width: 360, height: 780 });
  const httpBaseUrl = "https://amachinewithaverylongnameofitsown.tailnet.example";
  await using _other = await saveOtherMachine(httpBaseUrl);
  await act(() => view.app.router.navigate({ to: "/settings/connections" }));
  const state = page.getByText(`${httpBaseUrl} · Connected`);
  await expect.element(state).toBeVisible();
  const row = state.element().closest(".group\\/env-row")!;
  const pin = page.getByRole("button", { name: /^Pin / });
  const end = pin.element().getBoundingClientRect().left;
  for (const part of [
    state,
    page.getByRole("button", { name: "Routes" }),
    page.getByRole("button", { name: "Permissions" }),
  ]) {
    // No ancestor in the row cuts it, and it stops before the row's controls.
    for (let node = part.element(); node !== row; node = node.parentElement!) {
      expect(node.scrollWidth, node.className).toBeLessThanOrEqual(node.clientWidth || Infinity);
    }
    expect(part.element().getBoundingClientRect().right).toBeLessThanOrEqual(end);
  }
});

it("settings opens on General with its sections beside it on the desktop, and when the list is widened", async () => {
  using _styles = injectAppCss();
  using uses = recordUses();
  await using view = await openSecondThreadForSettings(DESKTOP, { touch: false });
  await act(() => view.app.router.navigate({ to: "/settings" }));
  const heading = page.getByRole("heading", { name: "Thread notifications", exact: true });
  await expect.element(heading).toBeVisible();
  expect(uses.counted()).toEqual({});
  await expect.element(settingsSection("Labs")).toBeVisible();
  await expect.element(backToSettings).not.toBeInTheDocument();
  expect(getComputedStyle(heading.element()).fontSize).toBe("14px");

  await page.viewport(PHONE.width, PHONE.height);
  await backToSettings.click();
  await vi.waitFor(() => expect(view.at()).toBe("/settings"));
  await page.viewport(DESKTOP.width, DESKTOP.height);
  await vi.waitFor(() => expect(view.at()).toBe("/settings/general"));
  await expect.element(heading).toBeVisible();
  await expect.element(settingsSection("Labs")).toBeVisible();
});

it.each([
  ["a narrow desktop window, where the right panel is a sheet", { width: 900, height: 800 }],
  ["the desktop", DESKTOP],
] as const)(
  "with a mouse in %s, the right panel adds no step and Back leaves the thread",
  async (_, size) => {
    await using view = await openSecondThread(size, { touch: false });
    await act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
    await vi.waitFor(() =>
      expect(document.querySelector("[data-active-tab='true']")).toHaveTextContent("Diff"),
    );
    expect(view.index()).toBe(1);

    await view.back();
    await vi.waitFor(() => expect(view.at()).toBe(view.first));
  },
);

// Fork (FORK.md, "Tundra on the phone", the header): a phone's touch screen gets 44 px toggles,
// the details and terminal toggles in a menu; with the app's styles, which the rest here run without.
async function openHeader(
  size: { readonly width: number; readonly height: number },
  touch: boolean,
  origin: Partial<Pick<FakeThread, "linkOrigin" | "items">> = {},
  server: Parameters<typeof installFakeEnvironment>[1] = {},
): Promise<AsyncDisposable> {
  const stack = new AsyncDisposableStack();
  onTestFinished(() => stack.disposeAsync());
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const thread = {
    ...threadWithHistory("thread-header", 1),
    title: "Retry queue backoff with jitter",
    ...origin,
  };
  stack.use(installFakeEnvironment([thread], server));
  stack.use(await emulateDevice(size, { touch }));
  stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  return stack;
}

const headerRect = (name: string) =>
  page.getByRole("button", { name, exact: true }).element().getBoundingClientRect();

it.each([
  ["360", { width: 360, height: 780 }],
  ["412", PHONE],
  ["639", { width: 639, height: 900 }],
] as const)(
  "on a %s px phone's touch screen the header's toggles are 44 px targets, clear of the title",
  async (_, size) => {
    await using _header = await openHeader(size, true);
    const title = page.getByRole("button", { name: /^Thread actions for / });
    await expect.element(title).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Toggle thread details panel" }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Toggle terminal drawer" }))
      .not.toBeInTheDocument();

    const targets = ["Toggle main sidebar", "More actions", "Toggle right panel"].map((name) => ({
      name,
      rect: headerRect(name),
    }));
    const titleRect = title.element().getBoundingClientRect();
    expect(titleRect.width).toBeGreaterThanOrEqual(100);
    for (const [at, a] of targets.entries()) {
      expect(Math.min(a.rect.width, a.rect.height), a.name).toBeGreaterThanOrEqual(44);
      for (const b of [...targets.slice(at + 1), { name: "the title", rect: titleRect }]) {
        const apart = a.rect.right <= b.rect.left || b.rect.right <= a.rect.left;
        expect(apart, `${a.name} overlaps ${b.name}`).toBe(true);
      }
    }
  },
);

it.each([
  ["360", { width: 360, height: 780 }],
  ["412", PHONE],
] as const)(
  "on a %s px phone a tap on the title opens its menu in a thread from another machine",
  async (_, size) => {
    await using _header = await openHeader(size, true, {
      linkOrigin: { sessionId: "s", label: "T3 Code · Studio-Mac-mini", access: "full-access" },
    });
    const title = page.getByRole("button", { name: /^Thread actions for / });
    const { left, top, width, height } = title.element().getBoundingClientRect();
    expect(width).toBeGreaterThanOrEqual(100);
    const middle = { x: left + width / 2, y: top + height / 2 };
    await swipe(middle, middle, { steps: 0 });
    await vi.waitFor(() =>
      expect(document.querySelector('[data-context-menu="true"]')?.textContent).toContain("Rename"),
    );
  },
);

it("on a phone's touch screen the header's menu opens the thread details and closes", async () => {
  await using _header = await openHeader(PHONE, true);
  await userEvent.click(page.getByRole("button", { name: "More actions", exact: true }));
  const details = page.getByRole("menuitem", { name: "Thread details" });
  expect(details.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  await userEvent.click(details);
  await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
  await expect.element(page.getByRole("dialog")).toBeVisible();
});

it("on a phone's touch screen the header's menu opens the terminal, closes, and shows it open", async () => {
  await using _header = await openHeader(PHONE, true);
  const more = page.getByRole("button", { name: "More actions", exact: true });
  await userEvent.click(more);
  const terminal = page.getByRole("menuitemcheckbox", { name: "Terminal" });
  await expect.element(terminal).toHaveAttribute("aria-checked", "false");
  expect(terminal.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  await userEvent.click(terminal);
  await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
  await expect.element(page.getByRole("region", { name: "Terminal" })).toBeVisible();
  await userEvent.click(more);
  await expect
    .element(page.getByRole("menuitemcheckbox", { name: "Terminal" }))
    .toHaveAttribute("aria-checked", "true");
});

it("on a phone's touch screen a theme leaves the header's menu button as plain as the toggle beside it", async () => {
  await using _header = await openHeader(PHONE, true);
  onTestFinished(() => applyThemePalette("system"));
  applyThemePalette("ember", "dark");
  const more = page.getByRole("button", { name: "More actions", exact: true });
  const ink = (button: Element) => {
    const { backgroundColor, borderColor, borderRadius, color } = getComputedStyle(button);
    const icon = getComputedStyle(button.querySelector("svg")!);
    const { width, height } = button.getBoundingClientRect();
    // Every size is 44 px here, but a smaller one's highlight has a tighter corner.
    const shape = { width, height, borderRadius };
    const { color: iconColor, opacity } = icon;
    return { backgroundColor, borderColor, color, iconColor, opacity, ...shape };
  };
  const paint = (token: string) => {
    const probe = more.element().closest("header")!.appendChild(document.createElement("i"));
    probe.style.background = `var(${token})`;
    const { backgroundColor } = getComputedStyle(probe);
    probe.remove();
    return backgroundColor;
  };
  expect(paint("--toolbar-control"), "the theme fills its toolbar's buttons").not.toBe(
    paint("--toolbar-background"),
  );
  const rest = ink(page.getByRole("button", { name: "Toggle right panel" }).element());
  expect(rest.backgroundColor).toBe("rgba(0, 0, 0, 0)");
  expect(ink(more.element()), "at rest").toEqual(rest);
  expect(more.element().hasAttribute("aria-pressed"), "a menu's button, not a toggle").toBe(false);
  // The second tap leaves the browser's hover on it.
  for (const close of [() => userEvent.click(more), () => userEvent.keyboard("{Escape}")]) {
    await userEvent.click(more);
    await expect.element(page.getByRole("menuitem", { name: "Thread details" })).toBeVisible();
    expect(ink(more.element()).backgroundColor, "while open").toBe(paint("--contrast-accent"));
    await close();
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    expect(ink(more.element()), "closed again").toEqual(rest);
  }
});

it("on a phone's touch screen, with no project, the header's menu offers no terminal", async () => {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  await using _device = await emulateDevice(PHONE);
  await using _screen = await render(
    <PanelLayoutControls
      terminalAvailable={false}
      terminalOpen={false}
      terminalShortcutLabel={null}
      threadPanelOpen={false}
      threadPanelPresentation="inline"
      threadPanelShortcutLabel={null}
      rightPanelAvailable={false}
      rightPanelOpen={false}
      rightPanelShortcutLabel={null}
      onToggleTerminal={() => undefined}
      onToggleThreadPanel={() => undefined}
      onToggleRightPanel={() => undefined}
    />,
    { router: false },
  );
  await userEvent.click(page.getByRole("button", { name: "More actions", exact: true }));
  await expect
    .element(page.getByRole("menuitemcheckbox", { name: "Terminal" }))
    .toHaveAttribute("aria-disabled", "true");
});

// What forkTouch.css grows must not come apart: these are beyond the rules of phoneScreens.tsx.
it.each([
  ["on a phone's touch screen", PHONE, true],
  ["on an upright iPad's touch screen", IPAD_PORTRAIT, true],
  ["with a mouse", DESKTOP, false],
] as const)("%s the dot of the sidebar's foot stays on its icon", async (_, size, touch) => {
  await using _header = await openHeader(size, touch);
  if (size === PHONE) await page.getByRole("button", { name: "Toggle main sidebar" }).click();
  const button = page.getByRole("button", { name: /^Wrapped / });
  await expect.element(button).toBeVisible();
  const icon = button.element().querySelector("svg")!.getBoundingClientRect();
  const dot = button.element().querySelector("span[aria-hidden]")!.getBoundingClientRect();
  expect(dot.right - (icon.left + icon.right) / 2).toBeCloseTo(12, 0);
  expect((icon.top + icon.bottom) / 2 - dot.top).toBeCloseTo(12, 0);
});

/** The palette's row of a command that is off here, which is no option. */
const disabledPaletteRow = () =>
  page.getByText("Show subagents", { exact: true }).element().closest(".select-none")!;

it("on a phone's touch screen the palette's disabled rows are 44 px high too", async () => {
  await using _header = await openHeader(PHONE, true);
  await act(() => openCommandPalette());
  await expect.element(page.getByRole("option", { name: /^New thread in\.\.\./ })).toBeVisible();
  expect(disabledPaletteRow().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

it.each([
  ["a 360 px phone", { width: 360, height: 780 }],
  ["an upright iPad", IPAD_PORTRAIT],
  ["an iPad on its side", { width: 1180, height: 820 }],
] as const)(
  "on %s's touch screen a palette submenu's Back ends before the field's text",
  async (_, size) => {
    await using _header = await openHeader(size, true);
    await act(() => openCommandPalette());
    await page.getByRole("option", { name: /^New thread in\.\.\./ }).click();
    const back = page.getByRole("button", { name: "Back", exact: true, includeHidden: true });
    await expect.element(back).toBeVisible();
    const box = back.element().getBoundingClientRect();
    expect([box.width, box.height]).toEqual([44, 44]);
    const field = page.getByPlaceholder("Search...").element();
    const { left } = field.getBoundingClientRect();
    expect(box.right).toBeLessThanOrEqual(left + parseFloat(getComputedStyle(field).paddingLeft));
  },
);

it.each([
  ["a 360 px phone", { width: 360, height: 780 }],
  ["an upright iPad", IPAD_PORTRAIT],
  ["an iPad on its side", { width: 1180, height: 820 }],
] as const)("on %s's touch screen Undo stands above the sidebar's foot", async (_, size) => {
  await using _header = await openHeader(size, true);
  if (size.width < 640) await page.getByRole("button", { name: "Toggle main sidebar" }).click();
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await expect.element(settings).toBeVisible();
  const wide = settings.element().getBoundingClientRect().width;
  // Without a notice the foot holds no empty line for one.
  const row = settings.element().closest('[data-slot="sidebar-menu"]')!;
  expect(row.getBoundingClientRect().height).toBe(44);
  const undo = vi.fn(async () => undefined);
  onTestFinished(() => useThreadUndoNotice.setState({ notice: null }));
  await act(() => useThreadUndoNotice.setState({ notice: { action: "Settled", count: 12, undo } }));

  const button = page.getByRole("button", { name: /undo$/i });
  await expect.element(button).toBeVisible();
  const box = button.element().getBoundingClientRect();
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  // The row hides what is over its height, from a finger too.
  for (const y of [box.top + 1, box.bottom - 1]) {
    expect(button.element().contains(document.elementFromPoint(box.right - 8, y))).toBe(true);
  }
  const words = document.createRange();
  words.selectNodeContents(page.getByText("Settled 12,", { exact: true }).element());
  const said = words.getBoundingClientRect();
  expect(said.right).toBeLessThanOrEqual(box.left);
  expect(Math.abs(said.top + said.bottom - box.top - box.bottom)).toBeLessThanOrEqual(2);
  // The icons keep their width, under it.
  const below = settings.element().getBoundingClientRect();
  expect(below.top).toBeGreaterThanOrEqual(box.bottom);
  expect(below.width).toBe(wide);
  await userEvent.click(button);
  expect(undo).toHaveBeenCalledOnce();
});

it("on a touch screen Undo is as wide as a finger where another command has its shortcut", async () => {
  await using _header = await openHeader(
    IPAD_PORTRAIT,
    true,
    {},
    {
      keybindings: compileResolvedKeybindingsConfig([
        { key: "mod+z", command: "rightPanel.toggle" },
      ]),
    },
  );
  await expect.element(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
  onTestFinished(() => useThreadUndoNotice.setState({ notice: null }));
  const undo = async () => undefined;
  await act(() => useThreadUndoNotice.setState({ notice: { action: "Settled", count: 1, undo } }));
  const button = page.getByRole("button", { name: "Undo", exact: true });
  await expect.element(button).toBeVisible();
  expect(button.element().getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
});

it("with a mouse the menus, the palette, the sidebar's foot and Copy are upstream's size", async () => {
  await using _header = await openHeader(DESKTOP, false);
  // Of the layout: the menu and the palette open with a scale.
  const sizeOf = (element: Element) => {
    const { width, height } = getComputedStyle(element);
    return [parseFloat(width), parseFloat(height)];
  };
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await expect.element(settings).toBeVisible();
  expect(sizeOf(settings.element())).toEqual([32, 32]);
  const copy = document.querySelector('[data-message-role="user"] [aria-label="Copy message"]')!;
  expect(sizeOf(copy)).toEqual([24, 24]);

  await userEvent.click(page.getByRole("button", { name: /^Thread actions for / }));
  const rename = page.getByRole("menuitem", { name: /^Rename thread/ });
  await expect.element(rename).toBeVisible();
  expect(sizeOf(rename.element())[1]).toBe(28);
  await userEvent.keyboard("{Escape}");

  await act(() => openCommandPalette());
  const row = page.getByRole("option", { name: /^New thread in\.\.\./ });
  await expect.element(row).toBeVisible();
  expect(sizeOf(row.element())[1]).toBe(32);
  expect(sizeOf(disabledPaletteRow())[1]).toBe(32);
});

/**
 * The row's buttons, with copies of its first up to `count`: this fixture draws no Pin, and "Edit from
 * here" wants a checkpoint of the provider's.
 */
function withButtons(row: Element, count: number): ReadonlyArray<DOMRect> {
  const buttons = () => [...row.querySelectorAll("button")];
  for (let have = buttons().length; have < count; have++) {
    buttons()[0]!.before(buttons()[0]!.cloneNode(true));
  }
  expect(buttons()).toHaveLength(count);
  return buttons().map((one) => one.getBoundingClientRect());
}

it("on a 320 px phone a sent message's four buttons leave yesterday's time whole", async () => {
  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(new Date("2026-03-18T19:12:28.000Z"));
  await using _header = await openHeader({ width: 320, height: 640 }, true);
  const time = page.getByText(/^yesterday at \d+:\d\d/).first();
  await expect.element(time).toBeVisible();
  const buttons = withButtons(time.element().nextElementSibling!, 4);
  for (const box of [...buttons, time.element().getBoundingClientRect()]) {
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(320);
  }
  for (const box of buttons) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  const said = document.createRange();
  said.selectNodeContents(time.element());
  expect(said.getClientRects()).toHaveLength(1);
});

it("on a phone's touch screen a code block in a sent message keeps its own buttons", async () => {
  await using _header = await openHeader(PHONE, true, {
    items: threadWithHistory("thread-header", 1).items.map((item) =>
      item.type === "user_message" ? { ...item, text: "```ts\nconst a = 1;\n```" } : item,
    ),
  });
  const copy = page.getByRole("button", { name: "Copy code" });
  await expect.element(copy).toBeVisible();
  expect(copy.element().closest("[data-user-message-bubble]")).not.toBeNull();
  expect(copy.element().getBoundingClientRect().height).toBeLessThan(44);
});

it("on a 320 px phone a reply's time of today stands beside its five buttons", async () => {
  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(new Date("2026-03-17T20:00:00.000Z"));
  await using _header = await openHeader({ width: 320, height: 640 }, true);
  const time = page.getByText(/^\d+:\d\d/).last();
  await expect.element(time).toBeVisible();
  const row = time.element().parentElement!;
  withButtons(row, 5);
  expect(row.getBoundingClientRect().height).toBe(44);
});

it("on a 360 px phone's touch screen a reply's time of yesterday is whole, on one line", async () => {
  // The fixture's reply, a day later.
  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(new Date("2026-03-18T19:12:28.000Z"));
  await using _header = await openHeader({ width: 360, height: 780 }, true);
  const time = page.getByText(/^yesterday at \d+:\d\d/).last();
  await expect.element(time).toBeVisible();
  withButtons(time.element().parentElement!, 5);
  const lane = time.element().closest(".chat-content-lane")!.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(time.element());
  expect(range.getClientRects()).toHaveLength(1);
  expect(range.getBoundingClientRect().right).toBeLessThanOrEqual(lane.right);
});

// The rule for a phone's screens (phoneScreens.tsx) sees only touch; a mouse has one toggle more there.
it.each([
  ["on a touch screen", true, "More actions"],
  ["with a mouse", false, "Toggle thread details panel"],
] as const)(
  "%s 600 px wide the origin chip keeps clear of the header's toggles",
  async (_, touch, first) => {
    const label = "T3 Code · Studio-Mac-mini-in-the-back-office";
    await using _header = await openHeader({ width: 600, height: 900 }, touch, {
      linkOrigin: { sessionId: "s", label, access: "full-access" },
    });
    const chip = page.getByText(`From ${label}`);
    await expect.element(chip).toBeVisible();
    const badge = chip.element().closest('[data-slot="badge"]')!.getBoundingClientRect();
    const gap = headerRect(first).left - badge.right;
    expect(gap).toBeGreaterThanOrEqual(8);
    expect(gap).toBeLessThan(16);
  },
);

it.each([
  ["on a touch screen", true],
  ["with a mouse", false],
] as const)("%s 820 px wide the origin chip keeps no gap of its own", async (_, touch) => {
  const label = "T3 Code · Studio-Mac-mini";
  await using _header = await openHeader({ width: 820, height: 900 }, touch, {
    linkOrigin: { sessionId: "s", label, access: "full-access" },
  });
  const chip = page.getByText(`From ${label}`);
  await expect.element(chip).toBeVisible();
  const badge = chip.element().closest('[data-slot="badge"]')!;
  expect(getComputedStyle(badge).marginRight).toBe("0px");
});

it.each([
  ["with a mouse in the desktop", DESKTOP, false],
  ["with a mouse in a phone-width window", PHONE, false],
  ["on an upright iPad's touch screen", IPAD_PORTRAIT, true],
  ["on a 640 px touch screen", { width: 640, height: 900 }, true],
] as const)("%s the header keeps its toggles as they are", async (_, size, touch) => {
  await using _header = await openHeader(size, touch);
  await expect.element(page.getByRole("button", { name: "Toggle right panel" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "More actions", exact: true }))
    .not.toBeInTheDocument();
  for (const name of [
    "Toggle thread details panel",
    "Toggle terminal drawer",
    "Toggle right panel",
  ]) {
    await expect.element(page.getByRole("button", { name })).toBeVisible();
    expect(headerRect(name).height, name).toBeLessThanOrEqual(32);
  }
  expect(headerRect("Toggle main sidebar").height).toBeLessThanOrEqual(32);
});

it("with a mouse on a phone-width window, the thread details add no step", async () => {
  await using view = await openSecondThread(PHONE, { touch: false });
  await page.getByRole("button", { name: "Toggle thread details panel" }).click();
  await expect.element(page.getByRole("dialog")).toBeVisible();

  expect(view.index()).toBe(1);
});

// Fork (FORK.md, "Phone alerts"): the chat's messages and its composer name their own thread, and
// a press in the chat reaches the server, through the app's own presence, as that thread's seen.
it("tells the server a press in the chat is a seen of the thread it shows", async () => {
  const thread = threadWithHistory("thread-alerts", 1);
  using _environment = installFakeEnvironment([thread]);
  const heard: Array<unknown> = [];
  using _inUse = answerRpc(WS_METHODS.phoneAlertsInUse, (input: unknown) => {
    heard.push(input);
    return undefined;
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const composer = page.getByTestId("composer-editor");
  const message = page.getByText("thread-alerts: question 0");
  await expect.element(composer).toBeVisible();
  await expect.element(message).toBeVisible();
  const own = { environmentId: ENVIRONMENT_ID, threadId: thread.id };
  expect(chatThreadOf(composer.element())).toEqual(own);
  expect(chatThreadOf(message.element())).toEqual(own);
  await userEvent.click(message);
  await vi.waitFor(() =>
    expect(heard).toContainEqual({ threadId: thread.id, seenAt: expect.any(Number), active: true }),
  );
  expect(heard).toContainEqual({ threadId: null, seenAt: null, active: true });
});

// Fork (Tundra on the phone): FORK.md, "A mouse and keyboard on an iPad".
it.each([
  { device: "an iPad with a mouse", focuses: true },
  { device: "an iPad without one", focuses: false },
  { device: "a Samsung phone that claims a mouse", focuses: false },
] as const)(
  "$device: opening or returning to a thread focuses the message box: $focuses",
  async ({ device, focuses }) => {
    const alpha = threadWithHistory("ipad-alpha", 1);
    using _environment = installFakeEnvironment([alpha]);
    await using _device = device.startsWith("an iPad")
      ? await emulateIpad({ mouse: focuses })
      : await emulateDevice(IPAD_PORTRAIT);
    using _claimed = device.startsWith("a Samsung") ? emulateMouseBesideTouch() : undefined;
    await using _app = await openApp(`/${ENVIRONMENT_ID}/${alpha.id}`);
    await expect.element(page.getByText(`Answer 0 for ${alpha.id}.`)).toBeVisible();
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    const hasFocus = () => editor.element() === document.activeElement;
    expect(hasFocus()).toBe(focuses);

    // Coming back to the window moves focus two frames later.
    using _frames = fakeTimers();
    await act(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      window.dispatchEvent(new FocusEvent("blur"));
      window.dispatchEvent(new FocusEvent("focus"));
    });
    for (let frame = 0; frame < 3; frame += 1) await act(() => vi.advanceTimersToNextFrame());
    expect(hasFocus()).toBe(focuses);
  },
);

it("with a mouse, a thread you come back to has its cursor where you left it", async () => {
  const threads = [threadWithHistory("cursor-kept", 1), threadWithHistory("cursor-other", 1)];
  using _environment = installFakeEnvironment(threads);
  await using _device = await emulateIpad({ mouse: true });
  const [kept, other] = threads.map((thread) => `/${ENVIRONMENT_ID}/${thread.id}`) as [
    string,
    string,
  ];
  await using app = await openApp(kept);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();
  await userEvent.keyboard("first last");
  for (let step = 0; step < 5; step += 1) await userEvent.keyboard("{ArrowLeft}");
  await act(() => app.router.navigate({ to: other }));
  await expect.element(page.getByText("Answer 0 for cursor-other.")).toBeVisible();
  await act(() => app.router.navigate({ to: kept }));
  await expect.element(page.getByText("Answer 0 for cursor-kept.")).toBeVisible();
  await expect.element(editor).toHaveFocus();
  await userEvent.keyboard("-");
  await expect.element(editor).toHaveTextContent("first- last");
});

it.each([true, false])(
  "on an iPad (mouse: %s) the open thread's row and the model picker put the cursor to type",
  async (mouse) => {
    const alpha = threadWithHistory("ipad-refocus", 1);
    using _environment = installFakeEnvironment([alpha]);
    await using _device = await emulateIpad({ mouse });
    await using _app = await openApp(`/${ENVIRONMENT_ID}/${alpha.id}`);
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    const row = await vi.waitFor(() => {
      const key = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, alpha.id));
      const found = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${key}"]`,
      );
      expect(found).not.toBeNull();
      return found!;
    });
    await userEvent.click(page.elementLocator(row));
    expect(editor.element() === document.activeElement).toBe(mouse);

    await userEvent.click(
      page.elementLocator(document.querySelector("[data-chat-provider-model-picker=true]")!),
    );
    const search = page.getByPlaceholder("Search models...");
    await expect.element(search).toBeVisible();
    await vi.waitFor(() => expect(document.activeElement).not.toBe(document.body));
    const searchHasFocus = () => search.element() === document.activeElement;
    // The open menu takes focus once: on its search with a mouse, on itself without one.
    await vi.waitFor(() =>
      expect(document.activeElement?.closest("[role=dialog]")?.contains(search.element())).toBe(
        true,
      ),
    );
    expect(searchHasFocus()).toBe(mouse);

    // Choosing a provider moves focus a frame later.
    using _frames = fakeTimers();
    await userEvent.click(page.getByRole("button", { name: "Favorites" }));
    for (let frame = 0; frame < 3; frame += 1) await act(() => vi.advanceTimersToNextFrame());
    expect(searchHasFocus()).toBe(mouse);
  },
);

it("a mouse connected to an iPad mid-typing leaves the cursor where it is", async () => {
  const alpha = threadWithHistory("ipad-mouse-connects", 1);
  using _environment = installFakeEnvironment([alpha]);
  await using _device = await emulateIpad({ mouse: false });
  // WebKit's own order when a mouse connects: the query answers anew, then its listeners hear of it.
  const realMatchMedia = window.matchMedia.bind(window);
  const listeners = new Set<() => void>();
  let mouse = false;
  using _media = vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    const list = realMatchMedia(
      mouse ? query.replace("(any-hover: none)", "(max-width: 0px)") : query,
    );
    list.addEventListener = (_type: string, listener: unknown) =>
      void listeners.add(listener as () => void);
    return list;
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${alpha.id}`);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  const search = page.getByRole("combobox", { name: "Search threads" });
  await userEvent.click(search);
  expect(search.element() === document.activeElement).toBe(true);

  mouse = true;
  expect(listeners.size).toBeGreaterThan(0);
  expect(window.matchMedia(focusRaisesKeyboardQuery()).matches).toBe(false);
  await act(() => listeners.forEach((listener) => listener()));
  expect(search.element() === document.activeElement).toBe(true);
});

it("a linked pull request's actions need no hover on a touch screen", async () => {
  const at = "2026-01-01T00:00:00.000Z";
  const base = threadWithHistory("ipad-pull-request", 1);
  const thread = {
    ...base,
    pullRequests: [7, 8].map((number) =>
      ThreadPullRequestLink.make({
        host: "github.com",
        repository: "acme/widgets",
        number,
        url: `https://github.com/acme/widgets/pull/${number}`,
        source: "manual",
        linkedAt: at,
        snapshot: null,
        stack: null,
      }),
    ),
  };
  using _styles = injectAppCss();
  using _environment = installFakeEnvironment([thread]);
  await using _device = await emulateDevice(IPAD_PORTRAIT);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await act(() =>
    useRightPanelStore.getState().open(scopeThreadRef(ENVIRONMENT_ID, thread.id), "pull-requests"),
  );
  const actions = page.getByRole("button", { name: "Actions for #7" });
  await expect.element(actions).toBeInTheDocument();
  await expect.poll(() => isShown(actions)).toBe(true);
  // A finger has the whole height of the row, and none of the next one's.
  for (const number of [7, 8]) {
    const button = page.getByRole("button", { name: `Actions for #${number}` }).element();
    const row = button.closest("[class~='group/pr-row']")!.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    const x = box.left + box.width / 2;
    expect(document.elementFromPoint(x, row.top + 1), `top of #${number}`).toBe(button);
    expect(document.elementFromPoint(x, row.bottom - 1), `foot of #${number}`).toBe(button);
  }
  await actions.click();
  await expect.element(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
});

it("a saved isDesktop shortcut for the chat works in an installed app", async () => {
  const thread = threadWithHistory("installed-shortcut", 1);
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using _environment = installFakeEnvironment([thread], {
    keybindings: compileResolvedKeybindingsConfig([
      { key: "alt+9", command: "rightPanel.toggle", when: "isDesktop" },
    ]),
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const ref = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const press = () =>
    act(() =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "9", code: "Digit9", altKey: true, bubbles: true }),
      ),
    );
  await press();
  expect(isRightPanelOpen(ref)).toBe(false);
  using _installed = emulateInstalledApp();
  await press();
  expect(isRightPanelOpen(ref)).toBe(true);
});

it("Cmd and a digit open that thread in an installed app and stay the browser's in a tab", async () => {
  const alpha = threadWithHistory("jump-alpha", 1);
  const beta = threadWithHistory("jump-beta", 1);
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using _environment = installFakeEnvironment([alpha, beta]);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${alpha.id}`);
  await expect.element(page.getByText(`Answer 0 for ${alpha.id}.`)).toBeVisible();
  const press = (digit: number) => {
    const event = new KeyboardEvent("keydown", {
      key: String(digit),
      code: `Digit${digit}`,
      [navigator.platform.startsWith("Mac") ? "metaKey" : "ctrlKey"]: true,
      bubbles: true,
      cancelable: true,
    });
    (document.activeElement ?? document.body).dispatchEvent(event);
    return event.defaultPrevented;
  };
  // Drafts other tests left come first in the list, and take a digit each.
  const digitOf = (thread: { readonly id: ThreadId }) => {
    const rows = [...document.querySelectorAll<HTMLElement>('[role="button"][data-sidebar-row]')];
    const key = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
    return rows.findIndex((row) => row.dataset.sidebarRow === key) + 1;
  };
  await vi.waitFor(() => expect(Math.min(digitOf(alpha), digitOf(beta))).toBeGreaterThan(0));
  expect([press(digitOf(alpha)), press(digitOf(beta))]).toEqual([false, false]);

  using _installed = emulateInstalledApp();
  for (const thread of [beta, alpha]) {
    expect(press(digitOf(thread))).toBe(true);
    await vi.waitFor(() =>
      expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`),
    );
  }

  // Open, the model picker takes the digits (the sidebar stands back), by the shortcut defaults' rule.
  await userEvent.click(
    page.elementLocator(document.querySelector("[data-chat-provider-model-picker=true]")!),
  );
  await expect.element(page.getByPlaceholder("Search models...")).toBeVisible();
  expect(press(1)).toBe(true);
});

// Fork (Mark unread from here): the chat hands its timeline the watermark the thread opened with.
it("a thread with a reply since the last visit opens with a New divider above it", async () => {
  const later = DateTime.makeUnsafe("2026-03-17T21:12:28.000Z");
  const history = threadWithHistory("thread-new-divider", 1);
  const thread = {
    ...history,
    items: history.items.map((item) =>
      item.type === "assistant_message"
        ? { ...item, startedAt: later, completedAt: later, updatedAt: later }
        : item,
    ),
  };
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await expect.element(page.getByRole("separator", { name: /^New/ })).toBeVisible();
});

const CLAUDE = ProviderInstanceId.make("claudeAgent");
const CLAUDE_SELECTION = { instanceId: CLAUDE, model: "claude-opus-4-6" };
const TURN_AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
const CONTEXT_USAGE = { usedTokens: 50_000, maxTokens: 200_000 };

/** A one-turn thread on Claude, with the provider's own thread behind it. */
function claudeThread(name: string) {
  const history = threadWithHistory(name, 1, CLAUDE_SELECTION);
  const providerThread: OrchestrationV2ProviderThread = {
    id: ProviderThreadId.make(`provider-${name}`),
    driver: ProviderDriverKind.make("claudeAgent"),
    providerInstanceId: CLAUDE,
    providerSessionId: null,
    appThreadId: history.id,
    ownerNodeId: null,
    nativeThreadRef: null,
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 1,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: CONTEXT_USAGE,
    nativeMetadata: null,
    goal: null,
    createdAt: TURN_AT,
    updatedAt: TURN_AT,
  };
  return { ...history, providerThreads: [providerThread] };
}

// Fork (Prompt cache): the chat hands the thread details the cache its newest provider turn reports.
it("the thread details say that the prompt cache of the thread's last turn is cold", async () => {
  const thread = claudeThread("thread-prompt-cache");
  using _environment = installFakeEnvironment([thread], { providers: [CLAUDE_PROVIDER] });
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  // The Context block is off by default.
  await act(() =>
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
      threadDetailsUsageEnabled: true,
    }),
  );
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await emitThreadEvent(thread.id, {
    type: "provider-turn.updated",
    payload: {
      id: ProviderTurnId.make("provider-turn-prompt-cache"),
      providerThreadId: thread.providerThreads[0]!.id,
      nodeId: NodeId.make("node-prompt-cache"),
      runAttemptId: null,
      nativeTurnRef: null,
      ordinal: 1,
      status: "completed",
      startedAt: TURN_AT,
      completedAt: TURN_AT,
      tokenUsage: {
        ...CONTEXT_USAGE,
        inputTokens: 50_000,
        promptCacheTtlMs: 3_600_000,
        updatedAt: "2026-03-17T19:12:28.000Z",
      },
    },
  });
  await page.getByRole("button", { name: "Toggle thread details panel" }).click();
  await expect.element(page.getByLabelText(/^Context: /)).toBeVisible();
  // Its own limit, so a missing row fails here and not by the test's. Cold by its age alone: a next
  // message elsewhere (another model, a handoff, a fresh session) has words of its own.
  await expect
    .element(page.getByLabelText(/^Cache: Cold\. Your next message re-reads the whole thread/), {
      timeout: 3_000,
    })
    .toBeVisible();
});

/** What this case's chat view gives the fork's hook, read off a spy that still runs it (the mock above). */
function watchForkHook() {
  const spy = vi.mocked(useForkChatView);
  spy.mockClear();
  const input = () => {
    const call = spy.mock.lastCall;
    if (call === undefined) throw new Error("The chat view has not called useForkChatView");
    return call[0];
  };
  return {
    input,
    /** How often the chat view has rendered. */
    renders: () => spy.mock.calls.length,
    /** Waits, with a limit of its own, for the chat view to give the hook `expected`. */
    expect: (expected: Partial<Record<keyof ReturnType<typeof input>, unknown>>) =>
      vi.waitFor(
        () => {
          // Field by field: the whole input is too deep to print, and the failure names the field.
          for (const [field, given] of Object.entries(input())) {
            if (!Object.hasOwn(expected, field)) continue;
            const value = Reflect.get(expected, field);
            expect({ [field]: given }, field).toMatchObject({ [field]: value });
          }
        },
        { timeout: 5_000 },
      ),
    [Symbol.dispose]: () => void spy.mockClear(),
  };
}

// Fork (what its ChatView adds): useForkChatView.browser.test.tsx holds what the hook makes of its
// input; these hold that ChatView gives it the open chat's own.
it("gives the fork's hook the open thread, its folder and draft, and the next send's provider", async () => {
  using hook = watchForkHook();
  const history = claudeThread("thread-hook-input");
  const [user] = history.items;
  const compaction: OrchestrationV2TurnItem = {
    id: TurnItemId.make("thread-hook-input-compaction"),
    threadId: history.id,
    runId: history.runs[0]!.id,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 2,
    status: "completed",
    title: null,
    startedAt: TURN_AT,
    completedAt: TURN_AT,
    updatedAt: TURN_AT,
    type: "compaction",
    driver: null,
  };
  const thread = { ...history, items: [...history.items, compaction] };
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [CLAUDE_PROVIDER, CODEX_PROVIDER],
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await hook.expect({
    routeKind: "server",
    routeThreadRef: threadRef,
    activeThread: expect.objectContaining({ id: thread.id }),
    activeThreadRef: threadRef,
    serverThread: expect.objectContaining({ id: thread.id }),
    threadLoaded: true,
    canOperateThread: true,
    composerDraftTarget: threadRef,
    threadDraftTarget: threadRef,
    editingQueuedRun: false,
    answeringPendingInput: false,
    // The project's folder (fakeEnvironment.ts).
    cwd: "/workspace/render",
    serverProjection: expect.objectContaining({
      thread: expect.objectContaining({ id: thread.id }),
    }),
    serverConversationRows: [{ sourceItemId: user!.id }],
    serverCompactionRows: [{ sourceItemId: compaction.id }],
    optimisticUserMessages: [],
    activeProviderThread: expect.objectContaining({ id: thread.providerThreads[0]!.id }),
    hasPendingHandoff: false,
    pendingHandoffSelection: CLAUDE_SELECTION,
    freshSessionPending: false,
  });

  const { getComposerDraft, setModelSelection, setPrompt } = useComposerDraftStore.getState();
  const next = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
  await act(() => setModelSelection(threadRef, next, { explicit: true }));
  await hook.expect({ hasPendingHandoff: true, pendingHandoffSelection: next });
  await act(() => setModelSelection(threadRef, CLAUDE_SELECTION, { explicit: true }));
  await hook.expect({ hasPendingHandoff: false, pendingHandoffSelection: CLAUDE_SELECTION });
  const threadKey = scopedThreadKey(threadRef);
  await act(() => armFreshSession(threadKey));
  await hook.expect({ freshSessionPending: true });
  await act(() => disarmFreshSession(threadKey));
  await hook.expect({ freshSessionPending: false });

  await act(() => setPrompt(threadRef, "carry on"));
  await vi.waitFor(() => {
    expect(hook.input().composerRef.current?.getSendContext().prompt).toBe("carry on");
    expect(hook.input().promptRef.current).toBe("carry on");
  });
  const editor = page.getByTestId("composer-editor");
  (document.activeElement as HTMLElement | null)?.blur();
  await expect.element(editor).not.toHaveFocus();
  hook.input().focusComposer();
  await expect.element(editor, { timeout: 3_000 }).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await hook.expect({ optimisticUserMessages: [{ text: "carry on" }] });
  expect(getComposerDraft(threadRef)?.prompt ?? "").toBe("");
});

it("tells the fork's hook that a thread's detail is still loading", async () => {
  using hook = watchForkHook();
  const thread = threadWithHistory("thread-hook-loading", 1);
  using _environment = installFakeEnvironment([thread]);
  using _detail = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribeThread, () => Stream.never);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await hook.expect({
    serverThread: expect.objectContaining({ id: thread.id }),
    serverProjection: null,
    threadLoaded: false,
  });
});

it("tells the fork's hook that the user may only read the thread", async () => {
  using hook = watchForkHook();
  const thread = threadWithHistory("thread-hook-reader", 1);
  using _environment = installFakeEnvironment([thread]);
  // The app keeps one session per machine, so the next case waits for its own back.
  const session = environmentSession.sessionStateAtom(ENVIRONMENT_ID);
  await using _restored = {
    [Symbol.asyncDispose]: async () => {
      appAtomRegistry.refresh(session);
      await vi.waitFor(() =>
        expect(readEnvironmentScope(ENVIRONMENT_ID, AuthOrchestrationOperateScope)).toBe(true),
      );
    },
  };
  const answer = globalThis.fetch;
  using _reader = stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
    const response = await answer(...args);
    const [input] = args;
    if (!(input instanceof Request ? input.url : String(input)).includes("/api/auth/session"))
      return response;
    const full: object = await response.json();
    return Response.json({ ...full, scopes: [AuthOrchestrationReadScope] });
  });
  appAtomRegistry.refresh(session);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await hook.expect({ threadLoaded: true, canOperateThread: false });
});

it("tells the fork's hook that T3's own question is being answered", async () => {
  using hook = watchForkHook();
  const thread = threadWithQuestion("thread-hook-question", "Which file should change?");
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText("Which file should change?")).toBeVisible();
  await hook.expect({ answeringPendingInput: true, editingQueuedRun: false });
});

it("gives the fork's hook both drafts while a queued message is edited", async () => {
  using hook = watchForkHook();
  const history = threadWithHistory("thread-hook-queued", 1);
  const queued = {
    ...history.runs[0]!,
    id: RunId.make("thread-hook-queued-run"),
    ordinal: 2,
    userMessageId: MessageId.make("thread-hook-queued-user"),
    status: "queued" as const,
    startedAt: null,
    completedAt: null,
  };
  const thread = { ...history, runs: [...history.runs, queued] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await userEvent.click(page.getByLabelText("Edit queued message"));
  await hook.expect({
    editingQueuedRun: true,
    answeringPendingInput: false,
    composerDraftTarget: expect.stringMatching(/^queued-edit:/),
    threadDraftTarget: scopeThreadRef(ENVIRONMENT_ID, thread.id),
  });
});

it("tells the fork's hook that a draft has no thread of the server", async () => {
  using hook = watchForkHook();
  const thread = threadWithHistory("thread-hook-draft", 1);
  using _environment = installFakeEnvironment([thread]);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await act(() => app.router.navigate({ to: "/" }));
  await atDraft(app);
  await hook.expect({
    routeKind: "draft",
    serverThread: null,
    serverProjection: null,
    composerDraftTarget: app.router.state.location.pathname.replace("/draft/", ""),
  });
});

const OPEN_QUESTION: ThreadDecisionQuestion = {
  label: "Q4",
  keyWords: "cache database",
  question: "Which database should the cache use?",
  pick: "SQLite",
  reason: "nothing else needs a server",
  sourceMessageId: MessageId.make("reply"),
  askedAt: "2026-01-01T00:00:00.000Z",
  state: "open",
  answerText: null,
  answerMessageId: null,
  resolvedAt: null,
  settledByAgent: false,
  origin: "reply",
  options: null,
  context: null,
  blocks: null,
  oneWay: false,
  matchedOption: null,
  askedInRun: null,
  askedInRunReply: null,
  settledHow: null,
  staleAfter: null,
};

/** The server's snapshot of a thread with one open question, one parked item and one artifact. */
const answerDecisions = (
  threadId: ThreadId,
  pinned: ReadonlyArray<ThreadPinnedMessage> = [],
  question = OPEN_QUESTION,
) =>
  answerStreamRpc<ThreadDecisionsSnapshot>(WS_METHODS.threadDecisionsSubscribe, {
    threadId,
    questions: [question],
    decidedWithoutAsking: [],
    openCount: 1,
    parked: [
      {
        id: 7,
        kind: "prompt",
        text: "Add a doctor check",
        state: "open",
        parkedBy: "user",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        resolvedAt: null,
      },
    ],
    parkedOpenCount: 1,
    artifacts: [
      {
        id: "artifact-1",
        url: "https://claude.ai/artifact/artifact-1",
        title: "The review page",
        description: null,
        mentionedOnly: false,
        updatedAt: "2026-01-01T00:00:00.000Z",
        linkedByUser: false,
        type: null,
        notFoundAt: null,
      },
    ],
    artifactCount: 1,
    hiddenArtifacts: [],
    hiddenArtifactCount: 0,
    lastTypedMessageRead: null,
    readBackCount: 0,
    readBack: null,
    pinned,
    unreadLines: [],
  });

// Fork (Tracker): ChatView lists its notices once more where this one shows.
it("the question card stays beside the notice that the branch changed", async () => {
  // A folder of its own: the app keeps a folder's git status for a while after its last reader.
  const project = { id: ProjectId.make("project-branch-changed"), title: "branch-changed" };
  const thread: ForkFakeThread = {
    ...threadWithHistory("thread-branch-and-question", 1),
    inProject: project.id,
  };
  using _environment = installFakeEnvironment([thread], { extraProjects: [project] });
  using _decisions = answerDecisions(thread.id);
  // The thread ran on "main" (fakeEnvironment.ts).
  using _status = answerStreamRpc<VcsStatusStreamEvent>(WS_METHODS.subscribeVcsStatus, {
    _tag: "snapshot",
    local: {
      isRepo: true,
      hasPrimaryRemote: false,
      isDefaultRef: false,
      refName: "feature",
      hasWorkingTreeChanges: false,
      workingTree: { files: [], insertions: 0, deletions: 0 },
    },
    remote: null,
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const card = page.getByRole("button", { name: "Show Q4", exact: true });
  await expect.element(card).toBeVisible();
  // The notice waits for a draft.
  await act(() =>
    useComposerDraftStore.getState().setPrompt(scopeThreadRef(ENVIRONMENT_ID, thread.id), "go on"),
  );
  await expect.element(page.getByText("Branch changed from"), { timeout: 5_000 }).toBeVisible();
  await expect.element(card, { timeout: 3_000 }).toBeVisible();
});

// Fork (Tracker): a key rendered the whole chat view again, 4 ms of each on a phone, while the hook read
// the draft's text for the Tracker. The spy is called once a render of ChatView.
it("a key that closes no question leaves the chat view as it is, and one that does marks it", async () => {
  using hook = watchForkHook();
  const thread = threadWithHistory("thread-typing-renders", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  using _decisions = answerDecisions(thread.id);
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using _panel = { [Symbol.dispose]: () => useRightPanelStore.getState().close(threadRef) };
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await act(() => useRightPanelStore.getState().open(threadRef, "decisions"));
  const tracker = page.getByLabelText("Tracker view");
  await expect.element(tracker, { timeout: 5_000 }).toBeVisible();
  const bar = page.getByRole("region", { name: "Your draft" });
  /** Types, and gives how often the chat view rendered until the draft and the Tracker held it. */
  const type = async (keys: string, draft: string, shown: string | null) => {
    const before = hook.renders();
    await userEvent.keyboard(keys);
    await vi.waitFor(() =>
      expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toBe(draft),
    );
    if (shown === null) await expect.element(bar).not.toBeInTheDocument();
    else await expect.element(bar.getByText(shown)).toBeVisible();
    return hook.renders() - before;
  };
  await userEvent.click(page.getByTestId("composer-editor"));
  // The first key opens a draft, which the chat view shows elsewhere too.
  await type("a", "a", null);
  expect(await type(" plain line", "a plain line", null)).toBe(0);
  // A new line may: the composer grows, and the chat view makes room.
  const newLine = "{Shift>}{Enter}{/Shift}";
  await type(newLine, "a plain line\n", null);
  const answered = "a plain line\nQ4: SQLite";
  const summary = "1 answer + other text";
  expect(await type("Q4: SQLite", answered, summary)).toBeGreaterThan(0);
  await type(newLine, `${answered}\n`, summary);
  // `inDraft` holds an answer now, and stays the same object.
  expect(await type("and more", `${answered}\nand more`, summary)).toBe(0);
});

// Fork (Tracker, Parked, Artifacts): each tab's content, through the panel that holds every tab.
it("the right panel shows the Tracker, the parked items and the artifacts in their tabs", async () => {
  const thread = threadWithHistory("thread-fork-tabs", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  using _decisions = answerDecisions(thread.id);
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  // The panel's open state is stored per thread and outlives the app.
  using _panel = { [Symbol.dispose]: () => useRightPanelStore.getState().close(threadRef) };
  for (const [kind, content] of [
    ["decisions", page.getByLabelText("Tracker view")],
    ["parked", page.getByRole("region", { name: "Parked items" })],
    ["artifacts", page.getByRole("link", { name: /^The review page/ })],
  ] as const) {
    await act(() => useRightPanelStore.getState().open(threadRef, kind));
    await expect.element(content, { timeout: 3_000 }).toBeVisible();
  }
});

// Fork (FORK.md, "The use counter"): each panel by the owner's own press, through the whole app.
it("counts a panel the owner opens or goes back to, and none that a reload or a tab's close shows", async () => {
  const thread = threadWithHistory("thread-fork-uses", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  using _decisions = answerDecisions(thread.id);
  using uses = recordUses();
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  using _panel = {
    [Symbol.dispose]: () => useRightPanelStore.getState().closeAllSurfaces(threadRef),
  };
  const tab = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  {
    await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
    await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
    await userEvent.keyboard("{Shift}");
    expect(uses.counted()).toEqual({});

    await page.getByRole("button", { name: "Toggle right panel" }).click();
    const empty = page.getByLabelText("Open a surface");
    await empty.getByRole("button", { name: /^Tracker/ }).click();
    await expect.element(page.getByLabelText("Tracker view")).toBeVisible();
    await vi.waitFor(() => expect(uses.counted()).toEqual({ "tracker-open": 1 }));
    await page.getByRole("button", { name: "Add panel surface" }).click();
    await page.getByRole("menuitem", { name: /^Parked/ }).click();
    await vi.waitFor(() => expect(uses.counted()).toEqual({ "tracker-open": 1, "parked-open": 1 }));
    await page.getByRole("button", { name: "Add panel surface" }).click();
    await page.getByRole("menuitem", { name: /^Artifacts/ }).click();
    const each = { "tracker-open": 1, "parked-open": 1, "artifacts-open": 1 };
    await vi.waitFor(() => expect(uses.counted()).toEqual(each));

    // Closing the tab in front shows its neighbour.
    await act(() => useRightPanelStore.getState().closeSurface(threadRef, "artifacts"));
    await expect.element(page.getByRole("region", { name: "Parked items" })).toBeVisible();
    expect(uses.counted()).toEqual(each);
    // What an agent shows is not the owner's look.
    await act(() => useRightPanelStore.getState().revealSurface(threadRef, "decisions"));
    await expect.element(page.getByLabelText("Tracker view")).toBeVisible();
    expect(uses.counted()).toEqual(each);
    await tab(/^Parked/).click();
    await vi.waitFor(() => expect(uses.counted()).toEqual({ ...each, "parked-open": 2 }));
    await tab("Tracker").click();
    const last = { ...each, "parked-open": 2, "tracker-open": 2 };
    await vi.waitFor(() => expect(uses.counted()).toEqual(last));
    // The tab already in front: nothing new to see.
    await tab("Tracker").click();
    expect(uses.counted()).toEqual(last);
  }
  // The panel is stored open on the Tracker: the next start shows it by itself.
  const before = uses.counted();
  await using _again = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByLabelText("Tracker view")).toBeVisible();
  await userEvent.keyboard("{Shift}");
  expect(uses.counted()).toEqual(before);
});

/** Fork (Own messages): the thread with only the `own` questions the owner's, and `long` answers past the window. */
const ownAmong = (
  thread: ReturnType<typeof threadWithHistory>,
  own: ReadonlyArray<number>,
  long: ReadonlyArray<number>,
): ForkFakeThread => ({
  ...thread,
  items: thread.items.map((item, at) => {
    if (item.type === "assistant_message" && long.includes((at - 1) / 2)) {
      const parts = Array.from({ length: 60 }, (_, part) => `Part ${part} of ${(at - 1) / 2}.`);
      return { ...item, text: parts.join("\n\n") };
    }
    return item.type !== "user_message" || own.includes(at / 2)
      ? item
      : {
          ...item,
          createdBy: "agent",
          creationSource: "mcp",
          senderThreadId: ThreadId.make("thread-sender"),
        };
  }),
});
const timelineList = () => document.querySelector(".messages-timeline-scroll")!;
/** How far below the chat's top the message or paragraph that ends in `text` begins. */
const topOf = (text: string) => {
  const found = [...document.querySelectorAll("[data-user-message-bubble], p")].find((one) =>
    one.textContent?.endsWith(text),
  );
  return (
    (found?.getBoundingClientRect().top ?? Infinity) - timelineList().getBoundingClientRect().top
  );
};
/** Waits until it stands there, and still: a step that glides is not there yet. */
const atTop = (text: string) => {
  let before = Infinity;
  return vi.waitFor(() => {
    const from = topOf(text);
    const moved = from !== before;
    before = from;
    expect(from, text).toBeGreaterThanOrEqual(0);
    // The row that says older ones load stands above the first.
    expect(from, text).toBeLessThan(100);
    expect(moved, `${text} still moves`).toBe(false);
  });
};

// Fork (Own messages): of 60 questions three are the owner's, and both older pages end inside a long answer.
it("the up arrow goes on past what is loaded, to the owner's messages in older pages", async () => {
  const base = threadWithHistory("thread-own-above", 60);
  // Two of the long answers are the first thing loaded.
  const thread = ownAmong(base, [3, 50, 59], [19, 39, 50]);
  await using stack = new AsyncDisposableStack();
  stack.use(injectAppCss());
  stack.use(installFakeEnvironment([thread]));
  let release = () => {};
  const ready = () => new Promise<void>((resolve) => void (release = resolve));
  const served = stack.use(servePaged([thread], 41, { size: 40, ready }));
  stack.use(await emulateDevice(DESKTOP, { touch: false }));
  stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  const up = page.getByRole("button", { name: "Previous turn" });
  const down = page.getByRole("button", { name: "Next turn" });
  const pageAbove = async (arrives: () => void) => {
    const before = timelineList().scrollHeight;
    arrives();
    await vi.waitFor(() => expect(timelineList().scrollHeight).toBeGreaterThan(before + 2_000));
  };
  await expect.element(page.getByText(`Answer 59 for ${thread.id}.`)).toBeVisible();

  await up.click();
  await atTop(": question 50");
  // Inside its answer a step goes back to its start, not past it.
  await act(() => timelineList().scrollBy(0, 900));
  await up.click();
  await atTop(": question 50");
  expect(served.pages).toEqual([]);

  // None of theirs above is loaded: the top of the loaded part, which asks for the page.
  const arrow = up.element();
  arrow.focus();
  const changes: MutationRecord[] = [];
  const turnedOff = new MutationObserver((records) => void changes.push(...records));
  turnedOff.observe(arrow, { attributeFilter: ["disabled"] });
  stack.defer(() => turnedOff.disconnect());
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(served.pages).toHaveLength(1));
  await atTop("Part 0 of 39.");
  // No message of anyone's is in view or above, and both arrows work.
  expect(arrow).toBeEnabled();
  expect(down.element()).toBeEnabled();
  // While it loads a press stays there, and a step down is not carried off as it arrives.
  await userEvent.keyboard("{Enter}");
  await atTop("Part 0 of 39.");
  await down.click();
  await pageAbove(release);
  await atTop(": question 50");

  // The page held none of theirs: the top again, and the next one.
  arrow.focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(served.pages).toHaveLength(2));
  await atTop("Part 0 of 19.");
  await pageAbove(release);
  await atTop("Part 0 of 19.");
  await userEvent.keyboard("{Enter}");
  await atTop(": question 3");
  expect(changes, "the arrow was never off on the way").toHaveLength(0);
  expect(document.activeElement).toBe(arrow);
  await userEvent.keyboard("{Enter}");
  await atTop(": question 0");
  await expect.element(up).toBeDisabled();
});

// Fork (Own messages): the answer to 5, another agent's, is longer than the window; 6 is the owner's.
it("the down arrow goes first to a message of the owner's that has only come into view", async () => {
  const thread = ownAmong(threadWithHistory("thread-own-peeks", 30), [2, 6, 11], [5]);
  await using stack = new AsyncDisposableStack();
  stack.use(injectAppCss());
  stack.use(installFakeEnvironment([thread]));
  stack.use(await emulateDevice(DESKTOP, { touch: false }));
  stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  const up = page.getByRole("button", { name: "Previous turn" });
  const down = page.getByRole("button", { name: "Next turn" });
  await expect.element(page.getByText(`Answer 29 for ${thread.id}.`)).toBeVisible();
  await up.click();
  await atTop(": question 11");
  await up.click();
  await atTop(": question 6");
  for (const showing of [10, 300]) {
    // Rows measured on the way move it, so it is put there until it stays.
    await vi.waitFor(async () => {
      const off = topOf(": question 6") - (timelineList().clientHeight - showing);
      if (Math.abs(off) > 1) await act(() => timelineList().scrollBy(0, off));
      expect(Math.abs(off), `${showing} px of it in view`).toBeLessThanOrEqual(1);
    });
    await down.click();
    await atTop(": question 6");
  }
  await down.click();
  await atTop(": question 11");
});
