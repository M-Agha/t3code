import { assert, it } from "@effect/vitest";

import { allowedFor } from "./relayTracing.ts";

// Fork ("Telemetry off by default"): off with no saved level, on once the owner picks one.
it("reports relay tracing off to clients until a level is saved", () => {
  assert.isFalse(allowedFor({}, undefined));
  assert.isTrue(allowedFor({}, undefined, "minimal"));
});
