// oxlint-disable t3code/no-mock-soup-in-tests -- a fork test from before upstream banned mocks in new tests (6068); upstream grandfathers its own the same way (legacy-mock-soup-allowlist.json).
// Fork (Pinned messages, MAIN-144). FORK.md, "Pinned messages".
import "~/index.css";

import {
  EnvironmentId,
  MessageId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  ThreadDecisionQuestion,
  ThreadDecisionsSnapshot,
  ThreadPinnedMessage,
} from "@t3tools/contracts/threadDecisions";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { LegendListRef } from "@legendapp/list/react";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { createRef, type ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import type { StoreApi, UseBoundStore } from "zustand";
import { userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  // The snapshot the subscription delivers; a store, so a change renders its readers as the real one does.
  snapshot: null as unknown as UseBoundStore<
    StoreApi<{ readonly value: ThreadDecisionsSnapshot | null }>
  >,
  setPinned: vi.fn(),
  navigate: vi.fn(),
  // Set once the modules load: the atoms and command these tests stand in for.
  decisionsAtom: null as unknown,
}));
// The thread's decisions snapshot is stubbed at its atom, so the app's query hook reads it as it would;
// every other atom is the app's own.
import { emulateDevice, PHONE } from "../../../test/touchDevice";
vi.mock(import("@effect/atom-react"), async (importOriginal) => {
  const original = await importOriginal();
  const { AsyncResult } = await import("effect/reactivity");
  const { create } = await import("zustand");
  state.snapshot = create<{ readonly value: ThreadDecisionsSnapshot | null }>(() => ({
    value: null,
  }));
  return {
    ...original,
    useAtomValue: ((atom: Parameters<typeof original.useAtomValue>[0]) =>
      atom === state.decisionsAtom
        ? AsyncResult.success(state.snapshot((current) => current.value))
        : original.useAtomValue(atom)) as never,
  };
});
// Only Pin and Unpin run a command in these tests.
vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: (() => state.setPinned) as never,
}));
vi.mock(import("@tanstack/react-router"), async (importOriginal) => ({
  ...(await importOriginal()),
  useNavigate: (() => state.navigate) as never,
}));

import { assistantCitationFromLocation } from "~/lib/assistantCitationNavigation";
import { takeUses } from "~/forkUse";
import { serverEnvironment } from "~/state/server";
import { act, fakeTimers, render } from "../../../test/render";
import type { TimelineEntry } from "../../session-logic";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { useDecisionsPanelTab } from "./decisionsPanelTabStore";
import { MessagesTimeline, type MessagesTimelineHistoryControls } from "./MessagesTimeline";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { type ThreadDecisionActions, ThreadDecisionsPanel } from "./ThreadDecisions";
import { LANDED_HIGHLIGHT_MS, usePinnedJumpStore } from "./pinnedJumpStore";
import { usePinnedJump } from "./ThreadPinned";
import { linkedThreadTimelineKey } from "../../linkedThreadSurface";
import { isRightPanelOpen, useRightPanelStore } from "../../rightPanelStore";
import { useThreadPopoutStore } from "../../threadPopoutStore";

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const threadRef = { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("thread-pins") };
state.decisionsAtom = serverEnvironment.threadDecisionsLive({
  environmentId: ENVIRONMENT_ID,
  input: { threadId: threadRef.threadId },
});

// A fixed clock: the rows' relative times read from it.
const NOW = Date.UTC(2026, 10, 29, 12);
vi.setSystemTime(NOW);
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const snapshotOf = (pinned: ReadonlyArray<ThreadPinnedMessage>): ThreadDecisionsSnapshot => ({
  threadId: threadRef.threadId,
  questions: [],
  decidedWithoutAsking: [],
  openCount: 0,
  parked: [],
  parkedOpenCount: 0,
  artifacts: [],
  artifactCount: 0,
  hiddenArtifacts: [],
  hiddenArtifactCount: 0,
  lastTypedMessageRead: null,
  readBackCount: 0,
  readBack: null,
  pinned,
  unreadLines: [],
});

const pinOf = (
  id: string,
  role: ThreadPinnedMessage["role"],
  firstLine: string,
  minutes: number,
  more: Partial<Pick<ThreadPinnedMessage, "pinnedBy" | "kind">> = {},
): ThreadPinnedMessage => ({
  messageId: MessageId.make(id),
  role,
  firstLine,
  createdAt: minutesAgo(minutes),
  pinnedBy: "user",
  kind: "message",
  ...more,
});

/** What the subscription delivers next. */
const pinsAre = (pinned: ReadonlyArray<ThreadPinnedMessage>) =>
  act(() => state.snapshot.setState({ value: snapshotOf(pinned) }));

const reset = (pinned: ReadonlyArray<ThreadPinnedMessage>) => {
  state.snapshot.setState({ value: snapshotOf(pinned) });
  state.setPinned.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
  state.navigate.mockReset();
};

const chatMessage = (id: string, role: "user" | "assistant", text: string) => ({
  id: MessageId.make(id),
  role,
  text,
  runId: RunId.make(`run-${id}`),
  createdAt: minutesAgo(10),
  updatedAt: minutesAgo(10),
  streaming: false,
});

// As session-logic keys them: an entry, and its row, by the message's id.
const entry = (id: string, role: "user" | "assistant", text = id) =>
  ({
    id,
    kind: "message",
    createdAt: minutesAgo(10),
    message: chatMessage(id, role, text),
  }) satisfies TimelineEntry;

