import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { assert, it } from "@effect/vitest";

// 6683 brought a cleanup of old tool calls, off by default. Artifacts are read from those calls, so
// one deleted before it was read is lost for good (FORK.md, 'With "delete old tool calls" on').
it("old tool calls are kept by default, so no Artifact call goes unread", () => {
  assert.isFalse(
    DEFAULT_SERVER_SETTINGS.deleteOldToolCalls,
    "Upstream now deletes old tool calls by default. Before you take that, leave `Artifact` calls out " +
      "of StepRetention.ts's `unread`, or keep the default off in packages/contracts/src/settings.ts.",
  );
});
