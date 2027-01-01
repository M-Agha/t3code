import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  EnvironmentId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  AuthSessionId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ForkUses } from "@t3tools/contracts/phoneAlerts";
import { WS_METHODS, WsRpcGroup } from "@t3tools/contracts/rpc";
import { ThreadDecisionsSnapshot } from "@t3tools/contracts/threadDecisions";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as RpcTest from "effect/rpc/RpcTest";
import * as TestClock from "effect/testing/TestClock";

import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ThreadDecisions from "../decisions/ThreadDecisions.ts";
import { phoneAlertsWsHandlers } from "../ws.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { FORK_USE_FILE } from "./forkUse.ts";
import * as PhoneAlerts from "./PhoneAlerts.ts";
import * as PhoneAlertsStore from "./PhoneAlertsStore.ts";
import {
  type Delivery,
  makeStandInPushService,
  makeSubscriber,
  type Subscriber,
} from "./testkit/standInPushService.ts";
import { generateVapidKeys } from "./webPush.ts";

const ENV = EnvironmentId.make("env-a");
const THREAD = ThreadId.make("thread-a");
const CHILD = ThreadId.make("thread-a-child");
const RUN = RunId.make("run-1");
const RUN2 = RunId.make("run-2");
const SESSION = "session-1";
const T0 = Date.parse("2026-12-24T12:00:00.000Z");
const at = (ms: number) => DateTime.makeUnsafe(ms);
const iso = (ms: number) => DateTime.formatIso(at(ms));

const shell = (
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell => ({
  id: THREAD,
  projectId: ProjectId.make("project-a"),
  title: "Release notes",
  providerInstanceId: ProviderInstanceId.make("codex"),
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test-model" },
  runtimeMode: "full-access",
  interactionMode: "default",
  worktreePath: null,
  activeProviderThreadId: null,
  lineage: { rootThreadId: THREAD, parentThreadId: null, relationshipToParent: null },
  forkedFrom: null,
  createdBy: "user",
  creationSource: "web",
  activeRunId: null,
  latestVisibleMessage: null,
  hasActionableProposedPlan: false,
  itemCount: 0,
  visibleItemCount: 0,
  lastVisitedAt: null,
  deletedAt: null,
  branch: null,
  linkedPullRequest: null,
  status: "idle",
  activityRunStatus: null,
  pendingRuntimeRequest: null,
  pendingBackgroundTasks: [],
  latestRunId: null,
  latestRunRequestedAt: null,
  latestRunStartedAt: null,
  latestRunCompletedAt: null,
  latestUserMessageAt: null,
  createdAt: at(T0),
  updatedAt: at(T0 + 60_000),
  archivedAt: null,
  settledOverride: null,
  settledAt: null,
  snoozedUntil: null,
  snoozedAt: null,
  pinnedAt: null,
  ...overrides,
});

const waiting = (kind: "user_input" | "command") =>
  shell({
    status: "running",
    activityRunStatus: "running",
    activeRunId: RUN,
    latestRunId: RUN,
    pendingRuntimeRequest: {
      id: RuntimeRequestId.make(`request-${kind}`),
      kind,
      createdAt: at(T0 + 60_000),
    },
  });

const ended = (
  status: "completed" | "failed",
  overrides: Partial<OrchestrationV2ThreadShell> = {},
) =>
  shell({
    status,
    latestRunId: RUN,
    latestRunStartedAt: at(T0 + 30_000),
    latestRunCompletedAt: at(T0 + 60_000),
    ...overrides,
  });

const decodeSnapshot = Schema.decodeUnknownSync(ThreadDecisionsSnapshot);

const snapshotWith = (
  questions: ReadonlyArray<{
    label: string;
    keyWords: string;
    askedAt: number;
    state?: string;
    source?: string;
    question?: string;
    options?: ReadonlyArray<{ label: string; detail?: string }>;
  }>,
) =>
  decodeSnapshot({
    threadId: THREAD,
    questions: questions.map((q) => ({
      label: q.label,
      keyWords: q.keyWords,
      question: q.question ?? "Ship it today?",
      options: q.options ?? null,
      pick: "yes",
      reason: "CI passed.",
      sourceMessageId: q.source ?? "message-1",
      askedAt: iso(q.askedAt),
      state: q.state ?? "open",
      answerText: null,
      answerMessageId: null,
      resolvedAt: null,
    })),
    decidedWithoutAsking: [],
    openCount: questions.length,
    parked: [],
    parkedOpenCount: 0,
    artifacts: [],
    artifactCount: 0,
  });

const brokenRemove = Effect.fail(
  new SqlError.SqlError({
    reason: new SqlError.LockTimeoutError({ cause: new Error("the database is locked") }),
  }),
);

/** One test's world: threads the awareness snapshot returns, the decision read, a push service. */
const makeWorld = () => {
  // Fork (use counter): what reached the counter.
  const counted: Array<ForkUses> = [];
  const threads = new Map<ThreadId, OrchestrationV2ThreadShell>();
  // `snapshot` answers for every thread, unless `byThread` names the thread.
  const decisions: {
    snapshot: ThreadDecisionsSnapshot;
    byThread: Map<ThreadId, ThreadDecisionsSnapshot>;
  } = { snapshot: snapshotWith([]), byThread: new Map() };
  // How many reads of the threads fail from now on; `during` runs once, inside the next read.
  // `beforeDecide` runs once, between a release's reads and its transaction; `removes` fails every
  // removal of a device's row.
  const failing: {
    reads: number;
    during: Effect.Effect<void> | undefined;
    beforeDecide: Effect.Effect<void> | undefined;
    removes: boolean;
  } = { reads: 0, during: undefined, beforeDecide: undefined, removes: false };
  const phone = makeSubscriber("https://fcm.googleapis.com/fcm/send/phone");
  const ipad = makeSubscriber("https://web.push.apple.com/ipad");
  const service = makeStandInPushService([phone, ipad]);
  const put = (thread: OrchestrationV2ThreadShell) => threads.set(thread.id, thread);
  const read = (threadId?: ThreadId) =>
    Effect.sync(() => ({
      threads: [...threads.values()].filter(
        (thread) => threadId === undefined || thread.id === threadId,
      ),
    }));
  const source = {
    threads: {
      getAgentAwarenessSnapshot: (threadId?: ThreadId) =>
        Effect.suspend(() => {
          const during = failing.during;
          failing.during = undefined;
          if (during !== undefined) return during.pipe(Effect.andThen(read(threadId)));
          if (failing.reads > 0) {
            failing.reads -= 1;
            return Effect.die(new Error("the thread read failed"));
          }
          return read(threadId);
        }),
    },
    decisions: {
      snapshot: (threadId: ThreadId) =>
        Effect.sync(() => decisions.byThread.get(threadId) ?? decisions.snapshot),
    },
    addUses: (uses: ForkUses) => Effect.sync(() => void counted.push(uses)),
  };
  const storeLayer = Layer.effect(
    PhoneAlertsStore.PhoneAlertsStore,
    Effect.map(PhoneAlertsStore.PhoneAlertsStore, (store) =>
      PhoneAlertsStore.PhoneAlertsStore.of({
        ...store,
        decide: (input) =>
          Effect.suspend(() => {
            const before = failing.beforeDecide ?? Effect.void;
            failing.beforeDecide = undefined;
            return before.pipe(Effect.andThen(store.decide(input)));
          }),
        remove: (endpoint) =>
          Effect.suspend(() =>
            // A failure of the store's own kind, as a busy database gives.
            failing.removes ? brokenRemove : store.remove(endpoint),
          ),
      }),
    ),
  ).pipe(Layer.provide(PhoneAlertsStore.layer));
  const layer = Layer.effect(PhoneAlerts.PhoneAlerts, PhoneAlerts.makeWithSource(source)).pipe(
    Layer.provideMerge(storeLayer),
    Layer.provide(
      Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
        getEnvironmentId: Effect.succeed(ENV),
      }),
    ),
    Layer.provide(FetchHttpClient.layer),
  );
  return { threads, put, decisions, failing, phone, ipad, service, source, layer, counted };
};
type World = ReturnType<typeof makeWorld>;

/**
 * The secret store in memory. The real one reads a file, which `settle` cannot wait for: on a slow
 * machine the clock moved before a release had read the push key, and the test failed.
 */
const layerSecrets = Layer.sync(ServerSecretStore.ServerSecretStore, () => {
  const secrets = new Map<string, Uint8Array>();
  return ServerSecretStore.ServerSecretStore.of({
    get: (name) => Effect.sync(() => Option.fromUndefinedOr(secrets.get(name))),
    set: (name, value) => Effect.sync(() => void secrets.set(name, value)),
    create: (name, value) =>
      Effect.suspend(() => {
        if (secrets.has(name)) {
          return Effect.fail(
            new ServerSecretStore.SecretStorePersistError({
              resource: name,
              cause: new Error("the secret exists"),
            }),
          );
        }
        secrets.set(name, value);
        return Effect.void;
      }),
    getOrCreateRandom: () => Effect.die(new Error("phone alerts make no random secret")),
    remove: (name) => Effect.sync(() => void secrets.delete(name)),
  });
});

const layerPlatform = Layer.merge(SqlitePersistence.layerMemory, layerSecrets);

const seedSession = (sessionId = SESSION, expiresAt = T0 + 86_400_000) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO auth_sessions (session_id, subject, scopes, method, issued_at, expires_at)
      VALUES (${sessionId}, 'owner', '[]', 'pairing', ${iso(T0)}, ${iso(expiresAt)})
    `;
  });

/** The run's row, as upstream's projection keeps it: a question asked since `requested_at` is its. */
const seedRun = (runId: RunId, requestedAt: number, ordinal = 1) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO orchestration_v2_projection_runs
        (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
      VALUES (${runId}, ${THREAD}, ${ordinal}, 'codex', 'completed', ${iso(requestedAt)}, '{}')
    `;
  });

