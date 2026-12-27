import { useLocation, useRouter } from "@tanstack/react-router";
import { useState } from "react";

/**
 * Fork (Tundra on the phone): below md the settings nav and a section do not fit side by side, so
 * /settings is a page of its own there, the list of sections, and a section opens over it.
 */
export const SETTINGS_LIST_QUERY = "(width < 48rem)";

export const isSettingsList = (pathname: string) => /^\/settings\/?$/.test(pathname);

// The router also runs without a window, in unit tests.
export const settingsHasListPage = () =>
  typeof window !== "undefined" && window.matchMedia(SETTINGS_LIST_QUERY).matches;

/**
 * Leaves a section for the list: back to the list's own history entry when one is under it, so the
 * phone's Back does not meet the list twice; a section opened by a link has none and is replaced.
 */
export function useBackToSettingsList() {
  const router = useRouter();
  const shownIndex = useLocation({
    select: (location) =>
      isSettingsList(location.pathname) ? location.state.__TSR_index : undefined,
  });
  const [listIndex, setListIndex] = useState(shownIndex);
  if (shownIndex !== undefined && shownIndex !== listIndex) setListIndex(shownIndex);
  return () => {
    const steps = router.state.location.state.__TSR_index - (listIndex ?? Number.NaN);
    if (steps > 0) router.history.go(-steps);
    else void router.navigate({ to: "/settings", hash: "", replace: true });
  };
}
