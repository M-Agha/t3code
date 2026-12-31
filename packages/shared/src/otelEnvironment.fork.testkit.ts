import * as OtelEnvironment from "./otelEnvironment.ts";

export * from "./otelEnvironment.ts";

/**
 * Fork ("Telemetry off by default"): upstream's own cases read an environment that says nothing as
 * on. They run opted in, so their text stays upstream's; otelEnvironment.fork.test.ts has the default.
 */
export const isRelayTracingEnabled: typeof OtelEnvironment.isRelayTracingEnabled = (env, options) =>
  OtelEnvironment.isRelayTracingEnabled({ T3CODE_TELEMETRY_ENABLED: "true", ...env }, options);

/** Upstream's cases with no saved choice, at upstream's default. */
export const resolveTelemetryStatus: typeof OtelEnvironment.resolveTelemetryStatus = (input) =>
  OtelEnvironment.resolveTelemetryStatus({
    ...input,
    configuredTier: input.configuredTier ?? "minimal",
  });
