// Fork: what the chat view hands the fork's hook, and what it hands back, one case per rule that no
// case of the whole chat view holds. FORK.md, "The Tracker panel", "Parked items", "Mark unread from
// here" and "Phone alerts".
import { RegistryContext } from "@effect/atom-react";
import { formatInlineContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ThreadDecisionsSnapshot } from "@t3tools/contracts/threadDecisions";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { createRef, type Ref, useImperativeHandle } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { parkedContextRecord, parkedContextReference } from "../../lib/composerContextRecords";
import { serverEnvironment } from "../../state/server";
import { makeThreadFixture, makeThreadProjectionFixture } from "../../test-fixtures";
import type { ChatComposerHandle } from "./ChatComposer";
import { useForkChatView } from "./useForkChatView";

type Input = Parameters<typeof useForkChatView>[0];
type View = ReturnType<typeof useForkChatView>;

const thread = makeThreadFixture();
const threadRef = scopeThreadRef(thread.environmentId, thread.id);

/** One open question, two open parked items and three artifacts. */
const decisions: ThreadDecisionsSnapshot = {
  threadId: thread.id,
  questions: [
    {
      label: "Q4",
      keyWords: "cache database",
      question: "Which database?",
      pick: "SQLite",
      reason: "one file",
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
    },
  ],
  decidedWithoutAsking: [],
  openCount: 1,
  parked: [],
  parkedOpenCount: 2,
  artifacts: [],
  artifactCount: 3,
  hiddenArtifacts: [],
  hiddenArtifactCount: 0,
  lastTypedMessageRead: null,
  readBackCount: 0,
  readBack: null,
  pinned: [],
  unreadLines: [],
};

/** A thread of the server, open and loaded, whose user may act on it. */
const serverInput: Input = {
  routeKind: "server",
  routeThreadRef: threadRef,
  activeThread: thread,
  activeThreadRef: threadRef,
  serverThread: thread,
  threadLoaded: true,
  canOperateThread: true,
  composerRef: { current: null },
  promptRef: { current: "" },
  composerDraftTarget: threadRef,
  threadDraftTarget: threadRef,
  editingQueuedRun: false,
  answeringPendingInput: false,
  focusComposer: () => {},
  cwd: "/workspace/render",
  serverProjection: makeThreadProjectionFixture(),
  serverConversationRows: [],
  serverCompactionRows: [],
  optimisticUserMessages: [],
  activeProviderThread: null,
  pendingHandoff: null,
  pendingHandoffSelection: null,
  freshSessionPending: false,
};
/** A new thread's draft: it has a thread to show, as ChatView gives it one, and no shell. */
const draftInput: Input = { ...serverInput, routeKind: "draft", serverThread: null };

function Harness({ input, viewRef }: { readonly input: Input; readonly viewRef: Ref<View> }) {
  const view = useForkChatView(input);
  useImperativeHandle(viewRef, () => view);
  return null;
}

/** Runs the hook with the server's snapshot already read. */
async function openView(input: Input, snapshot = decisions) {
  const registry = AtomRegistry.make({
    initialValues: [
      [
        serverEnvironment.threadDecisionsLive({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        }),
        AsyncResult.success(snapshot),
        // The snapshot stands in for the subscription, which has no server here.
        { skipInitialRun: true },
      ],
    ],
  });
  const viewRef = createRef<View>();
  const ui = (next: Input) => (
    <RegistryContext value={registry}>
      <Harness input={next} viewRef={viewRef} />
    </RegistryContext>
  );
  const screen = await render(ui(input));
  return {
    view: () => {
      if (viewRef.current === null) throw new Error("The hook has not run");
      return viewRef.current;
    },
    show: (next: Input) => screen.rerender(ui(next)),
    [Symbol.asyncDispose]: async () => {
      await screen[Symbol.asyncDispose]();
      registry.dispose();
    },
  };
}

it("takes a never-visited thread's watermark only once its detail has loaded", async () => {
  await using app = await openView({ ...serverInput, threadLoaded: false });
  expect(app.view().timeline.unreadMarker).toBeNull();
  await app.show(serverInput);
  expect(app.view().timeline.unreadMarker).toEqual({
    threadKey: scopedThreadKey(threadRef),
    since: null,
    last: null,
  });
});

