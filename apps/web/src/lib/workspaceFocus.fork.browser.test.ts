// Fork: FORK.md, "Tundra on the phone", "No sheet brings the keyboard up".
import { expect, it, vi } from "vite-plus/test";

import { emulateIpad } from "../../test/touchDevice";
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
