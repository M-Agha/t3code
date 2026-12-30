// Fork-only (FORK.md, "Phone alerts"): turns this device's Web Push alerts on and off with every
// connected server, says when it is in use and what it saw, and closes alerts once seen.
import { toServerClock } from "@t3tools/client-runtime/clock";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AnyRouter } from "@tanstack/react-router";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { PhoneAlertsError, type PhoneAlertsInUseInput } from "@t3tools/contracts/phoneAlerts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { msg } from "gt-react";

import { takeUses } from "../forkUse";
import { watchUses } from "../forkUseWatch";
import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import type { MessageResolver } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSummaries } from "../state/presentation";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { serverEnvironment } from "../state/server";
import { environmentShell } from "../state/shell";
import {
  environmentOfScope,
  isLooking,
  chatThreadOf,
  phoneAlertsChatKey,
  INPUT_WINDOW_MS,
  type AlertThreadState,
  isStaleAlert,
  listenForPresence,
  type PersonInput,
  RENEW_EVERY_MS,
  pushScope,
  syncSubscription,
  threadAlertTag,
} from "./phoneAlerts.logic";

const SETTING_KEY = "t3code:fork:phone-alerts";
const PhoneAlertsSetting = Schema.Struct({ on: Schema.Boolean, finished: Schema.Boolean });
type PhoneAlertsSetting = typeof PhoneAlertsSetting.Type;
const OFF: PhoneAlertsSetting = { on: false, finished: false };

const COPY_CACHE = "t3code-phone-alert-copy";
const COPY_URL = "/push/copy.json";

export type PhoneAlertsSupport =
  /** The desktop app: its own notifications, untouched. */
  | "desktop"
  /** Safari outside the Home Screen app: no Push API until Tundra is added there. */
  | "home-screen"
  | "unsupported"
  | "supported";

export interface PhoneAlertsStatus {
  readonly support: PhoneAlertsSupport;
  readonly setting: PhoneAlertsSetting;
  readonly permission: NotificationPermission | "unknown";
  /** Servers this device could not subscribe with, by label. */
  readonly unreachable: ReadonlyArray<string>;
  readonly unreachableIds: ReadonlyArray<EnvironmentId>;
  readonly busy: boolean;
}

const supportOf = (): PhoneAlertsSupport => {
  if (window.desktopBridge !== undefined) return "desktop";
  if (!window.isSecureContext || !("serviceWorker" in navigator)) return "unsupported";
  if (!("PushManager" in window) || typeof Notification === "undefined") {
    // iPadOS and iOS Safari expose `standalone` and grant Push only to the Home Screen app.
    return "standalone" in navigator && navigator.standalone === false
      ? "home-screen"
      : "unsupported";
  }
  return "supported";
};

const permissionOf = (): PhoneAlertsStatus["permission"] =>
  typeof Notification === "undefined" ? "unknown" : Notification.permission;

const readSetting = () => readLocalStorageValue(SETTING_KEY, OFF, PhoneAlertsSetting);

export const phoneAlertsStatusAtom = Atom.make<PhoneAlertsStatus>({
  support: "unsupported",
  setting: OFF,
  permission: "unknown",
  unreachable: [],
  unreachableIds: [],
  busy: false,
}).pipe(Atom.keepAlive);

const setStatus = (registry: AtomRegistry.AtomRegistry, patch: Partial<PhoneAlertsStatus>) =>
  registry.set(phoneAlertsStatusAtom, {
    ...registry.get(phoneAlertsStatusAtom),
    support: supportOf(),
    setting: readSetting(),
    permission: permissionOf(),
    ...patch,
  });

const labelOf = (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId) =>
  registry
    .get(environmentSummaries.environmentsAtom)
    .find((environment) => environment.environmentId === environmentId)?.environmentLabel ??
  environmentId;

const writeCopy = async (m: MessageResolver) => {
  const copy = {
    answer: m(msg("Waiting for your answer")),
    approval: m(msg("Waiting for your approval")),
    failed: m(msg("The run failed")),
    question: m(msg("Has a question for you")),
    finished: m(msg("Finished")),
    test: m(msg("Alerts reach this device.")),
  };
  try {
    const cache = await caches.open(COPY_CACHE);
    await cache.put(
      COPY_URL,
      new Response(JSON.stringify(copy), { headers: { "content-type": "application/json" } }),
    );
  } catch {
    // Without Cache Storage the worker writes its English words.
  }
};

