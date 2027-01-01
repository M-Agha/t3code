// oxlint-disable-next-line effecttsgo/node-builtin-import -- the stand-in decrypts with Node's crypto, apart from the sender's code.
import * as NodeCrypto from "node:crypto";

/** A browser's side of one subscription: its key pair and auth secret. */
export const makeSubscriber = (endpoint: string) => {
  const ecdh = NodeCrypto.createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = NodeCrypto.randomBytes(16);
  return {
    endpoint,
    ecdh,
    auth,
    keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") },
  };
};
export type Subscriber = ReturnType<typeof makeSubscriber>;

export interface Delivery {
  readonly endpoint: string;
  readonly headers: Headers;
  readonly redirect: RequestInit["redirect"];
  /** The JWT's claims, after its ES256 signature checked against the `k=` key. */
  readonly claims: { readonly aud: string; readonly exp: number; readonly sub: string };
  readonly vapidPublicKey: string;
  readonly payload: unknown;
}

const hkdf = (ikm: Buffer, salt: Buffer, info: string | Buffer, length: number) =>
  Buffer.from(NodeCrypto.hkdfSync("sha256", ikm, salt, info, length));

/** RFC 8291 decryption as a browser does it; throws on a bad tag or a wrong key. */
const decrypt = (subscriber: Subscriber, body: Buffer) => {
  const salt = body.subarray(0, 16);
  const idLength = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idLength);
  const uaPublic = subscriber.ecdh.getPublicKey();
  const ikm = hkdf(
    subscriber.ecdh.computeSecret(asPublic),
    subscriber.auth,
    Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]),
    32,
  );
  const cek = hkdf(ikm, salt, "Content-Encoding: aes128gcm\0", 16);
  const nonce = hkdf(ikm, salt, "Content-Encoding: nonce\0", 12);
  const record = body.subarray(21 + idLength);
  const decipher = NodeCrypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(record.subarray(record.length - 16));
  const plain = Buffer.concat([
    decipher.update(record.subarray(0, record.length - 16)),
    decipher.final(),
  ]);
  if (plain.at(-1) !== 2) throw new Error("no last-record delimiter");
  return JSON.parse(plain.subarray(0, plain.length - 1).toString("utf8")) as unknown;
};

const verifyVapid = (authorization: string) => {
  const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(\S+)$/.exec(authorization);
  const [, header, claims, signature, key] = match ?? [];
  if (
    header === undefined ||
    claims === undefined ||
    signature === undefined ||
    key === undefined
  ) {
    throw new Error(`not a VAPID header: ${authorization}`);
  }
  const point = Buffer.from(key, "base64url");
  const publicKey = NodeCrypto.createPublicKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33, 65).toString("base64url"),
    },
  });
  const valid = NodeCrypto.verify(
    "sha256",
    Buffer.from(`${header}.${claims}`),
    { key: publicKey, dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  );
  if (!valid) throw new Error("bad VAPID signature");
  return {
    claims: JSON.parse(Buffer.from(claims, "base64url").toString("utf8")) as Delivery["claims"],
    key,
  };
};

/**
 * Whether Apple takes a contact, as web.push.apple.com answered on 2027-01-01 (webPush.test.ts has
 * the contacts it was asked about). A form nobody asked about, such as an https address with a path,
 * is refused here unmeasured. Google's two hosts told no contact from another.
 */
export const appleTakes = (sub: string) =>
  /^(?:mailto:[^@]+@|https:\/\/)[\w.-]+$/.test(sub) &&
  !/[@./](?:invalid|test|localhost)$/.test(sub);

/** An answer the stand-in gives instead of taking the push: a status, a dropped connection, or no answer. */
export type StandInAnswer = number | "network" | "hang";

/**
 * A push service as `FetchHttpClient.Fetch`: it checks each POST's VAPID token and decrypts its body
 * with the subscriber's private key; at Apple's host it refuses a contact as Apple does. `status`
 * answers each endpoint (201 by default); `answers` gives one answer per call, in turn, before that. Every call's headers and body, as a push service
 * receives them, are kept in `requests`.
 */
export const makeStandInPushService = (subscribers: ReadonlyArray<Subscriber>) => {
  const deliveries: Array<Delivery> = [];
  const calls: Array<string> = [];
  const requests: Array<{
    readonly endpoint: string;
    readonly headers: Headers;
    readonly body: Buffer;
  }> = [];
  const status = new Map<string, number>();
  const answers = new Map<string, Array<StandInAnswer>>();
  const fetch = async (
    ...[input, init]: Parameters<typeof globalThis.fetch>
  ): Promise<Response> => {
    const endpoint = String(input);
    calls.push(endpoint);
    if (!(init?.body instanceof Uint8Array)) throw new Error("the body is not bytes");
    const body = Buffer.from(init.body);
    requests.push({ endpoint, headers: new Headers(init.headers), body });
    const queued = answers.get(endpoint)?.shift();
    if (queued === "network") throw new TypeError(`fetch failed for ${endpoint}`);
    if (queued === "hang") {
      return new Promise((_, reject) =>
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        ),
      );
    }
    const answer = queued ?? status.get(endpoint) ?? 201;
    if (answer !== 201) {
      return new Response(null, {
        status: answer,
        headers: answer >= 300 && answer < 400 ? { location: "https://example.com/elsewhere" } : {},
      });
    }
    const subscriber = subscribers.find((candidate) => candidate.endpoint === endpoint);
    if (subscriber === undefined) return new Response(null, { status: 404 });
    const headers = new Headers(init.headers);
    const { claims, key } = verifyVapid(headers.get("authorization") ?? "");
    if (new URL(endpoint).hostname === "web.push.apple.com" && !appleTakes(claims.sub)) {
      return Response.json({ reason: "BadJwtToken" }, { status: 403 });
    }
    deliveries.push({
      endpoint,
      headers,
      redirect: init.redirect,
      claims,
      vapidPublicKey: key,
      payload: decrypt(subscriber, body),
    });
    return new Response(null, { status: 201 });
  };
  return { fetch, deliveries, calls, requests, status, answers };
};
