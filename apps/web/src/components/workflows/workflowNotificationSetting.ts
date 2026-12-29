// Fork-only (FORK.md, "Workflow notifications"). Kept in the browser's storage, not in the client
// settings: upstream's desktop app writes those through its own schema and drops a key it lacks, so
// a switch turned off there came back on.
import type { ClientSettings } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  useLocalStorage,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";

const KEY = "t3code:fork:workflow-notifications";
const Stored = Schema.NullOr(Schema.Boolean);

export const readWorkflowNotifications = () => readLocalStorageValue(KEY, null, Stored) ?? true;
export const writeWorkflowNotifications = (on: boolean) =>
  writeLocalStorageValue(KEY, on, null, Stored);
export const subscribeWorkflowNotifications = (onChange: () => void) =>
  subscribeLocalStorageKey(KEY, onChange);
export const useWorkflowNotifications = () => useLocalStorage(KEY, null, Stored)[0] ?? true;

/** Moves an "off" saved as a client setting before 2026-12-29 here, once: on is the default. */
export const adoptSavedWorkflowNotifications = (settings: ClientSettings) => {
  if (settings.workflowNotifications !== false) return;
  if (readLocalStorageValue(KEY, null, Stored) === null) writeWorkflowNotifications(false);
};
