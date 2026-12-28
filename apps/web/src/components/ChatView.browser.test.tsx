import { recordServerClock } from "@t3tools/client-runtime/clock";
import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { CatchUpError, CatchUpReading, type CatchUpSendInput } from "@t3tools/contracts/catchUp";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  decodeComposerContextFragment,
} from "@t3tools/shared/composerContextClipboard";
import {
  HTML_RENDER_SELECTION_SCRIPT,
  injectHtmlRenderBootstrap,
} from "@t3tools/shared/htmlRender";
import {
  compileResolvedKeybindingsConfig,
  DEFAULT_RESOLVED_KEYBINDINGS,
} from "@t3tools/shared/keybindings";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import "~/components/catchUp/CatchUpPage";
import { deriveTimelineWorking } from "~/components/ChatView.logic";
import { startMainAppLocationTracking } from "~/components/sidebar/mainAppLocation";
import { environmentCatalog } from "~/connection/catalog";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { serverEnvironment } from "~/state/server";
import { environmentThreadDetails } from "~/state/threads";
import {
  composerTargetKey,
  composerFileNeedsReattach,
  DraftId,
  readComposerDraftPrompt,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { buildMessageContext } from "~/lib/composerContextRecords";
import {
  forgetVoiceRecording,
  readVoiceRecording,
  saveVoiceRecording,
} from "~/lib/voiceRecordingStore";
import { chatThreadOf } from "~/pushAlerts/phoneAlerts.logic";
import { focusRaisesKeyboardQuery } from "~/lib/focusKeyboard";
import { isRightPanelOpen, useRightPanelStore } from "~/rightPanelStore";
import { UNDO_MS, usePressedActions } from "~/components/catchUp/pressedActions";
import { pendingDraftWork } from "~/components/chat/pendingDraftWork";
import { usePinnedJumpStore } from "~/components/chat/pinnedJumpStore";
import {
  addPreparingComposerImages,
  removePreparingComposerImages,
} from "~/components/chat/preparingComposerImages";
import { buildAskAboutPullRequestHandoff } from "~/components/pullRequest/pullRequestDetail.logic";
import { writeHandoffToComposer } from "~/components/pullRequest/usePullRequestActions";
import { openThreadPopout, threadPopoutWindow } from "~/threadPopoutStore";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  answerStreamRpc,
  dispatchedCommands,
  installFakeEnvironment,
  pushThreadEvent,
  rejectPendingCommand,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { __resetLaunchThreadForTests, endLaunch } from "~/lastShownThread";
import { openApp } from "../../test/openApp";
import { trackPendingWorkspaceDefault } from "~/lib/draftWorkspaceDefaults";
import {
  DESKTOP,
  emulateDevice,
  emulateInstalledApp,
  emulateIpad,
  emulateMouseBesideTouch,
  IPAD_PORTRAIT,
  isShown,
  PHONE,
  swipe,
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

/** Holds every call to `method` until `release`, then ends it with `end`, until disposed. */
class LaunchRefused extends Schema.TaggedError<LaunchRefused>()("LaunchRefused", {}) {}

function holdRpc<Input>(method: string, end: Effect.Effect<never, Error>) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: Input[] = [];
  const answer = answerRpc(method, (input: Input) => {
    calls.push(input);
    return Effect.promise(() => held).pipe(Effect.andThen(end));
  });
  return { calls, release, [Symbol.dispose]: () => answer[Symbol.dispose]() };
}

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

it("a new draft does not load its reserved thread before the server lists it", async () => {
  using _environment = installFakeEnvironment([]);
  using fetchSpy = vi.spyOn(globalThis, "fetch");
  const draftId = DraftId.make("draft-27443");
  const threadId = ThreadId.make("thread-27443");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, { threadId });

  await using _app = await openApp(`/draft/${draftId}`);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  // The shell snapshot has arrived once the sidebar lists the project, so the connection is up.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  const threadRequests = fetchSpy.mock.calls
    .map(([input]) => String(input instanceof Request ? input.url : input))
    .filter((url) => url.includes(`/api/orchestration/threads/${threadId}/`));
  // A 404 here marks the thread deleted, and the view never loads it once the send creates it.
  expect(threadRequests).toEqual([]);
});

function hostClockAhead(aheadMs: number): Disposable {
  recordServerClock(ENVIRONMENT_ID, {
    serverTimeMs: aheadMs,
    requestedAtMs: 0,
    receivedAtMs: 0,
  });
  return {
    [Symbol.dispose]: () =>
      recordServerClock(ENVIRONMENT_ID, {
        serverTimeMs: undefined,
        requestedAtMs: 0,
        receivedAtMs: 0,
      }),
  };
}

it("a first New worktree send reaches launch while Git status is pending", async () => {
  using _environment = installFakeEnvironment([]);
  using _refs = answerRpc(WS_METHODS.vcsListRefs, () =>
    Effect.succeed({
      refs: [],
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 0,
    }),
  );
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  using launch = holdRpc<OrchestrationV2ThreadLaunchInput>(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    Effect.fail(new LaunchRefused()),
  );
  const draftId = DraftId.make("draft-git-status-pending");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-git-status-pending"),
      envMode: "worktree",
      workspaceExplicit: true,
    });
  await using _app = await openApp(`/draft/${draftId}`);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  using _hostClock = hostClockAhead(120_000);
  await userEvent.click(editor);
  await insertText("Start without waiting for status");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launch.calls).toHaveLength(1));
  expect(launch.calls[0]?.workspaceStrategy).toEqual({ type: "worktree" });
  const projectCheck = page.getByText("Check project and base branch", { exact: true }).first();
  await expect.element(projectCheck).toBeVisible();
  const setup = page.getByRole("region", { name: "Worktree setup" });
  await expect.element(setup.getByText("Check out files")).toBeVisible();
  await expect.element(setup.getByText("Start agent")).toBeVisible();
  await expect.element(setup.getByText(/^\d\.\ds$/).first()).toBeVisible();
  await userEvent.click(setup.getByRole("button", { name: "Details" }));
  await expect.element(setup.getByText("Project", { exact: true })).toBeVisible();
  launch.release();
  await expect.element(projectCheck).not.toBeInTheDocument();
  await expect.element(editor).toHaveTextContent("Start without waiting for status");
});

