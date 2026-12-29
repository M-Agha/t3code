import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";

import {
  adoptSavedWorkflowNotifications,
  readWorkflowNotifications,
  writeWorkflowNotifications,
} from "./workflowNotificationSetting";

const cleanStorage = () => {
  const stack = new DisposableStack();
  stack.defer(() => localStorage.clear());
  return stack;
};

it("is on until turned off, and stays off", () => {
  using _storage = cleanStorage();
  expect(readWorkflowNotifications()).toBe(true);
  writeWorkflowNotifications(false);
  expect(readWorkflowNotifications()).toBe(false);
});

// Upstream's desktop app drops the old key when it saves, so it is read only once.
it("takes over an old client setting that was off, and never again", () => {
  using _storage = cleanStorage();
  adoptSavedWorkflowNotifications({ ...DEFAULT_CLIENT_SETTINGS, workflowNotifications: false });
  expect(readWorkflowNotifications()).toBe(false);
  writeWorkflowNotifications(true);
  adoptSavedWorkflowNotifications({ ...DEFAULT_CLIENT_SETTINGS, workflowNotifications: false });
  expect(readWorkflowNotifications()).toBe(true);
});

it("stores nothing for an old setting that was on or missing", () => {
  using setItem = vi.spyOn(Storage.prototype, "setItem");
  adoptSavedWorkflowNotifications(DEFAULT_CLIENT_SETTINGS);
  adoptSavedWorkflowNotifications({ ...DEFAULT_CLIENT_SETTINGS, workflowNotifications: true });
  expect(setItem).not.toHaveBeenCalled();
});