/** Resolves once the worker is active; a worker that turns redundant ends the wait as a failure. */
export const activated = (registration: ServiceWorkerRegistration) =>
  new Promise<void>((resolve, reject) => {
    const worker = registration.installing ?? registration.waiting ?? registration.active;
    if (worker === null || worker.state === "activated") return resolve();
    const onChange = () => {
      if (worker.state !== "activated" && worker.state !== "redundant") return;
      worker.removeEventListener("statechange", onChange);
      if (worker.state === "activated") resolve();
      else reject(new Error("The alerts worker turned redundant before it was active."));
    };
    worker.addEventListener("statechange", onChange);
  });

/** One server's registration, its worker active, and a look for a newer one. */
export const registerWorker = async (scope: string) => {
  const registration = await navigator.serviceWorker.register("/sw.js", { scope });
  await activated(registration);
  // register() keeps the worker it finds, and no page opens inside this scope: without this, the
  // browser looks for a new worker only after a push, once a day. A look that fails (out of reach, a
  // sw.js that does not parse) leaves the old one, which still shows alerts.
  void registration
    .update()
    .catch((error: unknown) =>
      console.warn("[phone-alerts] Could not look for a newer alerts worker.", error),
    );
  return registration;
};

const isPhoneAlertsError = Schema.is(PhoneAlertsError);

const command = <A, E, W>(
  registry: AtomRegistry.AtomRegistry,
  run: Parameters<typeof runAtomCommand<W, A, E>>[1],
  input: W,
) => runAtomCommand(registry, run, input, { reportFailure: false });

const subscribeWith = (
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  finished: boolean,
) =>
  syncSubscription(
    {
      publicKey: async () => {
        const key = await command(registry, serverEnvironment.phoneAlertsPublicKey, {
          environmentId,
          input: {},
        });
        return key._tag === "Success" ? key.value.publicKey : null;
      },
      register: registerWorker,
      save: async (input) => {
        const saved = await command(registry, serverEnvironment.phoneAlertsSubscribe, {
          environmentId,
          input,
        });
        if (saved._tag === "Success") return "saved";
        const error = squashAtomCommandFailure(saved);
        return isPhoneAlertsError(error) && error.staleKey === true ? "stale" : "failed";
      },
    },
    environmentId,
    finished,
  );

/** Subscribes with these servers; the status names every one not reached, until it is. */
const subscribeAll = async (
  registry: AtomRegistry.AtomRegistry,
  environmentIds: ReadonlyArray<EnvironmentId>,
) => {
  const { finished } = readSetting();
  const results = await Promise.all(
    environmentIds.map(async (environmentId) => ({
      environmentId,
      ok: await subscribeWith(registry, environmentId, finished).catch((error: unknown) => {
        console.warn("[phone-alerts] Could not subscribe with a server.", error);
        return false;
      }),
    })),
  );
  const unreachable = new Set(registry.get(phoneAlertsStatusAtom).unreachableIds);
  for (const result of results) {
    if (result.ok) unreachable.delete(result.environmentId);
    else unreachable.add(result.environmentId);
  }
  setUnreachable(registry, unreachable);
};

/** Servers in the catalog that are not connected now (asleep, say): named, and subscribed on connect. */
const markDisconnected = (registry: AtomRegistry.AtomRegistry) => {
  const connected = new Set(registry.get(environmentSummaries.connectedEnvironmentIdsAtom));
  const unreachable = new Set(registry.get(phoneAlertsStatusAtom).unreachableIds);
  for (const id of registry.get(environmentSummaries.environmentIdsAtom)) {
    if (!connected.has(id)) unreachable.add(id);
  }
  setUnreachable(registry, unreachable);
};

const setUnreachable = (registry: AtomRegistry.AtomRegistry, ids: ReadonlySet<EnvironmentId>) =>
  setStatus(registry, {
    unreachableIds: [...ids],
    unreachable: [...ids].map((id) => labelOf(registry, id)),
  });

const pushRegistrations = async () =>
  (await navigator.serviceWorker.getRegistrations()).filter(
    (registration) => environmentOfScope(registration.scope) !== null,
  );