const row = (id: string, role: "user" | "assistant") =>
  ({
    kind: "message",
    id,
    createdAt: minutesAgo(10),
    message: chatMessage(id, role, id),
    showAssistantMeta: role === "assistant",
    showAssistantCopyButton: role === "assistant",
    assistantCopyStreaming: false,
  }) satisfies MessagesTimelineRow;

/**
 * Every control, so one that upstream adds is a type error here. 5580's `gaps` was one more place a
 * message can wait unloaded, and the jump said such a pin was gone: read a new one in ThreadPinned's
 * `unloaded` when it is another, then name it here.
 */
const history = (
  hasMoreHistory: boolean,
  onLoadEarlier: MessagesTimelineHistoryControls["onLoadEarlier"] = () => {},
): Required<MessagesTimelineHistoryControls> => ({
  hasMoreHistory,
  loading: false,
  error: null,
  onLoadEarlier,
  gaps: [],
  onLoadGap: async () => {},
});

const actions: ThreadDecisionActions = {
  canOperate: true,
  insert: () => true,
  sendDraft: async () => true,
  focusLine: () => {},
  removeLine: () => {},
  replaceLine: () => false,
  draftTarget: threadRef,
  answeringPendingInput: false,
  editingQueuedRun: false,
  inDraft: {},
  parked: { inDraft: [], attach: () => true },
  reopen: { isPending: () => false, start: () => {} },
  dismiss: { isPending: () => false, start: () => {} },
  questionsHeld: false,
};

/** The Tracker beside the open thread's timeline, as ChatView has them: the timeline runs the jump. */
const Tracker = (props: {
  readonly entries: ReadonlyArray<TimelineEntry>;
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  readonly history: MessagesTimelineHistoryControls;
  readonly onScroll: (index: number) => void;
  readonly ready?: boolean;
  readonly openFold?: (messageId: string) => boolean;
}) => {
  usePinnedJump({
    threadKey: scopedThreadKey(threadRef),
    entries: props.entries,
    rows: props.rows,
    historyControls: props.history,
    ready: props.ready ?? true,
    scrollToRowIndex: props.onScroll,
    openFoldHolding: props.openFold ?? (() => false),
  });
  return (
    <SharedTooltipProvider>
      <ThreadDecisionsPanel threadRef={threadRef} actions={actions} />
    </SharedTooltipProvider>
  );
};

const refused = (message: string) => AsyncResult.failure(Cause.fail(new Error(message)));

const U1 = pinOf("u1", "user", "Ship **it** now", 5);
const A1 = pinOf("a1", "assistant", "# The plan", 3);

it("lists pins in chat order with first line, author and time, under their count", async () => {
  reset([U1, A1]);
  useDecisionsPanelTab.setState({ tab: "questions" });
  await using screen = await render(
    <Tracker entries={[]} rows={[]} history={history(false)} onScroll={() => {}} />,
  );
  await screen.getByRole("button", { name: "Messages", exact: true }).click();
  const rows = screen.getByRole("button", { name: /^Show in the chat: / });
  await expect
    .poll(() => rows.elements().map((element) => element.getAttribute("aria-label")))
    .toEqual([
      "Show in the chat: Ship it now, by you, 5m ago",
      "Show in the chat: The plan, by the agent, 3m ago",
    ]);
  expect(rows.elements().map((element) => element.textContent)).toEqual([
    "You·5m agoShip it now",
    "Agent·3m agoThe plan",
  ]);
  const heading = screen.getByRole("heading", { name: "Pinned", exact: true });
  expect(heading.element().parentElement?.textContent).toBe("Pinned2");
  await expect.element(screen.getByRole("button", { name: "Unpin: Ship it now" })).toBeVisible();

  await pinsAre([]);
  await expect.element(heading).not.toBeInTheDocument();
  await expect
    .element(screen.getByText(/^Pin a message from its actions in the chat/))
    .toBeVisible();
});

it("shows an agent pin through the citation reveal and scrolls the timeline to yours", async () => {
  reset([U1, A1]);
  useDecisionsPanelTab.setState({ tab: "pinned" });
  const onScroll = vi.fn();
  const entries = [entry("u0", "user"), entry("u1", "user"), entry("a1", "assistant")];
  const rows = [row("u0", "user"), row("u1", "user"), row("a1", "assistant")];
  await using screen = await render(
    <Tracker entries={entries} rows={rows} history={history(false)} onScroll={onScroll} />,
  );
  // By keyboard: the row is a button.
  await act(async () =>
    (
      screen.getByRole("button", { name: /^Show in the chat: The plan/ }).element() as HTMLElement
    ).focus(),
  );
  await userEvent.keyboard("{Enter}");
  expect(state.navigate).toHaveBeenCalledTimes(1);
  const target = state.navigate.mock.calls[0]?.[0] as { hash: string; params: object };
  expect(target.params).toEqual({ environmentId: ENVIRONMENT_ID, threadId: threadRef.threadId });
  expect(assistantCitationFromLocation(`/#${target.hash}`)).toMatchObject({
    threadId: threadRef.threadId,
    messageId: "a1",
    text: "The plan",
  });
  expect(onScroll).not.toHaveBeenCalled();

  takeUses();
  await screen.getByRole("button", { name: /^Show in the chat: Ship it now/ }).click();
  await expect.poll(() => onScroll.mock.calls).toEqual([[1]]);
  expect(takeUses()).toEqual([{ feature: "pinned-jump", count: 1 }]);
  expect(state.navigate).toHaveBeenCalledTimes(1);
});

