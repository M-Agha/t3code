// Fork-only (FORK.md, "Phone alerts"): shows the Web Push alerts each server sends, and opens the
// thread on a tap. One registration per server (scope /push/<environmentId>/), so each server's
// key has its own subscription. No fetch handler: the app's loading is untouched.

// The app writes its words here in its own language (apps/web/src/pushAlerts/phoneAlerts.ts);
// these are the fallback.
const COPY_CACHE = "t3code-phone-alert-copy";
const COPY_URL = "/push/copy.json";
const ENGLISH = {
  answer: "Waiting for your answer",
  approval: "Waiting for your approval",
  failed: "The run failed",
  question: "Has a question for you",
  finished: "Finished",
  test: "Alerts reach this device.",
  fallback: "Tundra",
};

const readCopy = async () => {
  try {
    const cache = await caches.open(COPY_CACHE);
    const stored = await cache.match(COPY_URL);
    return stored ? { ...ENGLISH, ...(await stored.json()) } : ENGLISH;
  } catch {
    // No Cache Storage, or a copy that does not parse: the English words still make an alert.
    return ENGLISH;
  }
};

const threadPath = (data) =>
  typeof data?.environmentId === "string" && typeof data?.threadId === "string"
    ? `/${encodeURIComponent(data.environmentId)}/${encodeURIComponent(data.threadId)}`
    : "/";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  // Every push shows something: Safari revokes a subscription whose pushes show nothing.
  event.waitUntil(
    (async () => {
      const copy = await readCopy();
      let data = null;
      try {
        data = event.data ? event.data.json() : null;
      } catch {
        // Unreadable: the generic alert below still shows, so the browser counts no silent push.
        data = null;
      }
      const word = (data && copy[data.kind]) || copy.fallback;
      const more = Number.isInteger(data?.more) && data.more > 0 ? ` (+${data.more})` : "";
      // The question's own words take the place of "Has a question for you". A server older than
      // `question` sends only its label and key words.
      let body = word;
      if (data?.detail) {
        body = data.question
          ? `${data.detail}${more}: ${data.question}`
          : `${word}: ${data.detail}${more}`;
      }
      const tag = typeof data?.tag === "string" ? data.tag : "tundra";
      await self.registration.showNotification(data?.title || copy.fallback, {
        body,
        tag,
        // The same tag replaces an alert in silence; a second wait on a thread must sound again.
        renotify: true,
        icon: "/icon-192x192.png",
        data: {
          kind: data?.kind,
          waitsOn: data?.waitsOn,
          environmentId: data?.environmentId,
          threadId: data?.threadId,
        },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const data = event.notification.data;
      // Tundra's windows may sit outside this registration's scope, so uncontrolled ones count.
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const target = windows.find((client) => client.focused) ?? windows[0];
      if (target === undefined) {
        await self.clients.openWindow(threadPath(data));
        return;
      }
      // Client.postMessage has no target origin (it reaches only that window); its second
      // argument is the transfer list.
      const message = {
        type: "t3code:phone-alert-open",
        environmentId: data?.environmentId,
        threadId: data?.threadId,
      };
      target.postMessage(message, []);
      try {
        await target.focus();
      } catch {
        // Focus needs the tap's activation; the message has already opened the thread.
      }
    })(),
  );
});
