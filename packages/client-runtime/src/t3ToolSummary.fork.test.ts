import { describe, expect, it } from "vite-plus/test";

import { summarizeT3ToolCalls, type T3ToolSummaryCall } from "./t3ToolSummary.ts";

function completed(input: unknown, output?: unknown): T3ToolSummaryCall {
  return { input, output, outcome: "completed" };
}

describe("summarizeT3ToolCalls", () => {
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
