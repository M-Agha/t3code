import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AnyRouter } from "@tanstack/react-router";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { cdp, userEvent } from "vite-plus/test/browser";

import { fakeTimers } from "../../test/render";
import { emulateDevice, PHONE } from "../../test/touchDevice";
import { countUse, takeUses } from "../forkUse";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSummaries } from "../state/presentation";
import {
  activated,
  closeStaleAlerts,
  otherDevicesAlerts,
  type PhoneAlertsPresenceServer,
  phoneAlertsStatusAtom,
  registerWorker,
  sendTestAlert,
  startPhoneAlerts,
  turnPhoneAlertsOff,
  turnPhoneAlertsOn,
} from "./phoneAlerts";
import {
  INPUT_WINDOW_MS,
  isLooking,
  listenForPresence,
  phoneAlertsChatKey,
} from "./phoneAlerts.logic";

// The browser glue in a real page (the browser project's headless shell, with no push service and
// notifications refused): what it does without a server, and with a tap's message.

const fakeRouter = () => {
  const navigations: Array<unknown> = [];
  const router = {
    state: { matches: [] },
    subscribe: () => () => {},
    navigate: async (to: unknown) => {
      navigations.push(to);
    },
  };
  return { navigations, router: router as unknown as AnyRouter };
};

it("opens the thread a tapped alert names, and ignores other messages", async () => {
  const { navigations, router } = fakeRouter();
  const stop = startPhoneAlerts(AtomRegistry.make(), router, mSource);
  try {
    navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "other" } }));
    navigator.serviceWorker.dispatchEvent(
      new MessageEvent("message", {
        data: { type: "t3code:phone-alert-open", environmentId: "env-a", threadId: "thread-1" },
      }),
    );
  } finally {
    stop();
  }
  expect(navigations).toEqual([
    { to: "/$environmentId/$threadId", params: { environmentId: "env-a", threadId: "thread-1" } },
  ]);
  // Stopped: a later tap reaches no router.
  navigator.serviceWorker.dispatchEvent(
    new MessageEvent("message", {
      data: { type: "t3code:phone-alert-open", environmentId: "env-a", threadId: "thread-2" },
    }),
  );
  expect(navigations).toHaveLength(1);
});

it("says a test alert reached no server when this device has no subscription", async () => {
  expect(await sendTestAlert()).toEqual({ sent: [], failed: [] });
});

it("leaves alerts off, and not busy, when the browser refuses notifications or they are turned off", async () => {
  await turnPhoneAlertsOn(mSource);
  const refused = appAtomRegistry.get(phoneAlertsStatusAtom);
  expect(refused.setting.on).toBe(false);
  expect(refused.busy).toBe(false);
  await turnPhoneAlertsOff();
  const off = appAtomRegistry.get(phoneAlertsStatusAtom);
  expect(off).toMatchObject({ busy: false, unreachable: [], setting: { on: false } });
});

it("ends being in use when only a streaming chat moves: scrolls by code and content under a resting pointer", async () => {
  const chat = document.createElement("div");
  chat.style.cssText = "height: 300px; overflow: auto";
  const content = document.createElement("div");
  for (let line = 0; line < 40; line += 1)
    content.append(Object.assign(document.createElement("p"), { textContent: `line ${line}` }));
  chat.append(content);
  document.body.append(chat);
  // A fake clock: the test moves it, so two minutes pass without waiting them.
  let now = 1_000_000;
  let lastInputAt: number | null = null;
  let scrolls = 0;
  const countScroll = () => {
    scrolls += 1;
  };
  chat.addEventListener("scroll", countScroll);
  const stop = listenForPresence(window, () => {
    lastInputAt = now;
  });
  try {
    // The owner's last real input: the pointer comes to rest over the chat.
    await userEvent.hover(chat);
    expect(lastInputAt).toBe(now);
    const rested = now;
    // The reply streams for three minutes: lines arrive under the pointer, the chat follows them.
    for (let step = 0; step < 36; step += 1) {
      now += 5_000;
      content.append(
        Object.assign(document.createElement("p"), { textContent: `streamed ${step}` }),
      );
      chat.scrollTop = chat.scrollHeight;
      window.scrollBy(0, 1);
      // A page script's own events count for nothing either.
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
      window.dispatchEvent(new PointerEvent("pointermove", { screenX: step, screenY: step }));
      // The browser delivered this step's scroll (trusted, though code made it) before the next.
      await vi.waitFor(() => expect(scrolls).toBeGreaterThan(step));
    }
    expect(lastInputAt).toBe(rested);
    expect(isLooking({ visible: true, lastInputAt, now })).toBe(false);
    expect(now - rested).toBeGreaterThan(INPUT_WINDOW_MS);
    // A person's key still counts.
    await userEvent.keyboard("a");
    expect(lastInputAt).toBe(now);
  } finally {
    stop();
    chat.removeEventListener("scroll", countScroll);
    chat.remove();
  }
});

