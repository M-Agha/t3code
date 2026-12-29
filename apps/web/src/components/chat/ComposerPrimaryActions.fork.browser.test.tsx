// Fork (FORK.md, "Tundra on the phone"): a long press on Send does the opposite of the default, with
// a finger's own events (CDP), so the browser's long press, its menu and its click take part.
import type { ComponentProps } from "react";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render, stubGlobal } from "../../../test/render";
import { emulateDevice, PHONE, swipe } from "../../../test/touchDevice";
import { isMacPlatform } from "~/lib/utils";
import appCss from "../../index.css?inline";
import { ComposerPrimaryActions } from "./ComposerPrimaryActions";

type Props = ComponentProps<typeof ComposerPrimaryActions>;

const centre = (element: Element) => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};
/** A finger down on `at`, moved to `to`, then `during` with the clock stopped, then the lift. */
async function press(
  at: { readonly x: number; readonly y: number },
  during: () => void | Promise<void>,
  {
    to,
    end = "touchEnd",
  }: { readonly to?: typeof at; readonly end?: "touchEnd" | "touchCancel" } = {},
) {
  using _timers = fakeTimers();
  let failure: unknown = null;
  await swipe(at, to ?? at, {
    steps: to ? 12 : 0,
    end,
    // It lifts even when an assertion fails, or the next test inherits the finger.
    during: async () => {
      try {
        await during();
      } catch (error) {
        failure = error;
      }
    },
  });
  if (failure !== null) throw failure;
}
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

