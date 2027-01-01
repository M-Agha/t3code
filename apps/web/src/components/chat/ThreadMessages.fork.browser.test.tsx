// oxlint-disable t3code/no-mock-soup-in-tests -- the whole app over a fake socket, the one layer mocked, as in ChatView.fork.browser.test.tsx.
// Fork (The Messages tab): FORK.md, "Pinned messages". The whole app over a fake server.
import "~/index.css";

import {
  EventId,
  MessageId,
  ScheduledTaskId,
  GuestMessageId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  ThreadDecisionsError,
  type ThreadDecisionsSnapshot,
  type ThreadPinnedMessage,
  type ThreadUserMessage,
  type ThreadUserMessages,
} from "@t3tools/contracts/threadDecisions";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

// The routes load these lazily, and their first transform is longer than a test may take.
import "~/components/ChatView";
import "~/components/chat/ThreadDecisions";
import { __setClientSettingsForTests, updateClientSettings } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  answerRpc,
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
  pushThreadEvent,
  threadWithHistory,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/forkApp";
import { answerStreamRpc } from "../../../test/forkEnvironment";
import type { ForkFakeThread } from "../../../test/forkFixtures";
import { act } from "../../../test/render";
import { DESKTOP, emulateDevice } from "../../../test/touchDevice";
import { useDecisionsPanelTab } from "./decisionsPanelTabStore";

