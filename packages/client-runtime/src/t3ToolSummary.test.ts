import { describe, expect, it } from "vite-plus/test";

import { summarizeT3ToolCalls, type T3ToolSummaryCall } from "./t3ToolSummary.ts";

function completed(input: unknown, output?: unknown): T3ToolSummaryCall {
  return { input, output, outcome: "completed" };
}

describe("summarizeT3ToolCalls", () => {
  it("excludes failed and unfinished sends even if the provider reports completed", () => {
    const calls: T3ToolSummaryCall[] = [
      completed({ threadId: "success" }, { messageId: "ok", threadId: "success" }),
      completed(
        { threadId: "failed" },
        { isError: true, structuredContent: { threadId: "failed" } },
      ),
      completed({ threadId: "failed" }, [
        { type: "text", text: JSON.stringify({ _tag: "OrchestratorMcpFailure" }) },
      ]),
      { input: { threadId: "cancelled" }, output: undefined, outcome: "unfinished" },
    ];
    expect(summarizeT3ToolCalls("thread-send", calls)).toEqual({
      label: "Sent 1 message to 1 thread",
      failedCount: 2,
    });
    expect(summarizeT3ToolCalls("thread-send", [calls[1]!])).toEqual({
      label: "Tried to send 1 message to 1 thread",
      failedCount: 1,
    });
  });

  it("does not confuse a child's failure or wait timeout with failure of the orchestration call", () => {
    const failedChild = { taskId: "task-1", status: "failed", summary: "command not found" };
    expect(
      summarizeT3ToolCalls("delegate", [completed({}, failedChild), completed({}, failedChild)]),
    ).toEqual({
      label: "Delegated 1 task",
      failedCount: 0,
    });
    expect(
      summarizeT3ToolCalls(
        "task-status",
        Array.from({ length: 4 }, () => completed({ taskId: "task-1" }, failedChild)),
      ).label,
    ).toBe("Checked task status 4 times");
    expect(
      summarizeT3ToolCalls("thread-wait", [
        completed({ threadId: "thread-1" }, { threadId: "thread-1", timedOut: true }),
      ]),
    ).toEqual({
      label: "Waited on 1 thread",
      failedCount: 0,
    });
  });
  it("counts the questions t3_question asked and the choices it recorded (fork)", () => {
    const questions = [{ key: "a b" }, { key: "c d" }];
    const asked = completed(
      { action: "ask", questions },
      { asked: [{ label: "Q6" }, { label: "Q7" }] },
    );
    expect(summarizeT3ToolCalls("tracker-ask", [asked]).label).toBe(
      "Asked 2 questions in the Tracker",
    );
    const refused: T3ToolSummaryCall = {
      input: { action: "ask", questions },
      output: { isError: true },
      outcome: "completed",
    };
    expect(summarizeT3ToolCalls("tracker-ask", [refused]).label).toBe(
      "Tried to ask 2 questions in the Tracker",
    );
    expect(
      summarizeT3ToolCalls("tracker-decided", [completed({ action: "decided", items: ["x"] })])
        .label,
    ).toBe("Recorded 1 choice made without asking");
  });
  it("counts the items t3_park parked (fork)", () => {
    expect(summarizeT3ToolCalls("tracker-park", [completed({ text: "x" })]).label).toBe(
      "Parked 1 item",
    );
  });
});