it("reports a first send that stopped because the user left, and keeps the draft", async () => {
  using _environment = installFakeEnvironment([]);
  const workspace = Promise.withResolvers<{
    envMode: "local" | "worktree";
    startFromOrigin: boolean;
  }>();
  // A worktree launch waits for the project's layout commands.
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  const draftId = DraftId.make("draft-leave-after-send");
  const projectRef = scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID);
  const other = threadWithHistory("leave-after-send-other", 1);
  useComposerDraftStore.getState().setProjectDraftThreadId(projectRef, draftId, {
    threadId: ThreadId.make("thread-leave-after-send"),
    envMode: "local",
  });
  using _refs = answerRpc(WS_METHODS.vcsListRefs, () =>
    Effect.succeed({
      refs: [],
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 0,
    }),
  );
  const launch = vi.fn(() => Effect.never);
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, launch);
  await using app = await openApp(`/draft/${draftId}`);
  trackPendingWorkspaceDefault(
    draftId,
    projectRef,
    { envMode: "local", startFromOrigin: false },
    workspace.promise,
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await userEvent.click(editor);
  await insertText("send after leaving");
  await userEvent.keyboard("{Enter}");
  await app.router.navigate({ to: `/${ENVIRONMENT_ID}/${other.id}` });
  await vi.waitFor(() =>
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${other.id}`),
  );
  workspace.resolve({ envMode: "worktree", startFromOrigin: false });
  await expect.element(page.getByText("Message not sent")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Open draft", exact: true }));
  await expect.element(editor).toHaveTextContent("send after leaving");
  expect(launch).not.toHaveBeenCalled();

  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
  await expect.element(page.getByText("Message not sent")).not.toBeInTheDocument();
});

it("a waiting send follows Auto balance to another machine, but not a project switch", async () => {
  const other = EnvironmentId.make("environment-render-other");
  using _environment = installFakeEnvironment([], {
    extraProjects: [{ id: ProjectId.make("project-docs"), title: "docs" }],
    repositoryIdentity: {
      canonicalKey: "github.com/render/render",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "https://github.com/render/render",
      },
    },
  });
  let busy = other;
  let reading: Promise<unknown> = Promise.resolve();
  using _resources = answerRpc(WS_METHODS.serverGetHostResources, (_input, environmentId) =>
    Effect.promise(() => reading).pipe(
      Effect.as({
        sampledAt: 0,
        cpuUtilization: environmentId === busy ? 0.9 : 0.1,
        cpuCount: 8,
        availableMemoryBytes: 8_000,
        totalMemoryBytes: 16_000,
      }),
    ),
  );
  const launchedOn: EnvironmentId[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (_input, environmentId) => {
    launchedOn.push(environmentId);
    return Effect.never;
  });
  const draftId = DraftId.make("draft-auto-moves");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-auto-moves"),
      envMode: "local",
      workspaceExplicit: true,
    });
  await using cleanup = new AsyncDisposableStack();
  cleanup.defer(async () => {
    await runAtomCommand(appAtomRegistry, environmentCatalog.remove, other);
  });
  await using app = await openApp(`/draft/${draftId}`);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    loadBalancingEnabled: true,
  });
  const connectionId = "bearer:other";
  await runAtomCommand(
    appAtomRegistry,
    environmentCatalog.register,
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget({ environmentId: other, label: "Other", connectionId }),
      profile: new BearerConnectionProfile({
        connectionId,
        environmentId: other,
        label: "Other",
        httpBaseUrl: "http://other.test",
        wsBaseUrl: "ws://other.test",
      }),
      credential: new BearerConnectionCredential({ token: "token" }),
    }),
  );
  const draft = () => useComposerDraftStore.getState().getDraftSession(draftId);
  await vi.waitFor(() => expect(draft()?.loadBalancedEnvironmentId).toBe(ENVIRONMENT_ID));
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await insertText("run where there is room");
  busy = ENVIRONMENT_ID;
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launchedOn).toEqual([other]));
  expect(page.getByText("Message not sent").query()).toBeNull();

  using _files = answerRpc(WS_METHODS.projectsReadFile, () =>
    Effect.succeed({
      relativePath: "t3.json",
      contents: "",
      byteLength: 0,
      truncated: false,
      exists: false,
    }),
  );
  const projectRef = scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID);
  const store = useComposerDraftStore.getState();
  const changedNotice = page.getByText(/^Draft changed while preparing this message/);
  for (const wait of ["pick", "base"] as const) {
    const switched = DraftId.make(`draft-project-switch-${wait}`);
    const loaded = Promise.withResolvers<void>();
    store.setProjectDraftThreadId(projectRef, switched, {
      threadId: ThreadId.make(`thread-project-switch-${wait}`),
      envMode: "worktree",
      workspaceExplicit: true,
      environmentSelection: "auto",
      loadBalancedEnvironmentId: ENVIRONMENT_ID,
    });
    // A model picked by hand moves along, so the switch itself is no edit.
    store.setModelSelection(
      switched,
      { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
      { explicit: true },
    );
    const listRefs = vi.fn((_input: never, _environmentId: EnvironmentId) =>
      Effect.promise(() => loaded.promise).pipe(Effect.as({ refs: [] })),
    );
    using _refs = answerRpc(WS_METHODS.vcsListRefs, listRefs);
    if (wait === "pick") reading = loaded.promise;
    await app.router.navigate({ to: "/draft/$draftId", params: { draftId: switched } });
    await expect.element(editor).toHaveTextContent("");
    await userEvent.click(editor);
    await insertText("start in the right place");
    await userEvent.keyboard("{Enter}");
    if (wait === "base")
      await vi.waitFor(() => expect(listRefs).toHaveBeenCalledWith(expect.anything(), other));
    await userEvent.click(page.getByRole("combobox", { name: "render" }));
    await userEvent.click(page.getByRole("option", { name: /docs\s*On / }));
    await vi.waitFor(() => expect(store.getDraftSession(switched)?.environmentId).toBe(other));
    loaded.resolve();
    // The message was meant for the first project, so nothing may start in the picked one.
    await expect.element(changedNotice).toBeVisible();
    expect(launchedOn).toEqual([other]);
  }
});

it.each(["image only", "text with an image"] as const)(
  "a failed first send (%s) keeps the new draft and lets the user copy any failed message text",
  async (kind) => {
    using _environment = installFakeEnvironment([]);
    const slug = kind.replaceAll(" ", "-");
    const draftId = DraftId.make(`draft-${slug}-refused`);
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
        threadId: ThreadId.make(`thread-${slug}-refused`),
      });
    // A refusal fails at once; an interrupted launch would wait for a reconnect and be resent.
    using launch = holdRpc(
      ORCHESTRATION_V2_WS_METHODS.launchThread,
      Effect.fail(new LaunchRefused()),
    );
    await using _app = await openApp(`/draft/${draftId}`);
    using _uploads = acceptAttachmentUploads();
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    // The send needs the project, which arrives with the shell snapshot.
    await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

    // Each case starts blank, so the pasted image sits beside the text rather than inline.
    expect(editor.element().textContent).toBe("");
    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
    if (kind === "text with an image") await insertText("Describe this");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(launch.calls).toHaveLength(1));
    await userEvent.keyboard("next draft");
    await expect.element(editor).toHaveTextContent("next draft");
    launch.release();

    await expect.element(page.getByText("Message not sent")).toBeVisible();
    await expect.element(editor).toHaveTextContent("next draft");
    if (kind === "image only") {
      // With no text there is nothing to copy.
      expect(page.getByText("Copy message", { exact: true }).query()).toBeNull();
      return;
    }

    const copied = new DataTransfer();
    using _copyText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockImplementation(async (text) => {
        copied.setData("text/plain", text);
      });
    using _copy = vi.spyOn(navigator.clipboard, "write").mockImplementation(async (items) => {
      for (const item of items) {
        for (const type of item.types) {
          const blob = await item.getType(type);
          if (type.startsWith("image/")) copied.items.add(new File([blob], "shot.png", { type }));
          else copied.setData(type, await blob.text());
        }
      }
    });
    await page.getByRole("button", { name: "Copy message", exact: true }).click();
    await vi.waitFor(() => expect(copied.getData("text/plain")).toContain("Describe this"));
    await editor.click();
    await act(() =>
      editor
        .element()
        .dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: copied, bubbles: true, cancelable: true }),
        ),
    );
    expect(editor.element().textContent).toContain("Describe this");
    await vi.waitFor(() =>
      expect(page.getByRole("img", { name: "shot.png" }).elements()).toHaveLength(1),
    );
  },
);

it.each(["new", "existing"] as const)(
  "Enter while an image compresses shows a cancellable banner, cancels on edit or Esc, and still sends after leaving a %s thread",
  async (kind) => {
    const thread = threadWithHistory(`upload-wait-${kind}`, 1);
    const other = threadWithHistory(`upload-wait-other-${kind}`, 1);
    using _environment = installFakeEnvironment(kind === "existing" ? [thread, other] : [other], {
      acceptCommands: true,
    });
    const draftId = DraftId.make(`draft-upload-wait-${kind}`);
    if (kind === "new") {
      useComposerDraftStore
        .getState()
        .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
          threadId: thread.id,
        });
    }
    using launch = holdRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, Effect.interrupt);
    await using app = await openApp(
      kind === "new" ? `/draft/${draftId}` : `/${ENVIRONMENT_ID}/${thread.id}`,
    );
    const compressed = Promise.withResolvers<void>();
    compression.gate = compressed.promise;
    using _compression = { [Symbol.dispose]: () => (compression.gate = null) };
    using _uploads = acceptAttachmentUploads();
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );

    // Enter arms the send and shows the banner plus a disabled spinner button.
    await userEvent.keyboard("check image{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    const waitingButton = page.getByRole("button", { name: "Sending when ready", exact: true });
    await expect.element(waitingButton).toBeDisabled();
    await expect.element(waitingButton).toHaveAttribute("aria-busy", "true");

    // Typing disarms the queued send and keeps the edit.
    await userEvent.keyboard(" now");
    await expect.element(page.getByText("Sending once image is ready")).not.toBeInTheDocument();
    await expect.element(editor).toHaveTextContent("check image now");

    // Enter arms again; Esc cancels cleanly.
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText("Sending once image is ready")).not.toBeInTheDocument();

    // Enter arms again; leaving the thread still sends once the image is ready.
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    await app.router.navigate({ to: `/${ENVIRONMENT_ID}/${other.id}` });
    await expect.element(page.getByText(`Answer 0 for upload-wait-other-${kind}.`)).toBeVisible();

    compressed.resolve();
    await vi.waitFor(() => {
      if (kind === "new") {
        expect(launch.calls).toHaveLength(1);
      } else {
        expect(dispatchedCommands()).toContainEqual(
          expect.objectContaining({
            type: "message.dispatch",
            threadId: thread.id,
            attachments: [expect.objectContaining({ type: "image", id: "upload-1" })],
          }),
        );
      }
    });
    launch.release();
  },
);

it("a file picked after the phone composer collapses still attaches", async () => {
  const thread = threadWithHistory("thread-40993", 1);
  using _environment = installFakeEnvironment([thread]);
  await page.viewport(390, 844);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _uploads = acceptAttachmentUploads();
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await userEvent.click(editor);
  await expect.element(page.getByRole("button", { name: "Attach files" })).toBeVisible();
  const input = document.querySelector<HTMLInputElement>(
    'form[data-chat-composer-form] input[type="file"]',
  );
  expect(input).not.toBeNull();

  // Opening the native picker blurs the editor, which collapses the phone composer.
  (editor.element() as HTMLElement).blur();
  await expect.element(page.getByRole("button", { name: "Attach files" })).not.toBeInTheDocument();
  const files = new DataTransfer();
  files.items.add(new File([PNG], "picked.png", { type: "image/png" }));
  input!.files = files.files;
  input!.dispatchEvent(new Event("change", { bubbles: true }));

  await expect.element(page.getByRole("img", { name: "picked.png" })).toBeVisible();
});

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
  stack.use(installFakeEnvironment([thread, other], { acceptCommands: true, takesFiles }));
  stack.use(injectAppCss());
  stack.use(await emulateDevice(device, { touch }));
  const app = stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  stack.use(acceptAttachmentUploads());
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByTestId("composer-editor");
  const closed = page.getByRole("button", { name: "Expand composer" });
  if (open) await userEvent.click(closed);
  return {
    app,
    other,
    editor,
    closed,
    draftKey: composerTargetKey(scopeThreadRef(ENVIRONMENT_ID, thread.id)),
    pasteButton: page.getByRole("button", { name: "Paste", exact: true }),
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

it.each([
  ["open", true],
  ["closed", false],
] as const)("Paste attaches the clipboard's picture (composer %s)", async (state, open) => {
  await using view = await openPhoneComposer(`thread-paste-${state}`, { open });
  await using _access = await clipboardAccess("granted");
  window.focus();
  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": new Blob([PNG], { type: "image/png" }) }),
  ]);
  await view.pasteButton.click();
  await expect.element(view.picture).toBeVisible();
});

it("Paste puts the clipboard's text at the caret and keeps the keyboard", async () => {
  await using view = await openPhoneComposer("thread-paste-text");
  await using _access = await clipboardAccess("granted");
  await insertText("before after");
  for (let i = 0; i < "after".length; i++) await userEvent.keyboard("{ArrowLeft}");
  await navigator.clipboard.writeText("pasted ");
  await view.pasteButton.click();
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
  await view.pasteButton.click();
  await expect.element(view.editor).toHaveTextContent("look at this pasted");
  await compose(" and");
  await insertText(" and that");
  await expect.element(view.editor).toHaveTextContent("look at this pasted and that");
  await expect.element(view.pasteButton).toBeVisible();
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
  await view.pasteButton.click();
  await expect.element(view.editor).toHaveTextContent("pasted");
  await expect.element(view.editor).not.toHaveFocus();
});

it("Paste takes a clipboard that holds only formatted text", async () => {
  await using view = await openPhoneComposer("thread-paste-html");
  await using _access = await clipboardAccess("granted");
  await navigator.clipboard.write([new ClipboardItem({ "text/html": "<b>bold</b> words" })]);
  await view.pasteButton.click();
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
  await view.pasteButton.click();
  await expect.element(view.closed).toHaveTextContent("see [the docs](https://example.com/docs)");
});

it("a message sent while Paste still reads is stopped, not sent without the picture", async () => {
  await using view = await openPhoneComposer("thread-paste-send");
  await insertText("Look at this");
  using _read = vi
    .spyOn(navigator.clipboard, "read")
    .mockImplementation(() => Promise.withResolvers<ClipboardItems>().promise);
  await view.pasteButton.click();
  await page.getByRole("button", { name: "Submit message" }).click();
  await expect.element(page.getByText(/^Still bringing attached context/)).toBeVisible();
  await expect.element(view.editor).toHaveTextContent("Look at this");
});

it("Paste folds a long text into a file, as an ordinary paste does", async () => {
  await using view = await openPhoneComposer("thread-paste-long");
  await using _access = await clipboardAccess("granted");
  await navigator.clipboard.writeText("a long line of a log\n".repeat(2_000));
  await view.pasteButton.click();
  await expect.element(page.getByRole("button", { name: /pasted-text\.txt/ })).toBeVisible();
  expect(view.editor.element().textContent).not.toContain("a long line");
});

it("Paste says so when the clipboard is empty, and when it may not be read", async () => {
  await using view = await openPhoneComposer("thread-paste-nothing");
  {
    await using _access = await clipboardAccess("granted");
    await navigator.clipboard.writeText("");
    await view.pasteButton.click();
    await expect.element(page.getByText(/^Nothing to paste\./)).toBeVisible();
  }
  await using _access = await clipboardAccess("denied");
  await view.pasteButton.click();
  await expect.element(page.getByText(/did not let Tundra read the clipboard/)).toBeVisible();
  await expect.element(view.picture).not.toBeInTheDocument();
});

it("Paste calls a clipboard that holds an empty text empty, as another browser may give it", async () => {
  await using view = await openPhoneComposer("thread-paste-empty-text");
  using _read = vi
    .spyOn(navigator.clipboard, "read")
    .mockResolvedValue([new ClipboardItem({ "text/plain": "" })]);
  await view.pasteButton.click();
  await expect.element(page.getByText(/^Nothing to paste\./)).toBeVisible();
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
    const untaken = page.getByText(/^Nothing was pasted\./);
    await expect.element(then === "same chat" ? view.picture : untaken).toBeVisible();
    if (then === "same chat") expect(untaken.query()).toBeNull();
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
  await view.pasteButton.click();
  await insertText("Look at this");
  await page.getByRole("button", { name: "Submit message" }).click();
  await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
  await navigator.clipboard.writeText("");
  for (const [setting, line] of [
    ["granted", /^Nothing to paste\./],
    ["denied", /did not let Tundra read the clipboard/],
  ] as const) {
    await using _reading = await clipboardAccess(setting);
    await view.pasteButton.click();
    await expect.element(page.getByText(line)).toBeVisible();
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
  await page.getByRole("button", { name: "Paste", exact: true }).click();
  await expect.element(page.getByText(/^Nothing was pasted\./)).toBeVisible();
  await expect.element(editor).not.toHaveTextContent("pasted");
});

it("there is no Paste button where the server takes no files", async () => {
  await using view = await openPhoneComposer("thread-paste-no-files", {
    open: false,
    takesFiles: false,
  });
  await expect.element(view.closed).toBeVisible();
  expect(view.pasteButton.query()).toBeNull();
  await userEvent.click(view.closed);
  await expect.element(page.getByRole("button", { name: "Submit message" })).toBeVisible();
  expect(view.pasteButton.query()).toBeNull();
});

it("there is no Paste button with a mouse, nor where the browser cannot read the clipboard", async () => {
  {
    await using view = await openPhoneComposer("thread-paste-mouse", { touch: false });
    await expect.element(page.getByRole("button", { name: "Attach files" })).toBeVisible();
    expect(view.pasteButton.query()).toBeNull();
  }
  using _clipboard = vi
    .spyOn(Navigator.prototype, "clipboard", "get")
    .mockReturnValue({} as Clipboard);
  await using view = await openPhoneComposer("thread-paste-unread");
  expect(view.pasteButton.query()).toBeNull();
});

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

it.each([
  ["open", true],
  ["closed", false],
] as const)(
  "on Android a picture button takes Paste's place and attaches the picture picked (composer %s)",
  async (state, open) => {
    using _android = reportAndroid();
    await using view = await openPhoneComposer(`thread-picture-${state}`, { open });
    using picker = holdFilePicker();
    const button = page.getByRole("button", { name: "Add a picture" });
    await expect.element(button).toBeVisible();
    expect(view.pasteButton.query()).toBeNull();
    const { width, height } = button.element().getBoundingClientRect();
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);

    await button.click();
    expect(picker.asked).toHaveLength(1);
    const input = picker.asked[0]!;
    // Pictures only opens Android's picture picker; one picture makes a single tap enough there.
    expect([input.accept, input.multiple]).toEqual(["image/*", false]);

    // The picker blurs the editor, which closes the phone's composer.
    await view.closeByBlur();
    const files = new DataTransfer();
    files.items.add(new File([PNG], "image.png", { type: "image/png" }));
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await expect.element(view.picture).toBeVisible();
  },
);

it("on Android the paperclip still takes any file, and several", async () => {
  using _android = reportAndroid();
  await using _view = await openPhoneComposer("thread-picture-paperclip");
  using picker = holdFilePicker();
  await page.getByRole("button", { name: "Attach files" }).click();
  expect(picker.asked.map((input) => [input.accept, input.multiple])).toEqual([["", true]]);
});

it("on Android the picture button needs no clipboard, which a page on plain HTTP lacks", async () => {
  using _android = reportAndroid();
  using _clipboard = vi
    .spyOn(Navigator.prototype, "clipboard", "get")
    .mockReturnValue({} as Clipboard);
  await using _view = await openPhoneComposer("thread-picture-no-clipboard");
  await expect.element(page.getByRole("button", { name: "Add a picture" })).toBeVisible();
});

it("on Android there is no picture button with a mouse, nor where the server takes no files", async () => {
  using _android = reportAndroid();
  const button = page.getByRole("button", { name: "Add a picture" });
  {
    await using _view = await openPhoneComposer("thread-picture-mouse", { touch: false });
    await expect.element(page.getByRole("button", { name: "Attach files" })).toBeVisible();
    expect(button.query()).toBeNull();
  }
  await using view = await openPhoneComposer("thread-picture-no-files", {
    open: false,
    takesFiles: false,
  });
  await expect.element(view.closed).toBeVisible();
  expect(button.query()).toBeNull();
});

it("a stashed prompt ending in a file chip restores with the chip", async () => {
  using _environment = installFakeEnvironment([]);
  const draftId = DraftId.make("draft-28338");
  const drafts = useComposerDraftStore.getState();
  drafts.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
    threadId: ThreadId.make("thread-28338"),
  });
  drafts.setPrompt(draftId, "Check [package.json](package.json) ");
  await using _app = await openApp(`/draft/${draftId}`);
  const chip = page.getByRole("button", { name: "Preview package.json" });
  await expect.element(chip).toBeVisible();
  // The stash shortcut is a no-op until the shell snapshot lists the project.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");
  await expect.element(chip).not.toBeInTheDocument();
  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");

  await vi.waitFor(() => expect(editor.element().textContent).toContain("Check"));
  expect(editor.element().textContent).not.toContain("[package.json](package.json)");
  await expect.element(chip).toBeVisible();
});

// regression: #52584 "Ask a question" left the caret before the pull request chip, so `/` opened no menu
it("a draft opened with a pull request chip starts with the caret after the chip", async () => {
  using _environment = installFakeEnvironment([]);
  // Fork (Catch up): / opens a draft once the page load's launch is over.
  endLaunch();
  await using app = await openApp("/");
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  // Mirrors "Ask a question": open a new draft, then write the handoff once navigation resolves.
  const draftId = DraftId.make("draft-52584");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-52584"),
    });
  await act(async () => {
    await app.router.navigate({ to: "/draft/$draftId", params: { draftId } });
    writeHandoffToComposer(
      draftId,
      buildAskAboutPullRequestHandoff({
        number: 7,
        title: "Change README",
        url: "https://github.com/acme/widgets/pull/7",
        headBranch: "feature",
        baseBranch: "main",
        state: "open",
        isDraft: false,
      }),
    );
  });
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor.getByRole("button", { name: /#7/ })).toBeVisible();
  await expect.element(editor).toHaveFocus();

  await insertText("/");
  // Typed text belongs after the chip; before it, `/` touches the chip's link and reads as a path.
  await vi.waitFor(() => expect(editor.element().textContent?.trimEnd().endsWith("/")).toBe(true));
});

it("a message sends in browsers without Promise.withResolvers, such as Safari before 17.4", async () => {
  const thread = threadWithHistory("send-old-safari", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await insertText("Hi?");

  const withResolvers = Object.getOwnPropertyDescriptor(Promise, "withResolvers")!;
  using _oldSafari = {
    [Symbol.dispose]: () => Object.defineProperty(Promise, "withResolvers", withResolvers),
  };
  Reflect.deleteProperty(Promise, "withResolvers");
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );
  await expect.element(editor).not.toHaveTextContent("Hi?");
});

it("a rejected send leaves the timeline when a new draft was typed meanwhile", async () => {
  const thread = threadWithHistory("rejected-send", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("Failed prompt{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );
  await expect.element(page.getByText("Failed prompt")).toBeVisible();
  await userEvent.keyboard("Next draft");

  await rejectPendingCommand("Attachment 'sample.png' cannot be sent.");

  await expect.element(page.getByText("Attachment 'sample.png' cannot be sent.")).toBeVisible();
  await expect.element(page.getByText("Failed prompt")).not.toBeInTheDocument();
  expect(editor.element().textContent).toContain("Next draft");
});

it("a send leaves a queued message alone that was opened for an edit before it ended", async () => {
  const history = threadWithHistory("rejected-send-edit", 1);
  const queuedRun = {
    ...history.runs[0]!,
    id: RunId.make("queued-run"),
    ordinal: 2,
    userMessageId: MessageId.make("queued-user"),
    status: "queued" as const,
    startedAt: null,
    completedAt: null,
  };
  const thread = { ...history, runs: [...history.runs, queuedRun] };
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("Failed prompt");
  // The send waits for this image, so it clears its draft after the edit opened.
  const image = { id: "image", name: "shot.png", file: new File([PNG], "shot.png"), hidden: false };
  const draftKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  addPreparingComposerImages(draftKey, [image]);
  await userEvent.keyboard("{Enter}");
  await userEvent.click(page.getByLabelText("Edit queued message"));
  // The placeholder of a queued run whose message is not loaded.
  await expect.element(editor).toHaveTextContent("Queued message");
  removePreparingComposerImages(draftKey, new Set([image.id]));
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );

  await rejectPendingCommand("The message was refused.");
  await expect.element(page.getByText("The message was refused.")).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "queued-run.edit", text: "Queued message" }),
    ),
  );
});

it("Enter on an empty prompt resumes an interrupted thread", async () => {
  const history = threadWithHistory("interrupted", 1);
  const interruptedRun = { ...history.runs[0]!, status: "interrupted" as const };
  const thread = { ...history, runs: [interruptedRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Resume thread" })).toBeVisible();

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ manualContinuationOfRunId: interruptedRun.id }),
    ),
  );
});

it("Escape in the empty composer shows Stop as Stopping, like a click", async () => {
  const history = threadWithHistory("stopping", 1);
  const runningRun = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [runningRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Escape}");

  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: expect.stringMatching(/^(thread\.stop|run\.interrupt)$/) }),
    ),
  );
  // The accepted interrupt's events never arrive, so the run stays active, as it does while
  // the provider is still stopping.
  await expect
    .element(page.getByRole("button", { name: "Stopping" }), { timeout: 2_000 })
    .toBeDisabled();
});

it("/side sends the draft's attachments and context, and keeps them when it does not start", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("side-attachments", 1);
  let holdFork = false;
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => holdFork && command.type === "thread.fork",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _uploads = acceptAttachmentUploads();
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  const image = page.getByRole("img", { name: "shot.png" });
  const sendImageToSideChat = async () => {
    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    await expect.element(image).toBeVisible();
    await insertText("/side what is this?");
    await userEvent.keyboard("{Enter}");
    await expect.element(image).not.toBeInTheDocument();
  };
  // The tab opens once the start finished; until then `/side` refuses another side chat.
  const sideChatTabs = page.getByRole("button", { name: "Side chat", exact: true });
  const sentMessage = async (fields: Record<string, unknown>, openTabs: number) => {
    await vi.waitFor(() =>
      expect(dispatchedCommands()).toContainEqual(
        expect.objectContaining({ type: "message.dispatch", ...fields }),
      ),
    );
    await expect.element(sideChatTabs).toHaveLength(openTabs);
  };

  await sendImageToSideChat();
  await sentMessage(
    {
      text: "what is this?",
      attachments: [expect.objectContaining({ type: "image", id: "upload-1" })],
      context: {
        version: 1,
        records: [expect.objectContaining({ kind: "image", attachmentId: "upload-1" })],
      },
    },
    1,
  );

  // A reply alone is enough to send.
  await page.getByRole("button", { name: "Reply to this response" }).first().click();
  await userEvent.click(editor);
  await insertText("/side ");
  await userEvent.keyboard("{Enter}");
  await sentMessage(
    {
      context: expect.objectContaining({
        records: [expect.objectContaining({ kind: "response" })],
      }),
    },
    2,
  );

  // A failed start puts the message back after the draft typed meanwhile.
  holdFork = true;
  await sendImageToSideChat();
  await insertText("next draft");
  await vi.waitFor(() =>
    expect(dispatchedCommands().filter((command) => command.type === "thread.fork")).toHaveLength(
      3,
    ),
  );
  await rejectPendingCommand("Side chats are paused.");
  await expect.element(image).toBeVisible();
  await vi.waitFor(() =>
    expect((editor.element() as HTMLElement).innerText.split("\n").filter(Boolean)).toEqual([
      "next draft",
      "/side what is this?",
    ]),
  );
});

it("/fork from the command menu leaves a draft with an image alone, as sending /fork does", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("fork-attachments", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _uploads = acceptAttachmentUploads();
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(editor);
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
  editor
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
  await insertText("/fork");
  await userEvent.click(page.getByText("/fork", { exact: true }).last());

  await expect
    .poll(() => dispatchedCommands().filter((command) => command.type === "thread.fork"), {
      timeout: 1_000,
    })
    .toHaveLength(0);
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
});

it("/side in a thread pop-out starts nothing and keeps the draft", async () => {
  const thread = threadWithHistory("side-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const prompt = "/side what is this?";
  useComposerDraftStore.getState().setPrompt(threadRef, prompt);

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef)!.document;
  const send = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(button?.disabled).toBe(false);
    return button!;
  });
  send.click();

  // The text once went to the thread as an ordinary message.
  await vi.waitFor(() =>
    expect(`${document.body.textContent}${popout.body.textContent}`).toContain(
      "Side chat not started",
    ),
  );
  expect(dispatchedCommands().map((sent) => sent.type)).not.toContain("message.dispatch");
  expect(readComposerDraftPrompt(threadRef)).toBe(prompt);
});

it("returns focus to the pop-out composer when one of its menus closes", async () => {
  const thread = threadWithHistory("menu-focus-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popoutWindow = threadPopoutWindow(threadRef)!;
  const popout = popoutWindow.document;
  const trigger = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>('button[aria-label="GPT-5.4"]');
    expect(button).not.toBeNull();
    return button!;
  });
  // The main window keeps focus on its own field while the user works in the pop-out.
  const mainInput = document.body.appendChild(document.createElement("input"));
  using _mainInput = { [Symbol.dispose]: () => mainInput.remove() };
  mainInput.focus();

  await act(async () => {
    trigger.focus();
    trigger.click();
  });
  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
  const PopoutKeyboardEvent = (popoutWindow as typeof window).KeyboardEvent;
  await act(async () => {
    popout.activeElement?.dispatchEvent(
      new PopoutKeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });

  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
  await vi.waitFor(() =>
    expect(popout.activeElement?.getAttribute("contenteditable")).toBe("true"),
  );
});

it("copies selected Markdown and user context chips in a thread pop-out", async () => {
  const baseThread = threadWithHistory("copy-popout", 1);
  const messageContext = buildMessageContext({
    terminalContexts: [
      {
        id: "term-popout-1",
        threadId: baseThread.id,
        createdAt: "2026-01-01T00:00:00.000Z",
        terminalId: "default",
        terminalLabel: "Terminal 1",
        lineStart: 1,
        lineEnd: 2,
        text: "echo popout-context-ok",
      },
    ],
    reviewComments: [],
    previewAnnotations: [],
  })!;
  const terminalRecord = messageContext.records[0]!;
  const userMessageText = `Check ${formatComposerContextReference(terminalRecord)} please`;
  const firstUserItem = baseThread.items[0]!;
  const thread = {
    ...baseThread,
    items: [
      firstUserItem.type === "user_message"
        ? { ...firstUserItem, text: userMessageText, context: messageContext }
        : firstUserItem,
      ...baseThread.items.slice(1),
    ],
  };
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const answer = `Answer 0 for ${thread.id}.`;
  await expect.element(page.getByText(answer)).toBeVisible();

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef)!.document;
  const paragraph = await vi.waitFor(() => {
    const match = [...popout.querySelectorAll("p")].find((p) => p.textContent === answer);
    expect(match).toBeDefined();
    return match!;
  });
  const range = popout.createRange();
  range.selectNodeContents(paragraph);
  const selection = popout.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  const clipboardData = new DataTransfer();
  paragraph.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData }));

  // The handler once read the main window's selection and left the copy to the browser.
  expect(clipboardData.getData("text/plain")).toBe(answer);

  // Context chips were dropped because the handler read the main window's empty selection.
  window.getSelection()?.removeAllRanges();
  const userParagraph = await vi.waitFor(() => {
    const match = [...popout.querySelectorAll("p")].find(
      (p) => p.textContent?.includes("Check") && p.textContent?.includes("please"),
    );
    expect(match).toBeDefined();
    return match!;
  });
  const userRange = popout.createRange();
  userRange.selectNodeContents(userParagraph);
  selection.removeAllRanges();
  selection.addRange(userRange);
  const userClipboardData = new DataTransfer();
  userParagraph.dispatchEvent(
    new ClipboardEvent("copy", {
      bubbles: true,
      cancelable: true,
      clipboardData: userClipboardData,
    }),
  );

  expect(userClipboardData.getData("text/plain")).toBe(userMessageText);
  // Chips are buttons, which the rich text copy drops as controls.
  const pasted = new DOMParser().parseFromString(
    userClipboardData.getData("text/html"),
    "text/html",
  );
  expect(pasted.body.textContent).toBe(`Check ${terminalRecord.label} please`);
  expect(pasted.querySelector("button, svg")).toBeNull();
  expect(
    decodeComposerContextFragment(userClipboardData.getData(COMPOSER_CONTEXT_CLIPBOARD_MIME))
      ?.records,
  ).toEqual([terminalRecord]);
});

it("accepts a suggested prompt when clicking the Tab hint", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-desktop-suggestion", 1);
  using _environment = installFakeEnvironment([thread], {
    settings: { promptSuggestionsEnabled: true },
  });
  using _suggestion = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion, () =>
    Stream.make({ runId: thread.runs[0]!.id, text: "Run the checks" }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  await page.viewport(1280, 800);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();
  await expect.element(editor).toHaveTextContent("Run the checks");
});

it("shows and accepts a suggested prompt on touch-only iPad and collapsed phone composers", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-touch-suggestion", 1);
  const runId = thread.runs[0]!.id;
  using _environment = installFakeEnvironment([thread], {
    settings: { promptSuggestionsEnabled: true },
  });
  using _suggestion = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion, () =>
    Stream.make({ runId, text: "Check the touch composer tests" }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  const realMatchMedia = window.matchMedia.bind(window);
  using _touchOnly = vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    if (query === "(any-pointer: fine)" || query === "(pointer: coarse)") {
      return {
        matches: query === "(pointer: coarse)",
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      } as MediaQueryList;
    }
    return realMatchMedia(query);
  });
  await page.viewport(390, 844);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);

  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  // Collapsed phone composer surfaces the suggestion before expanding.
  await expect
    .element(page.getByRole("button", { name: "Expand composer" }))
    .toHaveTextContent("Check the touch composer tests");
  await page.getByRole("button", { name: "Expand composer" }).click();
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveTextContent("Check the touch composer tests");
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
  await vi.waitFor(() => expect(editor.element().textContent).toBe(""));

  // At iPad width with no fine pointer, the expanded composer shows and accepts the suggestion.
  await page.viewport(820, 1180);
  await expect.element(page.getByText(/Check the touch composer tests/)).toBeVisible();
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  await expect.element(editor).toHaveTextContent("Check the touch composer tests");
});

it("pastes oversized local files as path chips in full access and keeps the limit error otherwise", async () => {
  const thread = threadWithHistory("oversized-local-paste", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(editor);
  await insertText("extract this OLD please");
  await userEvent.keyboard(
    "{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}",
  );

  const archive = new File(["x"], "Fight Night Round 3 (USA).7z", {
    type: "application/x-7z-compressed",
  });
  Object.defineProperty(archive, "size", { value: 51 * 1024 * 1024 });
  const dispatchFilePaste = (files: File[]) => {
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        types: ["Files", "text/plain"],
        files,
        items: files.map((file) => ({
          kind: "file",
          type: file.type,
          getAsFile: () => file,
          webkitGetAsEntry: () => ({ isDirectory: false }),
        })),
        getData: (format: string) =>
          format === "text/plain" ? files.map((file) => file.name).join("\n") : "",
      },
    });
    editor.element().dispatchEvent(event);
  };

  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
  }

  await expect
    .element(page.getByRole("button", { name: "Preview /tmp/Fight Night Round 3 (USA).7z" }))
    .toBeVisible();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        text: "extract this [Fight Night Round 3 (USA).7z](/tmp/Fight%20Night%20Round%203%20%28USA%29.7z) please",
      }),
    ),
  );

  // Mixed ordinary-file + oversized local paste mid-prompt keeps both chips together at the caret.
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  await userEvent.click(editor);
  await insertText("check this please");
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}");
  const note = new File(["hello"], "note.txt", { type: "text/plain" });
  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([note, archive]);
    });
  }
  await vi.waitFor(() =>
    expect(readComposerDraftPrompt(threadRef)).toMatch(
      /^check this \[note\.txt\]\(t3-context:\/\/v1\/file\/[^)]+\) \[Fight Night Round 3 \(USA\)\.7z\]\(\/tmp\/Fight%20Night%20Round%203%20%28USA%29\.7z\) please$/,
    ),
  );
  await act(() => {
    useComposerDraftStore.getState().clearComposerContent(threadRef);
  });

  // On a WSL local backend, Windows paths convert before insertion.
  {
    const toLocalBackendPath = vi.fn(async (_backendId: string, windowsPath: string) =>
      windowsPath.replace(/^C:\\Users\\test\\/, "/mnt/c/Users/test/").replaceAll("\\", "/"),
    );
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [{ id: "primary", runningDistro: "Ubuntu" }],
      getPathForFile: (file: File) => `C:\\Users\\test\\${file.name}`,
      toLocalBackendPath,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
    expect(toLocalBackendPath).toHaveBeenCalledWith(
      "primary",
      "C:\\Users\\test\\Fight Night Round 3 (USA).7z",
    );
    await expect
      .element(
        page.getByRole("button", {
          name: "Preview /mnt/c/Users/test/Fight Night Round 3 (USA).7z",
        }),
      )
      .toBeVisible();
  }

  // Outside full access, the same local file still hits the attachment size limit error.
  await act(() => {
    useComposerDraftStore.getState().clearComposerContent(threadRef);
    useComposerDraftStore.getState().setRuntimeMode(threadRef, "approval-required");
  });
  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
  }
  await expect.element(page.getByText(/exceeds the .* attachment limit\./)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Preview /tmp/Fight Night Round 3 (USA).7z" }))
    .not.toBeInTheDocument();
});

it("opening the right panel keeps the chat on screen", async () => {
  const thread = threadWithHistory("thread-panel", 1);
  using _environment = installFakeEnvironment([thread]);
  await page.viewport(1400, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();

  act(() => useRightPanelStore.getState().open(scopeThreadRef(ENVIRONMENT_ID, thread.id), "diff"));

  // The chat once rendered forever here, and the app's error screen replaced both.
  await vi.waitFor(() =>
    expect(document.querySelector("[data-active-tab='true']")).toHaveTextContent("Diff"),
  );
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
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
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  await using launched = await launchAfterShowing(thread, { installed: false });
  const { router } = launched.app;

  await expect.element(page.getByRole("heading", { name: "Catch up", level: 1 })).toHaveFocus();
  expect(router.state.location.pathname).toBe("/catch-up");

  await act(() => router.navigate({ to: "/" }));
  await atDraft(launched.app);
  // The page's key, from the draft's composer.
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}u{/Shift}{/ControlOrMeta}");
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/catch-up"));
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
  const { thread, sends, notYet } = pressing;
  await using app = await openApp("/catch-up");
  await expect.element(page.getByRole("button", { name: "not yet" })).toBeVisible();

  using _timers = fakeTimers({ shouldAdvanceTime: true });
  await page.getByRole("button", { name: "not yet" }).click();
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
  options: { readonly touch?: boolean; readonly settings?: Record<string, unknown> } = {},
) {
  const first = threadWithHistory("thread-back-first", 1);
  const second = threadWithHistory("thread-back-second", 1);
  const stack = new AsyncDisposableStack();
  try {
    stack.use(
      installFakeEnvironment(
        [first, second],
        options.settings ? { settings: options.settings } : undefined,
      ),
    );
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
    await expect.element(page.getByText(`Answer 0 for ${second.id}.`)).toBeVisible();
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
      /** The entry's place in the app's history: 1 is the second thread with nothing over it. */
      index: () => app.router.state.location.state.__TSR_index,
      [Symbol.asyncDispose]: () => stack.move().disposeAsync(),
    };
  } catch (error) {
    await stack.disposeAsync();
    throw error;
  }
}

/** A second machine this app has saved; the fake environment answers for it too. */
async function saveOtherMachine(httpBaseUrl: string): Promise<AsyncDisposable> {
  const environmentId = EnvironmentId.make("environment-other-phone");
  const connectionId = "bearer:other-phone";
  await runAtomCommand(
    appAtomRegistry,
    environmentCatalog.register,
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget({ environmentId, label: "Other", connectionId }),
      profile: new BearerConnectionProfile({
        connectionId,
        environmentId,
        label: "Other",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace("https", "wss"),
      }),
      credential: new BearerConnectionCredential({ token: "token" }),
    }),
  );
  return {
    [Symbol.asyncDispose]: async () => {
      await runAtomCommand(appAtomRegistry, environmentCatalog.remove, environmentId);
    },
  };
}

/** Where the open sheet rests once it has slid in. */
const restingSheet = async () => {
  const sheet = document.querySelector(
    '[data-slot="sheet-popup"][data-open], [data-mobile][data-open]',
  )!;
  await vi.waitFor(() => expect(sheet.getAnimations()).toHaveLength(0));
  return sheet.getBoundingClientRect();
};

const openSidebarSheet = async () => {
  await page.getByRole("button", { name: "Toggle main sidebar" }).first().click();
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(true));
};

it("Back closes the phone's sidebar sheet and stays on the thread", async () => {
  await using view = await openSecondThread(PHONE);
  await openSidebarSheet();
  await vi.waitFor(() => expect(view.index()).toBe(2));

  await view.back();
  await vi.waitFor(() => expect(mobileSidebarOpen()).toBe(false));
  expect(view.at()).toBe(view.second);
  // The sheet's step is gone: the next Back leaves the thread.
  await view.back();
  await vi.waitFor(() => expect(view.at()).toBe(view.first));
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
  act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
  await vi.waitFor(() => expect(view.index()).toBe(2));

  act(() => useRightPanelStore.getState().setThreadPanelOpen(view.secondRef, "popover", true));
  await vi.waitFor(() => expect(view.index()).toBe(3));
  expect(isRightPanelOpen(view.secondRef)).toBe(true);
});

it("a pinned jump into another thread leaves the right panel's sheet open; one into its own closes it", async () => {
  await using view = await openSecondThread(PHONE);
  act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
  await vi.waitFor(() => expect(view.index()).toBe(2));

  act(() =>
    usePinnedJumpStore
      .getState()
      .start(
        scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("thread-back-first"))),
        "m",
      ),
  );
  expect(isRightPanelOpen(view.secondRef)).toBe(true);
  act(() => usePinnedJumpStore.getState().start(scopedThreadKey(view.secondRef), "m"));
  await vi.waitFor(() => expect(isRightPanelOpen(view.secondRef)).toBe(false));
});

it("with a mouse in a narrow desktop window, a navigation leaves the right panel's sheet open", async () => {
  await using view = await openSecondThread({ width: 900, height: 800 }, { touch: false });
  act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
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
  act(() => useRightPanelStore.getState().open(ref, "diff"));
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
  act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="sheet-popup"]')).not.toBeNull(),
  );
  await vi.waitFor(() => expect(view.index()).toBe(2));

  await view.back();
  await vi.waitFor(() => expect(isRightPanelOpen(view.secondRef)).toBe(false));
  expect(view.at()).toBe(view.second);
});

// Fork (FORK.md, "A swipe closes a sheet"): with the app's styles, so the sheets have their size.
it.each([
  ["phone", PHONE],
  ["upright iPad", IPAD_PORTRAIT],
] as const)(
  "a swipe closes the right panel's sheet and leaves no extra step (%s)",
  async (_, size) => {
    using _styles = injectAppCss();
    await using view = await openSecondThread(size);
    act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
    await vi.waitFor(() => expect(view.index()).toBe(2));
    const sheet = await restingSheet();
    const y = sheet.top + sheet.height * 0.6;
    await swipe({ x: sheet.left + 40, y }, { x: sheet.right - 10, y }, { stepMs: 8 });
    await vi.waitFor(() => expect(isRightPanelOpen(view.secondRef)).toBe(false));
    await vi.waitFor(() => expect(view.index()).toBe(1));
    expect(view.at()).toBe(view.second);
    await view.back();
    await vi.waitFor(() => expect(view.at()).toBe(view.first));
  },
);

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

// Fork (Tundra on the phone): a phone has no shortcut for the command palette, the other way in.
it("on a phone the sidebar opens Workflows, where a machine runs them", async () => {
  using _styles = injectAppCss();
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

it("a setting found from the phone's list has the focus and its highlight; a detail page returns to its section", async () => {
  using _styles = injectAppCss();
  await using view = await openSecondThreadForSettings(PHONE);
  await act(() => view.app.router.navigate({ to: "/settings" }));
  await page.getByRole("combobox", { name: "Search settings" }).fill("thread groups");
  await page.getByRole("option", { name: /Thread groups/ }).click();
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
  await using view = await openSecondThreadForSettings(DESKTOP, { touch: false });
  await act(() => view.app.router.navigate({ to: "/settings" }));
  const heading = page.getByRole("heading", { name: "Thread notifications", exact: true });
  await expect.element(heading).toBeVisible();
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
    act(() => useRightPanelStore.getState().open(view.secondRef, "diff"));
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
): Promise<AsyncDisposable> {
  const stack = new AsyncDisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const thread = {
    ...threadWithHistory("thread-header", 1),
    title: "Retry queue backoff with jitter",
  };
  stack.use(installFakeEnvironment([thread]));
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

it("leaves a deleted thread's link when the environment has no other threads", async () => {
  const deleted = { ...threadWithHistory("thread-deleted", 1), deleted: true as const };
  using _environment = installFakeEnvironment([deleted]);
  await page.viewport(1400, 900);
  const deletedPath = `/${ENVIRONMENT_ID}/${deleted.id}`;
  const leftDeletedThread = Promise.withResolvers<string>();
  await using _app = await openApp(deletedPath, ({ history }) => {
    const unsubscribe = history.subscribe(() => {
      if (history.location.pathname === deletedPath) return;
      unsubscribe();
      leftDeletedThread.resolve(history.location.pathname);
    });
  });

  expect(await leftDeletedThread.promise).toBe("/");
});

it("a delegated thread names its source by the environment's current name in both places", async () => {
  // The source was renamed after it delegated, and this client is connected to it.
  const delegated = {
    ...threadWithHistory("thread-delegated", 1),
    linkOrigin: { sessionId: "session-source", label: "T3 Code · old-name", access: "full-access" },
    delegatedFrom: {
      environmentId: ENVIRONMENT_ID,
      threadId: ThreadId.make("parent"),
      title: "Parent",
    },
  } as const;
  using _environment = installFakeEnvironment([delegated]);
  await page.viewport(1400, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${delegated.id}`);

  await expect.element(page.getByText("Subagent of")).toBeVisible();
  await expect
    .element(page.getByText(/^From /), { timeout: 5_000 })
    .toHaveTextContent("From Render scenarios");
});

