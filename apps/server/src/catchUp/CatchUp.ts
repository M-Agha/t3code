import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import {
  CATCH_UP_LIST_LIMIT,
  CatchUpError,
  type CatchUpMark,
  type CatchUpMerged,
  type CatchUpNotYours,
  type CatchUpQuestion,
  type CatchUpReading,
  type CatchUpSend,
  type CatchUpSendInput,
  type CatchUpSendResult,
  type CatchUpSetMarkInput,
  type CatchUpSnapshot,
  catchUpAnswerMessage,
  catchUpChoices,
  catchUpWrongMessage,
  questionOwner,
} from "@t3tools/contracts/catchUp";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { ENDED_RUN_STATUSES } from "@t3tools/contracts/threadDecisions";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { visibleThreadPullRequests } from "@t3tools/shared/threadPullRequests";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { toThreadDecisionQuestion, vetoedBy } from "../decisions/questionRows.ts";
import * as ThreadDecisions from "../decisions/ThreadDecisions.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import type * as ServerRuntimeStartup from "../serverRuntimeStartup.ts";
import { threadPullRequestKeyOf } from "../sourceControl/threadPullRequests.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as CatchUpStore from "./CatchUpStore.ts";

// Fork-only (FORK.md, "The catch-up page").

/** With no mark, "since" is the owner's last own message before a gap this long. */
const GAP_MS = 4 * 60 * 60_000;
/** How far back that gap is looked for. */
const GAP_LOOKBACK_MS = 3 * 24 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** Changes that come together are read once. */
const SETTLE = "500 millis";
/** A reading that failed is tried again after this, and lost events are listened for again. */
const RETRY = "10 seconds";
/**
 * How long after its merge a pull request can still be read as merged for the first time: a quiet one is
 * read every few minutes, but the Mac may have slept. Ceiling: one read later than this never shows.
 */
const LATE_MERGE_MS = 3 * DAY_MS;
/**
 * How many presses that sent no message are remembered, so one repeated acts once and says so. A press is
 * good for 5 minutes. Ceiling: a restart forgets them; its repeat then reads as "has changed".
 */
const REMEMBERED_PRESSES = 100;

/**
 * What changes the page beside the Tracker's own rows: a thread's place, its pull requests, its helpers, and
 * a message of the owner, which answers a question or vetoes a choice before the Tracker reads it.
 */
const EVENT_TYPES = [
  "thread.settled",
  "thread.unsettled",
  "thread.archived",
  "thread.unarchived",
  "thread.deleted",
  "thread.pull-request-synced",
  "thread.pull-request-link-updated",
  "subagent.updated",
  "run.updated",
  "message.updated",
] as const satisfies ReadonlyArray<OrchestrationV2DomainEvent["type"]>;

/** Whether such an event can change it: not a run that goes on, nor the agent's own words. */
const mayChange = (event: OrchestrationV2DomainEvent) => {
  if (event.type === "run.updated") return ENDED_RUN_STATUSES.has(event.payload.status);
  return event.type !== "message.updated" || event.payload.role === "user";
};

export class CatchUp extends Context.Service<
  CatchUp,
  {
    readonly snapshot: Effect.Effect<CatchUpSnapshot, CatchUpError>;
    /**
     * A reading, then each that differs; it never ends by itself, a failed one is told and tried again.
     * Nothing is read or listened for without a subscriber.
     */
    readonly subscribe: Stream.Stream<CatchUpReading>;
    readonly setMark: (input: CatchUpSetMarkInput) => Effect.Effect<void, CatchUpError>;
    /**
     * Sends a press if what it answers still stands. `answeredBy`: who a workflow's answer is from,
     * looked up as part of answering. A page that closes meanwhile does not take its press with it.
     */
    readonly send: (
      input: CatchUpSendInput,
      answeredBy: Effect.Effect<{ readonly label: string; readonly sessionId: string }>,
    ) => Effect.Effect<CatchUpSendResult, CatchUpError>;
  }
>()("t3/catchUp/CatchUp") {}

