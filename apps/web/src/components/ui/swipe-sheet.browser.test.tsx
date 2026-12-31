// Fork (Tundra on the phone), "A swipe closes a sheet" (FORK.md). Real touches through CDP, so the
// browser's own scrolling and pointer cancels take part.
import { type ReactNode, useEffect, useState } from "react";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import {
  DESKTOP,
  emulateDevice,
  emulateIpadMouse,
  heldFrames,
  isSheetClosed,
  PHONE,
  sheetMotion,
  swipe,
  tap,
  undoneByTestEnd,
} from "../../../test/touchDevice";
import { takeUses } from "../../forkUse";
import appCss from "../../index.css?inline";
import { Sheet, SheetPopup, SheetTitle } from "./sheet";

const spies = () => ({
  onClose: vi.fn(),
  onRefuse: vi.fn(),
  onDrag: vi.fn(),
  onPointerCancel: vi.fn(),
});

function TestSheet({
  side,
  durationMs,
  className = "",
  onClose,
  onRefuse,
  onDrag,
  onPointerCancel,
  rows,
  refuses = false,
  closeButton = false,
  startsClosed = false,
  restsClosed = false,
}: ReturnType<typeof spies> & {
  side: "left" | "right";
  durationMs?: number;
  className?: string;
  rows?: ReactNode;
  /** Its owner keeps it open, whatever asks to close it. */
  refuses?: boolean;
  closeButton?: boolean;
  startsClosed?: boolean;
  restsClosed?: boolean;
}) {
  const [open, setOpen] = useState(!startsClosed);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open again
      </button>
      <button type="button" data-testid="close-it" onClick={() => setOpen(false)}>
        Close it
      </button>
      <Sheet
        open={open}
        swipeToClose={side}
        restsClosed={restsClosed}
        onOpenChange={(next, details) => {
          if (refuses) {
            // Whether it could still ask where the event went: a turn later that path is empty.
            onRefuse(details.reason, details.event.composedPath().length > 0);
            return details.cancel();
          }
          onClose(details.reason);
          setOpen(next);
        }}
      >
        <SheetPopup
          side={side}
          keepMounted
          showCloseButton={closeButton}
          className={`w-80 ${className}`}
          {...(durationMs === undefined ? {} : { transitionDurationMs: durationMs })}
        >
          <SheetTitle>Panel</SheetTitle>
          <button type="button">First</button>
          <div
            data-testid="plain"
            className="h-20 shrink-0 touch-manipulation"
            onPointerCancel={onPointerCancel}
          >
            Plain words to select
          </div>
          <div
            data-testid="handle"
            className="h-10 shrink-0 touch-none"
            onPointerMove={onDrag}
            onPointerCancel={onPointerCancel}
          />
          <div
            data-testid="slider"
            className="h-10 shrink-0 touch-pan-y"
            onPointerMove={onDrag}
            onPointerCancel={onPointerCancel}
          />
          {/* As the terminal: up and down are its own, sideways is the browser's. */}
          <div
            data-testid="terminal"
            className="h-40 shrink-0 touch-pan-x"
            onPointerMove={onDrag}
            onPointerCancel={onPointerCancel}
          />
          <div data-testid="strip" className="h-20 shrink-0 overflow-x-auto">
            <div className="h-10 w-[2000px]">Wide</div>
          </div>
          <div data-testid="list" className="min-h-0 flex-1 overflow-y-auto">
            {rows}
            <div className="h-[3000px]">Tall</div>
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}

