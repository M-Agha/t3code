// oxlint-disable t3code/no-mock-soup-in-tests -- the whole app over a fake socket, the one layer mocked, as in ChatView.fork.browser.test.tsx.
// Fork (FORK.md, "Navigation entries"): the fork's own footer buttons in
// upstream's list. Each case runs in the whole app, with the footer the list speaks of.
import type * as Context from "effect/Context";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The routes load these lazily, and their first transform is longer than a test may take.
import "~/components/ChatView";
import "~/components/catchUp/CatchUpPage";
import "~/components/settings/SettingsPanels";
import { useShownForkEntries } from "~/components/settings/forkNavigationEntries";
import { openCommandPalette } from "~/commandPaletteBus";
import { readWorkflowEnvironmentIds } from "~/components/workflows/useWorkflowEnvironmentIds";
import { __resetLaunchThreadForTests, endLaunch } from "~/lastShownThread";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentPresentations } from "~/state/presentation";
import appCss from "../../index.css?inline";
import {
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/forkApp";
import { act } from "../../../test/render";
import { emulateDevice, PHONE } from "../../../test/touchDevice";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

// Called once each time the footer's fork buttons are drawn; it works as before.
vi.mock("~/components/settings/forkNavigationEntries", { spy: true });

const UPSTREAM_KEY = "t3code.hiddenNavigationEntries";
const FORK_KEY = "t3code:fork:hidden-navigation-entries";
const WINDOW = { width: 900, height: 900 };

const row = page.getByRole("button", { name: /^Navigation entries:/ });
const entry = (name: string) => page.getByRole("menuitemcheckbox", { name, exact: true });
const footerButton = (name: string) =>
  page
    .elementLocator(document.body)
    .getByRole("button", { name, exact: true, includeHidden: true });
const reset = page.getByRole("button", { name: "Show all navigation entries" });
const restore = page.getByRole("button", { name: "Restore device defaults" });
const stored = (key: string) => JSON.parse(localStorage.getItem(key) ?? "null") as unknown;
const offered = () =>
  page
    .getByRole("menuitemcheckbox")
    .elements()
    .map((item) => item.textContent);

/** The app at `path`; the footer is behind Settings, or in the phone's sheet. */
async function open(
  path: string,
  size: { readonly width: number; readonly height: number },
  { workflowsEnabled = true, hidden = {} as Record<string, ReadonlyArray<string>> } = {},
) {
  const stack = new AsyncDisposableStack();
  onTestFinished(() => stack.disposeAsync());
  stack.defer(() => {
    localStorage.removeItem(UPSTREAM_KEY);
    localStorage.removeItem(FORK_KEY);
  });
  for (const [key, value] of Object.entries(hidden))
    localStorage.setItem(key, JSON.stringify(value));
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = appCss;
  stack.defer(() => style.remove());
  stack.use(
    installFakeEnvironment([threadWithHistory("thread-navigation", 1)], {
      settings: { workflowsEnabled },
    }),
  );
  stack.use(await emulateDevice(size, { touch: size === PHONE }));
  if (path !== "/") endLaunch();
  const app = stack.use(await openApp(path));
  // The page is there before the machine's settings, and would have no Workflows until they come.
  await vi.waitFor(
    () => {
      const configs = [...appAtomRegistry.get(environmentPresentations.serverConfigsAtom).values()];
      expect(configs.map(({ settings }) => settings.workflowsEnabled)).toEqual([workflowsEnabled]);
      expect(readWorkflowEnvironmentIds()).toHaveLength(workflowsEnabled ? 1 : 0);
    },
    { timeout: 10_000 },
  );
  return app;
}

/** A second window of this address: the browser tells this one of what it stores. */
const otherWindow = () => {
  const frame = document.body.appendChild(document.createElement("iframe"));
  onTestFinished(() => frame.remove());
  return frame.contentWindow!;
};

const iconOf = (element: Element) =>
  [...element.querySelector('svg[class*="lucide-"]')!.classList].find((name) =>
    /^lucide-./.test(name),
  );

it("lists Catch up beside upstream's entries, and hides and shows its button at once", async () => {
  await open("/settings/general", WINDOW);
  await expect.element(footerButton("Catch up")).toBeInTheDocument();
  const button = footerButton("Catch up").element();
  await row.click();
  // Workflows are on, but a window this wide draws no button for them.
  await vi.waitFor(() =>
    expect(offered()).toEqual(["Catch up", "Pull requests", "Issues", "Usage"]),
  );
  const usage = entry("Usage").element();
  const catchUp = entry("Catch up").element();
  expect(catchUp.className).toBe(usage.className);
  expect({ entry: iconOf(catchUp), button: iconOf(button) }).toEqual({
    entry: "lucide-list-checks",
    button: "lucide-list-checks",
  });

  await entry("Catch up").click();
  await expect.element(entry("Catch up")).toHaveAttribute("aria-checked", "false");
  await expect.element(footerButton("Catch up")).not.toBeInTheDocument();
  await expect.element(footerButton("Usage")).toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect
    .element(
      page.getByRole("button", {
        name: "Navigation entries: Pull requests, Issues, Usage",
        exact: true,
      }),
    )
    .toBeVisible();

  await reset.click();
  await expect.element(reset).not.toBeInTheDocument();
  await expect.element(footerButton("Catch up")).toBeInTheDocument();
  await expect.element(row).toHaveTextContent("Catch up, Pull requests, Issues, Usage");
});

it("keeps what is hidden of ours out of upstream's list, whatever that list holds", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  onTestFinished(() => errors.mockRestore());
  await open("/settings/general", WINDOW);
  await row.click();
  await entry("Issues").click();
  await entry("Catch up").click();
  await vi.waitFor(() => expect(stored(FORK_KEY)).toEqual(["catchUp"]));
  expect(stored(UPSTREAM_KEY)).toEqual(["issues"]);
  await entry("Issues").click();
  await vi.waitFor(() => expect(stored(UPSTREAM_KEY)).toEqual([]));
  expect(stored(FORK_KEY)).toEqual(["catchUp"]);

  // Neither list was offered a name of the other's, which its schema refuses with an error.
  expect(errors.mock.calls.filter(([what]) => String(what).includes("LOCALSTORAGE"))).toEqual([]);

  // A newer official app's list, with a name this build does not know: ours leaves it as it is.
  localStorage.setItem(UPSTREAM_KEY, '["issues","wrapped"]');
  await entry("Catch up").click();
  await vi.waitFor(() => expect(stored(FORK_KEY)).toEqual([]));
  expect(stored(UPSTREAM_KEY)).toEqual(["issues", "wrapped"]);
});

