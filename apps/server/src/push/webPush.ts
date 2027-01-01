// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect Crypto has no ECDH, HKDF or AES-GCM.
import * as NodeCrypto from "node:crypto";

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

// Fork-only (FORK.md, "Phone alerts"): Web Push from the fork's own server, RFC 8291 (message
// encryption) and RFC 8292 (VAPID), on Node's crypto.

// RFC 8292 §2.1: an optional contact URI. example.com is reserved (RFC 2606), so this names no one.
// Apple answers 403 (BadJwtToken) to an address under `.invalid`, `.test` or `localhost`, so an iPad
// never got an alert from "mailto:alerts@tundra.invalid".
export const VAPID_SUBJECT = "mailto:alerts@example.com";

// The push services the browsers this fork targets name: stable Chrome (FCM), every other Chrome
// channel (jmt17), Safari (Apple), Firefox, Edge. A leading "*." matches any subdomain, never the
// bare name.
const PUSH_SERVICE_HOSTS = [
  "fcm.googleapis.com",
  "jmt17.google.com",
  "*.push.apple.com",
  "updates.push.services.mozilla.com",
  "*.notify.windows.com",
] as const;

const hostListed = (host: string) =>
  PUSH_SERVICE_HOSTS.some((listed) =>
    listed.startsWith("*.") ? host.endsWith(listed.slice(1)) : host === listed,
  );

/** Why a subscription's address is refused, or null: a client names it, so it is checked before any POST. */
export const refusePushEndpoint = (endpoint: string): string | null => {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return "not a URL";
  }
  if (url.protocol !== "https:") return "not HTTPS";
  if (url.port !== "" && url.port !== "443") return "not port 443";
  if (url.username !== "" || url.password !== "") return "carries user info";
  if (!hostListed(url.hostname.toLowerCase())) return "not a known push service";
  return null;
};

export interface VapidKeys {
  /** The uncompressed P-256 point, base64url: the browser's `applicationServerKey`. */
  readonly publicKey: string;
  /** The private scalar, base64url. */
  readonly privateKey: string;
}

export const generateVapidKeys = (): VapidKeys => {
  const ecdh = NodeCrypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey().toString("base64url"),
    privateKey: ecdh.getPrivateKey().toString("base64url"),
  };
};

const vapidSigningKey = (keys: VapidKeys) => {
  const point = Buffer.from(keys.publicKey, "base64url");
  return NodeCrypto.createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33, 65).toString("base64url"),
      d: keys.privateKey,
    },
  });
};

