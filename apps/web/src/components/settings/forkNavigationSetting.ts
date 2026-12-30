// Fork (FORK.md, "Navigation entries"): what upstream's row imports in place of its own list. A file
// apart, so the sidebar does not load the settings' scope as the app starts.
import { OPTIONAL_NAVIGATION_ENTRIES } from "@t3tools/client-runtime/navigation-entries";

import { useForkEntries, useHiddenNavigationEntries } from "./forkNavigationEntries";
import { useOptionalSettingsScope } from "./SettingsScopeContext";

export { FORK_ICONS, NAVIGATION_ENTRY_LABELS } from "./forkNavigationEntries";

/** What of the listed entries is hidden, the setter, and the entries in the footer's order. */
export const useNavigationEntries = () => {
  const [hidden, setHidden] = useHiddenNavigationEntries();
  const forkEntries = useForkEntries();
  // Upstream's test of its row mounts it outside Settings; an edit there would conflict at each merge.
  const inSettings = useOptionalSettingsScope() !== null;
  const entries = [...(inSettings ? forkEntries : []), ...OPTIONAL_NAVIGATION_ENTRIES];
  return [
    hidden.filter((entry) => entries.some((listed) => listed === entry)),
    setHidden,
    entries,
  ] as const;
};