async function openSheet(
  side: "left" | "right" = "right",
  options: {
    readonly touch?: boolean;
    readonly durationMs?: number;
    readonly className?: string;
    readonly rows?: ReactNode;
    readonly refuses?: boolean;
    readonly closeButton?: boolean;
    readonly startsClosed?: boolean;
    readonly restsClosed?: boolean;
  } = {},
) {
  const stack = undoneByTestEnd();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  stack.use(await emulateDevice(options.touch === false ? DESKTOP : PHONE, options));
  const spied = spies();
  stack.use(await render(<TestSheet side={side} {...options} {...spied} />));
  const popup = document.querySelector<HTMLElement>('[data-slot="sheet-popup"]')!;
  await vi.waitFor(() => expect(popup.getAnimations({ subtree: false })).toHaveLength(0));
  const backdrop = document.querySelector<HTMLElement>('[data-slot="sheet-backdrop"]')!;
  const rest = popup.getBoundingClientRect().left;
  return {
    ...spied,
    popup,
    backdrop,
    dimmed: () => Number(getComputedStyle(backdrop).opacity),
    /** What animates now; with `animated`, which hears of it a frame later, nothing slips by. */
    animating: () => [...popup.getAnimations(), ...backdrop.getAnimations()],
    /** What starts to animate from here on, on the panel or behind it. */
    animated: () => {
      const started = vi.fn();
      for (const node of [popup, backdrop]) {
        node.addEventListener("transitionrun", ({ target, propertyName }) => {
          if (target === node) started(node.dataset.slot, propertyName);
        });
      }
      return started;
    },
    /** By its owner, as its own button does it in the app. */
    closeIt: () =>
      act(() =>
        page
          .getByTestId("close-it")
          .element()
          .dispatchEvent(new MouseEvent("click", { bubbles: true })),
      ),
    openAgain: async () => {
      await page.getByRole("button", { name: "Open again" }).click();
      await vi.waitFor(() => {
        expect(popup.hasAttribute("data-open")).toBe(true);
        expect(popup.hasAttribute("data-starting-style")).toBe(false);
      });
    },
    part: (id: string) => page.getByTestId(id).element(),
    /** The middle of a part, moved by dx and dy. */
    on: (id: string, dx = 0, dy = 0) => {
      const box = page.getByTestId(id).element().getBoundingClientRect();
      return { x: box.left + box.width / 2 + dx, y: box.top + Math.min(box.height / 2, 200) + dy };
    },
    moved: () => popup.getBoundingClientRect().left - rest,
    /** Not on its way out either: the owner hears of a swipe only once the sheet is gone. */
    expectStays: () => {
      expect(popup.hasAttribute("data-swipe-dismiss")).toBe(false);
      expect(popup.hasAttribute("data-open")).toBe(true);
      expect(spied.onClose).not.toHaveBeenCalled();
    },
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

it.each(["plain", "list"])("follows the finger and closes past the middle (%s)", async (id) => {
  await using sheet = await openSheet();
  await swipe(sheet.on(id, -120), sheet.on(id, 80), {
    stepMs: 40,
    during: () => {
      expect(sheet.moved()).toBeGreaterThan(150);
      expect(sheet.moved()).toBeLessThanOrEqual(200);
      expect(sheet.dimmed()).toBeCloseTo(1 - sheet.moved() / 320, 1);
    },
  });
  await vi.waitFor(() => expect(sheet.onClose.mock.calls).toEqual([["swipe"]]));
  await vi.waitFor(() => expect(isSheetClosed(sheet.popup)).toBe(true));

  await sheet.openAgain();
});

it("a short slow swipe springs back, a quick flick as short closes", async () => {
  await using sheet = await openSheet();
  await swipe(sheet.on("plain"), sheet.on("plain", 70), { stepMs: 40 });
  await vi.waitFor(() => expect(sheet.moved()).toBe(0));
  sheet.expectStays();

  await swipe(sheet.on("plain"), sheet.on("plain", 70), { steps: 4, stepMs: 8 });
  await vi.waitFor(() => expect(sheet.onClose.mock.calls).toEqual([["swipe"]]));
});

it("the left sheet closes to the left and not to the right", async () => {
  await using sheet = await openSheet("left");
  await swipe(sheet.on("list", -100), sheet.on("list", 100), { stepMs: 8 });
  sheet.expectStays();
  await swipe(sheet.on("list", 100), sheet.on("list", -100), { stepMs: 8 });
  await vi.waitFor(() => expect(sheet.onClose.mock.calls).toEqual([["swipe"]]));
});

it("a mostly vertical move scrolls the list and leaves the sheet", async () => {
  await using sheet = await openSheet();
  await swipe(sheet.on("list", 0, 100), sheet.on("list", 60, -100), {
    stepMs: 8,
    during: () => expect(sheet.moved()).toBe(0),
  });
  await vi.waitFor(() => expect(sheet.part("list").scrollTop).toBeGreaterThan(50));
  sheet.expectStays();
});

it("something that scrolls sideways scrolls, and the sheet stays", async () => {
  await using sheet = await openSheet();
  sheet.part("strip").scrollLeft = 600;
  await swipe(sheet.on("strip", -100), sheet.on("strip", 100), {
    stepMs: 8,
    during: () => expect(sheet.moved()).toBe(0),
  });
  await vi.waitFor(() => expect(sheet.part("strip").scrollLeft).toBeLessThan(550));
  sheet.expectStays();
});

it("something that scrolls sideways, at its start already, lets the swipe close the sheet", async () => {
  await using sheet = await openSheet();
  await swipe(sheet.on("strip", -100), sheet.on("strip", 100), { stepMs: 8 });
  await vi.waitFor(() => expect(sheet.onClose.mock.calls).toEqual([["swipe"]]));
});

it.each(["handle", "slider"])(
  "something that takes a sideways finger keeps it (%s)",
  async (id) => {
    await using sheet = await openSheet();
    await swipe(sheet.on(id, -100), sheet.on(id, 100), {
      stepMs: 8,
      during: () => expect(sheet.moved()).toBe(0),
    });
    expect(sheet.onDrag.mock.calls.length).toBeGreaterThan(5);
    expect(sheet.onPointerCancel).not.toHaveBeenCalled();
    sheet.expectStays();
  },
);

it("a terminal scrolls by its own moves up and down, and lets a sideways swipe close", async () => {
  await using sheet = await openSheet();
  await swipe(sheet.on("terminal", 0, 60), sheet.on("terminal", 15, -60), { stepMs: 8 });
  expect(sheet.onDrag.mock.calls.length).toBeGreaterThan(5);
  expect(sheet.onPointerCancel).not.toHaveBeenCalled();
  expect(sheet.moved()).toBe(0);
  await swipe(sheet.on("terminal", -100), sheet.on("terminal", 100), { stepMs: 8 });
  await vi.waitFor(() => expect(sheet.onClose.mock.calls).toEqual([["swipe"]]));
});

// CDP has no pen on a touch screen. Chrome sends a pen's touch events beside its pointer events.
it.each(["pointerup", "pointercancel"])("a pen does not swipe (%s)", async (end) => {
  await using sheet = await openSheet();
  const target = sheet.part("plain");
  const from = sheet.on("plain", -120);
  const send = (pointer: string, touch: string, dx: number) => {
    const at = { clientX: from.x + dx, clientY: from.y };
    const common = { bubbles: true, cancelable: true, composed: true };
    const buttons = touch === "touchmove" || touch === "touchstart" ? 1 : 0;
    target.dispatchEvent(
      new PointerEvent(pointer, {
        ...common,
        ...at,
        pointerId: 7,
        pointerType: "pen",
        isPrimary: true,
        buttons,
      }),
    );
    const touches = buttons ? [new Touch({ identifier: 7, target, ...at })] : [];
    target.dispatchEvent(new TouchEvent(touch, { ...common, touches, targetTouches: touches }));
  };
  await act(() => send("pointerdown", "touchstart", 0));
  for (let dx = 20; dx <= 220; dx += 20) await act(() => send("pointermove", "touchmove", dx));
  expect(sheet.moved()).toBe(0);
  await act(() => send(end, end === "pointerup" ? "touchend" : "touchcancel", 220));
  sheet.expectStays();
});

it("keeps what is in it when the pointer changes", async () => {
  await using sheet = await openSheet();
  const pointer = matchMedia("(pointer: coarse)");
  await act(async () => {
    const changed = new Promise((resolve) =>
      pointer.addEventListener("change", resolve, { once: true }),
    );
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await changed;
  });
  expect(pointer.matches).toBe(false);
  expect(document.querySelector('[data-slot="sheet-popup"]')).toBe(sheet.popup);
});

it("a plain sheet inside one that swipes stays plain", async () => {
  await using _device = await emulateDevice(PHONE);
  await using _view = await render(
    <Sheet open swipeToClose="right">
      <SheetPopup side="right" keepMounted>
        <SheetTitle>Outer</SheetTitle>
        <Sheet open>
          <SheetPopup side="right" keepMounted>
            <SheetTitle>Inner</SheetTitle>
          </SheetPopup>
        </Sheet>
      </SheetPopup>
    </Sheet>,
  );
  const swipes = (name: string) =>
    page
      .getByRole("dialog", { name, includeHidden: true })
      .element()
      .hasAttribute("data-swipe-direction");
  expect(swipes("Outer")).toBe(true);
  expect(swipes("Inner")).toBe(false);
});

it("selected text in the sheet keeps the finger", async () => {
  await using sheet = await openSheet();
  document.getSelection()!.selectAllChildren(sheet.part("plain"));
  await swipe(sheet.on("plain", -100), sheet.on("plain", 100), { stepMs: 8 });
  sheet.expectStays();
});

it("cancels the press under a swipe, as a scroll does, and not the press of a tap", async () => {
  await using sheet = await openSheet();
  await swipe(sheet.on("plain"), sheet.on("plain", 2), { steps: 1 });
  expect(sheet.onPointerCancel).not.toHaveBeenCalled();
  await swipe(sheet.on("plain"), sheet.on("plain", 70), { stepMs: 40 });
  expect(sheet.onPointerCancel).toHaveBeenCalledOnce();
});

it("springs back when the system takes the finger over", async () => {
  await using sheet = await openSheet();
  takeUses();
  await swipe(sheet.on("plain", -120), sheet.on("plain", 100), { stepMs: 8, end: "touchCancel" });
  await vi.waitFor(() => expect(sheet.moved()).toBe(0));
  sheet.expectStays();
  expect(sheet.popup.hidden).toBe(false);
  // Fork (use counter): the finger was the system's, so no sheet was swiped.
  expect(takeUses()).toEqual([]);
});

/**
 * What now moves a property of a part of the sheet: its own transition, or the glide that a sheet
 * kept drawn for a finger is sent on.
 */
const running = (node: HTMLElement, property: string) => {
  const moving = node
    .getAnimations()
    .find((it) =>
      it instanceof CSSTransition
        ? it.transitionProperty === property
        : it.effect instanceof KeyframeEffect &&
          it.effect.getKeyframes().some((frame) => property in frame),
    );
  return moving!.effect as KeyframeEffect;
};
const slideOf = (popup: HTMLElement) => running(popup, "transform");
/** The animation itself, to hurry to its end or to ask how fast it plays. */
const glideOf = (popup: HTMLElement) => {
  const slide = slideOf(popup);
  return popup.getAnimations().find((it) => it.effect === slide)!;
};

it.each([
  ["right", 1],
  ["left", -1],
] as const)("leaves by its own edge, from where the finger let go (%s)", async (side, way) => {
  await using sheet = await openSheet(side, { durationMs: 2000 });
  await swipe(sheet.on("plain", way * -120), sheet.on("plain", way * 80), { stepMs: 100 });
  const slide = await vi.waitFor(() => slideOf(sheet.popup));
  expect(slide.getTiming().duration).toBe(2000);
  const [from, to] = slide.getKeyframes();
  expect(way * new DOMMatrix(String(from!.transform)).e).toBeGreaterThan(150);
  // Its whole width, in px: the browser runs no glide off the page's thread whose end is a part of the box.
  expect(to!.transform).toBe(`translateX(${way * 320}px)`);
  // It slides away whole. Base UI has it closed a frame behind the glide: its fade and shift are not
  // run then, and their end, a sheet no longer seen, is not shown at once either.
  await vi.waitFor(() => expect(sheet.popup.hasAttribute("data-closed")).toBe(true));
  expect(sheet.popup.getAnimations().map((it) => it.effect)).toEqual([slide]);
  expect(getComputedStyle(sheet.popup)).toMatchObject({ opacity: "1", translate: "none" });
  // The page behind clears with the sheet's edge: Base UI's own fade is not run over that either.
  expect(sheet.backdrop.getAnimations().map((it) => it instanceof CSSTransition)).toEqual([false]);
});

/** Spark's drawer: what a touch screen's sheet glides on where "Panel animations" is 0. */
const SPARK = { duration: 350, easing: "cubic-bezier(0.15, 0.4, 0.3, 1)" };

it("with panel animations off a touch screen's sheet still glides, by a swipe and by its button", async () => {
  await using sheet = await openSheet("right", { durationMs: 0 });
  // Base UI's backdrop dims a sheet that is not inside another one: it gets no dim of the fork's.
  expect(document.querySelector('[data-slot="sheet-dim"]')).toBeNull();
  await swipe(sheet.on("plain"), sheet.on("plain", 70), { stepMs: 40 });
  await vi.waitFor(() => expect(slideOf(sheet.popup).getTiming().duration).toBe(200));
  await vi.waitFor(() => expect(sheet.moved()).toBe(0));

  await swipe(sheet.on("plain", -120), sheet.on("plain", 80), { stepMs: 100 });
  const [slide, fade] = await vi.waitFor(() => [
    slideOf(sheet.popup).getKeyframes(),
    running(sheet.backdrop, "opacity").getKeyframes(),
  ]);
  expect(slide![1]!.transform).toBe("translateX(320px)");
  // The page behind clears from where the finger left it; it does not dim again.
  expect(Number(fade![0]!.opacity)).toBeLessThan(0.5);
  expect(fade![1]!.opacity).toBe("0");
  // The owner hears of it once the sheet is out: it may take the panel off the page at once.
  expect(sheet.onClose).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(sheet.onClose.mock.calls).toEqual([["swipe"]]));
  expect(isSheetClosed(sheet.popup)).toBe(true);

  // By its button it glides in as it does behind a finger, and no slide of its own runs under that.
  const started = sheet.animated();
  await page.getByRole("button", { name: "Open again" }).click();
  const glide = await vi.waitFor(() => slideOf(sheet.popup));
  expect(glide.getTiming()).toMatchObject(SPARK);
  expect(glide.getKeyframes().map((frame) => frame.transform)).toEqual([
    "translateX(320px)",
    "translateX(0px)",
  ]);
  await vi.waitFor(() => expect(sheet.animating()).toEqual([]));
  expect(sheet.popup.hasAttribute("data-open")).toBe(true);
  expect(started).not.toHaveBeenCalledWith("sheet-popup", "transform");
  expect(sheet.moved()).toBe(0);
});

it("with panel animations off Escape sends a touch screen's sheet out on its glide", async () => {
  await using sheet = await openSheet("right", { durationMs: 0 });
  await userEvent.keyboard("{Escape}");
  const glide = await vi.waitFor(() => slideOf(sheet.popup));
  expect(glide.getTiming()).toMatchObject(SPARK);
  expect(glide.getKeyframes().at(-1)!.transform).toBe("translateX(320px)");
  await vi.waitFor(() => expect(isSheetClosed(sheet.popup)).toBe(true));
  expect(sheet.onClose.mock.calls).toEqual([["escape-key"]]);
});

it("with panel animations off and a mouse alone, Escape closes with no animation", async () => {
  await using sheet = await openSheet("right", { durationMs: 0, touch: false });
  const started = sheet.animated();
  // A script's animation too: the glide sends no `transitionrun`.
  const moving = sheetMotion();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(isSheetClosed(sheet.popup)).toBe(true));
  await sheet.openAgain();
  expect(sheet.animating()).toEqual([]);
  expect(started).not.toHaveBeenCalled();
  expect(moving.started()).toEqual([]);
});

