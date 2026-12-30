// Fork (FORK.md, "Cite with a finger"): what a touch browser sends around a selection, in each order.
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { fakeTimers } from "../../test/render";
import { alsoAtTestEnd, emulateDevice, longPress, PHONE } from "../../test/touchDevice";
import { observeSelectionActions } from "./selectionActions";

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
  // As both toolbars do: a selection that is gone by now shows nothing.
  const shown = vi.fn((_release: unknown, _touch: boolean) => {
    if (window.getSelection()!.isCollapsed) delete action.dataset.shown;
    else action.dataset.shown = "yes";
  });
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
    actions,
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

  // The menu last.
  send("pointerdown");
  await select(8);
  send("pointerup");
  send("contextmenu");
  wait();
  expect(isShown()).toBe(true);
});

it("shows them for a first selection that the browser takes the finger over for", async () => {
  using _timers = fakeTimers();
  const { send, select, isShown } = observed();
  send("pointerdown");
  await select(8);
  send("pointercancel");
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
  const tap = () => {
    send("pointerdown", action);
    send("pointerup", action);
  };
  tap();
  wait();
  await select(8);
  expect(isShown()).toBe(false);
  wait();
  expect(isShown()).toBe(true);
  tap();
  await select(0);
  expect(isShown(), "as the tap's click comes").toBe(true);
  wait();
  expect(isShown(), "over nothing").toBe(false);
});

it("ends them when Copy in the browser's bar follows a tap that did nothing", async () => {
  using _timers = fakeTimers();
  const { action, send, select, isShown } = observed();
  send("pointerdown");
  await select(14);
  send("pointerup");
  wait();
  send("pointerdown", action);
  send("pointerup", action);
  wait();
  expect(isShown()).toBe(true);
  await select(0);
  expect(isShown()).toBe(false);
});

it("places them again without hiding them when the page moved, and not under a finger", async () => {
  using _timers = fakeTimers();
  const { line, action, actions, send, select, shown, isShown } = observed();
  send("pointerdown");
  await select(8);
  send("pointerup");
  wait();
  shown.mockClear();
  // What the chat calls when a turn ends: no event, and the same selection.
  actions.selectionChanged();
  expect(isShown()).toBe(true);
  vi.advanceTimersByTime(0);
  vi.advanceTimersToNextFrame();
  expect(shown).toHaveBeenCalledExactlyOnceWith(null, true);
  // Under a finger they stay, though a reply still streams and the chat follows it.
  send("pointerdown", action);
  actions.selectionChanged();
  line.dispatchEvent(new Event("scroll"));
  expect(isShown()).toBe(true);
  wait();
  expect(shown).toHaveBeenCalledOnce();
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
  // Ended, they stay so through a scroll over the selection that still stands, and a resize.
  send("pointerdown");
  send("pointercancel");
  wait();
  expect(isShown()).toBe(false);
  window.dispatchEvent(new Event("resize"));
  wait();
  expect(isShown()).toBe(false);
});

