import { describe, expect, it } from "vite-plus/test";

import {
  resolveT3McpSummaryAction,
  resolveT3McpToolPresentation,
} from "./t3McpToolPresentation.ts";

describe("resolveT3McpSummaryAction", () => {
  it("gives t3_question's ask and decided rows of their own, and its other actions the tool's (fork)", () => {
    expect(resolveT3McpSummaryAction("mcp__t3-code__t3_question", { action: "ask" })).toBe(
      "tracker-ask",
    );
    expect(resolveT3McpSummaryAction("t3_question", { action: "decided" })).toBe("tracker-decided");
    expect(resolveT3McpSummaryAction("t3_question", { action: "list" })).toBe("tracker-questions");
    expect(resolveT3McpToolPresentation("mcp__t3-code__t3_question", { action: "ask" })).toEqual({
      displayName: "Ask questions in the Tracker",
      logo: "t3-code",
    });
  });
});
