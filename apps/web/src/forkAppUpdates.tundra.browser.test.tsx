// Fork (FORK.md, "The official app"): Tundra keeps every offer that upstream's app loses there.
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { downloadedUpdate, updatingAppBridge } from "../test/desktopUpdateBridge";
import { render } from "../test/render";

// The app names itself before our modules load, so each case shares this one.
const app = updatingAppBridge("Tundra");
Reflect.set(window, "desktopBridge", app.bridge);

const { AboutSettingsPanel } = await import("./components/settings/SettingsPanels");
const { searchSettings } = await import("./components/settings/settingsSearch");
const { SidebarProvider } = await import("./components/ui/sidebar");
const { SidebarUpdatePill } = await import("./components/sidebar/SidebarUpdatePill");
const { OutdatedServerUpdateAction } = await import("./components/ServerUpdateAction");
const { showBootError } = await import("./lib/bootError");

it("About keeps the update, the track and the t3 command", async () => {
  const writeText = vi.fn(async (_text: string) => {});
  using _clipboard = vi
    .spyOn(navigator, "clipboard", "get")
    .mockReturnValue(Object.assign(new EventTarget(), { writeText }) as unknown as Clipboard);
  await using screen = await render(<AboutSettingsPanel />);
  await expect.element(screen.getByRole("button", { name: "Install" }).first()).toBeVisible();
  await expect.element(screen.getByRole("combobox", { name: "Update track" })).toBeVisible();
  await expect.element(screen.getByText(/^Another t3 at /)).toBeVisible();
  expect(screen.container.querySelector("#app-version h3")!.textContent).toContain(
    downloadedUpdate.currentVersion,
  );
  expect(screen.container.textContent).not.toContain("New versions come with");
  await screen
    .getByRole("button", { name: `Copy version ${downloadedUpdate.currentVersion}` })
    .click();
  await expect.poll(() => writeText.mock.calls).toEqual([[downloadedUpdate.currentVersion]]);
});

it("the sidebar keeps the update button", async () => {
  await using screen = await render(
    <SidebarProvider>
      <SidebarUpdatePill />
    </SidebarProvider>,
  );
  await expect.element(screen.getByRole("button").first()).toBeVisible();
});

it("the settings search and a machine on another track still name the update track", async () => {
  expect(searchSettings("update track").map((item) => item.id)).toContain("update-track");
  expect(searchSettings("t3 command").map((item) => item.id)).toContain("cli-command");
  await using screen = await render(
    <OutdatedServerUpdateAction
      environmentId={EnvironmentId.make("other-mac")}
      serverLabel="Other Mac"
      fromVersion="0.1.18-nightly.20261201.5000"
      targetVersion="0.1.19"
      switchedOn
    />,
  );
  expect(screen.container.textContent).toBe("Switch tracks in About → Update track");
});

it("the page for a failed start keeps the update and the download", async () => {
  const shell = document.createElement("div");
  shell.id = "boot-shell";
  document.body.append(shell);
  using _error = vi.spyOn(console, "error").mockImplementation(() => {});
  showBootError(new Error("made up"));
  const update = shell.querySelector<HTMLButtonElement>("#boot-error-update")!;
  await expect.poll(() => update.textContent).toBe("Restart to update");
  expect(update.hidden).toBe(false);
  expect(shell.textContent).toContain("Download and reinstall");
  shell.remove();
});
