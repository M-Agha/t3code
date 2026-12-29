import { assert, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { T3_CODE_FORK_TOOLS_SECTION } from "@t3tools/provider-core/server/orchestrationInstructions";

import * as ClaudeAdapter from "./ClaudeAdapter.ts";

// Fork (T3 Code (Fork) tools): FORK.md, "T3 Code (Fork) tools".
it("carries the fork tools section in a T3 session's system prompt", () => {
  const { allowedTools, mcpServers } = ClaudeAdapter.claudeMcpQueryOverrides({
    mcpSession: {
      environmentId: EnvironmentId.make("environment-fork-tools"),
      threadId: ThreadId.make("thread-fork-tools"),
      providerSessionId: "mcp-session-fork-tools",
      providerInstanceId: ClaudeAdapter.CLAUDE_DEFAULT_INSTANCE_ID,
      endpoint: "http://127.0.0.1:43123/mcp",
      authorizationHeader: "Bearer token",
      browserToolsAvailable: true,
    },
    readOnlySandbox: false,
    allowedTools: ["Read"],
  });
  const { systemPrompt } = ClaudeAdapter.makeClaudeQueryOptions({
    modelSelection: {
      instanceId: ClaudeAdapter.CLAUDE_DEFAULT_INSTANCE_ID,
      model: "claude-opus-5-5",
    },
    nativeThreadId: "native-thread-fork-tools",
    resume: false,
    cwd: "/workspace",
    allowedTools: allowedTools ?? [],
    mcpServers: mcpServers ?? {},
    environment: {},
  });
  assert(typeof systemPrompt === "object" && "append" in systemPrompt);
  assert.include(systemPrompt.append ?? "", T3_CODE_FORK_TOOLS_SECTION);
});
