// oxlint-disable effecttsgo/node-builtin-import -- a plain HTTP server and a temp profile for a browser the test launches, outside any Effect runtime.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { type BrowserContext, chromium, type Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";

// The real public/sw.js in Chromium: a push the browser delivers (DevTools'
// ServiceWorker.deliverPushMessage, as decrypted by the push stack) shows the alert, and a tap
// sends the thread to an open window. Full Chromium, not the browser project's headless shell:
// the shell refuses notification permission.

const SW_SOURCE = new URL("../../public/sw.js", import.meta.url);

let server: NodeHttp.Server;
let origin: string;
let profile: string;
let context: BrowserContext;
let page: Page;

beforeAll(async () => {
  const source = await NodeFSP.readFile(SW_SOURCE, "utf8");
  server = NodeHttp.createServer((request, response) => {
    if (request.url === "/sw.js") {
      response.setHeader("content-type", "text/javascript");
      response.end(source);
      return;
    }
    response.setHeader("content-type", "text/html");
    response.end("<!doctype html><title>Tundra</title>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  origin = `http://localhost:${address.port}`;
  profile = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-sw-test-"));
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    // Without these, Chrome on macOS hands each alert to the system's Notification Center: a test
    // would post banners on the machine running it, and macOS drops some of them.
    args: ["--disable-features=NativeNotifications,SystemNotifications"],
  });
  await context.grantPermissions(["notifications"], { origin });
  page = context.pages()[0] ?? (await context.newPage());
  await page.goto(`${origin}/`);
});

afterAll(async () => {
  await context?.close();
  await new Promise((resolve) => server?.close(resolve));
  if (profile) await NodeFSP.rm(profile, { recursive: true, force: true });
});

const register = (scope: string) =>
  page.evaluate(async (scope) => {
    const registration = await navigator.serviceWorker.register("/sw.js", { scope });
    await new Promise<void>((resolve) => {
      const worker = registration.installing ?? registration.waiting ?? registration.active;
      if (worker === null || worker.state === "activated") return resolve();
      worker.addEventListener("statechange", () => worker.state === "activated" && resolve());
    });
  }, scope);

const deliver = async (scope: string, data: string) => {
  // A session per push, left attached: detaching straight after deliverPushMessage can drop it.
  const cdp = await context.newCDPSession(page);
  const registrations = new Promise<ReadonlyArray<{ registrationId: string; scopeURL: string }>>(
    (resolve) => cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => resolve(e.registrations)),
  );
  await cdp.send("ServiceWorker.enable");
  const registration = (await registrations).find((r) => r.scopeURL === `${origin}${scope}`);
  if (registration === undefined) throw new Error(`no registration for ${scope}`);
  await cdp.send("ServiceWorker.deliverPushMessage", {
    origin,
    registrationId: registration.registrationId,
    data,
  });
};

const notificationsOf = (scope: string) =>
  page.evaluate(async (scope) => {
    const registration = await navigator.serviceWorker.getRegistration(scope);
    return ((await registration?.getNotifications()) ?? []).map((n) => ({
      title: n.title,
      body: n.body,
      tag: n.tag,
      renotify: (n as Notification & { renotify?: boolean }).renotify,
      data: n.data as unknown,
    }));
  }, scope);

/**
 * The worker's showNotification settles in its own process, after the DevTools call returns.
 * Chromium drops an alert's record when the alerts are listed in the milliseconds between that
 * record and its display: the worker had shown it, and the list stayed empty for good. So the
 * looks are far apart, and the first one is let go: it would come too soon.
 */
const shown = async (scope: string) => {
  let looks = 0;
  await expect
    .poll(async () => (looks++ === 0 ? 0 : (await notificationsOf(scope)).length), {
      interval: 250,
      timeout: 5_000,
    })
    .toBeGreaterThan(0);
  return notificationsOf(scope);
};

const closeAll = (scope: string) =>
  page.evaluate(async (scope) => {
    const registration = await navigator.serviceWorker.getRegistration(scope);
    for (const n of (await registration?.getNotifications()) ?? []) n.close();
  }, scope);

