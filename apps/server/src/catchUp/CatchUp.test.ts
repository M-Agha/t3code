import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import type { AuthClientSession } from "@t3tools/contracts/auth";
import { type AuthSessionId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type CatchUpQuestion,
  type CatchUpReading,
  type CatchUpSend,
  type CatchUpSnapshot,
  catchUpWrongMessage,
} from "@t3tools/contracts/catchUp";
import type { OrchestrationV2StoredEvent } from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as DecisionJudge from "../decisions/DecisionJudge.ts";
import * as ThreadDecisions from "../decisions/ThreadDecisions.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as CatchUp from "./CatchUp.ts";
import * as CatchUpStore from "./CatchUpStore.ts";

const NOW = Date.UTC(2026, 11, 25, 20, 0);
const hoursAgo = (hours: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(NOW - Math.round(hours * 3_600_000)));

/** The event stream's stand-in: what happened, how many streams were opened on it, and which without a bound. */
class Happenings extends Context.Service<
  Happenings,
  {
    readonly events: PubSub.PubSub<OrchestrationV2StoredEvent>;
    readonly streams: Ref.Ref<number>;
    readonly unbounded: Ref.Ref<ReadonlyArray<string | undefined>>;
  }
>()("t3/catchUp/CatchUp.test/Happenings") {}

const layerHappenings = Layer.effect(
  Happenings,
  Effect.all({
    events: PubSub.unbounded<OrchestrationV2StoredEvent>(),
    streams: Ref.make(0),
    unbounded: Ref.make<ReadonlyArray<string | undefined>>([]),
  }),
);

const layerEvents = Layer.effect(
  EventSink.EventSinkV2,
  Effect.map(
    Happenings,
    ({ events, streams, unbounded }) =>
      ({
        latestSequence: () => Effect.succeed(0),
        stream: (input?: { readonly eventType?: string; readonly bounded?: boolean }) =>
          Stream.unwrap(
            Ref.update(streams, (count) => count + 1).pipe(
              Effect.andThen(
                Ref.update(unbounded, (all) =>
                  input?.bounded === true ? all : [...all, input?.eventType],
                ),
              ),
              Effect.as(
                Stream.fromPubSub(events).pipe(
                  // As a reader too slow for the live buffer.
                  Stream.mapEffect((stored) =>
                    (stored.event.type as string) === "lost"
                      ? Effect.fail("lost events")
                      : Effect.succeed(stored),
                  ),
                  Stream.filter(({ event }) => event.type === input?.eventType),
                ),
              ),
            ),
          ),
      }) as unknown as EventSink.EventSinkV2["Service"],
  ),
);

// No model here, so the rules alone read an answer.
const layerNoJudge = Layer.succeed(DecisionJudge.DecisionJudge, {
  judge: () => Effect.undefined,
} as unknown as DecisionJudge.DecisionJudge["Service"]);

/** One that writes down what was open at each call, and answers with `verdict`. */
const layerJudge = (
  calls: Array<ReadonlyArray<string>>,
  verdict:
    | { readonly answered: ReadonlyArray<string>; readonly dropped: ReadonlyArray<string> }
    | undefined,
) =>
  Layer.succeed(DecisionJudge.DecisionJudge, {
    judge: ({ open }: { readonly open: ReadonlyArray<{ readonly label: string }> }) =>
      Effect.sync(() => {
        calls.push(open.map(({ label }) => label));
        return verdict;
      }),
  } as unknown as DecisionJudge.DecisionJudge["Service"]);

/** What went out: commands to threads, answers to workflow runs. */
class Outbox extends Context.Service<
  Outbox,
  {
    readonly commands: Ref.Ref<ReadonlyArray<Record<string, unknown>>>;
    readonly answers: Ref.Ref<ReadonlyArray<unknown>>;
  }
>()("t3/catchUp/CatchUp.test/Outbox") {}

const layerOutbox = Layer.effect(
  Outbox,
  Effect.all({
    commands: Ref.make<ReadonlyArray<Record<string, unknown>>>([]),
    answers: Ref.make<ReadonlyArray<unknown>>([]),
  }),
);

/** Takes a message as the orchestrator does: its receipt, and the message in the thread. */
const layerThreads = Layer.effect(
  ThreadManagementService.ThreadManagementService,
  Effect.gen(function* () {
    const { commands } = yield* Outbox;
    const sql = yield* SqlClient.SqlClient;
    return {
      hasAcceptedReceipt: (id: string) =>
        Effect.map(Ref.get(commands), (all) => all.some((command) => command.commandId === id)),
      dispatch: (command: Record<string, unknown>) =>
        Effect.gen(function* () {
          // As a real one, it gives others their turn before its message is there.
          yield* Effect.yieldNow;
          yield* Ref.update(commands, (all) => [...all, command]);
          const now = DateTime.formatIso(yield* DateTime.now);
          yield* sql`
            INSERT INTO orchestration_v2_projection_messages (
              message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at,
              payload_json
            ) VALUES (${String(command.messageId)}, ${String(command.threadId)}, NULL, NULL, 'user', 0,
              ${now}, ${now}, ${JSON.stringify({ text: command.text, createdBy: "user" })})
          `;
        }),
    } as unknown as ThreadManagementService.ThreadManagementService["Service"];
  }),
);

const WAITING = { runId: "run", name: "go-on", askedAt: "2026-12-25T19:00:00.000Z" };
const layerWorkflows = Layer.effect(
  Workflows.Workflows,
  Effect.gen(function* () {
    const { answers } = yield* Outbox;
    const scope = yield* Effect.scope;
    return {
      questions: Effect.map(Ref.get(answers), (all) =>
        all.length > 0 ? [] : [{ ...WAITING, request: {}, thread: null }],
      ),
      answer: (
        runId: string,
        name: string,
        value: { readonly choice: string },
        answeredBy: Effect.Effect<unknown>,
      ) =>
        Effect.gen(function* () {
          const by = yield* answeredBy;
          if (value.choice !== "Go on") return yield* Effect.fail("not one of its choices");
          yield* Ref.update(answers, (all) => [...all, [runId, name, value, by]]);
        }).pipe(
          // As the real one, which finishes an answer whose caller has left.
          Effect.forkIn(scope),
          Effect.flatMap(Fiber.join),
        ),
    } as unknown as Workflows.Workflows["Service"];
  }),
);

