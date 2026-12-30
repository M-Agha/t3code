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
 * Fork (FORK.md, "The use counter"): what is counted, because nothing else records it. The server
 * drops any other name, so a feature that goes takes its name out of here and nothing more.
 */
export const FORK_USES = [
  "tracker-open",
  "tracker-decisions",
  "tracker-pinned",
  "tracker-show",
  "tracker-yes-to-all",
  "tracker-select",
  "question-card-open",
  "parked-open",
  "artifacts-open",
  "pinned-jump",
  "message-link",
  "mark-unread-from",
  "cache-tooltip",
  "catch-up-open",
  "catch-up-answer",
  "catch-up-bring-back",
  "workflow-notice-open",
  "phone-sheet-back",
  "phone-sheet-swipe",
  "phone-swipe-threads",
  "phone-swipe-panel",
  "phone-paste",
  "phone-picture",
  "phone-send-hold",
  "phone-settings-list",
  "phone-workflows",
] as const;
export type ForkUse = (typeof FORK_USES)[number];

/**
 * Uses since the last message that carried some. Names and numbers are loose here and checked by the
 * server's counter: a name it does not know, or a bad number, must not fail the in-use itself.
 */
export const ForkUses = Schema.Struct({
  /** A finger is the device's main pointer: a phone or a tablet. */
  touch: Schema.Boolean,
  counts: Schema.Array(Schema.Struct({ feature: Schema.String, count: Schema.Number })),
});
export type ForkUses = typeof ForkUses.Type;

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
  /** To one server alone (the web app's `local`), so no use is counted twice. */
  uses: Schema.optional(ForkUses),
});
export type PhoneAlertsInUseInput = typeof PhoneAlertsInUseInput.Type;

export class PhoneAlertsError extends Schema.TaggedError<PhoneAlertsError>()("PhoneAlertsError", {
  message: Schema.String,
  /** The browser's subscription was made with another key: subscribe again with `publicKey`. */
  staleKey: Schema.optional(Schema.Boolean),
}) {}
