// oxlint-disable t3code/no-mock-soup-in-tests -- a cold start needs a module graph of its own, so this cannot join ChatView.browser.test.tsx, whose socket fake (the same vi.mock) upstream grandfathers (legacy-mock-soup-allowlist.json).
// Fork (Tundra on the phone): an installed app's cold launch, in a file of its own so the app starts
// with no environment registered (module state outlives a test). FORK.md, "Launch reopens the
// last thread".
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/components/ChatView";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../test/fakeEnvironment";
import { openApp } from "../test/forkApp";
import { holdEnvironmentDescriptor } from "../test/forkEnvironment";
import { act, fakeTimers } from "../test/render";
import { emulateDevice, emulateInstalledApp, PHONE } from "../test/touchDevice";

// The socket is the only fake layer.
vi.mock("../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("a cold launch opens a draft when its Mac has not answered within 5 s, and stays there", async () => {
  const thread = threadWithHistory("thread-cold-bound", 1);
  localStorage.setItem(
    "t3code:last-shown-thread:v1",
    JSON.stringify({ environmentId: ENVIRONMENT_ID, threadId: thread.id }),
  );
  using _environment = installFakeEnvironment([thread]);
  using descriptor = holdEnvironmentDescriptor();
  await using _device = await emulateDevice(PHONE);
  using _installed = emulateInstalledApp();
  // Faked before the app mounts, so the launch's bound is a fake timer; real time still runs.
  using _timers = fakeTimers({ shouldAdvanceTime: true });
  await using app = await openApp("/");
  expect(app.router.state.location.pathname).toBe("/");

  await act(() => vi.advanceTimersByTime(5_000));
  // The launch gave up at the bound. With its Mac still silent there is no project to start a
  // draft in, so the page stays at /; mounting / again in this page load starts no new launch.
  await app[Symbol.asyncDispose]();
  await using again = await openApp("/");
  descriptor.release();
  await vi.waitFor(() => expect(again.router.state.location.pathname).toMatch(/^\/draft\//));
  // The Mac answered after the bound: the draft stays.
  await expect.element(page.getByText(`Thread ${thread.id}`).first()).toBeInTheDocument();
  expect(again.router.state.location.pathname).toMatch(/^\/draft\//);
});