it.each([
  ["its file finishes uploading", true],
  ["the thread's earlier command is answered", false],
])("a sent message keeps its prompt in the saved draft until %s", async (_until, hasFile) => {
  const thread = threadWithHistory(hasFile ? "thread-56383" : "thread-behind-command", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "thread.visit",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // The upload never finishes, as on a slow link when the page reloads.
  using _send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(() => {});
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await userEvent.click(editor);
  if (hasFile) {
    const input = document.querySelector<HTMLInputElement>(
      'form[data-chat-composer-form] input[type="file"]',
    );
    const files = new DataTransfer();
    files.items.add(new File(["step 1 took 9s\n"], "build.log", { type: "text/plain" }));
    input!.files = files.files;
    input!.dispatchEvent(new Event("change", { bubbles: true }));
    await expect.element(page.getByText("build.log").first()).toBeVisible();
    await userEvent.click(editor);
  }
  await insertText("Summarise the slowest steps");
  await userEvent.keyboard("{Enter}");
  // The composer is empty again; a reload must still bring back the unsent prompt.
  await vi.waitFor(() => expect(readComposerDraftPrompt(threadRef)).toBe(""));
  expect(dispatchedCommands().map((sent) => sent.type)).not.toContain("message.dispatch");
  window.dispatchEvent(new Event("beforeunload"));
  await useComposerDraftStore.persist.rehydrate();
  expect(readComposerDraftPrompt(threadRef)).toContain("Summarise the slowest steps");
});

it("recovers a saved voice recording from IndexedDB when reloaded mid-upload", async () => {
  const thread = threadWithHistory("thread-voice-reload", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const recording = new File([new Uint8Array(32_044)], "recording-1700000000000.wav", {
    type: "audio/wav",
  });
  saveVoiceRecording(recording);
  using _cleanup = { [Symbol.dispose]: () => forgetVoiceRecording(recording.name) };
  await vi.waitFor(async () =>
    expect(
      await readVoiceRecording({ name: recording.name, sizeBytes: recording.size }),
    ).not.toBeNull(),
  );

  useComposerDraftStore.getState().addFiles(threadRef, [
    {
      type: "file",
      id: "voice-reload-1",
      name: recording.name,
      mimeType: "audio/wav",
      sizeBytes: recording.size,
      file: recording,
    },
  ]);
  window.dispatchEvent(new Event("beforeunload"));
  await useComposerDraftStore.persist.rehydrate();
  const hydrated = useComposerDraftStore.getState().getComposerDraft(threadRef)?.files[0];
  expect(hydrated && composerFileNeedsReattach(hydrated)).toBe(true);

  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  await vi.waitFor(() => {
    const recovered = useComposerDraftStore.getState().getComposerDraft(threadRef)?.files[0];
    expect(recovered?.file).toBeInstanceOf(File);
    expect(recovered?.uploadedAttachmentId).toBe("upload-1");
  });
  await expect.element(page.getByText("Attach again")).not.toBeInTheDocument();
});

// regression: #57058 clicking the open thread's sidebar row again left focus on the row
it("clicking the open thread's sidebar row again keeps the composer ready to type", async () => {
  await page.viewport(1400, 900);
  const alpha = threadWithHistory("refocus-alpha", 1);
  const beta = threadWithHistory("refocus-beta", 1);
  using _environment = installFakeEnvironment([alpha, beta]);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${alpha.id}`);
  const betaKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, beta.id));
  const betaRow = page.elementLocator(
    await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${betaKey}"]`,
      );
      expect(row).not.toBeNull();
      return row!;
    }),
  );
  await expect.element(betaRow).toBeVisible();

  await userEvent.click(betaRow);
  await vi.waitFor(() => expect(app.router.state.location.pathname).toContain(beta.id));
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();

  await userEvent.click(betaRow);
  await expect.element(editor).toHaveFocus();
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
    pullRequests: [
      ThreadPullRequestLink.make({
        host: "github.com",
        repository: "acme/widgets",
        number: 7,
        url: "https://github.com/acme/widgets/pull/7",
        source: "manual",
        linkedAt: at,
        snapshot: null,
        stack: null,
      }),
    ],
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