it("opened again while it glides out, the sheet turns round where it is", async () => {
  await using sheet = await openSheet("right", { durationMs: 0 });
  await userEvent.keyboard("{Escape}");
  const out = await vi.waitFor(() => glideOf(sheet.popup));
  // Held a third of the way through its time, which is most of the way out.
  out.pause();
  out.currentTime = 100;
  await vi.waitFor(() => expect(sheet.onClose.mock.calls).toEqual([["escape-key"]]));
  const held = sheet.moved();
  expect(held).toBeGreaterThan(20);
  expect(held).toBeLessThan(300);
  // Not the locator's click: a button beside a sheet that is still closing is not yet one to it.
  const again = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Open again",
  )!;
  await act(() => again.click());
  const back = await vi.waitFor(() => {
    const glide = glideOf(sheet.popup);
    expect(glide).not.toBe(out);
    return glide;
  });
  const [from, to] = (back.effect as KeyframeEffect)
    .getKeyframes()
    .map((frame) => new DOMMatrixReadOnly(String(frame.transform)).m41);
  expect(from).toBeCloseTo(held, 0);
  expect(to).toBe(0);
  await vi.waitFor(() => expect(sheet.animating()).toEqual([]));
  expect(sheet.popup.hasAttribute("data-open")).toBe(true);
  expect(sheet.moved()).toBe(0);
  expect(sheet.onClose.mock.calls).toEqual([["escape-key"]]);
  // What its way out put on it is off again: open, it eases and fades as any sheet.
  expect(sheet.popup.hasAttribute("data-glides-out")).toBe(false);
  expect(sheet.backdrop.style.transition).toBe("");
});