// The window's own router only raises the window, and the main one shows a placeholder for the thread.
it("shows an agent pin of a thread in its own window in that window", async () => {
  reset([A1]);
  useDecisionsPanelTab.setState({ tab: "pinned" });
  const key = scopedThreadKey(threadRef);
  // The desktop app's window, here a small one under a finger.
  const popout = { document: { hasFocus: () => true }, matchMedia: () => ({ matches: true }) };
  useThreadPopoutStore.setState({
    popouts: [{ key, threadRef, window: popout } as never],
    citations: {},
  });
  useRightPanelStore.getState().open(threadRef, "decisions");
  useRightPanelStore.getState().setMaximized(threadRef, true);
  using _popout = {
    [Symbol.dispose]: () => useThreadPopoutStore.setState({ popouts: [], citations: {} }),
  };
  await using screen = await render(
    <Tracker
      entries={[entry("a1", "assistant")]}
      rows={[row("a1", "assistant")]}
      history={history(false)}
      onScroll={vi.fn()}
    />,
  );
  await screen.getByRole("button", { name: /^Show in the chat: The plan/ }).click();
  expect(useThreadPopoutStore.getState().citations[key]?.citation).toMatchObject({
    messageId: "a1",
    text: "The plan",
  });
  // It made room by that window's own size and pointer, not by the main one's.
  expect(isRightPanelOpen(threadRef)).toBe(false);
  expect(state.navigate).not.toHaveBeenCalled();
});

// A quote that renders to nothing is no citation: Show in the chat jumps to the message instead, from
// a Decided heading as from an agent's pin (Fable's P3-1, PR #36).
it("shows a reply whose quote renders to nothing by the message-level jump", async () => {
  const empty = pinOf("a1", "assistant", "<br>", 3);
  reset([empty]);
  state.snapshot.setState({
    value: {
      ...snapshotOf([empty]),
      decidedWithoutAsking: [
        {
          messageId: MessageId.make("a1"),
          ordinal: 0,
          text: "<br>",
          createdAt: minutesAgo(3),
          vetoed: false,
          origin: "reply",
        },
      ],
    },
  });
  useDecisionsPanelTab.setState({ tab: "decisions" });
  const onScroll = vi.fn();
  await using screen = await render(
    <Tracker
      entries={[entry("u1", "user"), entry("a1", "assistant")]}
      rows={[row("u1", "user"), row("a1", "assistant")]}
      history={history(false)}
      onScroll={onScroll}
    />,
  );
  await screen
    .getByRole("button", {
      name: "Show the decided without asking · latest reply in the chat",
      exact: true,
    })
    .click();
  await expect.poll(() => onScroll.mock.calls).toEqual([[1]]);

  await screen.getByRole("button", { name: "Messages", exact: true }).click();
  await screen.getByRole("button", { name: /^Show in the chat: .*, by the agent/ }).click();
  await expect.poll(() => onScroll.mock.calls).toEqual([[1], [1]]);
  expect(state.navigate).not.toHaveBeenCalled();
});

// Fork (Questions and decisions, "Show for an asked question"): an asking's Show jumps to its run's
// reply, which need not quote the questions, so by message, opening the fold that holds it.
it("shows an asking's run reply by the message-level jump, and none while its run has no reply", async () => {
  const askedWith = (reply: string | null): ThreadDecisionsSnapshot => {
    const asked: ThreadDecisionQuestion = {
      label: "Q7",
      keyWords: "cache database",
      question: "Which database should the cache use?",
      pick: "SQLite",
      reason: "nothing else needs a server",
      sourceMessageId: MessageId.make("ask-1"),
      askedAt: minutesAgo(3),
      state: "open",
      answerText: null,
      answerMessageId: null,
      resolvedAt: null,
      settledByAgent: false,
      origin: "tool",
      options: [{ label: "SQLite" }, { label: "Postgres" }],
      context: null,
      blocks: null,
      oneWay: false,
      matchedOption: null,
      askedInRun: "run-a1",
      askedInRunReply: reply === null ? null : MessageId.make(reply),
      settledHow: null,
      staleAfter: null,
    };
    return { ...snapshotOf([]), questions: [asked], openCount: 1 };
  };
  reset([]);
  state.snapshot.setState({ value: askedWith(null) });
  useDecisionsPanelTab.setState({ tab: "questions" });
  const onScroll = vi.fn();
  const openFold = vi.fn(() => true);
  const fold = {
    kind: "turn-fold",
    id: "turn-fold:run-a1",
    createdAt: minutesAgo(20),
    runId: RunId.make("run-a1"),
    label: "Worked",
    expanded: false,
  } satisfies MessagesTimelineRow;
  await using screen = await render(
    <Tracker
      entries={[entry("u1", "user"), entry("a1", "assistant"), entry("a2", "assistant")]}
      rows={[row("u1", "user"), fold, row("a2", "assistant")]}
      history={history(false)}
      onScroll={onScroll}
      openFold={openFold}
    />,
  );
  await expect.element(screen.getByText("Latest asking", { exact: true })).toBeVisible();
  expect(screen.getByRole("button", { name: /^Show the .* in the chat$/ }).elements()).toHaveLength(
    0,
  );

  await act(() => state.snapshot.setState({ value: askedWith("a1") }));
  await screen
    .getByRole("button", { name: "Show the latest asking in the chat", exact: true })
    .click();
  await expect.poll(() => openFold.mock.calls).toEqual([["a1"]]);
  expect(state.navigate).not.toHaveBeenCalled();
});

