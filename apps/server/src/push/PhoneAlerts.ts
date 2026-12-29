import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import {
  PhoneAlertsError,
  type PhoneAlertsInUseInput,
  type PhoneAlertsSubscribeInput,
  type PhoneAlertsTestResult,
} from "@t3tools/contracts/phoneAlerts";
import type { ThreadDecisionsSnapshot } from "@t3tools/contracts/threadDecisions";
import {
  projectThreadAwarenessV2,
  subagentUserWait,
  turnItemCanChangeUserWait,
} from "@t3tools/shared/agentAwareness";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ThreadDecisions from "../decisions/ThreadDecisions.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import type { AgentAwarenessThread } from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { isSnoozed } from "../orchestration-v2/ThreadSettlementService.ts";
import * as ForkUse from "./forkUse.ts";
import * as PhoneAlertsStore from "./PhoneAlertsStore.ts";
import {
  generateVapidKeys,
  MAX_PUSH_PLAINTEXT,
  pushTopic,
  refusePushEndpoint,
  sendPush,
  type VapidKeys,
} from "./webPush.ts";

// Fork-only (FORK.md, "Phone alerts"): turns a thread that waits on the owner, a question in its
// Tracker, or a run that ended into one Web Push alert per device that turned alerts on.

/** How long a run's end waits before "failed" or "finished": a retry, or the Tracker's read. */
export const RESULT_WAIT_MS = 30_000;
/** Questions asked together settle this long, then make one alert. */
export const QUESTION_SETTLE_MS = 5_000;
/** How far back the startup catch-up looks for runs that ended while the server was down. */
export const CATCH_UP_MS = 15 * 60_000;
const ALERT_RETENTION_MS = 30 * 24 * 60 * 60_000;
/** A push body holds about 4 KB; a title, or a label with its key words, past this is cut. */
const MAX_LINE_LENGTH = 120;
export const VAPID_SECRET = "fork-web-push-vapid";
const SEND_CONCURRENCY = 4;
const LISTENER_RETRY_MAX_MS = 60_000;
/** A device's "in use" holds every alert this long; it renews it every 30 s while in use. */
export const IN_USE_LEASE_MS = 45_000;
/** Threads a release decides at once: in order, and one thread's POSTs never hold up the next. */
const RELEASE_CONCURRENCY = 16;
/** A release that leaves rows is tried again after this, doubling to the most below. */
export const RELEASE_RETRY_MIN_MS = 30_000;
export const RELEASE_RETRY_MAX_MS = 15 * 60_000;

export type AlertKind = "answer" | "approval" | "failed" | "question" | "finished";

// What the service worker reads (apps/web/public/sw.js). It writes the words itself, in the app's
// language, from `kind`, except for a question: `detail` is its label and key words, `question` its
// own words and the choices offered. Only this device can read them (webPush.ts encrypts the whole payload).
const AlertPayload = Schema.Struct({
  v: Schema.Literal(1),
  kind: Schema.Literals(["answer", "approval", "failed", "question", "finished", "test"]),
  environmentId: Schema.optional(Schema.String),
  threadId: Schema.optional(Schema.String),
  title: Schema.String,
  detail: Schema.optional(Schema.String),
  /** The first question whole, a line per choice after it. An older worker shows `detail` alone. */
  question: Schema.optional(Schema.String),
  /** Questions asked with the first one. */
  more: Schema.optional(Schema.Int),
  /** "request": the thread's own runtime request, which the app can see answered. */
  waitsOn: Schema.optional(Schema.Literals(["request", "other"])),
  tag: Schema.String,
});
const encodePayload = Schema.encodeEffect(Schema.fromJsonString(AlertPayload));

const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/** Cuts the question's text, and nothing else, to what one push holds; the thread has the rest. */
const fitQuestion = (payload: typeof AlertPayload.Type & { readonly question: string }) => {
  if (jsonBytes(payload) <= MAX_PUSH_PLAINTEXT) return payload;
  let room = MAX_PUSH_PLAINTEXT - jsonBytes({ ...payload, question: "…" });
  let question = "";
  for (const character of payload.question) {
    room -= jsonBytes(character) - 2;
    if (room < 0) break;
    question += character;
  }
  return { ...payload, question: `${question}…` };
};

const VapidKeysJson = Schema.fromJsonString(
  Schema.Struct({ publicKey: Schema.String, privateKey: Schema.String }),
);
const decodeVapidKeys = Schema.decodeEffect(VapidKeysJson);
const encodeVapidKeys = Schema.encodeEffect(VapidKeysJson);

const isoAt = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