// The socket is the only fake layer.
vi.mock("../../../../../packages/client-runtime/src/connection/driver.ts", async (original) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    original<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const AT = "2026-03-17T19:12:00.000Z";
const sent = (id: string, text: string, more: Partial<ThreadUserMessage> = {}) => ({
  id: MessageId.make(id),
  text,
  createdAt: AT,
  createdBy: "user" as const,
  pictures: 0,
  files: 0,
  ...more,
});
const PIN: ThreadPinnedMessage = {
  messageId: MessageId.make("pin"),
  role: "assistant",
  firstLine: "Tide times for the week",
  createdAt: AT,
  pinnedBy: "user",
  kind: "message",
};

let threads = 0;
type Answer = Effect.Effect<ThreadUserMessages, ThreadDecisionsError>;

/** The Tracker beside an open thread, on Questions unless `tab` says otherwise. */
const openTracker = async (options: {
  readonly answer: () => Answer;
  readonly pinned?: ReadonlyArray<ThreadPinnedMessage>;
  readonly tab?: "questions" | "pinned";
  readonly timestampFormat?: "12-hour" | "24-hour";
  readonly device?: Parameters<typeof emulateDevice>[0];
  readonly delegateOf?: ThreadId;
}) => {
  const stack = new AsyncDisposableStack();
  onTestFinished(() => stack.disposeAsync());
  const thread: ForkFakeThread = {
    ...threadWithHistory(`thread-messages-${++threads}`, 2),
    ...(options.delegateOf && { delegateOf: options.delegateOf }),
  };
  const snapshot: ThreadDecisionsSnapshot = {
    threadId: thread.id,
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
    pinned: options.pinned ?? [],
    unreadLines: [],
  };
  stack.use(installFakeEnvironment([thread]));
  stack.use(answerStreamRpc(WS_METHODS.threadDecisionsSubscribe, snapshot));
  const answer = vi.fn(options.answer);
  stack.use(answerRpc(WS_METHODS.threadDecisionsUserMessages, answer));
  const ref = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  useDecisionsPanelTab.setState({ tab: options.tab ?? "pinned" });
  stack.defer(() => {
    useDecisionsPanelTab.setState({ tab: "questions" });
    useRightPanelStore.getState().close(ref);
  });
  stack.use(await emulateDevice(options.device ?? DESKTOP, { touch: false }));
  stack.use(
    await openApp(`/${ENVIRONMENT_ID}/${thread.id}`, () =>
      __setClientSettingsForTests({
        ...DEFAULT_CLIENT_SETTINGS,
        onboardingCompletedAt: AT,
        ...(options.timestampFormat && { timestampFormat: options.timestampFormat }),
      }),
    ),
  );
  // The first app of a run can take seconds on a loaded machine.
  await expect
    .element(page.getByText(`Answer 1 for ${thread.id}.`), { timeout: 10_000 })
    .toBeVisible();
  await act(() => useRightPanelStore.getState().open(ref, "decisions"));
  await vi.waitFor(() => expect(panel()).not.toBeNull());
  return {
    answer,
    thread,
    /** The server tells every client how the thread changed. */
    tell: (change: (thread: ForkFakeThread) => ForkFakeThread) =>
      act(() => void installFakeEnvironment([change(thread)])),
  };
};
const giving =
  (...messages: ReadonlyArray<ThreadUserMessage>) =>
  () =>
    Effect.succeed({ messages });

const panel = () => document.querySelector("[data-thread-decisions-panel]");
const rows = () =>
  [...panel()!.querySelectorAll('button[aria-label^="Show in the chat: "]')].toSorted(
    (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
  );
/** Each row's words, from the top down: its text without the time. */
const words = () => rows().map((row) => row.querySelector("span")?.textContent);
const headings = () =>
  [...panel()!.querySelectorAll("h3")].map((heading) => heading.parentElement?.textContent);
const HINT = /^Pin a message from its actions in the chat/;

it("shows the pins at once, and below them the person's own once read, the newest first", async () => {
  const read = Promise.withResolvers<ThreadUserMessages>();
  const { answer } = await openTracker({
    pinned: [PIN],
    tab: "questions",
    answer: () => Effect.promise(() => read.promise),
  });
  await expect.element(page.getByRole("button", { name: "Messages", exact: true })).toBeVisible();
  // Not with the thread, nor with the Tracker: only the tab asks.
  expect(answer).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Messages", exact: true }).click();
  await vi.waitFor(() => expect(headings()).toEqual(["Pinned1", "Yours, newest first"]));
  expect(rows()).toHaveLength(1);

  const guest = { guestMessageId: GuestMessageId.make("g"), name: "Robin", text: "" as const };
  read.resolve({
    messages: [
      sent("late", "Shall we **row** to the island?"),
      sent("guest", "", { context: { guest } }),
      sent("step", "Write the report", { createdBy: "system" }),
      sent("task", "Good morning", { scheduledTaskId: ScheduledTaskId.make("task") }),
      sent("early", "Is the harbour open?"),
    ],
  });
  await vi.waitFor(() => expect(headings()).toEqual(["Pinned1", "Yours, newest first2"]));
  await vi.waitFor(() =>
    expect(words().slice(1)).toEqual(["Shall we row to the island?", "Is the harbour open?"]),
  );
  expect(answer).toHaveBeenCalledTimes(1);
});

it("opens with the pins alone, also where the person's own are known already", async () => {
  await openTracker({ pinned: [PIN], answer: giving(sent("a", "Is the harbour open?")) });
  await vi.waitFor(() => expect(headings()).toEqual(["Pinned1", "Yours, newest first1"]));
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  await page.getByRole("button", { name: /^Questions/ }).click();
  await vi.waitFor(() => expect(rows()).toHaveLength(0));
  const drawn: number[] = [];
  const watch = new MutationObserver(() => void drawn.push(rows().length));
  onTestFinished(() => watch.disconnect());
  watch.observe(panel()!, { childList: true, subtree: true });
  await page.getByRole("button", { name: "Messages", exact: true }).click();
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  expect(drawn.find((count) => count > 0)).toBe(1);
});

it("says what a message without words holds", async () => {
  await openTracker({
    answer: giving(
      sent("a", "", { pictures: 2 }),
      sent("b", "", { pictures: 1, files: 3 }),
      sent("c", "  \n"),
      sent("d", "---"),
      sent("e", "Look at <Button>", { pictures: 2 }),
    ),
  });
  await vi.waitFor(() =>
    expect(words()).toEqual([
      "2 pictures",
      "1 picture, 3 files",
      "No text",
      "---",
      "Look at <Button>",
    ]),
  );
  await expect
    .element(page.getByRole("button", { name: /^Show in the chat: 2 pictures, by you, / }))
    .toBeVisible();
});

it("lists the person's own in a thread without pins, under the line that says how to pin", async () => {
  await openTracker({ answer: giving(sent("a", "Is the harbour open?")) });
  await vi.waitFor(() => expect(headings()).toEqual(["Yours, newest first1"]));
  await expect.element(page.getByText(HINT)).toBeVisible();
});

it("says only how to pin where there is neither", async () => {
  const { answer } = await openTracker({ answer: giving(sent("a", "x", { createdBy: "system" })) });
  await vi.waitFor(() => expect(answer).toHaveBeenCalled());
  await expect.element(page.getByText(HINT)).toBeVisible();
  await vi.waitFor(() => expect(headings()).toEqual([]));
  expect(rows()).toHaveLength(0);
});

it.each([
  ["12-hour", /\d:12\s?[AP]M$/],
  ["24-hour", /\d\d:12$/],
] as const)("writes the times as the clock setting says: %s", async (timestampFormat, written) => {
  await openTracker({ timestampFormat, answer: giving(sent("a", "Is the harbour open?")) });
  await vi.waitFor(() => expect(panel()!.querySelector("time")?.textContent).toMatch(written));
});

/** The last `count` runs rolled back: a rewind keeps them, so the latest run stays the latest. */
const rewound = (thread: ForkFakeThread, count: number): ForkFakeThread => ({
  ...thread,
  runs: thread.runs.map((run, index) =>
    index < thread.runs.length - count
      ? run
      : { ...run, status: "rolled_back", completedAt: DateTime.makeUnsafe(AT) },
  ),
});

it.each<[string, (thread: ForkFakeThread) => ForkFakeThread]>([
  ["the person sends a message", (thread) => ({ ...thread, lastSentAt: AT })],
  ["a message leaves the queue", (thread) => ({ ...thread, atWork: thread.runs[0]!.id })],
  ["a rewind takes one out", (thread) => rewound(thread, 1)],
])("reads the list again when %s, and shows the old one until then", async (_, change) => {
  const first = sent("a", "Is the harbour open?");
  const again = Promise.withResolvers<ThreadUserMessages>();
  let reads = 0;
  const { answer, tell } = await openTracker({
    answer: () =>
      ++reads === 1 ? Effect.succeed({ messages: [first] }) : Effect.promise(() => again.promise),
  });
  await vi.waitFor(() => expect(words()).toEqual(["Is the harbour open?"]));
  await tell(change);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
  expect(headings()).toEqual(["Yours, newest first1"]);
  expect(words()).toEqual(["Is the harbour open?"]);
  again.resolve({ messages: [sent("b", "Then tomorrow."), first] });
  await vi.waitFor(() => expect(words()).toEqual(["Then tomorrow.", "Is the harbour open?"]));
});

it("reads the list again at a second rewind, with nothing sent between", async () => {
  const both = [sent("b", "Then tomorrow."), sent("a", "Is the harbour open?")];
  let left = both;
  const { tell } = await openTracker({ answer: () => Effect.succeed({ messages: left }) });
  await vi.waitFor(() => expect(words()).toHaveLength(2));
  left = both.slice(1);
  await tell((thread) => rewound(thread, 1));
  await vi.waitFor(() => expect(words()).toEqual(["Is the harbour open?"]));
  left = [];
  await tell((thread) => rewound(thread, 2));
  await vi.waitFor(() => expect(headings()).toEqual([]));
  expect(rows()).toHaveLength(0);
});

it("reads the list again when the next in the queue starts as the run before it ends", async () => {
  const { answer, tell } = await openTracker({ answer: giving(sent("a", "Is the harbour open?")) });
  await tell((thread) => ({ ...thread, atWork: thread.runs[0]!.id }));
  await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
  await tell((thread) => ({ ...thread, atWork: thread.runs[1]!.id }));
  await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(3));
});

/** `last` once more, as a new item of the run at work that the open thread hears of: no shell tells of it. */
const hear = (
  thread: ForkFakeThread,
  last: Extract<OrchestrationV2TurnItem, { type: "user_message" | "assistant_message" }>,
  text: string,
) =>
  act(() =>
    pushThreadEvent({
      id: EventId.make(`${last.type}-${thread.id}`),
      type: "turn-item.updated",
      threadId: thread.id,
      occurredAt: last.updatedAt,
      payload: {
        ...last,
        id: TurnItemId.make(last.type),
        messageId: MessageId.make(last.type),
        ordinal: thread.items.at(-1)!.ordinal + 1,
        text,
      },
    }),
  );

const sentLast = ({ items }: ForkFakeThread) =>
  items.findLast((item) => item.type === "user_message")!;
const answeredLast = ({ items }: ForkFakeThread) =>
  items.findLast((item) => item.type === "assistant_message")!;

it("reads the list again at a message into a subagent's working run, which no shell tells", async () => {
  const { answer, thread } = await openTracker({
    delegateOf: ThreadId.make("thread-parent"),
    answer: giving(sent("a", "Is the harbour open?")),
  });
  await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
  // Not at what its answer adds.
  await hear(thread, answeredLast(thread), "Rowing to the island");
  await expect.element(page.getByText("Rowing to the island")).toBeInTheDocument();
  expect(answer).toHaveBeenCalledTimes(1);
  await hear(thread, sentLast(thread), "Row back before noon");
  await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
});

it("leaves it to the shell in any other thread, so that one message is one read", async () => {
  const { answer, tell, thread } = await openTracker({
    answer: giving(sent("a", "Is the harbour open?")),
  });
  await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
  await hear(thread, sentLast(thread), "Row back before noon");
  await expect.element(page.getByText("Row back before noon")).toBeInTheDocument();
  expect(answer).toHaveBeenCalledTimes(1);
  await tell((before) => ({ ...before, lastSentAt: AT }));
  await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
});

it("does not read the list again at what an answer adds while its run works", async () => {
  const { answer, tell } = await openTracker({
    answer: giving(sent("a", "Is the harbour open?")),
  });
  const atWork = (thread: ForkFakeThread) => ({ ...thread, atWork: thread.runs[1]!.id });
  await tell(atWork);
  await vi.waitFor(() => expect(answer).toHaveBeenCalledTimes(2));
  await tell((thread) => {
    const last = thread.items.at(-1)!;
    const added = { ...last, id: TurnItemId.make("added"), ordinal: last.ordinal + 1 };
    return atWork({ ...thread, title: "Rowing to the island", items: [...thread.items, added] });
  });
  // The title comes with the same shell as the count.
  await expect.element(page.getByText("Rowing to the island").first()).toBeVisible();
  expect(answer).toHaveBeenCalledTimes(2);
});

it("writes the times anew when the clock setting changes", async () => {
  await openTracker({
    timestampFormat: "12-hour",
    answer: giving(sent("a", "Is the harbour open?")),
  });
  const time = () => panel()!.querySelector("time")?.textContent;
  await vi.waitFor(() => expect(time()).toMatch(/\d:12\s?[AP]M$/));
  await act(() => updateClientSettings({ timestampFormat: "24-hour" }));
  await vi.waitFor(() => expect(time()).toMatch(/\d\d:12$/));
});

it("sets words of a right-to-left language from the right", async () => {
  await openTracker({ answer: giving(sent("a", "متى تبحر السفينة؟"), sent("b", "At noon")) });
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  const directions = rows().map(
    (row) => getComputedStyle(row.querySelector(".line-clamp-2")!).direction,
  );
  expect(directions).toEqual(["rtl", "ltr"]);
});

it("keeps the pins where the list cannot be read, and reads it again when asked", async () => {
  let fails = true;
  await openTracker({
    pinned: [PIN],
    answer: () =>
      fails
        ? Effect.fail(new ThreadDecisionsError({ message: "Could not read your messages." }))
        : Effect.succeed({ messages: [sent("a", "Is the harbour open?")] }),
  });
  const failure = () => panel()!.querySelector("[role=alert]")?.textContent;
  await vi.waitFor(() => expect(failure()).toBe("Could not read your messages.Try again"));
  expect(rows()).toHaveLength(1);
  fails = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await vi.waitFor(() => expect(headings()).toEqual(["Pinned1", "Yours, newest first1"]));
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
});

it("draws of 2,000 messages only those in sight, and reaches the oldest", async () => {
  await openTracker({
    pinned: [PIN],
    answer: giving(
      ...Array.from({ length: 2_000 }, (_, index) =>
        sent(`m-${index}`, `Boat ${2_000 - index} ${"goes out to sea ".repeat(index % 9)}`),
      ),
    ),
  });
  await vi.waitFor(() => expect(headings()).toEqual(["Pinned1", "Yours, newest first2000"]));
  await vi.waitFor(() => expect(words()[1]).toMatch(/^Boat 2000/));
  expect(rows().length).toBeLessThan(60);
  const list = rows().at(-1)!.closest<HTMLElement>("[data-slot=scroll-area-viewport]")!;
  await vi.waitFor(() => {
    list.scrollTop = list.scrollHeight;
    expect(words().at(-1)).toMatch(/^Boat 1 /);
  });
  expect(rows().length).toBeLessThan(60);
  // Two lines of a long message, whole rows, none over another.
  const boxes = rows().map((row) => row.getBoundingClientRect());
  for (const [index, box] of boxes.slice(1).entries()) {
    expect(box.top).toBeGreaterThanOrEqual(boxes[index]!.bottom);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeLessThan(70);
  }
});

it.each([
  ["above the words, which have the whole width, on a phone", { ...DESKTOP, width: 375 }, true],
  ["beside the words in a wide panel", DESKTOP, false],
] as const)("puts the time %s", async (_, device, isNarrow) => {
  await openTracker({
    device,
    answer: giving(
      sent("a", "Is the harbour open?"),
      sent("b", "Shall we row to the island? ".repeat(9)),
      sent("c", "", { pictures: 2 }),
    ),
  });
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
  const list = rows()[0]!.closest("[data-slot=scroll-area-viewport]")!.getBoundingClientRect();
  await vi.waitFor(() => {
    let end = 0;
    for (const row of rows()) {
      const box = row.getBoundingClientRect();
      const said = row.querySelector("span")!.getBoundingClientRect();
      const time = row.querySelector("time")!.getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(end);
      end = box.bottom;
      expect(said.bottom).toBeLessThan(box.bottom);
      if (isNarrow) {
        expect(time.bottom).toBeLessThanOrEqual(said.top);
        // The mark and the padding are all that stands beside them.
        expect(said.width).toBeCloseTo(list.width - 32, 0);
      } else {
        expect(time.left).toBeGreaterThan(said.right);
        expect(time.top).toBeLessThan(said.top + 20);
      }
    }
  });
});
