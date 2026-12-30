// Fork: the fork's rows in upstream's sections. Read from the panels, so a new row is held too.
import { afterEach, expect, it, vi } from "vite-plus/test";
import { mSource } from "gt-react";

import phoneAlerts from "../../pushAlerts/PhoneAlertsSettings.tsx?raw";
import panels from "./SettingsPanels.tsx?raw";
import { searchSettings } from "./settingsSearch";

const rowsIn = (source: string) =>
  [...source.matchAll(/\{\.\.\.setting\("([^"]+)"\)\}/g)].map(([, id]) => id!);

afterEach(() => vi.unstubAllGlobals());

it("search finds every row under Notifications by that heading, the fork's too", () => {
  // A phone, which has the alert rows too; upstream's last row is the desktop app's alone.
  vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
  const section = panels
    .split('{...subsection("notifications")}')[1]!
    .split("</SettingsSection>")[0]!
    .split("{isElectron ?")[0]!;
  expect(section).toContain("<PhoneAlertsSettings />");
  const shown = [...rowsIn(section), ...rowsIn(phoneAlerts)];
  expect(shown).toContain("workflow-notifications");
  expect(shown).toContain("phone-alerts");
  // By the heading itself: a row's own title or terms may say notifications too.
  const found = searchSettings("Notifications").flatMap(({ id, searchTerms }) =>
    searchTerms?.some((term) => mSource(term) === "Notifications") ? [id] : [],
  );
  expect(shown.filter((id) => !found.includes(id))).toEqual([]);
});

it.each(["catch up", "hide workflows"])(
  "search finds Navigation entries by our own: %s",
  (query) => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    expect(searchSettings(query).map(({ id }) => id)).toContain("navigation-entries");
  },
);