/** Asks for permission (this must run in the tap's handler), then subscribes with every connected server. */
export const turnPhoneAlertsOn = async (m: MessageResolver, finished = readSetting().finished) => {
  const registry = appAtomRegistry;
  if (supportOf() !== "supported") return;
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    setStatus(registry, {});
    return;
  }
  writeLocalStorageValue(SETTING_KEY, { on: true, finished }, OFF, PhoneAlertsSetting);
  setStatus(registry, { busy: true, unreachable: [], unreachableIds: [] });
  try {
    await writeCopy(m);
    markDisconnected(registry);
    await subscribeAll(registry, registry.get(environmentSummaries.connectedEnvironmentIdsAtom));
  } finally {
    setStatus(registry, { busy: false });
  }
};

export const turnPhoneAlertsOff = async () => {
  const registry = appAtomRegistry;
  writeLocalStorageValue(SETTING_KEY, OFF, OFF, PhoneAlertsSetting);
  setStatus(registry, { busy: true });
  try {
    for (const registration of await pushRegistrations()) {
      const environmentId = environmentOfScope(registration.scope);
      const subscription = await registration.pushManager.getSubscription();
      if (subscription !== null && environmentId !== null) {
        // A server that cannot be reached keeps the row until its 30 days run out; the browser's
        // own subscription goes now, so nothing reaches this device either way.
        await command(registry, serverEnvironment.phoneAlertsUnsubscribe, {
          environmentId: EnvironmentId.make(environmentId),
          input: { endpoint: subscription.endpoint },
        });
        await subscription.unsubscribe();
      }
      await registration.unregister();
    }
  } finally {
    setStatus(registry, { busy: false, unreachable: [], unreachableIds: [] });
  }
};

/** This device's own subscription with one server, if it has one. */
const ownEndpoint = async (environmentId: EnvironmentId): Promise<string | null> => {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration(pushScope(environmentId));
  const subscription = await registration?.pushManager.getSubscription();
  return subscription?.endpoint ?? null;
};

/** What otherDevicesAlerts asks of servers and of this device; a test passes its own. */
export interface OtherDevicesSource {
  readonly servers: () => ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly connected: boolean;
  }>;
  readonly ownEndpoint: (environmentId: EnvironmentId) => Promise<string | null>;
  /** The server's count of subscriptions but this one; null when it refused or did not answer. */
  readonly others: (
    environmentId: EnvironmentId,
    input: { readonly endpoint: string | null; readonly apply: boolean },
  ) => Promise<number | null>;
}

const otherDevicesSourceOf = (registry: AtomRegistry.AtomRegistry): OtherDevicesSource => ({
  servers: () => {
    const connected = new Set(registry.get(environmentSummaries.connectedEnvironmentIdsAtom));
    return registry.get(environmentSummaries.environmentIdsAtom).map((environmentId) => ({
      environmentId,
      label: labelOf(registry, environmentId),
      connected: connected.has(environmentId),
    }));
  },
  ownEndpoint,
  others: async (environmentId, input) => {
    const result = await command(registry, serverEnvironment.phoneAlertsOthers, {
      environmentId,
      input,
    });
    return result._tag === "Success" ? result.value.count : null;
  },
});

/**
 * "Turn off alerts on my other devices": every subscription but this device's own, on every
 * server in the catalog; counted only unless `apply`. A server not connected, or not answering, is
 * named in `failed`; one connected that refused or did not answer, in `unanswered` too.
 */
export const otherDevicesAlerts = async (
  apply: boolean,
  source: OtherDevicesSource = otherDevicesSourceOf(appAtomRegistry),
): Promise<{
  readonly count: number;
  /** Servers that answered, removing something or not. */
  readonly answered: number;
  readonly failed: ReadonlyArray<string>;
  readonly unanswered: ReadonlyArray<string>;
}> => {
  let count = 0;
  let answered = 0;
  const failed: Array<string> = [];
  const unanswered: Array<string> = [];
  for (const server of source.servers()) {
    if (!server.connected) {
      failed.push(server.label);
      continue;
    }
    // A failed read of this device's own subscription skips the server, counted as unanswered:
    // with no endpoint, the server would remove this device too.
    const own = await source.ownEndpoint(server.environmentId).then(
      (endpoint) => ({ endpoint }),
      (error: unknown) => {
        console.warn("[phone-alerts] Could not read this device's subscription.", error);
        return null;
      },
    );
    const removed =
      own === null
        ? null
        : await source.others(server.environmentId, { endpoint: own.endpoint, apply });
    if (removed === null) {
      failed.push(server.label);
      unanswered.push(server.label);
    } else {
      count += removed;
      answered += 1;
    }
  }
  return { count, answered, failed, unanswered };
};