const turnOn = (subscriber: Subscriber, finished = false, sessionId = SESSION) =>
  Effect.gen(function* () {
    const alerts = yield* PhoneAlerts.PhoneAlerts;
    const publicKey = yield* alerts.publicKey;
    yield* alerts.subscribe(
      { endpoint: subscriber.endpoint, ...subscriber.keys, publicKey, finished },
      sessionId,
    );
  });

/** Runs a test in a world whose clock reads T0, with one live auth session. */
const inWorld = <A, E>(
  body: (
    world: World,
  ) => Effect.Effect<
    A,
    E,
    | PhoneAlerts.PhoneAlerts
    | PhoneAlertsStore.PhoneAlertsStore
    | SqlClient.SqlClient
    | ServerSecretStore.ServerSecretStore
  >,
) => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* TestClock.setTime(T0 - PhoneAlerts.IN_USE_LEASE_MS);
    yield* seedSession();
    return yield* startService.pipe(Effect.andThen(body(world)), Effect.provide(world.layer));
  }).pipe(
    Effect.provideService(FetchHttpClient.Fetch, world.service.fetch),
    Effect.provide(layerPlatform),
  );
};

const kinds = (deliveries: ReadonlyArray<Delivery>) =>
  deliveries.map((delivery) => {
    const payload = delivery.payload as { kind: string; detail?: string; more?: number };
    return [delivery.endpoint, payload.kind, payload.detail ?? null, payload.more ?? 0] as const;
  });

const consider = (threadId: ThreadId = THREAD) =>
  PhoneAlerts.PhoneAlerts.pipe(Effect.flatMap((alerts) => alerts.consider(threadId)));

/** Considers the thread's questions and lets them settle. */
const considerQuestions = (threadId: ThreadId = THREAD) =>
  Effect.gen(function* () {
    const alerts = yield* PhoneAlerts.PhoneAlerts;
    const fiber = yield* Effect.forkChild(alerts.considerQuestions(threadId));
    yield* TestClock.adjust(PhoneAlerts.QUESTION_SETTLE_MS);
    yield* Fiber.join(fiber);
  });

/** Runs a run's end through its 30 s wait. */
const considerEnded = (threadId: ThreadId = THREAD) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(consider(threadId));
    yield* settle;
    yield* TestClock.adjust(PhoneAlerts.RESULT_WAIT_MS);
    yield* Fiber.join(fiber);
    yield* settle;
  });

/**
 * The service starts as if a device had just said it was in use: nothing goes out in its first
 * 45 s. Tests start after that, at T0, unless they test it.
 */
const startService = Effect.gen(function* () {
  yield* PhoneAlerts.PhoneAlerts;
  yield* TestClock.adjust(PhoneAlerts.IN_USE_LEASE_MS);
  yield* settle;
});

/** A device in use says so, as the web app does every 30 s; a seen `seenAgoMs` before now. */
const inUse = (threadId: ThreadId | null = null, seenAgoMs: number | null = null, active = true) =>
  Effect.gen(function* () {
    const alerts = yield* PhoneAlerts.PhoneAlerts;
    const now = yield* Clock.currentTimeMillis;
    yield* alerts.inUse({
      threadId,
      seenAt: seenAgoMs === null ? null : now - seenAgoMs,
      active,
    });
  });

/** Lets the lease run out, and the release that follows post. */
const leaseRunsOut = Effect.gen(function* () {
  yield* TestClock.adjust(PhoneAlerts.IN_USE_LEASE_MS);
  yield* settle;
});

const PHONE = (world: World) => world.phone.endpoint;

/**
 * Waits until the stand-in took this many pushes, as vitest's `expect.poll` bounds it: a release
 * that never runs fails the test that waits on it, by name, instead of hanging it.
 */
const delivered = (world: World, count: number) =>
  Effect.promise(() =>
    expect.poll(() => world.service.deliveries.length).toBeGreaterThanOrEqual(count),
  );

/** Exactly this many pushes, once they settle: where a second alert would be the bug. */
const deliveredExactly = (world: World, count: number) =>
  Effect.gen(function* () {
    yield* delivered(world, count);
    yield* settle;
    assert.strictEqual(world.service.deliveries.length, count, "pushes delivered");
  });

/** Lets forked work and the stand-in's promise-based POSTs run to their end. */
const settle = Effect.forEach(Array.from({ length: 30 }), () => Effect.yieldNow, { discard: true });

it.effect("makes no key and sends nothing while no device turned alerts on", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      world.put(waiting("user_input"));
      yield* consider();
      world.decisions.snapshot = snapshotWith([{ label: "Q1", keyWords: "x", askedAt: T0 + 1 }]);
      yield* considerQuestions();
      const secrets = yield* ServerSecretStore.ServerSecretStore;
      assert.isTrue(Option.isNone(yield* secrets.get(PhoneAlerts.VAPID_SECRET)));
      assert.deepStrictEqual(world.service.calls, []);
    }),
  ),
);

it.effect(
  "alerts once for a thread that waits for an answer, with its title and a tag per thread",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        world.put(waiting("user_input"));
        yield* consider();
        yield* consider();
        assert.deepStrictEqual(
          world.service.deliveries.map((d) => d.payload),
          [
            {
              v: 1,
              kind: "answer",
              environmentId: ENV,
              threadId: THREAD,
              title: "Release notes",
              waitsOn: "request",
              tag: `thread:${ENV}:${THREAD}`,
            },
          ],
        );
      }),
    ),
);

it.effect("alerts for a thread that waits for an approval", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(waiting("command"));
      yield* consider();
      assert.deepStrictEqual(kinds(world.service.deliveries), [
        [PHONE(world), "approval", null, 0],
      ]);
    }),
  ),
);

it.effect("cuts a long title to a size a push can carry", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put({ ...waiting("command"), title: "x".repeat(5_000) });
      yield* consider();
      const payload = world.service.deliveries[0]?.payload as { title: string };
      assert.strictEqual(payload.title.length, 120);
      assert.isTrue(payload.title.endsWith("…"));
    }),
  ),
);

it.effect("alerts a question as the Tracker shows it, while the run still works", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(
        shell({
          status: "running",
          activityRunStatus: "running",
          activeRunId: RUN,
          latestRunId: RUN,
        }),
      );
      world.decisions.snapshot = snapshotWith([
        { label: "Q5", keyWords: "answered", askedAt: T0 + 50_000, state: "answered" },
        { label: "Q4", keyWords: "ship order", askedAt: T0 + 45_000 },
      ]);
      yield* considerQuestions();
      yield* considerQuestions();
      assert.deepStrictEqual(kinds(world.service.deliveries), [
        [PHONE(world), "question", "Q4, ship order", 0],
      ]);
    }),
  ),
);

it.effect("carries the whole question and its choices, readable by the device alone", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(shell());
      world.decisions.snapshot = snapshotWith([
        {
          label: "Q4",
          keyWords: "ship order",
          askedAt: T0 + 45_000,
          question: "Ship the parser first, or the exporter?",
          options: [{ label: "Parser", detail: "It blocks two others." }, { label: "Exporter" }],
        },
        { label: "Q5", keyWords: "rollback", askedAt: T0 + 45_000 },
      ]);
      yield* considerQuestions();
      const [delivery] = world.service.deliveries;
      expect(delivery?.payload).toMatchObject({
        title: "Release notes",
        detail: "Q4, ship order",
        question: "Ship the parser first, or the exporter?\n• Parser\n• Exporter",
        more: 1,
      });
      // What the push service itself receives: the address, the headers and the body.
      const [request] = world.service.requests;
      const received = [
        request?.endpoint,
        ...[...(request?.headers ?? [])].flat(),
        request?.body.toString("latin1"),
      ].join("\n");
      expect(received).toContain("aes128gcm");
      // Named whole, so nothing can ride along encoded either.
      expect(request?.endpoint).toBe(world.phone.endpoint);
      expect(Object.fromEntries(request?.headers ?? [])).toEqual({
        // The token's first part is base64url of {"typ":"JWT","alg":"ES256"}; its claims are below.
        authorization: expect.stringMatching(
          /^vapid t=eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9\.[\w-]+\.[\w-]{86}, k=[\w-]{87}$/,
        ),
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        // The SHA-256 of "env-a:thread-a", base64url, its first 32 characters (by openssl).
        topic: "-Vch0HNhsin7dOMZD_w7avLD5WEGCtQe",
        ttl: "86400",
        urgency: "high",
      });
      expect(delivery?.claims).toEqual({
        aud: "https://fcm.googleapis.com",
        // Half a day from when it was sent: Apple and Google answer 403 past 24 hours.
        exp: (T0 + PhoneAlerts.QUESTION_SETTLE_MS) / 1000 + 12 * 60 * 60,
        sub: "mailto:alerts@example.com",
      });
      for (const secret of [
        "Release notes",
        "ship order",
        "parser",
        "Parser",
        "Exporter",
        THREAD,
      ]) {
        expect(received).not.toContain(secret);
      }
    }),
  ),
);

