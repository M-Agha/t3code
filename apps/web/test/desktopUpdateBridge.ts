import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts/ipc";
import { vi } from "vite-plus/test";

/**
 * A downloaded update on the other track: every screen that offers updates has one to offer. No field
 * holds what "updates are off" would, so that a test sees each one that is let through.
 */
export const downloadedUpdate: DesktopUpdateState = {
  enabled: true,
  status: "downloaded",
  channel: "latest",
  currentVersion: "0.1.19-nightly.20261230.7032",
  hostArch: "arm64",
  appArch: "arm64",
  runningUnderArm64Translation: false,
  availableVersion: "0.1.20",
  downloadedVersion: "0.1.20",
  releaseNotes: [{ version: "0.1.20", items: ["A made-up change"], totalItems: 1 }],
  omittedReleaseCount: 2,
  downloadPercent: 100,
  checkedAt: "2026-12-30T08:00:00.000Z",
  message: "A made-up install error",
  errorContext: "install",
  canRetry: true,
  notAppliedVersion: "0.1.20",
  trackMismatch: { buildChannel: "nightly" },
};

/** What the official app reports all day: a Nightly whose saved track is Stable refuses each release. */
export const refusedUpdate: DesktopUpdateState = {
  ...downloadedUpdate,
  status: "error",
  availableVersion: null,
  downloadedVersion: null,
  downloadPercent: null,
  message:
    "This Nightly build can't update from the Stable track on its own. Switch the update track back to Nightly, or use Review beside Update track to retry the switch to Stable.",
  errorContext: "check",
};

/** The desktop bridge of an app called `baseName`, with that update waiting and a foreign `t3`. */
export const updatingAppBridge = (baseName: string) => {
  const listeners = new Set<(state: DesktopUpdateState) => void>();
  const bridge = {
    getAppBranding: () => ({
      baseName,
      stageLabel: "Nightly",
      displayName: `${baseName} (Nightly)`,
    }),
    getClientPlatform: () => "MacIntel",
    getLocalEnvironmentBootstraps: () => [],
    getLocalEnvironmentEnabled: () => false,
    getRelayTelemetryEnabled: () => false,
    getUpdateState: vi.fn(async () => downloadedUpdate),
    onUpdateState: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    cliCommand: {
      getState: async () => ({
        supported: true,
        installedPath: null,
        onPath: false,
        launcherPath: "/Users/sam/.t3/bin/t3",
        shadowedBy: "/Users/sam/.local/bin/t3",
      }),
      install: vi.fn(),
      uninstall: vi.fn(),
      addToPath: vi.fn(),
    },
  } satisfies Partial<DesktopBridge>;
  return {
    bridge,
    push: (state: DesktopUpdateState) => {
      for (const listener of listeners) listener(state);
    },
  };
};