it("counts a trusted move once per position: WebKit's moves at one place while content scrolls are not use", async () => {
  const kinds: Array<string> = [];
  const stop = listenForPresence(window, (_event, kind) => kinds.push(kind));
  const moveTo = (x: number) =>
    cdp().send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: 40 });
  try {
    await moveTo(30);
    await moveTo(30);
    await moveTo(31);
    await vi.waitFor(() => expect(kinds).toEqual(["move", "move"]));
  } finally {
    stop();
  }
});

const T = 1_000_000;
/** The fake clock's now; userEvent moves it by up to 100 ms before its input lands, and after. */
const fakeNow = () => vi.getMockedSystemTime()?.getTime() ?? Number.NaN;
/** Moves the fake clock to a time, whatever userEvent moved it by. */
const advanceTo = (at: number) => vi.advanceTimersByTime(at - fakeNow());
/** env-a's clock runs 500 ms ahead of the device's. */
const SERVER_AHEAD_MS = 500;

/** A thread route, a sidebar and that thread's chat with a composer, as the app lays them out. */
const threadPage = () => {
  const sidebar = Object.assign(document.createElement("nav"), { textContent: "Threads" });
  const chat = document.createElement("div");
  chat.dataset.phoneAlertsChat = phoneAlertsChatKey("env-a", "thread-1");
  chat.textContent = "Q12, ship order: Ship it today?";
  const composer = document.createElement("textarea");
  chat.append(composer);
  document.body.append(sidebar, chat);
  let inputAt = Number.NaN;
  const noteInput = () => {
    inputAt = fakeNow();
  };
  window.addEventListener("pointerdown", noteInput, { capture: true });
  window.addEventListener("keydown", noteInput, { capture: true });
  let resolved: (() => void) | undefined;
  const params = { environmentId: "env-a", threadId: "thread-1" };
  const router = {
    state: { matches: [{ params }] },
    subscribe: (_event: string, listener: () => void) => {
      resolved = listener;
      return () => {};
    },
    navigate: async () => {},
  } as unknown as AnyRouter;
  /** The route moves to another thread, as the router resolves it. */
  const goTo = (threadId: string) => {
    params.threadId = threadId;
    resolved?.();
  };
  return {
    sidebar,
    chat,
    composer,
    router,
    goTo,
    /** When the last press or key landed, by the fake clock. */
    inputAt: () => inputAt,
    [Symbol.dispose]: () => {
      window.removeEventListener("pointerdown", noteInput, { capture: true });
      window.removeEventListener("keydown", noteInput, { capture: true });
      sidebar.remove();
      chat.remove();
    },
  };
};

