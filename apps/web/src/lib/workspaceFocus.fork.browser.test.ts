// Fork: FORK.md, "Tundra on the phone", "No sheet brings the keyboard up".
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { emulateIpad } from "../../test/touchDevice";
import { focusOptions } from "./focusKeyboard";
import { createWorkspaceFocusController } from "./workspaceFocus";

/** An area with a control of its own and a message box, as a side chat's tab has. */
function areaWithMessageBox(name = "panel") {
  const panel = document.createElement("section");
  panel.dataset.workspaceArea = name;
  panel.dataset.workspaceOrder = "1";
  panel.tabIndex = -1;
  panel.innerHTML = `<button>Close</button><div contenteditable="true" data-box>Text</div>`;
  document.body.append(panel);
  const controller = createWorkspaceFocusController(document);
  return {
    controller,
    button: panel.querySelector("button"),
    box: panel.querySelector<HTMLElement>("[data-box]"),
    [Symbol.dispose]: () => {
      controller.dispose();
      panel.remove();
    },
  };
}

it.each([
  ["passes over", false],
  ["goes to", true],
] as const)(
  "on a touch screen a panel's focus %s its message box, asked for by name or not (mouse: %s)",
  async (_, mouse) => {
    await using _device = await emulateIpad({ mouse });
    using panel = areaWithMessageBox();
    expect(panel.controller.focus("panel")).toBe(true);
    expect(document.activeElement).toBe(mouse ? panel.box : panel.button);
    panel.button?.focus();
    expect(panel.controller.focus("panel", true, "[data-box]")).toBe(true);
    expect(document.activeElement).toBe(mouse ? panel.box : panel.button);
  },
);

it("F6 goes to a text field on a touch screen, since whoever presses it has a keyboard", async () => {
  await using _device = await emulateIpad({ mouse: false });
  using panel = areaWithMessageBox();
  panel.button?.remove();
  panel.controller.move(1);
  expect(document.activeElement).toBe(panel.box);
});

it("the text field F6 went to is passed over again by what comes after it", async () => {
  await using _device = await emulateIpad({ mouse: false });
  using panel = areaWithMessageBox();
  panel.controller.move(1);
  expect(document.activeElement).toBe(panel.box);
  panel.box?.blur();
  expect(panel.controller.focus("panel", false)).toBe(true);
  expect(document.activeElement).toBe(panel.button);
});

it("a control taken away from the message box leaves the phone's keyboard to whoever is typing", async () => {
  await using _device = await emulateIpad({ mouse: false });
  using composer = areaWithMessageBox("composer");
  composer.button?.focus();
  composer.button?.remove();
  await vi.waitFor(() => expect(document.activeElement).toBe(composer.box));
});

it("a control taken away anywhere else brings no keyboard up, whatever was lost before it", async () => {
  await using _device = await emulateIpad({ mouse: false });
  using composer = areaWithMessageBox("composer");
  composer.button?.focus();
  composer.button?.remove();
  await vi.waitFor(() => expect(document.activeElement).toBe(composer.box));
  using panel = areaWithMessageBox();
  panel.button?.focus();
  panel.button?.remove();
  await vi.waitFor(() =>
    expect(document.activeElement?.closest("[data-workspace-area]")).toBe(panel.box?.parentElement),
  );
  expect(document.activeElement).not.toBe(panel.box);
});

it("two controls lost in one frame: the panel's own search brings no keyboard up", async () => {
  await using _device = await emulateIpad({ mouse: false });
  using composer = areaWithMessageBox("composer");
  using panel = areaWithMessageBox();
  panel.button?.focus();
  panel.button?.remove();
  composer.button?.focus();
  composer.button?.remove();
  await vi.waitFor(() =>
    expect(document.activeElement?.closest("[data-workspace-area]")).toBe(panel.box?.parentElement),
  );
  expect(document.activeElement).not.toBe(panel.box);
});

/** A finger on the page, then a key, after which a browser draws the ring for a focus given by a script. */
const fingerThenKey = async () => {
  document.body.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch" }));
  const field = document.createElement("textarea");
  document.body.append(field);
  field.focus();
  await userEvent.keyboard("a");
  field.dispatchEvent(new Event("keydown", { bubbles: true })); // As autofill sends it.
  field.remove();
};

it("a text field that gets the focus after a finger keeps its ring, a button has none", async () => {
  await using _device = await emulateIpad({ mouse: true });
  using panel = areaWithMessageBox();
  await fingerThenKey();
  expect(panel.controller.focus("panel", false)).toBe(true);
  expect(document.activeElement).toBe(panel.box);
  expect(panel.box?.matches(":focus-visible")).toBe(true);
  panel.box?.remove();
  expect(panel.controller.focus("panel", false)).toBe(true);
  expect(document.activeElement).toBe(panel.button);
  expect(panel.button?.matches(":focus-visible")).toBe(false);
});

it("a mouse is no finger: whoever types in a clicked field still sees where the focus goes next", async () => {
  using panel = areaWithMessageBox();
  await fingerThenKey();
  await userEvent.click(panel.box!);
  await userEvent.keyboard("a");
  panel.box?.remove();
  expect(panel.controller.focus("panel", false)).toBe(true);
  expect(document.activeElement).toBe(panel.button);
  expect(panel.button?.matches(":focus-visible")).toBe(true);
});

it.each(["{Escape}", "{Control>}k{/Control}"])(
  "%s in a text field is a real keyboard's: the focus shows where it goes next",
  async (key) => {
    using panel = areaWithMessageBox();
    await fingerThenKey();
    panel.box?.focus();
    await userEvent.keyboard(key);
    panel.box?.remove();
    expect(panel.controller.focus("panel", false)).toBe(true);
    expect(document.activeElement).toBe(panel.button);
    expect(panel.button?.matches(":focus-visible")).toBe(true);
  },
);

it("F6 after a finger shows where the focus goes, whoever hears the key first", async () => {
  using panel = areaWithMessageBox();
  await fingerThenKey();
  panel.box?.remove();
  panel.controller.move(1);
  expect(document.activeElement).toBe(panel.button);
  expect(panel.button?.matches(":focus-visible")).toBe(true);
});

it("a finger on the main window's page takes no ring from a popped-out one", async () => {
  await fingerThenKey();
  const button = document.createElement("button");
  expect(focusOptions(button)).toEqual({ preventScroll: true, focusVisible: false });
  document.implementation.createHTMLDocument().adoptNode(button);
  expect(focusOptions(button)).toEqual({ preventScroll: true });
});