it("F2 right after clicking the open thread's sidebar row still starts its rename", async () => {
  await page.viewport(1400, 900);
  const alpha = threadWithHistory("rename-alpha", 1);
  const beta = threadWithHistory("rename-beta", 1);
  using _environment = installFakeEnvironment([alpha, beta]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${beta.id}`);
  const betaKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, beta.id));
  const betaRow = page.elementLocator(
    await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${betaKey}"]`,
      );
      expect(row).not.toBeNull();
      return row!;
    }),
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();

  await userEvent.click(betaRow);
  await expect.element(editor).toHaveFocus();
  const focusedKeys: string[] = [];
  const recordKey = (event: Event) => {
    if (event instanceof KeyboardEvent) focusedKeys.push(event.key);
  };
  editor.element().addEventListener("keydown", recordKey);
  await userEvent.keyboard("{F2}");
  editor.element().removeEventListener("keydown", recordKey);
  await vi.waitFor(() =>
    expect(document.querySelector(`[data-sidebar-row="${betaKey}"] input`)).toHaveFocus(),
  );
  // The focused surface (a terminal, when one has focus) must not also receive the F2.
  expect(focusedKeys).toEqual([]);
});

it("a confirmed sidebar rename shows the new title while the server is saving it", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("rename-pending", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "thread.metadata.update",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const threadKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const row = await vi.waitFor(() => {
    const element = document.querySelector<HTMLElement>(
      `[role="button"][data-sidebar-row="${threadKey}"]`,
    );
    expect(element).not.toBeNull();
    return element!;
  });
  await userEvent.click(page.elementLocator(row));
  await userEvent.keyboard("{F2}");
  const input = await vi.waitFor(() => {
    const element = document.querySelector<HTMLInputElement>(
      `[data-sidebar-row="${threadKey}"] input`,
    );
    expect(element).toHaveFocus();
    return element!;
  });
  await userEvent.fill(page.elementLocator(input), "Deployment tasks");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("thread.metadata.update"),
  );

  await vi.waitFor(() =>
    expect(document.querySelector(`[data-sidebar-row="${threadKey}"] input`)).toBeNull(),
  );
  expect(document.querySelector(`[data-sidebar-row="${threadKey}"]`)?.textContent).toContain(
    "Deployment tasks",
  );
  expect(document.querySelector(`[data-sidebar-row="${threadKey}"]`)?.textContent).not.toContain(
    thread.title,
  );
});

