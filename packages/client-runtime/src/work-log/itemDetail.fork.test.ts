import { ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { threadSendMessageId } from "./itemDetail.ts";

function toolItem(output: unknown): Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }> {
  return {
    id: TurnItemId.make("images"),
    threadId: ThreadId.make("thread"),
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: null,
    completedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-10-01T00:00:00Z"),
    type: "dynamic_tool",
    toolName: "screenshots",
    input: {},
    output,
  };
}

// Fork (Message links): FORK.md, "Message links".
describe("threadSendMessageId", () => {
  const sent = (output: unknown) => ({
    ...toolItem(output),
    toolName: "mcp__t3-code__t3_thread_send",
    input: { threadId: "t2" },
  });
  const result = JSON.stringify({ threadId: "t2", messageId: "m9", runId: "r1" });

  it("names the message a send left in the thread it reached", () => {
    expect(threadSendMessageId(sent(result))).toBe("m9");
  });

  it("names nothing for a failed or unfinished send, or another tool", () => {
    expect(threadSendMessageId(sent(undefined))).toBeNull();
    expect(threadSendMessageId(sent([{ type: "text", text: "refused" }]))).toBeNull();
    expect(threadSendMessageId(toolItem(result))).toBeNull();
  });
});