/** Sends one alert from every server this device is subscribed with: which sent it, which failed. */
export const sendTestAlert = async (): Promise<{
  readonly sent: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<string>;
}> => {
  const registry = appAtomRegistry;
  const sent: Array<string> = [];
  const failed: Array<string> = [];
  for (const registration of await pushRegistrations()) {
    const environmentId = environmentOfScope(registration.scope);
    const subscription = await registration.pushManager.getSubscription();
    if (environmentId === null || subscription === null) continue;
    const id = EnvironmentId.make(environmentId);
    const result = await command(registry, serverEnvironment.phoneAlertsTest, {
      environmentId: id,
      input: { endpoint: subscription.endpoint },
    });
    if (result._tag === "Success" && result.value.outcome === "sent")
      sent.push(labelOf(registry, id));
    else failed.push(labelOf(registry, id));
  }
  return { sent, failed };
};

const closeThreadAlerts = async (tag: string) => {
  for (const registration of await pushRegistrations()) {
    for (const notification of await registration.getNotifications({ tag })) notification.close();
  }
};

/** The servers `startPhoneAlerts` tells this device is in use; a test passes its own. */
export interface PhoneAlertsPresenceServer {
  readonly connected: () => ReadonlyArray<EnvironmentId>;
  /**
   * The one server told of uses (use counter): the one that serves the app, else (a desktop app
   * with Local environment off) the service that shares its T3 home. Null where there is none, and
   * until the desktop app has said which service that is.
   */
  readonly local: () => EnvironmentId | null;
  readonly onConnectedChange: (listener: () => void) => () => void;
  readonly inUse: (environmentId: EnvironmentId, input: PhoneAlertsInUseInput) => void;
  /** A time in the device's clock, as that server's clock reads it. */
  readonly toServerClock: (environmentId: EnvironmentId, clientMs: number) => number;
}

const presenceServerOf = (registry: AtomRegistry.AtomRegistry): PhoneAlertsPresenceServer => {
  const warned = new Set<EnvironmentId>();
  return {
    connected: () => registry.get(environmentSummaries.connectedEnvironmentIdsAtom),
    local: () => registry.get(localEnvironmentIdAtom),
    onConnectedChange: (listener) =>
      registry.subscribe(environmentSummaries.connectedEnvironmentIdsAtom, listener),
    inUse: (environmentId, input) => {
      // Not awaited: a lost renewal only lets the lease run out sooner, which errs toward an
      // alert. A failure warns once per server.
      void command(registry, serverEnvironment.phoneAlertsInUse, { environmentId, input }).then(
        (result) => {
          if (result._tag === "Success") warned.delete(environmentId);
          else if (!warned.has(environmentId)) {
            warned.add(environmentId);
            console.warn(
              "[phone-alerts] A server did not take this device's in-use.",
              environmentId,
            );
          }
        },
      );
    },
    toServerClock,
  };
};

/**
 * Starts the device's side: the subscription again on every start and for each server that
 * connects, whether it is in use and what it saw, a tap's thread, and closing alerts once seen.
 */