it("/fork in an embedded side chat forks from its last completed response", async () => {
  await page.viewport(1400, 900);
  const parent = threadWithHistory("parent-fork", 1);
  const sideChat = { ...threadWithHistory("side-fork", 1), sideChatOf: parent.id };
  const parentRef = scopeThreadRef(ENVIRONMENT_ID, parent.id);
  const sideChatRef = scopeThreadRef(ENVIRONMENT_ID, sideChat.id);
  using _environment = installFakeEnvironment([parent, sideChat], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${parent.id}`);
  await expect.element(page.getByText(`Answer 0 for ${parent.id}.`)).toBeVisible();
  act(() => useRightPanelStore.getState().openThread(parentRef, sideChat.id));
  await expect.element(page.getByText(`Answer 0 for ${sideChat.id}.`)).toBeVisible();

  const sideEditor = page.getByTestId("side-thread-pane").getByTestId("composer-editor");
  await userEvent.click(sideEditor);
  await insertText("/fork");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => {
    expect(
      dispatchedCommands().find((command) => command.type === "thread.fork"),
      "side chat /fork dispatches thread.fork",
    ).toEqual(
      expect.objectContaining({
        sourceThreadId: sideChat.id,
        sourcePoint: { type: "run", runId: sideChat.runs[0]!.id },
      }),
    );
  });
  await expect
    .element(page.getByRole("textbox", { name: `Message ${sideChat.title} fork`, exact: true }))
    .toBeVisible();
  expect(readComposerDraftPrompt(sideChatRef)).toBe("");
});

it("a model picked for an existing thread reaches the server before any message is sent", async () => {
  const stored = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
    options: [{ id: "reasoningEffort", value: "high" }],
  };
  const thread = { ...threadWithHistory("thread-model-pick", 1), modelSelection: stored };
  const aliasThread = {
    ...threadWithHistory("thread-model-alias", 1),
    modelSelection: { ...stored, model: "gpt-5-codex" },
  };
  using _environment = installFakeEnvironment([thread, aliasThread], { acceptCommands: true });
  await using app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText("Answer 0 for thread-model-pick.")).toBeVisible();

  const modelSets = () =>
    dispatchedCommands().filter((command) => command.type === "thread.model-selection.set");

  await page.getByRole("button", { name: "GPT-5.4", exact: true }).click();
  await page.getByRole("option", { name: /GPT-5\.5/ }).click();
  await vi.waitFor(() =>
    expect(modelSets()).toEqual([
      expect.objectContaining({
        threadId: thread.id,
        modelSelection: { instanceId: "codex", model: "gpt-5.5" },
      }),
    ]),
  );

  // A thread stored under an alias keeps its options when its canonical model is picked.
  await userEvent.keyboard("{Escape}");
  await app.router.navigate({ href: `/${ENVIRONMENT_ID}/${aliasThread.id}` });
  await expect.element(page.getByText("Answer 0 for thread-model-alias.")).toBeVisible();
  await page.getByRole("button", { name: "GPT-5.4", exact: true }).click();
  await page.getByRole("option", { name: /GPT-5\.4/ }).click();
  await vi.waitFor(() =>
    expect(modelSets().at(-1)).toEqual(
      expect.objectContaining({ threadId: aliasThread.id, modelSelection: stored }),
    ),
  );
});

const CLAUDE = ProviderInstanceId.make("claudeAgent");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

/** A Claude thread whose 250k-token context went cold long ago, with its native thread kept for handoff. */
function coldClaudeThread(threadId = "thread-claude") {
  const thread = threadWithHistory(threadId, 3, {
    instanceId: CLAUDE,
    model: "claude-opus-4-6",
  });
  const at = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
  const providerThread: OrchestrationV2ProviderThread = {
    id: ProviderThreadId.make("provider-thread-claude"),
    driver: CLAUDE_DRIVER,
    providerInstanceId: CLAUDE,
    providerSessionId: null,
    appThreadId: thread.id,
    ownerNodeId: null,
    nativeThreadRef: { driver: CLAUDE_DRIVER, nativeId: "native-claude", strength: "strong" },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 3,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: { usedTokens: 250_000, maxTokens: 1_000_000 },
    nativeMetadata: null,
    goal: null,
    createdAt: at,
    updatedAt: at,
  };
  return { ...thread, providerThreads: [providerThread] };
}

it("sends a Codex follow-up on a cold Claude thread without compacting first", async () => {
  const thread = coldClaudeThread();
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [CLAUDE_PROVIDER, CODEX_PROVIDER],
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 2 for ${thread.id}.`)).toBeVisible();
  const compactAndSend = page.getByRole("button", { name: "Compact and send" });
  await expect.element(compactAndSend).toBeVisible();

  await page.getByRole("button", { name: "Claude Opus 4.6", exact: true }).click();
  // The picker lists only the active provider's models until you search.
  await userEvent.type(page.getByPlaceholder("Search models..."), "GPT-5.4");
  await page.getByRole("option", { name: "GPT-5.4", exact: false }).click();
  await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
  await expect.element(compactAndSend).not.toBeInTheDocument();
  // Picking a model leaves the composer's settings menu open.
  await userEvent.keyboard("{Escape}");

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.type(editor, "keep going");
  await userEvent.keyboard("{Enter}");

  const messages = () =>
    dispatchedCommands().flatMap((command) =>
      command.type === "message.dispatch"
        ? [{ text: command.text, instanceId: command.modelSelection?.instanceId }]
        : [],
    );
  const sent = { text: "keep going", instanceId: CODEX_PROVIDER.instanceId };
  await vi.waitFor(() => expect(messages()).toContainEqual(sent));
  expect(messages()).toEqual([sent]);
});

