import * as NodeAssert from "node:assert/strict";
import { describe, it } from "vite-plus/test";
import { T3_CODE_FORK_TOOLS_SECTION } from "@t3tools/provider-core/server/orchestrationInstructions";

import {
  buildCodexAdditionalContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  it("keeps every entry within Codex's per-entry cap with browser and device tools", () => {
    const context = buildCodexAdditionalContext(
      { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
      { browser: true, device: true },
    );

    for (const [key, entry] of Object.entries(context)) {
      // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
      const bytes = Buffer.byteLength(entry.value, "utf8");
      const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
      NodeAssert.ok(
        bytes <= limit,
        `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
      );
    }
  });

  // Fork (T3 Code (Fork) tools): FORK.md, "T3 Code (Fork) tools" (LEAD-189).
  it("carries the fork tools section as one whole entry", () => {
    const values = Object.values(buildCodexAdditionalContext({ model: "gpt-5" })).map(
      (entry) => entry.value,
    );
    NodeAssert.ok(values.includes(T3_CODE_FORK_TOOLS_SECTION));
  });
});
