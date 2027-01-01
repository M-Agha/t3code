// Fork (Own messages): FORK.md, "Own messages".
import { MessageId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { isOwnMessage, pointedIndex, railPlaceOf, stepItem } from "./ownMessages";

const sent = { id: MessageId.make("made"), role: "user", text: "Go with your pick" };

it.each([
  // An answer given in the Tracker goes out as a typed message does.
  ["typed here, or an answer from the Tracker", { createdBy: "user", creationSource: "web" }, true],
  ["typed on a phone", { createdBy: "user", creationSource: "mobile" }, true],
  ["not yet confirmed by the server", {}, true],
  ["a steer", { createdBy: "user", creationSource: "web", inputIntent: "steer" }, true],
  ["queued", { createdBy: "user", creationSource: "web", inputIntent: "queue" }, true],
  ["another thread's agent", { createdBy: "agent", creationSource: "mcp" }, false],
  ["T3 Code's own", { createdBy: "agent", creationSource: "server" }, false],
  ["a workflow step's prompt", { createdBy: "system", creationSource: "server" }, false],
  ["an automation", { createdBy: "user", scheduledTaskId: ScheduledTaskId.make("daily") }, false],
  ["a guest", { createdBy: "user", context: { guest: { name: "Robin", text: "Hi" } } }, false],
] as const)("knows whose a message is: %s", (_, fields, isOwn) => {
  expect(isOwnMessage({ ...sent, ...fields } as Parameters<typeof isOwnMessage>[0])).toBe(isOwn);
});

const itemsOf = (count: number, own: ReadonlyArray<number>) =>
  Array.from({ length: count }, (_, index) => ({
    id: `row-${index}`,
    rowIndex: index,
    userText: null,
    assistantText: null,
    isOwn: own.includes(index),
  }));

const top = { id: "row-0", rowIndex: 0 };
const withOlder = (items: ReturnType<typeof itemsOf>) =>
  items.map((item) => ({ ...item, rowIndex: item.rowIndex + 4, hasOlder: true }));

it("steps from one of the owner's messages to the next, past the others", () => {
  const items = itemsOf(10, [2, 7]);
  expect(stepItem(items, 2, 1)?.id).toBe("row-7");
  expect(stepItem(items, 5, -1)?.id).toBe("row-2");
  expect(stepItem(items, 7, 1)).toBeNull();
  expect(stepItem(items, 2, -1), "the thread's first message").toMatchObject(top);
  expect(stepItem(items, 0, -1)).toBeNull();
});

it("steps up to the start of the message the reader has scrolled into, and down from it", () => {
  const items = itemsOf(10, [2, 7]);
  expect(stepItem(items, 7.5, -1)?.id).toBe("row-7");
  expect(stepItem(items, 7, -1)?.id).toBe("row-2");
  expect(stepItem(items, 2.5, 1)?.id).toBe("row-7");
  expect(stepItem(itemsOf(10, [3]), 2.5, 1)?.id, "the very next message").toBe("row-3");
  expect(stepItem(items, 0.5, -1), "the thread's first message").toMatchObject(top);
});

it("steps down to a message of theirs that has only come into view, and up past it", () => {
  const items = itemsOf(12, [2, 6, 11]);
  expect(stepItem(items, 5.75, 1)?.id).toBe("row-6");
  expect(stepItem(items, 5.75, -1)?.id).toBe("row-2");
  expect(stepItem(items, 4.75, 1)?.id, "another's has come into view").toBe("row-6");
  // Without any of theirs a step counts from the current message, wherever it stands in view.
  expect(stepItem(itemsOf(3, []), 0.75, 1)?.id).toBe("row-2");
  expect(stepItem(itemsOf(3, []), 0.75, -1)?.id).toBe("row-0");
});

it.each([
  ["scrolled into", -1, 3.5],
  ["at the top", 0, 3],
  ["where a step landed, a pixel off", 25, 3],
  ["further down in view", 26, 2.75],
])("places the reader by the current message's start: %s", (_, start, place) => {
  expect(railPlaceOf({ positionAtIndex: () => 500 + start }, 500, 7, 3)).toBe(place);
});

it("steps one message at a time in a thread without any of the owner's", () => {
  const items = itemsOf(3, []);
  expect(stepItem(items, 1, 1)?.id).toBe("row-2");
  expect(stepItem(items, 2, -1)?.id).toBe("row-1");
  expect(stepItem(items, 2.5, -1)?.id).toBe("row-1");
  expect(stepItem(items, 0.5, -1), "from inside the first message").toBeNull();
  expect(stepItem(items, 0, -1)).toBeNull();
  const open = withOlder(items);
  expect(stepItem(open, 2, -1)).toMatchObject({ id: "row-1", rowIndex: 5 });
  expect(stepItem(open, 0, -1)).toMatchObject(top);
});

it("steps up to the top of what is loaded while the thread goes on above it", () => {
  const items = withOlder(itemsOf(10, [2, 7]));
  expect(stepItem(items, 7, -1)).toMatchObject({ id: "row-2", rowIndex: 6 });
  expect(stepItem(items, 2, -1)).toMatchObject(top);
  // A press while the page loads, or after one without a message in it.
  expect(stepItem(items, 0, -1)).toMatchObject(top);
});

it("steps both ways from above the first message, and before any measure not at all", () => {
  const items = withOlder(itemsOf(10, [2, 7]));
  expect(stepItem(items, -0.5, -1)).toMatchObject(top);
  expect(stepItem(items, -0.5, 1)?.id).toBe("row-2");
  expect(stepItem(itemsOf(3, []), -0.5, 1)?.id).toBe("row-0");
  expect(stepItem(itemsOf(3, [0]), -0.5, 1)?.id).toBe("row-0");
  expect(stepItem(itemsOf(3, [1]), -0.5, -1)).toBeNull();
  expect(stepItem(items, null, -1)).toBeNull();
});

it("takes the nearest of the owner's messages on the line under the pointer, and on no other line", () => {
  // 41 messages on 5 lines: 5 to 14 share the second.
  const items = itemsOf(41, [6, 13, 20]);
  expect(pointedIndex(items, 8, 5)).toBe(6);
  expect(pointedIndex(items, 11, 5)).toBe(13);
  expect(pointedIndex(items, 13, 5)).toBe(13);
  // As near to one as to the other.
  expect(pointedIndex(itemsOf(41, [7, 11]), 9, 5)).toBe(7);
  expect(pointedIndex(items, 2, 5), "a grey line").toBe(2);
  expect(pointedIndex(items, 30, 5), "a grey line").toBe(30);
  expect(pointedIndex(items, null, 5)).toBeNull();
});