const layerWith = (judge: Layer.Layer<DecisionJudge.DecisionJudge>) =>
  CatchUp.layer.pipe(
    Layer.provideMerge(CatchUpStore.layer),
    Layer.provideMerge(ThreadDecisions.layer.pipe(Layer.provide(judge))),
    Layer.provide(ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest))),
    Layer.provide(layerEvents),
    Layer.provideMerge(layerHappenings),
    Layer.provide(Layer.merge(layerThreads, layerWorkflows)),
    Layer.provideMerge(layerOutbox),
    Layer.provideMerge(SqlitePersistence.layerMemory),
  );
const layerTest = layerWith(layerNoJudge);

interface ThreadSeed {
  readonly lineage?: object;
  readonly settled?: boolean;
  readonly archivedAt?: string;
  readonly payload?: object;
}

const thread = Effect.fn("thread")(function* (id: string, seed: ThreadSeed = {}) {
  const sql = yield* SqlClient.SqlClient;
  const payload = {
    id,
    projectId: "project",
    createdAt: hoursAgo(100),
    updatedAt: hoursAgo(1),
    archivedAt: seed.archivedAt ?? null,
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: id,
      parentThreadId: null,
      relationshipToParent: null,
      ...seed.lineage,
    },
    settledOverride: seed.settled === true ? "settled" : null,
    settledAt: null,
    ...seed.payload,
  };
  yield* sql`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      created_at, updated_at, archived_at, payload_json
    ) VALUES (${id}, 'project', ${`Title of ${id}`}, 'codex', 'full-access', 'default',
      ${hoursAgo(100)}, ${hoursAgo(1)}, ${seed.archivedAt ?? null}, ${JSON.stringify(payload)})
  `;
});

const HELPER = { lineage: { parentThreadId: "owner", relationshipToParent: "subagent" } };

const task = Effect.fn("task")(function* (id: string, child: string, status: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO orchestration_v2_projection_subagents (
      subagent_id, thread_id, parent_node_id, provider, child_thread_id, origin, status, updated_at,
      payload_json
    ) VALUES (${id}, 'owner', 'node', 'codex', ${child}, 'app_owned', ${status}, ${hoursAgo(1)}, '{}')
  `;
});

/** The owner's thread at work: its reply so far, which the Tracker reads nothing past. */
const working = Effect.fn("working")(function* (status = "running") {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO orchestration_v2_projection_runs (
      run_id, thread_id, ordinal, provider, status, requested_at, payload_json
    ) VALUES ('turn', 'owner', 1, 'codex', ${status}, ${hoursAgo(1)}, '{}')
  `;
  yield* message("owner", "assistant", "Looking into it.", 0.9);
  yield* sql`
    UPDATE orchestration_v2_projection_messages SET run_id = 'turn' WHERE role = 'assistant'
  `;
});

const question = Effect.fn("question")(function* (threadId: string, label = "Q1") {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO fork_thread_decision_questions (
      thread_id, label, label_number, text, source_message_id, asked_at, state, headline
    ) VALUES (${threadId}, ${label}, ${Number(label.slice(1))},
      ${`${label}, ship it: Shall I? My pick is yes: it passed.`}, 'reply', ${hoursAgo(1)}, 'open',
      ${`Headline of ${threadId}`})
  `;
});

/** `learned`: when this server read it, where that was later. */
const choice = Effect.fn("choice")(function* (
  threadId: string,
  text: string,
  hours: number,
  learned?: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO fork_thread_decided_without_asking (
      thread_id, message_id, ordinal, text, created_at, recorded_at, headline
    ) VALUES (${threadId}, ${`reply-${text}`}, 0, ${text}, ${hoursAgo(hours)},
      ${learned === undefined ? null : hoursAgo(learned)}, ${`Plainly: ${text}`})
  `;
});

const markAt = (hours: number, merges: ReadonlyArray<string> = []) =>
  Effect.flatMap(CatchUp.CatchUp, (catchUp) =>
    catchUp.setMark({ mark: { seenAt: hoursAgo(hours), merges }, expected: null }),
  );
/** What "I've seen this" stores of a reading. */
const markOf = (seen: CatchUpSnapshot) => ({ seenAt: seen.readAt, merges: seen.knownMerges });

const message = Effect.fn("message")(function* (
  threadId: string,
  role: "user" | "assistant",
  text: string,
  hours: number,
  extra: object = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const payload = { text, createdBy: role === "user" ? "user" : "agent", ...extra };
  yield* sql`
    INSERT INTO orchestration_v2_projection_messages (
      message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at, payload_json
    ) VALUES (${`${threadId}-${role}-${hours}`}, ${threadId}, NULL, NULL, ${role}, 0,
      ${hoursAgo(hours)}, ${hoursAgo(hours)}, ${JSON.stringify(payload)})
  `;
});

