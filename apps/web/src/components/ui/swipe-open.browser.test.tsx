// Fork (Tundra on the phone), "A swipe opens a sheet" (FORK.md): whose finger it is. Real touches
// through CDP, so the browser's own scrolling and pointer cancels take part.
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { DESKTOP, emulateDevice, PHONE, swipe } from "../../../test/touchDevice";
import appCss from "../../index.css?inline";
import { Sheet, SheetPopup, SheetTitle } from "./sheet";
import { type SwipeSide, useSwipeOpensSheet } from "./swipe-open";

type Heard = (event: "open" | "close" | "opened", side: SwipeSide) => void;

function TestSheet({
  side,
  heard,
  keepMounted,
  durationMs,
}: {
  side: SwipeSide;
  heard: Heard;
  keepMounted: boolean;
  durationMs: number | undefined;
}) {
  const [open, setOpen] = useState(false);
  const change = (next: boolean) => {
    heard(next ? "open" : "close", side);
    setOpen(next);
  };
  useSwipeOpensSheet(
    {
      side,
      open: () => change(true),
      close: () => change(false),
      opened: () => heard("opened", side),
    },
    { enabled: !open },
  );
  return (
    <Sheet open={open} swipeToClose={side} onOpenChange={change}>
      {(open || keepMounted) && (
        <SheetPopup
          side={side}
          keepMounted
          showCloseButton={false}
          className="w-80"
          {...(durationMs === undefined ? {} : { transitionDurationMs: durationMs })}
        >
          <SheetTitle>{side}</SheetTitle>
          <div className="h-40" />
        </SheetPopup>
      )}
    </Sheet>
  );
}

function TestPage({
  onPress,
  onCancel,
  ...props
}: {
  heard: Heard;
  onPress: () => void;
  onCancel: () => void;
  keepMounted: boolean;
  durationMs: number | undefined;
}) {
  return (
    <div data-slot="sidebar-wrapper" className="flex h-dvh flex-col gap-2">
      <div data-testid="chat" className="min-h-0 flex-1 overflow-y-auto">
        <p data-testid="words" className="h-20">
          Plain words to select
        </p>
        <button
          type="button"
          data-testid="button"
          className="h-10 w-full"
          onClick={onPress}
          onPointerCancel={onCancel}
        >
          Press
        </button>
        <pre data-testid="short" className="h-16 overflow-x-auto">
          short
        </pre>
        <pre data-testid="wide" className="h-16 overflow-x-auto">
          <div className="h-10 w-[900px]">wide</div>
        </pre>
        <div data-testid="handle" className="h-10 touch-none" />
        <div data-testid="terminal" data-thread-terminal-drawer className="h-16 touch-pan-x" />
        <input data-testid="range" type="range" className="h-10 w-full" />
        <div className="h-[3000px]" />
      </div>
      <div data-testid="message" contentEditable suppressContentEditableWarning className="h-16">
        Message
      </div>
      {(["left", "right"] as const).map((side) => (
        <TestSheet key={side} side={side} {...props} />
      ))}
    </div>
  );
}