export const startPhoneAlerts = (
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
  m: MessageResolver,
  server: PhoneAlertsPresenceServer = presenceServerOf(registry),
): (() => void) => {
  const stops: Array<() => void> = [watchUses(router)];
  setStatus(registry, {});
  const pushing = supportOf() === "supported";

  // A tap on an alert: the worker posts the thread to an open window instead of opening one.
  if ("serviceWorker" in navigator) {
    const onMessage = (event: MessageEvent) => {
      const data: unknown = event.data;
      if (
        typeof data !== "object" ||
        data === null ||
        !("type" in data) ||
        data.type !== "t3code:phone-alert-open"
      ) {
        return;
      }
      const environmentId = "environmentId" in data ? data.environmentId : undefined;
      const threadId = "threadId" in data ? data.threadId : undefined;
      if (typeof environmentId !== "string" || typeof threadId !== "string") return;
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: {
          environmentId: EnvironmentId.make(environmentId),
          threadId: ThreadId.make(threadId),
        },
      });
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    stops.push(() => navigator.serviceWorker.removeEventListener("message", onMessage));
  }

  // The subscription follows the session: sent again now, and each time a server (re)connects, so
  // a reconnect with a new session carries it, and a Mac asleep when alerts were turned on is added.
  if (pushing) {
    if (readSetting().on) void writeCopy(m);
    let connected = new Set<EnvironmentId>();
    stops.push(
      registry.subscribe(
        environmentSummaries.connectedEnvironmentIdsAtom,
        (ids) => {
          const arrived = ids.filter((id) => !connected.has(id));
          connected = new Set(ids);
          if (!readSetting().on || Notification.permission !== "granted") return;
          markDisconnected(registry);
          if (arrived.length > 0) void subscribeAll(registry, arrived);
        },
        { immediate: true },
      ),
    );
  }

  // In use (on screen, an input in the last 2 minutes): an `inUse` to every connected server at
  // once, then every 30 s, each renewing the lease every alert is held under there. Nothing is sent
  // when the use ends: the lease runs out. A deliberate input in a thread's own chat is a seen for
  // that thread, sent to its server at once (at most every 2 s), on a thread change, and on hide.
  let lastInputAt: number | null = null;
  let lastSentAt: number | null = null;
  let lastShownKey: string | null = null;
  let lastFlushAt = 0;
  // Seens not yet sent, by thread: the time of the input, in the device's clock.
  const pendingSeen = new Map<
    string,
    { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly at: number }
  >();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  const shown = () => {
    const params = (router.state.matches.at(-1)?.params ?? {}) as {
      environmentId?: string;
      threadId?: string;
    };
    if (params.environmentId === undefined || params.threadId === undefined) return null;
    const environmentId = EnvironmentId.make(params.environmentId);
    const threadId = ThreadId.make(params.threadId);
    return { environmentId, threadId, key: phoneAlertsChatKey(environmentId, threadId) };
  };
  const inUseNow = () =>
    isLooking({ visible: document.visibilityState === "visible", lastInputAt, now: Date.now() });
  /** Every pending seen to its own server; `active` false renews nothing. */
  const flush = (active: boolean) => {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    lastFlushAt = Date.now();
    for (const seen of pendingSeen.values()) {
      server.inUse(seen.environmentId, {
        threadId: seen.threadId,
        seenAt: Math.max(0, Math.round(server.toServerClock(seen.environmentId, seen.at))),
        active,
      });
    }
    pendingSeen.clear();
  };
  /** The uses counted since the last message, taken only by a message that goes to `local`. */
  const usesPart = () => {
    const counts = takeUses();
    if (counts.length === 0) return null;
    return { uses: { touch: window.matchMedia("(pointer: coarse)").matches, counts } };
  };
  const renew = () => {
    const local = server.local();
    for (const environmentId of server.connected()) {
      const uses = environmentId === local ? usesPart() : null;
      server.inUse(environmentId, { threadId: null, seenAt: null, active: true, ...uses });
    }
    lastSentAt = Date.now();
  };
  /** As Tundra is hidden: the uses the next renewal would have carried. */
  const sendLastUses = () => {
    const local = server.local();
    if (local === null || !server.connected().includes(local)) return;
    const uses = usesPart();
    if (uses !== null) {
      server.inUse(local, { threadId: null, seenAt: null, active: false, ...uses });
    }
  };
  const tick = () => {
    clearTimeout(timer);
    const now = Date.now();
    if (!inUseNow() || lastInputAt === null) {
      lastSentAt = null;
      // Back in use, the shown thread's alerts are closed again.
      lastShownKey = null;
      return;
    }
    const here = shown();
    if (here !== null && here.key !== lastShownKey && pushing) {
      // Seen here: its alerts on this device go.
      const tag = threadAlertTag(here.environmentId, here.threadId);
      void closeThreadAlerts(tag).catch((error: unknown) =>
        console.warn("[phone-alerts] Could not close a seen alert.", error),
      );
    }
    // A change of thread sends the seen still pending for the thread left.
    if (lastShownKey !== null && here?.key !== lastShownKey && pendingSeen.size > 0) flush(true);
    lastShownKey = here?.key ?? null;
    if (lastSentAt === null || now - lastSentAt >= RENEW_EVERY_MS) renew();
    const next = Math.min((lastSentAt ?? now) + RENEW_EVERY_MS, lastInputAt + INPUT_WINDOW_MS);
    timer = setTimeout(tick, Math.max(0, next - now));
  };
  const onInput = (event: Event, kind: PersonInput) => {
    const now = Date.now();
    lastInputAt = now;
    const chat = kind === "deliberate" ? chatThreadOf(event.target) : null;
    if (chat !== null) {
      const environmentId = EnvironmentId.make(chat.environmentId);
      const threadId = ThreadId.make(chat.threadId);
      pendingSeen.set(phoneAlertsChatKey(environmentId, threadId), {
        environmentId,
        threadId,
        at: now,
      });
    }
    if (lastSentAt === null) tick();
    if (pendingSeen.size === 0) return;
    // At once, at most every 2 s: the rest go with the next flush, which a timer brings.
    if (now - lastFlushAt >= 2_000) flush(inUseNow());
    else if (flushTimer === undefined) {
      flushTimer = setTimeout(() => flush(inUseNow()), lastFlushAt + 2_000 - now);
    }
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") {
      tick();
      if (pushing) void closeStaleAlerts(registry);
      return;
    }
    // Best effort: an input just before hiding is not lost. It renews nothing.
    flush(false);
    sendLastUses();
    clearTimeout(timer);
    lastSentAt = null;
    lastShownKey = null;
  };
  const stopListening = listenForPresence(window, onInput);
  document.addEventListener("visibilitychange", onVisible);
  stops.push(router.subscribe("onResolved", () => tick()));
  stops.push(
    server.onConnectedChange(() => {
      // A server that connects while this device is still in use hears so at once; one that
      // connects after the use ended hears nothing.
      if (inUseNow()) renew();
      tick();
    }),
  );
  stops.push(() => {
    stopListening();
    document.removeEventListener("visibilitychange", onVisible);
    clearTimeout(timer);
    clearTimeout(flushTimer);
  });
  tick();
  if (pushing) void closeStaleAlerts(registry);

  return () => {
    for (const stop of stops) stop();
  };
};