/** The last message before the newest gap of `GAP_MS`, up to now; undefined with no such gap. */
const beforeGap = (times: ReadonlyArray<string>, nowMs: number): string | undefined =>
  times.findLast((at, index) => {
    const next = times[index + 1];
    return (next === undefined ? nowMs : Date.parse(next)) - Date.parse(at) >= GAP_MS;
  });

/** What a reading says, less what moves with the clock alone. */
const said = ({ snapshot, behind }: CatchUpReading) => {
  if (snapshot === null) return { behind };
  const { readAt: _, knownMerges: __, since, ...rest } = snapshot;
  return { ...rest, behind, since: since.from === "day" ? null : since };
};

const isoAt = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

export const layer = Layer.effect(
  CatchUp,
  Effect.gen(function* () {
    const store = yield* CatchUpStore.CatchUpStore;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const decisions = yield* ThreadDecisions.ThreadDecisions;
    const events = yield* EventSink.EventSinkV2;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const workflows = yield* Workflows.Workflows;
    const scope = yield* Effect.scope;
    const sends = yield* KeyedLock.make<string>();
    const actedOn = yield* Ref.make<ReadonlyArray<MessageId>>([]);
    /** The mark moved: every page reads at once. */
    const markMoved = yield* PubSub.sliding<void>(1);
    const failWith = (message: string) => (cause: unknown) =>
      Effect.logWarning(message, { cause }).pipe(
        Effect.andThen(Effect.fail(new CatchUpError({ message }))),
      );

    const sinceOf = Effect.fn("CatchUp.sinceOf")(function* (
      mark: CatchUpMark | null,
      nowMs: number,
    ) {
      if (mark !== null) return { at: mark.seenAt, from: "mark" as const };
      const gap = beforeGap(yield* store.ownMessageTimes(isoAt(nowMs - GAP_LOOKBACK_MS)), nowMs);
      return gap === undefined
        ? { at: isoAt(nowMs - DAY_MS), from: "day" as const }
        : { at: gap, from: "gap" as const };
    });

    /** Each pull request once, however many threads link it; archived threads and helpers link some too. */
    const pullRequests = Effect.fn("CatchUp.pullRequests")(function* (
      mark: CatchUpMark | null,
      sinceMs: number,
      nowMs: number,
    ) {
      const threads = yield* projections.getThreadsWithPullRequests(undefined, {
        includeArchived: true,
      });
      // Upstream's sweep reads no pull request of an archived thread again, so "open" there may be long past.
      const swept = new Set((yield* projections.getThreadsWithPullRequests()).map(({ id }) => id));
      const seenMerges = new Set(mark?.merges);
      const headlines = new Map(
        (yield* store.pullRequestHeadlines).map((row) => [
          threadPullRequestKeyOf(row),
          row.headline,
        ]),
      );
      const merged = new Map<string, CatchUpMerged>();
      const open = new Set<string>();
      const allMerged = new Set<string>();
      const known = new Set<string>();
      for (const { link, isSwept } of threads.flatMap((thread) =>
        visibleThreadPullRequests(thread.pullRequests ?? []).map((link) => ({
          link,
          isSwept: swept.has(thread.id),
        })),
      )) {
        const key = threadPullRequestKeyOf(link);
        const snapshot = link.snapshot;
        if (snapshot?.state === "open" && isSwept) open.add(key);
        if (snapshot?.state !== "merged") continue;
        allMerged.add(key);
        if (snapshot.mergedAt == null) continue;
        // As dates: GitHub's times have no milliseconds, the mark has.
        const mergedMs = Date.parse(snapshot.mergedAt);
        if (mergedMs > nowMs - LATE_MERGE_MS) known.add(key);
        const readLate =
          mark !== null && mergedMs > sinceMs - LATE_MERGE_MS && !seenMerges.has(key);
        if (!(mergedMs > sinceMs) && !readLate) continue;
        merged.set(key, {
          host: link.host,
          repository: link.repository,
          number: link.number,
          url: link.url,
          title: snapshot.title,
          headline: headlines.get(key) ?? null,
          mergedAt: snapshot.mergedAt,
        });
      }
      return {
        // Another thread's older reading of one since merged still says open.
        open: [...open].filter((key) => !allMerged.has(key)).length,
        known: [...known].toSorted(),
        merged: [...merged.values()].toSorted(
          (a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt),
        ),
      };
    });

    const snapshot: CatchUp["Service"]["snapshot"] = Effect.gen(function* () {
      const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
      const mark = yield* store.mark;
      const since = yield* sinceOf(mark, nowMs);
      const open = yield* store.openQuestions;
      const decided = yield* store.decided(since.at);
      const answered = yield* store.agentAnswered(since.at);
      const unread = yield* store.unreadThreads;
      const requests = yield* pullRequests(mark, Date.parse(since.at), nowMs);

      const notYours: { -readonly [K in keyof CatchUpNotYours]: number } = {
        settled: 0,
        helperEnded: 0,
        helperAsking: 0,
        delegated: 0,
        sideChat: 0,
        workflowStep: 0,
        gone: 0,
      };
      const yours = open.filter((row) => {
        const owner = questionOwner(row);
        if (owner === "owner") return true;
        notYours[owner] += 1;
        return false;
      });
      const toQuestion = (row: CatchUpStore.CatchUpQuestionRow): CatchUpQuestion => ({
        threadId: row.threadId,
        threadTitle: row.threadTitle,
        headline: row.headline,
        question: toThreadDecisionQuestion(row),
      });

      // A choice or an answer stands however its thread ended, settled and archived ones too.
      const own = (row: CatchUpStore.ThreadRow) =>
        !row.helper && !row.delegated && !row.sideChat && !row.workflowStep;
      const ownChoices = decided.filter(own);
      const shown = ownChoices.slice(0, CATCH_UP_LIST_LIMIT);
      // From the oldest choice shown, not from "since": one learned late may have been vetoed before it.
      const oldest = shown.reduce((at, row) => (row.createdAt < at ? row.createdAt : at), since.at);
      const vetoed = vetoedBy(
        yield* store.vetoes([...new Set(shown.map((row) => row.threadId))], oldest),
      );

      return {
        readAt: isoAt(nowMs),
        mark,
        knownMerges: requests.known,
        since,
        questions: yours.map(toQuestion),
        notYours,
        decided: shown.map((row) => ({
          threadId: row.threadId,
          threadTitle: row.threadTitle,
          headline: row.headline,
          choice: {
            messageId: MessageId.make(row.messageId),
            ordinal: row.ordinal,
            text: row.text,
            createdAt: row.createdAt,
            origin: row.origin,
            vetoed: vetoed(row),
          },
        })),
        decidedTotal: ownChoices.length,
        decidedByHelpers: decided.length - ownChoices.length,
        agentAnswered: answered
          .filter(own)
          .map((row) => ({ ...toQuestion(row), canBringBack: !unread.has(row.threadId) })),
        merged: requests.merged.slice(0, CATCH_UP_LIST_LIMIT),
        mergedTotal: requests.merged.length,
        openPullRequests: requests.open,
        replies: yield* store.replies(since.at),
        parkedForYou: yield* store.parkedForYou,
      } satisfies CatchUpSnapshot;
    }).pipe(
      NodeSqliteClient.readOnly,
      Effect.catch(failWith("Could not read what happened since you last looked.")),
      Effect.withSpan("CatchUp.snapshot"),
    );

    /** Each change the page may say something new of. */
    const changes = Stream.unwrap(
      Effect.map(events.latestSequence(), (afterSequence) =>
        Stream.mergeAll(
          [
            decisions.changed.pipe(Stream.as(undefined)),
            ...EVENT_TYPES.map((eventType) =>
              // Every step of every reply is a message's event: bounded, a burst of them would end this.
              events
                .stream({ afterSequence, eventType, bounded: eventType !== "message.updated" })
                .pipe(
                  Stream.filter(({ event }) => mayChange(event)),
                  Stream.as(undefined),
                ),
            ),
          ],
          { concurrency: "unbounded" },
        ),
      ),
    );
    /** The same, begun again when it fails (a reader too slow loses events): what it missed is read then. */
    const followed: Stream.Stream<undefined> = Stream.suspend(() =>
      changes.pipe(
        Stream.catch((cause) =>
          Stream.unwrap(
            Effect.logWarning("The catch-up page lost its events and listens again", {
              cause,
            }).pipe(
              Effect.andThen(Effect.sleep(RETRY)),
              Effect.as(Stream.concat(Stream.succeed(undefined), followed)),
            ),
          ),
        ),
      ),
    );

    const subscribe: CatchUp["Service"]["subscribe"] = Stream.unwrap(
      Effect.gen(function* () {
        // Listens before the first read, so a change between the two is read again.
        const due = yield* PubSub.subscribe(markMoved);
        const changed = yield* Queue.sliding<void>(1);
        yield* followed.pipe(
          Stream.runForEach(() => Queue.offer(changed, undefined)),
          Effect.forkScoped({ startImmediately: true }),
        );
        const last = yield* Ref.make<CatchUpSnapshot | null>(null);
        const retry = yield* FiberHandle.make();
        // `snapshot` has logged why. One retry waits at a time, and wakes this page alone.
        const failed = Effect.sleep(RETRY).pipe(
          Effect.andThen(Queue.offer(changed, undefined)),
          FiberHandle.run(retry, { onlyIfMissing: true }),
          Effect.andThen(Ref.get(last)),
          Effect.map((snapshot): CatchUpReading => ({ snapshot, behind: true })),
        );
        const reading = snapshot.pipe(
          Effect.tap((next) => Ref.set(last, next)),
          Effect.map((next): CatchUpReading => ({ snapshot: next, behind: false })),
          Effect.catch(() => failed),
        );
        // The mark is the owner's own press, so it does not wait to settle.
        return Stream.concat(
          Stream.succeed(undefined),
          Stream.merge(
            Stream.fromSubscription(due),
            Stream.fromQueue(changed).pipe(Stream.debounce(SETTLE)),
          ),
        ).pipe(Stream.mapEffect(() => reading));
      }),
    ).pipe(Stream.changesWith((previous, next) => Equal.equals(said(previous), said(next))));

    /**
     * What an answer or a Wrong sends, written from the server's own row; undefined when that row is not as
     * the page showed it: answered, asked anew, vetoed, or without the choice the press names.
     */
    const messageOf = Effect.fn("CatchUp.messageOf")(function* (
      send: Extract<CatchUpSend, { readonly kind: "answer" | "wrong" }>,
    ) {
      if (send.kind === "answer") {
        const asked = (yield* store.openQuestions).find(
          (row) =>
            row.threadId === send.threadId &&
            row.label === send.label &&
            row.sourceMessageId === send.sourceMessageId,
        );
        return asked !== undefined &&
          catchUpChoices(toThreadDecisionQuestion(asked)).includes(send.choice)
          ? catchUpAnswerMessage(asked.label, send.choice)
          : undefined;
      }
      const choice = yield* store.choice(send);
      if (choice === undefined) return undefined;
      const vetoes = yield* store.vetoes([send.threadId], choice.createdAt);
      return vetoedBy(vetoes)({ threadId: send.threadId, ...choice })
        ? undefined
        : catchUpWrongMessage(choice.text);
    });

    // One at a time for a thread or a run, so the second of two devices' answers finds the first one's
    // message. Between the check and the send an agent can still ask anew, or the owner answer in the
    // thread: a few milliseconds, as between reading a question and pressing Enter in the composer.
    const sendIfStands = Effect.fnUntraced(function* (
      { messageId, send }: CatchUpSendInput,
      answeredBy: Effect.Effect<{ readonly label: string; readonly sessionId: string }>,
    ) {
      const commandId = CommandId.make(`catch-up:${messageId}`);
      // It went out before: the reply to that was lost with the connection, or another tab sent it.
      if (yield* threads.hasAcceptedReceipt(commandId)) return { sent: true };
      if ((yield* Ref.get(actedOn)).includes(messageId)) return { sent: true };
      const acted = Ref.update(actedOn, (all) => [...all, messageId].slice(-REMEMBERED_PRESSES));
      switch (send.kind) {
        case "workflow": {
          const waits = (yield* workflows.questions).some(
            ({ runId, name, askedAt }) =>
              runId === send.runId && name === send.name && askedAt === send.askedAt,
          );
          if (!waits) return { sent: false };
          // The run refuses a choice its question does not offer.
          yield* workflows.answer(send.runId, send.name, { choice: send.choice }, answeredBy);
          yield* acted;
          break;
        }
        case "reopen":
          if (!(yield* store.isAgentAnswered(send))) return { sent: false };
          if ((yield* store.unreadThreads).has(send.threadId)) return { sent: false };
          yield* decisions.reopen(send);
          yield* acted;
          break;
        default: {
          const text = yield* messageOf(send);
          if (text === undefined) return { sent: false };
          // As the composer sends it: a running turn takes it as a steer where it can, else it is the
          // next turn, and the thread keeps its own modes.
          yield* threads.dispatch({
            type: "message.dispatch",
            commandId,
            createdBy: "user",
            creationSource: "web",
            threadId: send.threadId,
            messageId,
            text,
            attachments: [],
            deliveryIntent: "auto",
            dispatchMode: { type: "start_immediately" },
          });
        }
      }
      return { sent: true };
    });

    return CatchUp.of({
      snapshot,
      subscribe,
      send: Effect.fn("CatchUp.send")(function (input, answeredBy) {
        return sends
          .withLock(
            input.send.kind === "workflow" ? input.send.runId : input.send.threadId,
            sendIfStands(input, answeredBy),
          )
          .pipe(
            // First, so a press that fails after its page closed is logged too.
            Effect.catch(failWith("Could not send this. Try again, or answer in its thread.")),
            // A page that closes leaves its press at work, under the lock until it is remembered: its
            // answer arrives without the page too, and the page presses again when it is back.
            Effect.forkIn(scope),
            Effect.flatMap(Fiber.join),
          );
      }),
      setMark: Effect.fn("CatchUp.setMark")(function* (input) {
        const moved = yield* store
          .setMark(input)
          .pipe(Effect.catch(failWith("Could not save the mark.")));
        // Published either way: a refused caller holds an old snapshot.
        yield* PubSub.publish(markMoved, undefined);
        if (!moved) {
          return yield* new CatchUpError({
            message: "Another device moved this mark. The page now shows its newer one.",
          });
        }
      }),
    });
  }),
);