const setSettled = Effect.fn("setSettled")(function* (id: string, settled: boolean) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE orchestration_v2_projection_threads
    SET payload_json = json_set(payload_json, '$.settledOverride', ${settled ? "settled" : null})
    WHERE thread_id = ${id}
  `;
});

const read = Effect.gen(function* () {
  yield* TestClock.setTime(NOW);
  return yield* (yield* CatchUp.CatchUp).snapshot;
});

it.effect("puts every open question in one place: the owner's, or a counted reason it is not", () =>
  Effect.gen(function* () {
    yield* thread("owner");
    yield* thread("settled", { settled: true });
    yield* thread("archived", { archivedAt: hoursAgo(2) });
    yield* thread("moved", { payload: { handoff: { state: "departed" } } });
    yield* thread("side", { lineage: { parentThreadId: "owner", sideChat: true } });
    yield* thread("step", { lineage: { workflowStep: true } });
    yield* thread("delegated", { payload: { delegatedFrom: { threadId: "there" } } });
    // One child can have many tasks: ended only once none is open.
    yield* thread("helper-again", HELPER);
    yield* task("task-1", "helper-again", "completed");
    yield* task("task-2", "helper-again", "running");
    yield* thread("helper-ended", { ...HELPER, settled: true });
    yield* task("task-3", "helper-ended", "completed");
    const asking = [
      "owner",
      "settled",
      "archived",
      "moved",
      "side",
      "step",
      "delegated",
      "helper-again",
      "helper-ended",
      "never-projected",
    ];
    for (const id of asking) yield* question(id);

    const { questions, notYours } = yield* read;
    assert.deepEqual(
      questions.map((row) => [row.threadTitle, row.headline, row.question.pick]),
      [["Title of owner", "Headline of owner", "yes"]],
    );
    assert.deepEqual(notYours, {
      settled: 1,
      helperEnded: 1,
      helperAsking: 1,
      delegated: 1,
      sideChat: 1,
      workflowStep: 1,
      gone: 3,
    });
    const counted = Object.values(notYours).reduce((sum, count) => sum + count, questions.length);
    assert.equal(counted, asking.length);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("shows a question again once its thread is unsettled, and never closes it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* thread("owner");
    yield* question("owner");
    const stored = sql`SELECT * FROM fork_thread_decision_questions`;
    const before = yield* stored;

    yield* setSettled("owner", true);
    assert.deepEqual((yield* read).questions, []);
    yield* setSettled("owner", false);
    assert.equal((yield* read).questions.length, 1);
    assert.deepEqual(yield* stored, before);
  }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "marks the moment the page was read, refuses a stale device, and Undo puts the old mark back",
  () =>
    Effect.gen(function* () {
      const catchUp = yield* CatchUp.CatchUp;
      yield* thread("owner");
      const seen = yield* read;
      assert.equal(seen.mark, null);
      // Between the reading and the press.
      yield* choice("owner", "Kept the old index.", -0.1);
      yield* TestClock.setTime(NOW + 3_600_000);
      yield* catchUp.setMark({ mark: markOf(seen), expected: null });

      const marked = yield* catchUp.snapshot;
      assert.deepEqual(marked.since, { at: seen.readAt, from: "mark" });
      assert.deepEqual(
        marked.decided.map((row) => row.choice.text),
        ["Kept the old index."],
      );

      // Another device still shows the page as it was before the mark.
      const refused = yield* Effect.flip(catchUp.setMark({ mark: markOf(marked), expected: null }));
      assert.include(refused.message, "Another device moved this mark");
      assert.deepEqual((yield* catchUp.snapshot).mark, markOf(seen));

      yield* catchUp.setMark({ mark: null, expected: seen.readAt });
      assert.equal((yield* catchUp.snapshot).mark, null);
    }).pipe(Effect.provide(layerTest)),
);

it.effect("with no mark, starts from the owner's last own message before a gap of 4 hours", () =>
  Effect.gen(function* () {
    yield* thread("owner");
    assert.deepEqual((yield* read).since, { at: hoursAgo(24), from: "day" });

    yield* message("owner", "user", "Go on.", 20);
    yield* message("owner", "user", "And push.", 15);
    // Not the owner's own: another agent's, and a schedule's.
    yield* message("owner", "user", "Report.", 9, { senderThreadId: "lead" });
    yield* message("owner", "user", "Nightly check.", 8, { scheduledTaskId: "task" });
    yield* message("owner", "user", "Back again.", 3);
    assert.deepEqual((yield* read).since, { at: hoursAgo(15), from: "gap" });
  }).pipe(Effect.provide(layerTest)),
);

it.effect("counts the break that still goes on: the page opened before anything is written", () =>
  Effect.gen(function* () {
    yield* thread("owner");
    yield* message("owner", "user", "Good night.", 5);
    assert.deepEqual((yield* read).since, { at: hoursAgo(5), from: "gap" });
  }).pipe(Effect.provide(layerTest)),
);

it.effect("shows once what is dated before the mark and learned after it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const catchUp = yield* CatchUp.CatchUp;
    const link = (...pullRequests: ReadonlyArray<object>) => sql`
      UPDATE orchestration_v2_projection_threads
      SET payload_json = json_set(payload_json, '$.pullRequests', json(${JSON.stringify(pullRequests)}))
      WHERE thread_id = 'owner'
    `;
    yield* thread("owner");
    yield* link(pullRequest(1, "merged", 3));
    yield* markAt(4);
    const seen = yield* read;
    assert.deepEqual(
      seen.merged.map((row) => row.number),
      [1],
    );
    yield* catchUp.setMark({ mark: markOf(seen), expected: hoursAgo(4) });

    // A reply begun before the mark and read after it, vetoed since; one learned before the mark; a pull
    // request merged before the mark and read after it, beside one the marked page showed.
    yield* choice("owner", "Kept the old index.", 2, -0.1);
    yield* message("owner", "user", "Veto: Kept the old index.", 1);
    yield* choice("owner", "Named it catch-up.", 2, 1);
    yield* link(pullRequest(1, "merged", 3), pullRequest(2, "merged", 1));
    const late = yield* read;
    assert.deepEqual(
      late.decided.map((row) => [row.choice.text, row.choice.vetoed]),
      [["Kept the old index.", true]],
    );
    assert.deepEqual(
      late.merged.map((row) => row.number),
      [2],
    );

    yield* TestClock.setTime(NOW + 3_600_000);
    yield* catchUp.setMark({ mark: markOf(yield* catchUp.snapshot), expected: seen.readAt });
    const after = yield* catchUp.snapshot;
    assert.deepEqual([after.decidedTotal, after.mergedTotal], [0, 0]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("lists the questions the owner's agents answered themselves since the mark", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* markAt(10);
    yield* thread("owner");
    yield* thread("helper", HELPER);
    const closed = Effect.fn("closed")(function* (
      row: { readonly thread: string; readonly label: string; readonly recorded?: number },
      state: string,
      by: string | null,
      hours: number,
    ) {
      yield* question(row.thread, row.label);
      yield* sql`
        UPDATE fork_thread_decision_questions
        SET state = ${state}, settled_by = ${by}, resolved_at = ${hoursAgo(hours)},
          recorded_at = ${row.recorded === undefined ? null : hoursAgo(row.recorded)}
        WHERE thread_id = ${row.thread} AND label = ${row.label}
      `;
    });
    yield* closed({ thread: "owner", label: "Q1" }, "answered", "agent", 2);
    yield* closed({ thread: "owner", label: "Q2" }, "answered", null, 2);
    yield* closed({ thread: "owner", label: "Q3" }, "dropped", "agent", 2);
    yield* closed({ thread: "owner", label: "Q4" }, "answered", "agent", 11);
    // Answered on the other Mac before the mark, moved here after it.
    yield* closed({ thread: "owner", label: "Q5", recorded: 1 }, "answered", "agent", 11);
    yield* closed({ thread: "helper", label: "Q6" }, "answered", "agent", 2);
    assert.deepEqual(
      (yield* read).agentAnswered.map((row) => row.question.label),
      ["Q1", "Q5"],
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("reads the last reply of the owner's own threads only, and notes parked for them", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* thread("owner");
    yield* thread("archived", { archivedAt: hoursAgo(1) });
    yield* thread("helper", HELPER);
    yield* thread("side", { lineage: { parentThreadId: "owner", sideChat: true } });
    yield* thread("step", { lineage: { workflowStep: true } });
    for (const id of ["owner", "archived", "helper", "side", "step"]) {
      yield* message(id, "assistant", `Reply of ${id}.`, 1);
    }
    for (const [kind, state] of [
      ["me", "open"],
      ["me", "resolved"],
      ["agent", "open"],
    ]) {
      yield* sql`
        INSERT INTO fork_thread_parked_items (thread_id, kind, text, state, parked_by, created_at, updated_at)
        VALUES ('owner', ${kind}, 'Later.', ${state}, 'user', ${hoursAgo(1)}, ${hoursAgo(1)})
      `;
    }
    const snapshot = yield* read;
    assert.deepEqual(
      snapshot.replies.map((reply) => reply.text),
      ["Reply of owner."],
    );
    assert.equal(snapshot.parkedForYou, 1);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("lists 50 choices and merges at most, and counts them all", () =>
  Effect.gen(function* () {
    const many = Array.from({ length: 51 }, (_, index) => index + 1);
    yield* thread("owner", {
      payload: { pullRequests: many.map((number) => pullRequest(number, "merged", 1)) },
    });
    for (const number of many) yield* choice("owner", `Choice ${number}.`, 1);
    const snapshot = yield* read;
    assert.deepEqual([snapshot.decided.length, snapshot.decidedTotal], [50, 51]);
    assert.deepEqual([snapshot.merged.length, snapshot.mergedTotal], [50, 51]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("finds that gap across threads: each side of it was written in another one", () =>
  Effect.gen(function* () {
    for (const id of ["one", "two", "three"]) yield* thread(id);
    yield* message("three", "user", "Start.", 22);
    yield* message("one", "user", "Go on.", 20);
    yield* message("two", "user", "And push.", 17);
    // The break: 14 hours.
    yield* message("one", "user", "Back again.", 3);
    yield* message("two", "user", "Merge it.", 2);
    yield* message("three", "user", "And this.", 1);
    assert.deepEqual((yield* read).since, { at: hoursAgo(17), from: "gap" });
  }).pipe(Effect.provide(layerTest)),
);

const pullRequest = (number: number, state: string, mergedHoursAgo?: number) => ({
  host: "github.com",
  repository: "acme/web",
  number,
  url: `https://github.com/acme/web/pull/${number}`,
  source: "created",
  linkedAt: hoursAgo(30),
  stack: null,
  snapshot: {
    state,
    title: `Change ${number}`,
    headBranch: "feature",
    baseBranch: "main",
    isDraft: false,
    updatedAt: null,
    syncedAt: hoursAgo(1),
    // As GitHub gives it: no milliseconds.
    mergedAt: mergedHoursAgo === undefined ? null : hoursAgo(mergedHoursAgo).replace(".000Z", "Z"),
  },
});

