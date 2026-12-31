import { assert, describe, it } from "@effect/vitest";

import * as OtelEnvironment from "./otelEnvironment.ts";

describe("isRelayTracingEnabled", () => {
  // Fork ("Telemetry off by default"): nothing is traced without a saved level or an opt-in.
  it("(fork) is off with no saved level and no opt-in", () => {
    assert.isFalse(OtelEnvironment.isRelayTracingEnabled({}));
    assert.isTrue(OtelEnvironment.isRelayTracingEnabled({}, { configuredTier: "minimal" }));
  });
});

describe("resolveTelemetryStatus", () => {
  // Upstream's own cases run at its default, through otelEnvironment.fork.testkit.ts.
  it("(fork) uses the saved choice, with Off as the default", () => {
    const tierOf = (configuredTier?: "minimal" | "full") => {
      const status = OtelEnvironment.resolveTelemetryStatus({ env: {}, configuredTier });
      return [status.effectiveTier, status.lockDetail ?? null] as const;
    };
    assert.deepStrictEqual(tierOf(), ["off", null]);
    assert.deepStrictEqual(tierOf("minimal"), ["minimal", null]);
    assert.deepStrictEqual(tierOf("full"), ["full", null]);
  });
});