/** Two servers that record every in-use they hear; `connect` adds one. */
const fakeServers = () => {
  const heard: Array<{
    environmentId: string;
    threadId: string | null;
    seenAt: number | null;
    active: boolean;
  }> = [];
  const connected = ["env-a", "env-b"];
  let onChange: (() => void) | undefined;
  const server: PhoneAlertsPresenceServer = {
    connected: () => connected as never,
    local: () => EnvironmentId.make("env-a"),
    onConnectedChange: (listener) => {
      onChange = listener;
      return () => {};
    },
    inUse: (environmentId, input) => {
      heard.push({ environmentId, ...input });
    },
    toServerClock: (environmentId, clientMs) =>
      environmentId === "env-a" ? clientMs + SERVER_AHEAD_MS : clientMs,
  };
  const take = () => heard.splice(0);
  const connect = (environmentId: string) => {
    connected.push(environmentId);
    onChange?.();
  };
  return { take, server, connect };
};

let visibility: DocumentVisibilityState = "visible";
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });

const RENEWAL = [
  { environmentId: "env-a", threadId: null, seenAt: null, active: true },
  { environmentId: "env-b", threadId: null, seenAt: null, active: true },
];
/** thread-1's seen of an input at device time `at`, in env-a's clock. */
const seenOne = (at: number, active = true) => ({
  environmentId: "env-a",
  threadId: "thread-1",
  seenAt: at + SERVER_AHEAD_MS,
  active,
});

it("says in use at once, renews every 30 s, carries a chat input as seen, and stops 2 minutes after the last input", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const { take, server } = fakeServers();
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource, server);
  try {
    expect(take()).toEqual([]);
    // An input in the sidebar: in use at once, on both servers, and no seen.
    await userEvent.click(page.sidebar);
    expect(take()).toEqual(RENEWAL);
    advanceTo(page.inputAt() + 30_000 - 1);
    expect(take()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(take()).toEqual(RENEWAL);
    // A press in the chat: the thread was seen, and its server hears it at once, in its clock.
    vi.advanceTimersByTime(5_000);
    await userEvent.click(page.chat);
    expect(take()).toEqual([seenOne(page.inputAt())]);
    // No input for 2 minutes: renewals every 30 s from the last (60, 90, 120 and 150 s after the
    // first), none after the press's 2 minutes.
    vi.advanceTimersByTime(2 * 60_000);
    expect(take()).toEqual([...RENEWAL, ...RENEWAL, ...RENEWAL, ...RENEWAL]);
    vi.advanceTimersByTime(5 * 60_000);
    expect(take()).toEqual([]);
  } finally {
    stop();
  }
});

// Fork (FORK.md, "The use counter").
it("carries the uses since the last message, once, and to the local server alone", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const { take, server } = fakeServers();
  takeUses();
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource, server);
  const [toA, toB] = RENEWAL;
  const uses = { touch: false, counts: [{ feature: "cache-tooltip", count: 2 }] };
  try {
    await userEvent.click(page.sidebar);
    expect(take()).toEqual(RENEWAL);
    countUse("cache-tooltip");
    countUse("cache-tooltip");
    expect(take()).toEqual([]);
    advanceTo(page.inputAt() + 30_000);
    expect(take()).toEqual([{ ...toA, uses }, toB]);
    advanceTo(page.inputAt() + 60_000);
    expect(take()).toEqual(RENEWAL);
  } finally {
    stop();
  }
});

it("sends the last uses as Tundra is hidden, from a phone as a phone's", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const { take, server } = fakeServers();
  await using _phone = await emulateDevice(PHONE);
  takeUses();
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource, server);
  const hide = () => {
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    visibility = "visible";
  };
  try {
    hide();
    expect(take()).toEqual([]);
    countUse("phone-paste");
    hide();
    const counts = [{ feature: "phone-paste", count: 1 }];
    expect(take()).toEqual([{ ...RENEWAL[0], active: false, uses: { touch: true, counts } }]);
    hide();
    expect(take()).toEqual([]);
  } finally {
    visibility = "visible";
    stop();
  }
});