// Chromium and WebKit stamp an alert with when it was shown; the DOM typings leave it out.
const shownAt = (notification: Notification) => {
  const stamped: unknown = Reflect.get(notification, "timestamp");
  return typeof stamped === "number" ? stamped : Number.POSITIVE_INFINITY;
};

/** What closeStaleAlerts reads: the shown alerts, and each one's thread; a test passes its own. */
export interface StaleAlertsSource {
  readonly registrations: () => Promise<
    ReadonlyArray<{ readonly getNotifications: () => Promise<ReadonlyArray<Notification>> }>
  >;
  readonly threadOf: (
    environmentId: EnvironmentId,
    threadId: string,
  ) => AlertThreadState | undefined | "unknown";
}

const staleAlertsSourceOf = (registry: AtomRegistry.AtomRegistry): StaleAlertsSource => ({
  registrations: pushRegistrations,
  threadOf: (environmentId, threadId) => {
    const shell = registry.get(environmentShell.stateValueAtom(environmentId));
    // A server not loaded yet says nothing either way.
    if (Option.isNone(shell.snapshot)) return "unknown";
    const thread = shell.snapshot.value.threads.find((t) => t.id === threadId);
    return thread === undefined
      ? undefined
      : {
          archived: thread.archivedAt !== null,
          visitedAt:
            thread.lastVisitedAt == null ? null : DateTime.toEpochMillis(thread.lastVisitedAt),
          hasOwnRequest: thread.pendingRuntimeRequest !== null,
        };
  },
});

/**
 * Tundra opened: closes alerts whose thread no longer waits. A thread visited since the alert came,
 * on any device, or gone or archived, is stale; so is a wait whose request is answered.
 */
export const closeStaleAlerts = (
  registry: AtomRegistry.AtomRegistry,
  source: StaleAlertsSource = staleAlertsSourceOf(registry),
) =>
  (async () => {
    for (const registration of await source.registrations()) {
      for (const notification of await registration.getNotifications()) {
        const data: { environmentId?: unknown; threadId?: unknown; waitsOn?: unknown } =
          notification.data ?? {};
        if (typeof data.environmentId !== "string" || typeof data.threadId !== "string") continue;
        const thread = source.threadOf(EnvironmentId.make(data.environmentId), data.threadId);
        if (thread === "unknown") continue;
        if (isStaleAlert({ waitsOn: data.waitsOn, shownAt: shownAt(notification) }, thread)) {
          notification.close();
        }
      }
    }
  })().catch((error: unknown) =>
    console.warn("[phone-alerts] Could not close stale alerts.", error),
  );