it("pages history back to a pin of yours not yet loaded, and says so when it is not there", async () => {
  const OLD = pinOf("u0", "user", "From long ago", 60);
  reset([OLD]);
  useDecisionsPanelTab.setState({ tab: "pinned" });
  const onScroll = vi.fn();
  const onLoadEarlier = vi.fn();
  const later = [entry("u1", "user")];
  const laterRows = [row("u1", "user")];
  const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
  await using screen = await render(
    <Tracker
      entries={later}
      rows={laterRows}
      history={history(true, onLoadEarlier)}
      onScroll={onScroll}
    />,
  );
  await screen.getByRole("button", { name: /^Show in the chat: From long ago/ }).click();
  await expect.poll(() => onLoadEarlier.mock.calls).toEqual([["u0"]]);
  // A render before the page starts loading (its controls rebuilt, `loading` still false) waits for it.
  await screen.rerender(
    <Tracker
      entries={later}
      rows={laterRows}
      history={history(true, onLoadEarlier)}
      onScroll={onScroll}
    />,
  );
  expect(add).not.toHaveBeenCalled();
  expect(onLoadEarlier).toHaveBeenCalledTimes(1);
  // The page arrives with the message: the jump scrolls to it.
  await screen.rerender(
    <Tracker
      entries={[entry("u0", "user"), ...later]}
      rows={[row("u0", "user"), ...laterRows]}
      history={history(false, onLoadEarlier)}
      onScroll={onScroll}
    />,
  );
  await expect.poll(() => onScroll.mock.calls).toEqual([[0]]);

  // With no history left and the message absent (removed since), it says so.
  await screen.rerender(
    <Tracker entries={later} rows={laterRows} history={history(false)} onScroll={onScroll} />,
  );
  await screen.getByRole("button", { name: /^Show in the chat: From long ago/ }).click();
  await expect
    .poll(() => add.mock.calls.map(([toast]) => toast.title))
    .toEqual(["This message is not in the chat"]);
  expect(onScroll).toHaveBeenCalledTimes(1);
  add.mockRestore();
});

it("asks for a pin of yours in a gap an earlier jump left, with no history above the top", async () => {
  // Since 5580 a jump loads the page around its target (detached), which can reach the thread's
  // start and leave a gap below it: hasMoreHistory is false, yet the message is still there to load.
  const MID = pinOf("u1", "user", "From the middle", 30);
  reset([MID]);
  useDecisionsPanelTab.setState({ tab: "pinned" });
  const onScroll = vi.fn();
  const onLoadEarlier = vi.fn();
  const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
  const around = [entry("u0", "user"), entry("u2", "user")];
  const aroundRows = [row("u0", "user"), row("u2", "user")];
  const gapped = {
    ...history(false, onLoadEarlier),
    gaps: [{ seamItemId: "u2", ordinal: 2 }],
  };
  await using screen = await render(
    <Tracker entries={around} rows={aroundRows} history={gapped} onScroll={onScroll} />,
  );
  await screen.getByRole("button", { name: /^Show in the chat: From the middle/ }).click();
  await expect.poll(() => onLoadEarlier.mock.calls).toEqual([["u1"]]);
  expect(add).not.toHaveBeenCalled();
  // The gap's page arrives with the message: the jump scrolls to it.
  await screen.rerender(
    <Tracker
      entries={[entry("u0", "user"), entry("u1", "user"), entry("u2", "user")]}
      rows={[row("u0", "user"), row("u1", "user"), row("u2", "user")]}
      history={history(false, onLoadEarlier)}
      onScroll={onScroll}
    />,
  );
  await expect.poll(() => onScroll.mock.calls).toEqual([[1]]);
  expect(add).not.toHaveBeenCalled();
  add.mockRestore();
});

