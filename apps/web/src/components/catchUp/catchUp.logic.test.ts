import { MessageId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type CatchUpSnapshot, catchUpWrongMessage } from "@t3tools/contracts/catchUp";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture, type ThreadFixtureOverrides } from "../../test-fixtures";
import {
  ago,
  askingSentence,
  firstSentence,
  pageNotice,
  plain,
  readCatchUp,
} from "./catchUp.logic";

const NOW = Date.parse("2026-12-25T20:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const thread = (name: string, overrides: ThreadFixtureOverrides = {}) =>
  makeThreadFixture({
    id: ThreadId.make(name),
    projectId: ProjectId.make("project"),
    title: name,
    updatedAt: minutesAgo(1),
    lastVisitedAt: minutesAgo(600),
    ...overrides,
  });

const ran = (
  status: "completed" | "failed" | "running",
  minutes: number,
): Pick<ThreadFixtureOverrides, "latestRun" | "runtime"> => ({
  latestRun: {
    runId: RunId.make("run"),
    status,
    requestedAt: minutesAgo(minutes + 1),
    startedAt: minutesAgo(minutes + 1),
    completedAt: status === "running" ? null : minutesAgo(minutes),
  } as NonNullable<ThreadFixtureOverrides["latestRun"]>,
  runtime: {
    status,
    activeRunId: status === "running" ? RunId.make("run") : null,
    providerName: null,
    lastError: null,
    updatedAt: minutesAgo(minutes),
  } as NonNullable<ThreadFixtureOverrides["runtime"]>,
});

const helperOf = (parent: string, name: string, minutes: number) =>
  thread(name, {
    ...ran("running", minutes),
    updatedAt: minutesAgo(minutes),
    lineage: {
      rootThreadId: ThreadId.make(parent),
      parentThreadId: ThreadId.make(parent),
      relationshipToParent: "subagent",
    },
  });

const ASKED = { kind: "answer", threadId: "asker", sourceMessageId: "ask-1" };

const read = (
  threads: ReadonlyArray<ReturnType<typeof thread>>,
  workflows: WorkflowRunsSnapshot | null = null,
  server: CatchUpSnapshot | null = null,
) => readCatchUp({ threads, hiddenCount: 0, movedAt: new Map(), workflows, server, nowMs: NOW });
const who = (rows: ReadonlyArray<{ readonly who: string }>) => rows.map((row) => row.who);

describe("readCatchUp", () => {
  it("puts each of the owner's threads in one place, or in a line that counts it", () => {
    const model = read([
      thread("approval", { ...ran("running", 5), hasPendingApprovals: true }),
      // A request stops an agent wherever its thread sits: settled, or a task from the other Mac.
      thread("settled-approval", { hasPendingApprovals: true, settledOverride: "settled" }),
      thread("failed", ran("failed", 30)),
      thread("failed-opened", { ...ran("failed", 30), lastVisitedAt: minutesAgo(10) }),
      thread("failed-long-ago", {
        ...ran("failed", 5 * 24 * 60),
        lastVisitedAt: minutesAgo(6 * 24 * 60),
      }),
      thread("limited", {
        ...ran("failed", 30),
        runtime: { ...ran("failed", 30).runtime!, lastErrorClass: "usage_limit" },
      }),
      thread("unread", ran("completed", 20)),
      thread("read", { ...ran("completed", 20), lastVisitedAt: minutesAgo(10) }),
      thread("settled-unread", { ...ran("completed", 20), settledOverride: "settled" }),
      thread("snoozed", {
        ...ran("completed", 20),
        snoozedAt: minutesAgo(10),
        snoozedUntil: minutesAgo(-600),
      }),
      thread("running", ran("running", 5)),
      thread("archived", { ...ran("failed", 5), archivedAt: minutesAgo(4) }),
    ]);

    expect(who(model.needs).sort()).toEqual(["approval", "failed", "settled-approval"]);
    expect(model.needsLeftOut).toEqual([
      { count: 1, words: "older than three days" },
      { count: 1, words: "waiting for usage to come back" },
    ]);
    expect(who(model.replies)).toEqual(["unread"]);
    expect(model.finishedLeftOut).toEqual([
      { count: 1, words: "unread reply in a settled thread" },
    ]);
    expect(who(model.running)).toEqual(["running"]);
    expect(model.runningLeftOut).toEqual([
      { count: 2, words: "quiet with nothing new" },
      { count: 1, words: "snoozed" },
    ]);
  });

  it("dates a reply left unread by a quiet scheduled check from the reply, not the check", () => {
    const checked = (name: string, resultMinutes: number) => {
      const shell = thread(name, ran("completed", 5));
      return {
        ...shell,
        source: {
          ...shell.source,
          latestRunQuiet: true,
          lastResultAt: DateTime.makeUnsafe(minutesAgo(resultMinutes)),
        },
      };
    };
    const model = read([checked("before-mark", 300), checked("after-mark", 30)], null, {
      readAt: minutesAgo(0),
      mark: { seenAt: minutesAgo(60), merges: [] },
      since: { at: minutesAgo(60), from: "mark" },
      knownMerges: [],
      questions: [],
      notYours: {
        settled: 0,
        helperEnded: 0,
        helperAsking: 0,
        delegated: 0,
        sideChat: 0,
        workflowStep: 0,
        gone: 0,
      },
      decided: [],
      decidedTotal: 0,
      decidedByHelpers: 0,
      agentAnswered: [],
      merged: [],
      mergedTotal: 0,
      openPullRequests: 0,
      replies: [],
      parkedForYou: 0,
    });

    expect(model.replies.map((row) => [row.who, row.at])).toEqual([["after-mark", minutesAgo(30)]]);
    expect(model.finishedLeftOut).toEqual([{ count: 1, words: "unread reply from before then" }]);
  });

  it("lists a run that ended on blocked tool calls under what needs you, until it is opened", () => {
    const blocked = (name: string, visited: number) => {
      const shell = thread(name, { ...ran("completed", 20), lastVisitedAt: minutesAgo(visited) });
      return { ...shell, source: { ...shell.source, latestRunPermissionDenied: true } };
    };
    const model = read([blocked("blocked", 600), blocked("opened", 10)]);

    expect(model.needs.map((row) => [row.who, row.at])).toEqual([["blocked", minutesAgo(20)]]);
    expect(model.replies).toEqual([]);
  });

  it("counts a thread as silent only once it and every helper stopped changing", () => {
    const model = read([
      // Its own run ended; two helpers work on, one of them just changed.
      thread("busy", { ...ran("completed", 60), updatedAt: minutesAgo(60) }),
      helperOf("busy", "busy-old", 60),
      helperOf("busy", "busy-new", 2),
      thread("stuck", { ...ran("running", 60), updatedAt: minutesAgo(60) }),
      helperOf("stuck", "stuck-helper", 40),
    ]);

    expect(model.running.map((row) => [row.who, row.line, row.silent])).toEqual([
      ["stuck", "working, 1 helper at work", true],
      ["busy", "2 helpers at work", false],
    ]);
    // A thread whose helpers still work has not finished.
    expect(model.replies).toEqual([]);
  });

  it("adds the server's part: questions by staleness, merges by plain words, replies since the mark", () => {
    const question = (label: string, extra: object) => ({
      threadId: ThreadId.make("asker"),
      threadTitle: "asker",
      headline: null,
      question: {
        label,
        keyWords: "codex access",
        question: "It is off. Will you enable it?",
        pick: "yes",
        reason: "it passed",
        sourceMessageId: MessageId.make("ask-1"),
        askedAt: minutesAgo(5 * 24 * 60),
        state: "open",
        answerText: null,
        resolvedAt: null,
        origin: "tool",
        options: [{ label: "yes" }, { label: "no" }],
        blocks: null,
        oneWay: false,
        askedInRunReply: MessageId.make("reply-1"),
        staleAfter: minutesAgo(-60),
        ...extra,
      },
    });
    const merge = (number: number, headline: string | null) => ({
      host: "github.com",
      repository: "acme/dotfiles",
      number,
      url: `https://github.com/acme/dotfiles/pull/${number}`,
      title: `tests: change #${number}`,
      headline,
      mergedAt: minutesAgo(number),
    });
    const server = {
      readAt: minutesAgo(0),
      mark: { seenAt: minutesAgo(60), merges: [] },
      knownMerges: [],
      since: { at: minutesAgo(60), from: "mark" },
      // Asked five days ago and kept yesterday: not old. The other's time has passed.
      questions: [
        question("Q1", {}),
        question("Q2", { staleAfter: minutesAgo(1) }),
        { ...question("Q4", { askedAt: minutesAgo(3) }), headline: "May the bar be faster?" },
        // As a reply asks it, with a pick alone; and one that cannot be undone.
        question("Q5", { askedAt: minutesAgo(2), options: null, pick: "wait", oneWay: true }),
      ],
      notYours: {
        settled: 11,
        helperEnded: 43,
        helperAsking: 0,
        delegated: 0,
        sideChat: 0,
        workflowStep: 0,
        gone: 0,
      },
      decided: [
        {
          threadId: ThreadId.make("asker"),
          threadTitle: "asker",
          headline: "Search stays as slow as today",
          choice: {
            messageId: MessageId.make("choice-1"),
            ordinal: 0,
            text: "Kept the old index.",
            createdAt: minutesAgo(12),
            origin: "tool",
            vetoed: false,
          },
        },
        {
          threadId: ThreadId.make("asker"),
          threadTitle: "asker",
          headline: null,
          choice: {
            messageId: MessageId.make("choice-1"),
            ordinal: 1,
            text: "Named it catch-up. It is short.",
            createdAt: minutesAgo(13),
            origin: "tool",
            vetoed: true,
          },
        },
      ],
      decidedTotal: 2,
      decidedByHelpers: 4,
      agentAnswered: [
        {
          ...question("Q3", { state: "answered", answerText: "go on", resolvedAt: minutesAgo(9) }),
          canBringBack: true,
        },
        // Its thread has a message of the owner the Tracker has yet to read.
        {
          ...question("Q6", { state: "answered", answerText: "stop", resolvedAt: minutesAgo(8) }),
          canBringBack: false,
        },
      ],
      merged: [merge(1, null), merge(2, "The bar no longer flickers")],
      mergedTotal: 60,
      openPullRequests: 1,
      replies: [{ threadId: "unread", text: "The backup **passed**. More." }],
      parkedForYou: 5,
    } as unknown as CatchUpSnapshot;
    const model = read(
      [thread("unread", ran("completed", 20)), thread("before", ran("completed", 90))],
      null,
      server,
    );

    expect(model.needs).toMatchObject([
      {
        line: "Will you enable it?",
        answers: [
          {
            label: "yes",
            press: {
              send: { ...ASKED, label: "Q1", choice: "yes" },
              description: "Q1: yes (to asker)",
            },
          },
          { label: "no", press: { send: { ...ASKED, label: "Q1", choice: "no" } } },
        ],
        target: { kind: "thread", threadId: "asker", messageId: "reply-1" },
      },
      { line: "May the bar be faster?", picked: true, oneWay: false },
      {
        oneWay: true,
        answers: [{ label: "wait", press: { send: { ...ASKED, label: "Q5", choice: "wait" } } }],
      },
    ]);
    expect(model.needsLeftOut).toEqual([
      { count: 1, words: "older than three days" },
      { count: 5, words: "notes parked for you" },
    ]);
    expect(model.notYours.map((part) => part.count)).toEqual([43, 11]);
    expect(model.merged.map((row) => row.line)).toEqual([
      "The bar no longer flickers",
      "tests: change",
    ]);
    expect(model.replies.map((row) => [row.who, row.line])).toEqual([
      ["unread", "The backup passed."],
    ]);
    expect(model.finishedLeftOut).toEqual([
      { count: 58, words: "more merged, older than these" },
      { count: 1, words: "unread reply from before then" },
    ]);
    expect(model.decided.map((row) => row.line)).toEqual([
      "Will you enable it? Took: stop",
      "Will you enable it? Took: go on",
      "Search stays as slow as today",
      "Named it catch-up.",
    ]);
    expect(model.decided.map((row) => row.press?.send)).toEqual([
      undefined,
      // It goes back to the questions, with no turn for the agent.
      { kind: "reopen", threadId: "asker", label: "Q3", sourceMessageId: "ask-1" },
      // The Tracker reads the choice's own words, not the page's.
      {
        kind: "wrong",
        threadId: "asker",
        messageId: "choice-1",
        ordinal: 0,
      },
      undefined,
    ]);
    expect(model.decided.map((row) => row.wait)).toEqual([
      "Bring back works once its agent is done",
      null,
      null,
      null,
    ]);
    expect(model.decided[2]?.message).toBe(catchUpWrongMessage("Kept the old index."));
    expect(model.decidedTotal).toBe(4);
  });

  it("lists open workflow questions, and counts paused runs and the questions the list leaves out", () => {
    const run = { runId: "r1", title: "Upgrading the fork", status: "waiting", resumesAt: null };
    const model = read([], {
      workflows: [],
      runs: [run, { ...run, runId: "r2", status: "paused" }],
      questions: [
        {
          runId: "r1",
          name: "go-on",
          request: {
            title: "Checks failed. May I go on?",
            choices: ["Go on", "Stop"],
            choiceDetails: [{ value: "Stop", requireReason: true }],
            data: { body: "Two tests timed out. The rest passed." },
          },
          askedAt: minutesAgo(58),
          thread: null,
        },
      ],
      unlisted: { runs: 0, questions: 2 },
    } as unknown as WorkflowRunsSnapshot);

    expect(model.needs).toMatchObject([
      {
        who: "Upgrading the fork",
        line: "May I go on?",
        target: { kind: "workflow", runId: "r1" },
        picked: false,
        about: "Two tests timed out.",
        // Stop wants a reason, which the run asks for.
        answers: [
          {
            label: "Go on",
            press: {
              send: {
                kind: "workflow",
                runId: "r1",
                name: "go-on",
                askedAt: minutesAgo(58),
                choice: "Go on",
              },
            },
          },
          { label: "Stop", press: null },
        ],
      },
    ]);
    expect(model.needsLeftOut).toEqual([
      { count: 1, words: "paused workflow run" },
      { count: 2, words: "more workflow questions" },
    ]);
  });
});

it("reads stored text as plain words", () => {
  expect(plain("(fork) tracker: **pin** any `message` (#54)")).toBe("tracker: pin any message");
  expect(plain("TWOMACS: usage of both Macs")).toBe("usage of both Macs");
  expect(firstSentence("## Done\n\nThe backup passed. It took 3 min.")).toBe("The backup passed.");
  expect(
    askingSentence("Q84, codex access: It is off. Will you enable it? My pick is yes: why"),
  ).toBe("Will you enable it?");
  // A dot inside a word ends no sentence.
  expect(askingSentence("It is off. Shall the queue retry a failed upload of notes.md?")).toBe(
    "Shall the queue retry a failed upload of notes.md?",
  );
  expect(askingSentence("Move to 5.4? Or keep v1.2.x?")).toBe("Or keep v1.2.x?");
});

it.each([
  ["a statement after it", "Shall I merge it? The checks are green.", "Shall I merge it?"],
  ["?!", "Shall I merge? Are you sure?!", "Are you sure?!"],
  ["?)", "It is off. (Shall I go on?) Then I build.", "(Shall I go on?)"],
  ['?"', 'It asks "Go on?" Then it waits.', 'It asks "Go on?"'],
  ["a bracket in it", "It is off. Shall we (or can we?) build?", "Shall we (or can we?) build?"],
  ["e.g.", "It is slow. A queue, e.g. SQS, for this?", "A queue, e.g. SQS, for this?"],
  ["i.e.", "It is slow. One lane, i.e. no queue?", "One lane, i.e. no queue?"],
  ["vs.", "It is slow. SQS vs. Redis?", "SQS vs. Redis?"],
  ["etc.", "It is slow. Drop logs, etc. now?", "Drop logs, etc. now?"],
  ["etc. at a sentence's end", "Logs, traces, etc. Shall we drop them?", "Shall we drop them?"],
  [
    "a long sentence before it",
    `The disk is full of ${"old logs, ".repeat(16)}etc. Shall we drop them?`,
    "Shall we drop them?",
  ],
])("finds the asking sentence with %s", (_, text, asked) => {
  expect(askingSentence(text)).toBe(asked);
});

it("says how long ago", () => {
  expect(ago(minutesAgo(125), NOW)).toBe("2 h 05 min ago");
});

it("says when the page is behind, and from when its reading is", () => {
  const fine = { connected: true, error: null, behind: false, readAt: "9:14 AM" };
  expect(pageNotice(fine)).toBeNull();
  const old = "This page is not up to date: its last reading is from 9:14 AM.";
  expect(pageNotice({ ...fine, behind: true })).toBe(
    `The server could not read what changed. ${old}`,
  );
  expect(pageNotice({ ...fine, connected: false })).toBe(`Not connected. ${old}`);
  expect(pageNotice({ ...fine, error: "It broke" })).toBe(`It broke. ${old}`);
  expect(pageNotice({ ...fine, connected: false, readAt: null })).toMatch(/are missing here\.$/);
});
