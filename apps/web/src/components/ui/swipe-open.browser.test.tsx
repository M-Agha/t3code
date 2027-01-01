// Fork (Tundra on the phone), "A swipe opens a sheet" (FORK.md): whose finger it is. Real touches
// through CDP, so the browser's own scrolling and pointer cancels take part.
import { Fragment, type ReactNode, StrictMode, useState } from "react";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";

import { __setClientSettingsForTests } from "~/hooks/useSettings";

import { act, render } from "../../../test/render";
import {
  alsoAtTestEnd,
  DESKTOP,
  eachFrame,
  emulateDevice,
  emulateIpadMouse,
  fingersDown,
  isOnScreen,
  isSheetClosed,
  partOf,
  PHONE,
  reduceMotion,
  sheetMotion,
  swipe,
  tap,
  traced,
  undoneByTestEnd,
} from "../../../test/touchDevice";
import appCss from "../../index.css?inline";
import { Sheet, SheetPopup, SheetTitle } from "./sheet";
import { followPull, restKept, type SwipeSide, useSwipeOpensSheet } from "./swipe-open";

type Heard = (event: "open" | "close" | "opened", side: SwipeSide) => void;

function TestSheet({
  side,
  heard,
  keepMounted,
  isDrawn,
  durationMs,
  content,
  startsOpen,
  closesAtOnce,
  owner,
}: {
  side: SwipeSide;
  heard: Heard;
  keepMounted: boolean;
  isDrawn: boolean;
  durationMs: number | undefined;
  content: ReactNode;
  startsOpen: boolean;
  closesAtOnce: boolean;
  owner: string;
}) {
  const [open, setOpen] = useState(startsOpen);
  const change = (next: boolean) => {
    heard(next ? "open" : "close", side);
    setOpen(next);
  };
  useSwipeOpensSheet(
    {
      side,
      owner,
      button: `[data-testid="open-${side}"]`,
      open: () => {
        change(true);
        return {
          undo: () => change(false),
          stayed: () => {
            heard("opened", side);
            if (closesAtOnce) change(false);
          },
        };
      },
    },
    { enabled: !open },
  );
  return (
    <>
      <button type="button" data-testid={`open-${side}`} onClick={() => change(true)}>
        Open
      </button>
      <Sheet open={open} swipeToClose={side} onOpenChange={change}>
        {(open || keepMounted) && isDrawn && (
          <SheetPopup
            side={side}
            keepMounted
            showCloseButton={false}
            className="w-80"
            {...(durationMs === undefined ? {} : { transitionDurationMs: durationMs })}
          >
            <SheetTitle>{side}</SheetTitle>
            <div className="h-40" />
            {content}
          </SheetPopup>
        )}
      </Sheet>
    </>
  );
}

function TestPage({
  onPress,
  onCancel,
  drawsLate,
  ...props
}: {
  heard: Heard;
  onPress: () => void;
  onCancel: () => void;
  keepMounted: boolean;
  drawsLate: boolean;
  durationMs: number | undefined;
  content: ReactNode;
  closesAtOnce: boolean;
}) {
  const [isDrawn, setDrawn] = useState(!drawsLate);
  const [hasLeft, setHasLeft] = useState(false);
  const [owner, setOwner] = useState("one thread");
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
        <p data-testid="title" className="h-16 truncate">
          {"A title that is cut off where the screen ends ".repeat(4)}
        </p>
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
      <button type="button" data-testid="draw" onClick={() => setDrawn(true)}>
        Draw
      </button>
      <button type="button" data-testid="undraw" onClick={() => setDrawn(false)}>
        Take away
      </button>
      <button type="button" data-testid="leave" onClick={() => setHasLeft(true)}>
        To a page whose left sheet is open
      </button>
      <button type="button" data-testid="hand-over" onClick={() => setOwner("another thread")}>
        To another thread, whose sheets these now are
      </button>
      {(["left", "right"] as const).map((side) => (
        <TestSheet
          key={`${side} ${hasLeft}`}
          side={side}
          isDrawn={isDrawn}
          startsOpen={hasLeft && side === "left"}
          owner={owner}
          {...props}
        />
      ))}
    </div>
  );
}

async function openPage(
  options: {
    readonly touch?: boolean;
    readonly keepMounted?: boolean;
    /** The sheets are drawn only once "Draw" is pressed, as a panel still being loaded. */
    readonly drawsLate?: boolean;
    readonly durationMs?: number;
    /** As the app is run in development. */
    readonly strict?: boolean;
    /** In each sheet. */
    readonly content?: ReactNode;
    /** Its owner closes a sheet as soon as the finger has left it open. */
    readonly closesAtOnce?: boolean;
  } = {},
) {
  const stack = undoneByTestEnd();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  stack.use(await emulateDevice(options.touch === false ? DESKTOP : PHONE, options));
  const heard = vi.fn<Heard>();
  const presses = { onPress: vi.fn(), onCancel: vi.fn() };
  const Mode = options.strict ? StrictMode : Fragment;
  stack.use(
    await render(
      <Mode>
        <TestPage
          heard={heard}
          {...presses}
          keepMounted={options.keepMounted ?? false}
          drawsLate={options.drawsLate ?? false}
          durationMs={options.durationMs}
          content={options.content}
          closesAtOnce={options.closesAtOnce ?? false}
        />
      </Mode>,
    ),
  );
  const part = (id: string) => page.getByTestId(id).element();
  /** From the middle of a part, `dx` to the right and `dy` down. */
  const move = (id: string, dx: number, dy = 0, how: Parameters<typeof swipe>[2] = {}) => {
    const box = part(id).getBoundingClientRect();
    // The chat's own ground is under its parts.
    const y = id === "chat" ? box.bottom - 60 : box.top + box.height / 2;
    const middle = PHONE.width / 2;
    return swipe({ x: middle - dx / 2, y }, { x: middle + dx / 2, y: y + dy }, how);
  };
  /** The open sheet, or the one a finger has pulled onto the screen: its owner hears only once it stays. */
  const popup = () =>
    [...document.querySelectorAll<HTMLElement>('[data-slot="sheet-popup"]')].find(
      (it) => it.hasAttribute("data-open") || isOnScreen(it),
    );
  return {
    /** The sheets on the page, one still sliding out included: all but those closed and kept drawn. */
    shown: () =>
      [...document.querySelectorAll<HTMLElement>('[data-slot="sheet-popup"]')].filter(
        (it) => !isSheetClosed(it),
      ),
    presses,
    part,
    move,
    popup,
    press: (id: string) =>
      act(() =>
        page
          .getByTestId(id)
          .element()
          .dispatchEvent(new MouseEvent("click", { bubbles: true })),
      ),
    /** As a sheet's owner hears something, in the same turn. */
    hears: (listener: Heard) => void heard.mockImplementation(listener),
    /** Each thing a sheet's owner heard, since `forget`. */
    said: () => heard.mock.calls.map((call) => call.join(" ")),
    forget: () => heard.mockClear(),
    drawn: () => {
      const { left, right } = popup()!.getBoundingClientRect();
      return { left, right };
    },
    /** The left sheet is open, and at its place. */
    expectOpen: () =>
      vi.waitFor(() => {
        expect(popup()).toBeDefined();
        expect(popup()!.getBoundingClientRect().left).toBe(0);
      }),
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
      const backdrop = document.querySelector('[data-slot="sheet-backdrop"][data-open]')!;
      expect(Number(getComputedStyle(backdrop).opacity)).toBeCloseTo(220 / 320, 1);
      expect(view.said()).toEqual([`open ${side}`]);
    },
  });
  await vi.waitFor(() => expect(view.popup()!.getAnimations()).toHaveLength(0));
  expect(view.drawn()[side]).toBe(side === "left" ? 0 : PHONE.width);
  expect(view.said()).toEqual([`open ${side}`, `opened ${side}`]);
});