it.effect("cuts a question to what a push service takes, on a whole character", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(shell());
      const question = '🙂"é\n'.repeat(1_000);
      world.decisions.snapshot = snapshotWith([
        { label: "Q4", keyWords: "ship order", askedAt: T0 + 45_000, question },
      ]);
      yield* considerQuestions();
      const size = world.service.requests[0]?.body.length ?? 0;
      // The most every push service must take (RFC 8030 §7.2), and no more than one character short of it.
      expect(size).toBeLessThanOrEqual(4096);
      expect(size).toBeGreaterThan(4096 - 4);
      const payload = world.service.deliveries[0]?.payload as { question: string; detail: string };
      expect(payload.detail).toBe("Q4, ship order");
      expect(payload.question.endsWith("…")).toBe(true);
      expect(question.startsWith(payload.question.slice(0, -1))).toBe(true);
      expect(payload.question.isWellFormed()).toBe(true);
    }),
  ),
);

it.effect("leaves a question that just fits whole, and cuts one a character longer", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(shell());
      const ask = Effect.fnUntraced(function* (length: number) {
        const question = "a".repeat(length);
        world.decisions.snapshot = snapshotWith([
          {
            label: "Q4",
            keyWords: "ship order",
            askedAt: T0 + 45_000,
            source: `message-${length}`,
            question,
          },
        ]);
        yield* considerQuestions();
        const payload = world.service.deliveries.at(-1)?.payload as { question: string };
        return { size: world.service.requests.at(-1)?.body.length ?? 0, text: payload.question };
      });
      const short = yield* ask(100);
      const most = 100 + 4096 - short.size;
      expect(yield* ask(most)).toEqual({ size: 4096, text: "a".repeat(most) });
      // The "…" takes three bytes.
      expect(yield* ask(most + 1)).toEqual({ size: 4096, text: `${"a".repeat(most - 3)}…` });
    }),
  ),
);

it.effect("cuts key words that would leave the question no room", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(shell());
      world.decisions.snapshot = snapshotWith([
        { label: "Q4", keyWords: "k".repeat(5_000), askedAt: T0 + 45_000 },
      ]);
      yield* considerQuestions();
      expect(world.service.deliveries[0]?.payload).toMatchObject({
        detail: `Q4, ${"k".repeat(115)}…`,
        question: "Ship it today?",
      });
      // An emoji across the cut goes whole: half of one shows as a broken mark.
      world.decisions.snapshot = snapshotWith([
        {
          label: "Q4",
          keyWords: `${"k".repeat(114)}🙂 more`,
          askedAt: T0 + 45_000,
          source: "message-2",
        },
      ]);
      yield* considerQuestions();
      expect(world.service.deliveries[1]?.payload).toMatchObject({
        detail: `Q4, ${"k".repeat(114)}…`,
      });
    }),
  ),
);

it.effect("makes one alert of questions asked together, and another for a later one", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(shell());
      world.decisions.snapshot = snapshotWith([
        { label: "Q2", keyWords: "deploy window", askedAt: T0 + 70_000 },
        { label: "Q3", keyWords: "rollback", askedAt: T0 + 70_000 },
      ]);
      const alerts = yield* PhoneAlerts.PhoneAlerts;
      // A second change inside the settling wait joins the first.
      const first = yield* Effect.forkChild(alerts.considerQuestions(THREAD));
      yield* TestClock.adjust(1_000);
      yield* alerts.considerQuestions(THREAD);
      yield* TestClock.adjust(PhoneAlerts.QUESTION_SETTLE_MS);
      yield* Fiber.join(first);
      // Asked again in a later reply: a new source message, a new question.
      world.decisions.snapshot = snapshotWith([
        { label: "Q2", keyWords: "deploy window", askedAt: T0 + 90_000, source: "message-2" },
      ]);
      yield* considerQuestions();
      assert.deepStrictEqual(kinds(world.service.deliveries), [
        [PHONE(world), "question", "Q2, deploy window", 1],
        [PHONE(world), "question", "Q2, deploy window", 0],
      ]);
    }),
  ),
);

it.effect(
  "hears the Tracker's changes, and alerts no question of a thread not the owner's own",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        world.decisions.snapshot = snapshotWith([
          { label: "Q1", keyWords: "pick", askedAt: T0 + 70_000 },
        ]);
        for (const notOwn of [
          shell({ archivedAt: at(T0) }),
          shell({ snoozedAt: at(T0), snoozedUntil: at(T0 + 3_600_000) }),
          shell({
            lineage: {
              rootThreadId: THREAD,
              parentThreadId: CHILD,
              relationshipToParent: "subagent",
            },
          }),
        ]) {
          world.put(notOwn);
          yield* considerQuestions();
        }
        assert.deepStrictEqual(world.service.calls, []);
        world.put(shell());
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* PhoneAlerts.listen({
              events: { latestSequence: () => Effect.succeed(0), stream: () => Stream.never },
              threads: world.source.threads,
              changedQuestions: Stream.make(THREAD),
            });
            yield* settle;
            yield* TestClock.adjust(PhoneAlerts.QUESTION_SETTLE_MS);
            yield* delivered(world, 1);
          }),
        );
        assert.deepStrictEqual(kinds(world.service.deliveries), [
          [PHONE(world), "question", "Q1, pick", 0],
        ]);
      }),
    ),
);

it.effect("sends finished only to a device that turned it on", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      yield* turnOn(world.ipad, true);
      yield* seedRun(RUN, T0 + 20_000);
      world.put(ended("completed"));
      yield* considerEnded();
      assert.deepStrictEqual(kinds(world.service.deliveries), [
        [world.ipad.endpoint, "finished", null, 0],
      ]);
    }),
  ),
);

it.effect("keeps finished quiet when the run left a question open, but not for an older one", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone, true);
      yield* seedRun(RUN, T0 + 20_000);
      world.put(shell());
      // Asked before this run, and alerted then.
      world.decisions.snapshot = snapshotWith([{ label: "Q3", keyWords: "old ask", askedAt: T0 }]);
      yield* considerQuestions();
      world.put(ended("completed"));
      yield* considerEnded();
      const run2 = RunId.make("run-2");
      yield* seedRun(run2, T0 + 100_000, 2);
      world.decisions.snapshot = snapshotWith([
        { label: "Q4", keyWords: "ship order", askedAt: T0 + 110_000 },
        { label: "Q3", keyWords: "old ask", askedAt: T0 },
      ]);
      world.put(ended("completed", { latestRunId: run2, latestRunCompletedAt: at(T0 + 120_000) }));
      yield* considerEnded();
      assert.deepStrictEqual(kinds(world.service.deliveries), [
        [PHONE(world), "question", "Q3, old ask", 0],
        [PHONE(world), "finished", null, 0],
        [PHONE(world), "question", "Q4, ship order", 0],
      ]);
    }),
  ),
);

it.effect("alerts a failed run after 30 s, and not one that ran again by then", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(ended("failed"));
      const first = yield* Effect.forkChild(consider());
      yield* TestClock.adjust(PhoneAlerts.RESULT_WAIT_MS - 1);
      assert.deepStrictEqual(world.service.deliveries, []);
      yield* TestClock.adjust(1);
      yield* Fiber.join(first);
      assert.deepStrictEqual(kinds(world.service.deliveries), [[PHONE(world), "failed", null, 0]]);

      world.put(ended("failed", { latestRunId: RunId.make("run-2") }));
      const second = yield* Effect.forkChild(consider());
      yield* Effect.yieldNow;
      // The retry failed too: its own run alerts on its own; this one says nothing.
      world.put(ended("failed", { latestRunId: RunId.make("run-3") }));
      yield* TestClock.adjust(PhoneAlerts.RESULT_WAIT_MS);
      yield* Fiber.join(second);
      assert.strictEqual(world.service.deliveries.length, 1);
    }),
  ),
);

it.effect("sends one alert per run across a restart", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* TestClock.setTime(T0 - PhoneAlerts.IN_USE_LEASE_MS);
    yield* seedSession();
    yield* seedRun(RUN, T0 + 20_000);
    world.put(ended("completed"));
    yield* Effect.gen(function* () {
      yield* startService;
      yield* turnOn(world.phone, true);
      yield* considerEnded();
    }).pipe(Effect.provide(world.layer));
    yield* Effect.gen(function* () {
      yield* startService;
      yield* considerEnded();
    }).pipe(Effect.provide(world.layer));
    assert.strictEqual(world.service.deliveries.length, 1);
  }).pipe(
    Effect.provideService(FetchHttpClient.Fetch, world.service.fetch),
    Effect.provide(layerPlatform),
  );
});

it.effect("deletes a subscription the push service says is gone", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.service.status.set(PHONE(world), 410);
      world.put(waiting("user_input"));
      yield* consider();
      assert.strictEqual(yield* (yield* PhoneAlertsStore.PhoneAlertsStore).count, 0);
    }),
  ),
);