it("asks for a reply a cold open deferred into a turn fold, with no history above the top", async () => {
  // Since 5864 a finished turn's interim replies wait behind a deferred-turn anchor until a page opens it.
  const HIDDEN = pinOf("a1", "assistant", "<br>", 30);
  reset([HIDDEN]);
  useDecisionsPanelTab.setState({ tab: "pinned" });
  const onScroll = vi.fn();
  const onLoadEarlier = vi.fn();
  const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
  const time = DateTime.makeUnsafe(minutesAgo(40));
  const anchor = {
    id: "w1",
    kind: "work",
    createdAt: minutesAgo(40),
    entry: {
      id: "w1",
      createdAt: minutesAgo(40),
      label: "Ran command",
      tone: "tool",
      runId: RunId.make("run-a1"),
      projectedItem: {
        position: 1,
        visibility: "local",
        sourceThreadId: threadRef.threadId,
        sourceItemId: TurnItemId.make("w1"),
        item: {
          id: TurnItemId.make("w1"),
          threadId: threadRef.threadId,
          runId: RunId.make("run-a1"),
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed",
          title: "Run checks",
          startedAt: time,
          completedAt: time,
          updatedAt: time,
          type: "command_execution",
          input: "vp test run",
          exitCode: 0,
          deferredWork: { cursor: "cursor", itemCount: 40, lastOrdinal: 41, deferredTurn: true },
        },
      },
    },
  } satisfies TimelineEntry;
  const folded = [entry("u1", "user"), anchor, entry("a2", "assistant")];
  const foldedRows = [row("u1", "user"), row("a2", "assistant")];
  await using screen = await render(
    <Tracker
      entries={folded}
      rows={foldedRows}
      history={history(false, onLoadEarlier)}
      onScroll={onScroll}
    />,
  );
  await screen.getByRole("button", { name: /^Show in the chat: .*, by the agent/ }).click();
  await expect.poll(() => onLoadEarlier.mock.calls).toEqual([["a1"]]);
  expect(add).not.toHaveBeenCalled();
  // The page opens the fold with the reply: the jump scrolls to it.
  await screen.rerender(
    <Tracker
      entries={[entry("u1", "user"), entry("a1", "assistant"), entry("a2", "assistant")]}
      rows={[row("u1", "user"), row("a1", "assistant"), row("a2", "assistant")]}
      history={history(false, onLoadEarlier)}
      onScroll={onScroll}
    />,
  );
  await expect.poll(() => onScroll.mock.calls).toEqual([[1]]);
  expect(add).not.toHaveBeenCalled();
  add.mockRestore();
});

it("opens the fold holding a jump's message and lands on its row, or on the fold when none opens", async () => {
  reset([]);
  const onScroll = vi.fn();
  const openFold = vi.fn(() => true);
  const entries = [entry("u1", "user"), entry("a1", "assistant"), entry("a2", "assistant")];
  const fold = {
    kind: "turn-fold",
    id: "turn-fold:run-a1",
    createdAt: minutesAgo(20),
    runId: RunId.make("run-a1"),
    label: "Worked",
    expanded: false,
  } satisfies MessagesTimelineRow;
  const tracker = (rows: ReadonlyArray<MessagesTimelineRow>, open = openFold) => (
    <Tracker
      entries={entries}
      rows={rows}
      history={history(false)}
      onScroll={onScroll}
      openFold={open}
    />
  );
  await using screen = await render(tracker([row("u1", "user"), fold, row("a2", "assistant")]));
  await act(async () => usePinnedJumpStore.getState().start(scopedThreadKey(threadRef), "a1"));
  await expect.poll(() => openFold.mock.calls).toEqual([["a1"]]);
  expect(onScroll).not.toHaveBeenCalled();
  // The fold opened: the reply has its own row, and the jump lands there.
  await screen.rerender(
    tracker([row("u1", "user"), fold, row("a1", "assistant"), row("a2", "assistant")]),
  );
  await expect.poll(() => onScroll.mock.calls).toEqual([[2]]);
  expect(usePinnedJumpStore.getState().landed?.rowId).toBe("a1");

  // A fold that does not open: the jump lands on it.
  onScroll.mockClear();
  const stays = vi.fn(() => false);
  await screen.rerender(tracker([row("u1", "user"), fold, row("a2", "assistant")], stays));
  await act(async () => usePinnedJumpStore.getState().start(scopedThreadKey(threadRef), "a1"));
  await expect.poll(() => onScroll.mock.calls).toEqual([[1]]);
  expect(stays).toHaveBeenCalledTimes(1);
  expect(usePinnedJumpStore.getState().landed?.rowId).toBe("turn-fold:run-a1");
});

it("ends a jump whose page fails, saying why, and reads no error left from before its load", async () => {
  const MID = pinOf("u1", "user", "From the middle", 30);
  reset([MID]);
  useDecisionsPanelTab.setState({ tab: "pinned" });
  const onScroll = vi.fn();
  const onLoadEarlier = vi.fn();
  const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
  const around = [entry("u0", "user"), entry("u2", "user")];
  const aroundRows = [row("u0", "user"), row("u2", "user")];
  const gapped = (state: { loading?: boolean; error?: string | null }) => ({
    ...history(false, onLoadEarlier),
    gaps: [{ seamItemId: "u2", ordinal: 2 }],
    loading: state.loading ?? false,
    error: state.error ?? null,
  });
  const tracker = (state: { loading?: boolean; error?: string | null }) => (
    <Tracker entries={around} rows={aroundRows} history={gapped(state)} onScroll={onScroll} />
  );
  await using screen = await render(tracker({ error: "earlier failure" }));
  await screen.getByRole("button", { name: /^Show in the chat: From the middle/ }).click();
  await expect.poll(() => onLoadEarlier.mock.calls).toEqual([["u1"]]);
  // The error from before this page's load is not its: the jump waits for the page.
  await screen.rerender(tracker({ error: "earlier failure" }));
  expect(add).not.toHaveBeenCalled();
  await screen.rerender(tracker({ loading: true }));
  // The page fails: the jump ends, says why, and asks for it no more.
  await screen.rerender(tracker({ error: "x" }));
  await expect
    .poll(() => add.mock.calls.map(([toast]) => [toast.title, toast.description]))
    .toEqual([["This message is not in the chat", "x"]]);
  expect(onLoadEarlier).toHaveBeenCalledTimes(1);
  expect(onScroll).not.toHaveBeenCalled();
  add.mockRestore();
});