/** How many elements each style recalculation of this page touched while `run` ran, in order. */
async function restyled(run: () => Promise<void>) {
  return (
    (await traced(run))
      .filter((event) => partOf(event, "name") === "UpdateLayoutTree")
      .map((event) => partOf(event, "args", "elementCount"))
      // One still running as the trace ended has no count yet (once on GitHub).
      .filter((count) => typeof count === "number")
  );
}

// Other files' pages are in the same trace: a frame stands for one here.
it("counts what this page styles, and not what another page beside it does", async () => {
  using frames = new DisposableStack();
  const frame = frames.adopt(document.createElement("iframe"), (it) => it.remove());
  await new Promise((loaded) => {
    frame.onload = loaded;
    frame.srcdoc = "<!doctype html>";
    document.body.append(frame);
  });
  const many = (page: Document) => {
    const list = frames.adopt(page.createElement("ul"), (it) => it.remove());
    list.append(...Array.from({ length: 300 }, () => page.createElement("li")));
    page.body.append(list);
    return async () => {
      list.style.color = "red";
      // Asked for, so the browser styles them at once.
      expect(getComputedStyle(list.lastElementChild!).color).toBe("rgb(255, 0, 0)");
    };
  };
  const ours = many(document);
  const theirs = many(frame.contentDocument!);
  expect(Math.max(0, ...(await restyled(theirs)))).toBeLessThan(20);
  expect(Math.max(0, ...(await restyled(ours)))).toBeGreaterThanOrEqual(300);
});

it("a move of the finger and its lift restyle the sheet, not the hundreds of things in it", async () => {
  await using view = await openPage({
    keepMounted: true,
    content: Array.from({ length: 300 }, (_, row) => <i key={row}>{row}</i>),
  });
  const y = view.part("chat").getBoundingClientRect().bottom - 60;
  await using hand = fingersDown();
  const at = (x: number) => ({ id: 0, x, y });
  await hand.put(at(60));
  for (const x of [90, 120, 150]) await hand.move(at(x));
  await vi.waitFor(() => expect(view.popup()).toBeDefined());
  const before = view.drawn().right;
  const moved = await restyled(async () => {
    for (const x of [180, 210, 240]) await hand.move(at(x));
  });
  expect(view.drawn().right - before).toBeCloseTo(90, 0);
  const lifted = await restyled(async () => {
    await hand.lift(at(240));
    await view.expectOpen();
  });
  expect(view.said()).toEqual(["open left", "opened left"]);
  // The popup, its backdrop, and what the browser adds: not the 300.
  expect(Math.max(...moved), "elements restyled at once, moved").toBeGreaterThan(0);
  expect(Math.max(...moved), "elements restyled at once, moved").toBeLessThan(20);
  // Once, as Base UI opens the sheet a frame behind the glide's start, React takes `inert` off all it
  // holds. Taken off earlier, that was paid at every tap, or in the frame of the finger's first move.
  expect(lifted.filter((count) => count >= 20)).toHaveLength(1);
});

// Before a finger has decided for a sheet, the two kept beside the page cost a touch nothing: once
// each landing drew all they hold and each lift left it out again, at every tap and every scroll.
it.each([
  ["a tap", [] as readonly number[]],
  ["a scroll's start", [20, 40, 60]],
] as const)("%s restyles nothing of the sheets drawn ahead", async (_, ups) => {
  await using view = await openPage({
    keepMounted: true,
    content: Array.from({ length: 300 }, (_, row) => <i key={row}>{row}</i>),
  });
  const y = view.part("chat").getBoundingClientRect().bottom - 60;
  await using hand = fingersDown();
  const counts = await restyled(async () => {
    await hand.put({ id: 0, x: 200, y });
    for (const up of ups) await hand.move({ id: 0, x: 200, y: y - up });
    await hand.lift({ id: 0, x: 200, y: y - (ups.at(-1) ?? 0) });
  });
  expect(Math.max(0, ...counts), "elements restyled at once").toBeLessThan(20);
  for (const sheet of document.querySelectorAll('[data-slot="sheet-popup"]')) {
    expect(sheet.hasAttribute("data-kept-awake")).toBe(false);
  }
  view.expectUntouched();
});

