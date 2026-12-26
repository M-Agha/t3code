import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  IsoDateTime,
  MessageId,
  PositiveInt,
  ThreadId,
} from "./baseSchemas.ts";
import {
  ThreadDecidedWithoutAsking,
  ThreadDecisionQuestion,
  ThreadDecisionQuestionInput,
} from "./threadDecisions.ts";

// Fork-only (FORK.md, "The catch-up page"): what the page needs that no client holds. Threads, their
// requests and their runs come from the thread list, workflow questions from `workflows.subscribe`.

/** What is known of an open question's thread, for `questionOwner`. */
export interface QuestionThreadFacts {
  /** Archived, deleted, or moved to another machine. */
  readonly gone: boolean;
  /** Another thread's helper: a subagent or a delegated task. */
  readonly helper: boolean;
  /** Any of its tasks still open: one child can have many, some of them ended. */
  readonly helperLive: boolean;
  /** Delegated here by a thread on another machine. */
  readonly delegated: boolean;
  readonly sideChat: boolean;
  readonly workflowStep: boolean;
  readonly settled: boolean;
}

/**
 * Whose an open question is: the owner's to answer, or why not. Nothing is stored and no question
 * closes: one whose thread is unsettled, or whose helper runs again, is read anew. Any count of
 * "questions for the owner" uses this one function.
 */
export const questionOwner = (facts: QuestionThreadFacts) => {
  if (facts.gone) return "gone";
  // A helper asks the agent that leads it.
  if (facts.helper) return facts.helperLive ? "helperAsking" : "helperEnded";
  if (facts.delegated) return "delegated";
  if (facts.sideChat) return "sideChat";
  if (facts.workflowStep) return "workflowStep";
  return facts.settled ? "settled" : "owner";
};
export type QuestionOwner = ReturnType<typeof questionOwner>;

/** The open questions that are not the owner's, counted by why. With `questions`, all of them. */
export const CatchUpNotYours = Schema.Struct({
  settled: Schema.Int,
  helperEnded: Schema.Int,
  helperAsking: Schema.Int,
  delegated: Schema.Int,
  sideChat: Schema.Int,
  workflowStep: Schema.Int,
  gone: Schema.Int,
} satisfies Record<Exclude<QuestionOwner, "owner">, unknown>);
export type CatchUpNotYours = typeof CatchUpNotYours.Type;

const CatchUpThread = {
  threadId: ThreadId,
  /** Its thread may be settled, so outside the client's list. */
  threadTitle: Schema.String,
};
/** The agent's plain words for a row; null when it gave none. */
const headline = Schema.NullOr(Schema.String);

export const CatchUpQuestion = Schema.Struct({
  ...CatchUpThread,
  headline,
  question: ThreadDecisionQuestion,
});
export type CatchUpQuestion = typeof CatchUpQuestion.Type;

/** A question its agent closed as answered. */
export const CatchUpAgentAnswered = Schema.Struct({
  ...CatchUpQuestion.fields,
  /** Not while the Tracker has yet to read a message of the owner there, which may close it again. */
  canBringBack: Schema.Boolean,
});

export const CatchUpDecided = Schema.Struct({
  ...CatchUpThread,
  headline,
  choice: ThreadDecidedWithoutAsking,
});
export type CatchUpDecided = typeof CatchUpDecided.Type;

export const CatchUpMerged = Schema.Struct({
  host: Schema.String,
  repository: Schema.String,
  number: PositiveInt,
  url: Schema.String,
  title: Schema.String,
  headline,
  mergedAt: IsoDateTime,
});
export type CatchUpMerged = typeof CatchUpMerged.Type;

/** The snapshot carries at most this many choices, and as many merges, newest first. */
export const CATCH_UP_LIST_LIMIT = 50;

/** What "I've seen this" stores: one reading of the page. */
export const CatchUpMark = Schema.Struct({
  /** When that reading was made, by the server's clock. */
  seenAt: IsoDateTime,
  /**
   * The merges it knew from the days before it. GitHub says when a pull request merged, not when this
   * server read so, and one merged before the mark but read after it must still show once.
   */
  merges: Schema.Array(Schema.String),
});
export type CatchUpMark = typeof CatchUpMark.Type;

