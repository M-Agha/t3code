// @effect-diagnostics nodeBuiltinImport:off - The test lists source files with git grep.
// FORK.md, "Telemetry off by default": every file that builds a telemetry, trace or crash-report
// sender is named here. A new one fails this test until its default is checked to be off and the
// inventory there names it; a removed one fails it until both drop it.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");

const SENDER =
  "Otlp(Tracer|Logger|Metrics)?\\.(make|layer)[(]|phc_|posthog|ingest\\.t3\\.codes|crashReporter|@sentry/|expo-observe|sendBeacon";

const KNOWN_SENDERS = [
  "apps/desktop/src/app/DesktopObservability.ts",
  "apps/mobile/src/components/RenderErrorBoundary.tsx",
  "apps/mobile/src/features/observability/observe.ts",
  "apps/server/src/observability/Observability.ts",
  "apps/server/src/serverLogger.ts",
  "apps/server/src/telemetry/AnalyticsService.ts",
  "apps/web/src/observability/browserTraceExporter.ts",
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