async function openBootstrapThread(codex: Record<string, unknown>) {
  const thread = { ...threadWithHistory("thread-bootstrap", 0), title: "New thread" };
  await using stack = new AsyncDisposableStack();
  stack.use(
    installFakeEnvironment([thread], { providers: [codex, CLAUDE_PROVIDER], acceptCommands: true }),
  );
  stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  return stack.move();
}

// `t3` in a folder makes one empty thread there on Codex, whether or not Codex is installed.
it("the empty thread the server made on Codex uses the agent that is set up", async () => {
  await using _app = await openBootstrapThread({
    ...CODEX_PROVIDER,
    installed: false,
    version: null,
    status: "error",
    auth: { status: "unknown" },
    message: "Codex CLI (`codex`) is not installed or not on PATH.",
    setup: { canAuthenticate: true, canInstall: true },
  });

  await expect.element(page.getByRole("button", { name: /Opus 4\.6/ })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "GPT-5.4", exact: true }))
    .not.toBeInTheDocument();
  await expect.element(page.getByText(/Codex is not set up/)).not.toBeInTheDocument();

  // The first message goes to the agent the composer shows.
  const editor = page.getByTestId("composer-editor");
  // The send needs the project, which arrives with the shell snapshot.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await userEvent.click(editor);
  await userEvent.keyboard("hello{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        modelSelection: expect.objectContaining({ instanceId: CLAUDE_PROVIDER.instanceId }),
      }),
    ),
  );
});

