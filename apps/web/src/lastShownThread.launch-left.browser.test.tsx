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

it("a cold launch moves no one who left / while it waited, and a later / opens a draft", async () => {
  const thread = threadWithHistory("thread-cold-left", 1);
  localStorage.setItem(
    "t3code:last-shown-thread:v1",
    JSON.stringify({ environmentId: ENVIRONMENT_ID, threadId: thread.id }),
  );
  using _environment = installFakeEnvironment([thread]);
  using descriptor = holdEnvironmentDescriptor();
  await using _device = await emulateDevice(PHONE);
  using _installed = emulateInstalledApp();
  await using app = await openApp("/");
  expect(app.router.state.location.pathname).toBe("/");

  // The Mac answers while the navigation away is still loading.
  const leaving = app.router.navigate({ to: "/settings/general" });
  descriptor.release();
  await leaving;
  // The thread list arriving shows the Mac has answered.
  await expect.element(page.getByText(`Thread ${thread.id}`).first()).toBeInTheDocument();
  expect(app.router.state.location.pathname).toBe("/settings/general");

  await app.router.navigate({ to: "/" });
  await vi.waitFor(() => expect(app.router.state.location.pathname).toMatch(/^\/draft\//));
});