/** The footer's Send on a phone, over a running turn unless told otherwise. */
async function openSend(overrides: Partial<Props> = {}) {
  const stack = new AsyncDisposableStack();
  // Also when a wait in here fails or the case ends by its limit.
  onTestFinished(() => stack.disposeAsync());
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  stack.use(await emulateDevice(PHONE));
  const vibrate = vi.spyOn(navigator, "vibrate").mockReturnValue(true);
  stack.defer(() => vibrate.mockRestore());
  // What each send asked for: the default, or with the desktop's modifier.
  const sends: Array<"default" | "alternate"> = [];
  const onResume = vi.fn();
  const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  const onPlainClick = vi.fn();
  const form = (props: Partial<Props>) => (
    <form className="flex justify-center p-20" onSubmit={onSubmit}>
      <input aria-label="Message" />
      <div data-testid="beside" className="size-12" onPointerDown={(e) => e.preventDefault()} />
      <button type="button" className="fixed start-20 bottom-40 size-9" onClick={onPlainClick}>
        Plain
      </button>
      <ComposerPrimaryActions
        compact
        canOperateThread
        pendingAction={null}
        isRunning
        canInterrupt
        isSendBusy={false}
        sendDisabledReason={null}
        isEnvironmentUnavailable={false}
        isPreparingWorktree={false}
        hasSendableContent
        preserveComposerFocusOnPointerDown
        onPreviousPendingQuestion={() => {}}
        onInterrupt={() => {}}
        onResume={onResume}
        onSubmitMessage={(event) => {
          event.preventDefault();
          const modifier = isMacPlatform(navigator.platform) ? event.metaKey : event.ctrlKey;
          sends.push(modifier ? "alternate" : "default");
        }}
        {...props}
      />
    </form>
  );
  const screen = stack.use(await render(form(overrides)));
  const send = (name: string) => screen.getByRole("button", { name, exact: true });
  /** A tap beside Send has been heard, so a click the browser owed for the lift before it has too. */
  const settle = async () => {
    const beside = screen.getByTestId("beside").element();
    const heard = new Promise((resolve) =>
      beside.addEventListener("click", resolve, { once: true }),
    );
    await swipe(centre(beside), centre(beside), { steps: 0 });
    await heard;
  };
  /** What Send says now, with no wait: the clock is stopped while a finger is down. */
  const label = () => document.querySelector('button[type="submit"]')?.getAttribute("aria-label");
  return {
    send,
    sends,
    settle,
    label,
    vibrate,
    onResume,
    onSubmit,
    onPlainClick,
    plain: screen.getByRole("button", { name: "Plain" }),
    update: (props: Partial<Props>) => screen.rerender(form({ ...overrides, ...props })),
    message: screen.getByRole("textbox", { name: "Message" }),
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

it.each([
  ["steer", "Steer message", "Queue message"],
  ["queue", "Queue message", "Steer message"],
] as const)(
  "with %s as the default, a held Send shows the other action and does it once, on release",
  async (followUpBehavior, byDefault, held) => {
    await using view = await openSend({ followUpBehavior });
    await userEvent.click(view.message);
    await press(centre(view.send(byDefault).element()), async () => {
      await wait(499);
      expect(view.label()).toBe(byDefault);
      await wait(1);
      expect(view.label()).toBe(held);
      expect(view.vibrate).toHaveBeenCalledTimes(1);
      await wait(2_000);
      expect(view.sends).toEqual([]);
      const button = view.send(held).element();
      expect(getComputedStyle(button).userSelect).toBe("none");
      // Android's long press asks for its menu with this event.
      const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      button.dispatchEvent(menu);
      expect(menu.defaultPrevented).toBe(true);
    });
    await expect.element(view.send(byDefault)).toBeVisible();
    await view.settle();
    expect(view.sends).toEqual(["alternate"]);
    expect(view.onSubmit).not.toHaveBeenCalled();
    await expect.element(view.message).toHaveFocus();
  },
);

it("a short tap on Send is the default send, and shows nothing else", async () => {
  await using view = await openSend();
  await userEvent.click(view.message);
  await press(centre(view.send("Steer message").element()), () => wait(499));
  await view.settle();
  expect(view.sends).toEqual(["default"]);
  await expect.element(view.send("Steer message")).toBeVisible();
  expect(view.vibrate).not.toHaveBeenCalled();
  await expect.element(view.message).toHaveFocus();
});

it("a second finger on a held Send does not send again", async () => {
  await using view = await openSend();
  await press(centre(view.send("Steer message").element()), async () => {
    const init = { bubbles: true, pointerType: "touch", isPrimary: false, pointerId: 99 };
    view.send("Steer message").element().dispatchEvent(new PointerEvent("pointerdown", init));
    await wait(700);
  });
  await view.settle();
  expect(view.sends).toEqual(["alternate"]);
});

it("a scroll that starts on Send sends nothing, with the finger still over it", async () => {
  await using view = await openSend();
  const form = view.message.element().closest("form")!;
  form.style.height = "300vh";
  form.parentElement!.style.cssText = "height: 400px; overflow-y: auto";
  const send = view.send("Steer message").element();
  const { x } = centre(send);
  const { top, bottom } = send.getBoundingClientRect();
  const scrolled = new Promise((resolve) =>
    send.addEventListener("pointercancel", resolve, { once: true }),
  );
  await press(
    { x, y: bottom - 2 },
    async () => {
      await scrolled;
      await wait(700);
      expect(view.label()).toBe("Steer message");
    },
    { to: { x, y: top + 4 } },
  );
  expect(view.sends).toEqual([]);
  expect(view.vibrate).not.toHaveBeenCalled();
});

/** A held finger's move, as the browser gives it to the button that has it captured. */
const move = (button: Element, clientX: number, clientY: number) =>
  act(
    () =>
      void button.dispatchEvent(
        new PointerEvent("pointermove", { pointerType: "touch", clientX, clientY }),
      ),
  );

it.each([
  ["left", -1, 0],
  ["right", 1, 0],
  ["up", 0, -1],
  ["down", 0, 1],
] as const)(
  "a finger that slides off a held Send to the %s sends nothing, though it comes back",
  async (_, x, y) => {
    await using view = await openSend();
    const send = view.send("Steer message").element();
    const at = centre(send);
    // Just past the edge, so each edge is held to its own place.
    const past = send.getBoundingClientRect().width / 2 + 1;
    await press(at, async () => {
      await wait(500);
      expect(view.label()).toBe("Queue message");
      await move(send, at.x + x * past, at.y + y * past);
      expect(view.label()).toBe("Steer message");
      await move(send, at.x, at.y);
      await wait(700);
      expect(view.label()).toBe("Steer message");
    });
    await view.settle();
    expect(view.sends).toEqual([]);
  },
);

it("a tap on Send right after a held send sends too", async () => {
  await using view = await openSend();
  const at = centre(view.send("Steer message").element());
  await press(at, () => wait(500));
  await view.settle();
  expect(view.sends).toEqual(["alternate"]);
  await press(at, () => wait(40));
  await view.settle();
  expect(view.sends).toEqual(["alternate", "default"]);
});

it("a tap on Send right after a finger slid off a held Send sends once", async () => {
  await using view = await openSend();
  const send = view.send("Steer message").element();
  const at = centre(send);
  await press(at, async () => {
    await wait(500);
    await move(send, at.x, at.y - 80);
  });
  await view.settle();
  expect(view.sends).toEqual([]);
  await press(at, () => wait(40));
  await view.settle();
  expect(view.sends).toEqual(["default"]);
});

it("a held finger that moves a little on Send still sends once", async () => {
  await using view = await openSend();
  const send = view.send("Steer message").element();
  const at = centre(send);
  await press(at, async () => {
    await wait(300);
    await move(send, at.x + 4, at.y - 3);
    await wait(200);
    await move(send, at.x - 5, at.y + 4);
    expect(view.label()).toBe("Queue message");
  });
  await view.settle();
  expect(view.sends).toEqual(["alternate"]);
});

// The plain button is the measure: how far a finger may drift and still tap is the browser's own.
// Chromium clicks after 14 px on GitHub's Linux and not on macOS. The two ends are fixed.
it.each([
  [2, 1],
  [5, null],
  [9, null],
  [14, null],
  [40, 0],
] as const)(
  "a tap at Send's edge that drifts %d px over it sends as often as a plain button clicks",
  async (drift, fixed) => {
    await using view = await openSend();
    const tap = async (button: Element, x: number, y: number) => {
      const { left, right, top, bottom } = button.getBoundingClientRect();
      const from = {
        x: x ? right - 1 : (left + right) / 2,
        y: y ? bottom - 1 : (top + bottom) / 2,
      };
      await press(from, () => wait(40), { to: { x: from.x + x * drift, y: from.y + y * drift } });
      await view.settle();
    };
    for (const [x, y] of [
      [1, 0],
      [0, 1],
    ] as const) {
      view.sends.length = 0;
      view.onPlainClick.mockClear();
      await tap(view.plain.element(), x, y);
      const clicks = view.onPlainClick.mock.calls.length;
      if (fixed !== null) expect(clicks).toBe(fixed);
      await tap(view.send("Steer message").element(), x, y);
      expect(view.sends).toEqual(Array.from({ length: clicks }, () => "default"));
    }
  },
);

it("the browser's own long press, before the limit, is the hold", async () => {
  await using view = await openSend();
  // Android decides after 400 ms, asks for its menu, and then gives no click at the lift.
  await press(centre(view.send("Steer message").element()), async () => {
    await wait(420);
    const button = view.send("Steer message").element();
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    await act(() => void button.dispatchEvent(menu));
    expect(menu.defaultPrevented).toBe(true);
    expect(view.label()).toBe("Queue message");
    await wait(30);
  });
  await view.settle();
  expect(view.sends).toEqual(["alternate"]);
  expect(view.vibrate).toHaveBeenCalledTimes(1);
});

it("a browser's long press after the finger slid off Send does nothing", async () => {
  await using view = await openSend();
  const send = view.send("Steer message").element();
  const at = centre(send);
  await press(at, async () => {
    await move(send, at.x, at.y - 80);
    await act(() => void send.dispatchEvent(new MouseEvent("contextmenu", { cancelable: true })));
    expect(view.label()).toBe("Steer message");
  });
  await view.settle();
  expect(view.vibrate).not.toHaveBeenCalled();
  expect(view.sends).not.toContain("alternate");
});

it("a Send held as the turn ends sends plainly", async () => {
  await using view = await openSend();
  await press(centre(view.send("Steer message").element()), async () => {
    await wait(500);
    expect(view.label()).toBe("Queue message");
    await view.update({ isRunning: false, canInterrupt: false });
    expect(view.label()).toBe("Submit message");
  });
  await view.settle();
  expect(view.sends).toEqual(["default"]);
});

it("a finger that slides off Send before the limit sends nothing", async () => {
  await using view = await openSend();
  const at = centre(view.send("Steer message").element());
  await press(at, () => wait(700), { to: { x: at.x, y: at.y - 80 } });
  await view.settle();
  expect(view.sends).toEqual([]);
  expect(view.vibrate).not.toHaveBeenCalled();
});

it("a finger the system takes from a held Send sends nothing, and the next tap sends", async () => {
  await using view = await openSend();
  const at = centre(view.send("Steer message").element());
  await press(at, () => wait(500), { end: "touchCancel" });
  await expect.element(view.send("Steer message")).toBeVisible();
  expect(view.sends).toEqual([]);
  await press(at, () => {});
  await view.settle();
  expect(view.sends).toEqual(["default"]);
});

it.each(
  (["steer", "queue"] as const).flatMap((followUpBehavior) =>
    (
      [
        ["nothing runs", { isRunning: false, canInterrupt: false }, "Submit message"],
        ["the turn takes no steering", { canSteer: false }, "Queue message"],
        ["a queued message is edited", { isEditingQueuedMessage: true }, "Update queued message"],
      ] as const
    ).map(([when, props, name]) => ({ when, props, name, followUpBehavior })),
  ),
)(
  "while $when, with $followUpBehavior as the default, a held Send is a plain Send",
  async ({ props, name, followUpBehavior }) => {
    await using view = await openSend({ ...props, followUpBehavior });
    await press(centre(view.send(name).element()), async () => {
      await wait(700);
      expect(view.label()).toBe(name);
    });
    await view.settle();
    // No modifier: over an edited queued message it would also steer the message into the turn.
    expect(view.sends).toEqual(["default"]);
    expect(view.vibrate).not.toHaveBeenCalled();
  },
);

it("a held Resume resumes the thread once", async () => {
  await using view = await openSend({
    isRunning: false,
    canInterrupt: false,
    hasSendableContent: false,
    canResume: true,
  });
  await press(centre(view.send("Resume thread").element()), () => wait(700));
  await view.settle();
  expect(view.onResume).toHaveBeenCalledTimes(1);
});

it.each([
  ["mouse", "mouse", window.TouchEvent],
  ["pen", "pen", window.TouchEvent],
  ["finger, in a browser that tells no lift", "touch", undefined],
] as const)("a %s held on Send changes nothing", async (_, pointerType, touchEvent) => {
  await using view = await openSend();
  using _touchEvent = stubGlobal("TouchEvent", touchEvent);
  using _timers = fakeTimers();
  const button = view.send("Steer message").element();
  const { x, y } = centre(button);
  const init = { bubbles: true, isPrimary: true, pointerType, clientX: x, clientY: y };
  button.dispatchEvent(new PointerEvent("pointerdown", init));
  await wait(700);
  expect(view.label()).toBe("Steer message");
  expect(view.vibrate).not.toHaveBeenCalled();
});