it("opened again once it is out, before Base UI has closed it, the sheet comes in from the edge and stays", async () => {
  await using sheet = await openSheet("right", { durationMs: 20 });
  const moving = sheetMotion();
  const frames = heldFrames();
  await sheet.closeIt();
  await vi.waitFor(() => expect(moving.glides()).toHaveLength(1));
  await moving.glides()[0]!.finished;
  // Out, and kept there: Base UI hears of the close a frame later, and has it open.
  expect(sheet.moved()).toBe(sheet.popup.offsetWidth);
  expect(sheet.popup.hasAttribute("data-open")).toBe(true);
  expect(sheet.dimmed()).toBe(0);
  const again = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Open again",
  )!;
  await act(() => again.click());
  frames.run();
  await vi.waitFor(() => expect(moving.glides()).toHaveLength(2));
  const [from, to] = (moving.glides()[1]!.effect as KeyframeEffect)
    .getKeyframes()
    .map((frame) => new DOMMatrixReadOnly(String(frame.transform)).m41);
  expect(from).toBe(sheet.popup.offsetWidth);
  expect(to).toBe(0);
  await vi.waitFor(() => {
    expect(sheet.animating()).toEqual([]);
    expect(sheet.popup.hasAttribute("data-open")).toBe(true);
  });
  expect(sheet.moved()).toBe(0);
  expect(sheet.dimmed()).toBe(1);
  expect(sheet.popup.hasAttribute("data-glides-out")).toBe(false);
  expect(sheet.backdrop.style.transition).toBe("");
});

