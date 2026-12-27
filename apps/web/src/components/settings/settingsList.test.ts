import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

/** The module as a page load gets it: only the tab's storage is carried over. */
const load = () => {
  vi.resetModules();
  return import("./settingsList");
};
const entry = (index: number, pathname: string) => ({
  pathname,
  href: pathname,
  search: "",
  hash: "",
  state: { __TSR_index: index },
});

it("finds the list under its sections, after a reload too", async () => {
  const before = await load();
  before.noteSettingsEntry(entry(2, "/settings"));
  before.noteSettingsEntry(entry(3, "/settings/maintenance"));
  before.noteSettingsEntry(entry(4, "/settings/diagnostics"));
  const after = await load();
  expect(after.stepsToSettingsList(3)).toBe(1);
  expect(after.stepsToSettingsList(4)).toBe(2);
});

it("forgets a list whose entry another page took", async () => {
  const { noteSettingsEntry, stepsToSettingsList } = await load();
  noteSettingsEntry(entry(2, "/settings"));
  noteSettingsEntry(entry(2, "/environment/thread"));
  noteSettingsEntry(entry(3, "/settings/labs"));
  expect(stepsToSettingsList(3)).toBe(0);
});
