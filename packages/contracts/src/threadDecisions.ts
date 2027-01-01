import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  GuestMessageId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  PositiveInt,
  ScheduledTaskId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/** A decision label as agents write it: `Q` and a number. */
export const ThreadDecisionLabel = Schema.String.check(Schema.isPattern(/^Q\d+$/));
export type ThreadDecisionLabel = typeof ThreadDecisionLabel.Type;

/**
 * `dropped`: a message said it is not a decision; `dismissed`: the user closed it on the card or the
 * Tracker, and nothing told the agent.
 */
export const ThreadDecisionState = Schema.Literals(["open", "answered", "dropped", "dismissed"]);
export type ThreadDecisionState = typeof ThreadDecisionState.Type;

/**
 * Where a question came from: a reply's Q-block (`reply`), or an agent's `t3_question` `ask` (`tool`),
 * which the text parser never rewrites.
 */
export const ThreadDecisionOrigin = Schema.Literals(["reply", "tool"]);
export type ThreadDecisionOrigin = typeof ThreadDecisionOrigin.Type;

/**
 * How its agent closed a question it did not answer: `replaced` by a question its `ask` named it in
 * `replaces`, or `withdrawn` in a reply. Only on a question its agent settled.
 */
export const ThreadDecisionSettledHow = Schema.Literals(["replaced", "withdrawn"]);
export type ThreadDecisionSettledHow = typeof ThreadDecisionSettledHow.Type;

/** An open question reads as stale this long after it was asked, or kept (Keep), with no answer. */
export const THREAD_DECISION_STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/** One answer an agent offered for a question it asked through `t3_question`. */
export const ThreadDecisionOption = Schema.Struct({
  label: Schema.String,
  detail: Schema.optional(Schema.String),
});
export type ThreadDecisionOption = typeof ThreadDecisionOption.Type;

export const ThreadDecisionQuestion = Schema.Struct({
  label: ThreadDecisionLabel,
  /** Empty when the reply did not use the `Q<n>, <key words>: … My pick is …: …` shape. */
  keyWords: Schema.String,
  question: Schema.String,
  pick: Schema.String,
  reason: Schema.String,
  /** The reply that asked it; for a tool-asked question, the `ask` call's id (no message holds it). */
  sourceMessageId: MessageId,
  askedAt: IsoDateTime,
  state: ThreadDecisionState,
  /** A preview of the user's answer; the full message is in the thread. */
  answerText: Schema.NullOr(Schema.String),
  answerMessageId: Schema.NullOr(MessageId),
  resolvedAt: Schema.NullOr(IsoDateTime),
  /**
   * Its own thread's agent answered it with the user's words (`answerText`, said in
   * `answerMessageId`) or dropped it with a reason (`answerText`), through `t3_question`. Defaults
   * to false for a server that predates it.
   */
  settledByAgent: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /** The fields below default for a server that predates `t3_question`'s `ask`. */
  origin: ThreadDecisionOrigin.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("reply" as const)),
  ),
  /** The answers offered, `pick` among them; null without (every reply's question). */
  options: Schema.NullOr(Schema.Array(ThreadDecisionOption)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /** Markdown behind the question, shown collapsed. */
  context: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** What waits on the answer; such questions sort first in their group. */
  blocks: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** The agent marked it a one-way door. */
  oneWay: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /** The option the answer chose, when it reads as one. */
  matchedOption: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * The run whose `ask` asked it, null for a reply's: one run's calls are one asking (one group, and
   * what "go with your picks" settles), as one reply's questions are; without a run, the call itself.
   */
  askedInRun: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * The reply of `askedInRun` (its last assistant message), which the Tracker's Show jumps to; null
   * while the run goes on, once it is rewound, without a run, for a reply's question, and from an
   * older server.
   */
  askedInRunReply: Schema.NullOr(MessageId).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /** With `settledByAgent`, how it closed one it did not answer; null otherwise, and from an older server. */
  settledHow: Schema.NullOr(ThreadDecisionSettledHow).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * While open: when it reads as stale (`THREAD_DECISION_STALE_AFTER_MS` past its current wording's
   * asking or its Keep, whichever is later); the client compares it with its clock. Null when closed.
   */
  staleAfter: Schema.NullOr(IsoDateTime).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
});
export type ThreadDecisionQuestion = typeof ThreadDecisionQuestion.Type;

