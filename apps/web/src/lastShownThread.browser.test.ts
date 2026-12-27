// Fork (Tundra on the phone): FORK.md, "Launch reopens the last thread".
import { expect, it, vi } from "vite-plus/test";

import { emulateInstalledApp } from "../test/touchDevice";
import { __resetLaunchThreadForTests, noteFirstLoad, pendingLaunchThread } from "./lastShownThread";

// `env.ts` reads the preload's bridge once, at load; hoisted code runs before the imports.
vi.hoisted(() => Reflect.set(window, "desktopBridge", {}));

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