it("unpins from the tab, moving focus to the next row, and to the tab once none is left", async () => {
  reset([U1, A1]);
  useDecisionsPanelTab.setState({ tab: "pinned" });
  await using screen = await render(
    <Tracker entries={[]} rows={[]} history={history(false)} onScroll={() => {}} />,
  );
  await screen.getByRole("button", { name: "Unpin: Ship it now" }).click();
  expect(state.setPinned).toHaveBeenCalledWith({
    environmentId: ENVIRONMENT_ID,
    input: { threadId: threadRef.threadId, messageId: "u1", pinned: false, kind: "message" },
  });
  await pinsAre([A1]);
  await expect
    .element(screen.getByRole("button", { name: /^Show in the chat: The plan/ }))
    .toHaveFocus();

  await screen.getByRole("button", { name: "Unpin: The plan" }).click();
  await pinsAre([]);
  await expect.element(screen.getByRole("button", { name: "Messages", exact: true })).toHaveFocus();
});

it("leaves focus where the owner went before the server took the Unpin", async () => {
  reset([U1, A1]);
  const accepted = Promise.withResolvers<{ _tag: "Success"; value: undefined }>();
  state.setPinned.mockReturnValue(accepted.promise);
  useDecisionsPanelTab.setState({ tab: "pinned" });
  await using screen = await render(
    <>
      <textarea aria-label="Message" />
      <Tracker entries={[]} rows={[]} history={history(false)} onScroll={() => {}} />
    </>,
  );
  await screen.getByRole("button", { name: "Unpin: Ship it now" }).click();
  const message = screen.getByRole("textbox", { name: "Message" });
  await message.click();
  await act(async () => accepted.resolve({ _tag: "Success", value: undefined }));
  await pinsAre([A1]);
  await expect
    .element(screen.getByRole("button", { name: "Unpin: Ship it now" }))
    .not.toBeInTheDocument();
  await expect.element(message).toHaveFocus();
});

it("says so when Unpin fails, and moves no focus later", async () => {
  reset([U1, A1]);
  state.setPinned.mockResolvedValue(refused("Server unreachable"));
  useDecisionsPanelTab.setState({ tab: "pinned" });
  const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
  await using screen = await render(
    <Tracker entries={[]} rows={[]} history={history(false)} onScroll={() => {}} />,
  );
  const unpin = screen.getByRole("button", { name: "Unpin: Ship it now" });
  await unpin.click();
  await expect
    .poll(() => add.mock.calls.map(([toast]) => [toast.title, toast.description]))
    .toEqual([["Could not unpin this message", "Server unreachable"]]);
  // The row stayed: a later render leaves focus on its Unpin.
  await pinsAre([U1, A1]);
  await expect.element(unpin).toHaveFocus();
  add.mockRestore();
});

type TimelineProps = ComponentProps<typeof MessagesTimeline>;

const timelineProps = (entries: TimelineProps["timelineEntries"]): TimelineProps => ({
  isWorking: false,
  listRef: createRef<LegendListRef | null>(),
  latestRun: null,
  turnDiffSummaries: [],
  runs: [],
  routeThreadKey: scopedThreadKey(threadRef),
  onOpenThread: () => {},
  supportsConversationRollback: false,
  onRevertToTurnCount: () => {},
  isRevertingCheckpoint: false,
  onImageExpand: () => {},
  activeThreadEnvironmentId: ENVIRONMENT_ID,
  markdownCwd: undefined,
  resolvedTheme: "light",
  timestampFormat: "locale",
  workspaceRoot: undefined,
  anchorMessageId: null,
  onAnchorReady: () => {},
  onAnchorSizeChanged: () => {},
  contentInsetEndAdjustment: 0,
  emptyPlaceholderInset: 0,
  liveFollowEnabled: true,
  onIsAtEndChange: () => {},
  canOperateThread: true,
  timelineEntries: entries,
});

it("puts Pin with each message's actions, yours and the agent's, and it reads Unpin once pinned", async () => {
  reset([]);
  const props = timelineProps([entry("u1", "user", "Ship it"), entry("a1", "assistant", "Done")]);
  const container = document.createElement("div");
  container.style.cssText = "height: 800px; width: 900px; display: flex; flex-direction: column;";
  // Disposed when the test ends; its rows are read from the container.
  await using _screen = await render(
    <SharedTooltipProvider>
      <MessagesTimeline {...props} />
    </SharedTooltipProvider>,
    { container },
  );
  // The timeline's rows are found by their buttons' names, as the Mark unread cases find theirs.
  const named = (label: string) => [
    ...container.querySelectorAll<HTMLButtonElement>(`button[aria-label="${label}"]`),
  ];
  // The timeline's first render takes a while in a cold browser.
  await expect.poll(() => named("Pin this message").length, { timeout: 10_000 }).toBe(2);
  await act(async () => named("Pin this message")[0]!.click());
  expect(state.setPinned).toHaveBeenCalledWith({
    environmentId: ENVIRONMENT_ID,
    input: { threadId: threadRef.threadId, messageId: "u1", pinned: true, kind: "message" },
  });

  await pinsAre([pinOf("u1", "user", "Ship it", 10)]);
  await expect.poll(() => named("Unpin this message").length).toBe(1);
  expect(named("Pin this message")).toHaveLength(1);
  await act(async () => named("Unpin this message")[0]!.click());
  expect(state.setPinned).toHaveBeenLastCalledWith({
    environmentId: ENVIRONMENT_ID,
    input: { threadId: threadRef.threadId, messageId: "u1", pinned: false, kind: "message" },
  });

  // A refused pin says so.
  const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
  state.setPinned.mockResolvedValueOnce(
    refused("This message is not in this thread's chat, so it cannot be pinned."),
  );
  await act(async () => named("Pin this message")[0]!.click());
  await expect
    .poll(() => add.mock.calls.map(([toast]) => [toast.title, toast.description]))
    .toEqual([
      [
        "Could not pin this message",
        "This message is not in this thread's chat, so it cannot be pinned.",
      ],
    ]);
  add.mockRestore();
});

