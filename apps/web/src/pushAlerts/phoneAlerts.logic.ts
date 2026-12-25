// Fork-only (FORK.md, "Phone alerts"): the rules the browser glue in phoneAlerts.ts follows.

/** A device counts as in use only with a key, press, touch, wheel or pointer move this recently. */
export const INPUT_WINDOW_MS = 2 * 60_000;

export interface LookingInput {
  readonly visible: boolean;
  /** Epoch ms of the last key, press, touch, wheel or pointer move; null before any. */
  readonly lastInputAt: number | null;
  readonly now: number;
}

/**
 * Whether this device is in use: shown, and touched in the last 2
 * minutes. The owner often sends, leaves the thread up on a desk or a tablet, and takes the phone.
 */
export const isLooking = (input: LookingInput): boolean =>
  input.visible &&
  input.lastInputAt !== null &&
  // A last input in the future (the clock was set back) counts as none.
  input.lastInputAt <= input.now &&
  input.now - input.lastInputAt < INPUT_WINDOW_MS;

/** A device in use says so this often; the server's lease runs out 45 s after the last one. */
export const RENEW_EVERY_MS = 30_000;

/** One registration per server: a subscription belongs to a registration, each with its server's key. */
export const pushScope = (environmentId: string) => `/push/${encodeURIComponent(environmentId)}/`;

export const environmentOfScope = (scope: string): string | null => {
  const match = /\/push\/([^/]+)\/$/.exec(new URL(scope, "https://scope.invalid").pathname);
  return match?.[1] === undefined ? null : decodeURIComponent(match[1]);
};

export const threadAlertTag = (environmentId: string, threadId: string) =>
  `thread:${environmentId}:${threadId}`;

const base64url = (bytes: ArrayBuffer | null) =>
  bytes === null
    ? null
    : btoa(String.fromCharCode(...new Uint8Array(bytes)))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");

/** Whether a browser subscription was made with this server key (base64url, as the server gives it). */
export const subscribedWithKey = (
  subscription: Pick<PushSubscription, "options">,
  publicKey: string,
) => base64url(subscription.options.applicationServerKey) === publicKey;

/** Whether the Settings rows show: a touch screen or an installed web app, never the desktop app. */
export const showsPhoneAlertsRow = () =>
  typeof window !== "undefined" &&
  window.desktopBridge === undefined &&
  (window.matchMedia("(pointer: coarse)").matches ||
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true));

export interface SubscriptionSync {
  /** The server's key; null when it cannot be reached. */
  readonly publicKey: () => Promise<string | null>;
  readonly register: (scope: string) => Promise<{ readonly pushManager: PushManager }>;
  readonly save: (input: {
    readonly endpoint: string;
    readonly p256dh: string;
    readonly auth: string;
    readonly publicKey: string;
    readonly finished: boolean;
  }) => Promise<"saved" | "stale" | "failed">;
}

/**
 * Subscribes this device with one server, in that server's own registration and with its key, and
 * tells the server. Run on every start: an unchanged subscription is sent again, so the server's
 * row follows today's session; one made with an older key is replaced.
 */
export const syncSubscription = async (
  sync: SubscriptionSync,
  environmentId: string,
  finished: boolean,
  retried = false,
): Promise<boolean> => {
  const publicKey = await sync.publicKey();
  if (publicKey === null) return false;
  const { pushManager } = await sync.register(pushScope(environmentId));
  let subscription = await pushManager.getSubscription();
  if (subscription !== null && !subscribedWithKey(subscription, publicKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  });
  const keys = subscription.toJSON().keys;
  if (keys?.p256dh === undefined || keys.auth === undefined) return false;
  const saved = await sync.save({
    endpoint: subscription.endpoint,
    p256dh: keys.p256dh,
    auth: keys.auth,
    publicKey,
    finished,
  });
  // The server's key changed between the two calls: once more, with the new one.
  if (saved === "stale" && !retried) {
    await subscription.unsubscribe();
    return syncSubscription(sync, environmentId, finished, true);
  }
  return saved === "saved";
};

