import { onTestFinished, vi } from "vite-plus/test";
import { cdp, page, type Locator } from "vite-plus/test/browser";

export const PHONE = { width: 412, height: 915 } as const;
export const IPAD_PORTRAIT = { width: 820, height: 1180 } as const;
export const DESKTOP = { width: 1400, height: 900 } as const;

/**
 * For what the next case must not find. A case that hangs never leaves its own `using`, so this is
 * disposed at the case's end as well; the second time does nothing.
 */
export function undoneByTestEnd(): AsyncDisposableStack {
  const stack = new AsyncDisposableStack();
  onTestFinished(() => stack.disposeAsync());
  return stack;
}

/** The same for one stand-in: a stub, a spy, a stopped clock. */
export function alsoAtTestEnd(standIn: Disposable): Disposable {
  const stack = new DisposableStack();
  stack.use(standIn);
  onTestFinished(() => stack.dispose());
  return stack;
}

/**
 * A case past its limit runs on beside the next one, whose finger it would move or lift with the touch
 * it has under way. A touch it starts only then is not held back: it moves a finger that is down, and CDP
 * refuses the second lift.
 */
const expectInTime = (finger: AsyncDisposableStack) => {
  if (finger.disposed) throw new Error("The case ended with its finger on the screen.");
};

// Kept from before a case stops the clock.
const nextFrame = window.requestAnimationFrame.bind(window);
/** The page as it is now is on the screen: a finger sooner than that is not heard by the window. */
const drawn = () => new Promise<unknown>((resolve) => nextFrame(() => nextFrame(resolve)));

/**
 * A viewport of this size with a touch screen (`pointer: coarse`, `hover: none`), until disposed.
 * `touch: false` keeps the mouse, for the desktop's own behaviour.
 */
export async function emulateDevice(
  size: { readonly width: number; readonly height: number },
  { touch = true }: { readonly touch?: boolean } = {},
): Promise<AsyncDisposable> {
  const device = undoneByTestEnd();
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  device.defer(() => page.viewport(viewport.width, viewport.height));
  await page.viewport(size.width, size.height);
  if (touch) {
    device.defer(async () => {
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    });
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  }
  await drawn();
  return device;
}

/**
 * An upright iPad as WebKit reports it: `navigator.standalone` exists, and the primary pointer is
 * coarse without hover. An attached mouse turns on `any-hover` alone (scripts' queries only here:
 * style rules keep Chromium's own answer, none).
 */
export async function emulateIpad({
  mouse,
}: {
  readonly mouse: boolean;
}): Promise<AsyncDisposable> {
  const device = undoneByTestEnd();
  device.use(await emulateDevice(IPAD_PORTRAIT));
  device.use(mouse ? emulateIpadMouse() : emulateStandalone());
  return device;
}

/** `navigator.standalone`, which Apple's touch devices alone have. */
function emulateStandalone(): Disposable {
  Object.defineProperty(navigator, "standalone", { value: false, configurable: true });
  return { [Symbol.dispose]: () => void Reflect.deleteProperty(navigator, "standalone") };
}

/** An iPad's mouse at whatever size the page has, for a narrow window of it. */
export function emulateIpadMouse(): Disposable {
  const mouse = new DisposableStack();
  mouse.use(emulateStandalone());
  mouse.use(emulateMouseBesideTouch());
  return mouse;
}

/** `any-hover: hover` beside a touch screen: an iPad's mouse, or the one some Samsung phones claim. */
export function emulateMouseBesideTouch(): Disposable {
  const realMatchMedia = window.matchMedia.bind(window);
  const spy = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query: string) =>
      realMatchMedia(query.replace("(any-hover: none)", "(max-width: 0px)")),
    );
  return alsoAtTestEnd(spy);
}

/** Reports `display-mode: standalone`, as an app added to the home screen does, until disposed. */
export function emulateInstalledApp(): Disposable {
  const realMatchMedia = window.matchMedia.bind(window);
  const spy = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query: string) =>
      query === "(display-mode: standalone)"
        ? realMatchMedia("(min-width: 0px)")
        : realMatchMedia(query),
    );
  return alsoAtTestEnd(spy);
}