interface Alert {
  /** The thread a tap opens and a seen answers: a child's wait names its parent. */
  readonly threadId: ThreadId;
  /** The thread `consider` reads to decide it again after a hold: the child, for its wait. */
  readonly source: ThreadId;
  readonly title: string;
  /** Recorded together; the alert goes out if any is new. */
  readonly keys: ReadonlyArray<string>;
  readonly kind: AlertKind;
  readonly waitsOn?: "request" | "other";
  /** Epoch ms; a device that turned alerts on later never gets it. */
  readonly occurredAt: number;
  /** A question alert's questions, newest asking first: each device gets those newer than it. */
  readonly questions?: ReadonlyArray<{
    readonly label: string;
    readonly keyWords: string;
    readonly text: string;
    readonly askedAt: number;
  }>;
}

const millis = (value: DateTime.Utc | null | undefined) =>
  value == null ? null : DateTime.toEpochMillis(value);

const isWaitPhase = (phase: string) =>
  phase === "waiting_for_input" || phase === "waiting_for_approval";

/** What a thread waiting on the owner waits on: a runtime request, else a background task's mark. */
const waitKey = (thread: AgentAwarenessThread) => {
  const request = thread.pendingRuntimeRequest;
  if (request !== null && request.kind !== "auth_refresh") return `req:${request.id}`;
  const task = (thread.pendingBackgroundTasks ?? []).find((t) => t.needsUserAction === true);
  return task === undefined ? null : `task:${task.taskId}:${task.needsUserActionAt ?? ""}`;
};

/** When the wait began: its request's time, else the thread's (a background task's mark carries none). */
const waitedSince = (thread: AgentAwarenessThread) =>
  DateTime.toEpochMillis(thread.pendingRuntimeRequest?.createdAt ?? thread.updatedAt);

// As AgentAwarenessRelay's snoozedCompletion: a run that ended inside a snooze stays silent.
const snoozedResult = (thread: AgentAwarenessThread) => {
  const completedAt = millis(thread.latestRunCompletedAt);
  if (completedAt === null) return false;
  const snoozedAt = millis(thread.snoozedAt);
  if (snoozedAt !== null && completedAt < snoozedAt) return false;
  return isSnoozed(thread, completedAt);
};

/** The owner's own thread: listed, not a delegated task, not archived. */
const ownThread = (thread: AgentAwarenessThread) =>
  isListedThreadLineage(thread.lineage) &&
  thread.delegatedFrom == null &&
  thread.archivedAt === null;

