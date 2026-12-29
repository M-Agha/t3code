// Fork (Tundra on the phone): FORK.md, "Tundra on the phone", "A mouse and keyboard on an iPad".
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { emulateDevice, emulateIpad, PHONE } from "../../../test/touchDevice";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";

const instanceId = ProviderInstanceId.make("codex");
const instanceEntries = deriveProviderInstanceEntries([
  {
    instanceId,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
  },
]);
const models = new Map([[instanceId, [{ slug: "original", name: "Original model" }]]]);

/** The composer's picker, and the work it left for an idle moment. */
const showPicker = async () => {
  const idle: Array<IdleRequestCallback> = [];
  const spy = vi
    .spyOn(window, "requestIdleCallback")
    .mockImplementation((callback) => idle.push(callback));
  const screen = await render(
    <form>
      <ProviderModelPicker
        environmentId={null}
        activeInstanceId={instanceId}
        model="original"
        lockedProvider={null}
        instanceEntries={instanceEntries}
        modelOptionsByInstance={models}
        effortColumn={<div />}
        onInstanceModelChange={() => {}}
      />
    </form>,
  );
  return {
    idle,
    [Symbol.asyncDispose]: async () => {
      await screen[Symbol.asyncDispose]();
      spy.mockRestore();
    },
  };
};

it.each([
  ["a phone", () => emulateDevice(PHONE)],
  ["an iPad without a mouse", () => emulateIpad({ mouse: false })],
])("the model picker is not made ready ahead of a press on %s", async (_, emulate) => {
  await using _device = await emulate();
  await using picker = await showPicker();
  expect(picker.idle).toHaveLength(0);
});

it("the model picker is made ready ahead of a press on an iPad with a mouse", async () => {
  await using _device = await emulateIpad({ mouse: true });
  await using picker = await showPicker();
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).not.toBeInTheDocument();
  expect(picker.idle).toHaveLength(1);
  await act(() => picker.idle[0]!({ didTimeout: false, timeRemaining: () => 50 }));
  await expect.element(search).toBeInTheDocument();
  await expect.element(search).not.toBeVisible();
});