/** A choice the agent made itself, from a reply's "Decided without asking" section. */
export const ThreadDecidedWithoutAsking = Schema.Struct({
  messageId: MessageId,
  ordinal: Schema.Int,
  text: Schema.String,
  createdAt: IsoDateTime,
  /**
   * A message the user sent after the reply holds the line `Veto: <text>`. Defaults to false for a
   * server that predates it.
   */
  vetoed: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /**
   * `tool`: recorded through `t3_question`'s `decided`, so `messageId` names that call, not a message.
   * Defaults to `reply` for a server that predates it.
   */
  origin: ThreadDecisionOrigin.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("reply" as const)),
  ),
});
export type ThreadDecidedWithoutAsking = typeof ThreadDecidedWithoutAsking.Type;

export const ThreadDecisionsSubscribeInput = Schema.Struct({ threadId: ThreadId });
export type ThreadDecisionsSubscribeInput = typeof ThreadDecisionsSubscribeInput.Type;

/** The snapshot carries at most this many decided-without-asking items, newest first. */
export const THREAD_DECIDED_WITHOUT_ASKING_LIMIT = 50;

/** Who acts on a parked item: the agent (words to send it) or the person. */
export const ThreadParkedKind = Schema.Literals(["agent", "me"]);
export type ThreadParkedKind = typeof ThreadParkedKind.Type;

/**
 * The words a kind is said in: the kinds, and the older names for them (`prompt` the agent's, `todo`
 * and `later` the person's). Inputs take any; a reader maps them through session-kit's `parkKind`.
 */
export const ThreadParkedKindWord = Schema.Literals(["agent", "me", "prompt", "todo", "later"]);
export type ThreadParkedKindWord = typeof ThreadParkedKindWord.Type;

/**
 * `sent`: a message carrying the item's composer chip was recorded (`ParkedContextRecord`), or, on rows
 * from before the chip, the old Send button sent it.
 */
export const ThreadParkedState = Schema.Literals(["open", "done", "dropped", "sent"]);
export type ThreadParkedState = typeof ThreadParkedState.Type;

export const THREAD_PARKED_TEXT_MAX_LENGTH = 4_000;

export const ThreadParkedText = TrimmedNonEmptyString.check(
  Schema.isMaxLength(THREAD_PARKED_TEXT_MAX_LENGTH),
);

/** Something set aside in a thread for later, by the user (`/park`) or its agent (`t3_park`). */
export const ThreadParkedItem = Schema.Struct({
  id: PositiveInt,
  /**
   * A kind word, read through `parkKind`. The server says it in the older words (`prompt`, `todo`)
   * so a client from before the rename, whose decoder knows only those, still lists every row; a
   * client takes any string, so a newer word drops no row either.
   */
  kind: Schema.String,
  text: Schema.String,
  state: ThreadParkedState,
  parkedBy: Schema.Literals(["user", "agent"]),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  resolvedAt: Schema.NullOr(IsoDateTime),
});
export type ThreadParkedItem = typeof ThreadParkedItem.Type;

/** The snapshot carries every open parked item and at most this many resolved ones, newest first. */
export const THREAD_PARKED_RESOLVED_LIMIT = 50;

/** What an artifact is: made from an Artifact type (named when any thread learned it), or a plain page. */
export const ThreadArtifactType = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("typed"),
    url: Schema.String,
    /** Null when no thread has named the type and it is not a core one. */
    name: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("page"), format: Schema.Literals(["html", "markdown"]) }),
]);
export type ThreadArtifactType = typeof ThreadArtifactType.Type;

/**
 * A claude.ai artifact the thread published (Claude's Artifact tool), an agent's reply linked, or the
 * user linked by hand. The fields after `updatedAt` default for a server that predates them.
 */