it("brings them back after a scroll that starts on one of them", async () => {
  using _timers = fakeTimers();
  const { action, line, send, select, isShown } = observed();
  send("pointerdown");
  await select(8);
  send("pointerup");
  wait();
  send("pointerdown", action);
  send("pointercancel", action);
  line.dispatchEvent(new Event("scroll"));
  expect(isShown()).toBe(false);
  wait();
  expect(isShown()).toBe(true);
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

it.each(["resize", "blur"])("a %s under the finger shows none before the lift", async (event) => {
  using _timers = fakeTimers();
  const { send, select, shown, isShown } = observed();
  send("pointerdown");
  window.dispatchEvent(new Event(event));
  await select(8);
  wait();
  expect(shown, "under the finger").not.toHaveBeenCalled();
  send("pointerup");
  wait();
  expect(shown).toHaveBeenCalledOnce();
  expect(isShown()).toBe(true);
});

it("goes back to a keyboard's ways at a hardware key, not at an on-screen one", async () => {
  using _timers = fakeTimers();
  const { line, send, select, shown, isShown } = observed();
  const key = (name: string, keyCode: number) =>
    line.dispatchEvent(new KeyboardEvent("keydown", { key: name, keyCode, bubbles: true }));
  const atOnce = () => {
    vi.advanceTimersByTime(0);
    vi.advanceTimersToNextFrame();
  };
  send("pointerdown");
  await select(8);
  send("pointerup");
  wait();
  key("Unidentified", 229);
  await select(9);
  expect(isShown()).toBe(false);
  wait();
  expect(shown).toHaveBeenLastCalledWith(null, true);
  key("ArrowRight", 39);
  await select(10);
  expect(isShown()).toBe(true);
  atOnce();
  expect(shown).toHaveBeenLastCalledWith(null, false);
  // The menu key.
  line.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  expect(isShown()).toBe(false);
});

it("shows none for a hold on a link or a picture, nor for a finger outside", async () => {
  await using _phone = await emulateDevice(PHONE);
  using _timers = alsoAtTestEnd(fakeTimers());
  const { element, line, send, select, shown } = observed();
  const hold = async (target: Element) => {
    const box = target.getBoundingClientRect();
    await longPress({ x: box.left + 20, y: box.top + box.height / 2 });
    wait();
  };
  // The same hold selects a word of the text.
  await hold(line);
  expect(String(window.getSelection()).trim()).toBe("Selected");
  expect(shown).toHaveBeenCalledOnce();
  await select(0);
  wait();
  shown.mockClear();
  for (const target of element.querySelectorAll("a, img")) {
    await hold(target);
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
  const { line, action, actions, send, select, shown, isShown } = observed();
  // A drag that leaves the window ends there, wherever the button comes up.
  send("pointerdown", line, "mouse");
  await select(8);
  window.dispatchEvent(new Event("blur"));
  window.dispatchEvent(new MouseEvent("mouseup", { detail: 1 }));
  wait();
  expect(shown).not.toHaveBeenCalled();
  const doubleClick = async () => {
    await userEvent.dblClick(line, { position: { x: 20, y: 12 } });
    wait();
    expect(isShown()).toBe(true);
    expect(shown.mock.lastCall?.[1]).toBe(false);
  };
  await doubleClick();
  // A press on an action that drops the selection leaves them up for its click.
  send("pointerdown", action, "mouse");
  await select(0);
  expect(isShown()).toBe(true);
  actions.selectionChanged();
  expect(isShown()).toBe(true);
  send("pointerup", action, "mouse");
  await doubleClick();
  await userEvent.click(line, { button: "right", position: { x: 20, y: 12 } });
  await select(14);
  wait();
  expect(isShown()).toBe(false);
  // The keyboard's menu key.
  await doubleClick();
  line.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  expect(isShown()).toBe(false);
  await doubleClick();
  window.dispatchEvent(new Event("resize"));
  await select(14);
  wait();
  expect(isShown()).toBe(false);
});

it("leaves a pen as it was: its drag, its menu and its cancel", async () => {
  using _timers = fakeTimers();
  const { line, send, select, shown, isShown } = observed();
  const drag = async (length: number) => {
    send("pointerdown", line, "pen");
    await select(length);
    send("pointerup", line, "pen");
    const lift = { bubbles: true, detail: 1, clientX: 70, clientY: 50 };
    line.dispatchEvent(new MouseEvent("mouseup", lift));
    wait();
    expect(shown).toHaveBeenLastCalledWith({ x: 70, y: 50 }, false);
    expect(isShown()).toBe(true);
  };
  await drag(8);
  send("contextmenu", line, "pen");
  expect(isShown()).toBe(false);
  await drag(10);
  // A finger's scroll does not bring back what a pen or a mouse opened.
  send("pointerdown");
  send("pointercancel");
  wait();
  expect(isShown()).toBe(false);
  shown.mockClear();
  for (const pointer of ["pen", "mouse"]) {
    send("pointerdown", line, pointer);
    await select(pointer === "pen" ? 6 : 4);
    send("pointercancel", line, pointer);
    wait();
  }
  expect(shown).not.toHaveBeenCalled();
});
