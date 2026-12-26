import "~/index.css";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import { ToastProvider } from "../ui/toast";
import { type HeldPress, holdPress, sendLeft, UNDO_MS, usePressedActions } from "./pressedActions";

const held = (key: string, at: number) => ({
  environmentId: EnvironmentId.make("env"),
  messageId: MessageId.make(`message-${key}`),
  at,
  press: {
    key,
    says: "yes",
    title: "Sending your answer",
    description: "Q7: yes",
    send: {
      kind: "wrong" as const,
      threadId: ThreadId.make("asker"),
      messageId: MessageId.make("reply"),
      ordinal: 0,
    },
  },
});
const press = (key: string, send: (item: HeldPress) => Promise<boolean>, at = 0) =>
  act(() => holdPress(held(key, at), "Undo", send));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const stateOf = (key: string) => usePressedActions.getState().get(key);

const App = () => (
  <ToastProvider>
    <p>app</p>
  </ToastProvider>
);

/** The page's own clock, and nothing left held or pressed for the next test. */
const pressing = (): Disposable => {
  const timers = fakeTimers();
  return {
    [Symbol.dispose]: () => {
      window.dispatchEvent(new Event("pagehide"));
      localStorage.clear();
      timers[Symbol.dispose]();
      usePressedActions.setState(new Map(), true);
    },
  };
};

it("sends a press once, and only when its Undo has passed", async () => {
  using _pressing = pressing();
  await using _screen = await render(<App />);
  const send = vi.fn(() => Promise.resolve(true));
  await press("sent-once", send);
  // A second press on the row, before it is drawn anew.
  await press("sent-once", send);
  expect(page.getByRole("button", { name: "Undo" }).elements()).toHaveLength(1);

  await pass(UNDO_MS - 1);
  expect(send).not.toHaveBeenCalled();
  expect(stateOf("sent-once")).toEqual({ says: "yes", sent: false });

  await pass(1);
  expect(stateOf("sent-once")).toEqual({ says: "yes", sent: true });
  // The same asking can come back to the page, and must be answerable then.
  await pass(UNDO_MS);
  expect(stateOf("sent-once")).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
});

it("sends nothing after the toast's Undo, and the row can be pressed again", async () => {
  using _pressing = pressing();
  await using _screen = await render(<App />);
  const send = vi.fn(() => Promise.resolve(true));
  await press("undone", send);
  // Pressed in the page: a mouse click waits for frames, which this clock holds still.
  const undo = page.getByRole("button", { name: "Undo" }).element();
  await act(() => undo.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(stateOf("undone")).toBeUndefined();
  await pass(UNDO_MS * 2);
  expect(send).not.toHaveBeenCalled();

  await press("undone", send);
  await pass(UNDO_MS);
  expect(send).toHaveBeenCalledTimes(1);
});

it("leaves what is held to the next page load, beside what another tab left, each until it went out", async () => {
  using _pressing = pressing();
  await using _screen = await render(<App />);
  const send = vi.fn((_item: HeldPress) => Promise.resolve(true));
  const keys = () => send.mock.calls.map(([item]) => item.press.key);
  const KEY = "t3code:catch-up-left-presses:v1";
  localStorage.setItem(KEY, JSON.stringify([held("other-tab", 0), { from: "another version" }]));
  await press("here", send);
  window.dispatchEvent(new Event("pagehide"));
  // A page that is going cannot send. Shown again whole, its row can be pressed.
  await pass(UNDO_MS);
  expect(send).not.toHaveBeenCalled();
  expect(stateOf("here")).toBeUndefined();

  // Its server is not connected yet: it stays, however often it is asked for.
  await act(() => sendLeft(({ press: { key } }) => key === "other-tab", send));
  await act(() => sendLeft(() => false, send));
  expect(keys()).toEqual(["other-tab"]);
  expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([held("here", 0)]);
  // Two tabs at once: one takes it.
  await act(() => Promise.all([sendLeft(() => true, send), sendLeft(() => true, send)]));
  expect(keys()).toEqual(["other-tab", "here"]);
  expect(localStorage.getItem(KEY)).toBeNull();
});

it("takes out what it cannot read, so it does not stay for ever", async () => {
  using _pressing = pressing();
  using _warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  const send = vi.fn(() => Promise.resolve(true));
  localStorage.setItem("t3code:catch-up-left-presses:v1", "{not json");
  await sendLeft(() => true, send);
  expect(send).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
  expect(console.warn).toHaveBeenCalledTimes(1);
});

it("keeps a press stored while it is on its way, and sends it once from this page", async () => {
  using _pressing = pressing();
  await using _screen = await render(<App />);
  const left = () => localStorage.getItem("t3code:catch-up-left-presses:v1");
  const answered = Promise.withResolvers<boolean>();
  const send = vi.fn(() => answered.promise);
  await press("on-its-way", send);
  expect(left()).toBeNull();
  await pass(UNDO_MS);
  // A reload in this moment leaves it to the next load.
  expect(JSON.parse(left()!)).toEqual([held("on-its-way", 0)]);
  // Another server connects meanwhile.
  await act(() => sendLeft(() => true, send));
  expect(send).toHaveBeenCalledTimes(1);
  await act(() => answered.resolve(true));
  expect(left()).toBeNull();
});

it("sends a press that cannot be stored", async () => {
  using _pressing = pressing();
  using _warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  await using _screen = await render(<App />);
  const send = vi.fn(() => Promise.resolve(true));
  await press("full-storage", send);
  {
    using _full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await pass(UNDO_MS);
  }
  expect(send).toHaveBeenCalledTimes(1);
  expect(stateOf("full-storage")).toEqual({ says: "yes", sent: true });
});

it("gives the row its buttons back when the send failed", async () => {
  using _pressing = pressing();
  await using _screen = await render(<App />);
  await press("failed", () => Promise.resolve(false));
  await pass(UNDO_MS);
  expect(stateOf("failed")).toBeUndefined();
});