// A high surrogate at the cut is half an emoji: it goes too.
const cutLine = (line: string) =>
  line.length <= MAX_LINE_LENGTH
    ? line
    : `${line.slice(0, MAX_LINE_LENGTH - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;

const questionKey = (question: ThreadDecisionsSnapshot["questions"][number]) =>
  `q:${question.label}:${question.sourceMessageId}`;

const openQuestions = (snapshot: ThreadDecisionsSnapshot) =>
  snapshot.questions.filter((question) => question.state === "open");

const base64urlLength = (value: string) => {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return -1;
  return Buffer.from(value, "base64url").length;
};

export class PhoneAlerts extends Context.Service<
  PhoneAlerts,
  {
    /** The server's VAPID key, made on first call: only a device turning alerts on calls it. */
    readonly publicKey: Effect.Effect<string, PhoneAlertsError>;
    readonly subscribe: (
      input: PhoneAlertsSubscribeInput,
      sessionId: string,
    ) => Effect.Effect<void, PhoneAlertsError>;
    /** Removes the caller's own subscription; another device's is refused. */
    readonly unsubscribe: (
      endpoint: string,
      sessionId: string,
    ) => Effect.Effect<void, PhoneAlertsError>;
    /**
     * "Turn off alerts on my other devices": every subscription but the caller's own, counted, and
     * deleted when `apply`. A caller with no subscription of its own (the desktop app) clears all.
     */
    readonly others: (
      input: { readonly endpoint: string | null; readonly apply: boolean },
      sessionId: string,
    ) => Effect.Effect<number, PhoneAlertsError>;
    /** Sends one alert to the caller's own subscription now, so the owner can prove the road. */
    readonly test: (
      endpoint: string,
      sessionId: string,
    ) => Effect.Effect<PhoneAlertsTestResult, PhoneAlertsError>;
    /**
     * A device in use renews the lease every alert is held under (45 s); `seenAt` on a thread marks
     * what was held there up to that moment (or now, if earlier) as seen. `active` false renews
     * nothing.
     * When the lease runs out, each held thread is decided again and sent.
     */
    readonly inUse: (input: PhoneAlertsInUseInput) => Effect.Effect<void>;
    /** Decides what the thread's waits and run call for and sends it; a run's end returns after 30 s. */
    readonly consider: (threadId: ThreadId) => Effect.Effect<void>;
    /** Alerts the thread's open questions not alerted yet, once they settle. */
    readonly considerQuestions: (threadId: ThreadId) => Effect.Effect<void>;
  }
>()("t3/push/PhoneAlerts") {}

/** What the service reads threads and their questions from: the real services, or a test's own. */
export interface PhoneAlertsSource {
  readonly threads: Pick<
    ThreadManagement.ThreadManagementService["Service"],
    "getAgentAwarenessSnapshot"
  >;
  readonly decisions: Pick<ThreadDecisions.ThreadDecisions["Service"], "snapshot">;
  /** Where an in-use's `uses` go (FORK.md, "The use counter"). */
  readonly addUses: ForkUse.AddUses;
}

export const makeWithSource = Effect.fn("PhoneAlerts.makeWithSource")(function* ({
  threads,
  decisions,
  addUses,
}: PhoneAlertsSource) {
  const store = yield* PhoneAlertsStore.PhoneAlertsStore;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironmentIdentity)
    .getEnvironmentId;
  const http = yield* Effect.context<HttpClient.HttpClient>();
  const scope = yield* Effect.scope;
  // Until when a device in use holds every alert. The server starts as if one had just said so:
  // a device that was in use before a restart can say so again before anything goes out.
  let inUseUntil = (yield* Clock.currentTimeMillis) + IN_USE_LEASE_MS;
  let releaseScheduled = false;
  let retryMs = RELEASE_RETRY_MIN_MS;
  // One warning per cause, not one per try; a release that works forgets them.
  const warned = new Set<string>();
  const warnOnce = (cause: string, message: string, annotations: Record<string, unknown> = {}) =>
    Effect.suspend(() => {
      if (warned.has(cause)) return Effect.void;
      warned.add(cause);
      return Effect.logWarning(message, annotations);
    });
  const resultHolds = new Set<string>();
  const settling = new Set<ThreadId>();

  const failWith = (message: string) => (cause: unknown) =>
    Effect.logWarning(message, { cause }).pipe(
      Effect.andThen(Effect.fail(new PhoneAlertsError({ message }))),
    );

  // Read on every use: a device's first `publicKey` call stores the pair after this is built.
  const existingKeys = Effect.suspend(() => secrets.get(VAPID_SECRET)).pipe(
    Effect.flatMap((bytes) =>
      Option.isNone(bytes)
        ? Effect.undefined
        : decodeVapidKeys(new TextDecoder().decode(bytes.value)),
    ),
  );

  const publicKey = Effect.gen(function* () {
    const keys = yield* existingKeys;
    if (keys !== undefined) return keys.publicKey;
    const made = generateVapidKeys();
    const json = yield* encodeVapidKeys(made);
    // Another device's first call may have stored a pair a moment earlier: `create` refuses, and
    // the stored pair, read next, is the one to use.
    yield* secrets.create(VAPID_SECRET, new TextEncoder().encode(json)).pipe(Effect.ignore);
    return (yield* existingKeys)?.publicKey ?? made.publicKey;
  }).pipe(Effect.catch(failWith("Could not read or make this server's push key.")));

  const nowMs = Clock.currentTimeMillis;
  const liveRows = nowMs.pipe(
    Effect.flatMap((now) => store.live(isoAt(now - PhoneAlertsStore.SUBSCRIPTION_MAX_IDLE_MS))),
  );

  const send = Effect.fn("PhoneAlerts.send")(function* (
    row: PhoneAlertsStore.PushSubscriptionRow,
    payload: typeof AlertPayload.Type,
    topic: string,
    vapid: VapidKeys,
  ) {
    const json = yield* encodePayload(payload).pipe(Effect.orDie);
    const nowSeconds = Math.floor((yield* nowMs) / 1000);
    const outcome = yield* sendPush(
      { endpoint: row.endpoint, keys: row, payload: json, topic },
      vapid,
      nowSeconds,
    ).pipe(Effect.provideContext(http));
    // A row that cannot be removed now is met again at the next send; dying here would end the
    // thread's other POSTs, whose keys are recorded.
    const rowKept = (cause: unknown) =>
      Effect.logWarning("Could not remove a device's stale alerts row", { cause });
    if (outcome._tag === "gone") yield* store.remove(row.endpoint).pipe(Effect.catch(rowKept));
    if (outcome._tag === "forbidden") {
      if (row.publicKey !== vapid.publicKey) {
        // Made with a key this server no longer holds: the push service will never take it.
        yield* store.removeOtherKeys(vapid.publicKey).pipe(Effect.catch(rowKept));
      } else {
        yield* Effect.logWarning("A push service refused this server's token");
      }
    }
    if (outcome._tag === "failed") {
      yield* Effect.logWarning("Phone alert not delivered", { reason: outcome.reason });
    }
    return outcome;
  });

  /** What one device gets of an alert: none when it turned alerts on later, or "finished" is off. */
  const payloadFor = (alert: Alert, row: PhoneAlertsStore.PushSubscriptionRow) => {
    const since = Date.parse(row.createdAt);
    if (alert.kind === "finished" && !row.finished) return null;
    const base = {
      v: 1 as const,
      kind: alert.kind,
      environmentId,
      threadId: alert.threadId,
      title: cutLine(alert.title),
      ...(alert.waitsOn === undefined ? {} : { waitsOn: alert.waitsOn }),
      tag: `thread:${environmentId}:${alert.threadId}`,
    };
    if (alert.questions === undefined) return alert.occurredAt >= since ? base : null;
    // Only what was asked after this device turned alerts on, in the text and in the count.
    const asked = alert.questions.filter((question) => question.askedAt >= since);
    const [first] = asked;
    if (first === undefined) return null;
    return fitQuestion({
      ...base,
      detail: cutLine(first.keyWords === "" ? first.label : `${first.label}, ${first.keyWords}`),
      question: first.text,
      ...(asked.length > 1 ? { more: asked.length - 1 } : {}),
    });
  };

  /** Posts each device its payload; the topic is the thread's, so one replaces the last. */
  const postAll = (
    threadId: ThreadId,
    sends: ReadonlyArray<{
      readonly row: PhoneAlertsStore.PushSubscriptionRow;
      readonly payload: typeof AlertPayload.Type;
    }>,
    vapid: VapidKeys,
  ) =>
    Effect.forEach(
      sends,
      ({ row, payload }) => send(row, payload, pushTopic(`${environmentId}:${threadId}`), vapid),
      { concurrency: SEND_CONCURRENCY, discard: true },
    );

  const deliver = Effect.fn("PhoneAlerts.deliver")(function* (alert: Alert) {
    // Keys and rows first: a failed read loses nothing, since nothing is recorded yet.
    const vapid = yield* existingKeys;
    const rows = yield* liveRows;
    if (rows.length === 0) return;
    if (vapid === undefined) {
      yield* warnOnce("key", "Devices have alerts on, but this server's push key is missing");
      return;
    }
    const recorded = yield* store.recorded(alert.threadId, alert.keys);
    const unrecorded = alert.keys.filter((key) => !recorded.has(key));
    if (unrecorded.length === 0) return;
    if ((yield* nowMs) < inUseUntil) {
      // The app shows waiting threads itself while it is in use; the phone is for when the owner
      // has left. Held in a table (a restart keeps it), and decided again when the lease runs out.
      yield* store.hold({
        threadId: alert.threadId,
        sourceId: alert.source,
        keys: unrecorded,
        kind: alert.kind,
        at: isoAt(yield* nowMs),
      });
      yield* scheduleRelease;
      return;
    }
    // Recorded before any POST, so nothing goes twice; a crash between the two loses what was
    // recorded and not yet posted.
    const fresh = yield* store.record({
      threadId: alert.threadId,
      keys: unrecorded,
      kind: alert.kind,
      at: isoAt(yield* nowMs),
    });
    if (fresh.length === 0) return;
    const sends = rows.flatMap((row) => {
      const payload = payloadFor(alert, row);
      return payload === null ? [] : [{ row, payload }];
    });
    yield* postAll(alert.threadId, sends, vapid);
  });

  const readThread = (threadId: ThreadId) =>
    threads
      .getAgentAwarenessSnapshot(threadId)
      .pipe(Effect.map((snapshot) => snapshot.threads[0] ?? null));

  const topLevelOf = Effect.fn("PhoneAlerts.topLevelOf")(function* (child: AgentAwarenessThread) {
    const seen = new Set<ThreadId>([child.id]);
    let current: AgentAwarenessThread | null = child;
    while (current !== null && !isListedThreadLineage(current.lineage)) {
      const parentId: ThreadId | null = current.lineage.parentThreadId;
      if (parentId === null || seen.has(parentId)) return null;
      seen.add(parentId);
      current = yield* readThread(parentId);
    }
    return current;
  });

  const stateOf = (thread: AgentAwarenessThread) =>
    projectThreadAwarenessV2({ environmentId, project: { title: "" }, thread });

  /** The thread's open questions not alerted yet, as one alert; null when none, or not its own. */
  const decideQuestions = Effect.fn("PhoneAlerts.decideQuestions")(function* (threadId: ThreadId) {
    const thread = yield* readThread(threadId);
    if (thread === null || !ownThread(thread) || isSnoozed(thread, yield* nowMs)) return null;
    const open = openQuestions(yield* decisions.snapshot(threadId));
    const recorded = yield* store.recorded(threadId, open.map(questionKey));
    const fresh = open.filter((question) => !recorded.has(questionKey(question)));
    if (fresh.length === 0) return null;
    const questions = fresh.map((question) => ({
      label: question.label,
      keyWords: question.keyWords,
      text: [question.question, ...(question.options ?? []).map(({ label }) => `• ${label}`)].join(
        "\n",
      ),
      askedAt: Date.parse(question.askedAt),
    }));
    return {
      threadId,
      source: threadId,
      title: thread.title,
      keys: fresh.map(questionKey),
      kind: "question",
      occurredAt: Math.max(...questions.map((question) => question.askedAt)),
      questions,
    } satisfies Alert;
  });

  const questionsUnsafe = Effect.fn("PhoneAlerts.questions")(function* (threadId: ThreadId) {
    if ((yield* store.count) === 0) return;
    const alert = yield* decideQuestions(threadId);
    if (alert !== null) yield* deliver(alert);
  });

  const considerQuestions: PhoneAlerts["Service"]["considerQuestions"] = (threadId) =>
    Effect.suspend(() => {
      // One settling wait per thread: questions asked together make one alert.
      if (settling.has(threadId)) return Effect.void;
      settling.add(threadId);
      return Effect.sleep(QUESTION_SETTLE_MS).pipe(
        Effect.andThen(Effect.sync(() => settling.delete(threadId))),
        Effect.andThen(questionsUnsafe(threadId)),
        Effect.catchCause((cause) =>
          Effect.logWarning("Phone alert for a question failed", {
            threadId,
            cause: Cause.pretty(cause),
          }),
        ),
        Effect.ensuring(Effect.sync(() => settling.delete(threadId))),
      );
    });

  /**
   * "failed" or "finished" for the run, unless the thread ran again or the run left a question
   * open; null otherwise. A run's end asks after 30 s, a release at once.
   */
  const decideResult = Effect.fn("PhoneAlerts.decideResult")(function* (
    threadId: ThreadId,
    runId: RunId,
    phase: "completed" | "failed",
  ) {
    const now = yield* readThread(threadId);
    if (now === null || !ownThread(now) || now.latestRunId !== runId) return null;
    if (stateOf(now)?.phase !== phase || snoozedResult(now)) return null;
    if (phase === "completed") {
      const askedFrom = yield* store.runRequestedAt(runId);
      const open = openQuestions(yield* decisions.snapshot(now.id));
      const fromRun = askedFrom === undefined ? 0 : Date.parse(askedFrom);
      // Its question alerts on its own; "finished" would say the opposite.
      if (open.some((question) => Date.parse(question.askedAt) >= fromRun)) return null;
    }
    return {
      threadId: now.id,
      source: now.id,
      title: now.title,
      keys: [`run:${runId}`],
      kind: phase === "failed" ? "failed" : "finished",
      occurredAt: millis(now.latestRunCompletedAt) ?? (yield* nowMs),
    } satisfies Alert;
  });

  /** What a thread waiting on the owner calls for: its own request, or a child's on its parent. */
  const decideWait = Effect.fn("PhoneAlerts.decideWait")(function* (thread: AgentAwarenessThread) {
    if (thread.archivedAt !== null) return null;
    // A subagent's or side chat's wait stops the work: it alerts, and opens the thread above it.
    if (!isListedThreadLineage(thread.lineage)) {
      const wait = subagentUserWait(thread);
      if (wait === null) return null;
      const top = yield* topLevelOf(thread);
      if (top === null || top.archivedAt !== null) return null;
      return {
        threadId: top.id,
        source: thread.id,
        title: top.title,
        keys: [`req:${wait.id}`],
        kind: wait.waitsForInput ? "answer" : "approval",
        waitsOn: "other",
        occurredAt: waitedSince(thread),
      } satisfies Alert;
    }
    const state = stateOf(thread);
    if (state === null || !isWaitPhase(state.phase)) return null;
    const key = waitKey(thread);
    if (key === null) return null;
    return {
      threadId: thread.id,
      source: thread.id,
      title: thread.title,
      keys: [key],
      kind: state.phase === "waiting_for_input" ? "answer" : "approval",
      waitsOn: key.startsWith("req:") ? "request" : "other",
      occurredAt: waitedSince(thread),
    } satisfies Alert;
  });

  const considerUnsafe = Effect.fn("PhoneAlerts.consider")(function* (threadId: ThreadId) {
    // Nothing to do, and no key to read, until a device turned alerts on.
    if ((yield* store.count) === 0) return;
    const thread = yield* readThread(threadId);
    if (thread === null || thread.archivedAt !== null) return;
    const wait = yield* decideWait(thread);
    if (wait !== null) return yield* deliver(wait);
    const state = stateOf(thread);
    if (state === null || (state.phase !== "completed" && state.phase !== "failed")) return;
    // The changes hub can drop or lose a question; a run's end looks again.
    yield* considerQuestions(thread.id).pipe(Effect.forkIn(scope));
    const runId = thread.latestRunId;
    if (runId === null) return;
    const key = `run:${runId}`;
    if (resultHolds.has(key) || (yield* store.recorded(thread.id, [key])).size > 0) return;
    resultHolds.add(key);
    yield* Effect.sleep(RESULT_WAIT_MS).pipe(
      Effect.andThen(decideResult(thread.id, runId, state.phase)),
      Effect.flatMap((result) => (result === null ? Effect.void : deliver(result))),
      Effect.catchCause((cause) =>
        Effect.logWarning("Phone alert for a finished run failed", {
          threadId,
          cause: Cause.pretty(cause),
        }),
      ),
      Effect.ensuring(Effect.sync(() => resultHolds.delete(key))),
    );
  });

  const consider: PhoneAlerts["Service"]["consider"] = (threadId) =>
    considerUnsafe(threadId).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Phone alert check failed", { threadId, cause: Cause.pretty(cause) }),
      ),
    );

  /**
   * One held thread at the lease's end (FORK.md, "The release"): read its rows, decide each
   * candidate now, record and delete what was read in one transaction, give each device the first
   * it qualifies for of what that recorded (an alert going out meanwhile won its keys), then post
   * without the next thread waiting.
   */
  const releaseThread = Effect.fn("PhoneAlerts.releaseThread")(function* (threadId: ThreadId) {
    const held = yield* store.heldRows(threadId);
    if (held.length === 0) return;
    const vapid = yield* existingKeys;
    const rows = yield* liveRows;
    if (rows.length > 0 && vapid === undefined) {
      yield* warnOnce("key", "Devices have alerts on, but this server's push key is missing");
      return yield* new PhoneAlertsError({ message: "The push key is missing." });
    }
    const candidates: Array<Alert> = [];
    for (const sourceId of new Set(held.map((row) => row.sourceId))) {
      const source = yield* readThread(sourceId);
      const wait = source === null ? null : yield* decideWait(source);
      if (wait !== null && wait.threadId === threadId) candidates.push(wait);
    }
    const question = yield* decideQuestions(threadId);
    if (question !== null) candidates.push(question);
    const heldRuns = new Set(
      held.flatMap((row) => (row.key.startsWith("run:") ? [row.key.slice(4)] : [])),
    );
    if (heldRuns.size > 0) {
      const thread = yield* readThread(threadId);
      const phase = thread === null ? undefined : stateOf(thread)?.phase;
      const runId = thread?.latestRunId;
      // A row of an earlier run decides nothing: only the run it names.
      if (runId != null && heldRuns.has(runId) && (phase === "completed" || phase === "failed")) {
        const result = yield* decideResult(threadId, runId, phase);
        if (result !== null) candidates.push(result);
      }
    }
    const fresh = yield* store.decide({
      threadId,
      record: candidates.flatMap((candidate) =>
        candidate.keys.map((key) => ({ key, kind: candidate.kind })),
      ),
      release: held.map((row) => row.key),
      at: isoAt(yield* nowMs),
    });
    const left = candidates.flatMap((candidate) => {
      const keys = candidate.keys.filter((key) => fresh.has(key));
      return keys.length === 0 ? [] : [{ ...candidate, keys }];
    });
    const sends = rows.flatMap((row) => {
      for (const candidate of left) {
        const payload = payloadFor(candidate, row);
        if (payload !== null) return [{ row, payload }];
      }
      return [];
    });
    if (sends.length > 0 && vapid !== undefined) {
      yield* postAll(threadId, sends, vapid).pipe(Effect.forkIn(scope));
    }
  });

  /** Releases every held thread, in the order held; true when every one of them was decided. */
  const releaseHeld = Effect.fn("PhoneAlerts.releaseHeld")(function* () {
    const threadsHeld = yield* store.heldThreads;
    const outcomes = yield* Effect.forEach(
      threadsHeld,
      (threadId) =>
        releaseThread(threadId).pipe(
          Effect.as(true),
          Effect.catchCause((cause) =>
            warnOnce(
              `release:${Cause.pretty(cause).split("\n")[0]}`,
              "Releasing a held phone alert failed",
              {
                threadId,
                cause: Cause.pretty(cause),
              },
            ).pipe(Effect.as(false)),
          ),
        ),
      { concurrency: RELEASE_CONCURRENCY },
    );
    return outcomes.every(Boolean);
  });

  /** Releases what is held once the lease has run out, however often it was renewed meanwhile. */
  const scheduleRelease: Effect.Effect<void> = Effect.suspend(() => {
    if (releaseScheduled) return Effect.void;
    releaseScheduled = true;
    const waitOut: Effect.Effect<void> = Effect.suspend(() =>
      nowMs.pipe(
        Effect.flatMap((now) =>
          now < inUseUntil
            ? Effect.sleep(inUseUntil - now).pipe(Effect.andThen(waitOut))
            : Effect.void,
        ),
      ),
    );
    return waitOut.pipe(
      Effect.andThen(
        Effect.sync(() => {
          releaseScheduled = false;
        }),
      ),
      Effect.andThen(releaseHeld()),
      Effect.catchCause((cause) =>
        warnOnce("release:list", "Releasing held phone alerts failed", {
          cause: Cause.pretty(cause),
        }).pipe(Effect.as(false)),
      ),
      Effect.flatMap((ok) => {
        if (ok) {
          retryMs = RELEASE_RETRY_MIN_MS;
          warned.clear();
          return Effect.void;
        }
        // Rows remain: tried again after 30 s, doubling to 15 minutes. One wait for every thread: one
        // whose read always fails keeps it at 15 minutes for the others' passing failures too.
        const wait = retryMs;
        retryMs = Math.min(retryMs * 2, RELEASE_RETRY_MAX_MS);
        return Effect.sleep(wait).pipe(Effect.andThen(scheduleRelease));
      }),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  });

  const ownRow = Effect.fn("PhoneAlerts.ownRow")(function* (endpoint: string, sessionId: string) {
    const row = yield* store
      .get(endpoint)
      .pipe(Effect.catch(failWith("Could not read this device's alerts.")));
    if (row === undefined || row.sessionId !== sessionId) {
      return yield* new PhoneAlertsError({ message: "Alerts are not on for this device." });
    }
    return row;
  });

  // What was held before a restart is read after the first 45 s, whatever its age.
  yield* scheduleRelease;

  return PhoneAlerts.of({
    publicKey,
    subscribe: Effect.fn("PhoneAlerts.subscribe")(function* (input, sessionId) {
      const refused = refusePushEndpoint(input.endpoint);
      if (refused !== null) {
        return yield* new PhoneAlertsError({ message: `Refused push address: ${refused}.` });
      }
      if (base64urlLength(input.p256dh) !== 65 || base64urlLength(input.auth) !== 16) {
        return yield* new PhoneAlertsError({ message: "Refused push keys of the wrong size." });
      }
      const keys = yield* existingKeys.pipe(
        Effect.catch(failWith("Could not read this server's push key.")),
      );
      if (keys === undefined || keys.publicKey !== input.publicKey) {
        return yield* new PhoneAlertsError({
          message: "This server's push key changed; subscribe again.",
          staleKey: true,
        });
      }
      yield* store
        .upsert({ ...input, sessionId, now: isoAt(yield* nowMs) })
        .pipe(Effect.catch(failWith("Could not save this device's alerts.")));
    }),
    unsubscribe: Effect.fn("PhoneAlerts.unsubscribe")(function* (endpoint, sessionId) {
      const removed = yield* store
        .removeOwn(endpoint, sessionId)
        .pipe(Effect.catch(failWith("Could not turn alerts off.")));
      if (!removed) {
        return yield* new PhoneAlertsError({ message: "Alerts are not on for this device." });
      }
    }),
    others: Effect.fn("PhoneAlerts.others")(function* (input, sessionId) {
      return yield* store
        .others({ ...input, sessionId })
        .pipe(Effect.catch(failWith("Could not turn off alerts on other devices.")));
    }),
    test: Effect.fn("PhoneAlerts.test")(function* (endpoint, sessionId) {
      const row = yield* ownRow(endpoint, sessionId);
      const vapid = yield* existingKeys.pipe(
        Effect.catch(failWith("Could not read this server's push key.")),
      );
      if (vapid === undefined) {
        return yield* new PhoneAlertsError({ message: "Alerts are not on for this device." });
      }
      const outcome = yield* send(
        row,
        { v: 1, kind: "test", title: "Tundra", tag: "test" },
        pushTopic("test"),
        vapid,
      );
      return outcome._tag === "failed"
        ? { outcome: "failed" as const, reason: outcome.reason }
        : outcome._tag === "forbidden"
          ? { outcome: "failed" as const, reason: "push service refused the token" }
          : { outcome: outcome._tag };
    }),
    inUse: Effect.fn("PhoneAlerts.inUse")(function* (input) {
      const now = yield* nowMs;
      if (input.active) inUseUntil = Math.max(inUseUntil, now + IN_USE_LEASE_MS);
      if (input.threadId !== null && input.seenAt !== null) {
        // The earlier of the device's moment and this server's now: a delayed call marks nothing
        // held after the input, and a clock ahead marks nothing held after the call.
        yield* store
          .seen({
            threadId: input.threadId,
            before: isoAt(Math.min(input.seenAt, now)),
            at: isoAt(now),
          })
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Recording what the owner saw failed", {
                threadId: input.threadId,
                cause: Cause.pretty(cause),
              }),
            ),
          );
      }
      if (input.uses !== undefined) yield* addUses(input.uses);
    }),
    consider,
    considerQuestions,
  });
});

export const layer = Layer.effect(
  PhoneAlerts,
  Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    return yield* makeWithSource({ threads, decisions, addUses: yield* ForkUse.make() });
  }),
);

export interface PhoneAlertsListenerSource {
  readonly events: Pick<EventSink.EventSinkV2["Service"], "latestSequence" | "stream">;
  readonly threads: PhoneAlertsSource["threads"];
  readonly changedQuestions: Stream.Stream<ThreadId>;
}

const WATCHED_EVENTS = [
  "run.updated",
  "runtime-request.updated",
  "turn-item.updated",
  "subagent.updated",
  "provider-thread.updated",
] as const;

/**
 * Considers every thread an event could have set waiting or ended, every thread the Tracker's rows
 * changed in, and on start what ended while the server was down. A failed event stream starts
 * again, with backoff, from the last event it handled.
 */
export const listen = Effect.fn("PhoneAlerts.listen")(function* ({
  events: eventSink,
  threads,
  changedQuestions,
}: PhoneAlertsListenerSource) {
  const alerts = yield* PhoneAlerts;
  const store = yield* PhoneAlertsStore.PhoneAlertsStore;
  let cursor = yield* eventSink.latestSequence().pipe(Effect.orDie);
  let retryMs = 1_000;
  const now = yield* Clock.currentTimeMillis;

  const runFrom = (afterSequence: number) =>
    Stream.mergeAll(
      WATCHED_EVENTS.map((eventType) => eventSink.stream({ afterSequence, eventType })),
      { concurrency: "unbounded" },
    ).pipe(
      Stream.tap((stored) =>
        Effect.sync(() => {
          cursor = Math.max(cursor, stored.sequence);
          retryMs = 1_000;
        }),
      ),
      Stream.filter(
        (stored) =>
          stored.event.type !== "turn-item.updated" ||
          turnItemCanChangeUserWait(stored.event.payload),
      ),
      // A run's end holds its call for 30 s; each other call is a read or two and a POST.
      Stream.mapEffect((stored) => alerts.consider(stored.event.threadId), {
        concurrency: "unbounded",
        unordered: true,
      }),
      Stream.runDrain,
    );

  yield* Effect.suspend(() => runFrom(cursor)).pipe(
    Effect.catchCause((cause) =>
      Effect.logError("Phone alerts listener stopped; starting again", {
        cause: Cause.pretty(cause),
      }),
    ),
    Effect.andThen(
      Effect.suspend(() => {
        const wait = retryMs;
        retryMs = Math.min(retryMs * 2, LISTENER_RETRY_MAX_MS);
        return Effect.sleep(wait);
      }),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  yield* changedQuestions.pipe(
    Stream.runForEach((threadId) => alerts.considerQuestions(threadId).pipe(Effect.forkScoped)),
    Effect.catchCause((cause) =>
      Effect.logError("Phone alerts stopped hearing questions", { cause: Cause.pretty(cause) }),
    ),
    Effect.forkScoped,
  );

  yield* Effect.gen(function* () {
    yield* store.pruneAlerts(isoAt(now - ALERT_RETENTION_MS));
    if ((yield* store.count) === 0) return;
    const snapshot = yield* threads.getAgentAwarenessSnapshot(undefined, {
      completedAfter: isoAt(now - CATCH_UP_MS),
    });
    yield* Effect.forEach(
      snapshot.threads,
      (thread) =>
        Effect.all([alerts.consider(thread.id), alerts.considerQuestions(thread.id)], {
          concurrency: 2,
          discard: true,
        }),
      { concurrency: 8, discard: true },
    );
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Phone alerts catch-up failed", { cause: Cause.pretty(cause) }),
    ),
    Effect.forkScoped,
  );
});

export const layerListener = Layer.effectDiscard(
  Effect.gen(function* () {
    const events = yield* EventSink.EventSinkV2;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* listen({ events, threads, changedQuestions: decisions.changed });
  }),
);
