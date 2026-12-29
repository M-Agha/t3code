// oxlint-disable t3code/no-mock-soup-in-tests -- cases that stood in useQueuedRunEdit.browser.test.tsx, with one of the three mocks upstream grandfathers there (legacy-mock-soup-allowlist.json).
// Fork (Parked): the fork's cases of useQueuedRunEdit.browser.test.tsx.
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { formatInlineContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { useImperativeHandle, useRef, type RefObject } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { useComposerDraftStore } from "../../composerDraftStore";
import { parkedContextRecord, parkedContextReference } from "../../lib/composerContextRecords";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { useQueuedRunEdit } from "./useQueuedRunEdit";

const mocks = vi.hoisted(() => ({
  editQueuedRun: vi.fn<(value: unknown) => Promise<{ readonly _tag: "Success" }>>(),
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.editQueuedRun }));

const ENV = EnvironmentId.make("env-1");
const THREAD_A: ScopedThreadRef = { environmentId: ENV, threadId: ThreadId.make("thread-a") };
const RUN = RunId.make("run-1");
const MODEL = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };

type HookResult = ReturnType<typeof useQueuedRunEdit>;

function Harness(props: {
  readonly threadRef: ScopedThreadRef;
  readonly runStatus: string;
  readonly hookRef: RefObject<HookResult | null>;
  readonly messages: ReadonlyArray<unknown>;
}) {
  const result = useQueuedRunEdit({
    environmentId: ENV,
    routeThreadRef: props.threadRef,
    currentRouteThreadKeyRef: useRef(scopedThreadKey(props.threadRef)),
    threadDraftTarget: props.threadRef,
    activeThreadId: props.threadRef.threadId,
    serverProjection: {
      runs: [{ id: RUN, status: props.runStatus, modelSelection: MODEL }],
      messages: props.messages,
      thread: { modelSelection: MODEL },
    } as unknown as ThreadStructure,
    openQuestionCount: 0,
    promptRef: { current: "" },
    composerRef: { current: null },
  });
  useImperativeHandle(props.hookRef, () => result);
  return null;
}

const view = (
  threadRef: ScopedThreadRef,
  runStatus: string,
  hook: { current: HookResult | null },
  messages: ReadonlyArray<unknown>,
) => (
  <AppAtomRegistryProvider>
    <Harness threadRef={threadRef} runStatus={runStatus} hookRef={hook} messages={messages} />
  </AppAtomRegistryProvider>
);

function setup() {
  mocks.editQueuedRun.mockReset();
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  return { hook: { current: null as HookResult | null } };
}

function requireHook(hook: { current: HookResult | null }): HookResult {
  if (hook.current === null) throw new Error("hook did not render");
  return hook.current;
}

const savedContent = (prompt: string) => ({
  modelSelection: MODEL,
  prompt,
  images: [],
  files: [],
  terminalContexts: [],
  reviewComments: [],
  previewAnnotations: [],
  threadContexts: [],
  environmentContexts: [],
});

describe("useQueuedRunEdit", () => {
  // Fork (Parked): the stash holds no parked record, so an edit carrying a parked chip stays put.
  it("keeps an edit with a parked chip out of the stash", async () => {
    const { hook } = setup();
    const parked = parkedContextRecord({ id: 7, text: "Add a doctor check" }, THREAD_A.threadId);
    const messageId = MessageId.make("message-parked");
    const text = `do ${formatInlineContextReference(parkedContextReference(parked))} now`;
    const messages = [{ id: messageId, text, context: { version: 1, records: [parked] } }];
    await using _screen = await render(view(THREAD_A, "queued", hook, messages));
    await act(() => requireHook(hook).beginEdit({ runId: RUN, messageId, text, attachments: [] }));
    expect(requireHook(hook).canMoveEditToStash).toBe(false);
  });

  it("saves an edit with the record of the parked chip it kept", async () => {
    const { hook } = setup();
    mocks.editQueuedRun.mockResolvedValue({ _tag: "Success" });
    const parked = parkedContextRecord({ id: 7, text: "Add a doctor check" }, THREAD_A.threadId);
    const messageId = MessageId.make("message-kept");
    const text = `do ${formatInlineContextReference(parkedContextReference(parked))} now`;
    const messages = [{ id: messageId, text, context: { version: 1, records: [parked] } }];
    await using _screen = await render(view(THREAD_A, "queued", hook, messages));
    await act(() => requireHook(hook).beginEdit({ runId: RUN, messageId, text, attachments: [] }));
    await requireHook(hook).saveEdit(
      { ...savedContent(`${text} please`), parkedContexts: [parked] },
      () => {},
    );
    expect(mocks.editQueuedRun).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          edit: expect.objectContaining({ context: { version: 1, records: [parked] } }),
        }),
      }),
    );
  });

  // Fork (Parked): the edit draft owns the message's parked chips, as it owns thread mentions.
  it("opens an edit with its parked chip, and saves without it once the chip is removed", async () => {
    const { hook } = setup();
    mocks.editQueuedRun.mockResolvedValue({ _tag: "Success" });
    const parked = parkedContextRecord({ id: 7, text: "Add a doctor check" }, THREAD_A.threadId);
    const messageId = MessageId.make("message-1");
    const text = `do ${formatInlineContextReference(parkedContextReference(parked))} now`;
    const messages = [{ id: messageId, text, context: { version: 1, records: [parked] } }];
    await using _screen = await render(view(THREAD_A, "queued", hook, messages));
    await act(() => requireHook(hook).beginEdit({ runId: RUN, messageId, text, attachments: [] }));
    const target = requireHook(hook).draftTarget;
    expect(useComposerDraftStore.getState().getComposerDraft(target)?.parkedContexts).toEqual([
      parked,
    ]);

    await act(() => useComposerDraftStore.getState().setParkedContexts(target, []));
    const draft = useComposerDraftStore.getState().getComposerDraft(target);
    expect(draft?.prompt).toBe("do now");
    await requireHook(hook).saveEdit(
      { ...savedContent(draft?.prompt ?? ""), parkedContexts: draft?.parkedContexts ?? [] },
      () => {},
    );
    expect(mocks.editQueuedRun).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          edit: expect.objectContaining({ context: { version: 1, records: [] } }),
        }),
      }),
    );
  });
});
