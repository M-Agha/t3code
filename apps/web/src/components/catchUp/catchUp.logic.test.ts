import { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture, type ThreadFixtureOverrides } from "../../test-fixtures";
import { ago, askingSentence, firstSentence, plain, readCatchUp } from "./catchUp.logic";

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

const read = (
  threads: ReadonlyArray<ReturnType<typeof thread>>,
  workflows: WorkflowRunsSnapshot | null = null,
) => readCatchUp({ threads, hiddenCount: 0, movedAt: new Map(), workflows, nowMs: NOW });
const who = (rows: ReadonlyArray<{ readonly who: string }>) => rows.map((row) => row.who);

describe("readCatchUp", () => {
  it("puts each of the owner's threads in one place, or in a line that counts it", () => {
    const model = read([
      thread("approval", { ...ran("running", 5), hasPendingApprovals: true }),
      // A request stops an agent wherever its thread sits: settled, or a task from the other Mac.
      thread("settled-approval", { hasPendingApprovals: true, settledOverride: "settled" }),
      thread("failed", ran("failed", 30)),
      thread("failed-long-ago", ran("failed", 5 * 24 * 60)),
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
    expect(model.finishedLeftOut).toEqual([{ count: 1, words: "unread in settled threads" }]);
    expect(who(model.running)).toEqual(["running"]);
    expect(model.runningLeftOut).toEqual([
      { count: 1, words: "quiet with nothing new" },
      { count: 1, words: "snoozed" },
    ]);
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

  it("lists open workflow questions, and counts paused runs and the questions the list leaves out", () => {
    const run = { runId: "r1", title: "Upgrading the fork", status: "waiting", resumesAt: null };
    const model = read([], {
      workflows: [],
      runs: [run, { ...run, runId: "r2", status: "paused" }],
      questions: [
        {
          runId: "r1",
          name: "go-on",
          request: { title: "Checks failed. May I go on?", choices: ["Go on", "Stop"] },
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
      },
    ]);
    expect(model.needsLeftOut).toEqual([
      { count: 1, words: "paused workflow runs" },
      { count: 2, words: "more workflow questions" },
    ]);
  });
});

it("reads stored text as plain words", () => {
  expect(plain("(fork) tracker: **pin** any `message` (#54)")).toBe("tracker: pin any message");
  expect(plain("TWOMACS: usage of both Macs")).toBe("usage of both Macs");
  expect(firstSentence("The backup passed. It took 3 min.")).toBe("The backup passed.");
  expect(
    askingSentence("Q84, codex access: It is off. Will you enable it? My pick is yes: why"),
  ).toBe("Will you enable it?");
  expect(ago(minutesAgo(125), NOW)).toBe("2 h 05 min ago");
});