/** Drawn and able to take a press: opacity and pointer events, through every ancestor. */
export const isShown = (locator: Locator) => {
  let opacity = 1;
  for (let node: Element | null = locator.element(); node; node = node.parentElement) {
    opacity *= Number(getComputedStyle(node).opacity);
  }
  return opacity === 1 && getComputedStyle(locator.element()).pointerEvents !== "none";
};

/** What a person sees of it: it has a box, and part of that lies on the screen. */
export const isOnScreen = (element: Element) => {
  if (!element.checkVisibility()) return false;
  const box = element.getBoundingClientRect();
  const lies = box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight;
  return box.width > 0 && box.height > 0 && lies;
};

/**
 * A closed sheet: off the page, or kept drawn beside the screen for a finger, where no pointer, key
 * or screen reader reaches it.
 */
export const isSheetClosed = (popup: HTMLElement) =>
  popup.hidden ||
  (!isOnScreen(popup) && popup.inert && popup.getAttribute("aria-hidden") === "true");

/** The system's "reduce motion", until the case ends. */
export async function reduceMotion(): Promise<void> {
  const media = (value: string) =>
    cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value }],
    });
  undoneByTestEnd().defer(async () => void (await media("")));
  await media("reduce");
}

const SHEET_PARTS =
  '[data-slot="sheet-popup"], [data-mobile], [data-slot="sheet-backdrop"], [data-slot="sheet-dim"]';
const isSheetPart = (it: unknown): it is HTMLElement =>
  it instanceof HTMLElement && it.matches(SHEET_PARTS);
/** What is behind a sheet and fades as it moves. */
const BEHIND = '[data-slot="sheet-backdrop"], [data-slot="sheet-dim"]';
const isSheet = (it: unknown): it is HTMLElement => isSheetPart(it) && !it.matches(BEHIND);
/**
 * What starts to move on a sheet, its backdrop or its dim from here on, until the case ends: a
 * transition, and an animation a script starts (the glide), which sends no `transitionrun`.
 */