it("in development, where React takes each new ref off and on again, it opens as well", async () => {
  await using view = await openPage({ strict: true });
  await view.move("chat", 240, 0, { stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
});

it("a sheet pulled further than it is wide stops at the screen's edge", async () => {
  await using view = await openPage();
  await view.move("chat", 360, 0, {
    during: () => vi.waitFor(() => expect(view.drawn().left).toBe(0)),
  });
});

it("a slow swipe short of the middle springs back, a shorter flick opens", async () => {
  await using view = await openPage();
  await view.move("chat", 150, 0, { stepMs: 40 });
  await vi.waitFor(() => expect(view.said()).toEqual(["open left", "close left"]));
  await vi.waitFor(() => expect(view.popup()).toBeUndefined());
  view.forget();
  await view.move("chat", 90, 0, { steps: 4, stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
  await view.expectOpen();
});

it("a slow swipe just past the middle opens", async () => {
  await using view = await openPage();
  await view.move("chat", 200, 0, { stepMs: 40 });
  expect(view.said()).toEqual(["open left", "opened left"]);
});

it("a finger that twitches opens nothing, however fast", async () => {
  await using view = await openPage();
  // 20 px in 4 ms, once the first 20 have told the direction.
  await view.move("chat", 40, 0, { steps: 2, stepMs: 4 });
  await vi.waitFor(() => expect(view.said()).toEqual(["open left", "close left"]));
});

it.each([
  ["a flick of 25 px opens nothing", 50, 2, ["open left", "close left"]],
  ["one of 50 px does", 75, 3, ["open left", "opened left"]],
])("past the 25 px that tell the direction, %s", async (_, dx, steps, said) => {
  await using view = await openPage();
  await view.move("chat", dx, 0, { steps, stepMs: 4 });
  await vi.waitFor(() => expect(view.said()).toEqual(said));
});

it.each([
  ["a thumb's arc opens", 240, 150, ["open left", "opened left"]],
  ["one that turns to a scroll does not", 114, 244, ["open left", "close left"]],
  ["nor one past the sheet's middle", 200, 250, ["open left", "close left"]],
])("the whole pull decides: %s", async (_, dx, up, said) => {
  await using view = await openPage();
  await using fingers = fingersDown();
  const at = (x: number, y: number) => ({ id: 0, x, y });
  await fingers.put(at(60, 700));
  await fingers.move(at(80, 698));
  for (let part = 0.1; part <= 1; part += 0.1) {
    await fingers.move(at(80 + (dx - 20) * part, 698 - (up - 2) * part ** 2));
  }
  await fingers.lift(at(60 + dx, 700 - up));
  await vi.waitFor(() => expect(view.said()).toEqual(said));
});

it.each([
  ["open, in the time that is left", 280, 2000 * (1 - 257 / 320)],
  ["open, never faster than in a tenth of its time", 330, 200],
  ["back out, and does not vanish", 140, 2000],
])("let go of, the sheet slides %s", async (_, dx, expected) => {
  await using view = await openPage({ durationMs: 2000 });
  const slides: number[] = [];
  using listening = new DisposableStack();
  const onSlide = ({ target, propertyName }: TransitionEvent) => {
    if (target !== view.popup() || propertyName !== "transform") return;
    for (const slide of view.popup()!.getAnimations()) {
      slides.push(Number(slide.effect!.getTiming().duration));
      slide.finish();
    }
  };
  document.addEventListener("transitionrun", onSlide);
  listening.defer(() => document.removeEventListener("transitionrun", onSlide));
  await view.move("chat", dx, 0, { stepMs: 40 });
  await vi.waitFor(() => expect(slides).not.toEqual([]));
  expect(Math.abs(slides[0]! - expected)).toBeLessThan(40);
});

it.each([true, false])(
  "a sheet that sprang back opens by its button as ever (kept mounted: %s)",
  async (keepMounted) => {
    await using view = await openPage({ keepMounted });
    // A sheet drawn ahead follows the finger without its owner: let go of, it was never open.
    const sprung = keepMounted ? [] : ["open left", "close left"];
    await view.move("chat", 90, 0, { stepMs: 40 });
    await vi.waitFor(() => expect(view.said()).toEqual(sprung));
    await vi.waitFor(() => expect(view.shown()).toEqual([]));
    await view.press("open-left");
    await view.expectOpen();
    expect(view.said()).toEqual([...sprung, "open left"]);
  },
);

// Drawn ahead for a finger, a closed sheet is still as gone as one taken off the page.
it("a closed sheet drawn ahead is out of reach of a key, of find-in-page and of a screen reader", async () => {
  await using view = await openPage({
    keepMounted: true,
    content: <button type="button">Inside the sheet</button>,
  });
  const sheets = [...document.querySelectorAll<HTMLElement>('[data-slot="sheet-popup"]')];
  expect(sheets).toHaveLength(2);
  for (const sheet of sheets) {
    expect(isSheetClosed(sheet)).toBe(true);
    // No dialog to whoever looks for an open one.
    expect(sheet.matches("[role], [aria-modal]")).toBe(false);
  }
  view.part("button").focus();
  const stops = new Set<Element | null>();
  for (let press = 0; press < 12; press += 1) {
    await userEvent.keyboard("{Tab}");
    stops.add(document.activeElement);
  }
  expect(stops.size).toBeGreaterThan(3);
  expect([...stops].filter((stop) => stop?.closest('[data-slot="sheet-popup"]'))).toEqual([]);
  // What find-in-page passes over: `inert`, as above, and nothing in it is drawn.
  for (const sheet of sheets) expect(getComputedStyle(sheet).contentVisibility).toBe("hidden");
  view.expectUntouched();
});

it("a sheet drawn ahead, caught on its glide back, goes on from where the finger finds it", async () => {
  await using view = await openPage({ keepMounted: true, durationMs: 5000 });
  const y = view.part("chat").getBoundingClientRect().bottom - 60;
  await using hand = fingersDown();
  const at = (x: number) => ({ id: 0, x, y });
  // 6 px a step is no flick: let go short of the middle, the sheet glides back, for five seconds here.
  await hand.put(at(60));
  for (let x = 66; x <= 132; x += 6) await hand.move(at(x));
  await vi.waitFor(() => expect(view.popup()).toBeDefined());
  const pulled = view.drawn().right;
  expect(pulled).toBeGreaterThan(50);
  await hand.lift(at(132));
  // Beside the sheet: on it, as on any sheet that still covers the page, a finger catches nothing.
  await hand.put(at(200));
  // Chrome keeps a finger's first 15 px to itself: the move past them is the one that decides.
  for (const x of [208, 216]) await hand.move(at(x));
  await vi.waitFor(() => expect(view.popup()!.getAnimations()).toEqual([]));
  const caught = view.drawn().right;
  // Not from the screen's edge, where a sheet at rest starts.
  expect(caught).toBeGreaterThan(30);
  expect(caught).toBeLessThanOrEqual(pulled);
  await hand.move(at(246));
  await vi.waitFor(() => expect(view.drawn().right).toBeCloseTo(caught + 30, 0));
  await hand.lift(at(246));
  // Never open: its owner heard of neither pull.
  view.expectUntouched();
});

// A page left with its sheet open takes the sheet off: what was noted of that one is not the next one's.
it("a sheet taken off the page while open leaves the next one there closed and asleep", async () => {
  {
    await using view = await openPage({ keepMounted: true });
    await view.press("open-left");
    await view.expectOpen();
  }
  await using view = await openPage({ keepMounted: true });
  const box = view.part("chat").getBoundingClientRect();
  await tap({ x: PHONE.width / 2, y: box.bottom - 60 });
  await vi.waitFor(() => expect(view.shown()).toEqual([]));
  for (const sheet of document.querySelectorAll('[data-slot="sheet-popup"]')) {
    expect(getComputedStyle(sheet).contentVisibility).toBe("hidden");
  }
  view.expectUntouched();
});

// Either way the glide is over before its owner has opened the sheet, a frame after the lift.
it.each([
  ["whose glide is over at once", { durationMs: 1 }, false],
  ["with reduced motion, which has no glide,", {}, true],
] as const)(
  "let go of open, a sheet drawn ahead %s stays put until it is open",
  async (_, options, reduced) => {
    if (reduced) await reduceMotion();
    await using view = await openPage({ keepMounted: true, ...options });
    const y = view.part("chat").getBoundingClientRect().bottom - 60;
    await using hand = fingersDown();
    const at = (x: number) => ({ id: 0, x, y });
    await hand.put(at(60));
    for (let x = 84; x <= 300; x += 24) await hand.move(at(x));
    await vi.waitFor(() => expect(view.popup()).toBeDefined());
    const sheet = view.popup()!;
    const pulled = view.drawn().right;
    expect(pulled).toBeGreaterThan(160);
    // How it is drawn at each change to it from here until it is open and Base UI's opening is over.
    const looks: Array<{ right: number; opacity: string }> = [];
    const watching = new MutationObserver(() =>
      looks.push({
        right: sheet.getBoundingClientRect().right,
        opacity: getComputedStyle(sheet).opacity,
      }),
    );
    watching.observe(sheet, { attributes: true });
    onTestFinished(() => watching.disconnect());
    await hand.lift(at(300));
    await vi.waitFor(() =>
      expect(sheet.matches("[data-open]:not([data-starting-style])")).toBe(true),
    );
    expect(looks.length).toBeGreaterThan(1);
    expect(Math.min(...looks.map((look) => look.right))).toBeGreaterThanOrEqual(pulled);
    // Nor clear, as Base UI's own opening starts: the glide has ended, the sheet is still landing.
    expect(new Set(looks.map((look) => look.opacity))).toEqual(new Set(["1"]));
    expect(view.said()).toEqual(["open left", "opened left"]);
  },
);

it("let go short before the sheet is drawn, it is closed, and opens by its button as ever", async () => {
  await using view = await openPage({ drawsLate: true });
  await view.move("chat", 90, 0, { stepMs: 40 });
  await vi.waitFor(() => expect(view.said()).toEqual(["open left", "close left"]));
  await view.press("draw");
  await view.press("open-left");
  await view.expectOpen();
  expect(view.said()).toEqual(["open left", "close left", "open left"]);
});

it.each([
  ["another after it", true],
  ["nothing after it", false],
])(
  "on an iPad with a mouse a sheet that stays open has the focus on its first control, with %s",
  async (_, hasSecond) => {
    using _mouse = emulateIpadMouse();
    const content = (
      <>
        <button type="button" className="hidden">
          Unseen
        </button>
        <button type="button" className="invisible">
          Invisible
        </button>
        <div tabIndex={-1}>By script alone</div>
        <button type="button" disabled>
          Dead
        </button>
        <button type="button" data-testid="first">
          First
        </button>
        {hasSecond && <button type="button">Second</button>}
      </>
    );
    await using view = await openPage({ content });
    await view.move("chat", 240, 0, { stepMs: 8 });
    await view.expectOpen();
    const first = view.popup()!.querySelector('[data-testid="first"]');
    await vi.waitFor(() => expect(document.activeElement).toBe(first));
  },
);

it("on an iPad with a mouse a sheet with nothing to press takes the focus itself", async () => {
  using _mouse = emulateIpadMouse();
  await using view = await openPage();
  await view.move("chat", 240, 0, { stepMs: 8 });
  await view.expectOpen();
  await vi.waitFor(() => expect(document.activeElement).toBe(view.popup()));
});

it("on a phone a sheet takes the focus itself, once it stays open, and not its text field", async () => {
  await using view = await openPage({ content: <input aria-label="Search" /> });
  const message = view.part("message");
  message.focus();
  await view.move("chat", 90, 0, { stepMs: 40 });
  await vi.waitFor(() => expect(view.said()).toEqual(["open left", "close left"]));
  await vi.waitFor(() => expect(view.shown()).toEqual([]));
  expect(document.activeElement).toBe(message);
  await view.move("chat", 240, 0, { stepMs: 8 });
  await view.expectOpen();
  await vi.waitFor(() => expect(document.activeElement).toBe(view.popup()));
});

// With no finger on its button first (a shortcut, an agent), the press takes `inert` off itself.
it("on a phone a sheet opened with no finger on its button has the focus before Base UI has opened it", async () => {
  await using view = await openPage({ keepMounted: true });
  const sheet = document.querySelector<HTMLElement>('[data-slot="sheet-popup"]')!;
  const wasOpen: boolean[] = [];
  sheet.addEventListener("focusin", () => wasOpen.push(sheet.hasAttribute("data-open")));
  await view.press("open-left");
  await view.expectOpen();
  expect(document.activeElement).toBe(sheet);
  expect(wasOpen[0]).toBe(false);
});

it("a sheet closed as soon as the finger has left it open takes no focus on its way out", async () => {
  await using view = await openPage({ keepMounted: true, closesAtOnce: true });
  view.part("message").focus();
  const focused = vi.fn<(event: FocusEvent) => void>();
  document.addEventListener("focusin", focused);
  onTestFinished(() => document.removeEventListener("focusin", focused));
  await view.move("chat", 240, 0, { stepMs: 8 });
  await vi.waitFor(() => expect(view.said()).toEqual(["open left", "opened left", "close left"]));
  await vi.waitFor(() => expect(view.shown()).toEqual([]));
  expect(focused).not.toHaveBeenCalled();
});

it("a sheet taken away under the finger is undone at the lift, however far the finger went", async () => {
  await using view = await openPage();
  await view.move("chat", 300, 0, {
    during: async () => {
      await vi.waitFor(() => expect(view.popup()).toBeDefined());
      await view.press("undraw");
    },
  });
  await vi.waitFor(() => expect(view.said()).toEqual(["open left", "close left"]));
});

it("a sheet that is open in another's place by the lift stays open", async () => {
  await using view = await openPage();
  await view.move("chat", 90, 0, {
    stepMs: 40,
    during: async () => {
      await vi.waitFor(() => expect(view.popup()).toBeDefined());
      await view.press("leave");
    },
  });
  await view.expectOpen();
  expect(view.said()).toEqual(["open left", "close left"]);
});

it.each([
  ["side by side", 100],
  ["apart", -80],
])("two fingers open nothing (%s)", async (_, dx) => {
  await using view = await openPage();
  await using fingers = fingersDown();
  const first = (part: number) => ({ id: 0, x: 250 + 100 * part, y: 500 });
  const second = (part: number) => ({ id: 1, x: 120 + dx * part, y: 510 });
  await fingers.put(first(0));
  await fingers.put(second(0));
  for (let part = 0.1; part <= 1; part += 0.1) await fingers.move(first(part), second(part));
  await fingers.lift(first(1));
  await fingers.lift(second(1));
  view.expectUntouched();
});

it("two fingers open nothing, the second on a toast, whose press the page does not hear", async () => {
  await using view = await openPage();
  await using fingers = fingersDown();
  const toast = document.createElement("div");
  using shownToast = new DisposableStack();
  shownToast.defer(() => toast.remove());
  toast.style.cssText = "position: fixed; inset: 0 0 auto auto; width: 150px; height: 80px";
  document.body.append(toast);
  const first = (x: number) => ({ id: 0, x, y: 500 });
  const second = { id: 1, x: 340, y: 40 };
  await fingers.put(first(60));
  await fingers.put(second);
  for (let x = 80; x <= 300; x += 20) await fingers.move(first(x), second);
  await fingers.lift(first(300));
  await fingers.lift(second);
  view.expectUntouched();
});

it("a second finger's tap beside a resting one leaves the first its scroll", async () => {
  await using view = await openPage();
  await using fingers = fingersDown();
  const chat = view.part("chat");
  chat.scrollTop = 500;
  const first = (y: number) => ({ id: 0, x: 300, y });
  const second = { id: 1, x: 120, y: 600 };
  await fingers.put(first(600));
  await fingers.put(second);
  await fingers.lift(second);
  for (let y = 580; y >= 400; y -= 20) await fingers.move(first(y));
  await fingers.lift(first(400));
  await vi.waitFor(() => expect(chat.scrollTop).toBeGreaterThan(540));
  view.expectUntouched();
});

it("the sheet stays with the finger that pulls it, whatever a second one does", async () => {
  // Not drawn yet, so the second finger lands on the page too and not on the sheet's backdrop.
  await using view = await openPage({ drawsLate: true });
  await using fingers = fingersDown();
  const first = (x: number) => ({ id: 0, x, y: 500 });
  const second = (x: number) => ({ id: 1, x, y: 620 });
  await fingers.put(first(60));
  for (let x = 80; x <= 160; x += 20) await fingers.move(first(x));
  await fingers.put(second(300));
  for (let x = 280; x >= 200; x -= 20) await fingers.move(first(160), second(x));
  await fingers.lift(second(200));
  expect(view.said()).toEqual(["open left"]);
  for (let x = 180; x <= 380; x += 20) await fingers.move(first(x));
  await fingers.lift(first(380));
  expect(view.said()).toEqual(["open left", "opened left"]);
});

it("springs back when the system takes the finger over", async () => {
  await using view = await openPage();
  await view.move("chat", -240, 0, { stepMs: 8, end: "touchCancel" });
  await vi.waitFor(() => expect(view.said()).toEqual(["open right", "close right"]));
  await vi.waitFor(() => expect(view.popup()).toBeUndefined());
});

it("a finger on a zoomed page moves the page about", async () => {
  await using view = await openPage();
  // The browser zooms its whole page, and tells only that page so; the tests run in a frame of it.
  using _zoomed = alsoAtTestEnd(
    vi.spyOn(window.visualViewport!, "scale", "get").mockReturnValue(1.5),
  );
  await view.move("chat", 240, 0, { stepMs: 8 });
  view.expectUntouched();
});

it("a swipe on the page's own ground holds the browser off too", async () => {
  await using view = await openPage();
  view.part("chat").parentElement!.style.paddingTop = "400px";
  const cancelled = vi.fn();
  using listening = new DisposableStack();
  const onCancel = ({ isTrusted }: PointerEvent) => void (isTrusted && cancelled());
  window.addEventListener("pointercancel", onCancel, { capture: true });
  listening.defer(() => window.removeEventListener("pointercancel", onCancel, { capture: true }));
  await swipe({ x: 60, y: 200 }, { x: 300, y: 200 }, { stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
  expect(cancelled, "the browser took the finger for a scroll").not.toHaveBeenCalled();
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

it.each([
  ["a scroll", false],
  // Chrome lets no page have the later moves of a finger whose first ones nobody stopped.
  ["a drag of its own", true],
])("%s that turns sideways opens nothing", async (_, isDrag) => {
  await using view = await openPage();
  await using fingers = fingersDown();
  const chat = view.part("chat");
  if (isDrag) chat.addEventListener("touchmove", (move) => move.preventDefault());
  const from = chat.getBoundingClientRect().bottom - 20;
  const at = (x: number, y: number) => ({ id: 0, x, y });
  await fingers.put(at(60, from));
  for (let up = 20; up <= 80; up += 20) await fingers.move(at(60, from - up));
  for (let x = 80; x <= 360; x += 20) await fingers.move(at(x, from - 80));
  await fingers.lift(at(360, from - 80));
  if (!isDrag) await vi.waitFor(() => expect(chat.scrollTop).toBeGreaterThan(40));
  view.expectUntouched();
});

it("a swipe may start on a button, which is then not pressed", async () => {
  await using view = await openPage();
  await view.move("button", 200, 0, { stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
  expect(view.presses.onCancel).toHaveBeenCalledOnce();
  expect(view.presses.onPress).not.toHaveBeenCalled();
});

it.each([
  ["a short code block", "short"],
  ["a title cut off at the screen's end", "title"],
])("%s lets the swipe through", async (_, id) => {
  await using view = await openPage();
  await view.move(id, -200, 0, { stepMs: 40 });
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

it.each([
  ["a drawing", '<svg class="h-full w-full touch-none"></svg>'],
  ["a slider of our own", '<div role="slider" class="h-full w-full"></div>'],
])("%s that takes a sideways finger keeps it", async (_, html) => {
  await using view = await openPage();
  view.part("short").innerHTML = html;
  await view.move("short", 200, 0, { stepMs: 8 });
  view.expectUntouched();
});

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

it.each(["<input>", "<textarea></textarea>"])("so does a field (%s)", async (html) => {
  await using view = await openPage();
  const short = view.part("short");
  short.innerHTML = html;
  const field = short.querySelector<HTMLElement>("input, textarea")!;
  field.className = "h-full w-full";
  field.focus();
  await view.move("short", 200, 0, { stepMs: 8 });
  view.expectUntouched();
  field.blur();
  await view.move("short", 200, 0, { stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
});

it.each(["menu", "dialog", "alertdialog", "listbox"])(
  "nothing opens under an open %s",
  async (role) => {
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
  },
);

it.each(["dialog", "alertdialog"])("a toast is no layer over the page (%s)", async (role) => {
  await using view = await openPage();
  const toast = document.createElement("div");
  using shownToast = new DisposableStack();
  shownToast.defer(() => toast.remove());
  // As Base UI draws one.
  toast.role = role;
  toast.ariaModal = "false";
  toast.textContent = "Saved";
  document.body.append(toast);
  await view.move("chat", 200, 0, { stepMs: 8 });
  expect(view.said()).toEqual(["open left", "opened left"]);
});

it("the touch that closes a menu opens nothing", async () => {
  await using view = await openPage();
  const menu = document.createElement("div");
  menu.role = "menu";
  menu.textContent = "Open";
  document.body.append(menu);
  view.part("chat").addEventListener("pointerdown", () => menu.remove(), { once: true });
  await view.move("chat", 200, 0, { stepMs: 8 });
  expect(menu.isConnected).toBe(false);
  view.expectUntouched();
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

/**
 * Touch events by hand. CDP has no pen on a touch screen (Chrome sends its touch
 * events beside its pointer events) and sends no first move under 15 px.
 */
async function byHand(
  target: Element,
  path: ReadonlyArray<readonly [x: number, y: number]>,
  { pointerType = "touch", cancelable = true } = {},
) {
  const common = { bubbles: true, cancelable, composed: true };
  const send = (type: string, [clientX, clientY]: readonly [number, number]) =>
    act(() => {
      const touch = new Touch({ identifier: 7, target, clientX, clientY });
      const touches = type === "touchend" ? [] : [touch];
      target.dispatchEvent(new TouchEvent(type, { ...common, touches, changedTouches: [touch] }));
    });
  const at = { clientX: path[0]![0], clientY: path[0]![1], pointerId: 7, isPrimary: true };
  target.dispatchEvent(new PointerEvent("pointerdown", { ...common, ...at, pointerType }));
  await send("touchstart", path[0]!);
  for (const point of path.slice(1)) await send("touchmove", point);
  await send("touchend", path.at(-1)!);
}
const ACROSS = Array.from({ length: 13 }, (_, step) => [100 + 20 * step, 40] as const);

// When a scroll that runs already takes the moves is the browser's to say.
it.each([
  ["a finger opens it", {}, ["open left", "opened left"]],
  ["a pen does not", { pointerType: "pen" }, []],
  ["nor does a finger that scrolls already", { cancelable: false }, []],
])("%s", async (_, how, said) => {
  await using view = await openPage();
  await byHand(view.part("words"), ACROSS, how);
  expect(view.said()).toEqual(said);
});

it("a finger that starts a scroll with 3 px sideways opens nothing", async () => {
  await using view = await openPage();
  const up = Array.from({ length: 6 }, (_, step) => [103, 380 - 20 * step] as const);
  await byHand(view.part("words"), [[100, 400], [103, 400], ...up]);
  view.expectUntouched();
});

it.each([true, false])(
  "closes, and opens again as soon as it is gone (kept mounted: %s)",
  async (kept) => {
    await using view = await openPage({ keepMounted: kept });
    await view.move("chat", 240, 0, { stepMs: 8 });
    await vi.waitFor(() => expect(view.popup()!.getAnimations()).toHaveLength(0));
    await swipe({ x: 280, y: 500 }, { x: 40, y: 500 }, { stepMs: 8 });
    // While it slides out it still covers the page, and its owner hears once it is out.
    await vi.waitFor(() => expect(view.shown()).toEqual([]));
    await vi.waitFor(() => expect(view.said()).toContain("close left"));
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
  // Its glide is a script's animation, which sends no `transitionrun`.
  ["reduced motion and a sheet drawn ahead", { keepMounted: true }, true],
  ["panel animations off", { durationMs: 0 }, false],
] as const)("with %s it follows the finger", async (_, options, reduced) => {
  await using motion = undoneByTestEnd();
  if (reduced) await reduceMotion();
  await using view = await openPage(options);
  const moving = sheetMotion();
  const started = vi.fn();
  document.addEventListener("transitionrun", started);
  motion.defer(() => document.removeEventListener("transitionrun", started));
  await view.move("chat", 200, 0, {
    stepMs: 40,
    during: () => vi.waitFor(() => expect(view.drawn().right).toBeGreaterThan(150)),
  });
  await vi.waitFor(() => expect(view.popup()!.getAnimations()).toHaveLength(0));
  expect(view.drawn().left).toBe(0);
  await vi.waitFor(() => expect(view.said()).toContain("opened left"));
  if (!reduced) return;
  expect(started).not.toHaveBeenCalled();
  expect(moving.started()).toEqual([]);
});

it("with reduced motion a sheet drawn ahead opens by its button and closes by a swipe with no animation", async () => {
  await reduceMotion();
  await using view = await openPage({ keepMounted: true });
  const moving = sheetMotion();
  await view.press("open-left");
  await view.expectOpen();
  await swipe({ x: 280, y: 500 }, { x: 40, y: 500 }, { stepMs: 8 });
  await vi.waitFor(() => expect(view.shown()).toEqual([]));
  await vi.waitFor(() => expect(view.said()).toEqual(["open left", "close left"]));
  expect(moving.started()).toEqual([]);
});

// The threads' sheet is given no length where "Panel animations" is on (sidebar.tsx).
it('a sheet given no length of its own glides for the length of "Panel animations"', async () => {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, panelAnimationDurationMs: 200 });
  onTestFinished(() => __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS));
  await using view = await openPage({ keepMounted: true });
  const moving = sheetMotion();
  await view.press("open-left");
  await view.expectOpen();
  await swipe({ x: 280, y: 500 }, { x: 40, y: 500 }, { stepMs: 100 });
  await vi.waitFor(() => expect(view.shown()).toEqual([]));
  // In, by its button; out, by a slow finger, which hurries nothing.
  expect(moving.glides().map((glide) => glide.effect!.getTiming().duration)).toEqual([200, 200]);
  // Reachable while it was open, by a press that took `inert` off itself; closed, out of reach again.
  for (const sheet of document.querySelectorAll<HTMLElement>('[data-slot="sheet-popup"]')) {
    expect(sheet.inert).toBe(true);
  }
});

// The owner's opening is the page's heaviest moment: the glide's first frame is out before it.
it("let go of open, a sheet drawn ahead glides a frame before its owner opens it", async () => {
  await using view = await openPage({ keepMounted: true });
  const moving = sheetMotion();
  view.hears((event, side) => moving.note(`${event} ${side}`));
  await view.move("chat", 250, 0, { stepMs: 8 });
  await view.expectOpen();
  expect(view.said()).toEqual(["open left", "opened left"]);
  expect(moving.frameOutBefore("open left")).toBe(true);
});

// What the owner felt as smooth: the sheet goes on at the speed it was let go of.
it("let go of open fast, a sheet drawn ahead is there sooner than let go of slowly, each from where the finger left it", async () => {
  const moving = sheetMotion();
  const letGo = async (step: number, restsMs = 0) => {
    await using view = await openPage({ keepMounted: true, durationMs: 2000 });
    const y = view.part("chat").getBoundingClientRect().bottom - 60;
    await using hand = fingersDown();
    const at = (x: number) => ({ id: 0, x, y });
    await hand.put(at(60));
    // A step is 16 ms on the finger's own clock, whatever the machine does meanwhile.
    for (let x = 60 + step; x <= 300; x += step) await hand.move(at(x));
    await vi.waitFor(() => expect(view.popup()).toBeDefined());
    const left = view.drawn().left;
    // In the lift's own turn, after the sheet's listener: where the glide starts, and the frame that is on.
    const lifted = { startTime: undefined as Animation["startTime"] | undefined, frame: 0 };
    const onLift = () => {
      lifted.startTime = moving.glides().at(-1)?.startTime;
      lifted.frame = Number(document.timeline.currentTime);
    };
    document.addEventListener("touchend", onLift, { once: true });
    hand.rest(restsMs);
    await hand.lift(at(300));
    const running = moving.glides().at(-1)!;
    const glide = running.effect;
    if (!(glide instanceof KeyframeEffect)) throw new Error("The glide has no keyframes.");
    running.finish();
    await view.expectOpen();
    await vi.waitFor(() => expect(view.said()).toEqual(["open left", "opened left"]));
    const [from, to] = glide
      .getKeyframes()
      .map((frame) => new DOMMatrix(String(frame.transform)).e);
    return { left, from, to, duration: Number(glide.getTiming().duration), lifted };
  };
  const slow = await letGo(12);
  const fast = await letGo(40);
  // 56 ms after its last move: the three moves before are still within the 100 ms the speed is taken over.
  const stopped = await letGo(40, 40);
  for (const pull of [slow, fast, stopped]) {
    expect(pull.from).toBeCloseTo(pull.left, 0);
    expect(pull.to).toBe(0);
  }
  expect(slow.duration).toBeLessThan(2000);
  expect(fast.duration).toBeLessThan(slow.duration / 2);
  // Thrown as hard as this, it is still not there sooner than Spark's shortest.
  expect(fast.duration).toBe(150);
  // A finger that stopped before it lifted throws nothing: the whole length, from the next frame.
  expect(stopped.duration).toBe(2000);
  expect(stopped.lifted.startTime).toBeNull();
  // A moving finger's glide is set on its way at the lift, from the frame its last place is drawn
  // in: left to the browser, it would start a frame late, and the sheet stand still for one.
  for (const { lifted } of [slow, fast]) {
    // The browser hands both back rounded: 128664.29399999998 for 128664.294.
    expect(Number(lifted.startTime)).toBeGreaterThanOrEqual(lifted.frame - 0.01);
    expect(Number(lifted.startTime)).toBeLessThanOrEqual(lifted.frame + 1000 / 60 + 0.01);
  }
});

it("a sheet drawn ahead that the finger brings back to where it was is at rest at the lift, with no glide", async () => {
  await using view = await openPage({ keepMounted: true });
  const y = view.part("chat").getBoundingClientRect().bottom - 60;
  await using hand = fingersDown();
  const at = (x: number) => ({ id: 0, x, y });
  const moving = sheetMotion();
  await hand.put(at(60));
  for (let x = 72; x <= 132; x += 12) await hand.move(at(x));
  await vi.waitFor(() => expect(view.popup()).toBeDefined());
  const sheet = view.popup()!;
  for (let x = 120; x >= 48; x -= 12) await hand.move(at(x));
  await vi.waitFor(() => expect(isSheetClosed(sheet)).toBe(true));
  await hand.lift(at(48));
  expect(sheet.inert).toBe(true);
  expect(moving.started()).toEqual([]);
  // What it holds is left out a frame later (`restKept`).
  await vi.waitFor(() => expect(sheet.hasAttribute("data-kept-awake")).toBe(false));
  view.expectUntouched();
});

// Left out in the turn that made it `inert`, all it holds was styled as that only at the waking.
it.each(["a swipe has closed", "a finger has left on its button without pressing"])(
  "a finger taking a sheet that %s styles the sheet, not the hundreds of things in it",
  async (rested) => {
    await using view = await openPage({
      keepMounted: true,
      content: Array.from({ length: 300 }, (_, row) => <i key={row}>{row}</i>),
    });
    const sheet = document.querySelector<HTMLElement>('[data-slot="sheet-popup"]')!;
    await using hand = fingersDown();
    if (rested === "a swipe has closed") {
      await view.press("open-left");
      await view.expectOpen();
      await swipe({ x: 280, y: 500 }, { x: 40, y: 500 }, { stepMs: 8 });
    } else {
      const box = view.part("open-left").getBoundingClientRect();
      const on = (dy: number) => ({ id: 0, x: box.left + box.width / 2, y: box.top + 4 - dy });
      await hand.put(on(0));
      await vi.waitFor(() => expect(sheet.inert).toBe(false));
      for (const dy of [20, 40, 60]) await hand.move(on(dy));
      await hand.lift(on(60));
    }
    await vi.waitFor(() => expect(sheet.hasAttribute("data-kept-awake")).toBe(false));
    expect(getComputedStyle(sheet).contentVisibility).toBe("hidden");
    expect(sheet.inert).toBe(true);
    const at = (x: number) => ({ id: 0, x, y: 500 });
    const counts = await restyled(async () => {
      await hand.put(at(60));
      for (const x of [90, 120, 150, 180]) await hand.move(at(x));
      await vi.waitFor(() => expect(view.popup()).toBe(sheet));
    });
    expect(sheet.hasAttribute("data-kept-awake")).toBe(true);
    expect(Math.max(0, ...counts), "elements restyled at once").toBeLessThan(20);
  },
);

// Its leaving-out waits a frame (`restKept`): a finger back on the button before then has a sheet that stays.
it("a sheet woken again in the frame it came to rest in is not left out under the finger", async () => {
  await using view = await openPage({ keepMounted: true });
  const sheet = document.querySelector<HTMLElement>('[data-slot="sheet-popup"]')!;
  const button = view.part("open-left");
  const box = button.getBoundingClientRect();
  const on = (dy: number) => ({ id: 0, x: box.left + box.width / 2, y: box.top + 4 - dy });
  const touch = (type: string) =>
    button.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "touch" }));
  await using hand = fingersDown();
  await hand.put(on(0));
  await vi.waitFor(() => expect(sheet.inert).toBe(false));
  // At rest it is `inert` again: in that turn, before a frame is out, the button is touched again.
  let isBack = false;
  const rested = new MutationObserver(() => {
    if (!sheet.inert) return;
    rested.disconnect();
    touch("pointerdown");
    isBack = true;
  });
  rested.observe(sheet, { attributes: true, attributeFilter: ["inert"] });
  onTestFinished(() => rested.disconnect());
  for (const dy of [20, 40, 60]) await hand.move(on(dy));
  await hand.lift(on(60));
  await vi.waitFor(() => expect(isBack).toBe(true));
  const frames = eachFrame(() => getComputedStyle(sheet).contentVisibility);
  await vi.waitFor(() => expect(frames.seen.length).toBeGreaterThan(3));
  frames.stop();
  expect(new Set(frames.seen)).toEqual(new Set(["visible"]));
  expect(sheet.inert).toBe(false);
  // Let go of without a press: at rest, and left out.
  touch("pointerup");
  await vi.waitFor(() => expect(getComputedStyle(sheet).contentVisibility).toBe("hidden"));
  expect(sheet.inert).toBe(true);
  view.expectUntouched();
});

// The leaving-out is the sheet's own: one that leaves the page at rest, and the next on its side, within a frame.
it("a sheet at rest and the one that takes its side in that frame are both left out", async () => {
  const [gone, next] = [document.createElement("div"), document.createElement("div")];
  for (const sheet of [gone, next]) sheet.setAttribute("data-kept-awake", "");
  const leave = followPull(gone, "left", true);
  restKept("left");
  leave();
  onTestFinished(followPull(next, "left", true));
  const frames = eachFrame(() =>
    [gone, next].map((sheet) => sheet.hasAttribute("data-kept-awake")),
  );
  await vi.waitFor(() => expect(frames.seen.length).toBeGreaterThan(3));
  frames.stop();
  expect(frames.seen.at(-1)).toEqual([false, false]);
});

// What a press draws came before its glide's first frame. The finger is on the button a while first.
it("a finger on the sheet's own button draws the sheet before the press, and one that goes without pressing leaves it closed and out of reach", async () => {
  await using view = await openPage({
    keepMounted: true,
    content: Array.from({ length: 300 }, (_, row) => <i key={row}>{row}</i>),
  });
  const sheet = document.querySelector<HTMLElement>('[data-slot="sheet-popup"]')!;
  const box = view.part("open-left").getBoundingClientRect();
  const at = (dy = 0) => ({ id: 0, x: box.left + box.width / 2, y: box.top + box.height / 2 - dy });
  await using hand = fingersDown();
  await hand.put(at());
  await vi.waitFor(() => expect(sheet.hasAttribute("data-kept-awake")).toBe(true));
  expect(sheet.inert).toBe(false);
  expect(isOnScreen(sheet)).toBe(false);
  // Off the button, and lifted: no press.
  for (const dy of [20, 40, 60]) await hand.move(at(dy));
  await hand.lift(at(60));
  await vi.waitFor(() => expect(sheet.hasAttribute("data-kept-awake")).toBe(false));
  expect(sheet.inert).toBe(true);
  view.expectUntouched();
  // Pressed: nothing of what the sheet holds is left to draw as it glides in.
  await hand.put(at());
  await vi.waitFor(() => expect(sheet.hasAttribute("data-kept-awake")).toBe(true));
  const counts = await restyled(async () => {
    await hand.lift(at());
    await view.expectOpen();
  });
  expect(view.said()).toEqual(["open left"]);
  expect(Math.max(0, ...counts), "elements restyled at once").toBeLessThan(20);
});

it("a swipe that starts on the sheet's own button keeps the sheet drawn under the finger", async () => {
  await using view = await openPage({ keepMounted: true });
  const sheet = document.querySelector<HTMLElement>('[data-slot="sheet-popup"]')!;
  // Let go short, it springs back: closed, and out of reach again.
  await view.move("open-left", 90, 0, { stepMs: 40 });
  await vi.waitFor(() => expect(sheet.hasAttribute("data-kept-awake")).toBe(false));
  expect(sheet.inert).toBe(true);
  view.expectUntouched();
  await view.move("open-left", 250, 0, {
    stepMs: 40,
    during: async () => {
      await vi.waitFor(() => expect(view.drawn().right).toBeGreaterThan(150));
      expect(sheet.hasAttribute("data-kept-awake")).toBe(true);
    },
  });
  await view.expectOpen();
  expect(view.said()).toEqual(["open left", "opened left"]);
});

// Its button, a shortcut or an agent may open the sheet a finger is pulling: that glide has it.
it.each([
  ["moves on and lifts", true],
  ["lifts", false],
] as const)(
  "a sheet drawn ahead that its button opens under the finger stays open as that finger %s",
  async (_, movesOn) => {
    await using view = await openPage({ keepMounted: true, durationMs: 5000 });
    const y = view.part("chat").getBoundingClientRect().bottom - 60;
    await using hand = fingersDown();
    const at = (x: number) => ({ id: 0, x, y });
    await hand.put(at(60));
    for (let x = 72; x <= 132; x += 12) await hand.move(at(x));
    await vi.waitFor(() => expect(view.popup()).toBeDefined());
    const sheet = view.popup()!;
    const moving = sheetMotion();
    await view.press("open-left");
    const pulled = sheet.style.getPropertyValue("--kept-pull");
    if (movesOn) await hand.move(at(160));
    expect(sheet.style.getPropertyValue("--kept-pull")).toBe(pulled);
    // Short of the middle, and slowly: let go of like this, a sheet no button opened springs back.
    await hand.lift(at(160));
    const [glide, ...others] = moving.glides();
    expect(others).toEqual([]);
    glide!.finish();
    await view.expectOpen();
    expect(view.said()).toEqual(["open left"]);
  },
);

// The owner's opening waits a frame for the glide: by then the sheet may be another thread's.
it("a sheet drawn ahead that is another's a moment after it was let go of open is closed and at rest at once", async () => {
  await using view = await openPage({ keepMounted: true, durationMs: 5000 });
  const sheet = document.querySelector<HTMLElement>('[data-slot="sheet-popup"]')!;
  // In the lift's own turn, before the frame the opening waits for.
  document.addEventListener("touchend", () => void view.press("hand-over"), { once: true });
  await view.move("chat", 250, 0, { stepMs: 8 });
  await vi.waitFor(() => expect(sheet.getAnimations()).toEqual([]));
  expect(isSheetClosed(sheet)).toBe(true);
  expect(sheet.inert).toBe(true);
  // What it holds is left out a frame later (`restKept`).
  await vi.waitFor(() => expect(sheet.hasAttribute("data-kept-awake")).toBe(false));
  view.expectUntouched();
});
