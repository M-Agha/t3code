// Fork-only: FORK.md, "Tundra on the phone".
import { useRouter, type HistoryLocation } from "@tanstack/react-router";

/**
 * Below md the settings nav and a section do not fit side by side, so
 * /settings is a page of its own there, the list of sections, and a section opens over it.
 */
export const SETTINGS_LIST_QUERY = "(width < 48rem)";

export const isSettingsList = (pathname: string) => /^\/settings\/?$/.test(pathname);

// The router also runs without a window, in unit tests.
export const settingsHasListPage = () =>
  typeof window !== "undefined" && window.matchMedia(SETTINGS_LIST_QUERY).matches;

// What each history entry last showed, by its index, for settings' own entries. The history does
// not say what is under the current entry. In session storage, since a reload keeps the history.
// Known limit: a new page loaded in the same tab counts its entries from 0 again over the old
// record, so after going back past that load the arrow can step to the wrong page.
const ENTRIES_KEY = "t3code:fork:settings-entries";
type SettingsEntries = Readonly<Record<string, "list" | "section">>;

function readEntries(): SettingsEntries {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(ENTRIES_KEY) ?? "{}");
    return typeof stored === "object" && stored !== null ? { ...stored } : {};
  } catch {
    return {};
  }
}

/** Called for every move in the history, so an entry another page took over is forgotten. */
export function noteSettingsEntry({ pathname, state }: HistoryLocation) {
  const { [state.__TSR_index]: _shownBefore, ...others } = readEntries();
  const entries: SettingsEntries = isSettingsList(pathname)
    ? { ...others, [state.__TSR_index]: "list" }
    : pathname.startsWith("/settings/")
      ? { ...others, [state.__TSR_index]: "section" }
      : others;
  try {
    sessionStorage.setItem(ENTRIES_KEY, JSON.stringify(entries));
  } catch {
    // Storage off or full: the arrow then gives the section's entry to the list, as for a link.
  }
}

/** Steps from this entry down to the list it was opened from, or 0 with no list under it. */
export function stepsToSettingsList(index: number): number {
  const entries = readEntries();
  let at = index - 1;
  while (entries[at] === "section") at -= 1;
  return entries[at] === "list" ? index - at : 0;
}

/**
 * Leaves a section for the list: back to the list's own history entry when one is under it, so the
 * phone's Back does not meet the list twice; a section opened by a link has none and is replaced.
 */
export function useBackToSettingsList() {
  const router = useRouter();
  return () => {
    const steps = stepsToSettingsList(router.state.location.state.__TSR_index);
    if (steps > 0) router.history.go(-steps);
    else void router.navigate({ to: "/settings", hash: "", replace: true });
  };
}
