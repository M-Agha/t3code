// Fork (Right panel): the fork's cases of RightPanelTabs.browser.test.tsx.
import "~/index.css";

import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import type { RightPanelSurface } from "~/rightPanelStore";
import { act, render } from "../../test/render";
import { RightPanelTabs, type RightPanelTabsProps } from "./RightPanelTabs";

const DIFF_SURFACE: RightPanelSurface = { id: "diff", kind: "diff" };

function panelProps(activeSurface: RightPanelSurface): RightPanelTabsProps {
  const noop = () => {};
  return {
    mode: "inline",
    keybindings: [],
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: true,
      isWeb: true,
      isDesktop: false,
    }),
    surfaces: [activeSurface],
    environmentId: EnvironmentId.make("environment-local"),
    activeSurfaceId: activeSurface.id,
    pendingSurfaceIds: new Set(),
    previewSessions: {},
    desktopByTabId: {},
    terminalLabelsById: new Map(),
    onActivate: noop,
    onCloseSurface: noop,
    onCloseSelectedSurfaces: noop,
    onCloseOtherSurfaces: noop,
    onCloseSurfacesToRight: noop,
    onCloseAllSurfaces: noop,
    onCopyFilePath: noop,
    onAddBrowser: noop,
    onAddBrowserInProfile: noop,
    onAddTerminal: noop,
    onAddDiff: noop,
    onAddFiles: noop,
    onAddPullRequest: noop,
    onAddPullRequests: noop,
    onAddDevice: noop,
    browserAvailable: true,
    terminalAvailable: true,
    diffAvailable: true,
    filesAvailable: true,
    pullRequestAvailable: true,
    pullRequestsAvailable: true,
    deviceAvailable: true,
    children: null,
  };
}

async function pressModT() {
  const event = new KeyboardEvent("keydown", {
    key: "t",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(() => {
    document.body.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

describe("surface letters", () => {
  // Upstream's Subagents took the fork's Artifacts letter in 5967; the first match wins a key.
  it("are unique in the empty state and the Add menu, so R opens Artifacts and A Subagents", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const onAddArtifacts = vi.fn();
    const onAddSubagents = vi.fn();
    const noop = () => {};
    await using _screen = await render(
      <RightPanelTabs
        {...panelProps(DIFF_SURFACE)}
        open
        surfaces={[]}
        activeSurfaceId={null}
        keybindings={DEFAULT_RESOLVED_KEYBINDINGS}
        onAddSubagents={onAddSubagents}
        subagentsAvailable
        onAddSideChat={noop}
        sideChatAvailable
        onAddDecisions={noop}
        onAddParked={noop}
        onAddArtifacts={onAddArtifacts}
      >
        {null}
      </RightPanelTabs>,
    );
    const emptyLetters =
      page.getByLabelText("Open a surface").element().getAttribute("data-surface-launcher-keys") ??
      "";
    expect(emptyLetters).toContain("R");
    expect(new Set(emptyLetters).size).toBe(emptyLetters.length);
    await userEvent.keyboard("r");
    expect(onAddArtifacts).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("a");
    expect(onAddSubagents).toHaveBeenCalledTimes(1);

    expect(await pressModT()).toBe(true);
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    const menuLetters = [...menu.element().querySelectorAll("[aria-keyshortcuts]")].map((item) =>
      item.getAttribute("aria-keyshortcuts"),
    );
    expect(menuLetters).toContain("R");
    expect(new Set(menuLetters).size).toBe(menuLetters.length);
    await vi.waitFor(() => {
      expect(menu.element().contains(document.activeElement)).toBe(true);
    });
    await userEvent.keyboard("r");
    await vi.waitFor(() => {
      expect(onAddArtifacts).toHaveBeenCalledTimes(2);
    });
    await expect.element(menu).not.toBeInTheDocument();
  });
});

describe("Parked and Artifacts strip tabs", () => {
  it("show their counts and say them in the tab's name, and show none at zero", async () => {
    const parked: RightPanelSurface = { id: "parked", kind: "parked" };
    const artifacts: RightPanelSurface = { id: "artifacts", kind: "artifacts" };
    const props = panelProps(parked);
    await using screen = await render(
      <RightPanelTabs
        {...props}
        surfaces={[parked, artifacts]}
        activeSurfaceId="parked"
        surfaceCounts={{ parked: 3, artifacts: 0 }}
      >
        {null}
      </RightPanelTabs>,
    );
    const parkedTab = screen.getByRole("button", { name: "Parked, 3", exact: true });
    await expect.element(parkedTab).toBeVisible();
    await expect.element(parkedTab).toHaveTextContent("Parked3");
    await expect
      .element(screen.getByRole("button", { name: "Artifacts", exact: true }))
      .toBeVisible();
  });
});