// Only Base UI's close ends a way out, and a sheet taken off the page is never closed.
it("taken off the page once it is out, a sheet leaves nothing for the next one there, which glides out at its close", async () => {
  const moving = sheetMotion();
  let frames: ReturnType<typeof heldFrames>;
  {
    await using gone = await openSheet("right", { durationMs: 20 });
    frames = heldFrames();
    await gone.closeIt();
    await vi.waitFor(() => expect(moving.glides()).toHaveLength(1));
    await moving.glides()[0]!.finished;
    expect(gone.popup.hasAttribute("data-open")).toBe(true);
  }
  frames.run();
  await using sheet = await openSheet("right", { durationMs: 20 });
  await sheet.closeIt();
  await vi.waitFor(() => expect(isSheetClosed(sheet.popup)).toBe(true));
  expect(moving.glides()).toHaveLength(2);
  expect(sheet.popup.hasAttribute("data-glides-out")).toBe(false);
});

it("closed while it glides in and opened again while it glides out, the sheet turns round each time", async () => {
  await using sheet = await openSheet("right", { durationMs: 0 });
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(isSheetClosed(sheet.popup)).toBe(true));
  const again = [...document.querySelectorAll("button")].find(
    (button) => button.textContent === "Open again",
  )!;
  /** The glide that took over from `before`, held a third of the way through its time. */
  const heldAfter = async (before: Animation | null) => {
    const glide = await vi.waitFor(() => {
      const next = glideOf(sheet.popup);
      expect(next).toBeDefined();
      expect(next).not.toBe(before);
      return next;
    });
    glide.pause();
    glide.currentTime = 100;
    return glide;
  };
  await act(() => again.click());
  const into = await heldAfter(null);
  await vi.waitFor(() => expect(sheet.popup.hasAttribute("data-open")).toBe(true));
  await userEvent.keyboard("{Escape}");
  const out = await heldAfter(into);
  await vi.waitFor(() => expect(sheet.onClose.mock.calls).toHaveLength(2));
  const held = sheet.moved();
  expect(held).toBeGreaterThan(20);
  await act(() => again.click());
  const back = await heldAfter(out);
  const [from, to] = (back.effect as KeyframeEffect)
    .getKeyframes()
    .map((frame) => new DOMMatrixReadOnly(String(frame.transform)).m41);
  expect(from).toBeCloseTo(held, 0);
  expect(to).toBe(0);
});