export const ThreadArtifact = Schema.Struct({
  /** The id in the artifact's URL. */
  id: Schema.String,
  url: Schema.String,
  /** Null when the artifact is only mentioned. */
  title: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  /** True when no publish names it (a reply's link, or the user's), so title and updatedAt come from none. */
  mentionedOnly: Schema.Boolean,
  updatedAt: IsoDateTime,
  /** The user linked it (threadDecisions.linkArtifact); only such a row can be unlinked. */
  linkedByUser: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  /** Null until a create or publish of it is read. */
  type: Schema.NullOr(ThreadArtifactType).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** When the last call that reached it was answered "artifact not found"; null once one finds it. */
  notFoundAt: Schema.NullOr(IsoDateTime).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
});
export type ThreadArtifact = typeof ThreadArtifact.Type;

/** The snapshot carries at most this many artifacts, and as many hidden ones, most recently updated first. */
export const THREAD_ARTIFACTS_LIMIT = 50;

/** The one-time read-back of a thread's messages from before the judge took over (MAIN-129). */
export const ThreadDecisionsReadBack = Schema.Struct({
  running: Schema.Boolean,
  /** The messages read so far, of `total`: one judge call each. */
  read: Schema.Int,
  total: Schema.Int,
  /** The questions it closed so far. */
  closed: Schema.Int,
  /** Why it ended without recording that it ran; null while it runs and once it succeeded. */
  error: Schema.NullOr(Schema.String),
});
export type ThreadDecisionsReadBack = typeof ThreadDecisionsReadBack.Type;

/** Who pinned a message: the person, with the Pin button, or an agent (FORK.md, "Pinned messages"). */
export const ThreadPinnedBy = Schema.Literals(["user", "agent"]);
export type ThreadPinnedBy = typeof ThreadPinnedBy.Type;

/** What a pin names: a projected chat `message`, or a `sent` send_to_user turn item. */
export const ThreadPinKind = Schema.Literals(["message", "sent"]);
export type ThreadPinKind = typeof ThreadPinKind.Type;

/**
 * A message pinned in its thread (MAIN-144): the Tracker's Messages tab lists it until it is unpinned or
 * a rewind takes it out of the transcript.
 */
export const ThreadPinnedMessage = Schema.Struct({
  /** The message's id; for a `sent` pin, the send_to_user turn item's id. */
  messageId: MessageId,
  /** Who wrote it: the person (`user`) or the agent (`assistant`). */
  role: Schema.Literals(["user", "assistant"]),
  /** The message's first line with text, cut to a preview; the whole message is in the thread. */
  firstLine: Schema.String,
  /** When the message was written. */
  createdAt: IsoDateTime,
  /** Fork (Agent pins, Q686): who pinned it; an older server's pins are all the person's. */
  pinnedBy: ThreadPinnedBy.pipe(Schema.withDecodingDefaultKey(Effect.succeed("user" as const))),
  /** Fork (Agent pins): a chat message, or text an agent sent with send_to_user. */
  kind: ThreadPinKind.pipe(Schema.withDecodingDefaultKey(Effect.succeed("message" as const))),
});
export type ThreadPinnedMessage = typeof ThreadPinnedMessage.Type;

export const ThreadUserMessagesInput = Schema.Struct({ threadId: ThreadId });
export type ThreadUserMessagesInput = typeof ThreadUserMessagesInput.Type;

/**
 * Fork (The Messages tab): a user message in a thread's chat. Whose it is, the client tells by the one rule
 * its bubble has (`isOwnMessage`), from the fields that rule reads; the server leaves out only an agent's.
 */
export const ThreadUserMessage = Schema.Struct({
  id: MessageId,
  /** Its text as the chat shows it, chips as their labels, cut to a preview. */
  text: Schema.String,
  createdAt: IsoDateTime,
  createdBy: Schema.optionalKey(Schema.Literals(["user", "system"])),
  scheduledTaskId: Schema.optionalKey(ScheduledTaskId),
  /** A guest's: who they are, without their words, which the list does not show. */
  context: Schema.optionalKey(
    Schema.Struct({
      guest: Schema.Struct({
        guestMessageId: GuestMessageId,
        name: TrimmedNonEmptyString,
        text: Schema.Literal(""),
      }),
    }),
  ),
  pictures: NonNegativeInt,
  files: NonNegativeInt,
});
export type ThreadUserMessage = typeof ThreadUserMessage.Type;