it.effect("drops a subscription made with an old key once the push service refuses it", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      yield* turnOn(world.ipad);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE fork_push_subscriptions SET public_key = 'old' WHERE endpoint = ${world.ipad.endpoint}`;
      world.service.status.set(world.ipad.endpoint, 403);
      world.service.status.set(PHONE(world), 403);
      world.put(waiting("user_input"));
      yield* consider();
      const store = yield* PhoneAlertsStore.PhoneAlertsStore;
      assert.isUndefined(yield* store.get(world.ipad.endpoint));
      // Its own key refused (a bad token, say): kept, and logged.
      assert.isDefined(yield* store.get(PHONE(world)));
    }),
  ),
);

it.effect(
  "tries again after a network error, a timeout, a 429 or a 5xx, past a minute, and not after a 400",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        world.service.answers.set(PHONE(world), ["network", "hang", 429, 503, 500]);
        world.put(waiting("user_input"));
        const fiber = yield* Effect.forkChild(consider());
        // 10 s timeout, then waits of 2, 4, 8, 16 and 32 s.
        for (let step = 0; step < 12; step += 1) yield* TestClock.adjust(Duration.seconds(10));
        yield* Fiber.join(fiber);
        assert.strictEqual(world.service.calls.length, 6);
        assert.deepStrictEqual(kinds(world.service.deliveries), [
          [PHONE(world), "answer", null, 0],
        ]);

        world.service.answers.set(PHONE(world), [400]);
        world.put(waiting("command"));
        yield* consider();
        assert.strictEqual(world.service.calls.length, 7);
      }),
    ),
);

it.effect(
  "drops a revoked session's subscription, keeps one that ran out, and one idle 30 days",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* seedSession("session-ran-out", T0 - 1);
        yield* seedSession("session-revoked");
        yield* turnOn(world.phone, false, "session-ran-out");
        yield* turnOn(world.ipad, false, "session-revoked");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE auth_sessions SET revoked_at = ${iso(T0)} WHERE session_id = 'session-revoked'`;
        world.put(waiting("user_input"));
        yield* consider();
        assert.deepStrictEqual(world.service.calls, [PHONE(world)]);
        const store = yield* PhoneAlertsStore.PhoneAlertsStore;
        assert.isUndefined(yield* store.get(world.ipad.endpoint));
        yield* TestClock.adjust(PhoneAlertsStore.SUBSCRIPTION_MAX_IDLE_MS + 1);
        world.put(waiting("command"));
        yield* consider();
        assert.strictEqual(yield* store.count, 0);
      }),
    ),
);

it.effect(
  "refuses an unlisted address, keys of the wrong size, and a subscription made with another key",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        const alerts = yield* PhoneAlerts.PhoneAlerts;
        const publicKey = yield* alerts.publicKey;
        const base = { endpoint: PHONE(world), ...world.phone.keys, publicKey, finished: false };
        const offList = yield* Effect.flip(
          alerts.subscribe({ ...base, endpoint: "https://push.example.com/x" }, SESSION),
        );
        assert.strictEqual(offList.message, "Refused push address: not a known push service.");
        const short = yield* Effect.flip(alerts.subscribe({ ...base, auth: "AAAA" }, SESSION));
        assert.strictEqual(short.message, "Refused push keys of the wrong size.");
        const stale = yield* Effect.flip(
          alerts.subscribe({ ...base, publicKey: "another" }, SESSION),
        );
        assert.strictEqual(stale.staleKey, true);
        assert.strictEqual(yield* (yield* PhoneAlertsStore.PhoneAlertsStore).count, 0);
      }),
    ),
);

it.effect("sends nothing that happened before the device turned alerts on", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(T0 + 120_000);
      yield* turnOn(world.phone);
      // The thread moved after the device turned alerts on; its request is older.
      world.put({ ...waiting("user_input"), updatedAt: at(T0 + 180_000) });
      yield* consider();
      world.put(shell());
      world.decisions.snapshot = snapshotWith([
        { label: "Q1", keyWords: "x", askedAt: T0 + 100_000 },
      ]);
      yield* considerQuestions();
      assert.deepStrictEqual(world.service.calls, []);
    }),
  ),
);

it.effect("alerts a subagent's approval on its parent, and nothing for its finished run", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      // Every kind on, so a child's finished run would reach it.
      yield* turnOn(world.phone, true);
      world.put(shell());
      const child = {
        id: CHILD,
        title: "Child",
        lineage: {
          rootThreadId: THREAD,
          parentThreadId: THREAD,
          relationshipToParent: "subagent" as const,
        },
        createdBy: "agent" as const,
        creationSource: "mcp" as const,
      };
      world.put(ended("completed", child));
      yield* considerEnded(CHILD);
      assert.deepStrictEqual(world.service.calls, []);
      world.put(
        shell({
          ...child,
          status: "running",
          activityRunStatus: "running",
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("child-request"),
            kind: "command",
            createdAt: at(T0 + 60_000),
          },
        }),
      );
      yield* consider(CHILD);
      assert.deepStrictEqual(world.service.deliveries[0]?.payload, {
        v: 1,
        kind: "approval",
        environmentId: ENV,
        threadId: THREAD,
        title: "Release notes",
        waitsOn: "other",
        tag: `thread:${ENV}:${THREAD}`,
      });
    }),
  ),
);

it.effect("gives no alert for a run that ended while the thread was snoozed", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone, true);
      yield* seedRun(RUN, T0 + 20_000);
      world.put(ended("completed", { snoozedAt: at(T0), snoozedUntil: at(T0 + 3_600_000) }));
      yield* considerEnded();
      assert.deepStrictEqual(world.service.calls, []);
    }),
  ),
);

it.effect("tests and turns off only the caller's own device", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* seedSession("session-2");
      yield* turnOn(world.phone);
      const alerts = yield* PhoneAlerts.PhoneAlerts;
      const other = yield* Effect.flip(alerts.test(PHONE(world), "session-2"));
      assert.strictEqual(other.message, "Alerts are not on for this device.");
      yield* Effect.flip(alerts.unsubscribe(PHONE(world), "session-2"));
      assert.deepStrictEqual(world.service.calls, []);
      assert.deepStrictEqual(yield* alerts.test(PHONE(world), SESSION), { outcome: "sent" });
      world.service.answers.set(PHONE(world), [403]);
      assert.deepStrictEqual(yield* alerts.test(PHONE(world), SESSION), {
        outcome: "failed",
        reason: "push service refused the token",
      });
      assert.deepStrictEqual(kinds(world.service.deliveries), [[PHONE(world), "test", null, 0]]);
      yield* alerts.unsubscribe(PHONE(world), SESSION);
      assert.strictEqual(yield* (yield* PhoneAlertsStore.PhoneAlertsStore).count, 0);
    }),
  ),
);

/** A stored event as the event sink hands it over; only the fields `listen` reads. */
const storedEvent = (sequence: number, type: string, threadId: ThreadId, payload: unknown = {}) =>
  ({ sequence, event: { type, threadId, payload } }) as never;

it.effect("hears a secret card, a link card, a subagent's wait and a background task's mark", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      const card = (id: string) => ({
        id: RuntimeRequestId.make(id),
        kind: "user_input" as const,
        createdAt: at(T0 + 60_000),
        blocking: true,
        userOnly: true,
      });
      const SECRET = ThreadId.make("thread-secret");
      const LINK = ThreadId.make("thread-link");
      const TASK = ThreadId.make("thread-task");
      const PARENT = ThreadId.make("thread-parent");
      const FILTERED = ThreadId.make("thread-filtered");
      world.put({ ...waiting("user_input"), id: FILTERED });
      const SUB = ThreadId.make("thread-sub");
      world.put(
        shell({
          id: SECRET,
          status: "running",
          activityRunStatus: "running",
          pendingRuntimeRequest: card("secret"),
        }),
      );
      // A link card still asks after its run ended.
      world.put(
        shell({
          id: LINK,
          status: "completed",
          latestRunId: RUN,
          pendingRuntimeRequest: card("link"),
        }),
      );
      world.put(
        shell({
          id: TASK,
          status: "running",
          activityRunStatus: "running",
          pendingBackgroundTasks: [
            {
              taskId: "task-1",
              kind: "shell",
              needsUserAction: true,
              needsUserActionAt: iso(T0 + 60_000),
            } as never,
          ],
        }),
      );
      world.put(shell({ id: PARENT }));
      world.put(
        shell({
          id: SUB,
          lineage: {
            rootThreadId: PARENT,
            parentThreadId: PARENT,
            relationshipToParent: "subagent",
          },
          createdBy: "agent",
          creationSource: "mcp",
          status: "running",
          activityRunStatus: "running",
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("sub-q"),
            kind: "command",
            createdAt: at(T0 + 60_000),
          },
        }),
      );
      const events = [
        storedEvent(1, "turn-item.updated", SECRET, { type: "secret_request" }),
        storedEvent(2, "turn-item.updated", LINK, { type: "link_request" }),
        storedEvent(3, "turn-item.updated", TASK, { type: "assistant_message" }),
        storedEvent(4, "provider-thread.updated", TASK),
        storedEvent(5, "subagent.updated", SUB),
        // A turn item that cannot change a wait: filtered out, though its thread waits.
        storedEvent(6, "turn-item.updated", FILTERED, { type: "assistant_message" }),
      ];
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* PhoneAlerts.listen({
            events: {
              latestSequence: () => Effect.succeed(0),
              stream: ({ eventType }: { eventType?: string }) =>
                Stream.fromIterable(
                  events.filter((e) => (e as { event: { type: string } }).event.type === eventType),
                ).pipe(Stream.concat(Stream.never)),
            } as never,
            // The catch-up finds nothing: only the events can bring these threads in.
            threads: {
              getAgentAwarenessSnapshot: (threadId?: ThreadId) =>
                threadId === undefined
                  ? Effect.succeed({ threads: [] })
                  : world.source.threads.getAgentAwarenessSnapshot(threadId),
            },
            changedQuestions: Stream.never,
          });
          for (let i = 0; i < 20; i += 1) yield* Effect.yieldNow;
        }),
      );
      const threadsAlerted = world.service.deliveries
        .map((d) => (d.payload as { threadId: string }).threadId)
        .sort();
      assert.deepStrictEqual(threadsAlerted, [LINK, PARENT, SECRET, TASK].sort());
      const task = world.service.deliveries.find(
        (d) => (d.payload as { threadId: string }).threadId === TASK,
      );
      assert.strictEqual((task?.payload as { waitsOn?: string } | undefined)?.waitsOn, "other");
    }),
  ),
);