it("offers Workflows on a phone whose machine runs them, and takes its button away", async () => {
  await open("/settings/general", PHONE);
  await row.click();
  await vi.waitFor(() =>
    expect(offered()).toEqual(["Catch up", "Workflows", "Pull requests", "Issues", "Usage"]),
  );
  expect(iconOf(entry("Workflows").element())).toBe("lucide-workflow");
  await entry("Workflows").click();
  await vi.waitFor(() => expect(stored(FORK_KEY)).toEqual(["workflows"]));
  await userEvent.keyboard("{Escape}");
  await expect.element(row).toHaveTextContent("Catch up, Pull requests, Issues, Usage");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Toggle main sidebar" }).first().click();
  await expect.element(footerButton("Catch up")).toBeVisible();
  await expect.element(footerButton("Workflows")).not.toBeInTheDocument();

  await act(() => localStorage.removeItem(FORK_KEY));
  await act(() => window.dispatchEvent(new StorageEvent("storage", { key: FORK_KEY })));
  await expect.element(footerButton("Workflows")).toBeVisible();
  expect(iconOf(footerButton("Workflows").element())).toBe("lucide-workflow");
});

it("offers Workflows up to the last width that has the phone's sidebar", async () => {
  await open("/settings/general", { width: 767, height: 900 });
  await row.click();
  await vi.waitFor(() =>
    expect(offered()).toEqual(["Catch up", "Workflows", "Pull requests", "Issues", "Usage"]),
  );
});

it("offers no Workflows on a phone whose machines run none", async () => {
  await open("/settings/general", PHONE, { workflowsEnabled: false });
  await row.click();
  await expect.element(entry("Catch up")).toBeVisible();
  expect(offered()).toEqual(["Catch up", "Pull requests", "Issues", "Usage"]);
});