it("holds uses back until the local server is connected", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const { take, server, connect } = fakeServers();
  const away = { ...server, local: () => EnvironmentId.make("env-c") };
  takeUses();
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource, away);
  try {
    countUse("parked-open");
    await userEvent.click(page.sidebar);
    expect(take()).toEqual(RENEWAL);
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(take()).toEqual(RENEWAL);
    connect("env-c");
    const uses = { touch: false, counts: [{ feature: "parked-open", count: 1 }] };
    expect(take()).toEqual([...RENEWAL, { ...RENEWAL[0], environmentId: "env-c", uses }]);
  } finally {
    visibility = "visible";
    stop();
  }
});

it("sends a seen with its input's own time, at most every 2 s, and the pending one on a thread change", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const { take, server } = fakeServers();
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource, server);
  try {
    await userEvent.click(page.chat);
    take();
    vi.advanceTimersByTime(500);
    await userEvent.click(page.chat);
    expect(take()).toEqual([]);
    // Within the 2 s, the route moves on: the seen still pending for the thread left goes now.
    vi.advanceTimersByTime(500);
    page.goTo("thread-2");
    expect(take()).toEqual([seenOne(page.inputAt())]);
    vi.advanceTimersByTime(2_000);
    expect(take()).toEqual([]);
  } finally {
    stop();
  }
});

it("sends a seen inside the 2 s on its own once they are over", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const { take, server } = fakeServers();
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource, server);
  try {
    await userEvent.click(page.chat);
    take();
    vi.advanceTimersByTime(500);
    await userEvent.click(page.chat);
    expect(take()).toEqual([]);
    vi.advanceTimersByTime(2_000);
    expect(take()).toEqual([seenOne(page.inputAt())]);
  } finally {
    stop();
  }
});

it("closes the shown thread's alerts when a use begins, not at each renewal", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const { server } = fakeServers();
  const closed: Array<string> = [];
  const registrations = vi.spyOn(navigator.serviceWorker, "getRegistrations").mockResolvedValue([
    {
      scope: `${location.origin}/push/env-a/`,
      getNotifications: async (filter?: GetNotificationOptions) =>
        filter?.tag === undefined ? [] : [{ close: () => closed.push(filter.tag ?? "") }],
    },
  ] as never);
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource, server);
  const closes = (count: number) => vi.waitFor(() => expect(closed).toHaveLength(count));
  try {
    await userEvent.click(page.sidebar);
    await closes(1);
    vi.advanceTimersByTime(30_000);
    // Two minutes with no input end the use; the next input begins one.
    vi.advanceTimersByTime(INPUT_WINDOW_MS);
    expect(closed).toHaveLength(1);
    await userEvent.click(page.sidebar);
    await closes(2);
    // Hidden and shown again inside the two minutes.
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    await closes(3);
  } finally {
    visibility = "visible";
    stop();
    registrations.mockRestore();
  }
});

it("warns once for a server that does not take this device's in-use", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const refused = () =>
    warn.mock.calls.filter(([message]) => String(message).includes("did not take")).length;
  // No server of its own: env-a is in no catalog, so every call to it fails.
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource);
  try {
    await userEvent.click(page.chat);
    await vi.waitFor(() => expect(refused()).toBe(1));
    vi.advanceTimersByTime(3_000);
    await userEvent.click(page.chat);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(refused()).toBe(1);
  } finally {
    stop();
    warn.mockRestore();
  }
});

it("counts an input in another thread's chat for that thread, and none outside a chat", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const side = document.createElement("div");
  side.dataset.phoneAlertsChat = phoneAlertsChatKey("env-a", "thread-1-side");
  side.textContent = "Side chat";
  document.body.append(side);
  const { take, server } = fakeServers();
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource, server);
  try {
    await userEvent.click(side);
    expect(take()).toEqual([
      ...RENEWAL,
      {
        environmentId: "env-a",
        threadId: "thread-1-side",
        seenAt: page.inputAt() + SERVER_AHEAD_MS,
        active: true,
      },
    ]);
  } finally {
    stop();
    side.remove();
  }
});