it.effect(
  "starts listening again after the event stream fails, from the last event it handled",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        const SECOND = ThreadId.make("thread-second");
        world.put(waiting("user_input"));
        world.put({ ...waiting("command"), id: SECOND });
        const asked: Array<number> = [];
        let opened = 0;
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* PhoneAlerts.listen({
              events: {
                latestSequence: () => Effect.succeed(0),
                stream: ({
                  afterSequence,
                  eventType,
                }: {
                  afterSequence: number;
                  eventType?: string;
                }) => {
                  if (eventType !== "run.updated") return Stream.never;
                  asked.push(afterSequence);
                  opened += 1;
                  return opened === 1
                    ? Stream.make(storedEvent(7, "run.updated", THREAD)).pipe(
                        Stream.concat(Stream.fail(new Error("stream broke"))),
                      )
                    : Stream.make(storedEvent(8, "run.updated", SECOND)).pipe(
                        Stream.concat(Stream.never),
                      );
                },
              } as never,
              threads: world.source.threads,
              changedQuestions: Stream.never,
            });
            for (let i = 0; i < 10; i += 1) yield* Effect.yieldNow;
            yield* TestClock.adjust(1_000);
            for (let i = 0; i < 10; i += 1) yield* Effect.yieldNow;
          }),
        );
        assert.deepStrictEqual(asked, [0, 7]);
        assert.strictEqual(world.service.deliveries.length, 2);
      }),
    ),
);

it.effect("catches up after a restart on a run that ended while the server was down", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* TestClock.setTime(T0);
    yield* seedSession();
    yield* seedRun(RUN, T0 + 20_000);
    yield* turnOn(world.phone, true).pipe(Effect.provide(world.layer));
    world.put(ended("completed"));
    world.decisions.snapshot = snapshotWith([
      { label: "Q1", keyWords: "older", askedAt: T0 + 10_000 },
    ]);
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* PhoneAlerts.listen({
          events: { latestSequence: () => Effect.succeed(0), stream: () => Stream.never },
          threads: world.source.threads,
          changedQuestions: Stream.never,
        });
        for (let i = 0; i < 10; i += 1) yield* Effect.yieldNow;
        // The restarted server holds its first 45 s; the release then sends one alert for the
        // thread: its question, with the finished run recorded beside it.
        yield* TestClock.adjust(PhoneAlerts.RESULT_WAIT_MS);
        yield* settle;
        yield* TestClock.adjust(PhoneAlerts.IN_USE_LEASE_MS - PhoneAlerts.RESULT_WAIT_MS);
        yield* delivered(world, 1);
        yield* settle;
      }),
    ).pipe(Effect.provide(world.layer));
    assert.deepStrictEqual(kinds(world.service.deliveries), [
      [world.phone.endpoint, "question", "Q1, older", 0],
    ]);
  }).pipe(
    Effect.provideService(FetchHttpClient.Fetch, world.service.fetch),
    Effect.provide(layerPlatform),
  );
});

it.effect("sends nothing for an archived thread's wait or a sign-in refresh", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put({ ...waiting("user_input"), archivedAt: at(T0) });
      yield* consider();
      world.put(
        shell({
          status: "running",
          activityRunStatus: "running",
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("refresh"),
            kind: "auth_refresh",
            createdAt: at(T0 + 60_000),
          },
        }),
      );
      yield* consider();
      assert.deepStrictEqual(world.service.calls, []);
    }),
  ),
);

it.effect(
  "forgets alert keys past 30 days at start, and catches up only the last 15 minutes",
  () => {
    const world = makeWorld();
    return Effect.gen(function* () {
      yield* TestClock.setTime(T0);
      yield* seedSession();
      const sql = yield* SqlClient.SqlClient;
      yield* Effect.gen(function* () {
        yield* turnOn(world.phone, true);
        const store = yield* PhoneAlertsStore.PhoneAlertsStore;
        yield* store.record({
          threadId: THREAD,
          keys: ["old"],
          kind: "answer",
          at: iso(T0 - 31 * 86_400_000),
        });
        yield* store.record({
          threadId: THREAD,
          keys: ["recent"],
          kind: "answer",
          at: iso(T0 - 86_400_000),
        });
        const asked: Array<string | undefined> = [];
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* PhoneAlerts.listen({
              events: { latestSequence: () => Effect.succeed(0), stream: () => Stream.never },
              threads: {
                getAgentAwarenessSnapshot: (_threadId, options) =>
                  Effect.sync(() => {
                    asked.push(options?.completedAfter);
                    return { threads: [] };
                  }),
              },
              changedQuestions: Stream.never,
            });
            yield* settle;
          }),
        );
        assert.deepStrictEqual(asked, [iso(T0 - PhoneAlerts.CATCH_UP_MS)]);
      }).pipe(Effect.provide(world.layer));
      const keys = yield* sql<{
        readonly key: string;
      }>`SELECT alert_key AS key FROM fork_push_alerts`;
      assert.deepStrictEqual(
        keys.map((row) => row.key),
        ["recent"],
      );
    }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, world.service.fetch),
      Effect.provide(layerPlatform),
    );
  },
);

it.effect(
  "turns off alerts on other devices: counts them, keeps the caller's own, and a caller without one clears all",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* seedSession("session-ipad");
        const laptop = makeSubscriber("https://updates.push.services.mozilla.com/wpush/v2/laptop");
        yield* turnOn(world.phone);
        yield* turnOn(world.ipad, false, "session-ipad");
        yield* turnOn(laptop, false, "session-ipad");
        const alerts = yield* PhoneAlerts.PhoneAlerts;
        const store = yield* PhoneAlertsStore.PhoneAlertsStore;
        // Counting changes nothing.
        assert.strictEqual(
          yield* alerts.others({ endpoint: PHONE(world), apply: false }, SESSION),
          2,
        );
        assert.strictEqual(yield* store.count, 3);
        // Another session naming the phone's address does not make it its own.
        assert.strictEqual(
          yield* alerts.others({ endpoint: PHONE(world), apply: false }, "session-ipad"),
          3,
        );
        assert.strictEqual(
          yield* alerts.others({ endpoint: PHONE(world), apply: true }, SESSION),
          2,
        );
        assert.isDefined(yield* store.get(PHONE(world)));
        assert.strictEqual(yield* store.count, 1);
        // The desktop app, with no subscription of its own.
        assert.strictEqual(
          yield* alerts.others({ endpoint: null, apply: true }, "session-ipad"),
          1,
        );
        assert.strictEqual(yield* store.count, 0);
      }),
    ),
);

it.effect("names and counts only the questions asked after the device turned alerts on", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(T0 + 100_000);
      yield* turnOn(world.phone);
      world.put(shell());
      world.decisions.snapshot = snapshotWith([
        { label: "Q11", keyWords: "new", askedAt: T0 + 150_000, source: "message-11" },
        ...Array.from({ length: 10 }, (_, i) => ({
          label: `Q${i + 1}`,
          keyWords: "old",
          askedAt: T0 + i,
          source: `message-${i + 1}`,
        })),
      ]);
      yield* considerQuestions();
      assert.deepStrictEqual(kinds(world.service.deliveries), [
        [PHONE(world), "question", "Q11, new", 0],
      ]);
    }),
  ),
);

it.effect(
  "holds every alert while a device is in use, and sends it when the lease runs out with no message",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        world.put(waiting("user_input"));
        yield* inUse();
        yield* consider();
        yield* TestClock.adjust(PhoneAlerts.IN_USE_LEASE_MS - 1);
        yield* settle;
        assert.deepStrictEqual(world.service.calls, []);
        yield* TestClock.adjust(1);
        yield* delivered(world, 1);
        assert.deepStrictEqual(kinds(world.service.deliveries), [
          [PHONE(world), "answer", null, 0],
        ]);
      }),
    ),
);

it.effect("keeps holding while the device renews, and a reload within 45 s sends nothing", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(waiting("user_input"));
      yield* inUse();
      yield* consider();
      // Renewed every 30 s, then a reload: the socket goes, the page says so again 40 s later.
      for (let step = 0; step < 4; step += 1) {
        yield* TestClock.adjust(30_000);
        yield* inUse();
      }
      yield* TestClock.adjust(40_000);
      yield* inUse();
      yield* TestClock.adjust(40_000);
      yield* settle;
      assert.deepStrictEqual(world.service.calls, []);
      yield* leaseRunsOut;
      yield* delivered(world, 1);
    }),
  ),
);

it.effect("starts as if a device were in use: nothing goes out in its first 45 s", () => {
  const world = makeWorld();
  return Effect.gen(function* () {
    yield* TestClock.setTime(T0);
    yield* seedSession();
    yield* Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put({
        ...waiting("user_input"),
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("request-after-start"),
          kind: "user_input",
          createdAt: at(T0 + 1),
        },
      });
      yield* consider();
      yield* TestClock.adjust(PhoneAlerts.IN_USE_LEASE_MS - 1);
      yield* settle;
      assert.deepStrictEqual(world.service.calls, []);
      yield* TestClock.adjust(1);
      yield* delivered(world, 1);
    }).pipe(Effect.provide(world.layer));
  }).pipe(
    Effect.provideService(FetchHttpClient.Fetch, world.service.fetch),
    Effect.provide(layerPlatform),
  );
});

it.effect(
  "drops what the owner saw before the moment the device names, and a wait that ended",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        world.put(waiting("user_input"));
        yield* inUse();
        yield* consider();
        yield* TestClock.adjust(5_000);
        // The chat got a deliberate input 2 s ago: after the wait was held.
        yield* inUse(THREAD, 2_000);
        yield* leaseRunsOut;
        assert.deepStrictEqual(world.service.calls, []);

        // Held after the moment the device names: still sent.
        world.put(waiting("command"));
        yield* inUse();
        yield* consider();
        yield* inUse(THREAD, 1_000);
        // And a wait answered before the lease ran out sends nothing.
        const SECOND = ThreadId.make("thread-second");
        world.put({ ...waiting("command"), id: SECOND });
        yield* consider(SECOND);
        world.put(shell({ id: SECOND, status: "running", activityRunStatus: "running" }));
        yield* leaseRunsOut;
        yield* delivered(world, 1);
        yield* settle;
        assert.deepStrictEqual(
          world.service.deliveries.map((d) => (d.payload as { threadId: string }).threadId),
          [THREAD],
        );
      }),
    ),
);