/** All of a thread's user messages but another agent's, newest first. */
export const ThreadUserMessages = Schema.Struct({
  messages: ForwardCompatibleArray(ThreadUserMessage),
});
export type ThreadUserMessages = typeof ThreadUserMessages.Type;

/**
 * Why a label line warns: `unreadable`, neither the pattern nor the finder model could read it;
 * `otherPick`, it asks a question asked through t3_question with another pick than its card's.
 */
export const ThreadDecisionUnreadLineKind = Schema.Literals(["unreadable", "otherPick"]);
export type ThreadDecisionUnreadLineKind = typeof ThreadDecisionUnreadLineKind.Type;

/**
 * A line of a reply that starts with a label, which no reading took as its question: the Tracker warns
 * of it, so a question is never silently missed.
 */
export const ThreadDecisionUnreadLine = Schema.Struct({
  /** The reply it is in. */
  messageId: MessageId,
  /** When the reply was written. */
  createdAt: IsoDateTime,
  /** Which line of the reply, from 1. */
  lineNumber: Schema.Int,
  label: ThreadDecisionLabel,
  /** The line as the reply has it, trimmed. */
  line: Schema.String,
  /** An older server only warned of unreadable lines. */
  kind: ThreadDecisionUnreadLineKind.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("unreadable" as const)),
  ),
});
export type ThreadDecisionUnreadLine = typeof ThreadDecisionUnreadLine.Type;

export const ThreadDecisionsSnapshot = Schema.Struct({
  threadId: ThreadId,
  /** Newest asking reply first; within one, those that block something first, then by label. */
  questions: ForwardCompatibleArray(ThreadDecisionQuestion),
  decidedWithoutAsking: ForwardCompatibleArray(ThreadDecidedWithoutAsking),
  openCount: Schema.Int,
  /** Open items oldest first, then resolved ones newest first. */
  parked: ForwardCompatibleArray(ThreadParkedItem),
  parkedOpenCount: Schema.Int,
  /** The artifacts the thread lists: every one the user has not hidden. */
  artifacts: ForwardCompatibleArray(ThreadArtifact),
  /** Every artifact of the thread not hidden, including those past the snapshot's limit. */
  artifactCount: Schema.Int,
  /** Artifacts the user hid from the list (threadDecisions.setArtifactHidden); empty from an older server. */
  hiddenArtifacts: ForwardCompatibleArray(ThreadArtifact).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  /** Every hidden artifact, including those past the snapshot's limit. */
  hiddenArtifactCount: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
  /**
   * The newest message a person typed that the message watermark has passed, so the judge (or the
   * rules) has read it; null before one. The composer holds questions back until it names the
   * message just sent (FORK.md, "Hidden while a send is judged").
   */
  lastTypedMessageRead: Schema.NullOr(MessageId).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /**
   * Open questions asked before the judge took over, while this thread's one-time read-back has not
   * run; 0 otherwise. The Tracker offers the read-back while it is above 0.
   */
  readBackCount: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
  /**
   * The thread's read-back while it runs, or how the last one ended, since the server started; null
   * when none ran. Every client sees it, so the button waits on each and the outcome reaches each.
   */
  readBack: Schema.NullOr(ThreadDecisionsReadBack).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
  /** Pinned messages in transcript order; empty from a server that predates pins. */
  pinned: ForwardCompatibleArray(ThreadPinnedMessage).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  /**
   * Label lines no reading took as their question, oldest first, less those whose question is closed;
   * empty from an older server.
   */
  unreadLines: ForwardCompatibleArray(ThreadDecisionUnreadLine).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
});
export type ThreadDecisionsSnapshot = typeof ThreadDecisionsSnapshot.Type;

/**
 * Dismiss's and Reopen's target: the question as the user saw it, so one asked again in the
 * meantime (a new `sourceMessageId`) is not the one acted on.
 */
export const ThreadDecisionQuestionInput = Schema.Struct({
  threadId: ThreadId,
  label: ThreadDecisionLabel,
  sourceMessageId: MessageId,
});
export type ThreadDecisionQuestionInput = typeof ThreadDecisionQuestionInput.Type;

