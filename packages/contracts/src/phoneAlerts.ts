import * as Schema from "effect/Schema";

import { NonNegativeInt, ThreadId } from "./baseSchemas.ts";

// Fork-only (FORK.md, "Phone alerts"): Web Push subscriptions of the installed web app, one per
// server, and whether a device is in use and what it saw.

export const PhoneAlertsPublicKey = Schema.Struct({
  /** The server's VAPID key, base64url: the `applicationServerKey` to subscribe with. */
  publicKey: Schema.String,
});
export type PhoneAlertsPublicKey = typeof PhoneAlertsPublicKey.Type;

export const PhoneAlertsSubscribeInput = Schema.Struct({
  endpoint: Schema.String,
  p256dh: Schema.String,
  auth: Schema.String,
  /** The key the browser subscribed with; refused unless it is the server's current one. */
  publicKey: Schema.String,
  /** Also alert when a run finishes without asking anything. */
  finished: Schema.Boolean,
});
export type PhoneAlertsSubscribeInput = typeof PhoneAlertsSubscribeInput.Type;

export const PhoneAlertsEndpointInput = Schema.Struct({ endpoint: Schema.String });
export type PhoneAlertsEndpointInput = typeof PhoneAlertsEndpointInput.Type;

/** `endpoint`: the caller's own subscription, kept; null when it has none, and every one goes. */
export const PhoneAlertsOthersInput = Schema.Struct({
  endpoint: Schema.NullOr(Schema.String),
  /** False counts them only, so Settings can say how many before the press. */
  apply: Schema.Boolean,
});
export type PhoneAlertsOthersInput = typeof PhoneAlertsOthersInput.Type;

export const PhoneAlertsOthersResult = Schema.Struct({ count: Schema.Int });
export type PhoneAlertsOthersResult = typeof PhoneAlertsOthersResult.Type;

export const PhoneAlertsTestResult = Schema.Struct({
  outcome: Schema.Literals(["sent", "gone", "failed"]),
  reason: Schema.optional(Schema.String),
});
export type PhoneAlertsTestResult = typeof PhoneAlertsTestResult.Type;

/**
 * A device in use (Tundra on screen, an input in the last 2 minutes) says so to every connected
 * server: at once, then every 30 s. Each renews a lease the server holds every alert under.
 */
export const PhoneAlertsInUseInput = Schema.Struct({
  /** A thread whose own chat got a deliberate input, on its own server; null for none. */
  threadId: Schema.NullOr(ThreadId),
  /** When it got it, epoch ms in this server's clock (the client's `toServerClock`). */
  seenAt: Schema.NullOr(NonNegativeInt),
  /** False for the last message when Tundra is hidden: it carries a seen, and renews nothing. */
  active: Schema.Boolean,
});
export type PhoneAlertsInUseInput = typeof PhoneAlertsInUseInput.Type;

export class PhoneAlertsError extends Schema.TaggedError<PhoneAlertsError>()("PhoneAlertsError", {
  message: Schema.String,
  /** The browser's subscription was made with another key: subscribe again with `publicKey`. */
  staleKey: Schema.optional(Schema.Boolean),
}) {}