/** `enqueue` holds a command until the server has started; a page can connect before that. */
export const catchUpWsHandlers = (
  catchUp: CatchUp["Service"],
  client: {
    readonly enqueue: ServerRuntimeStartup.ServerRuntimeStartup["Service"]["enqueueCommand"];
    readonly sessionId: AuthSessionId;
    readonly sessions: ReturnType<EnvironmentAuth.EnvironmentAuth["Service"]["listClientSessions"]>;
  },
) => ({
  [WS_METHODS.catchUpSubscribe]: (_input: unknown) => catchUp.subscribe,
  [WS_METHODS.catchUpSetMark]: (input: CatchUpSetMarkInput) => catchUp.setMark(input),
  [WS_METHODS.catchUpSend]: (input: CatchUpSendInput) =>
    client
      .enqueue(
        catchUp.send(
          input,
          client.sessions.pipe(
            Effect.map((sessions) => sessions.find((session) => session.current)?.client),
            Effect.orElseSucceed(() => undefined),
            Effect.map((device) => ({
              label: EnvironmentAuth.clientSessionLabel(device),
              sessionId: client.sessionId,
            })),
          ),
        ),
      )
      .pipe(
        Effect.catchTags({
          ServerRuntimeStartupError: () =>
            Effect.fail(new CatchUpError({ message: "The server is not ready." })),
        }),
      ),
});