/** Keep on a stale question: it reads as stale again only `THREAD_DECISION_STALE_AFTER_MS` from now. */
export const ThreadDecisionKeepInput = Schema.Struct({
  threadId: ThreadId,
  label: ThreadDecisionLabel,
});
export type ThreadDecisionKeepInput = typeof ThreadDecisionKeepInput.Type;

/** The Tracker's one-time read-back of a thread's messages from before the judge took over. */
export const ThreadDecisionsReadBackInput = Schema.Struct({ threadId: ThreadId });
export type ThreadDecisionsReadBackInput = typeof ThreadDecisionsReadBackInput.Type;

/** Run statuses that end a run. A completed turn is first persisted as `waiting` (RunExecutionService). */
export const ENDED_RUN_STATUSES: ReadonlySet<string> = new Set([
  "waiting",
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

/** Dismisses the warning of one unread label line (`ThreadDecisionUnreadLine`): it says nothing to the agent. */
export const ThreadDecisionUnreadLineInput = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  lineNumber: Schema.Int,
});
export type ThreadDecisionUnreadLineInput = typeof ThreadDecisionUnreadLineInput.Type;

/** Pins (`pinned: true`) or unpins one of the thread's messages; either is a no-op when already so. */
export const ThreadPinInput = Schema.Struct({
  threadId: ThreadId,
  messageId: MessageId,
  pinned: Schema.Boolean,
  /** Fork (Agent pins): `sent` names a send_to_user turn item; an older client sends none. */
  kind: ThreadPinKind.pipe(Schema.withDecodingDefaultKey(Effect.succeed("message" as const))),
});
export type ThreadPinInput = typeof ThreadPinInput.Type;

export const ThreadParkInput = Schema.Struct({
  threadId: ThreadId,
  items: Schema.Array(Schema.Struct({ kind: ThreadParkedKindWord, text: ThreadParkedText })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(100),
  ),
});
export type ThreadParkInput = typeof ThreadParkInput.Type;

export const ThreadParkedUpdateInput = Schema.Union([
  Schema.Struct({
    threadId: ThreadId,
    id: PositiveInt,
    action: Schema.Literal("edit"),
    text: ThreadParkedText,
  }),
  Schema.Struct({
    threadId: ThreadId,
    id: PositiveInt,
    action: Schema.Literal("move"),
    kind: ThreadParkedKindWord,
  }),
  Schema.Struct({
    threadId: ThreadId,
    id: PositiveInt,
    action: Schema.Literals(["done", "drop", "reopen"]),
  }),
]);
export type ThreadParkedUpdateInput = typeof ThreadParkedUpdateInput.Type;

const THREAD_ARTIFACT_TITLE_MAX_LENGTH = 200;

/** A claude.ai artifact link the user adds to the thread's Artifacts; the server reads the URL. */
export const ThreadArtifactLinkInput = Schema.Struct({
  threadId: ThreadId,
  url: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
  title: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(THREAD_ARTIFACT_TITLE_MAX_LENGTH)),
  ),
});
export type ThreadArtifactLinkInput = typeof ThreadArtifactLinkInput.Type;

export const ThreadArtifactUnlinkInput = Schema.Struct({
  threadId: ThreadId,
  /** The row's `id`. */
  id: TrimmedNonEmptyString,
});
export type ThreadArtifactUnlinkInput = typeof ThreadArtifactUnlinkInput.Type;

/** Hides a published or mentioned artifact from the thread's list, or shows a hidden one again. */
export const ThreadArtifactHiddenInput = Schema.Struct({
  threadId: ThreadId,
  /** The row's `id`. */
  id: TrimmedNonEmptyString,
  hidden: Schema.Boolean,
});
export type ThreadArtifactHiddenInput = typeof ThreadArtifactHiddenInput.Type;