export function sheetMotion() {
  const transitions: Array<string> = [];
  const watching = new DisposableStack();
  onTestFinished(() => watching.dispose());
  const onRun = ({ target, propertyName }: TransitionEvent) => {
    if (isSheetPart(target)) transitions.push(`${target.dataset.slot} ${propertyName}`);
  };
  document.addEventListener("transitionrun", onRun, true);
  watching.defer(() => document.removeEventListener("transitionrun", onRun, true));
  // In the order they happen, and not by the clock: "glide" as a script starts to move a sheet,
  // "frame" as the browser runs a frame's callbacks, "task" as the first task after them starts (the
  // frame is handed over by then), "open" and "closed" as Base UI marks a sheet, and what a case notes.
  const order: Array<string> = [];
  const run = Element.prototype.animate;
  const animate = vi.spyOn(Element.prototype, "animate").mockImplementation(function (
    this: Element,
    ...shape: Parameters<Element["animate"]>
  ) {
    if (isSheet(this)) order.push("glide");
    return run.apply(this, shape);
  });
  watching.defer(() => animate.mockRestore());
  const frames = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) =>
    nextFrame((time) => {
      order.push("frame");
      // Before the callback: what that leaves for a task of its own comes after this one.
      setTimeout(() => order.push("task"));
      callback(time);
    }),
  );
  watching.defer(() => frames.mockRestore());
  const marks = new MutationObserver((changes) => {
    for (const { target, oldValue } of changes) {
      if (!isSheet(target)) continue;
      const isOpen = target.hasAttribute("data-open");
      if (isOpen !== (oldValue !== null)) order.push(isOpen ? "open" : "closed");
    }
  });
  marks.observe(document, {
    subtree: true,
    attributeFilter: ["data-open"],
    attributeOldValue: true,
  });
  watching.defer(() => marks.disconnect());
  const between = (mark: string): ReadonlyArray<string> => {
    const from = order.lastIndexOf("glide");
    const to = order.indexOf(mark, from);
    return from === -1 || to === -1 ? ["neither"] : order.slice(from + 1, to);
  };
  const isNoTask = (noted: string) => noted !== "task";
  const scripted = () =>
    animate.mock.contexts.flatMap((part, at) => {
      const made = animate.mock.results[at];
      return isSheetPart(part) && made?.type === "return" ? [{ part, animation: made.value }] : [];
    });
  return {
    /** Each one, as "<part> <property>", or "<part> animation" for a script's. */
    started: (): ReadonlyArray<string> => [
      ...transitions,
      ...scripted().map(({ part }) => `${part.dataset.slot} animation`),
    ],
    /** The glides started on a sheet itself, in order: asked for their frames and their timing. */
    glides: (): ReadonlyArray<Animation> =>
      scripted().flatMap(({ part, animation }) => (part.matches(BEHIND) ? [] : [animation])),
    /** The same of what is behind a sheet: its dim, or Base UI's backdrop. */
    fades: (): ReadonlyArray<Animation> =>
      scripted().flatMap(({ part, animation }) => (part.matches(BEHIND) ? [animation] : [])),
    /** What happened between the last "glide" and the first `mark` after it, tasks aside. */
    fromGlideTo: (mark: string): ReadonlyArray<string> => between(mark).filter(isNoTask),
    /** Whether the glide's first frame was out before `mark`: a frame's callbacks, then a task. */
    frameOutBefore: (mark: string): boolean => {
      const since = between(mark);
      const frame = since.indexOf("frame");
      return frame !== -1 && since.includes("task", frame);
    },
    /** For the order: something a case sees happen itself. */
    note: (mark: string) => void order.push(mark),
    forget: () => void order.splice(0),
  };
}

/**
 * The page's frames kept waiting until `run`, as a busy page keeps them: what the browser animates
 * by itself goes on, and ends, meanwhile. Until the case ends.
 */
export function heldFrames() {
  const waiting = new Map<number, FrameRequestCallback>();
  let isHeld = true;
  let last = 0;
  const frames = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    if (!isHeld) return nextFrame(callback);
    // Below zero: no frame of the browser's own has such a number.
    waiting.set(--last, callback);
    return last;
  });
  const cancel = window.cancelAnimationFrame.bind(window);
  const cancels = vi
    .spyOn(window, "cancelAnimationFrame")
    .mockImplementation((frame) => void (waiting.delete(frame) || cancel(frame)));
  onTestFinished(() => {
    frames.mockRestore();
    cancels.mockRestore();
  });
  return {
    run: () => {
      isHeld = false;
      for (const callback of waiting.values()) nextFrame(callback);
      waiting.clear();
    },
  };
}

/** What `look` sees at each frame the browser makes from here on, until `stop` or the case's end. */
export function eachFrame<Seen>(look: () => Seen) {
  const seen: Array<Seen> = [];
  let isOn = true;
  const stop = () => void (isOn = false);
  onTestFinished(stop);
  const tick = () => {
    if (!isOn) return;
    seen.push(look());
    nextFrame(tick);
  };
  nextFrame(tick);
  return { seen, stop };
}

/** What lies at `path` in an event of the trace, whose arguments the protocol's types call a string. */
export const partOf = (event: unknown, ...path: readonly string[]) =>
  path.reduce<unknown>(
    (part, key) => (part instanceof Object ? Reflect.get(part, key) : undefined),
    event,
  );

/**
 * This page's events in the browser's trace (`devtools.timeline`) while `run` ran. The trace is the
 * whole browser's, where other files' pages work beside this one: a stamp names our frame, and only
 * its events are kept. One browser takes one trace at a time: no two of these at once.
 */