async function openPage(
  options: {
    readonly touch?: boolean;
    readonly keepMounted?: boolean;
    readonly durationMs?: number;
  } = {},
) {
  const stack = new AsyncDisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  stack.use(await emulateDevice(options.touch === false ? DESKTOP : PHONE, options));
  const heard = vi.fn<Heard>();
  const presses = { onPress: vi.fn(), onCancel: vi.fn() };
  stack.use(
    await render(
      <TestPage
        heard={heard}
        {...presses}
        keepMounted={options.keepMounted ?? false}
        durationMs={options.durationMs}
      />,
    ),
  );
  const part = (id: string) => page.getByTestId(id).element();
  /** From the middle of a part, `dx` to the right and `dy` down. */
  const move = (id: string, dx: number, dy = 0, how: Parameters<typeof swipe>[2] = {}) => {
    const box = part(id).getBoundingClientRect();
    const y = box.top + Math.min(box.height / 2, 500);
    const middle = PHONE.width / 2;
    return swipe({ x: middle - dx / 2, y }, { x: middle + dx / 2, y: y + dy }, how);
  };
  const popup = () =>
    [...document.querySelectorAll<HTMLElement>('[data-slot="sheet-popup"]')].find((it) =>
      it.hasAttribute("data-open"),
    );
  return {
    /** The sheets on the page, one still sliding out included. */
    shown: () =>
      [...document.querySelectorAll('[data-slot="sheet-popup"]')].filter((it) =>
        it.checkVisibility(),
      ),
    presses,
    part,
    move,
    popup,
    /** Each thing a sheet's owner heard, since `forget`. */
    said: () => heard.mock.calls.map((call) => call.join(" ")),
    forget: () => heard.mockClear(),
    drawn: () => {
      const { left, right } = popup()!.getBoundingClientRect();
      return { left, right };
    },
    /** Nothing was opened, not even for a moment. */
    expectUntouched: () => expect(heard).not.toHaveBeenCalled(),
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

it.each([
  ["right", 1, "left"],
  ["left", -1, "right"],
] as const)("a finger to the %s pulls its sheet along and opens it", async (_, to, side) => {
  await using view = await openPage();
  await view.move("chat", 240 * to, 0, {
    stepMs: 60,
    during: async () => {
      await vi.waitFor(() => expect(view.popup()).toBeDefined());
      const { left, right } = view.drawn();
      // All but the first step, which told where the finger goes: the sheet starts out without a jump.
      expect(side === "left" ? right : PHONE.width - left).toBeCloseTo(220, 0);
      expect(view.said()).toEqual([`open ${side}`]);
    },
  });
  await vi.waitFor(() => expect(view.popup()!.getAnimations()).toHaveLength(0));
  expect(view.drawn()[side]).toBe(side === "left" ? 0 : PHONE.width);
  expect(view.said()).toEqual([`open ${side}`, `opened ${side}`]);
});

it("a short slow swipe springs back, a quick flick as short opens", async () => {
  await using view = await openPage();
  await view.move("chat", 90, 0, { stepMs: 40 });
  await vi.waitFor(() => expect(view.said()).toEqual(["open left", "close left"]));
  await vi.waitFor(() => expect(view.popup()).toBeUndefined());
  view.forget();
  await view.move("chat", 90, 0, { steps: 4, stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
  await vi.waitFor(() => expect(view.popup()!.getAnimations()).toHaveLength(0));
  expect(view.drawn().left).toBe(0);
});

it("springs back when the system takes the finger over", async () => {
  await using view = await openPage();
  await view.move("chat", -240, 0, { stepMs: 8, end: "touchCancel" });
  await vi.waitFor(() => expect(view.said()).toEqual(["open right", "close right"]));
  await vi.waitFor(() => expect(view.popup()).toBeUndefined());
});

it.each([
  ["steep", 60, -200],
  ["half sideways", 110, -100],
  ["half sideways, down", -110, 100],
])("a scroll that drifts scrolls, and nothing opens (%s)", async (_, dx, dy) => {
  await using view = await openPage();
  const chat = view.part("chat");
  chat.scrollTop = 500;
  await view.move("chat", dx, dy, { stepMs: 8 });
  await vi.waitFor(() => expect(Math.abs(chat.scrollTop - 500)).toBeGreaterThan(40));
  view.expectUntouched();
});

it("a finger that goes neither way clearly opens nothing", async () => {
  await using view = await openPage();
  await view.move("chat", 200, 110, { stepMs: 8 });
  await view.move("chat", -200, 110, { stepMs: 8 });
  view.expectUntouched();
});

it("the chat hears nothing of a swipe, or it would stop following a reply", async () => {
  await using view = await openPage();
  const onMove = vi.fn();
  const chat = view.part("chat");
  chat.addEventListener("touchmove", onMove, { passive: true });
  // On the chat's own ground: what is touched is then the chat itself.
  chat.style.paddingTop = "900px";
  await view.move("chat", 200, 0, { stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
  expect(onMove).not.toHaveBeenCalled();
});

it("a finger that rested first is a long press, not a swipe", async () => {
  await using view = await openPage();
  await view.move("chat", 240, 0, { steps: 4, stepMs: 420 });
  view.expectUntouched();
});

it("a scroll that turns sideways stays a scroll", async () => {
  await using view = await openPage();
  const send = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
    cdp().send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  await send("touchStart", 60, 700);
  for (let y = 680; y >= 600; y -= 20) await send("touchMove", 60, y);
  for (let x = 80; x <= 360; x += 20) await send("touchMove", x, 600);
  await send("touchEnd", 0, 0);
  await vi.waitFor(() => expect(view.part("chat").scrollTop).toBeGreaterThan(40));
  view.expectUntouched();
});

it("a swipe may start on a button, which is then not pressed", async () => {
  await using view = await openPage();
  await view.move("button", 200, 0, { stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
  expect(view.presses.onCancel).toHaveBeenCalledOnce();
  expect(view.presses.onPress).not.toHaveBeenCalled();
});

it("a short code block lets the swipe through", async () => {
  await using view = await openPage();
  await view.move("short", -200, 0, { stepMs: 40 });
  expect(view.said()).toEqual(["open right", "opened right"]);
});

it("a wide code block keeps the finger, at its end too", async () => {
  await using view = await openPage();
  const wide = view.part("wide");
  for (const [scrollLeft, dx] of [
    [200, 120],
    [200, -120],
    [0, 200],
    [wide.scrollWidth - wide.clientWidth, -200],
  ] as const) {
    wide.scrollLeft = scrollLeft;
    await view.move("wide", dx, 0, { stepMs: 8 });
    view.expectUntouched();
  }
});

it.each(["handle", "terminal", "range"])(
  "what takes a sideways finger keeps it (%s)",
  async (id) => {
    await using view = await openPage();
    await view.move(id, 200, 0, { stepMs: 8 });
    await view.move(id, -200, 0, { stepMs: 8 });
    view.expectUntouched();
  },
);

it("selected text keeps the finger", async () => {
  await using view = await openPage();
  document.getSelection()!.selectAllChildren(view.part("words"));
  await view.move("chat", 200, 0, { stepMs: 8 });
  view.expectUntouched();
  document.getSelection()!.removeAllRanges();
  await view.move("chat", 200, 0, { stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
});

it("the message box keeps the finger while it is typed in", async () => {
  await using view = await openPage();
  const message = view.part("message");
  message.focus();
  await view.move("message", 200, 0, { stepMs: 8 });
  view.expectUntouched();
  message.blur();
  await view.move("message", 200, 0, { stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
});

it.each(["menu", "dialog", "listbox"])("nothing opens under an open %s", async (role) => {
  await using view = await openPage();
  const layer = document.createElement("div");
  layer.role = role;
  layer.textContent = "Open";
  document.body.append(layer);
  await view.move("chat", 200, 0, { stepMs: 8 });
  view.expectUntouched();
  layer.remove();
  await view.move("chat", 200, 0, { stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
});

it("a finger from the screen's edge is the system's", async () => {
  await using view = await openPage();
  await swipe({ x: 12, y: 500 }, { x: 300, y: 500 }, { stepMs: 8 });
  await swipe({ x: PHONE.width - 12, y: 500 }, { x: 100, y: 500 }, { stepMs: 8 });
  view.expectUntouched();
});

it("a mouse opens nothing", async () => {
  await using view = await openPage({ touch: false });
  await view.move("chat", 240, 0, { stepMs: 8 });
  view.expectUntouched();
});

// CDP has no pen on a touch screen. Chrome sends a pen's touch events beside its pointer events.
it.each(["touch", "pen"])("a finger opens it and a pen does not (%s)", async (pointerType) => {
  await using view = await openPage();
  const target = view.part("words");
  const common = { bubbles: true, cancelable: true, composed: true };
  const send = (type: string, x: number) => {
    const touch = new Touch({ identifier: 7, target, clientX: x, clientY: 40 });
    const touches = type === "touchend" ? [] : [touch];
    target.dispatchEvent(new TouchEvent(type, { ...common, touches, changedTouches: [touch] }));
  };
  await act(() => {
    const at = { clientX: 100, clientY: 40, pointerId: 7, isPrimary: true };
    target.dispatchEvent(new PointerEvent("pointerdown", { ...common, ...at, pointerType }));
    send("touchstart", 100);
  });
  for (let x = 120; x <= 340; x += 20) await act(() => send("touchmove", x));
  await act(() => send("touchend", 340));
  expect(view.said()).toEqual(pointerType === "touch" ? ["open left", "opened left"] : []);
});

it.each([true, false])(
  "closes, and opens again as soon as it is gone (kept mounted: %s)",
  async (kept) => {
    await using view = await openPage({ keepMounted: kept });
    await view.move("chat", 240, 0, { stepMs: 8 });
    await vi.waitFor(() => expect(view.popup()!.getAnimations()).toHaveLength(0));
    await swipe({ x: 280, y: 500 }, { x: 40, y: 500 }, { stepMs: 8 });
    // While it slides out it still covers the page.
    await vi.waitFor(() => expect(view.shown()).toEqual([]));
    await view.move("chat", 240, 0, { stepMs: 8 });
    await vi.waitFor(() => {
      expect(view.popup()).toBeDefined();
      expect(view.popup()!.getAnimations()).toHaveLength(0);
    });
    expect(view.drawn().left).toBe(0);
    expect(view.said()).toEqual([
      "open left",
      "opened left",
      "close left",
      "open left",
      "opened left",
    ]);
  },
);

it.each([
  ["reduced motion", {}, true],
  ["panel animations off", { durationMs: 0 }, false],
] as const)("with %s it follows the finger", async (_, options, reduced) => {
  await using motion = new AsyncDisposableStack();
  const media = (value: string) =>
    cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value }],
    });
  if (reduced) await media("reduce");
  motion.defer(async () => void (await media("")));
  await using view = await openPage(options);
  const started = vi.fn();
  document.addEventListener("transitionrun", started);
  motion.defer(() => document.removeEventListener("transitionrun", started));
  await view.move("chat", 200, 0, {
    stepMs: 40,
    during: () => vi.waitFor(() => expect(view.drawn().right).toBeGreaterThan(150)),
  });
  await vi.waitFor(() => expect(view.popup()!.getAnimations()).toHaveLength(0));
  expect(view.drawn().left).toBe(0);
  if (reduced) expect(started).not.toHaveBeenCalled();
});