it.effect("counts each merge once, whichever threads link it, archived ones and helpers too", () =>
  Effect.gen(function* () {
    yield* markAt(10);
    const { setPullRequestHeadline } = yield* CatchUpStore.CatchUpStore;
    const first = { host: "github.com", repository: "acme/web", number: 1 };
    yield* setPullRequestHeadline({ ...first, headline: "The bar redraws less" });
    yield* setPullRequestHeadline({ ...first, headline: "The bar no longer flickers" });
    yield* thread("owner", {
      payload: { pullRequests: [pullRequest(1, "merged", 2), pullRequest(4, "open")] },
    });
    yield* thread("archived", {
      archivedAt: hoursAgo(1),
      payload: { pullRequests: [pullRequest(1, "merged", 2), pullRequest(2, "merged", 1)] },
    });
    // An old reading still says open.
    yield* thread("helper", { ...HELPER, payload: { pullRequests: [pullRequest(2, "open")] } });
    // Read last when it was archived: open then says nothing of now.
    yield* thread("archived-open", {
      archivedAt: hoursAgo(1),
      payload: { pullRequests: [pullRequest(5, "open")] },
    });

    const snapshot = yield* read;
    assert.deepEqual(
      snapshot.merged.map((row) => [row.number, row.title, row.headline]),
      [
        [2, "Change 2", null],
        [1, "Change 1", "The bar no longer flickers"],
      ],
    );
    assert.equal(snapshot.mergedTotal, 2);
    assert.equal(snapshot.openPullRequests, 1);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("shows a merge read late for 3 days, and without a mark none from before its start", () =>
  Effect.gen(function* () {
    yield* thread("owner", {
      payload: {
        pullRequests: [
          pullRequest(1, "merged", 25),
          pullRequest(2, "merged", 23),
          pullRequest(3, "merged", 96),
        ],
      },
    });
    const numbers = Effect.map(read, ({ merged }) => merged.map((row) => row.number));
    assert.deepEqual(yield* numbers, [2]);
    // Its reading knew of none of them.
    yield* markAt(10);
    assert.deepEqual(yield* numbers, [2, 1]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "lists choices of the owner's threads, says which are vetoed, and counts delegated ones",
  () =>
    Effect.gen(function* () {
      yield* markAt(10);
      yield* thread("owner", { settled: true });
      yield* thread("helper", HELPER);
      yield* choice("owner", "Before the mark.", 11);
      yield* choice("owner", "Kept the old index.", 5);
      yield* choice("owner", "Named it catch-up.", 4);
      yield* choice("helper", "Used a temp file.", 3);
      yield* message("owner", "user", "Veto: Kept the old index.\nStop what builds on it.", 2);
      yield* message("owner", "assistant", "Stopped. The index is new.", 1);

      const snapshot = yield* read;
      assert.deepEqual(
        snapshot.decided.map((row) => [row.choice.text, row.choice.vetoed, row.headline]),
        [
          ["Named it catch-up.", false, "Plainly: Named it catch-up."],
          ["Kept the old index.", true, "Plainly: Kept the old index."],
        ],
      );
      assert.deepEqual([snapshot.decidedTotal, snapshot.decidedByHelpers], [2, 1]);
      // The thread is settled, so its reply is not listed.
      assert.deepEqual(snapshot.replies, []);
      yield* setSettled("owner", false);
      assert.deepEqual((yield* read).replies, [
        { threadId: ThreadId.make("owner"), text: "Stopped. The index is new." },
      ]);
    }).pipe(Effect.provide(layerTest)),
);

const PHONE = { label: "Phone", sessionId: "session" };
const press = (id: string, send: CatchUpSend) =>
  Effect.flatMap(CatchUp.CatchUp, (catchUp) =>
    catchUp.send({ messageId: MessageId.make(id), send }, Effect.succeed(PHONE)),
  );
/** Everyone else's turn, some times over. */
const turns = Effect.repeat(Effect.yieldNow, { times: 20 });
const ASKING = {
  threadId: ThreadId.make("owner"),
  label: "Q1" as CatchUpQuestion["question"]["label"],
  sourceMessageId: MessageId.make("reply"),
};
const texts = Effect.flatMap(Outbox, ({ commands }) =>
  Effect.map(Ref.get(commands), (all) => all.map((command) => command.text)),
);

const answer = (choice: string, label = "Q1") =>
  ({ kind: "answer", ...ASKING, label: label as typeof ASKING.label, choice }) as const;

it.effect("sends an answer once, and none to a question answered or asked anew meanwhile", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* TestClock.setTime(NOW);
    yield* thread("owner");
    yield* question("owner");
    // One reply asked both, and another thread has a question of the same name.
    yield* question("owner", "Q2");
    yield* thread("other");
    yield* question("other");
    assert.deepEqual(yield* press("mac", answer("yes")), { sent: true });
    const [command] = yield* Ref.get((yield* Outbox).commands);
    assert.deepEqual(command, {
      type: "message.dispatch",
      commandId: "catch-up:mac",
      createdBy: "user",
      creationSource: "web",
      threadId: "owner",
      messageId: "mac",
      text: "Q1: yes",
      attachments: [],
      deliveryIntent: "auto",
      dispatchMode: { type: "start_immediately" },
    });
    // The other device's answer, a moment later; and the first again, its reply lost on the way.
    assert.deepEqual(yield* press("phone", answer("yes")), { sent: false });
    assert.deepEqual(yield* press("mac", answer("yes")), { sent: true });
    assert.deepEqual(yield* texts, ["Q1: yes"]);

    // The same label, asked anew with other words.
    yield* sql`
      UPDATE fork_thread_decision_questions
      SET source_message_id = 'reply-2', asked_at = ${hoursAgo(-1)} WHERE thread_id = 'owner'
    `;
    assert.deepEqual(yield* press("late", answer("yes")), { sent: false });
    assert.deepEqual(yield* texts, ["Q1: yes"]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("sends one of two answers pressed at the same moment", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    yield* thread("owner");
    yield* question("owner");
    const both = yield* Effect.all([press("mac", answer("yes")), press("phone", answer("yes"))], {
      concurrency: "unbounded",
    });
    assert.deepEqual(both.map(({ sent }) => sent).toSorted(), [false, true]);
    assert.deepEqual(yield* texts, ["Q1: yes"]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("takes only what the question offers, and writes the message itself", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* TestClock.setTime(NOW);
    yield* thread("owner");
    yield* question("owner");
    yield* question("owner", "Q2");
    yield* sql`
      UPDATE fork_thread_decision_questions
      SET origin = 'tool', pick = 'SQLite', reason = 'it is here',
        options_json = '[{"label":"SQLite"},{"label":"Postgres"}]' WHERE label = 'Q2'
    `;
    yield* question("owner", "Q3");
    yield* sql`UPDATE fork_thread_decision_questions SET text = 'Q3: Which?' WHERE label = 'Q3'`;
    for (const [index, send] of [
      answer("/logout"),
      answer("no"),
      answer("yes", "Q2"),
      answer("", "Q3"),
    ].entries()) {
      assert.deepEqual(yield* press(`refused-${index}`, send), { sent: false });
    }
    assert.deepEqual(yield* texts, []);
    assert.deepEqual(yield* press("option", answer("Postgres", "Q2")), { sent: true });
    assert.deepEqual(yield* texts, ["Q2: Postgres"]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "counts a question as answered while its agent still works, by the page or in the thread",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const waiting = Effect.map(read, (snapshot) =>
        snapshot.questions.map((row) => `${row.threadId} ${row.question.label}`),
      );
      yield* TestClock.setTime(NOW);
      yield* thread("owner");
      yield* working();
      for (const label of ["Q1", "Q2", "Q3", "Q4", "Q5"]) yield* question("owner", label);
      // Written before it was asked, so no answer to it.
      yield* message("owner", "user", "Q5: yes", 0.6);
      yield* sql`
        UPDATE fork_thread_decision_questions SET asked_at = ${hoursAgo(0.2)} WHERE label = 'Q5'
      `;
      // A question of the same name, elsewhere.
      yield* thread("other");
      yield* question("other", "Q2");

      assert.deepEqual(yield* press("mac", answer("yes")), { sent: true });
      // Typed in the thread while another press is held.
      yield* message("owner", "user", "Q2: no", 0.5);
      // Asks back: no answer. And one the agent never got.
      yield* message("owner", "user", "Q3: why?", 0.4);
      yield* message("owner", "user", "Q4: no", 0.3);
      yield* sql`
      INSERT INTO orchestration_v2_projection_runs (
        run_id, thread_id, ordinal, provider, status, requested_at, payload_json
      ) VALUES ('never', 'owner', 2, 'codex', 'cancelled', ${hoursAgo(0.3)}, '{}')
    `;
      yield* sql`
      UPDATE orchestration_v2_projection_messages SET run_id = 'never'
      WHERE message_id = 'owner-user-0.3'
    `;
      yield* decisions.sync(ThreadId.make("owner"));
      // The Tracker waits for the run's end, and nothing here closes a row.
      const states = sql<{ readonly state: string }>`
      SELECT state FROM fork_thread_decision_questions WHERE thread_id = 'owner' ORDER BY label
    `.pipe(Effect.map((rows) => rows.map(({ state }) => state)));
      assert.deepEqual(yield* states, ["open", "open", "open", "open", "open"]);

      const rest = ["other Q2", "owner Q3", "owner Q4", "owner Q5"];
      assert.sameMembers([...(yield* waiting)], rest);
      assert.deepEqual(yield* press("phone", answer("yes")), { sent: false });
      assert.deepEqual(yield* press("held", answer("yes", "Q2")), { sent: false });
      assert.deepEqual(yield* texts, ["Q1: yes"]);

      // The run ends, and the Tracker reads them. Opened again by hand, Q2's old answer is no answer.
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed' WHERE run_id = 'turn'`;
      yield* sql`DELETE FROM orchestration_v2_projection_messages WHERE message_id = 'owner-user-0.4'`;
      yield* decisions.sync(ThreadId.make("owner"));
      assert.deepEqual(yield* states, ["answered", "answered", "open", "open", "open"]);
      yield* decisions.reopen({ ...ASKING, label: "Q2" as typeof ASKING.label });
      assert.sameMembers([...(yield* waiting)], [...rest, "owner Q2"]);
      assert.deepEqual(yield* press("again", answer("yes", "Q2")), { sent: true });
    }).pipe(Effect.provide(layerTest)),
);

it.effect("reads the owner's unread messages as the Tracker will, and no one else's", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    // Asked one after the other: Q1 by an earlier run, Q2 and Q3 by two calls of one run.
    yield* thread("picks");
    for (const [label, call, run, hours] of [
      ["Q1", "call-1", "run-1", 3],
      ["Q2", "call-2", "run-2", 2],
      ["Q3", "call-3", "run-2", 1.9],
    ] as const) {
      yield* question("picks", label);
      yield* sql`
        UPDATE fork_thread_decision_questions
        SET source_message_id = ${call}, asked_at = ${hoursAgo(hours)}
        WHERE thread_id = 'picks' AND label = ${label}
      `;
      yield* sql`
        INSERT INTO fork_thread_decision_question_revisions (
          thread_id, label, revision, asked_in, run_id, asked_at, text, pick, reason, one_way
        ) VALUES ('picks', ${label}, 1, ${call}, ${run}, ${hoursAgo(hours)}, '', 'yes', '', 0)
      `;
    }
    yield* message("picks", "user", "Go with your picks", 0.5);
    yield* thread("dropped");
    yield* question("dropped");
    yield* message("dropped", "user", "Q1: not a decision", 0.5);
    // Another thread's agent wrote this one.
    yield* thread("led");
    yield* question("led");
    yield* message("led", "user", "Q1: yes", 0.5, { senderThreadId: "lead" });
    assert.sameMembers(
      (yield* read).questions.map((row) => `${row.threadId} ${row.question.label}`),
      ["picks Q1", "led Q1"],
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each([
  // It gives no verdict, so the rules' reading stands.
  { reads: "the rules alone read", verdict: undefined, left: ["other Q2", "owner Q1", "owner Q2"] },
  // It takes any message for the answer to Q2.
  {
    reads: "the judge reads too",
    verdict: { answered: ["Q2"], dropped: [] },
    left: ["other Q2", "owner Q1"],
  },
])(
  "offers Bring back once the Tracker has read the owner's messages, which $reads",
  ({ verdict, left }) => {
    const calls: Array<ReadonlyArray<string>> = [];
    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const catchUp = yield* CatchUp.CatchUp;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const threadId = ThreadId.make("owner");
      const listed = Effect.map(read, (snapshot) =>
        snapshot.agentAnswered.map((row) => [
          `${row.threadId} ${row.question.label}`,
          row.canBringBack,
        ]),
      );
      const waiting = Effect.map(read, (snapshot) =>
        snapshot.questions.map((row) => `${row.threadId} ${row.question.label}`),
      );
      const back = {
        kind: "reopen",
        ...ASKING,
        label: "Q2" as typeof ASKING.label,
      } as const;
      yield* TestClock.setTime(NOW);
      yield* thread("owner");
      // The judge reads only a thread the Tracker has read before.
      yield* message("owner", "user", "Begin.", 2);
      yield* decisions.sync(threadId);
      yield* working();
      // Q1 stays open, so the judge has something to read for.
      yield* question("owner");
      yield* question("owner", "Q2");
      // It names no label: only its agent, and the judge, take it for an answer.
      yield* message("owner", "user", "the second as you like", 0.5);
      yield* decisions.settle({
        threadId,
        label: "Q2",
        askedIn: "reply",
        action: "answer",
        words: "as you like",
      });
      // Another thread, where nothing is unread: the first one's message holds nothing back there.
      yield* thread("other");
      yield* question("other", "Q2");
      yield* sql`
        UPDATE fork_thread_decision_questions
        SET state = 'answered', settled_by = 'agent', resolved_at = ${hoursAgo(0.2)}
        WHERE thread_id = 'other'
      `;
      assert.deepEqual(yield* listed, [
        ["owner Q2", false],
        ["other Q2", true],
      ]);
      assert.deepEqual(yield* press("early", back), { sent: false });
      assert.deepEqual(yield* press("elsewhere", { ...back, threadId: ThreadId.make("other") }), {
        sent: true,
      });

      // The mark hides it: the page has shown it. Its Undo shows it again.
      const seen = yield* read;
      yield* catchUp.setMark({ mark: markOf(seen), expected: null });
      assert.deepEqual(yield* listed, []);
      yield* catchUp.setMark({ mark: null, expected: seen.readAt });

      assert.deepEqual(calls, []);
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed' WHERE run_id = 'turn'`;
      yield* decisions.sync(threadId);
      // Q2 was closed then, so no reading of that message could answer it.
      assert.deepEqual(calls, [["Q1"]]);
      assert.deepEqual(yield* listed, [["owner Q2", true]]);
      assert.deepEqual(yield* press("later", back), { sent: true });
      // The old answer is past: nothing reads it again.
      yield* decisions.sync(threadId);
      assert.deepEqual(calls, [["Q1"]]);
      assert.sameMembers([...(yield* waiting)], ["other Q2", "owner Q1", "owner Q2"]);

      // A new message is read for it, and here the two cases part.
      yield* message("owner", "user", "as I said", 0.1);
      yield* decisions.sync(threadId);
      assert.deepEqual(
        calls.slice(1).map((open) => open.toSorted()),
        [["Q1", "Q2"]],
      );
      assert.sameMembers([...(yield* waiting)], left);
    }).pipe(Effect.provide(layerWith(layerJudge(calls, verdict))));
  },
);

it.effect(
  "shows Bring back on an open page as soon as the Tracker has read the owner's message",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      const threadId = ThreadId.make("owner");
      yield* TestClock.setTime(NOW);
      yield* thread("owner");
      yield* working();
      yield* question("owner");
      yield* message("owner", "user", "Q1: yes", 0.5);
      yield* decisions.settle({
        threadId,
        label: "Q1",
        askedIn: "reply",
        action: "answer",
        words: "yes",
      });
      const page = yield* follow;
      const offered = Effect.map(page.readings, (all) =>
        all.at(-1)?.snapshot?.agentAnswered.map((row) => row.canBringBack),
      );
      yield* sql`UPDATE orchestration_v2_projection_runs SET status = 'completed' WHERE run_id = 'turn'`;
      // The page reads at the run's end, here before the Tracker does.
      yield* page.happened("run.updated", { status: "completed" });
      assert.deepEqual(yield* offered, [false]);
      yield* decisions.sync(threadId);
      yield* pass(4);
      assert.deepEqual(yield* offered, [true]);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("sends Wrong's message, which vetoes the choice in the Tracker, and never twice", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* thread("owner");
    yield* choice("owner", "Kept the old index.", 5);
    yield* choice("owner", "Named it catch-up.", 4);
    yield* TestClock.setTime(NOW);
    const wrong = (text: string) =>
      ({
        kind: "wrong",
        threadId: ThreadId.make("owner"),
        messageId: MessageId.make(`reply-${text}`),
        ordinal: 0,
      }) as const;
    assert.deepEqual(yield* press("one", wrong("Kept the old index.")), { sent: true });
    assert.deepEqual(yield* press("two", wrong("Kept the old index.")), { sent: false });
    // Its reply was rewound.
    assert.deepEqual(yield* press("three", wrong("Never made.")), { sent: false });
    assert.deepEqual(yield* texts, [catchUpWrongMessage("Kept the old index.")]);

    const expected = [
      ["Named it catch-up.", false],
      ["Kept the old index.", true],
    ];
    const tracker = yield* decisions.snapshot(ThreadId.make("owner"));
    assert.deepEqual(
      tracker.decidedWithoutAsking.map((row) => [row.text, row.vetoed]),
      expected,
    );
    assert.deepEqual(
      (yield* read).decided.map((row) => [row.choice.text, row.choice.vetoed]),
      expected,
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("brings back only what the agent answered, and answers only the wait that is open", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* TestClock.setTime(NOW);
    yield* thread("owner");
    yield* question("owner");
    const answeredBy = (by: string | null) => sql`
      UPDATE fork_thread_decision_questions
      SET state = 'answered', settled_by = ${by}, resolved_at = ${hoursAgo(1)}
    `;
    const states = sql`SELECT state FROM fork_thread_decision_questions WHERE label = 'Q1'`;
    // The owner answered it themselves since; of the same reply, the agent answered another.
    yield* question("owner", "Q2");
    yield* answeredBy("agent");
    yield* sql`UPDATE fork_thread_decision_questions SET settled_by = NULL WHERE label = 'Q1'`;
    assert.deepEqual(yield* press("one", { kind: "reopen", ...ASKING }), { sent: false });
    assert.deepEqual(yield* states, [{ state: "answered" }]);
    yield* answeredBy("agent");
    assert.deepEqual(yield* press("two", { kind: "reopen", ...ASKING }), { sent: true });
    assert.deepEqual(yield* states, [{ state: "open" }]);
    // The same press again, its reply lost on the way: it went out, and does nothing more.
    yield* answeredBy("agent");
    assert.deepEqual(yield* press("two", { kind: "reopen", ...ASKING }), { sent: true });
    assert.deepEqual(yield* states, [{ state: "answered" }]);

    const waiting = { kind: "workflow", ...WAITING, choice: "Go on" } as const;
    // Asked again under the same name.
    const before = { ...waiting, askedAt: hoursAgo(9) };
    assert.deepEqual(yield* press("three", before), { sent: false });
    assert.deepEqual(yield* press("other-run", { ...waiting, runId: "2" }), { sent: false });
    assert.deepEqual(yield* press("other-wait", { ...waiting, name: "2" }), { sent: false });
    // Refused, and refused again: a press that failed is not one that went out.
    const refused = Effect.flip(press("refused", { ...waiting, choice: "No such choice" }));
    assert.match((yield* refused).message, /^Could not send this/);
    assert.match((yield* refused).message, /^Could not send this/);
    assert.deepEqual(yield* press("four", waiting), { sent: true });
    assert.deepEqual(yield* press("four", waiting), { sent: true });
    const { answers, commands } = yield* Outbox;
    assert.deepEqual(yield* Ref.get(answers), [["run", "go-on", { choice: "Go on" }, PHONE]]);
    assert.deepEqual(yield* Ref.get(commands), []);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("signs a workflow's answer with the device that pressed", () =>
  Effect.gen(function* () {
    const catchUp = yield* CatchUp.CatchUp;
    const handlers = CatchUp.catchUpWsHandlers(catchUp, {
      enqueue: (effect) => effect,
      sessionId: "session" as AuthSessionId,
      sessions: Effect.succeed([
        { current: false, client: { label: "Mac" } },
        { current: true, client: { label: "Phone" } },
      ] as unknown as ReadonlyArray<AuthClientSession>),
    });
    const send = { kind: "workflow", ...WAITING, choice: "Go on" } as const;
    yield* handlers[WS_METHODS.catchUpSend]({ messageId: MessageId.make("one"), send });
    const [sent] = yield* Ref.get((yield* Outbox).answers);
    assert.deepEqual(sent, ["run", "go-on", { choice: "Go on" }, PHONE]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each([
  { again: "while its answer is still on the way", landed: false },
  { again: "once its answer has landed", landed: true },
])("a page that closed on a workflow's answer presses again $again: sent, once", ({ landed }) =>
  Effect.gen(function* () {
    const { answers } = yield* Outbox;
    const lookingUp = yield* Deferred.make<void>();
    const found = yield* Deferred.make<ReadonlyArray<AuthClientSession>>();
    const handlers = CatchUp.catchUpWsHandlers(yield* CatchUp.CatchUp, {
      enqueue: (effect) => effect,
      sessionId: "session" as AuthSessionId,
      sessions: Deferred.succeed(lookingUp, undefined).pipe(Effect.andThen(Deferred.await(found))),
    });
    const pressed = handlers[WS_METHODS.catchUpSend]({
      messageId: MessageId.make("closed"),
      send: { kind: "workflow", ...WAITING, choice: "Go on" },
    }).pipe(Effect.forkChild({ startImmediately: true }));
    const closed = yield* pressed;
    yield* Deferred.await(lookingUp);
    yield* Fiber.interrupt(closed);
    const answerLands = Deferred.succeed(found, [
      { current: true, client: { label: "Phone" } },
    ] as unknown as ReadonlyArray<AuthClientSession>).pipe(Effect.andThen(turns));
    if (landed) yield* answerLands;
    const again = yield* pressed;
    yield* turns;
    if (!landed) yield* answerLands;
    assert.deepEqual(yield* Fiber.join(again), { sent: true });
    assert.deepEqual(yield* Ref.get(answers), [["run", "go-on", { choice: "Go on" }, PHONE]]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a press that fails after its page closed leaves its warning", () => {
  const warnings: Array<string> = [];
  const heard = Logger.make(({ message }) => void warnings.push(String(message)));
  return Effect.gen(function* () {
    const catchUp = yield* CatchUp.CatchUp;
    const lookingUp = yield* Deferred.make<void>();
    const found = yield* Deferred.make<typeof PHONE>();
    const send = { kind: "workflow", ...WAITING, choice: "No such choice" } as const;
    const closed = yield* catchUp
      .send(
        { messageId: MessageId.make("closed"), send },
        Deferred.succeed(lookingUp, undefined).pipe(Effect.andThen(Deferred.await(found))),
      )
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* Deferred.await(lookingUp);
    yield* Fiber.interrupt(closed);
    assert.deepEqual(warnings, []);
    yield* Deferred.succeed(found, PHONE).pipe(Effect.andThen(turns));
    assert.lengthOf(warnings, 1);
    assert.include(warnings[0], "Could not send this.");
  }).pipe(Effect.provide(Layer.merge(layerTest, Logger.layer([heard]))));
});

/** Time in small steps, so a wait begun on the way ends too. */
const pass = (halfSeconds: number) =>
  Effect.repeat(TestClock.adjust("500 millis"), { times: halfSeconds });

/** Follows the page as a client does; `readings` holds what it was sent. */
const follow = Effect.gen(function* () {
  const catchUp = yield* CatchUp.CatchUp;
  const { events } = yield* Happenings;
  yield* TestClock.setTime(NOW);
  const readings = yield* Ref.make<ReadonlyArray<CatchUpReading>>([]);
  yield* catchUp.subscribe.pipe(
    Stream.runForEach((reading) => Ref.update(readings, (all) => [...all, reading])),
    Effect.forkScoped({ startImmediately: true }),
  );
  yield* pass(2);
  return {
    readings: Ref.get(readings),
    happened: (type: string, payload: object = {}) =>
      PubSub.publish(events, {
        event: { type, threadId: "owner", payload },
      } as unknown as OrchestrationV2StoredEvent).pipe(Effect.andThen(pass(4))),
  };
});
const asked = (readings: ReadonlyArray<CatchUpReading>) =>
  readings.map((reading) => reading.snapshot?.questions.length);

it.effect(
  "listens only while someone looks, and sends a reading only when it says something new",
  () =>
    Effect.gen(function* () {
      yield* thread("owner");
      yield* question("owner");
      const { streams, unbounded } = yield* Happenings;
      assert.equal(yield* Ref.get(streams), 0);
      const page = yield* follow;
      assert.isAbove(yield* Ref.get(streams), 0);
      // Each step of each reply passes there: a bound would end it in a burst.
      assert.deepEqual(yield* Ref.get(unbounded), ["message.updated"]);
      // Something moved, and the page says the same.
      yield* page.happened("thread.unsettled");
      assert.deepEqual(asked(yield* page.readings), [1]);
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("reads again for each thing that changes the page, and for no run still going", () =>
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    yield* thread("owner");
    const page = yield* follow;
    let count = 0;
    const askOne = Effect.suspend(() => question("owner", `Q${++count}`));
    // By name, so one taken off the list shows here.
    for (const [type, payload] of [
      ["thread.settled"],
      ["thread.unsettled"],
      ["thread.archived"],
      ["thread.unarchived"],
      ["thread.deleted"],
      ["thread.pull-request-synced"],
      ["thread.pull-request-link-updated"],
      ["subagent.updated"],
      ["run.updated", { status: "completed" }],
      ["message.updated", { role: "user" }],
    ] as const) {
      yield* askOne;
      yield* page.happened(type, payload);
      assert.equal(asked(yield* page.readings).at(-1), count, type);
    }
    yield* askOne;
    yield* page.happened("run.updated", { status: "running" });
    yield* page.happened("message.updated", { role: "assistant" });
    assert.equal(asked(yield* page.readings).at(-1), count - 1);
    // The Tracker's own changes: this closes one of them.
    yield* decisions.dismiss({
      threadId: ThreadId.make("owner"),
      label: "Q1",
      sourceMessageId: MessageId.make("reply"),
    });
    yield* pass(4);
    assert.equal(asked(yield* page.readings).at(-1), count - 1);
    assert.isUndefined(
      (yield* page.readings).at(-1)?.snapshot?.questions.find((row) => row.question.label === "Q1"),
    );
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("tells a reading that failed, keeps the last one, and catches up by itself", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* thread("owner");
    yield* question("owner");
    const page = yield* follow;
    yield* sql`ALTER TABLE fork_catch_up RENAME TO broken`;
    yield* question("owner", "Q2");
    yield* page.happened("thread.settled");
    const said = (readings: ReadonlyArray<CatchUpReading>) =>
      readings.map((reading) => [reading.snapshot?.questions.length, reading.behind]);
    assert.deepEqual(said(yield* page.readings), [
      [1, false],
      [1, true],
    ]);
    yield* sql`ALTER TABLE broken RENAME TO fork_catch_up`;
    yield* pass(22);
    assert.deepEqual(said(yield* page.readings).at(-1), [2, false]);

    // Events lost to a slow reader: it listens again, and reads what it missed.
    yield* page.happened("lost");
    yield* question("owner", "Q3");
    yield* pass(24);
    assert.deepEqual(said(yield* page.readings).at(-1), [3, false]);
    yield* question("owner", "Q4");
    yield* page.happened("thread.settled");
    assert.deepEqual(said(yield* page.readings).at(-1), [4, false]);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("tries a failed reading again once each 10 seconds, however many pages wait for it", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const catchUp = yield* CatchUp.CatchUp;
    yield* thread("owner");
    // Each reading reads the mark first, and here fails at it.
    let tries = 0;
    yield* sql`ALTER TABLE fork_catch_up RENAME TO broken`;
    const counted = Logger.make(({ message }) => {
      if (String(message).includes("Could not read what happened")) tries += 1;
    });
    yield* Effect.gen(function* () {
      const page = yield* follow;
      yield* catchUp.subscribe.pipe(Stream.runDrain, Effect.forkScoped({ startImmediately: true }));
      // Events keep coming meanwhile, each a reading of its own for both pages.
      for (let event = 0; event < 5; event += 1) yield* page.happened("thread.settled");
      tries = 0;
      yield* pass(120);
    }).pipe(Effect.provide(Logger.layer([counted])));
    // A minute, two pages.
    assert.isAtLeast(tries, 8);
    assert.isAtMost(tries, 12);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);
