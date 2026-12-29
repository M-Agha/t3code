import { assert, describe, it } from "@effect/vitest";

import * as OtelEnvironment from "./otelEnvironment.ts";

describe("isRelayTracingEnabled", () => {
  // Fork ("Telemetry off by default"): nothing is traced without a saved level or an opt-in.
  it("(fork) is off with no saved level and no opt-in", () => {
    assert.isFalse(OtelEnvironment.isRelayTracingEnabled({}));
    assert.isTrue(OtelEnvironment.isRelayTracingEnabled({}, { configuredTier: "minimal" }));
  });
});
