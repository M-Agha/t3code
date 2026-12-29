import * as NodeAssert from "node:assert/strict";
import { T3_CODE_FORK_TOOLS_SECTION } from "@t3tools/provider-core/server/orchestrationInstructions";
import { describe, it } from "vite-plus/test";

import { buildCodexAdditionalContext } from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  // Fork (T3 Code (Fork) tools): FORK.md, "T3 Code (Fork) tools" (LEAD-189).
  it("carries the fork tools section as one whole entry", () => {
    const values = Object.values(buildCodexAdditionalContext({ model: "gpt-5" })).map(
      (entry) => entry.value,
    );
    NodeAssert.ok(values.includes(T3_CODE_FORK_TOOLS_SECTION));
  });
});