it("a finger put on a sheet that still glides in has it there four times sooner", async () => {
  await using sheet = await openSheet("right", { durationMs: 0 });
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(isSheetClosed(sheet.popup)).toBe(true));
  await page.getByRole("button", { name: "Open again" }).click();
  const glide = await vi.waitFor(() => glideOf(sheet.popup));
  // Held where most of the sheet is in already, so the finger lands on it.
  glide.pause();
  glide.currentTime = 100;
  await vi.waitFor(() => expect(sheet.popup.hasAttribute("data-open")).toBe(true));
  expect(glide.playbackRate).toBe(1);
  await tap({ x: PHONE.width - 20, y: 400 });
  expect(glide.playbackRate).toBe(4);
  glide.play();
  await vi.waitFor(() => expect(sheet.animating()).toEqual([]));
  expect(sheet.popup.hasAttribute("data-open")).toBe(true);
  expect(sheet.moved()).toBe(0);
  expect(sheet.onClose.mock.calls).toEqual([["escape-key"]]);
});

it("a held Escape leaves the sheet open, the next press closes it", async () => {
  await using sheet = await openSheet();
  const press = (repeat: boolean) =>
    act(() => {
      const key = { key: "Escape", bubbles: true, cancelable: true, repeat };
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", key));
    });
  // Nothing of it moves either: the owner is asked before the glide starts.
  const moving = sheetMotion();
  await press(true);
  sheet.expectStays();
  expect(moving.started()).toEqual([]);
  expect(sheet.moved()).toBe(0);
  await press(false);
  await vi.waitFor(() => expect(sheet.onClose.mock.calls).toEqual([["escape-key"]]));
});

