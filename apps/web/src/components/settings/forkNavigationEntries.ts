// Fork (FORK.md, "Navigation entries"): upstream's list of the footer's
// optional buttons with the fork's own added, for upstream's setting to use in its place (forkNavigationSetting.ts).
import {
  NAVIGATION_ENTRY_LABELS as UPSTREAM_LABELS,
  OPTIONAL_NAVIGATION_ENTRIES,
} from "@t3tools/client-runtime/navigation-entries";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { ListChecksIcon, WorkflowIcon } from "lucide-react";

import { useHiddenNavigationEntries as useUpstreamHiddenEntries } from "../../hooks/useHiddenNavigationEntries";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { useWorkflowEnvironmentIds } from "../workflows/useWorkflowEnvironmentIds";

type UpstreamEntry = (typeof OPTIONAL_NAVIGATION_ENTRIES)[number];
const FORK_ENTRIES = ["catchUp", "workflows"] as const;
type ForkEntry = (typeof FORK_ENTRIES)[number];
type NavigationEntry = UpstreamEntry | ForkEntry;
type HiddenEntries = ReadonlyArray<NavigationEntry>;

const isForkEntry = (entry: NavigationEntry): entry is ForkEntry =>
  FORK_ENTRIES.some((own) => own === entry);
const isUpstreamEntry = (entry: NavigationEntry): entry is UpstreamEntry => !isForkEntry(entry);

// A key of our own: upstream's list refuses a name it does not know, and then hides nothing.
const HIDDEN_KEY = "t3code:fork:hidden-navigation-entries";
const HiddenForkEntries = Schema.Array(Schema.Literals(FORK_ENTRIES));
const NONE_HIDDEN: typeof HiddenForkEntries.Type = [];

export const FORK_ICONS = { catchUp: ListChecksIcon, workflows: WorkflowIcon };

export const NAVIGATION_ENTRY_LABELS = {
  ...UPSTREAM_LABELS,
  catchUp: msg("Catch up"),
  workflows: msg("Workflows"),
};

/** Upstream's hook over both lists. An updater is given each list by itself. */
export const useHiddenNavigationEntries = () => {
  const [upstreamHidden, setUpstreamHidden] = useUpstreamHiddenEntries();
  const [forkHidden, setForkHidden] = useLocalStorage(HIDDEN_KEY, NONE_HIDDEN, HiddenForkEntries);
  const hidden: HiddenEntries = [...upstreamHidden, ...forkHidden];
  const setHidden = (value: HiddenEntries | ((current: HiddenEntries) => HiddenEntries)) => {
    const next = (current: HiddenEntries) => (typeof value === "function" ? value(current) : value);
    const nextUpstream = (current: ReadonlyArray<UpstreamEntry>) =>
      next(current).filter(isUpstreamEntry);
    // Only a list that changes is written: upstream's may hold a newer app's name, read here as none.
    if (!Equal.equals(nextUpstream(upstreamHidden), upstreamHidden))
      setUpstreamHidden(nextUpstream);
    setForkHidden((current) => next(current).filter(isForkEntry));
  };
  return [hidden, setHidden] as const;
};

/** The fork's entries whose button this window can have. */
export const useForkEntries = (): ReadonlyArray<ForkEntry> => {
  // Below the sidebar's own phone width; wider, the command palette's shortcut opens Workflows.
  const isPhone = useMediaQuery("max-md");
  const hasWorkflows = useWorkflowEnvironmentIds().length > 0;
  return isPhone && hasWorkflows ? FORK_ENTRIES : ["catchUp"];
};

/** For the footer: the fork's entries whose button is drawn. */
export const useShownForkEntries = (): ReadonlyArray<ForkEntry> => {
  const [hidden] = useHiddenNavigationEntries();
  return useForkEntries().filter((entry) => !hidden.includes(entry));
};