it.each([true, false])(
  "tells the timeline whether the latest run was quiet (%s)",
  async (quiet) => {
    const source = { ...thread.source, latestRunQuiet: quiet };
    await using app = await openView({ ...serverInput, serverThread: { ...thread, source } });
    expect(app.view().timeline.latestRunQuiet).toBe(quiet);
  },
);

it("a thread of the server counts input as seen, offers the fork's tabs and can park", async () => {
  await using app = await openView(serverInput);
  expect(app.view().phoneAlertsChat).toBe(`${threadRef.environmentId}/${threadRef.threadId}`);
  expect(app.view().panel.addActions).toHaveLength(3);
  expect(app.view().composer.parkAvailable).toBe(true);
  expect(app.view().decisionActions.canOperate).toBe(true);
});

it("a draft has no thread to count as seen, no fork tabs, nothing to park and no decision to act on", async () => {
  await using app = await openView(draftInput);
  expect(app.view().phoneAlertsChat).toBeUndefined();
  expect(app.view().panel.addActions).toEqual([]);
  expect(app.view().composer.parkAvailable).toBe(false);
  expect(app.view().decisionActions.canOperate).toBe(false);
});

it("a viewer who may not operate the thread may not act on its decisions", async () => {
  await using app = await openView({ ...serverInput, canOperateThread: false });
  expect(app.view().decisionActions.canOperate).toBe(false);
});

it("counts the open parked items and the artifacts beside their tabs", async () => {
  await using app = await openView(serverInput);
  expect(app.view().panel.counts).toEqual({ parked: 2, artifacts: 3 });
});

it("the question card resolves its files in the chat's folder", async () => {
  await using app = await openView(serverInput);
  expect(app.view().bannerItems).toHaveLength(1);
  expect(app.view().bannerItems[0]?.content).toHaveProperty("props.cwd", "/workspace/render");
});

it("an answer put in the draft moves focus to the composer, unless the caller keeps it", async () => {
  const focusComposer = vi.fn();
  const insertTextAtEnd = vi.fn<ChatComposerHandle["insertTextAtEnd"]>(() => true);
  const composer: Partial<ChatComposerHandle> = {
    getSendContext: () => ({ prompt: "" }) as ReturnType<ChatComposerHandle["getSendContext"]>,
    insertTextAtEnd,
  };
  await using app = await openView({
    ...serverInput,
    composerRef: { current: composer as ChatComposerHandle },
    focusComposer,
  });
  expect(app.view().decisionActions.insert("Q4: SQLite", { focus: false })).toBe(true);
  expect(insertTextAtEnd).toHaveBeenLastCalledWith("Q4: SQLite", { focus: false });
  expect(focusComposer).not.toHaveBeenCalled();
  expect(app.view().decisionActions.insert("Q4: SQLite")).toBe(true);
  expect(insertTextAtEnd).toHaveBeenLastCalledWith("Q4: SQLite", { focus: true });
  expect(focusComposer).toHaveBeenCalledOnce();
});

it("a chip in the thread's own draft locks its item while a queued message is edited", async () => {
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  const record = parkedContextRecord({ id: 7, text: "Add a doctor check" }, threadRef.threadId);
  const store = useComposerDraftStore.getState();
  store.setPrompt(
    threadRef,
    `do ${formatInlineContextReference(parkedContextReference(record))} now`,
  );
  store.setParkedContexts(threadRef, [record]);
  await using app = await openView({
    ...serverInput,
    composerDraftTarget: DraftId.make("queued-edit:fork-view"),
    editingQueuedRun: true,
  });
  expect(app.view().decisionActions.parked.inDraft).toEqual([7]);
});

it("holds the questions while a sent message is only in the projection, until the server has read it", async () => {
  const sent: NonNullable<Input["serverProjection"]>["messages"][number] = {
    id: "sent",
    role: "user",
    createdBy: "user",
    runId: null,
    createdAt: DateTime.makeUnsafe("2026-01-01T00:05:00.000Z"),
  };
  const input: Input = {
    ...serverInput,
    serverProjection: { ...makeThreadProjectionFixture(), messages: [sent] },
  };
  await using held = await openView(input);
  expect(held.view().decisionActions.questionsHeld).toBe(true);
  expect(held.view().bannerItems).toEqual([]);

  await using read = await openView(input, {
    ...decisions,
    lastTypedMessageRead: MessageId.make(sent.id),
  });
  expect(read.view().decisionActions.questionsHeld).toBe(false);
  expect(read.view().bannerItems).toHaveLength(1);
});
