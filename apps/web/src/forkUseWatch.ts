// Fork-only (FORK.md, "The use counter"): the uses told from the app's own state, where counting each
// way to them would take edits in upstream's files.
import type { AnyRouter } from "@tanstack/react-router";
import type { ForkUse } from "@t3tools/contracts/phoneAlerts";

import { isSettingsList } from "./components/settings/settingsList";
import { countUse } from "./forkUse";
import { useRightPanelStore } from "./rightPanelStore";

type PanelState = ReturnType<typeof useRightPanelStore.getState>;

const PANEL_USES: Readonly<Record<string, ForkUse>> = {
  decisions: "tracker-open",
  parked: "parked-open",
  artifacts: "artifacts-open",
};

const shownSurfaceId = ({ byThreadKey }: PanelState, threadKey: string) => {
  const panel = byThreadKey[threadKey];
  return panel?.isOpen === true ? panel.activeSurfaceId : null;
};

const tabCount = ({ byThreadKey }: PanelState, threadKey: string) =>
  byThreadKey[threadKey]?.surfaces.length ?? 0;

/**
 * A panel the owner brought into view: the store marks each of the owner's own actions, so what an
 * agent opens, a reload restores or a change of thread shows is not one.
 */
const onPanelChange = (state: PanelState, previous: PanelState) => {
  const revisions = state.userActionRevisionByThreadKey;
  if (revisions === previous.userActionRevisionByThreadKey) return;
  for (const threadKey of Object.keys(revisions)) {
    if (revisions[threadKey] === previous.userActionRevisionByThreadKey[threadKey]) continue;
    const shown = shownSurfaceId(state, threadKey);
    if (shown === null || shown === shownSurfaceId(previous, threadKey)) continue;
    // Closing a tab shows its neighbour, which nobody asked for.
    if (tabCount(state, threadKey) < tabCount(previous, threadKey)) continue;
    const use = PANEL_USES[shown];
    if (use !== undefined) countUse(use);
  }
};

/** Counts panels and pages from here on; returns the stop. */
export const watchUses = (router: AnyRouter): (() => void) => {
  const stopPanels = useRightPanelStore.subscribe(onPanelChange);
  const stopPages = router.subscribe("onResolved", ({ fromLocation, toLocation }) => {
    const from = fromLocation?.pathname;
    const to = toLocation.pathname;
    // A page load has nothing before it, and a sheet's own history step stays on its page.
    if (from === undefined || from === to) return;
    // The launch shows the page from /; nobody opens it from there.
    if (to === "/catch-up" && from !== "/") countUse("catch-up-open");
    // One visit to settings, however often it comes back to the list from a section. A wide window
    // never lands on the list: its route goes on to a section.
    if (isSettingsList(to) && !from.startsWith("/settings/")) countUse("phone-settings-list");
  });
  return () => {
    stopPanels();
    stopPages();
  };
};