it.effect(
  "holds every thread's alert while a device is in use elsewhere, and a seen there drops none",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        world.put(waiting("user_input"));
        const OTHER = ThreadId.make("thread-other");
        yield* inUse(OTHER);
        yield* consider();
        yield* TestClock.adjust(1_000);
        yield* inUse(OTHER, 0);
        yield* settle;
        assert.deepStrictEqual(world.service.calls, []);
        yield* leaseRunsOut;
        yield* delivered(world, 1);
        assert.deepStrictEqual(kinds(world.service.deliveries), [
          [PHONE(world), "answer", null, 0],
        ]);
      }),
    ),
);

it.effect(
  "decides a held thread again at release: an answered question drops out, two make one",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        world.put(shell());
        yield* inUse();
        world.decisions.snapshot = snapshotWith([
          { label: "Q12", keyWords: "first", askedAt: T0 + 70_000 },
        ]);
        yield* considerQuestions();
        world.decisions.snapshot = snapshotWith([
          { label: "Q14", keyWords: "third", askedAt: T0 + 90_000, source: "message-3" },
          { label: "Q13", keyWords: "second", askedAt: T0 + 80_000, source: "message-2" },
          { label: "Q12", keyWords: "first", askedAt: T0 + 70_000, state: "answered" },
        ]);
        yield* considerQuestions();
        assert.deepStrictEqual(world.service.calls, []);
        yield* leaseRunsOut;
        yield* delivered(world, 1);
        yield* settle;
        assert.deepStrictEqual(kinds(world.service.deliveries), [
          [PHONE(world), "question", "Q14, third", 1],
        ]);
      }),
    ),
);

it.effect("sends a held failed run at release, without a second 30 s", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(ended("failed"));
      yield* inUse();
      yield* considerEnded();
      assert.deepStrictEqual(world.service.calls, []);
      // 30 s of the lease are gone: 15 more and it runs out; no further 30 s follow.
      yield* TestClock.adjust(PhoneAlerts.IN_USE_LEASE_MS - PhoneAlerts.RESULT_WAIT_MS);
      yield* delivered(world, 1);
      assert.deepStrictEqual(kinds(world.service.deliveries), [[PHONE(world), "failed", null, 0]]);
    }),
  ),
);

it.effect(
  "sends one alert per thread at release: a wait wins, and its question is recorded with it",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        world.put(waiting("command"));
        world.decisions.snapshot = snapshotWith([
          { label: "Q2", keyWords: "pick", askedAt: T0 + 70_000 },
        ]);
        yield* inUse();
        yield* consider();
        yield* considerQuestions();
        yield* leaseRunsOut;
        yield* delivered(world, 1);
        yield* considerQuestions();
        assert.deepStrictEqual(kinds(world.service.deliveries), [
          [PHONE(world), "approval", null, 0],
        ]);
      }),
    ),
);

it.effect("releases a child's held approval on its parent, decided from the child", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(shell());
      world.put(
        shell({
          id: CHILD,
          title: "Child",
          lineage: {
            rootThreadId: THREAD,
            parentThreadId: THREAD,
            relationshipToParent: "subagent",
          },
          createdBy: "agent",
          creationSource: "mcp",
          status: "running",
          activityRunStatus: "running",
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("child-request"),
            kind: "command",
            createdAt: at(T0 + 60_000),
          },
        }),
      );
      yield* inUse();
      yield* consider(CHILD);
      yield* leaseRunsOut;
      yield* delivered(world, 1);
      assert.deepStrictEqual(world.service.deliveries[0]?.payload, {
        v: 1,
        kind: "approval",
        environmentId: ENV,
        threadId: THREAD,
        title: "Release notes",
        waitsOn: "other",
        tag: `thread:${ENV}:${THREAD}`,
      });
    }),
  ),
);

it.effect(
  "keeps a 40-minute hold across a restart: its question and its failed run go out after 45 s",
  () => {
    const world = makeWorld();
    const FAILED = ThreadId.make("thread-failed");
    return Effect.gen(function* () {
      yield* TestClock.setTime(T0 - PhoneAlerts.IN_USE_LEASE_MS);
      yield* seedSession();
      yield* Effect.gen(function* () {
        yield* startService;
        yield* turnOn(world.phone);
        world.put(shell());
        world.put(ended("failed", { id: FAILED }));
        world.decisions.byThread.set(FAILED, snapshotWith([]));
        world.decisions.snapshot = snapshotWith([
          { label: "Q5", keyWords: "early", askedAt: T0 + 70_000 },
        ]);
        yield* inUse();
        for (let minute = 0; minute < 30; minute += 1) {
          if (minute === 5) {
            yield* considerQuestions();
            yield* inUse();
            yield* considerEnded(FAILED);
            yield* inUse();
          }
          yield* TestClock.adjust(30_000);
          yield* inUse();
          yield* TestClock.adjust(30_000);
          yield* inUse();
        }
        assert.deepStrictEqual(world.service.calls, []);
      }).pipe(Effect.provide(world.layer));
      // The restart: a new service on the same database, minute 30 of 40.
      yield* Effect.gen(function* () {
        yield* PhoneAlerts.PhoneAlerts;
        yield* TestClock.adjust(PhoneAlerts.IN_USE_LEASE_MS - 1);
        yield* settle;
        assert.deepStrictEqual(world.service.calls, []);
        yield* TestClock.adjust(1);
        yield* delivered(world, 2);
      }).pipe(Effect.provide(world.layer));
      assert.deepStrictEqual(
        world.service.deliveries
          .map((d) => {
            const payload = d.payload as { threadId: string; kind: string };
            return [payload.threadId, payload.kind];
          })
          .sort(),
        [
          [FAILED, "failed"],
          [THREAD, "question"],
        ].sort(),
      );
    }).pipe(
      Effect.provideService(FetchHttpClient.Fetch, world.service.fetch),
      Effect.provide(layerPlatform),
    );
  },
);

it.effect(
  "gives a healthy device all twenty held threads at once, more than run together, while another device's service fails",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        yield* turnOn(world.ipad);
        world.service.status.set(world.ipad.endpoint, 503);
        const ids = Array.from({ length: 20 }, (_, index) => ThreadId.make(`thread-${index}`));
        for (const id of ids) world.put({ ...waiting("user_input"), id });
        yield* inUse();
        for (const id of ids) yield* consider(id);
        yield* leaseRunsOut;
        // No clock moves: the iPad's retries wait on it, and the phone's twenty must not.
        yield* deliveredExactly(world, 20);
        assert.strictEqual(
          world.service.deliveries.filter((d) => d.endpoint === PHONE(world)).length,
          20,
        );
      }),
    ),
);

it.effect("drops a subscription whose session row is gone, and refuses a short p256dh", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone, false, "session-never-issued");
      world.put(waiting("user_input"));
      yield* consider();
      assert.deepStrictEqual(world.service.calls, []);
      assert.strictEqual(yield* (yield* PhoneAlertsStore.PhoneAlertsStore).count, 0);
      const alerts = yield* PhoneAlerts.PhoneAlerts;
      const publicKey = yield* alerts.publicKey;
      const short = yield* Effect.flip(
        alerts.subscribe(
          {
            endpoint: PHONE(world),
            ...world.phone.keys,
            p256dh: "BAAA",
            publicKey,
            finished: false,
          },
          SESSION,
        ),
      );
      assert.strictEqual(short.message, "Refused push keys of the wrong size.");
    }),
  ),
);

// Two devices' first calls at once: the pair stored first is every device's.
it.effect("answers with the stored push key when another first call stored its pair earlier", () =>
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const stored = generateVapidKeys();
    const raced = ServerSecretStore.ServerSecretStore.of({
      ...secrets,
      create: (name, value) =>
        secrets
          .create(name, new TextEncoder().encode(JSON.stringify(stored)))
          .pipe(Effect.andThen(secrets.create(name, value))),
    });
    const publicKey = yield* PhoneAlerts.PhoneAlerts.pipe(
      Effect.flatMap((alerts) => alerts.publicKey),
      Effect.provide(makeWorld().layer),
      Effect.provideService(ServerSecretStore.ServerSecretStore, raced),
    );
    assert.strictEqual(publicKey, stored.publicKey);
  }).pipe(Effect.provide(layerPlatform)),
);

it.effect(
  "records nothing while the push key is missing, so the alert goes once the key is back",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        const secrets = yield* ServerSecretStore.ServerSecretStore;
        const saved = yield* secrets.get(PhoneAlerts.VAPID_SECRET);
        yield* secrets.remove(PhoneAlerts.VAPID_SECRET);
        world.put(waiting("user_input"));
        yield* consider();
        assert.deepStrictEqual(world.service.calls, []);
        if (Option.isSome(saved)) yield* secrets.set(PhoneAlerts.VAPID_SECRET, saved.value);
        yield* consider();
        assert.deepStrictEqual(kinds(world.service.deliveries), [
          [PHONE(world), "answer", null, 0],
        ]);
      }),
    ),
);