it("in a wide window a hidden Workflows is no change there, and goes with the row's reset", async () => {
  await open("/settings/general", WINDOW, { hidden: { [FORK_KEY]: ["workflows"] } });
  await expect.element(row).toHaveTextContent("Catch up, Pull requests, Issues, Usage");
  await expect.element(reset).not.toBeInTheDocument();
  await row.click();
  await entry("Catch up").click();
  await vi.waitFor(() => expect(stored(FORK_KEY)).toEqual(["workflows", "catchUp"]));
  await userEvent.keyboard("{Escape}");
  await reset.click();
  await vi.waitFor(() => expect(stored(FORK_KEY)).toEqual([]));
});

it("Restore device defaults counts a Workflows hidden in a wide window, and clears it", async () => {
  await open("/settings/general", WINDOW, { hidden: { [FORK_KEY]: ["workflows"] } });
  await expect.element(restore).toBeEnabled();
  await restore.click();
  await expect.element(page.getByText(/This will reset: .*Navigation entries/)).toBeVisible();
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await vi.waitFor(() => expect(stored(FORK_KEY)).toEqual([]));
});

it("Restore device defaults also shows what another window hid while it asked", async () => {
  await open("/settings/general", WINDOW, { hidden: { [FORK_KEY]: ["catchUp"] } });
  await restore.click();
  const confirm = page.getByRole("button", { name: "Confirm", exact: true });
  await expect.element(confirm).toBeVisible();
  otherWindow().localStorage.setItem(UPSTREAM_KEY, '["usage"]');
  await expect.element(footerButton("Usage")).not.toBeInTheDocument();
  await confirm.click();
  await vi.waitFor(() => expect(stored(FORK_KEY)).toEqual([]));
  expect(stored(UPSTREAM_KEY)).toEqual([]);
  await expect.element(footerButton("Usage")).toBeInTheDocument();
});

it("a choice of upstream's entries leaves our list unwritten and our buttons as drawn", async () => {
  await open("/settings/general", WINDOW);
  await row.click();
  await expect.element(entry("Usage")).toBeVisible();
  const draws = vi.mocked(useShownForkEntries).mockClear();
  await entry("Usage").click();
  await expect.element(footerButton("Usage")).not.toBeInTheDocument();
  expect(stored(UPSTREAM_KEY)).toEqual(["usage"]);
  expect(stored(FORK_KEY)).toBeNull();
  expect(draws).not.toHaveBeenCalled();
  // The count does count.
  await entry("Catch up").click();
  await expect.element(footerButton("Catch up")).not.toBeInTheDocument();
  expect(draws).toHaveBeenCalled();
});

it("another open window's choice takes effect here at once", async () => {
  await open("/settings/general", WINDOW);
  await expect.element(footerButton("Catch up")).toBeInTheDocument();
  otherWindow().localStorage.setItem(FORK_KEY, '["catchUp"]');
  await expect.element(footerButton("Catch up")).not.toBeInTheDocument();
  await expect.element(row).toHaveTextContent("Pull requests, Issues, Usage");
});

it("a hidden Catch up still opens at launch, by its key and from the palette", async () => {
  __resetLaunchThreadForTests();
  const { router } = await open("/", WINDOW, { hidden: { [FORK_KEY]: ["catchUp"] } });
  const at = () => router.state.location.pathname;
  await vi.waitFor(() => expect(at()).toBe("/catch-up"));
  await expect.element(footerButton("Usage")).toBeInTheDocument();
  await expect.element(footerButton("Catch up")).not.toBeInTheDocument();

  await act(() => router.navigate({ to: "/usage" }));
  await userEvent.keyboard("{ControlOrMeta>}{Shift>}u{/Shift}{/ControlOrMeta}");
  await vi.waitFor(() => expect(at()).toBe("/catch-up"));

  await act(() => router.navigate({ to: "/usage" }));
  await act(() => openCommandPalette());
  await page.getByRole("option", { name: /^Open catch up/ }).click();
  await vi.waitFor(() => expect(at()).toBe("/catch-up"));

  // A phone's footer is in its sheet.
  await page.viewport(PHONE.width, PHONE.height);
  await page.getByRole("button", { name: "Toggle main sidebar" }).first().click();
  await expect.element(footerButton("Usage")).toBeVisible();
  await expect.element(footerButton("Catch up")).not.toBeInTheDocument();
});
