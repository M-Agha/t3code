// oxlint-disable t3code/no-mock-soup-in-tests -- thread-task-permissions.test.ts's mocks, cut to a queued message's save: the hook reads React and native modules.
import type * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  draft: { text: "", attachments: [] },
  queuedEdit: {
    runId: "run",
    messageId: "queued",
    originalText: "fix the flaky test",
    existingAttachments: [],
  },
  editQueuedRun: vi.fn(),
  startSave: vi.fn(() => () => true),
  thread: {
    id: "thread",
    environmentId: "secondary",
    lineage: { rootThreadId: "thread", parentThreadId: null, relationshipToParent: null },
    projectId: "project",
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    runtime: null,
    latestRun: null,
  },
  serverConfig: {
    providers: [{ instanceId: "codex", driver: "codex", enabled: true }],
    environment: { capabilities: {} },
  },
}));

vi.mock("react", () => ({
  useCallback: <A>(callback: A) => callback,
  useEffect: () => {},
  useLayoutEffect: () => {},
  useRef: <A>(current: A) => ({ current }),
  useMemo: <A>(factory: () => A) => factory(),
  useState: <A>(initial: A | (() => A)) => [
    typeof initial === "function" ? (initial as () => A)() : initial,
    vi.fn(),
  ],
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "uuid" }));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  // The testing entry renders the English source with no provider and no React.
  const sourceGT = await gt.getGT();
  return {
    ...gt,
    useGT: () => sourceGT,
    useLocale: () => "en",
    useMessages: () => gt.mSource,
  };
});
vi.mock("../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../lib/attachmentUpload", async () => {
  const { Effect } = await import("effect");
  return { prepareTurnAttachments: () => Effect.succeed({ status: "ready", attachments: [] }) };
});
vi.mock("../lib/uuid", () => ({ uuidv4: () => "uuid" }));
vi.mock("./queued-run-edit", async () => ({
  ...(await import("./queued-edit-draft-key")),
  useQueuedRunEdit: () => null,
  getQueuedRunEdit: () => state.queuedEdit,
  keptQueuedEditAttachments: () => [],
  startQueuedRunEditSave: state.startSave,
  resolveQueuedEditPayload: () => ({ attachments: [] }),
}));
vi.mock("./preferences", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return { mobilePreferencesAtom: Atom.make(AsyncResult.success({})) };
});
vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("@effect/atom-react", async () => {
  const { appAtomRegistry } = await import("./atom-registry");
  return { useAtomValue: <A>(atom: Atom.Atom<A>) => appAtomRegistry.get(atom) };
});
vi.mock("./orchestration", () => ({ orchestrationEnvironment: {} }));
vi.mock("./query", () => ({ useEnvironmentQuery: () => ({ data: undefined }) }));
vi.mock("./server", async () => {
  const { Atom } = await import("effect/reactivity");
  return { environmentServerConfigsAtom: Atom.make(new Map()) };
});
vi.mock("./session", () => ({
  readEnvironmentScope: () => true,
}));
vi.mock("./use-thread-selection", () => ({
  useThreadSelection: () => ({
    selectedThread: state.thread,
    selectedThreadCreation: null,
    selectedEnvironmentRuntime: {
      connectionState: "connected",
      serverConfig: state.serverConfig,
    },
  }),
}));
vi.mock("./use-thread-detail", () => ({
  useSelectedThreadOutline: () => null,
  useQuietThreadStructure: () => null,
  useQuietVisibleTurnItems: () => [],
  useThreadStructureValue: <A>(_ref: unknown, select: (structure: null) => A) => select(null),
  useQuietVisibleTurnItemsValue: <A>(_ref: unknown, select: (rows: ReadonlyArray<never>) => A) =>
    select([]),
  useSelectedThreadPendingRequests: () => ({ approvals: [], userInputs: [] }),
}));
vi.mock("./use-atom-command", () => ({ useAtomCommand: <A>(command: A) => command }));
vi.mock("./threads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentThreadDetails: {
      queueWorkflowAtom: () => Atom.make(null),
      checkpointSummariesAtom: () => Atom.make([]),
      sequenceAtom: () => Atom.make(0),
    },
    threadEnvironment: { editQueuedRun: state.editQueuedRun },
  };
});
vi.mock("./use-thread-outbox", async () => {
  const { Atom } = await import("effect/reactivity");
  return { dispatchingQueuedMessageIdsAtom: Atom.make({}), useThreadOutboxMessages: () => ({}) };
});
vi.mock("./thread-outbox", () => ({ enqueueThreadOutboxMessage: vi.fn() }));
vi.mock("./composer-attachment-uploads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    composerAttachmentUploadsAtom: Atom.make({}),
    composerAttachmentUploadBlockReason: () => null,
    composerAttachmentsStillUploading: () => false,
    uploadComposerAttachmentShared: vi.fn(),
  };
});
vi.mock("./use-composer-drafts", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    composerDraftsAtom: Atom.make({}),
    composerContextImportsAtom: Atom.make({}),
    getComposerDraftSnapshot: () => state.draft,
    isFreshSessionPending: () => false,
    clearComposerDraftContent: vi.fn(),
    clearComposerDraft: vi.fn(),
    scheduleUnusedComposerAttachmentCleanup: () => {},
    useComposerDraft: () => state.draft,
    useComposerDraftSettings: () => state.draft,
  };
});
vi.mock("../lib/composerImages", () => ({
  convertPastedImagesToAttachments: vi.fn(),
  pickComposerFiles: vi.fn(),
  pickComposerMedia: vi.fn(),
}));
vi.mock("../lib/commandMetadata", () => ({ makeQueuedMessageMetadata: vi.fn() }));
vi.mock("./use-remote-environment-registry", () => ({ setPendingConnectionError: vi.fn() }));

import { Alert } from "react-native";
import { useThreadComposerState } from "./use-thread-composer-state";

const NO_SIDE_CHATS = { startSideChat: async () => false };

// Fork (Parked): an edited queued message goes to the provider as it stands.
it("refuses to save a queued message edited to /park", async () => {
  state.draft = { ...state.draft, text: "/park fix the flaky test" };
  expect(await useThreadComposerState(NO_SIDE_CHATS).onSendMessage()).toBeNull();
  expect(Alert.alert).toHaveBeenCalledWith(
    "Queued message not updated",
    "A queued message can't be parked.",
  );
  expect(state.startSave).not.toHaveBeenCalled();
  // The same edit without /park is saved.
  state.editQueuedRun.mockResolvedValue({ _tag: "Success" });
  state.draft = { ...state.draft, text: "fix the flaky test" };
  await useThreadComposerState(NO_SIDE_CHATS).onSendMessage();
  expect(state.startSave).toHaveBeenCalledOnce();
});