it("keeps Codex while it is still being checked", async () => {
  // The first status before a check reads as not installed, but is not known yet.
  await using _app = await openBootstrapThread({
    ...CODEX_PROVIDER,
    installed: false,
    version: null,
    status: "warning",
    auth: { status: "unknown" },
  });

  await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
});

it("folds large logs containing thread links in both focused and redirected pastes", async () => {
  const thread = threadWithHistory("paste-thread-link", 1);
  using _environment = installFakeEnvironment([thread]);
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  const log = "retrying build job\n".repeat(2_000);
  const pasteLog = (target: Element, environment: string) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/plain",
      `see https://app.t3.codes/threads/${environment}/${thread.id}\n${log}`,
    );
    target.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  };
  pasteLog(editor.element(), ENVIRONMENT_ID);
  await expect.element(editor.getByText("pasted-text.txt")).toBeVisible();
  (editor.element() as HTMLElement).blur();
  pasteLog(document.body, "unavailable");
  await expect.element(editor.getByText("pasted-text-2.txt")).toBeVisible();
  expect(editor.element().textContent).not.toContain("retrying build job");
});

// ChatView calls this once per render, so its calls count the screen's renders.
vi.mock(import("~/components/ChatView.logic"), async (original) => {
  const logic = await original();
  return { ...logic, deriveTimelineWorking: vi.fn(logic.deriveTimelineWorking) };
});