// Fork (Agent pins, Message links): FORK.md, "Pinned messages" and "Message links".
const sentEntry = (id: string, text: string) =>
  ({
    id,
    kind: "sent-message",
    createdAt: minutesAgo(9),
    runId: RunId.make("run-a1"),
    text,
  }) satisfies TimelineEntry;

const sentRow = (id: string, text: string) =>
  ({ kind: "sent-message", id, createdAt: minutesAgo(9), text }) satisfies MessagesTimelineRow;

// Fork (Tundra on the phone): FORK.md, "Touch targets of 44 px".
it("on a phone a sent message's pin button is a 44 px target", async () => {
  await using _device = await emulateDevice(PHONE);
  reset([]);
  const props = timelineProps([
    entry("u1", "user", "Ship it"),
    sentEntry("item-s1", "## The diff"),
  ]);
  const container = document.createElement("div");
  container.style.cssText = "height: 800px; width: 400px; display: flex; flex-direction: column;";
  await using _screen = await render(
    <SharedTooltipProvider>
      <MessagesTimeline {...props} />
    </SharedTooltipProvider>,
    { container },
  );
  const pin = () =>
    container.querySelector<HTMLButtonElement>(
      '[data-timeline-row-kind="sent-message"] button[aria-label="Pin this message"]',
    );
  await expect.poll(() => pin(), { timeout: 10_000 }).not.toBeNull();
  const rect = pin()!.getBoundingClientRect();
  expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44);
});

it("pins a sent message as a sent pin, and reads Unpin once pinned", async () => {
  reset([]);
  const props = timelineProps([
    entry("u1", "user", "Ship it"),
    sentEntry("item-s1", "## The diff"),
  ]);
  const container = document.createElement("div");
  container.style.cssText = "height: 800px; width: 900px; display: flex; flex-direction: column;";
  await using _screen = await render(
    <SharedTooltipProvider>
      <MessagesTimeline {...props} />
    </SharedTooltipProvider>,
    { container },
  );
  const named = (label: string) => [
    ...container.querySelectorAll<HTMLButtonElement>(
      `[data-timeline-row-kind="sent-message"] button[aria-label="${label}"]`,
    ),
  ];
  await expect.poll(() => named("Pin this message").length, { timeout: 10_000 }).toBe(1);
  await act(async () => named("Pin this message")[0]!.click());
  expect(state.setPinned).toHaveBeenCalledWith({
    environmentId: ENVIRONMENT_ID,
    input: { threadId: threadRef.threadId, messageId: "item-s1", pinned: true, kind: "sent" },
  });
  await pinsAre([pinOf("item-s1", "assistant", "## The diff", 9, { kind: "sent" })]);
  await expect.poll(() => named("Unpin this message").length).toBe(1);
  await act(async () => named("Unpin this message")[0]!.click());
  expect(state.setPinned).toHaveBeenLastCalledWith({
    environmentId: ENVIRONMENT_ID,
    input: { threadId: threadRef.threadId, messageId: "item-s1", pinned: false, kind: "sent" },
  });
});

it("marks an agent's pin, and jumps to a sent pin in the timeline, not through the citation reveal", async () => {
  const SENT = pinOf("item-s1", "assistant", "## The diff", 9, { kind: "sent", pinnedBy: "agent" });
  reset([U1, SENT]);
  useDecisionsPanelTab.setState({ tab: "pinned" });
  const onScroll = vi.fn();
  const entries = [entry("u1", "user"), sentEntry("item-s1", "## The diff")];
  const rows = [row("u1", "user"), sentRow("item-s1", "## The diff")];
  await using screen = await render(
    <Tracker entries={entries} rows={rows} history={history(false)} onScroll={onScroll} />,
  );
  const sent = screen.getByRole("button", {
    name: "Show in the chat: The diff, by the agent, 9m ago, pinned by the agent",
  });
  await expect.element(sent).toHaveTextContent("Agent·9m ago·Pinned by the agentThe diff");
  // The person's own pin carries no mark.
  await expect
    .element(screen.getByRole("button", { name: "Show in the chat: Ship it now, by you, 5m ago" }))
    .toBeVisible();
  await sent.click();
  await expect.poll(() => onScroll.mock.calls).toEqual([[1]]);
  expect(state.navigate).not.toHaveBeenCalled();
  // Unpin sends the pin's kind back.
  await screen.getByRole("button", { name: "Unpin: The diff" }).click();
  expect(state.setPinned).toHaveBeenLastCalledWith({
    environmentId: ENVIRONMENT_ID,
    input: { threadId: threadRef.threadId, messageId: "item-s1", pinned: false, kind: "sent" },
  });
});

