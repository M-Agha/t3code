// oxlint-disable t3code/no-mock-soup-in-tests -- the desktop app is known by a module constant (`env.ts`'s isElectron, set at load from the preload's bridge); a test can only stand in for it by mocking that module.
// Fork (Tundra on the phone): FORK.md, "Launch reopens the last thread".
import { expect, it, vi } from "vite-plus/test";

import { emulateInstalledApp } from "../test/touchDevice";
import { __resetLaunchThreadForTests, noteFirstLoad, pendingLaunchThread } from "./lastShownThread";

vi.mock("./env", () => ({ isElectron: true }));

it("the desktop app never launches into the last thread, even shown standalone", () => {
  localStorage.setItem(
    "t3code:last-shown-thread:v1",
    JSON.stringify({ environmentId: "environment-desktop", threadId: "thread-desktop" }),
  );
  using _installed = emulateInstalledApp();
  __resetLaunchThreadForTests();

  noteFirstLoad("/");
  expect(pendingLaunchThread()).toBeNull();
});