// Every phoneAlerts.* RPC through ws.ts's own handlers (`phoneAlertsWsHandlers`, which
// layerWsRpc spreads) and the real service, over the RPC protocol and its authorization layer.
it.effect("answers every phoneAlerts RPC through ws.ts's handlers against the real service", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      const alerts = yield* PhoneAlerts.PhoneAlerts;
      const tested = [
        WS_METHODS.phoneAlertsPublicKey,
        WS_METHODS.phoneAlertsSubscribe,
        WS_METHODS.phoneAlertsUnsubscribe,
        WS_METHODS.phoneAlertsTest,
        WS_METHODS.phoneAlertsInUse,
        WS_METHODS.phoneAlertsOthers,
      ] as const;
      const group = WsRpcGroup.omit(
        ...[...WsRpcGroup.requests.keys()].filter(
          (
            tag,
          ): tag is Exclude<
            keyof typeof RpcAuthorization.RPC_REQUIRED_SCOPES,
            (typeof tested)[number]
          > => !(tested as ReadonlyArray<string>).includes(tag),
        ),
      );
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(
            group.toLayer(phoneAlertsWsHandlers(alerts, AuthSessionId.make(SESSION))),
            RpcAuthorization.layer([AuthOrchestrationOperateScope]),
          ),
        ),
      );
      const { publicKey } = yield* client[WS_METHODS.phoneAlertsPublicKey]({});
      yield* client[WS_METHODS.phoneAlertsSubscribe]({
        endpoint: PHONE(world),
        ...world.phone.keys,
        publicKey,
        finished: false,
      });
      yield* turnOn(world.ipad, false, SESSION);
      assert.deepStrictEqual(
        yield* client[WS_METHODS.phoneAlertsTest]({ endpoint: PHONE(world) }),
        {
          outcome: "sent",
        },
      );
      // In use with a seen: held, then dropped as seen; the lease's end sends nothing.
      world.put(waiting("user_input"));
      yield* client[WS_METHODS.phoneAlertsInUse]({ threadId: null, seenAt: null, active: true });
      yield* consider();
      yield* TestClock.adjust(1_000);
      yield* client[WS_METHODS.phoneAlertsInUse]({
        threadId: THREAD,
        seenAt: yield* Clock.currentTimeMillis,
        active: true,
      });
      // Fork (use counter): only a message that carries uses reaches the counter.
      assert.deepStrictEqual(world.counted, []);
      const uses = { touch: true, counts: [{ feature: "phone-paste", count: 2 }] };
      yield* client[WS_METHODS.phoneAlertsInUse]({
        threadId: null,
        seenAt: null,
        active: false,
        uses,
      });
      assert.deepStrictEqual(world.counted, [uses]);
      yield* leaseRunsOut;
      assert.strictEqual(world.service.deliveries.length, 1);
      assert.deepStrictEqual(
        yield* client[WS_METHODS.phoneAlertsOthers]({ endpoint: PHONE(world), apply: false }),
        { count: 1 },
      );
      assert.deepStrictEqual(
        yield* client[WS_METHODS.phoneAlertsOthers]({ endpoint: PHONE(world), apply: true }),
        { count: 1 },
      );
      yield* client[WS_METHODS.phoneAlertsUnsubscribe]({ endpoint: PHONE(world) });
      assert.strictEqual(yield* (yield* PhoneAlertsStore.PhoneAlertsStore).count, 0);
    }).pipe(Effect.scoped),
  ),
);

// Fork (use counter): the service as the server builds it (`PhoneAlerts.layer`), down to the file.
it.effect("writes the uses of an in-use to the counter's file", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(T0);
    const alerts = yield* PhoneAlerts.PhoneAlerts;
    const uses = { touch: true, counts: [{ feature: "phone-paste", count: 2 }] };
    yield* alerts.inUse({ threadId: null, seenAt: null, active: true, uses });
    const { logsDir } = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString((yield* Path.Path).join(logsDir, FORK_USE_FILE));
    assert.deepStrictEqual(JSON.parse(text), { "2026-12-24": { phone: { "phone-paste": 2 } } });
  }).pipe(
    Effect.provide(
      PhoneAlerts.layer.pipe(
        Layer.provide(PhoneAlertsStore.layer),
        Layer.provide([
          // Of both, the alerts call only what the world's stand-ins have.
          Layer.sync(
            ThreadManagement.ThreadManagementService,
            () =>
              makeWorld().source
                .threads as unknown as ThreadManagement.ThreadManagementService["Service"],
          ),
          Layer.sync(
            ThreadDecisions.ThreadDecisions,
            () =>
              makeWorld().source.decisions as unknown as ThreadDecisions.ThreadDecisions["Service"],
          ),
          Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
            getEnvironmentId: Effect.succeed(ENV),
          }),
          FetchHttpClient.layer,
        ]),
        Layer.provide(layerPlatform),
        Layer.provideMerge(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-phone-alerts-test-" }),
        ),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
    Effect.scoped,
  ),
);

it.effect("renews nothing with the last message sent when Tundra is hidden", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(waiting("user_input"));
      yield* inUse();
      yield* consider();
      yield* TestClock.adjust(40_000);
      // Hidden: the seen of another thread, and no renewal.
      yield* inUse(ThreadId.make("thread-other"), 0, false);
      yield* TestClock.adjust(5_000);
      yield* delivered(world, 1);
    }),
  ),
);

const heldThreads = PhoneAlertsStore.PhoneAlertsStore.pipe(
  Effect.flatMap((store) => store.heldThreads),
);

/** Collects the warnings logged by `effect`, and by the work it forks. */
const withWarnings = <A, E, R>(effect: (warnings: Array<string>) => Effect.Effect<A, E, R>) => {
  const warnings: Array<string> = [];
  const logger = Logger.make(({ message, logLevel }) => {
    if (logLevel === "Warn") warnings.push(String(message));
  });
  return effect(warnings).pipe(
    Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
  );
};

// Release step 1 (a probe of round 3): a wait already alerted beside a new question.
it.effect("sends a new question at release though the thread's wait was alerted before", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(waiting("user_input"));
      yield* consider();
      yield* deliveredExactly(world, 1);
      yield* inUse();
      world.decisions.snapshot = snapshotWith([
        { label: "Q3", keyWords: "pick", askedAt: T0 + 70_000 },
      ]);
      yield* considerQuestions();
      yield* leaseRunsOut;
      yield* deliveredExactly(world, 2);
      assert.deepStrictEqual(kinds(world.service.deliveries), [
        [PHONE(world), "answer", null, 0],
        [PHONE(world), "question", "Q3, pick", 0],
      ]);
    }),
  ),
);

// Release step 5: the rows read go, though nothing was left to send.
it.effect("deletes a held thread's rows at release when nothing is left to send", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(waiting("user_input"));
      yield* inUse();
      yield* consider();
      world.put(shell({ status: "running", activityRunStatus: "running" }));
      yield* leaseRunsOut;
      assert.deepStrictEqual(yield* heldThreads, []);
      yield* TestClock.adjust(PhoneAlerts.RELEASE_RETRY_MAX_MS);
      yield* settle;
      assert.deepStrictEqual(world.service.calls, []);
    }),
  ),
);

// Release step 2: a row of an earlier run decides nothing; the latest run keeps its own 30 s.
it.effect("decides nothing from an earlier run's held row: the latest run waits its own 30 s", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(ended("failed"));
      yield* inUse();
      yield* considerEnded();
      // 30 s into the lease, the thread ran again and failed again; its 30 s end 15 s after the lease.
      world.put(
        ended("failed", {
          latestRunId: RUN2,
          latestRunStartedAt: at(T0 + 70_000),
          latestRunCompletedAt: at(T0 + 80_000),
        }),
      );
      const fiber = yield* Effect.forkChild(consider());
      yield* settle;
      yield* TestClock.adjust(PhoneAlerts.IN_USE_LEASE_MS - PhoneAlerts.RESULT_WAIT_MS);
      yield* settle;
      assert.deepStrictEqual(world.service.calls, []);
      yield* TestClock.adjust(PhoneAlerts.RESULT_WAIT_MS);
      yield* Fiber.join(fiber);
      yield* deliveredExactly(world, 1);
      assert.deepStrictEqual(kinds(world.service.deliveries), [[PHONE(world), "failed", null, 0]]);
    }),
  ),
);

// Release step 4: per device, the first candidate it qualifies for.
it.effect("gives a device the held failure when the held question is older than its alerts", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      world.put(ended("failed"));
      world.decisions.snapshot = snapshotWith([
        { label: "Q1", keyWords: "old", askedAt: T0 - 60_000 },
      ]);
      yield* turnOn(world.phone);
      yield* inUse();
      yield* considerQuestions();
      yield* considerEnded();
      yield* leaseRunsOut;
      yield* deliveredExactly(world, 1);
      assert.deepStrictEqual(kinds(world.service.deliveries), [[PHONE(world), "failed", null, 0]]);
    }),
  ),
);

// Release step 6 (a probe of round 3): a question held while a release's send retries.
it.effect("sends a question held while the last release's send still retries", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      yield* turnOn(world.ipad);
      world.service.answers.set(world.ipad.endpoint, [503, 503, 503, 503, 503]);
      world.put(waiting("user_input"));
      yield* inUse();
      yield* consider();
      yield* leaseRunsOut;
      yield* delivered(world, 1);
      // The iPad's retries wait on the clock; meanwhile the device is in use and a question comes.
      yield* inUse();
      world.decisions.snapshot = snapshotWith([
        { label: "Q4", keyWords: "next", askedAt: T0 + 70_000 },
      ]);
      yield* considerQuestions();
      yield* leaseRunsOut;
      yield* delivered(world, 2);
      yield* settle;
      assert.deepStrictEqual(
        kinds(world.service.deliveries.filter((d) => d.endpoint === PHONE(world))),
        [
          [PHONE(world), "answer", null, 0],
          [PHONE(world), "question", "Q4, next", 0],
        ],
      );
    }),
  ),
);