it("takes a modifier, a shortcut and a hover over the chat as use, not as seen", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const { take, server } = fakeServers();
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource, server);
  try {
    await userEvent.hover(page.chat);
    expect(take()).toEqual(RENEWAL);
    page.composer.focus();
    await userEvent.keyboard("{Shift}");
    await userEvent.keyboard("{Alt}");
    await userEvent.keyboard("{CapsLock}{CapsLock}");
    await userEvent.keyboard("{Meta>}k{/Meta}");
    await userEvent.keyboard("{Control>}c{/Control}");
    vi.advanceTimersByTime(3_000);
    expect(take()).toEqual([]);
    await userEvent.keyboard("a");
    expect(take()).toEqual([seenOne(page.inputAt())]);
  } finally {
    stop();
  }
});

it("tells a server that connects while in use, and nothing to one that connects after", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const { take, server, connect } = fakeServers();
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource, server);
  try {
    await userEvent.click(page.sidebar);
    take();
    vi.advanceTimersByTime(10_000);
    connect("env-c");
    expect(take()).toEqual([
      ...RENEWAL,
      { environmentId: "env-c", threadId: null, seenAt: null, active: true },
    ]);
    vi.advanceTimersByTime(INPUT_WINDOW_MS);
    take();
    connect("env-d");
    expect(take()).toEqual([]);
  } finally {
    stop();
  }
});

it("sends a last seen when Tundra is hidden, renewing nothing, and nothing after", async () => {
  using _clock = fakeTimers({ now: T });
  using page = threadPage();
  const { take, server } = fakeServers();
  const stop = startPhoneAlerts(AtomRegistry.make(), page.router, mSource, server);
  try {
    await userEvent.click(page.chat);
    take();
    vi.advanceTimersByTime(500);
    await userEvent.click(page.chat);
    vi.advanceTimersByTime(500);
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(take()).toEqual([seenOne(page.inputAt(), false)]);
    vi.advanceTimersByTime(60_000);
    expect(take()).toEqual([]);
    // A window covered whole can still get a key or a press: seen, but not in use.
    await userEvent.click(page.chat);
    expect(take()).toEqual([seenOne(page.inputAt(), false)]);
  } finally {
    visibility = "visible";
    stop();
  }
});

it("closes the alerts whose thread no longer waits, and keeps the others", async () => {
  const closed: Array<string> = [];
  const shown = (threadId: string, waitsOn: string, timestamp: number) =>
    ({
      data: { environmentId: "env-a", threadId, waitsOn },
      timestamp,
      close: () => closed.push(threadId),
    }) as unknown as Notification;
  await closeStaleAlerts(AtomRegistry.make(), {
    registrations: async () => [
      {
        getNotifications: async () => [
          shown("answered", "request", 10),
          shown("child", "other", 10),
          shown("visited", "request", 10),
          shown("unknown-server", "request", 10),
        ],
      },
    ],
    threadOf: (_environmentId, threadId) =>
      threadId === "answered"
        ? { archived: false, visitedAt: null, hasOwnRequest: false }
        : threadId === "child"
          ? { archived: false, visitedAt: null, hasOwnRequest: false }
          : threadId === "visited"
            ? { archived: false, visitedAt: 20, hasOwnRequest: true }
            : "unknown",
  });
  expect(closed.sort()).toEqual(["answered", "visited"]);
});

it("sends this device's own endpoint, and skips a server whose subscription it cannot read", async () => {
  const sent: Array<unknown> = [];
  const result = await otherDevicesAlerts(true, {
    servers: () => [
      { environmentId: "env-a" as never, label: "Work Mac", connected: true },
      { environmentId: "env-b" as never, label: "Home Mac", connected: true },
      { environmentId: "env-c" as never, label: "Asleep", connected: false },
    ],
    ownEndpoint: async (environmentId) => {
      if (environmentId === ("env-b" as never)) throw new Error("no registration");
      return "https://fcm.googleapis.com/fcm/send/this-phone";
    },
    others: async (environmentId, input) => {
      sent.push({ environmentId, ...input });
      return 2;
    },
  });
  expect(sent).toEqual([
    {
      environmentId: "env-a",
      endpoint: "https://fcm.googleapis.com/fcm/send/this-phone",
      apply: true,
    },
  ]);
  expect(result).toEqual({
    count: 2,
    answered: 1,
    failed: ["Home Mac", "Asleep"],
    unanswered: ["Home Mac"],
  });
});

