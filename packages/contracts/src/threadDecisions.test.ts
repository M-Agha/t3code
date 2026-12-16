// Fork (Agent pins). FORK.md, "Pinned messages".
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { ThreadDecisionsSnapshot, ThreadPinInput } from "./threadDecisions.ts";

const decodeSnapshot = Schema.decodeSync(ThreadDecisionsSnapshot);
const decodePinInput = Schema.decodeSync(ThreadPinInput);

it("reads an older server's pins as the person's pins of messages, and an older client's pin as a message", () => {
  const snapshot = decodeSnapshot({
    threadId: "thread-1",
    questions: [],
    decidedWithoutAsking: [],
    openCount: 0,
    parked: [],
    parkedOpenCount: 0,
    artifacts: [],
    artifactCount: 0,
    pinned: [
      {
        messageId: "m1",
        role: "user",
        firstLine: "Ship it",
        createdAt: "2026-12-01T00:00:00.000Z",
      },
    ],
  });
  expect(snapshot.pinned).toEqual([
    {
      messageId: "m1",
      role: "user",
      firstLine: "Ship it",
      createdAt: "2026-12-01T00:00:00.000Z",
      pinnedBy: "user",
      kind: "message",
    },
  ]);
  expect(decodePinInput({ threadId: "thread-1", messageId: "m1", pinned: true })).toEqual({
    threadId: "thread-1",
    messageId: "m1",
    pinned: true,
    kind: "message",
  });
});

// Fork (Questions and decisions, "Show for an asked question").
it("reads an older server's asked question as one with no reply to show", () => {
  const snapshot = decodeSnapshot({
    threadId: "thread-1",
    questions: [
      {
        label: "Q7",
        keyWords: "cache database",
        question: "Which database?",
        pick: "SQLite",
        reason: "no server",
        sourceMessageId: "ask-1",
        askedAt: "2026-12-01T00:00:00.000Z",
        state: "open",
        answerText: null,
        answerMessageId: null,
        resolvedAt: null,
        origin: "tool",
        askedInRun: "run-1",
      },
    ],
    decidedWithoutAsking: [],
    openCount: 1,
    parked: [],
    parkedOpenCount: 0,
    artifacts: [],
    artifactCount: 0,
  });
  expect(snapshot.questions[0]?.askedInRunReply).toBeNull();
});