// An owner may refuse: a key held down, a file's search that Escape closes first (RightPanelSheet.tsx).
// The glide once started before it was asked, and the sheet slid out whole and jumped back.
it.each([
  ["Escape", "escape-key", () => userEvent.keyboard("{Escape}")],
  ["a tap beside it", "outside-press", () => tap({ x: 20, y: 300 })],
  [
    "its close button",
    "close-press",
    () => page.getByRole("button", { name: "Close", exact: true }).click(),
  ],
] as const)("refused by its owner, %s moves nothing of the sheet", async (_, reason, close) => {
  await using sheet = await openSheet("right", { durationMs: 0, refuses: true, closeButton: true });
  const moving = sheetMotion();
  await close();
  // In the event's own turn, where its path can be read: the panel's sheet asks whether an Escape
  // came from the code's search box (RightPanelSheet.tsx).
  await vi.waitFor(() => expect(sheet.onRefuse.mock.calls).toEqual([[reason, true]]));
  expect(moving.started()).toEqual([]);
  expect(sheet.moved()).toBe(0);
  expect(sheet.popup.hasAttribute("data-open")).toBe(true);
});

// The main gain: the glide's first frame is out before Base UI opens or closes the sheet, which
// shows or hides the whole page beside it to screen readers.
it.each([
  ["its owner", (sheet: Awaited<ReturnType<typeof openSheet>>) => sheet.closeIt()],
  ["Escape", () => userEvent.keyboard("{Escape}")],
  [
    "a swipe",
    (sheet: Awaited<ReturnType<typeof openSheet>>) =>
      swipe(sheet.on("plain", -120), sheet.on("plain", 80), { stepMs: 8 }),
  ],
] as const)(
  "closed by %s and opened again, the sheet glides a frame before Base UI hears of either",
  async (_, close) => {
    await using sheet = await openSheet("right", { durationMs: 0 });
    const moving = sheetMotion();
    await close(sheet);
    await vi.waitFor(() => expect(isSheetClosed(sheet.popup)).toBe(true));
    expect(moving.frameOutBefore("closed")).toBe(true);
    moving.forget();
    await sheet.openAgain();
    expect(moving.frameOutBefore("open")).toBe(true);
  },
);

// Closed, the panel is made ahead and nothing of it runs (`restsClosed`): no effect, so nothing
// subscribes, asks the server or counts until it is shown.
it("a sheet that rests closed runs no effect of what it holds until it is shown, and none once it is closed again", async () => {
  const ran = vi.fn();
  const Runs = () => {
    useEffect(() => {
      ran("on");
      return () => ran("off");
    }, []);
    return <p data-testid="held">Held</p>;
  };
  await using sheet = await openSheet("right", {
    durationMs: 0,
    startsClosed: true,
    restsClosed: true,
    rows: <Runs />,
  });
  // Made, and not run.
  expect(sheet.part("held").isConnected).toBe(true);
  expect(isSheetClosed(sheet.popup)).toBe(true);
  expect(ran).not.toHaveBeenCalled();
  const moving = sheetMotion();
  ran.mockImplementation((state) => moving.note(state));
  await sheet.openAgain();
  expect(ran.mock.calls).toEqual([["on"]]);
  // Shown with the glide's start, not a frame later as Base UI opens the sheet: it would glide in empty.
  expect(moving.fromGlideTo("on")).toEqual([]);
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(ran.mock.calls).toEqual([["on"], ["off"]]));
  expect(isSheetClosed(sheet.popup)).toBe(true);
});

// A hidden sound plays on: what a closed sheet still holds is paused as it comes to rest.
it("a sheet that has closed pauses the sound and film it still holds", async () => {
  const paused = vi.spyOn(HTMLMediaElement.prototype, "pause");
  onTestFinished(() => paused.mockRestore());
  await using sheet = await openSheet("right", {
    durationMs: 0,
    restsClosed: true,
    rows: (
      <>
        <audio data-testid="sound" />
        <video data-testid="film" />
      </>
    ),
  });
  expect(paused).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(isSheetClosed(sheet.popup)).toBe(true));
  expect(sheet.part("sound").isConnected).toBe(true);
  expect(paused.mock.contexts).toEqual([sheet.part("sound"), sheet.part("film")]);
});

