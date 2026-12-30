// Fork: what the chat view hands the fork's hook, and what it hands back, one case per rule that no
// case of the whole chat view holds. FORK.md, "The Tracker panel", "Parked items", "Mark unread from
// here", "Prompt cache row" and "Phone alerts".
import { RegistryContext } from "@effect/atom-react";
import { formatInlineContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  MessageId,
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  RunId,
} from "@t3tools/contracts/baseSchemas";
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
import {
  makeStreamingTimelineFixture,
  makeThreadFixture,
  makeThreadProjectionFixture,
} from "../../test-fixtures";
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
  hasPendingHandoff: false,
  pendingHandoffSelection: null,
  freshSessionPending: false,
  workspaceLayoutElement: null,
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
  // The server's snapshot for that thread is there to read: a draft reads none.
  expect(app.view().bannerItems).toEqual([]);
  expect(app.view().panel.counts).toEqual({ parked: 0, artifacts: 0 });
});

it("a viewer who may not operate the thread may not act on its decisions", async () => {
  await using app = await openView({ ...serverInput, canOperateThread: false });
  expect(app.view().decisionActions.canOperate).toBe(false);
});

it.each(["answeringPendingInput", "editingQueuedRun"] as const)(
  "the decision actions say so while %s",
  async (flag) => {
    await using app = await openView({ ...serverInput, [flag]: true });
    const { answeringPendingInput, editingQueuedRun } = app.view().decisionActions;
    expect({ answeringPendingInput, editingQueuedRun }).toEqual({
      answeringPendingInput: false,
      editingQueuedRun: false,
      [flag]: true,
    });
  },
);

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

it("reads the prompt cache for the next send: warm, or cold by a handoff, /clear, a model or a compaction", async () => {
  const projection = makeThreadProjectionFixture();
  const at = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
  const providerThreadId = ProviderThreadId.make("provider-thread");
  const warm: Input = {
    ...serverInput,
    activeProviderThread: { id: providerThreadId },
    pendingHandoffSelection: projection.thread.modelSelection,
    serverProjection: {
      ...projection,
      providerTurns: [
        {
          id: ProviderTurnId.make("provider-turn"),
          providerThreadId,
          nodeId: NodeId.make("node"),
          runAttemptId: null,
          nativeTurnRef: null,
          ordinal: 1,
          status: "completed",
          startedAt: at,
          completedAt: at,
          tokenUsage: {
            usedTokens: 50_000,
            inputTokens: 50_000,
            promptCacheTtlMs: 3_600_000,
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
      ],
    },
  };
  await using app = await openView(warm);
  expect(app.view().promptCache).toEqual({
    expiresAtMs: Date.parse("2026-01-01T01:00:00.000Z"),
    ttlMs: 3_600_000,
    coldBecause: null,
  });
  const compactedAt = DateTime.makeUnsafe("2026-01-01T00:10:00.000Z");
  const { base } = makeStreamingTimelineFixture();
  for (const [change, coldBecause] of [
    [{ hasPendingHandoff: true }, "handoff"],
    [{ freshSessionPending: true }, "fresh"],
    [
      {
        pendingHandoffSelection: { ...projection.thread.modelSelection, model: "gpt-5.5" },
      },
      "selection",
    ],
    [
      {
        serverCompactionRows: [
          {
            item: {
              ...base("compaction", RunId.make("run"), 0),
              type: "compaction",
              driver: null,
              completedAt: compactedAt,
              updatedAt: compactedAt,
            },
          },
        ],
      },
      "compacted",
    ],
  ] satisfies ReadonlyArray<readonly [Partial<Input>, string]>) {
    await app.show({ ...warm, ...change });
    expect(app.view().promptCache?.coldBecause).toBe(coldBecause);
  }
});