export async function traced(run: () => Promise<unknown>): Promise<ReadonlyArray<unknown>> {
  const events: unknown[] = [];
  const hear = ({ value }: { value: readonly unknown[] }) => void events.push(...value);
  const complete = Promise.withResolvers<void>();
  const finish = () => complete.resolve();
  const session = cdp();
  session.on("Tracing.dataCollected", hear);
  // Not `once`: Vitest takes that listener off twice, and the second time is an error of the run.
  session.on("Tracing.tracingComplete", finish);
  await session.send("Tracing.start", { categories: "-*,devtools.timeline" });
  const stamp = "traced";
  console.timeStamp(stamp);
  try {
    await run();
  } finally {
    await session.send("Tracing.end");
    await complete.promise;
    session.off("Tracing.dataCollected", hear);
    session.off("Tracing.tracingComplete", finish);
  }
  const frame = partOf(
    events.find((event) => partOf(event, "args", "data", "message") === stamp),
    "args",
    "data",
    "frame",
  );
  if (frame === undefined) throw new Error("The trace does not hold this page's stamp.");
  return events.filter((event) =>
    ["data", "beginData"].some((part) => partOf(event, "args", part, "frame") === frame),
  );
}

/**
 * How often the browser painted `element` anew over `steps`, each with a frame to be drawn in: the
 * page's Paint events in a trace, which names an element by its id. What happened, counted; no time in it.
 */
export async function paintsOf(
  element: HTMLElement,
  steps: ReadonlyArray<() => Promise<unknown>>,
): Promise<number> {
  if (!element.id) throw new Error("A trace names an element by its id, and this one has none.");
  // What was asked for before is on the screen: it is in no count.
  await drawn();
  const events = await traced(async () => {
    for (const step of steps) {
      await step();
      await drawn();
    }
  });
  return events.filter(
    (event) =>
      partOf(event, "name") === "Paint" &&
      JSON.stringify(partOf(event, "args")).includes(`id='${element.id}'`),
  ).length;
}

type Point = { readonly x: number; readonly y: number };

/** CDP counts from the browser page; the tests run in a frame of it. */
const onBrowserPage = ({ x, y }: Point): Point => {
  const frame = window.frameElement?.getBoundingClientRect();
  const scale = frame ? frame.width / window.innerWidth : 1;
  return { x: (frame?.left ?? 0) + x * scale, y: (frame?.top ?? 0) + y * scale };
};

/**
 * A finger from one point to another, as the browser hears one: hit-testing, native scrolling and
 * pointer cancels included. `during` runs before the finger lifts; `end: "touchCancel"` is the
 * system taking the finger over, as for Android's edge gesture.
 */
export async function swipe(
  from: Point,
  to: Point,
  {
    steps = 12,
    stepMs = 16,
    restMs = 0,
    during,
    end = "touchEnd",
    startedAt = Date.now(),
  }: {
    readonly steps?: number;
    readonly stepMs?: number;
    /**
     * At its end, before the lift: then it flings nothing. On Linux and Android the tap or the hold
     * that stops a fling is no click and no menu.
     */
    readonly restMs?: number;
    readonly during?: () => void | Promise<void>;
    readonly end?: "touchEnd" | "touchCancel";
    /** When the finger came down, in epoch ms, for a pause between two that no load stretches. */
    readonly startedAt?: number;
  } = {},
): Promise<void> {
  // Each event says when it happened, so a flick is as fast as asked however slowly CDP answers.
  let timestamp = startedAt / 1000;
  const touched = document.elementFromPoint(from.x, from.y);
  const dispatch = (
    type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
    touchPoints: Point[],
  ) => cdp().send("Input.dispatchTouchEvent", { type, touchPoints, timestamp });
  let down = true;
  await using finger = undoneByTestEnd();
  finger.defer(async () => {
    if (down) await dispatch("touchCancel", []);
  });
  const send: typeof dispatch = (type, touchPoints) => {
    expectInTime(finger);
    return dispatch(type, touchPoints);
  };
  await send("touchStart", [onBrowserPage(from)]);
  for (let step = 1; step <= steps; step++) {
    timestamp += stepMs / 1000;
    const along = step / steps;
    await send("touchMove", [
      onBrowserPage({ x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along }),
    ]);
  }
  try {
    await during?.();
  } finally {
    // On the window, after every handler of the page: what the lift does has been done.
    const lifted = new Promise<unknown>((resolve) => {
      window.addEventListener(end.toLowerCase(), resolve, { once: true });
      // What was touched may be off the page by now: then it alone still hears the finger.
      const hear = (event: Event) => touched?.isConnected || resolve(event);
      touched?.addEventListener(end.toLowerCase(), hear, { once: true });
    });
    timestamp += restMs / 1000;
    // Also after a failed look: a finger left down would fail the tests that follow.
    down = false;
    await send(end, []);
    await lifted;
  }
}

