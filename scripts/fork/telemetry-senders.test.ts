// oxlint-disable effecttsgo/node-builtin-import -- The test lists source files with git grep.
// FORK.md, "Telemetry off by default": every file that builds a telemetry, trace or crash-report
// sender is named here. A new one fails this test until its default is checked to be off and the
// inventory there names it; a removed one fails it until both drop it.
// Its limit: a sender built some other way (a plain HTTP post to a new host) is not caught.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");

const SENDER =
  "Otlp(Tracer|Logger|Metrics|Exporter)?\\.(make|layer)|effect/observability/Otlp(Tracer|Logger|Metrics|Exporter)|RelayTracing\\.layer|X-Axiom|api\\.axiom\\.co|phc_|posthog|ingest\\.t3\\.codes|crashReporter|@sentry/|expo-observe|sendBeacon";

const KNOWN_SENDERS = [
  "apps/desktop/src/app/DesktopObservability.ts",
  "apps/mobile/src/components/RenderErrorBoundary.tsx",
  "apps/mobile/src/features/observability/observe.ts",
  "apps/mobile/src/features/observability/tracing.ts",
  "apps/server/src/cli/connect.ts",
  "apps/server/src/cloud/relayTracing.ts",
  "apps/server/src/observability/Observability.ts",
  "apps/server/src/server.ts",
  "apps/server/src/serverLogger.ts",
  "apps/server/src/telemetry/AnalyticsService.ts",
  "apps/web/src/lib/runtime.ts",
  "apps/web/src/observability/browserTraceExporter.ts",
  "apps/web/src/observability/clientTracing.ts",
  "packages/contracts/src/relay.ts",
  "packages/shared/src/relayTracing.ts",
];

it("names every telemetry sender in the fork's inventory", () => {
  const found = NodeChildProcess.execFileSync(
    "git",
    [
      "grep",
      "--untracked",
      "-l",
      "-i",
      "-E",
      SENDER,
      "--",
      ":(glob)apps/*/src/**",
      ":(glob)packages/*/src/**",
      ":(exclude,glob)apps/marketing/**",
      ":(exclude,glob)apps/docs/**",
      ":(exclude,glob)**/*.test.*",
    ],
    { cwd: REPO_ROOT, encoding: "utf8" },
  );
  expect(found.trim().split("\n").toSorted()).toEqual(KNOWN_SENDERS);
});