it("with reduced motion a swipe closes and springs back without a slide, and its button moves it with none", async () => {
  await using motion = undoneByTestEnd();
  const media = (value: string) =>
    cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value }],
    });
  await media("reduce");
  motion.defer(async () => void (await media("")));
  await using sheet = await openSheet();
  const started = sheet.animated();
  // A script's animation too: the glide sends no `transitionrun`.
  const moving = sheetMotion();
  await swipe(sheet.on("plain"), sheet.on("plain", 70), { stepMs: 40 });
  await vi.waitFor(() => expect(sheet.moved()).toBe(0));
  await swipe(sheet.on("plain", -120), sheet.on("plain", 80), { stepMs: 40 });
  await vi.waitFor(() => expect(sheet.onClose.mock.calls).toEqual([["swipe"]]));
  await vi.waitFor(() => expect(isSheetClosed(sheet.popup)).toBe(true));
  // And by its button, in and out.
  await sheet.openAgain();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(isSheetClosed(sheet.popup)).toBe(true));
  expect(started).not.toHaveBeenCalled();
  expect(moving.started()).toEqual([]);
});

// The caller's own transition gives way: the swipe's slide is not its to change. With a mouse alone the
// sheet is upstream's, and the caller's wins.
it.each([
  [{ touch: true }, "opacity, translate, transform", "0.2s"],
  [{ touch: true, durationMs: 0 }, "transform", "0.2s"],
  [{ touch: false }, "color", "1s"],
] as const)("a caller's transition classes, on %o", async (options, property, duration) => {
  await using sheet = await openSheet("right", {
    ...options,
    className: "transition-[color] duration-1000",
  });
  const { transitionProperty, transitionDuration, width } = getComputedStyle(sheet.popup);
  expect({ transitionProperty, transitionDuration, width }).toEqual({
    transitionProperty: property,
    transitionDuration: duration,
    width: "320px",
  });
});

it("leaves faster after a flick", async () => {
  await using sheet = await openSheet("right", { durationMs: 2000 });
  await swipe(sheet.on("plain", -120), sheet.on("plain", 80), { stepMs: 8 });
  const slide = await vi.waitFor(() => slideOf(sheet.popup));
  expect(slide.getTiming().duration).toBeLessThan(1000);
});

it.each([
  ["desktop", false],
  ["touch screen with a mouse", true],
] as const)("opens with the focus on its first control (%s)", async (_, touch) => {
  using _mouse = touch ? emulateIpadMouse() : undefined;
  await using _sheet = await openSheet("right", { touch });
  await expect.element(page.getByRole("button", { name: "First" })).toHaveFocus();
});

// The first control may be a text field, which would bring the keyboard up. And to find it, Base UI
// asks every control whether it shows, which lays out each row of the threads that is not drawn.
it("on a touch screen opens with the focus on itself, and asks no row whether it shows", async () => {
  const rows = Array.from({ length: 60 }, (_, row) => (
    <button key={row} type="button">
      Row {row}
    </button>
  ));
  await using sheet = await openSheet("left", { rows });
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(isSheetClosed(sheet.popup)).toBe(true));
  // By a key, after which the browser would draw a ring around what has the focus.
  const again = page.getByRole("button", { name: "Open again" }).element();
  if (again instanceof HTMLElement) again.focus();
  using asked = vi.spyOn(Element.prototype, "checkVisibility");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(document.activeElement).toBe(sheet.popup));
  expect(sheet.popup.matches(":focus-visible")).toBe(true);
  expect(getComputedStyle(sheet.popup).outlineStyle).toBe("none");
  expect(asked.mock.contexts.some((asked) => asked instanceof HTMLButtonElement)).toBe(false);
});

it.each([
  ["touch screen", true],
  ["desktop", false],
] as const)("a mouse selects text and does not move the sheet (%s)", async (_, touch) => {
  await using sheet = await openSheet("right", { touch });
  // With a mouse alone it is upstream's own sheet.
  expect(sheet.popup.hasAttribute("data-swipe-direction")).toBe(touch);
  await userEvent.dragAndDrop(page.getByTestId("plain"), page.getByTestId("plain"), {
    sourcePosition: { x: 5, y: 10 },
    targetPosition: { x: 300, y: 10 },
    steps: 20,
  });
  expect(document.getSelection()?.toString()).toContain("words");
  expect(sheet.moved()).toBe(0);
  sheet.expectStays();
});

// Inherited, it would make the browser work out the style of all the sheet holds, at the slide's start.
it("the height Base UI writes on a closing sheet stays on the sheet", async () => {
  await using sheet = await openSheet("left", { durationMs: 2000 });
  const heightOn = (node: Element) => getComputedStyle(node).getPropertyValue("--drawer-height");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(heightOn(sheet.popup)).toMatch(/^\d+px$/));
  expect(heightOn(sheet.part("plain"))).toBe("");
});
