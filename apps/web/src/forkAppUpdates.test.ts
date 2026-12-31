// oxlint-disable effecttsgo/node-builtin-import -- the test reads the sources through git.
import * as NodeChildProcess from "node:child_process";

import { expect, it } from "vite-plus/test";

/** How many lines match in each of the web app's files, tests left out. */
const linesWith = (pattern: string) =>
  Object.fromEntries(
    NodeChildProcess.execFileSync(
      "git",
      [
        "grep",
        "-c",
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
      .map((found) => {
        const [path = "", lines] = found.split(":");
        return [path.replace(/^.*?src\//, ""), Number(lines)];
      }),
  );

// Upstream's app must not be updated from our screens (FORK.md, "The official app"). A line that is
// new here has to be off in that app too: read the state through `state/desktopUpdate`, or ask
// IN_UPSTREAMS_APP, then count it here, with the reason it is off where the file is new.
it("every line that reads an app update is one we know to be off in upstream's app", () => {
  expect(linesWith("\\.(getUpdateState|onUpdateState)\\(")).toEqual({
    "components/desktopUpdate.logic.ts": 1, // Watches an install that one of the places below began.
    "components/settings/UpdateTrackSwitchDialog.tsx": 1, // Opens from About's update track row only.
    "forkAppUpdates.ts": 2,
    "lib/bootError.ts": 2, // Asks isUpstreamsApp.
    "state/desktopUpdate.ts": 3, // Through forkUpdateBridge; the third reads the version alone.
  });
});

it("every line that runs an app update is one we know to be off there", () => {
  expect(
    linesWith(
      "\\.(checkForUpdate|downloadUpdate|installUpdate|setUpdateChannel)\\(|\\.checkForUpdate",
    ),
  ).toEqual({
    "components/desktopUpdate.logic.ts": 1, // Called with a version the state offers.
    "components/settings/SettingsPanels.tsx": 2, // AboutVersionSection, not shown there.
    "components/settings/updateTrackSwitch.logic.ts": 1, // The dialog's.
    "components/sidebar/SidebarUpdatePill.tsx": 3, // Only with an update on offer, or updates on.
    "lib/bootError.ts": 2, // Asks isUpstreamsApp.
  });
});

it("every line that names upstream's own way to an app update is one we know to be off there", () => {
  expect(
    linesWith(
      "downloadLocalUpdate|[iI]nstallLocalUpdate|installDesktopUpdate|UpdateTrackSwitchDialog|prepareLocalTrackSwitch|desktopDownloadPage",
    ),
  ).toEqual({
    "components/desktopUpdate.logic.ts": 1, // Defines one.
    "components/settings/SettingsPanels.tsx": 7, // AboutVersionSection, not shown there.
    "components/settings/UpdateTrackSwitchDialog.tsx": 6, // Opens from that section only.
    "components/settings/updateTrackSwitch.logic.ts": 1, // Defines one, for the dialog.
    "components/sidebar/SidebarUpdatePill.tsx": 13, // Only with an update on offer.
  });
});