export class ThreadDecisionsError extends Schema.TaggedError<ThreadDecisionsError>()(
  "ThreadDecisionsError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

/**
 * The `forkThreadRows` capability a fork environment advertises: the version of `ThreadHandoffRows` its
 * `t3_thread_import` reads. A move sends the rows only to a peer advertising this exact version.
 */
export const THREAD_HANDOFF_ROWS_VERSION = 1;

// Caps on what a move carries: the rows come from another machine, and the receiver writes them in one
// transaction under the thread's lock. Each is well past what a thread holds (the conversation itself
// travels capped at 2 000 messages); a source past one sends no rows, and the thread there reads its
// own history instead.
const HANDOFF_ROWS_PER_TABLE = 2_000;
const HandoffText = Schema.String.check(Schema.isMaxLength(20_000));
/** Ids, labels and URLs. */
const HandoffKey = Schema.String.check(Schema.isMaxLength(2_000));
/** The whole of `ThreadHandoffRows` as JSON, in UTF-8 bytes. */
const THREAD_HANDOFF_ROWS_MAX_BYTES = 2 * 1024 * 1024;

/** An agent's plain words; absent from a build before the catch-up page, and the version stays 1. */
const HandoffHeadline = Schema.NullOr(HandoffText).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed(null)),
);

const handoffTable = <S extends Schema.Top>(row: S) =>
  Schema.Array(row).check(Schema.isMaxLength(HANDOFF_ROWS_PER_TABLE));

// Exactly what the fork writes (`DateTime.formatIso`, `toISOString`), milliseconds always: every reader
// there compares times as text, and `…:00Z` sorts after `…:00.999Z`, `.5Z` after `.500Z`.
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const HandoffTime = Schema.String.check(
  Schema.makeFilter(
    (value: string) => ISO_INSTANT.test(value) && !Number.isNaN(Date.parse(value)),
    {
      expected: "an ISO 8601 UTC time",
    },
  ),
);

/**
 * A question's label as a move carries it, on a question, a revision or a finder line: the next label
 * there is one past the highest of them (`ask`), so one past 2^53 would set every later one.
 */
const HandoffLabel = Schema.String.check(Schema.isPattern(/^Q\d{1,6}$/));

/**
 * The id a moved thread's row keeps there for a message that did not travel: it names no message, so
 * nothing can show it in the chat, and the rows one message anchored stay one group.
 */
export const untravelledMessageId = (threadId: ThreadId, untravelled: number) =>
  `${threadId}:untravelled:${untravelled}`;
export const isUntravelledMessageId = (messageId: string) => /:untravelled:\d+$/.test(messageId);

/**
 * What a moved thread's row points at. A number is the index of a message in the import's `messages`.
 * `untravelled` is a message that did not travel (past the move's caps): one number per such message,
 * so the rows it anchored stay together there. A string is a `t3_question` call's id, never a message
 * (the receiver refuses one of another shape).
 */
export const ThreadHandoffRef = Schema.Union([
  NonNegativeInt,
  Schema.Struct({ untravelled: NonNegativeInt }),
  HandoffKey,
]);
export type ThreadHandoffRef = typeof ThreadHandoffRef.Type;

/**
 * A thread's Tracker rows as they travel with a move (`t3_thread_handoff`; FORK.md, "Tracker rows on a
 * handoff"). No run ids, parked ids or watermarks: the destination has none of those. The receiver
 * checks what this cannot: references against its history, Artifact links, the type names needed.
 */