// A failed read records and deletes nothing; tried again after 30 s, doubling, back to 30 s after one
// that worked; one warning for the cause, not one per try.
it.effect("tries a failed release again after 30 s, then 60 s, and warns once", () =>
  withWarnings((warnings) =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        world.put(waiting("user_input"));
        yield* inUse();
        yield* consider();
        world.failing.reads = 2;
        yield* leaseRunsOut;
        assert.deepStrictEqual(world.service.calls, []);
        assert.strictEqual((yield* heldThreads).length, 1);
        yield* TestClock.adjust(PhoneAlerts.RELEASE_RETRY_MIN_MS);
        yield* settle;
        assert.deepStrictEqual(world.service.calls, []);
        yield* TestClock.adjust(2 * PhoneAlerts.RELEASE_RETRY_MIN_MS - 1);
        yield* settle;
        assert.deepStrictEqual(world.service.calls, []);
        yield* TestClock.adjust(1);
        yield* deliveredExactly(world, 1);
        assert.strictEqual(
          warnings.filter((warning) => warning.includes("Releasing a held phone alert failed"))
            .length,
          1,
        );

        // After one that worked, the wait is 30 s again.
        const SECOND = ThreadId.make("thread-second");
        world.put({ ...waiting("command"), id: SECOND });
        yield* inUse();
        yield* consider(SECOND);
        world.failing.reads = 1;
        yield* leaseRunsOut;
        yield* TestClock.adjust(PhoneAlerts.RELEASE_RETRY_MIN_MS);
        yield* deliveredExactly(world, 2);
      }),
    ),
  ),
);

it.effect("waits at most 15 minutes between tries of a release that keeps failing", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(waiting("user_input"));
      yield* inUse();
      yield* consider();
      world.failing.reads = 7;
      yield* leaseRunsOut;
      // Six failed tries after the first, the wait doubling before each.
      for (const seconds of [30, 60, 120, 240, 480, 900]) {
        yield* TestClock.adjust(seconds * 1_000);
        yield* settle;
      }
      assert.strictEqual(world.failing.reads, 0);
      yield* TestClock.adjust(PhoneAlerts.RELEASE_RETRY_MAX_MS - 1);
      yield* settle;
      assert.deepStrictEqual(world.service.calls, []);
      yield* TestClock.adjust(1);
      yield* deliveredExactly(world, 1);
    }),
  ),
);

// The release's own transaction says which keys are its to send.
it.effect(
  "does not send again a wait alerted between the release's reads and its transaction",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        const alerts = yield* PhoneAlerts.PhoneAlerts;
        world.put(waiting("user_input"));
        yield* inUse();
        yield* consider();
        world.failing.beforeDecide = alerts.consider(THREAD);
        yield* leaseRunsOut;
        yield* deliveredExactly(world, 1);
        assert.deepStrictEqual(yield* heldThreads, []);
      }),
    ),
);

it.effect("reaches the other device though a gone device's row cannot be removed", () =>
  withWarnings((warnings) =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        yield* turnOn(world.ipad);
        world.service.status.set(world.phone.endpoint, 410);
        // The iPad's first answer asks for a retry, so its POST outlives the phone's.
        world.service.answers.set(world.ipad.endpoint, [503]);
        world.failing.removes = true;
        world.put(waiting("user_input"));
        yield* inUse();
        yield* consider();
        yield* leaseRunsOut;
        yield* TestClock.adjust(60_000);
        yield* deliveredExactly(world, 1);
        assert.strictEqual(world.service.deliveries[0]?.endpoint, world.ipad.endpoint);
        assert.strictEqual(
          warnings.filter((warning) => warning.includes("stale alerts row")).length,
          1,
        );
      }),
    ),
  ),
);

it.effect(
  "keeps held rows while the push key is missing at release, and sends once it is back",
  () =>
    withWarnings((warnings) =>
      inWorld((world) =>
        Effect.gen(function* () {
          yield* turnOn(world.phone);
          world.put(waiting("user_input"));
          yield* inUse();
          yield* consider();
          const secrets = yield* ServerSecretStore.ServerSecretStore;
          const saved = yield* secrets.get(PhoneAlerts.VAPID_SECRET);
          yield* secrets.remove(PhoneAlerts.VAPID_SECRET);
          yield* leaseRunsOut;
          yield* TestClock.adjust(PhoneAlerts.RELEASE_RETRY_MIN_MS);
          yield* settle;
          assert.deepStrictEqual(world.service.calls, []);
          assert.strictEqual((yield* heldThreads).length, 1);
          assert.strictEqual(
            warnings.filter((warning) => warning.includes("push key is missing")).length,
            1,
          );
          if (Option.isSome(saved)) yield* secrets.set(PhoneAlerts.VAPID_SECRET, saved.value);
          yield* TestClock.adjust(2 * PhoneAlerts.RELEASE_RETRY_MIN_MS);
          yield* deliveredExactly(world, 1);
        }),
      ),
    ),
);

// Seen: the earlier of the device's moment and the server's now.
// Rows are held at the server's now, so only a server clock set back leaves one after it.
it.effect("takes the server's now for a seen moment ahead of it", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      yield* inUse();
      yield* TestClock.adjust(20_000);
      world.put(waiting("user_input"));
      yield* consider();
      // The server's clock goes back 15 s; a device clock 60 s ahead says it saw the thread.
      yield* TestClock.setTime(T0 + 5_000);
      yield* inUse(THREAD, -60_000);
      yield* leaseRunsOut;
      yield* deliveredExactly(world, 1);
    }),
  ),
);

it.effect("keeps a held key's first time when it is held again", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      world.put(waiting("user_input"));
      yield* inUse();
      yield* consider();
      yield* TestClock.adjust(10_000);
      yield* consider();
      // Seen 5 s after the first hold, before the second.
      yield* inUse(THREAD, 5_000);
      yield* leaseRunsOut;
      assert.deepStrictEqual(world.service.calls, []);
    }),
  ),
);

// The release's schedule is free again before it reads: a key held during it gets a release of its own.
it.effect("releases a key held while the last release was reading", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      const alerts = yield* PhoneAlerts.PhoneAlerts;
      const OTHER = ThreadId.make("thread-other");
      world.put(waiting("user_input"));
      world.put({ ...waiting("command"), id: OTHER });
      yield* inUse();
      yield* consider();
      // Inside the release's read: the owner is back, and OTHER's approval is held.
      world.failing.during = alerts
        .inUse({ threadId: null, seenAt: null, active: true })
        .pipe(Effect.andThen(alerts.consider(OTHER)));
      yield* leaseRunsOut;
      yield* deliveredExactly(world, 1);
      yield* leaseRunsOut;
      yield* deliveredExactly(world, 2);
      assert.deepStrictEqual(
        world.service.deliveries.map((d) => (d.payload as { threadId: string }).threadId),
        [THREAD, OTHER],
      );
    }),
  ),
);

// Only the rows the release read go with it: one of the same thread held meanwhile stays.
it.effect(
  "keeps a key of the same thread held between the release's read and its transaction",
  () =>
    inWorld((world) =>
      Effect.gen(function* () {
        yield* turnOn(world.phone);
        const alerts = yield* PhoneAlerts.PhoneAlerts;
        world.put(waiting("user_input"));
        yield* inUse();
        yield* consider();
        world.put(
          shell({
            id: CHILD,
            title: "Child",
            lineage: {
              rootThreadId: THREAD,
              parentThreadId: THREAD,
              relationshipToParent: "subagent",
            },
            createdBy: "agent",
            creationSource: "mcp",
            status: "running",
            activityRunStatus: "running",
            pendingRuntimeRequest: {
              id: RuntimeRequestId.make("child-request"),
              kind: "command",
              createdAt: at(T0 + 70_000),
            },
          }),
        );
        // Inside the release's read: the owner is back, and the child's approval stops THREAD.
        world.failing.during = alerts
          .inUse({ threadId: null, seenAt: null, active: true })
          .pipe(Effect.andThen(alerts.consider(CHILD)));
        yield* leaseRunsOut;
        yield* deliveredExactly(world, 1);
        assert.deepStrictEqual(yield* heldThreads, [THREAD]);
        yield* leaseRunsOut;
        yield* deliveredExactly(world, 2);
        assert.deepStrictEqual(
          kinds(world.service.deliveries).map(([, kind]) => kind),
          ["answer", "approval"],
        );
      }),
    ),
);

// Release step 2: a wait decided from a held row's source counts only for the thread held.
it.effect("sends nothing at release for a child's wait that now stops another thread", () =>
  inWorld((world) =>
    Effect.gen(function* () {
      yield* turnOn(world.phone);
      const OTHER = ThreadId.make("thread-other");
      const child = (parent: ThreadId) =>
        shell({
          id: CHILD,
          title: "Child",
          lineage: {
            rootThreadId: parent,
            parentThreadId: parent,
            relationshipToParent: "subagent",
          },
          createdBy: "agent",
          creationSource: "mcp",
          status: "running",
          activityRunStatus: "running",
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("child-request"),
            kind: "command",
            createdAt: at(T0 + 60_000),
          },
        });
      world.put(shell());
      world.put(shell({ id: OTHER, title: "Other" }));
      world.put(child(THREAD));
      yield* inUse();
      yield* consider(CHILD);
      world.put(child(OTHER));
      yield* leaseRunsOut;
      yield* settle;
      assert.deepStrictEqual(world.service.calls, []);
    }),
  ),
);
