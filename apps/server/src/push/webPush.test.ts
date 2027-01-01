// oxlint-disable-next-line effecttsgo/node-builtin-import -- RFC 8291's vector fixes the server's key pair.
import * as NodeCrypto from "node:crypto";

import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import {
  appleTakes,
  makeStandInPushService,
  makeSubscriber,
} from "./testkit/standInPushService.ts";
import {
  encryptPushPayload,
  generateVapidKeys,
  pushTopic,
  refusePushEndpoint,
  sendPush,
  VAPID_SUBJECT,
} from "./webPush.ts";

const NOW = 1_800_000_000;

it("encrypts RFC 8291's Appendix A message byte for byte", () => {
  const server = NodeCrypto.createECDH("prime256v1");
  server.setPrivateKey(Buffer.from("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", "base64url"));
  const body = encryptPushPayload(
    {
      p256dh:
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    },
    new TextEncoder().encode("When I grow up, I want to be a watermelon"),
    Buffer.from("DGv6ra1nlYgDCS1FRnbzlw", "base64url"),
    server,
  );
  assert.strictEqual(
    body.toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

it.effect(
  "delivers an encrypted push a stand-in push service decrypts, with a valid VAPID token",
  () =>
    Effect.gen(function* () {
      const subscriber = makeSubscriber("https://fcm.googleapis.com/fcm/send/device-a");
      const service = makeStandInPushService([subscriber]);
      const vapid = generateVapidKeys();
      const outcome = yield* sendPush(
        {
          endpoint: subscriber.endpoint,
          keys: subscriber.keys,
          payload: JSON.stringify({ title: "Release notes", body: "Waiting for your answer" }),
          topic: pushTopic("env:thread"),
        },
        vapid,
        NOW,
      ).pipe(Effect.provideService(FetchHttpClient.Fetch, service.fetch));
      assert.deepStrictEqual(outcome, { _tag: "sent" });
      const [delivery] = service.deliveries;
      assert.deepStrictEqual(delivery?.payload, {
        title: "Release notes",
        body: "Waiting for your answer",
      });
      assert.deepStrictEqual(delivery?.claims, {
        aud: "https://fcm.googleapis.com",
        exp: NOW + 12 * 60 * 60,
        sub: VAPID_SUBJECT,
      });
      assert.strictEqual(delivery?.vapidPublicKey, vapid.publicKey);
      assert.strictEqual(delivery?.headers.get("content-encoding"), "aes128gcm");
      assert.strictEqual(delivery?.headers.get("topic"), pushTopic("env:thread"));
      assert.isAtMost(pushTopic("env:thread").length, 32);
      assert.strictEqual(delivery?.redirect, "manual");
      // No trace context leaves for the push service.
      for (const name of ["traceparent", "tracestate", "b3", "x-b3-traceid"]) {
        assert.isNull(delivery?.headers.get(name) ?? null, name);
      }
    }).pipe(Effect.provide(FetchHttpClient.layer)),
);

it.effect("gives up after its retries with a reason that names no address", () =>
  Effect.gen(function* () {
    const subscriber = makeSubscriber("https://fcm.googleapis.com/fcm/send/device-c");
    const service = makeStandInPushService([subscriber]);
    service.answers.set(subscriber.endpoint, [
      "network",
      "network",
      "network",
      "network",
      "network",
      "network",
    ]);
    const fiber = yield* Effect.forkChild(
      sendPush(
        { endpoint: subscriber.endpoint, keys: subscriber.keys, payload: "{}", topic: "t" },
        generateVapidKeys(),
        NOW,
      ).pipe(Effect.provideService(FetchHttpClient.Fetch, service.fetch)),
    );
    for (let step = 0; step < 8; step += 1) yield* TestClock.adjust(Duration.seconds(10));
    const outcome = yield* Fiber.join(fiber);
    assert.deepStrictEqual(outcome, { _tag: "failed", reason: "network error" });
    assert.strictEqual(service.calls.length, 6);
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

it.effect("reads 404 and 410 as a gone subscription, and follows no redirect", () =>
  Effect.gen(function* () {
    const subscriber = makeSubscriber("https://web.push.apple.com/device-b");
    const service = makeStandInPushService([subscriber]);
    const send = sendPush(
      { endpoint: subscriber.endpoint, keys: subscriber.keys, payload: "{}", topic: "t" },
      generateVapidKeys(),
      NOW,
    ).pipe(Effect.provideService(FetchHttpClient.Fetch, service.fetch));
    for (const status of [404, 410]) {
      service.status.set(subscriber.endpoint, status);
      assert.deepStrictEqual(yield* send, { _tag: "gone" });
    }
    service.status.set(subscriber.endpoint, 301);
    assert.deepStrictEqual(yield* send, {
      _tag: "failed",
      reason: "push service answered 301",
    });
    assert.deepStrictEqual(service.calls, [
      subscriber.endpoint,
      subscriber.endpoint,
      subscriber.endpoint,
    ]);
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

it("the stand-in for Apple takes and refuses the contacts Apple did", () => {
  // Asked of web.push.apple.com on 2027-01-01: 400 BadWebPushToken (only the device was made up)
  // for the taken, 403 BadJwtToken for the refused.
  const taken = [
    "mailto:alerts@example.com",
    "mailto:x@sub.example.com",
    "https://example.com",
    "https://github.com",
  ];
  const refused = [
    "mailto:alerts@tundra.invalid",
    "https://tundra.invalid",
    "mailto:x@a.invalid",
    "mailto:x@nothing.test",
    "mailto:alerts@localhost",
    "https://localhost",
    "https://a.localhost",
    "tundra",
  ];
  assert.deepStrictEqual([...taken, ...refused].filter(appleTakes), taken);
});

it.effect("says the word a push service refused with, and nothing else of its answer", () =>
  Effect.gen(function* () {
    const subscriber = makeSubscriber("https://web.push.apple.com/device-d");
    const answering = (status: number, body: string) =>
      sendPush(
        { endpoint: subscriber.endpoint, keys: subscriber.keys, payload: "{}", topic: "t" },
        generateVapidKeys(),
        NOW,
      ).pipe(
        Effect.provideService(FetchHttpClient.Fetch, () =>
          Promise.resolve(new Response(body, { status })),
        ),
      );
    assert.deepStrictEqual(yield* answering(403, '{"reason":"BadJwtToken"}'), {
      _tag: "forbidden",
      reason: "push service refused the token (BadJwtToken)",
    });
    assert.deepStrictEqual(yield* answering(400, '{"reason":"BadTtl"}'), {
      _tag: "failed",
      reason: "push service answered 400 (BadTtl)",
    });
    for (const body of [
      '{"reason":"https://web.push.apple.com/device-d"}',
      '{"reason":""}',
      "no",
    ]) {
      assert.deepStrictEqual(yield* answering(400, body), {
        _tag: "failed",
        reason: "push service answered 400",
      });
    }
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

it("accepts only the listed push services, over HTTPS on 443, without user info", () => {
  for (const endpoint of [
    "https://fcm.googleapis.com/fcm/send/x",
    "https://jmt17.google.com/fcm/send/x",
    "https://web.push.apple.com/x",
    "https://api.push.apple.com:443/x",
    "https://updates.push.services.mozilla.com/wpush/v2/x",
    "https://wns2-by3p.notify.windows.com/w/?token=x",
  ]) {
    assert.strictEqual(refusePushEndpoint(endpoint), null, endpoint);
  }
  for (const [endpoint, reason] of [
    ["http://fcm.googleapis.com/fcm/send/x", "not HTTPS"],
    ["https://fcm.googleapis.com:8443/x", "not port 443"],
    ["https://user:pass@fcm.googleapis.com/x", "carries user info"],
    ["https://push.apple.com/x", "not a known push service"],
    ["https://evilpush.apple.com/x", "not a known push service"],
    ["https://fcm.googleapis.com.example.com/x", "not a known push service"],
    ["https://jmt17.google.com:8443/fcm/send/x", "not port 443"],
    ["https://x.jmt17.google.com/fcm/send/x", "not a known push service"],
    ["https://google.com/fcm/send/x", "not a known push service"],
    ["https://jmt17.google.com.evil.example/fcm/send/x", "not a known push service"],
    ["https://127.0.0.1/x", "not a known push service"],
    ["https://localhost/x", "not a known push service"],
    ["not a url", "not a URL"],
  ] as const) {
    assert.strictEqual(refusePushEndpoint(endpoint), reason, endpoint);
  }
});

it.effect("names the subscription's own push service in the token, not Chrome's usual one", () =>
  Effect.gen(function* () {
    const subscriber = makeSubscriber("https://jmt17.google.com/fcm/send/device-a");
    const service = makeStandInPushService([subscriber]);
    const outcome = yield* sendPush(
      { endpoint: subscriber.endpoint, keys: subscriber.keys, payload: "{}", topic: "t" },
      generateVapidKeys(),
      NOW,
    ).pipe(Effect.provideService(FetchHttpClient.Fetch, service.fetch));
    assert.deepStrictEqual(outcome, { _tag: "sent" });
    assert.strictEqual(service.deliveries[0]?.claims.aud, "https://jmt17.google.com");
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

it.effect("posts nothing to a refused address", () =>
  Effect.gen(function* () {
    const subscriber = makeSubscriber("https://10.0.0.5/push");
    const service = makeStandInPushService([subscriber]);
    const outcome = yield* sendPush(
      { endpoint: subscriber.endpoint, keys: subscriber.keys, payload: "{}", topic: "t" },
      generateVapidKeys(),
      NOW,
    ).pipe(Effect.provideService(FetchHttpClient.Fetch, service.fetch));
    assert.deepStrictEqual(outcome, {
      _tag: "failed",
      reason: "refused address: not a known push service",
    });
    assert.deepStrictEqual(service.calls, []);
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);
