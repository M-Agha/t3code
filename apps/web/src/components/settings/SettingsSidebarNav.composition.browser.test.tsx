import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { DESKTOP, emulateDevice, IPAD_PORTRAIT, PHONE } from "../../../test/touchDevice";
import { SidebarProvider } from "../ui/sidebar";
import { SettingsSidebarNav } from "./SettingsSidebarNav";
import { type SettingsSearchItem } from "./settingsSearch";

const THEME_ITEM: SettingsSearchItem = { id: "theme", title: "Theme", to: "/settings/appearance" };
const settingsSearch = vi.hoisted((): { items: ReadonlyArray<SettingsSearchItem> } => ({
  items: [],
}));

/** The nav is shown or hidden by its classes; tests that need neither run unstyled. */
async function injectAppCss(): Promise<Disposable> {
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = (await import("~/index.css?inline")).default;
  return { [Symbol.dispose]: () => style.remove() };
}

function setup(items: ReadonlyArray<SettingsSearchItem> = [THEME_ITEM]) {
  settingsSearch.items = items;
}

vi.mock("./useAvailableSettingsSearchItems", () => ({
  useAvailableSettingsSearchItems: () => settingsSearch.items,
  useHasSecretProvidersEnvironment: () => false,
}));
const mcpFailures = vi.hoisted((): { current: ReadonlyArray<unknown> } => ({ current: [] }));
vi.mock("../../state/presentation", async (importOriginal) => {
  const Atom = await import("effect/reactivity/Atom");
  return {
    ...(await importOriginal<object>()),
    mcpFailuresByEnvironmentAtom: Atom.setIdleTTL(
      Atom.make(() => mcpFailures.current),
      0,
    ),
  };
});
vi.mock("../chat/GlobalVoiceInputIndicator", () => ({ GlobalVoiceInputIndicator: () => null }));

it("ignores composing keys in the search", async () => {
  setup();
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("theme");
  await expect.element(page.getByRole("option", { name: /Theme/ })).toBeVisible();

  for (const composition of [
    { key: "Enter", isComposing: true, keyCode: 13 },
    { key: "Enter", isComposing: false, keyCode: 229 },
    { key: "Escape", isComposing: true, keyCode: 27 },
    { key: "Escape", isComposing: false, keyCode: 229 },
    { key: "ArrowDown", isComposing: true, keyCode: 40 },
    { key: "ArrowUp", isComposing: true, keyCode: 38 },
  ]) {
    const event = new KeyboardEvent("keydown", { ...composition, bubbles: true, cancelable: true });
    await act(() => search.element().dispatchEvent(event));
    expect(event.defaultPrevented, JSON.stringify(composition)).toBe(false);
    expect(screen.router?.state.location.pathname).toBe("/settings/general");
    await expect.element(search).toHaveValue("theme");
  }

  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/appearance"),
  );
  await expect.element(search).toHaveValue("");
});

it("keeps the query after opening a result on a wide layout and clears it when narrowed", async () => {
  const accent: SettingsSearchItem = {
    id: "theme-accent",
    title: "Theme accent",
    to: "/settings/general",
  };
  setup([THEME_ITEM, accent]);
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(1280, 800);
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("theme");

  await page.getByRole("option", { name: /^Theme\s*Appearance/ }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe("theme"));
  expect(screen.router?.state.location.pathname).toBe("/settings/appearance");
  await expect.element(search).toHaveValue("theme");

  await page.getByRole("option", { name: /Theme accent/ }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe("theme-accent"));
  expect(screen.router?.state.location.pathname).toBe("/settings/general");
  await expect.element(search).toHaveValue("theme");

  await search.click();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await expect.element(page.getByRole("option", { name: /Theme accent/ })).not.toBeInTheDocument();

  let documentEscapes = 0;
  const countEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape") documentEscapes += 1;
  };
  document.addEventListener("keydown", countEscape);
  using _listener = {
    [Symbol.dispose]: () => document.removeEventListener("keydown", countEscape),
  };
  await search.fill("theme");
  await userEvent.keyboard("{Tab}");
  await expect.element(page.getByRole("button", { name: "Clear settings search" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await expect.element(search).toHaveFocus();
  expect(documentEscapes).toBe(0);

  await search.fill("theme");
  await page.getByRole("option", { name: /Theme accent/ }).click();
  await page.viewport(640, 800);
  await expect.element(search).toHaveValue("");
  await expect.element(page.getByRole("option", { name: /Theme accent/ })).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Appearance" })).toBeInTheDocument();
  await userEvent.keyboard("{Control>}f{/Control}");
  await search.fill("theme");
  await expect.element(page.getByRole("option", { name: /Theme accent/ })).toBeVisible();
});

// Fork (Tundra on the phone): below md the nav is out of sight on a section's page, so a search
// shortcut opens it there, where upstream had an icon rail with a search button.
it("navigates from a section label in the compact search overlay and closes on blank space or Escape", async () => {
  setup();
  using _styles = await injectAppCss();
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(640, 800);
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <button type="button">Elsewhere</button>
      <SettingsSidebarNav pathname="/settings/general" />
    </SidebarProvider>,
    { router: "/settings/general" },
  );
  const search = page.getByRole("combobox", { name: "Search settings" });
  await expect.element(search).not.toBeInTheDocument();
  await userEvent.keyboard("/");
  await expect.element(search).toHaveFocus();

  await page.getByText("Appearance").click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/appearance"),
  );
  await expect.element(search).not.toBeInTheDocument();

  await userEvent.keyboard("/");
  await page.getByRole("heading", { name: "Agents" }).click();
  await expect.element(search).not.toBeInTheDocument();

  let documentEscapes = 0;
  const countEscape = (event: KeyboardEvent) => {
    if (event.key === "Escape") documentEscapes += 1;
  };
  document.addEventListener("keydown", countEscape);
  using _listener = {
    [Symbol.dispose]: () => document.removeEventListener("keydown", countEscape),
  };
  const opener = page.getByRole("button", { name: "Elsewhere" });
  await act(() => (opener.element() as HTMLElement).focus());
  await userEvent.keyboard("/");
  await search.fill("theme");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).toHaveValue("");
  await userEvent.keyboard("{Escape}");
  await expect.element(search).not.toBeInTheDocument();
  await expect.element(opener).toHaveFocus();
  expect(documentEscapes).toBe(0);

  // With the opener gone, the hidden search still lets go, before the browser would make it.
  await userEvent.keyboard("/");
  await expect.element(search).toHaveFocus();
  const input = search.element();
  opener.element().remove();
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(document.activeElement).not.toBe(input);

  await page.viewport(1280, 800);
  await search.click();
  await userEvent.keyboard("{Escape}");
  expect(documentEscapes).toBe(1);
});

