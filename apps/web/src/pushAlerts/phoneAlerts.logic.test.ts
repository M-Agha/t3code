import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  environmentOfScope,
  INPUT_WINDOW_MS,
  isLooking,
  isStaleAlert,
  pointerMoved,
  pushScope,
  showsPhoneAlertsRow,
  subscribedWithKey,
  syncSubscription,
} from "./phoneAlerts.logic";

const NOW = 1_800_000_000_000;

describe("isLooking", () => {
  const looking = { visible: true, lastInputAt: NOW - 1_000, now: NOW };

  it("counts a device only while it shows the thread and was touched in the last 2 minutes", () => {
    expect(isLooking(looking)).toBe(true);
    expect(isLooking({ ...looking, visible: false })).toBe(false);
    expect(isLooking({ ...looking, lastInputAt: null })).toBe(false);
    expect(isLooking({ ...looking, lastInputAt: NOW - INPUT_WINDOW_MS + 1 })).toBe(true);
    // A tablet left on the thread stops counting, as a desk does.
    expect(isLooking({ ...looking, lastInputAt: NOW - INPUT_WINDOW_MS })).toBe(false);
  });
});

describe("isStaleAlert", () => {
  const thread = { archived: false, visitedAt: null, hasOwnRequest: true };

  it("closes an alert whose thread is gone, archived, or visited since it came", () => {
    expect(isStaleAlert({ shownAt: NOW }, undefined)).toBe(true);
    expect(isStaleAlert({ shownAt: NOW }, { ...thread, archived: true })).toBe(true);
    expect(isStaleAlert({ shownAt: NOW }, { ...thread, visitedAt: NOW })).toBe(true);
    expect(isStaleAlert({ shownAt: NOW }, { ...thread, visitedAt: NOW - 1 })).toBe(false);
  });

  it("closes a wait on the thread's own request once answered, and never a child's or a task's", () => {
    const answered = { ...thread, hasOwnRequest: false };
    expect(isStaleAlert({ shownAt: NOW, waitsOn: "request" }, answered)).toBe(true);
    expect(isStaleAlert({ shownAt: NOW, waitsOn: "request" }, thread)).toBe(false);
    expect(isStaleAlert({ shownAt: NOW, waitsOn: "other" }, answered)).toBe(false);
  });
});

describe("registrations", () => {
  it("gives each server its own scope, and reads the server back from it", () => {
    expect(pushScope("env a/b")).toBe("/push/env%20a%2Fb/");
    expect(environmentOfScope(`https://tundra.example${pushScope("env a/b")}`)).toBe("env a/b");
    expect(environmentOfScope("https://tundra.example/")).toBeNull();
  });

  it("tells a subscription made with the server's key from one made with another", () => {
    const key = new Uint8Array([4, 250, 251, 62, 63]);
    const subscription = { options: { applicationServerKey: key.buffer, userVisibleOnly: true } };
    expect(subscribedWithKey(subscription, "BPr7Pj8")).toBe(true);
    expect(subscribedWithKey(subscription, "BPr7Pj9")).toBe(false);
    expect(
      subscribedWithKey({ options: { applicationServerKey: null, userVisibleOnly: true } }, "x"),
    ).toBe(false);
  });
});

describe("showsPhoneAlertsRow", () => {
  afterEach(() => vi.unstubAllGlobals());

  const stubWindow = (media: ReadonlyArray<string>, desktopBridge?: object) => {
    vi.stubGlobal("window", {
      desktopBridge,
      matchMedia: (query: string) => ({ matches: media.includes(query) }),
    });
    vi.stubGlobal("navigator", {});
  };

  it("shows on a touch screen and in an installed web app", () => {
    stubWindow(["(pointer: coarse)"]);
    expect(showsPhoneAlertsRow()).toBe(true);
    stubWindow(["(display-mode: standalone)"]);
    expect(showsPhoneAlertsRow()).toBe(true);
  });

  it("stays hidden in a desktop browser tab and in the desktop app", () => {
    stubWindow([]);
    expect(showsPhoneAlertsRow()).toBe(false);
    stubWindow(["(pointer: coarse)"], {});
    expect(showsPhoneAlertsRow()).toBe(false);
  });
});

