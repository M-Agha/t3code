// Fork-only (FORK.md, "Tundra on the phone", "Settings on a phone"): what the settings page adds for
// its list of sections, a page of its own below md.
import { Navigate, useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { Button } from "../ui/button";
import { isSettingsList, SETTINGS_LIST_QUERY, useBackToSettingsList } from "./settingsList";
import type { SettingsScopeSearch } from "./settingsScope";
import { SETTINGS_DETAIL_PAGE_PARENTS } from "./SettingsSidebarNav";

/** `pathname` is the page on screen, not one still loading. */
export function useSettingsListPage(pathname: string) {
  const listShown = isSettingsList(pathname);
  const isNarrow = useMediaQuery(SETTINGS_LIST_QUERY);
  // As the address has it: Providers and others resolve "all" to one machine for themselves.
  // Named in full: `retainSettingsScope` would else keep the list's own, older scope.
  const { project, machine, checkout } = useSearch({ from: "/_chat/settings" });
  const addressScope = { project, machine, checkout };
  const [sectionScope, setSectionScope] = useState(addressScope);
  if (!listShown && JSON.stringify(sectionScope) !== JSON.stringify(addressScope)) {
    setSectionScope(addressScope);
  }
  const shownRef = useRef(pathname);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the list and a section hide each other below md, with whatever had focus; a keyboard or screen reader goes on from the section, or from its row
  useEffect(() => {
    const previous = shownRef.current;
    shownRef.current = pathname;
    if (!isNarrow || isSettingsList(previous) === listShown) return;
    const next = document.querySelector<HTMLElement>(
      listShown
        ? `[data-settings-section="${SETTINGS_DETAIL_PAGE_PARENTS[previous] ?? previous}"]`
        : '[data-workspace-area="settings"]',
    );
    // A setting opened from the search has the focus already, and loses its highlight without it.
    if (!next?.contains(document.activeElement)) next?.focus({ preventScroll: true });
  }, [isNarrow, listShown, pathname]);
  return { listShown, sectionScope };
}

/** A window widened over the list would have the nav beside an empty page. */
export function LeaveWidenedSettingsList(props: {
  readonly listShown: boolean;
  readonly sectionScope: SettingsScopeSearch;
}) {
  const isNarrow = useMediaQuery(SETTINGS_LIST_QUERY);
  return props.listShown && !isNarrow ? (
    <Navigate to="/settings/general" search={props.sectionScope} replace />
  ) : null;
}

/** Below md, on a section's page: it stands for the breadcrumb's "Settings /". */
export function BackToSettingsList({ listShown }: { readonly listShown: boolean }) {
  const gt = useGT();
  const backToList = useBackToSettingsList();
  return listShown ? null : (
    <Button
      size="icon-sm"
      variant="ghost"
      className="-ms-1.5 md:hidden"
      aria-label={gt`Back to all settings`}
      onClick={backToList}
    >
      <ArrowLeftIcon className="rtl:-scale-x-100" />
    </Button>
  );
}
