import { assert, describe, it } from "@effect/vitest";

import {
  T3_CODE_FORK_TOOLS_SECTION,
  T3_CODE_ORCHESTRATION_INSTRUCTIONS,
} from "./orchestrationInstructions.ts";

// Fork (T3 Code (Fork) tools): FORK.md, "T3 Code (Fork) tools" (LEAD-189).
describe("T3 Code (Fork) tools section", () => {
  it("names each fork tool in one section under 1,000 bytes, inside the orchestration instructions", () => {
    assert.isBelow(Buffer.byteLength(T3_CODE_FORK_TOOLS_SECTION, "utf8"), 1000);
    for (const name of [
      "`pin: true`",
      "`t3_thread_read`",
      "`t3_message_pin`",
      "`t3_question`",
      "`messageLink`",
    ]) {
      assert.include(T3_CODE_FORK_TOOLS_SECTION, name);
    }
    assert.include(T3_CODE_ORCHESTRATION_INSTRUCTIONS, T3_CODE_FORK_TOOLS_SECTION);
  });
});
