// Fork (FORK.md, "Navigation entries"): upstream's list of the footer's optional buttons with the
// fork's own added, for upstream's setting to use in its place (forkNavigationSetting.ts).
import {
  NAVIGATION_ENTRY_LABELS as UPSTREAM_LABELS,
  OPTIONAL_NAVIGATION_ENTRIES,
} from "@t3tools/client-runtime/navigation-entries";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import { ListChecksIcon, WorkflowIcon } from "lucide-react";

import { useHiddenNavigationEntries as useUpstreamHiddenEntries } from "../../hooks/useHiddenNavigationEntries";
import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";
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
// As in upstream's hook, which exports neither.
const UPSTREAM_HIDDEN_KEY = "t3code.hiddenNavigationEntries";
const HiddenUpstreamEntries = Schema.Array(Schema.Literals(OPTIONAL_NAVIGATION_ENTRIES));

export const FORK_ICONS = { catchUp: ListChecksIcon, workflows: WorkflowIcon };

export const NAVIGATION_ENTRY_LABELS = {
  ...UPSTREAM_LABELS,
  catchUp: msg("Catch up"),
  workflows: msg("Workflows"),
};

const useHiddenForkEntries = () => useLocalStorage(HIDDEN_KEY, NONE_HIDDEN, HiddenForkEntries)[0];

type Change = (current: HiddenEntries) => HiddenEntries;

/**
 * Writes a list only if `change` changes what is stored now: another window may have written since
 * this one was drawn, and a list with a newer app's name, read here as none, stays as it is.
 */
const changeStored = <Entry extends NavigationEntry>(
  key: string,
  schema: Schema.Codec<ReadonlyArray<Entry>, ReadonlyArray<string>>,
  belongs: (entry: NavigationEntry) => entry is Entry,
  change: Change,
) => {
  const stored = readLocalStorageValue(key, [], schema);
  const next = change(stored).filter(belongs);
  if (!Equal.equals(next, stored)) writeLocalStorageValue(key, next, [], schema);
};

const setHidden = (value: HiddenEntries | Change) => {
  const change = typeof value === "function" ? value : () => value;
  changeStored(UPSTREAM_HIDDEN_KEY, HiddenUpstreamEntries, isUpstreamEntry, change);
  changeStored(HIDDEN_KEY, HiddenForkEntries, isForkEntry, change);
};

/** Upstream's hook over both lists. An updater is given each list by itself. */
export const useHiddenNavigationEntries = () => {
  const [upstreamHidden] = useUpstreamHiddenEntries();
  const hidden: HiddenEntries = [...upstreamHidden, ...useHiddenForkEntries()];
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
  const hidden = useHiddenForkEntries();
  return useForkEntries().filter((entry) => !hidden.includes(entry));
};