interface Finger extends Point {
  readonly id: number;
}

/** Several fingers, or one that turns: a step every 16 ms. All are off the screen again at the end. */
export function fingersDown() {
  let timestamp = Date.now() / 1000;
  const down = new Set<number>();
  const hand = undoneByTestEnd();
  const dispatch = async (
    type: "touchStart" | "touchMove" | "touchEnd",
    fingers: readonly Finger[],
  ) => {
    timestamp += 0.016;
    await cdp().send("Input.dispatchTouchEvent", {
      type,
      timestamp,
      touchPoints: fingers.map(({ id, ...at }) => ({ id, ...onBrowserPage(at) })),
    });
  };
  hand.defer(async () => {
    if (down.size > 0) await dispatch("touchEnd", []);
    // Two fingers may have zoomed the page. `resetPageScaleFactor` waits for its next change of size.
    await cdp().send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
  });
  const send: typeof dispatch = (type, fingers) => {
    expectInTime(hand);
    return dispatch(type, fingers);
  };
  return {
    put: async (finger: Finger) => {
      down.add(finger.id);
      await send("touchStart", [finger]);
    },
    move: (...fingers: readonly Finger[]) => send("touchMove", fingers),
    /** The fingers stay where they are for so long, on their own clock. */
    rest: (ms: number) => void (timestamp += ms / 1000),
    lift: async (finger: Finger) => {
      await send("touchEnd", [finger]);
      down.delete(finger.id);
    },
    [Symbol.asyncDispose]: () => hand.disposeAsync(),
  };
}

/** For `startedAt`: a time so many ms after this call, between taps that a loaded machine sends late. */
export const fingerClock = () => {
  const start = Date.now();
  return (ms: number) => start + ms;
};

/** A finger's tap, which the browser makes a click of. */
export const tap = (point: Point, startedAt = Date.now()): Promise<void> =>
  swipe(point, point, { steps: 0, startedAt });

/**
 * A finger held on a point until the browser's long press, then lifted: it selects a word, or opens a
 * menu. The mouse stands in for the finger, as only its hold is a long press on macOS and on Linux: one
 * by touch events ends as a tap, and `Input.synthesizeTapGesture` makes no gesture at all on Linux.
 */
export async function longPress(point: Point): Promise<void> {
  const heard = (type: string) =>
    new Promise((resolve) => window.addEventListener(type, resolve, { once: true, capture: true }));
  // Not awaited: the browser leaves a mouse command that became a touch without an answer.
  const mouse = (type: "mousePressed" | "mouseReleased") =>
    void cdp().send("Input.dispatchMouseEvent", {
      type,
      ...onBrowserPage(point),
      button: "left",
      buttons: type === "mousePressed" ? 1 : 0,
      clickCount: 1,
    });
  await using finger = undoneByTestEnd();
  // Also ends the touch of a mouse still pressed.
  finger.defer(async () => {
    await cdp().send("Emulation.setEmitTouchEventsForMouse", { enabled: false });
  });
  await cdp().send("Emulation.setEmitTouchEventsForMouse", {
    enabled: true,
    configuration: "mobile",
  });
  const menu = heard("contextmenu");
  mouse("mousePressed");
  await menu;
  expectInTime(finger);
  const lift = heard("touchend");
  mouse("mouseReleased");
  await lift;
}
