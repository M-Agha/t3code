// Fork (FORK.md, "Cite with a finger"): what a touch browser sends around a selection, in each order.
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { fakeTimers } from "../../test/render";
import { press } from "../../test/touchDevice";
import { observeSelectionActions } from "./selectionActions";

const HOLD_MS = 900;

/** A line, a link and a picture, and one action that is shown while the observer says so. */
const observed = () => {
  const stack = new DisposableStack();
  onTestFinished(() => stack.dispose());
  const element = stack.adopt(document.body.appendChild(document.createElement("div")), (e) =>
    e.remove(),
  );
  element.style.cssText = "position:relative;z-index:9;font-size:20px;padding:40px";
  element.innerHTML = `<p>Selected reply text</p><a href="#there">A link</a><br><img alt="" width="80" height="80" src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=">`;
  const action = stack.adopt(document.body.appendChild(document.createElement("button")), (e) =>
    e.remove(),
  );
  const shown = vi.fn((_release: unknown, _touch: boolean) => void (action.dataset.shown = "yes"));
  const actions = observeSelectionActions({
    element,
    getActionElement: () => (action.dataset.shown ? action : null),
    restoreAfterScroll: true,
    immediateMultiClick: true,
    onSelection: shown,
    onDismiss: () => void delete action.dataset.shown,
  });
  document.addEventListener("selectionchange", actions.selectionChanged);
  stack.defer(() => {
    document.removeEventListener("selectionchange", actions.selectionChanged);
    actions.dispose();
    window.getSelection()?.removeAllRanges();
  });
  const line = element.querySelector("p")!;
  return {
    element,
    line,
    action,
    shown,
    isShown: () => action.dataset.shown === "yes",
    send: (type: string, on: EventTarget = line, pointerType = "touch") =>
      on.dispatchEvent(
        new PointerEvent(type, { bubbles: true, isPrimary: true, button: 0, pointerType }),
      ),
    /** Selects by script, and waits until the page has heard of it. */
    select: async (length: number) => {
      const heard = new Promise((resolve) =>
        document.addEventListener("selectionchange", resolve, { once: true }),
      );
      if (length === 0) window.getSelection()!.removeAllRanges();
      else window.getSelection()!.setBaseAndExtent(line.firstChild!, 0, line.firstChild!, length);
      await heard;
    },
  };
};
/** Past every wait of the observer's. */
const wait = () => {
  vi.advanceTimersByTime(1_000);
  vi.advanceTimersToNextFrame();
};

it("shows them for a finger's selection whatever the browser sends around it", async () => {
  using _timers = fakeTimers();
  const { send, select, shown, isShown } = observed();
  // Android's Chrome: the menu before the selection, both before the finger is up.
  send("pointerdown");
  send("contextmenu");
  await select(8);
  wait();
  expect(isShown(), "under the finger").toBe(false);
  send("pointerup");
  wait();
  expect(shown).toHaveBeenLastCalledWith(null, true);
  expect(isShown()).toBe(true);

  // A browser that takes the finger over before it selects, and sends no menu.
  send("pointerdown");
  expect(isShown()).toBe(false);
  send("pointercancel");
  await select(14);
  wait();
  expect(isShown()).toBe(true);

  // The selection first.
  send("pointerdown");
  await select(8);
  send("pointercancel");
  wait();
  expect(isShown()).toBe(true);

  // The menu last.
  send("pointerdown");
  await select(14);
  send("pointerup");
  send("contextmenu");
  wait();
  expect(isShown()).toBe(true);
});

it("waits until a dragged handle stands still", async () => {
  using _timers = fakeTimers();
  const { send, select, shown, isShown } = observed();
  send("pointerdown");
  await select(4);
  send("pointerup");
  wait();
  const before = shown.mock.calls.length;
  for (const length of [6, 8, 10]) {
    await select(length);
    expect(isShown()).toBe(false);
    vi.advanceTimersByTime(200);
  }
  expect(shown.mock.calls.length).toBe(before);
  wait();
  expect(shown.mock.calls.length).toBe(before + 1);
  expect(isShown()).toBe(true);
  // Copy in the browser's own bar drops the selection.
  await select(0);
  expect(isShown()).toBe(false);
});

it("keeps them for a tap on an action that drops the selection, and follows a handle after one", async () => {
  using _timers = fakeTimers();
  const { action, send, select, isShown } = observed();
  send("pointerdown");
  await select(14);
  send("pointerup");
  wait();
  // "Shorten selection" is such an action: the tap does nothing, and the handles are next.
  send("pointerdown", action);
  send("pointerup", action);
  await select(8);
  expect(isShown()).toBe(false);
  wait();
  expect(isShown()).toBe(true);
  send("pointerdown", action);
  await select(0);
  expect(isShown(), "as the tap's click comes").toBe(true);
  wait();
  expect(isShown()).toBe(true);
});

it("brings them back after a scroll, and ends them at a tap that leaves the selection standing", async () => {
  using _timers = fakeTimers();
  const { line, send, select, isShown } = observed();
  send("pointerdown");
  await select(8);
  send("pointerup");
  wait();
  expect(isShown()).toBe(true);
  // A scroll by the finger, which the browser takes over.
  send("pointerdown");
  expect(isShown()).toBe(false);
  send("pointercancel");
  line.dispatchEvent(new Event("scroll"));
  wait();
  expect(isShown()).toBe(true);
  send("pointerdown");
  send("pointerup");
  line.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
  wait();
  expect(isShown()).toBe(false);
  // Ended, they stay so through a scroll over the selection that still stands.
  send("pointerdown");
  send("pointercancel");
  wait();
  expect(isShown()).toBe(false);
});

it("brings a finger's back after a resize, as the keyboard's leaving is", async () => {
  using _timers = fakeTimers();
  const { send, select, isShown } = observed();
  send("pointerdown");
  await select(8);
  window.dispatchEvent(new Event("resize"));
  send("pointerup");
  wait();
  expect(isShown()).toBe(true);
  window.dispatchEvent(new Event("resize"));
  expect(isShown()).toBe(false);
  wait();
  expect(isShown()).toBe(true);
});

it("shows none for a hold on a link or a picture, nor for a finger outside", async () => {
  using _timers = fakeTimers();
  const { element, send, select, shown } = observed();
  for (const target of element.querySelectorAll("a, img")) {
    const box = target.getBoundingClientRect();
    await press({ x: box.left + box.width / 2, y: box.top + box.height / 2 }, HOLD_MS);
    wait();
    expect(String(window.getSelection())).toBe("");
  }
  expect(shown).not.toHaveBeenCalled();
  send("pointerdown", document.body);
  await select(8);
  send("pointerup", document.body);
  wait();
  expect(shown).not.toHaveBeenCalled();
});

it("leaves a mouse as it was: a right click ends them, and so does a resize", async () => {
  using _timers = fakeTimers();
  const { line, select, shown, isShown } = observed();
  const doubleClick = async () => {
    await userEvent.dblClick(line, { position: { x: 20, y: 12 } });
    wait();
    expect(isShown()).toBe(true);
    expect(shown.mock.lastCall?.[1]).toBe(false);
  };
  await doubleClick();
  await userEvent.click(line, { button: "right", position: { x: 20, y: 12 } });
  await select(8);
  wait();
  expect(isShown()).toBe(false);
  // The keyboard's menu key.
  await doubleClick();
  line.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  expect(isShown()).toBe(false);
  await doubleClick();
  window.dispatchEvent(new Event("resize"));
  await select(8);
  wait();
  expect(isShown()).toBe(false);
});
