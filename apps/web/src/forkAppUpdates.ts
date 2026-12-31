// Fork-only (FORK.md, "The official app"). On the owner's Mac upstream's desktop app shows this
// build as its custom frontend. Its updater would replace the app under screens and a server that
// were not built for the new one, so there only the fork's own install changes it, and no screen of
// ours offers an update of the app. Tundra, the browser and the phone keep upstream's behaviour.
import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts/ipc";

import { APP_BASE_NAME, APP_DISPLAY_NAME, APP_VERSION } from "./branding";
import { WEB_APP_BASE_NAME } from "./branding.logic";

type UpdateStateBridge = Pick<DesktopBridge, "getUpdateState" | "onUpdateState">;

/** Known when the modules load: the app names itself, and upstream's is not Tundra. */
export const IN_UPSTREAMS_APP: boolean = APP_BASE_NAME !== WEB_APP_BASE_NAME;

/**
 * The state upstream's own screens read as "this app cannot update itself". Each field by name: one
 * that upstream adds is left out, or stops the type check, until somebody says what it is here.
 */
const withoutUpdates = (state: DesktopUpdateState): DesktopUpdateState => ({
  enabled: false,
  status: "disabled",
  channel: state.channel,
  currentVersion: state.currentVersion,
  hostArch: state.hostArch,
  appArch: state.appArch,
  runningUnderArm64Translation: state.runningUnderArm64Translation,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: state.checkedAt,
  message: null,
  errorContext: null,
  canRetry: false,
});

/** `bridge` as the screens may see it: in upstream's app, one whose updates are off. */
export const forkUpdateBridge = (bridge: UpdateStateBridge): UpdateStateBridge =>
  IN_UPSTREAMS_APP
    ? {
        getUpdateState: () => bridge.getUpdateState().then(withoutUpdates),
        onUpdateState: (listener) =>
          bridge.onUpdateState((state) => listener(withoutUpdates(state))),
      }
    : bridge;

/** A version `scripts/fork/build.sh` gives: a Nightly's, with `-fork.` in place of `-nightly.`. */
export const isForkVersion = (version: string): boolean => /^[^-+]+-fork\./.test(version);

/**
 * The upstream release `version` stands on: a Nightly for a version of ours, itself for upstream's own.
 * Null for one that was never released, such as a preview's.
 */
export const releaseOf = (version: string): string | null => {
  const release = version.replace(/^([^-+]+)-fork\.(\d+\.\d+)(?:\.\d+)?$/, "$1-nightly.$2");
  return release !== "0.0.0" && /^\d+\.\d+\.\d+(-nightly\.\d+\.\d+)?$/.test(release)
    ? release
    : null;
};

/** What "Copy version" copies: a report from upstream's app needs both versions. */
export const versionToCopy = (appVersion: string): string =>
  IN_UPSTREAMS_APP ? `${APP_DISPLAY_NAME} ${appVersion}, screens ${APP_VERSION}` : appVersion;