export const CatchUpSnapshot = Schema.Struct({
  /** When this was read, by the server's clock: what "I've seen this" marks. */
  readAt: IsoDateTime,
  /** The stored mark; null before the first "I've seen this", or after its Undo. */
  mark: Schema.NullOr(CatchUpMark),
  /** The `merges` of a mark of this reading. */
  knownMerges: Schema.Array(Schema.String),
  /**
   * What "since" means here: the mark, else the owner's last own message before a gap of 4 hours, else
   * a day ago.
   */
  since: Schema.Struct({ at: IsoDateTime, from: Schema.Literals(["mark", "gap", "day"]) }),
  /** The owner's open questions, in every thread. */
  questions: ForwardCompatibleArray(CatchUpQuestion),
  notYours: CatchUpNotYours,
  /** Choices made without asking since then in the owner's own threads. */
  decided: ForwardCompatibleArray(CatchUpDecided),
  decidedTotal: Schema.Int,
  /** Choices made since then inside delegated work, which the agent that leads it reviews. */
  decidedByHelpers: Schema.Int,
  /** Questions of the owner's threads their agent closed as answered since then. */
  agentAnswered: ForwardCompatibleArray(CatchUpAgentAnswered),
  merged: ForwardCompatibleArray(CatchUpMerged),
  mergedTotal: Schema.Int,
  openPullRequests: Schema.Int,
  /** The start of the last reply of each of the owner's threads that changed since then. */
  replies: ForwardCompatibleArray(Schema.Struct({ threadId: ThreadId, text: Schema.String })),
  parkedForYou: Schema.Int,
});
export type CatchUpSnapshot = typeof CatchUpSnapshot.Type;

/** What `catchUp.subscribe` sends. */
export const CatchUpReading = Schema.Struct({
  /** The last reading that worked; null when none has yet. */
  snapshot: Schema.NullOr(CatchUpSnapshot),
  /** The newest reading failed: `snapshot` is an older one, and the server tries again. */
  behind: Schema.Boolean,
});
export type CatchUpReading = typeof CatchUpReading.Type;

/** Moves the mark. `expected` is the one the caller saw: another device's newer one is not undone. */
export const CatchUpSetMarkInput = Schema.Struct({
  mark: Schema.NullOr(CatchUpMark),
  /** Its `seenAt`. */
  expected: Schema.NullOr(IsoDateTime),
});
export type CatchUpSetMarkInput = typeof CatchUpSetMarkInput.Type;

/** What a press can answer a question with: its options, by their labels, or its pick where it has none. */
export const catchUpChoices = ({
  options,
  pick,
}: Pick<ThreadDecisionQuestion, "options" | "pick">): ReadonlyArray<string> =>
  options?.map(({ label }) => label) ?? (pick === "" ? [] : [pick]);

/** What an answer sends to the question's thread: the line the Tracker reads, `Q7: yes`. */
export const catchUpAnswerMessage = (label: string, choice: string): string =>
  `${label}: ${choice}`;

/**
 * What "Wrong" sends to a choice's thread. The first line is the one the Tracker reads, so the choice
 * turns Vetoed there and on the page; the second is for the agent.
 */
export const catchUpWrongMessage = (choice: string): string =>
  `Veto: ${choice}
You decided this without asking me, and it is wrong. Stop what builds on it and ask me.`;

/**
 * One press of the page. Each names what it answers as the page showed it (a question by its asking,
 * a workflow's by when it was asked), so the server can tell that it still stands. None carries a
 * message: the server writes it from its own row, so this is no second way to send any text.
 */
export const CatchUpSend = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("answer"),
    ...ThreadDecisionQuestionInput.fields,
    /** One of the question's `catchUpChoices`. */
    choice: Schema.String,
  }),
  /** Says a choice made without asking is wrong. */
  Schema.Struct({
    kind: Schema.Literal("wrong"),
    threadId: ThreadId,
    messageId: MessageId,
    ordinal: Schema.Int,
  }),
  Schema.Struct({
    kind: Schema.Literal("workflow"),
    runId: Schema.String,
    name: Schema.String,
    askedAt: Schema.String,
    choice: Schema.String,
  }),
  /** Brings back a question its agent answered. */
  Schema.Struct({ kind: Schema.Literal("reopen"), ...ThreadDecisionQuestionInput.fields }),
]);
export type CatchUpSend = typeof CatchUpSend.Type;

export const CatchUpSendInput = Schema.Struct({
  /** The id of the message it sends, if it sends one; the same press sent twice acts once. */
  messageId: MessageId,
  send: CatchUpSend,
});
export type CatchUpSendInput = typeof CatchUpSendInput.Type;

/** `sent: false`: what it answers has changed since the page showed it, and nothing went out. */
export const CatchUpSendResult = Schema.Struct({ sent: Schema.Boolean });
export type CatchUpSendResult = typeof CatchUpSendResult.Type;

export class CatchUpError extends Schema.TaggedError<CatchUpError>()("CatchUpError", {
  message: Schema.String,
}) {}