it("waits for the timeline to be ready before it jumps or says a message is missing", async () => {
  reset([]);
  const onScroll = vi.fn();
  const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
  const tracker = (ready: boolean, entries: ReadonlyArray<TimelineEntry>) => (
    <Tracker
      entries={entries}
      rows={entries.map((one) => row(one.id, "user"))}
      history={history(false)}
      onScroll={onScroll}
      ready={ready}
    />
  );
  // A link opens a thread not loaded yet: its empty timeline is not "not in the chat".
  await using screen = await render(tracker(false, []));
  await act(async () => usePinnedJumpStore.getState().start(scopedThreadKey(threadRef), "u1"));
  await screen.rerender(tracker(false, [entry("u1", "user")]));
  expect(onScroll).not.toHaveBeenCalled();
  expect(add).not.toHaveBeenCalled();
  await screen.rerender(tracker(true, [entry("u1", "user")]));
  await expect.poll(() => onScroll.mock.calls).toEqual([[0]]);

  await act(async () => usePinnedJumpStore.getState().start(scopedThreadKey(threadRef), "gone"));
  await expect
    .poll(() => add.mock.calls.map(([toast]) => toast.title))
    .toEqual(["This message is not in the chat"]);
  add.mockRestore();
});

it.each([
  { name: "a user message", id: "u1" },
  { name: "a reply", id: "a1" },
  { name: "a sent message", id: "item-s1" },
])(
  "lands a message link's jump on $name: the row pulses its outline, then keeps focus",
  async ({ id }) => {
    reset([]);
    const props = timelineProps([
      entry("u1", "user", "Ship it"),
      entry("a1", "assistant", "Done"),
      sentEntry("item-s1", "The diff"),
    ]);
    const container = document.createElement("div");
    container.style.cssText = "height: 800px; width: 900px; display: flex; flex-direction: column;";
    await using _screen = await render(
      <SharedTooltipProvider>
        <MessagesTimeline {...props} />
      </SharedTooltipProvider>,
      { container },
    );
    const rowOf = () => container.querySelector<HTMLElement>(`[data-timeline-row-id="${id}"]`);
    await expect.poll(() => rowOf() !== null, { timeout: 10_000 }).toBe(true);
    await act(async () => usePinnedJumpStore.getState().start(props.routeThreadKey, id));
    await expect.poll(() => rowOf()?.dataset.jumpLanded).toBe("highlight");
    expect(document.activeElement).toBe(rowOf());
    expect(rowOf()?.tabIndex).toBe(-1);
    // Only that row.
    expect(container.querySelectorAll("[data-jump-landed]")).toHaveLength(1);
    // Drawn inside the row: its wrapper clips paint at the row's box (`contain: content`).
    const outline = getComputedStyle(rowOf() ?? container);
    expect(
      Number.parseFloat(outline.outlineOffset) + Number.parseFloat(outline.outlineWidth),
    ).toBeLessThanOrEqual(0);
    await expect
      .poll(() => rowOf()?.dataset.jumpLanded, { timeout: LANDED_HIGHLIGHT_MS + 2000 })
      .toBe("");
    expect(document.activeElement).toBe(rowOf());
  },
);

it("lands a jump in a linked machine's read-only timeline, keyed as the link opens it", async () => {
  reset([]);
  const key = linkedThreadTimelineKey({
    viaEnvironmentId: ENVIRONMENT_ID,
    environmentId: EnvironmentId.make("laptop"),
    threadId: ThreadId.make("there"),
  });
  const props = {
    ...timelineProps([entry("u1", "user", "Ship it"), sentEntry("item-s1", "The diff")]),
    routeThreadKey: key,
    canOperateThread: false,
  };
  const container = document.createElement("div");
  container.style.cssText = "height: 800px; width: 900px; display: flex; flex-direction: column;";
  await using _screen = await render(
    <SharedTooltipProvider>
      <MessagesTimeline {...props} />
    </SharedTooltipProvider>,
    { container },
  );
  const rowOf = () => container.querySelector<HTMLElement>('[data-timeline-row-id="item-s1"]');
  await expect.poll(() => rowOf() !== null, { timeout: 10_000 }).toBe(true);
  await act(async () => usePinnedJumpStore.getState().start(key, "item-s1"));
  await expect.poll(() => rowOf()?.dataset.jumpLanded).toBe("highlight");
  expect(document.activeElement).toBe(rowOf());
});

// Fork (Message links): FORK.md, "Message links".
it("ends a pending jump when its thread's timeline closes, and keeps it across a remount", async () => {
  reset([]);
  const tracker = (key: string) => (
    <Tracker
      key={key}
      entries={[]}
      rows={[]}
      history={history(false)}
      onScroll={() => {}}
      ready={false}
    />
  );
  const screen = await render(tracker("first"));
  await act(async () => usePinnedJumpStore.getState().start(scopedThreadKey(threadRef), "u1"));
  // The close ends the jump a task later (openJumpTimeline's timer), unless the thread reopened.
  using _timers = fakeTimers();
  // A new key unmounts the timeline and mounts another for the same thread in one commit.
  await screen.rerender(tracker("second"));
  await act(() => vi.runOnlyPendingTimers());
  expect(usePinnedJumpStore.getState().jump).toMatchObject({ messageId: "u1" });
  await screen.unmount();
  await act(() => vi.runOnlyPendingTimers());
  expect(usePinnedJumpStore.getState().jump).toBeNull();
});