const base64urlJson = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** RFC 8292 §3: the Authorization header for one push service, valid 12 hours (the limit is 24). */
const vapidAuthorization = (endpoint: string, keys: VapidKeys, nowSeconds: number) => {
  const unsigned = `${base64urlJson({ typ: "JWT", alg: "ES256" })}.${base64urlJson({
    aud: new URL(endpoint).origin,
    exp: nowSeconds + 12 * 60 * 60,
    sub: VAPID_SUBJECT,
  })}`;
  const signature = NodeCrypto.sign("sha256", Buffer.from(unsigned), {
    key: vapidSigningKey(keys),
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${unsigned}.${signature.toString("base64url")}, k=${keys.publicKey}`;
};

export interface PushSubscriptionKeys {
  /** The browser's P-256 public key, base64url. */
  readonly p256dh: string;
  /** The browser's 16-byte auth secret, base64url. */
  readonly auth: string;
}

const RECORD_SIZE = 4096;
/**
 * The most bytes one message can carry: a push service must take a body of 4096 (RFC 8030 §7.2) and
 * may refuse a longer one, and ours adds an 86-byte header, the record's delimiter and its 16-byte tag.
 */
export const MAX_PUSH_PLAINTEXT = 4096 - 86 - 1 - 16;

const hkdf = (ikm: Buffer, salt: Buffer, info: Buffer, length: number) =>
  Buffer.from(NodeCrypto.hkdfSync("sha256", ikm, salt, info, length));

/**
 * RFC 8291 §3-4, one aes128gcm record. `salt` and `serverKey` are random per message; the RFC's
 * Appendix A fixes both, which is how the test pins this byte for byte.
 */
export const encryptPushPayload = (
  subscription: PushSubscriptionKeys,
  plaintext: Uint8Array,
  salt: Buffer = NodeCrypto.randomBytes(16),
  serverKey: NodeCrypto.ECDH = (() => {
    const ecdh = NodeCrypto.createECDH("prime256v1");
    ecdh.generateKeys();
    return ecdh;
  })(),
): Buffer => {
  const uaPublic = Buffer.from(subscription.p256dh, "base64url");
  const authSecret = Buffer.from(subscription.auth, "base64url");
  const asPublic = serverKey.getPublicKey();
  const ecdhSecret = serverKey.computeSecret(uaPublic);
  const ikm = hkdf(
    ecdhSecret,
    authSecret,
    Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]),
    32,
  );
  const cek = hkdf(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = NodeCrypto.createCipheriv("aes-128-gcm", cek, nonce);
  // 0x02 marks the last (and only) record; no padding.
  const body = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(plaintext), Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
};

/** RFC 8030 §5.4: at most 32 base64url characters; one per thread, so an undelivered alert is replaced. */
export const pushTopic = (key: string) =>
  NodeCrypto.createHash("sha256").update(key).digest("base64url").slice(0, 32);

export type PushOutcome =
  | { readonly _tag: "sent" }
  /** 404 or 410: the subscription is gone; drop it. */
  | { readonly _tag: "gone" }
  /** 403: the push service refuses this server's token for it (made with another key, or a bad `sub`). */
  | { readonly _tag: "forbidden"; readonly reason: string }
  /** No address in either `reason`: it is logged and sent back to clients. */
  | { readonly _tag: "failed"; readonly reason: string };

export interface PushMessage {
  readonly endpoint: string;
  readonly keys: PushSubscriptionKeys;
  /** The JSON the service worker reads, already encoded. */
  readonly payload: string;
  readonly topic: string;
}

/** One attempt's time limit; past it the attempt is a failure. */
const PUSH_TIMEOUT = Duration.seconds(10);
// A Mac that just woke has no network for a while: 2 + 4 + 8 + 16 + 32 s of waits reach past a minute.
const RETRY = { schedule: Schedule.exponential("2 seconds"), times: 5 } as const;

type Attempt = PushOutcome | { readonly _tag: "retry"; readonly reason: string };
class RetryablePush extends Schema.TaggedError<RetryablePush>()("RetryablePush", {
  reason: Schema.String,
}) {}

const isFinal = (attempt: Attempt): attempt is PushOutcome => attempt._tag !== "retry";

// Apple says which of its checks a push failed, in one word: `{"reason":"BadJwtToken"}`. Only letters
// pass, so no address can.
const Refusal = Schema.Struct({
  reason: Schema.String.check(Schema.isPattern(/^[A-Za-z]{1,40}$/)),
});
const refusalWord = (response: HttpClientResponse.HttpClientResponse) =>
  HttpClientResponse.schemaBodyJson(Refusal)(response).pipe(
    Effect.map((refusal) => ` (${refusal.reason})`),
    Effect.orElseSucceed(() => ""),
  );

/**
 * POSTs one message to the push service the browser named: never a redirect, no trace headers, and
 * the address in no span. A network error, a timeout, a 429 or a 5xx is tried again with backoff;
 * another answer is final.
 */
export const sendPush = Effect.fn("WebPush.send")(function* (
  message: PushMessage,
  vapid: VapidKeys,
  nowSeconds: number,
) {
  const refused = refusePushEndpoint(message.endpoint);
  if (refused !== null) {
    return { _tag: "failed", reason: `refused address: ${refused}` } satisfies PushOutcome;
  }
  const client = yield* HttpClient.HttpClient;
  const body = encryptPushPayload(message.keys, new TextEncoder().encode(message.payload));
  const request = HttpClientRequest.post(message.endpoint).pipe(
    HttpClientRequest.setHeaders({
      authorization: vapidAuthorization(message.endpoint, vapid, nowSeconds),
      "content-encoding": "aes128gcm",
      ttl: String(24 * 60 * 60),
      urgency: "high",
      topic: message.topic,
    }),
    HttpClientRequest.bodyUint8Array(body, "application/octet-stream"),
  );
  const attempt: Effect.Effect<Attempt> = client.execute(request).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.flatMap((response): Effect.Effect<Attempt> => {
      const status = response.status;
      if (status >= 200 && status < 300) return Effect.succeed({ _tag: "sent" });
      if (status === 404 || status === 410) return Effect.succeed({ _tag: "gone" });
      const answered = `push service answered ${status}`;
      if (status === 429 || status >= 500)
        return Effect.succeed({ _tag: "retry", reason: answered });
      return Effect.map(refusalWord(response), (word) =>
        status === 403
          ? { _tag: "forbidden", reason: `push service refused the token${word}` }
          : { _tag: "failed", reason: `${answered}${word}` },
      );
    }),
    Effect.scoped,
    Effect.timeoutOption(PUSH_TIMEOUT),
    Effect.map((answered) =>
      Option.getOrElse(answered, (): Attempt => ({
        _tag: "retry",
        reason: "push service timed out",
      })),
    ),
    // The transport's own message names the address.
    Effect.orElseSucceed((): Attempt => ({ _tag: "retry", reason: "network error" })),
  );
  return yield* attempt.pipe(
    Effect.filterOrFail(
      isFinal,
      (retry) => new RetryablePush({ reason: "reason" in retry ? retry.reason : "push failed" }),
    ),
    Effect.retry(RETRY),
    Effect.catchTags({
      RetryablePush: (error) =>
        Effect.succeed<PushOutcome>({ _tag: "failed", reason: error.reason }),
    }),
  );
});