const payload = {
  v: 1,
  kind: "question",
  environmentId: "env-a",
  threadId: "thread-1",
  title: "Release notes",
  detail: "Q4, ship order",
  question: "Parser first, or exporter?\n• Parser\n• Exporter",
  more: 1,
  tag: "thread:env-a:thread-1",
};

it("shows a delivered push as the thread's alert, sounding again for the same thread", async () => {
  await register("/push/env-a/");
  await deliver("/push/env-a/", JSON.stringify(payload));
  expect(await shown("/push/env-a/")).toEqual([
    {
      title: "Release notes",
      body: "Q4, ship order (+1): Parser first, or exporter?\n• Parser\n• Exporter",
      tag: "thread:env-a:thread-1",
      renotify: true,
      data: { kind: "question", environmentId: "env-a", threadId: "thread-1" },
    },
  ]);
  await closeAll("/push/env-a/");
});

it("names the question of a server that sends no more than its key words", async () => {
  await deliver("/push/env-a/", JSON.stringify({ ...payload, question: undefined }));
  expect((await shown("/push/env-a/"))[0]?.body).toBe(
    "Has a question for you: Q4, ship order (+1)",
  );
  await closeAll("/push/env-a/");
});

it("writes the alert in the app's words when the app stored them", async () => {
  await page.evaluate(async () => {
    const cache = await caches.open("t3code-phone-alert-copy");
    await cache.put(
      "/push/copy.json",
      new Response(JSON.stringify({ approval: "Attend ton accord" })),
    );
  });
  await deliver(
    "/push/env-a/",
    JSON.stringify({ ...payload, kind: "approval", detail: undefined, question: undefined }),
  );
  expect((await shown("/push/env-a/"))[0]?.body).toBe("Attend ton accord");
  await closeAll("/push/env-a/");
  await page.evaluate(() => caches.delete("t3code-phone-alert-copy"));
});

it("shows an alert for a push it cannot read, so the browser never counts a silent one", async () => {
  await deliver("/push/env-a/", "not json");
  expect((await shown("/push/env-a/"))[0]).toMatchObject({ title: "Tundra", body: "Tundra" });
  await closeAll("/push/env-a/");
});

it("keeps each server's registration apart", async () => {
  await register("/push/env-b/");
  await deliver(
    "/push/env-b/",
    JSON.stringify({ ...payload, environmentId: "env-b", tag: "thread:env-b:thread-2" }),
  );
  expect((await shown("/push/env-b/")).map((n) => n.tag)).toEqual(["thread:env-b:thread-2"]);
  expect(await notificationsOf("/push/env-a/")).toEqual([]);
  await closeAll("/push/env-b/");
});

it("sends a tapped alert's thread to the open window", async () => {
  await page.evaluate(() => {
    const received: Array<unknown> = [];
    Reflect.set(window, "received", received);
    navigator.serviceWorker.addEventListener("message", (event) => received.push(event.data));
  });
  await deliver("/push/env-a/", JSON.stringify(payload));
  expect(await shown("/push/env-a/")).toHaveLength(1);
  // A tap, as the platform dispatches it. Run in every worker: only env-a's has the alert.
  for (const candidate of context.serviceWorkers()) {
    await candidate.evaluate(async () => {
      // Worker-only globals; the test's DOM typings do not know them.
      const registration: ServiceWorkerRegistration = Reflect.get(self, "registration");
      const NotificationEventOf: new (type: string, init: { notification: Notification }) => Event =
        Reflect.get(self, "NotificationEvent");
      const [notification] = await registration.getNotifications();
      if (notification !== undefined) {
        self.dispatchEvent(new NotificationEventOf("notificationclick", { notification }));
      }
    });
  }
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, "received") as Array<unknown>))
    .toEqual([{ type: "t3code:phone-alert-open", environmentId: "env-a", threadId: "thread-1" }]);
  await expect.poll(() => notificationsOf("/push/env-a/")).toEqual([]);
});
