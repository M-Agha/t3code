// oxlint-disable effecttsgo/node-builtin-import -- the test reads the sources through git.
import * as NodeChildProcess from "node:child_process";

import { expect, it } from "vite-plus/test";

/** The web app's files with a line that matches, tests left out. */
const filesWith = (pattern: string) =>
  NodeChildProcess.execFileSync(
    "git",
    [
      "grep",
      "-l",
      "-E",
      "-e",
      pattern,
      "--",
      ":/apps/web/src",
      ":(top,exclude,glob)apps/web/src/**/*.test.*",
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .map((path) => path.replace(/^.*?src\//, ""));

// Upstream's app must not be updated from our screens (FORK.md, "The official app"). A file that is
// new here has to be off in that app too: read the state through `state/desktopUpdate`, or ask
// IN_UPSTREAMS_APP, then add it with the reason it is off.
it("every place that reads or runs an app update is one we know to be off in upstream's app", () => {
  expect(filesWith("\\.(getUpdateState|onUpdateState)\\(").toSorted()).toEqual([
    "components/desktopUpdate.logic.ts", // Watches an install that one of the places below began.
    "components/settings/UpdateTrackSwitchDialog.tsx", // Opens from About's update track row only.
    "forkAppUpdates.ts",
    "lib/bootError.ts", // Asks isUpstreamsApp.
    "state/desktopUpdate.ts", // Through forkUpdateBridge.
  ]);
  expect(
    filesWith(
      "\\.(checkForUpdate|downloadUpdate|installUpdate|setUpdateChannel)\\(|\\.checkForUpdate",
    ).toSorted(),
  ).toEqual([
    "components/desktopUpdate.logic.ts", // Called with a version the state offers.
    "components/settings/SettingsPanels.tsx", // AboutVersionSection, not shown there.
    "components/settings/updateTrackSwitch.logic.ts", // The dialog's.
    "components/sidebar/SidebarUpdatePill.tsx", // Only with an update on offer, or updates on.
    "lib/bootError.ts", // Asks isUpstreamsApp.
  ]);
});