it("a tool call's start and finish reach the timeline without rendering the chat screen", async () => {
  const history = threadWithHistory("tools", 1);
  const run = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [run] };
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
  const command = (id: string, ordinal: number, status: "running" | "completed") =>
    pushThreadEvent({
      id: EventId.make(`event-${id}-${status}`),
      type: "turn-item.updated",
      threadId: thread.id,
      occurredAt: thread.items[0]!.updatedAt,
      payload: {
        ...thread.items[0]!,
        id: TurnItemId.make(id),
        ordinal,
        status,
        completedAt: status === "completed" ? thread.items[0]!.updatedAt : null,
        type: "command_execution",
        input: id === "warm-up" ? "pwd" : `ls ${id}`,
        output: "",
        exitCode: status === "completed" ? 0 : null,
      } as never,
    } as never);

  const delivered = () =>
    appAtomRegistry
      .get(
        environmentThreadDetails.quietVisibleTurnItemsAtom(
          scopeThreadRef(ENVIRONMENT_ID, thread.id),
        ),
      )
      .map((row) => [row.item.id, row.item.status]);
  // The first tool row releases what the open thread still holds; the count starts after it.
  command("warm-up", 2, "running");
  command("warm-up", 2, "completed");
  await vi.waitFor(() => expect(delivered()).toContainEqual(["warm-up", "completed"]));
  const renders = vi.mocked(deriveTimelineWorking);
  renders.mockClear();

  for (const [index, id] of ["first", "second"].entries()) {
    command(id, index + 3, "running");
    command(id, index + 3, "completed");
  }
  await vi.waitFor(() => expect(delivered()).toContainEqual(["second", "completed"]));
  await expect.element(page.getByText("Ran ls")).toBeVisible();
  expect(renders, "ChatView rendered for a tool status change").not.toHaveBeenCalled();
});

// regression: #65493
it("opening the sidebar sheet with its shortcut closes the composer model picker", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-65493", 1);
  using _environment = installFakeEnvironment([thread]);
  await page.viewport(700, 800);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const trigger = document.querySelector<HTMLElement>("[data-chat-provider-model-picker]");
  if (!trigger) throw new Error("composer model picker trigger missing");
  await userEvent.click(trigger);
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toBeVisible();

  await userEvent.keyboard("{ControlOrMeta>}b{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(document.querySelector('[data-mobile="true"][data-open]')).not.toBeNull(),
  );
  await expect.element(search).not.toBeInTheDocument();
});

it("the Cite shortcut quotes HTML preview text when the last input in the chat was a click", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("cite-preview", 1);
  const reply = thread.items[1]!;
  const html =
    injectHtmlRenderBootstrap(`<!doctype html><html><body style="margin:0;font:20px sans-serif"><span>Revenue</span><script>
    parent.postMessage({ loaded: true }, "*");
    addEventListener("message", ({ data }) => {
      if (data.params?.shortcuts?.some(({ key }) => key === "u")) parent.postMessage({ canCite: true }, "*");
    });
  </script></body></html>`);
  using _asset = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({
      // The open comment swallows the query the app adds to the URL.
      relativeUrl: `data:text/html,${encodeURIComponent(`${html}${HTML_RENDER_SELECTION_SCRIPT}<!--`)}`,
      expiresAt: Number.MAX_SAFE_INTEGER,
    }),
  );
  using _environment = installFakeEnvironment(
    [
      {
        ...thread,
        items: [
          thread.items[0]!,
          {
            id: TurnItemId.make("cite-preview-render"),
            threadId: thread.id,
            runId: reply.runId,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 1,
            status: "completed",
            title: null,
            startedAt: reply.startedAt,
            completedAt: reply.completedAt,
            updatedAt: reply.updatedAt,
            type: "dynamic_tool",
            toolName: "mcp__t3-code__html_render",
            input: { title: "Chart", height: 200 },
            output: {
              structuredContent: {
                htmlRender: { attachmentId: "cite-preview.html", title: "Chart", height: 200 },
              },
              content: [],
            },
          },
          { ...reply, ordinal: 2 },
        ],
      },
    ],
    {
      keybindings: [
        ...DEFAULT_RESOLVED_KEYBINDINGS,
        {
          command: "chat.citeSelection",
          shortcut: {
            key: "u",
            ctrlKey: true,
            shiftKey: true,
            altKey: false,
            metaKey: false,
            modKey: false,
          },
        },
      ],
    },
  );
  let loaded = false;
  let canCite = false;
  const listener = new AbortController();
  using _listener = { [Symbol.dispose]: () => listener.abort() };
  window.addEventListener(
    "message",
    ({ data }) => {
      loaded ||= data?.loaded === true;
      canCite ||= data?.canCite === true;
    },
    { signal: listener.signal },
  );
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const chart = page.getByTitle("Chart");
  await expect.element(chart).toBeInTheDocument();
  // The frame loads lazily, once it is on screen.
  chart.element().scrollIntoView();
  await vi.waitFor(() => expect(loaded).toBe(true));
  await userEvent.click(page.getByText("ran the tests"));
  await userEvent.dblClick(chart, { position: { x: 20, y: 10 } });
  await expect
    .element(page.getByRole("button", { name: "Cite selection in composer" }))
    .toBeVisible();
  await vi.waitFor(() => expect(canCite).toBe(true));

  const windowFocused = new Promise((resolve) =>
    window.addEventListener("focus", resolve, { once: true }),
  );
  const chord = { modifiers: 10, key: "U", code: "KeyU", windowsVirtualKeyCode: 85 };
  {
    using _timers = fakeTimers();
    await cdp().send("Input.dispatchKeyEvent", { ...chord, type: "rawKeyDown" });
    await windowFocused;
    // ChatView refocuses the composer two frames after window focus.
    await act(() => {
      vi.advanceTimersToNextFrame();
      vi.advanceTimersToNextFrame();
    });
    await cdp().send("Input.dispatchKeyEvent", { ...chord, type: "keyUp" });
  }

  await expect.element(page.getByTestId("composer-editor")).toHaveTextContent("Revenue");
});