describe("syncSubscription", () => {
  const keyBytes = (publicKey: string) =>
    Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0))
      .buffer;

  /** A browser's PushManager for one registration, holding at most one subscription. */
  const fakeBrowser = (existingKey: string | null) => {
    const events: Array<string> = [];
    let current: PushSubscription | null = null;
    const make = (publicKey: string, endpoint: string): PushSubscription => {
      const subscription = {
        endpoint,
        options: { applicationServerKey: keyBytes(publicKey), userVisibleOnly: true },
        toJSON: () => ({ endpoint, keys: { p256dh: "p256dh", auth: "auth" } }),
        unsubscribe: async () => {
          events.push(`unsubscribe ${endpoint}`);
          current = null;
          return true;
        },
      };
      // Only the fields syncSubscription reads; the rest of PushSubscription is not used.
      return subscription as unknown as PushSubscription;
    };
    if (existingKey !== null) current = make(existingKey, "https://fcm.googleapis.com/old");
    const pushManager = {
      getSubscription: async () => current,
      subscribe: async (options: PushSubscriptionOptionsInit) => {
        const key = String(options.applicationServerKey);
        events.push(`subscribe ${key}`);
        current = make(key, `https://fcm.googleapis.com/${key}`);
        return current;
      },
    } as unknown as PushManager;
    return { events, pushManager };
  };

  const sync = (
    browser: ReturnType<typeof fakeBrowser>,
    keys: Array<string>,
    answers: Array<"saved" | "stale" | "failed">,
  ) => {
    const saved: Array<{ endpoint: string; publicKey: string; finished: boolean }> = [];
    const scopes: Array<string> = [];
    return {
      saved,
      scopes,
      sync: {
        publicKey: async () => keys.shift() ?? null,
        register: async (scope: string) => {
          scopes.push(scope);
          return { pushManager: browser.pushManager };
        },
        save: async (input: { endpoint: string; publicKey: string; finished: boolean }) => {
          saved.push({
            endpoint: input.endpoint,
            publicKey: input.publicKey,
            finished: input.finished,
          });
          return answers.shift() ?? "saved";
        },
      },
    };
  };

  it("subscribes in the server's own scope with its key, and tells the server", async () => {
    const browser = fakeBrowser(null);
    const run = sync(browser, ["AAAA"], ["saved"]);
    expect(await syncSubscription(run.sync, "env-a", true)).toBe(true);
    expect(run.scopes).toEqual(["/push/env-a/"]);
    expect(browser.events).toEqual(["subscribe AAAA"]);
    expect(run.saved).toEqual([
      { endpoint: "https://fcm.googleapis.com/AAAA", publicKey: "AAAA", finished: true },
    ]);
  });

  it("sends an unchanged subscription again, so the server's row follows the session", async () => {
    const browser = fakeBrowser("AAAA");
    const run = sync(browser, ["AAAA"], ["saved"]);
    expect(await syncSubscription(run.sync, "env-a", false)).toBe(true);
    expect(browser.events).toEqual([]);
    expect(run.saved.map((s) => s.endpoint)).toEqual(["https://fcm.googleapis.com/old"]);
  });

  it("replaces a subscription made with the server's old key", async () => {
    const browser = fakeBrowser("AAAA");
    const run = sync(browser, ["BBBB"], ["saved"]);
    expect(await syncSubscription(run.sync, "env-a", false)).toBe(true);
    expect(browser.events).toEqual([
      "unsubscribe https://fcm.googleapis.com/old",
      "subscribe BBBB",
    ]);
  });

  it("subscribes once more when the key changed under it, and stops after that", async () => {
    const browser = fakeBrowser(null);
    const run = sync(browser, ["AAAA", "BBBB", "CCCC"], ["stale", "stale"]);
    expect(await syncSubscription(run.sync, "env-a", false)).toBe(false);
    expect(run.saved.map((s) => s.publicKey)).toEqual(["AAAA", "BBBB"]);
  });

  it("does nothing with a server it cannot reach", async () => {
    const browser = fakeBrowser(null);
    const run = sync(browser, [], []);
    expect(await syncSubscription(run.sync, "env-a", false)).toBe(false);
    expect(run.scopes).toEqual([]);
  });
});

describe("a person's pointer", () => {
  it("counts a move only when the pointer moved on screen", () => {
    // WebKit sends trusted moves at one position while content scrolls under a resting pointer.
    expect(pointerMoved(null, { screenX: 10, screenY: 20 })).toBe(true);
    expect(pointerMoved({ x: 10, y: 20 }, { screenX: 10, screenY: 20 })).toBe(false);
    expect(pointerMoved({ x: 10, y: 20 }, { screenX: 11, screenY: 20 })).toBe(true);
  });

  it("reads a last input in the future, a clock set back, as no input", () => {
    expect(isLooking({ visible: true, lastInputAt: NOW + 60_000, now: NOW })).toBe(false);
  });
});
