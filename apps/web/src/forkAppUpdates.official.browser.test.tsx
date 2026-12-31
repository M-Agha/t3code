// Fork (FORK.md, "The official app"): our screens in upstream's app offer no update of it.
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { downloadedUpdate, refusedUpdate, updatingAppBridge } from "../test/desktopUpdateBridge";
import { render } from "../test/render";

// The app names itself before our modules load, so each case shares this one.
const app = updatingAppBridge("T3 Code");
Reflect.set(window, "desktopBridge", app.bridge);

const { APP_VERSION } = await import("./branding");
const { AboutSettingsPanel } = await import("./components/settings/SettingsPanels");
const { searchSettings } = await import("./components/settings/settingsSearch");
const { SidebarProvider } = await import("./components/ui/sidebar");
const { SidebarUpdatePill } = await import("./components/sidebar/SidebarUpdatePill");
const { useDesktopUpdateState } = await import("./state/desktopUpdate");
const { OutdatedServerUpdateAction } = await import("./components/ServerUpdateAction");
const { showBootError } = await import("./lib/bootError");

function StateProbe() {
  return <output>{JSON.stringify(useDesktopUpdateState())}</output>;
}

it("reads as an app whose updates are off, at the first read and at each later one", async () => {
  await using screen = await render(<StateProbe />);
  const probe = screen.container.querySelector("output")!;
  const readsAsOff = async (currentVersion: string) => {
    await expect.poll(() => probe.textContent).toContain(currentVersion);
    expect(JSON.parse(probe.textContent)).toEqual({
      enabled: false,
      status: "disabled",
      channel: "latest",
      currentVersion,
      hostArch: "arm64",
      appArch: "arm64",
      runningUnderArm64Translation: false,
      availableVersion: null,
      downloadedVersion: null,
      releaseNotes: [],
      omittedReleaseCount: 0,
      downloadPercent: null,
      checkedAt: downloadedUpdate.checkedAt,
      message: null,
      errorContext: null,
      canRetry: false,
    });
  };
  await readsAsOff(downloadedUpdate.currentVersion);
  const later = "0.1.19-nightly.20261231.7100";
  app.push({ ...downloadedUpdate, currentVersion: later });
  await readsAsOff(later);
  const refused = "0.1.19-nightly.20270101.7200";
  app.push({ ...refusedUpdate, currentVersion: refused });
  await readsAsOff(refused);
  app.push(downloadedUpdate);
});

it("the sidebar has no update button", async () => {
  await using screen = await render(
    <SidebarProvider>
      <SidebarUpdatePill />
      <StateProbe />
    </SidebarProvider>,
  );
  await expect
    .poll(() => screen.container.querySelector("output")!.textContent)
    .toContain(downloadedUpdate.currentVersion);
  expect(screen.container.querySelectorAll("button")).toHaveLength(0);
});

it("About says which versions run and who updates them, and offers nothing else", async () => {
  const writeText = vi.fn(async (_text: string) => {});
  using _clipboard = vi
    .spyOn(navigator, "clipboard", "get")
    .mockReturnValue(Object.assign(new EventTarget(), { writeText }) as unknown as Clipboard);
  await using screen = await render(<AboutSettingsPanel />);
  const row = screen.container.querySelector("#app-version")!;
  await expect
    .poll(() => row.querySelector("p")!.textContent)
    .toBe(
      `T3 Code (Nightly) with Tundra's screens ${APP_VERSION}New versions come with Tundra's own install, not from here.`,
    );
  // The app's version is the row's title and the screens' stands below it.
  expect(row.querySelector("h3")!.textContent).toContain(downloadedUpdate.currentVersion);
  expect(row.querySelector("h3")!.textContent).not.toContain("T3 Code");
  expect(row.querySelector<HTMLAnchorElement>("h3 a")!.href).toBe(
    `https://github.com/pingdotgg/t3code/releases/tag/v${downloadedUpdate.currentVersion}`,
  );
  expect(row.querySelectorAll("button")).toHaveLength(1);
  expect(screen.container.querySelector("#update-track")).toBeNull();
  expect(screen.container.querySelector("#cli-command")).toBeNull();

  await screen
    .getByRole("button", { name: `Copy version ${downloadedUpdate.currentVersion}` })
    .click();
  await expect
    .poll(() => writeText.mock.calls)
    .toEqual([[`T3 Code (Nightly) ${downloadedUpdate.currentVersion}, screens ${APP_VERSION}`]]);
});

it("the settings search and the command palette name no row that is not there", () => {
  const found = (query: string) => searchSettings(query).map((item) => item.id);
  expect(found("check for updates")).toContain("app-version");
  expect(found("update track")).not.toContain("update-track");
  expect(found("t3 command")).not.toContain("cli-command");
});

it("a machine on another release track is not sent to the row that is not there", async () => {
  await using screen = await render(
    <OutdatedServerUpdateAction
      environmentId={EnvironmentId.make("other-mac")}
      serverLabel="Other Mac"
      fromVersion="0.1.18-nightly.20261201.5000"
      targetVersion="0.1.19"
      switchedOn
    />,
  );
  expect(screen.container.textContent).toBe("On another release track. Update it on that machine.");
});

it("the page for a failed start offers neither the update nor a new copy of the app", async () => {
  const shell = document.createElement("div");
  shell.id = "boot-shell";
  document.body.append(shell);
  using _error = vi.spyOn(console, "error").mockImplementation(() => {});
  showBootError(new Error("made up"));
  // What Tundra's page would show its button on.
  app.push(downloadedUpdate);
  expect(shell.querySelector("#boot-error-actions")!.textContent).toContain("Reload");
  for (const button of shell.querySelectorAll<HTMLButtonElement>("#boot-error-actions button")) {
    if (button.textContent !== "Reload") expect(button.hidden).toBe(true);
  }
  expect(shell.textContent).not.toContain("Download and reinstall");
  shell.remove();
});