/** What closeStaleAlerts reads of an alert's thread in the app's shell snapshot. */
export interface AlertThreadState {
  readonly archived: boolean;
  /** Epoch ms of the last visit on any device; null before one. */
  readonly visitedAt: number | null;
  readonly hasOwnRequest: boolean;
}

/**
 * Whether an alert on this device no longer stands: its thread gone or archived, visited since it
 * came (on any device), or, for a wait on the thread's own request, that request answered. A
 * child's approval or a background task's wait (`waitsOn` "other") is not visible as a request
 * here, so it stands until visited.
 */
export const isStaleAlert = (
  alert: { readonly waitsOn?: unknown; readonly shownAt: number },
  thread: AlertThreadState | undefined,
): boolean =>
  thread === undefined ||
  thread.archived ||
  (thread.visitedAt !== null && thread.visitedAt >= alert.shownAt) ||
  (alert.waitsOn === "request" && !thread.hasOwnRequest);

/** A key, press, touch or wheel: a person acting on what is under it. A move only extends the use. */
export type PersonInput = "deliberate" | "move";

/**
 * Whether a `pointermove` moved the pointer on screen. WebKit sends trusted moves at one position
 * while content scrolls under a resting pointer (WebKit 26.4 sent 21 for 20 scrolls by code; with
 * the guard, none counted); Chromium sends none.
 */
export const pointerMoved = (
  last: { readonly x: number; readonly y: number } | null,
  event: { readonly screenX: number; readonly screenY: number },
) => last === null || last.x !== event.screenX || last.y !== event.screenY;

/**
 * Calls `onInput` for what only a person does. Not `scroll`: a streaming reply scrolls by code, and
 * Chromium marks that trusted, so a Mac left on it would hold every alert. A script's own events
 * (`isTrusted` false) never count, nor a move that left the pointer where it was.
 */
export const listenForPresence = (
  target: EventTarget,
  onInput: (event: Event, kind: PersonInput) => void,
): (() => void) => {
  let lastPointer: { readonly x: number; readonly y: number } | null = null;
  const onEvent = (event: Event) => {
    if (!event.isTrusted) return;
    if (event.type !== "pointermove") {
      return onInput(event, isShortcutOrModifier(event) ? "move" : "deliberate");
    }
    if (!(event instanceof PointerEvent) || !pointerMoved(lastPointer, event)) return;
    lastPointer = { x: event.screenX, y: event.screenY };
    onInput(event, "move");
  };
  const events = ["keydown", "pointerdown", "pointermove", "touchstart", "wheel"] as const;
  for (const name of events) {
    target.addEventListener(name, onEvent, { capture: true, passive: true });
  }
  return () => {
    for (const name of events) target.removeEventListener(name, onEvent, { capture: true });
  };
};

/** The key a chat's `data-phone-alerts-chat` holds: the thread an input in it counts as seen. */
export const phoneAlertsChatKey = (environmentId: string, threadId: string) =>
  `${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;

/**
 * The thread whose chat (messages, question card or composer) an input landed in; null outside
 * every chat. A side chat or a subagent in the panel, or a workflow's thread, names itself.
 */
export const chatThreadOf = (target: EventTarget | null) => {
  const key =
    target instanceof Element
      ? target.closest<HTMLElement>("[data-phone-alerts-chat]")?.dataset.phoneAlertsChat
      : undefined;
  const [environmentId, threadId, extra] = (key ?? "").split("/");
  if (!environmentId || !threadId || extra !== undefined) return null;
  return {
    environmentId: decodeURIComponent(environmentId),
    threadId: decodeURIComponent(threadId),
  };
};

/** A key press that only a modifier makes, or one held with meta or ctrl: use, not a seen. */
const isShortcutOrModifier = (event: Event) =>
  event instanceof KeyboardEvent &&
  (event.metaKey ||
    event.ctrlKey ||
    ["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn"].includes(event.key));