export const ThreadHandoffRows = Schema.Struct({
  questions: handoffTable(
    Schema.Struct({
      /** Its number there is the label's: a carried one could set every later label (FORK.md). */
      label: HandoffLabel,
      text: HandoffText,
      /** The reply that asked it, or the `ask` call's id. */
      askedIn: ThreadHandoffRef,
      askedAt: HandoffTime,
      state: ThreadDecisionState,
      answerText: Schema.NullOr(HandoffText),
      /** Null also when the answering message did not travel; the answer's text stays. */
      answerMessage: Schema.NullOr(NonNegativeInt),
      resolvedAt: Schema.NullOr(HandoffTime),
      settledBy: Schema.NullOr(Schema.Literal("agent")),
      origin: ThreadDecisionOrigin,
      optionsJson: Schema.NullOr(HandoffText),
      pick: Schema.NullOr(HandoffText),
      reason: Schema.NullOr(HandoffText),
      context: Schema.NullOr(HandoffText),
      blocks: Schema.NullOr(HandoffText),
      oneWay: Schema.NullOr(Schema.Int),
      matchedOption: Schema.NullOr(HandoffText),
      /** Absent from a build before them; the version stays 1, so such a row reads as settled, never kept. */
      settledHow: Schema.NullOr(ThreadDecisionSettledHow).pipe(
        Schema.withDecodingDefaultKey(Effect.succeed(null)),
      ),
      keptAt: Schema.NullOr(HandoffTime).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
      headline: HandoffHeadline,
    }),
  ),
  revisions: handoffTable(
    Schema.Struct({
      label: HandoffLabel,
      revision: PositiveInt,
      /** The `ask` call's id. */
      askedIn: HandoffKey,
      askedAt: HandoffTime,
      text: HandoffText,
      optionsJson: Schema.NullOr(HandoffText),
      pick: HandoffText,
      reason: HandoffText,
      context: Schema.NullOr(HandoffText),
      blocks: Schema.NullOr(HandoffText),
      oneWay: Schema.Int,
      headline: HandoffHeadline,
    }),
  ),
  decided: handoffTable(
    Schema.Struct({
      /** The reply, or the `decided` call's id. */
      message: ThreadHandoffRef,
      ordinal: Schema.Int,
      text: HandoffText,
      createdAt: HandoffTime,
      origin: ThreadDecisionOrigin,
      headline: HandoffHeadline,
    }),
  ),
  finderLines: handoffTable(
    Schema.Struct({
      message: NonNegativeInt,
      lineNumber: Schema.Int,
      label: HandoffLabel,
      line: HandoffText,
      /** A `pending` line (its finder had not answered) lands `unread`: nothing there will answer it. */
      state: Schema.Literals(["pending", "unread", "found", "cleared", "dismissed"]),
      clearedBy: Schema.NullOr(ThreadHandoffRef),
    }),
  ),
  /** When the source's one-time read-back ran; null while it has not. */
  readBackAt: Schema.NullOr(HandoffTime),
  parked: handoffTable(
    Schema.Struct({
      kind: ThreadParkedKindWord,
      text: HandoffText,
      state: ThreadParkedState,
      parkedBy: Schema.Literals(["user", "agent"]),
      createdAt: HandoffTime,
      updatedAt: HandoffTime,
      resolvedAt: Schema.NullOr(HandoffTime),
    }),
  ),
  artifacts: handoffTable(
    Schema.Struct({
      linkId: HandoffKey,
      artifactId: Schema.NullOr(HandoffKey),
      url: HandoffKey,
      title: Schema.NullOr(HandoffText),
      description: Schema.NullOr(HandoffText),
      source: Schema.Literals(["tool", "mention", "manual"]),
      firstSeenAt: HandoffTime,
      updatedAt: HandoffTime,
      typeUrl: Schema.NullOr(HandoffKey),
      pageFormat: Schema.NullOr(HandoffKey),
      notFoundAt: Schema.NullOr(HandoffTime),
      /** Absent from a build that predates hiding; the version stays 1, so such a row shows there. */
      hiddenAt: Schema.NullOr(HandoffTime).pipe(
        Schema.withDecodingDefaultKey(Effect.succeed(null)),
      ),
    }),
  ),
  /** The names of the Artifact types those rows name, which the destination may not have learned. */
  artifactTypeNames: handoffTable(
    Schema.Struct({ typeUrl: HandoffKey, title: HandoffText, learnedAt: HandoffTime }),
  ),
  /** Message pins only: a `sent` pin's send_to_user item does not travel (imported history is text). */
  pins: handoffTable(
    Schema.Struct({
      message: NonNegativeInt,
      pinnedAt: HandoffTime,
      /** Fork (Agent pins): absent from an older build, whose pins are all the person's. */
      pinnedBy: ThreadPinnedBy.pipe(Schema.withDecodingDefaultKey(Effect.succeed("user" as const))),
    }),
  ),
}).check(
  Schema.makeFilter(
    (rows) =>
      new TextEncoder().encode(JSON.stringify(rows)).length <= THREAD_HANDOFF_ROWS_MAX_BYTES,
    { expected: `at most ${THREAD_HANDOFF_ROWS_MAX_BYTES} bytes of rows` },
  ),
);
export type ThreadHandoffRows = typeof ThreadHandoffRows.Type;