// Fork (Tundra on the phone): the settings list on a phone, the nav beside the page elsewhere.
it.each([
  ["phone", PHONE, true, "/settings"],
  ["small phone", { width: 360, height: 780 }, true, "/settings"],
  ["upright iPad", IPAD_PORTRAIT, true, "/settings/general"],
  ["desktop", DESKTOP, false, "/settings/general"],
] as const)(
  "the settings nav shows each section's name whole (%s)",
  async (_, size, touch, path) => {
    setup();
    using _styles = await injectAppCss();
    await using _device = await emulateDevice(size, { touch });
    await using _screen = await render(
      <SidebarProvider defaultOpen>
        <SettingsSidebarNav pathname={path} listShown={path === "/settings"} />
      </SidebarProvider>,
      { router: path },
    );
    await expect.element(page.getByRole("button", { name: "General", exact: true })).toBeVisible();
    const sections = [...document.querySelectorAll("[data-settings-section]")];
    expect(sections.length).toBeGreaterThan(20);
    for (const section of sections) {
      const label = section.querySelector(":scope > span:last-child")!;
      const name = section.getAttribute("data-settings-section")!;
      expect(label.getBoundingClientRect().width, name).toBeGreaterThan(1);
      expect(label.scrollWidth, name).toBeLessThanOrEqual(label.clientWidth);
      expect(label.scrollHeight, name).toBeLessThanOrEqual(label.clientHeight);
      if (path === "/settings") {
        const row = section.getBoundingClientRect();
        expect(row.height, name).toBeGreaterThanOrEqual(44);
        expect(row.width, name).toBeGreaterThan(size.width * 0.9);
      }
    }
  },
);

// A search from the list, on a phone, puts the setting's page over the list.
it("a search on the phone's list opens the setting over the list", async () => {
  setup();
  using _styles = await injectAppCss();
  await using _device = await emulateDevice(PHONE);
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings" listShown />
    </SidebarProvider>,
    { router: "/settings" },
  );
  const before = screen.router!.state.location.state.__TSR_index;
  const search = page.getByRole("combobox", { name: "Search settings" });
  await search.fill("theme");
  await page.getByRole("option", { name: /Theme/ }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/appearance"),
  );
  expect(screen.router!.state.location.state.__TSR_index).toBe(before + 1);
});

// The list stays on screen while a section loads, and the location is already the section's.
it("a second tap on the phone's list, while the first section loads, takes the first one's entry", async () => {
  setup();
  await using _device = await emulateDevice(PHONE);
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/labs" listShown />
    </SidebarProvider>,
    { router: "/settings/labs" },
  );
  const before = screen.router!.state.location.state.__TSR_index;
  await page.getByRole("button", { name: "Appearance" }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/appearance"),
  );
  expect(screen.router!.state.location.state.__TSR_index).toBe(before);
});

it("on the phone's list an MCP warning opens Tools over the list", async () => {
  setup();
  mcpFailures.current = [
    {
      environmentId: "machine-1",
      label: "Machine",
      failures: [{ definedBy: "user", projectId: null, name: "docs" }],
    },
  ];
  using _failures = { [Symbol.dispose]: () => (mcpFailures.current = []) };
  await using _device = await emulateDevice(PHONE);
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings" listShown />
    </SidebarProvider>,
    { router: "/settings" },
  );
  const before = screen.router!.state.location.state.__TSR_index;
  await page.getByRole("button", { name: "1 MCP server needs attention" }).click();
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/settings/tools"));
  expect(screen.router!.state.location.search).toEqual({ machine: "machine-1" });
  expect(screen.router!.state.location.state.__TSR_index).toBe(before + 1);
});

// A scope change still loading is in the address first; the page on screen has the older one.
it("beside a section, a click keeps the address's scope", async () => {
  setup();
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <SettingsSidebarNav pathname="/settings/general" sectionScope={{ machine: "older" }} />
    </SidebarProvider>,
    { router: "/settings/general?machine=newer" },
  );
  await page.getByRole("button", { name: "Appearance" }).click();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/settings/appearance"),
  );
  expect(screen.router!.state.location.search).not.toHaveProperty("machine", "older");
});