it("ends the wait for a worker that turns redundant", async () => {
  const worker = Object.assign(new EventTarget(), { state: "installing" as ServiceWorkerState });
  const waiting = activated({ installing: worker, waiting: null, active: null } as never);
  worker.state = "redundant";
  worker.dispatchEvent(new Event("statechange"));
  await expect(waiting).rejects.toThrow("redundant");
});

// register() alone keeps the worker a device holds: an upgrade's reached a phone a day late, or later.
it("looks for a newer worker each time it registers, without waiting for it, and warns when it fails", async () => {
  // Not a spy: that one handles a promise it returns, and an unhandled rejection would pass here.
  const { update } = ServiceWorkerRegistration.prototype;
  const looked: Array<ServiceWorkerRegistration> = [];
  let look = (registration: ServiceWorkerRegistration) => update.call(registration);
  ServiceWorkerRegistration.prototype.update = function () {
    looked.push(this);
    return look(this);
  };
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    const first = await registerWorker("/push/env-a/");
    expect(first.active?.state).toBe("activated");
    // By identity: a registration has no keys of its own, so toEqual takes any for any other.
    expect(looked).toHaveLength(1);
    expect(looked[0]).toBe(first);

    const outOfReach = new TypeError("out of reach");
    look = () => Promise.reject(outOfReach);
    expect(await registerWorker("/push/env-a/")).toBe(first);
    expect(looked).toHaveLength(2);
    expect(looked[1]).toBe(first);
    await vi.waitFor(() =>
      expect(warn.mock.calls).toEqual([
        ["[phone-alerts] Could not look for a newer alerts worker.", outOfReach],
      ]),
    );

    look = () => new Promise(() => undefined);
    let registered: ServiceWorkerRegistration | undefined;
    void registerWorker("/push/env-a/").then((registration) => (registered = registration));
    await vi.waitFor(() =>
      expect(registered, "registered while the look is on its way").toBe(first),
    );
    expect(looked).toHaveLength(3);
  } finally {
    warn.mockRestore();
    ServiceWorkerRegistration.prototype.update = update;
    await (await navigator.serviceWorker.getRegistration("/push/env-a/"))?.unregister();
  }
});

it("turns alerts on once the browser allows it, and off again, removing this device's worker", async () => {
  const permission = Object.getOwnPropertyDescriptor(Notification, "requestPermission");
  Object.defineProperty(Notification, "requestPermission", {
    configurable: true,
    value: async () => "granted",
  });
  // env-a is connected, and takes no subscription: the status names it.
  const read = appAtomRegistry.get.bind(appAtomRegistry);
  const connected = vi
    .spyOn(appAtomRegistry, "get")
    .mockImplementation(((atom: never) =>
      atom === environmentSummaries.connectedEnvironmentIdsAtom ? ["env-a"] : read(atom)) as never);
  try {
    await turnPhoneAlertsOn(mSource);
    expect(appAtomRegistry.get(phoneAlertsStatusAtom)).toMatchObject({
      busy: false,
      setting: { on: true },
      unreachableIds: ["env-a"],
    });
  } finally {
    connected.mockRestore();
    if (permission) Object.defineProperty(Notification, "requestPermission", permission);
  }
  const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/push/env-a/" });
  await activated(registration);
  await turnPhoneAlertsOff();
  expect(
    (await navigator.serviceWorker.getRegistrations()).filter((r) => r.scope.includes("/push/")),
  ).toEqual([]);
  expect(appAtomRegistry.get(phoneAlertsStatusAtom)).toMatchObject({
    busy: false,
    setting: { on: false },
  });
});
