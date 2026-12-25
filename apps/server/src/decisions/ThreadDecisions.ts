import { MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { ParkedContextRecord } from "@t3tools/contracts/composerContext";
import {
  OrchestrationV2ThreadHandoff,
  type OrchestrationV2ThreadMove,
} from "@t3tools/contracts/orchestrationV2";
import type { OrchestratorMcpImportedMessage } from "@t3tools/contracts/orchestratorMcp";
import {
  type ThreadArtifact,
  type ThreadArtifactLinkInput,
  type ThreadArtifactUnlinkInput,
  type ThreadArtifactHiddenInput,
  type ThreadDecisionKeepInput,
  type ThreadDecisionQuestion,
  type ThreadDecisionQuestionInput,
  type ThreadDecisionsReadBack,
  type ThreadDecisionsSnapshot,
  type ThreadParkedItem,
  type ThreadParkedKindWord,
  type ThreadParkedUpdateInput,
  type ThreadPinInput,
  type ThreadDecisionUnreadLine,
  type ThreadDecisionUnreadLineInput,
  type ThreadHandoffRows,
  type ThreadPinnedMessage,
  type ThreadPinnedBy,
  type ThreadPinKind,
  THREAD_DECISION_STALE_AFTER_MS,
  ThreadDecisionOption,
  ENDED_RUN_STATUSES,
  ThreadDecisionsError,
  THREAD_ARTIFACTS_LIMIT,
  THREAD_DECIDED_WITHOUT_ASKING_LIMIT,
  THREAD_PARKED_RESOLVED_LIMIT,
} from "@t3tools/contracts/threadDecisions";
import {
  collectComposerContextReferences,
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import {
  assistantCitationsToPlainText,
  splitsSurrogatePair,
} from "@t3tools/shared/assistantCitations";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { sentMessageFromToolItem } from "@t3tools/shared/toolOutput";
import { artifactLinksIn, parseArtifactLink } from "@t3tools/shared/sessionKit/artifacts";
import {
  answerPart,
  type Closing,
  askingLine,
  asksByPattern,
  closingFor,
  type FinderReading,
  finderReading,
  type JudgedQuestion,
  matchedOption,
  optionComparable,
  pickNamed,
  Q_LINE,
  readReplyDecisions,
  splitQuestion,
  unreadLabelLines,
  withdrawalCandidates,
} from "@t3tools/shared/sessionKit/decisions";
import {
  isPlaceholder,
  OLDER_KIND_WORD,
  PARK_KIND_OF_WORD,
  parkKind,
} from "@t3tools/shared/sessionKit/parks";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import { CORE_ARTIFACT_TYPE_NAMES, readArtifactCall } from "./artifactCalls.ts";
import * as DecisionJudge from "./DecisionJudge.ts";
import { type HandoffClock, readHandoffRows, writeHandoffRows } from "./handoffRows.ts";
import { sweepDeletedThreads } from "./sweepDeletedThreads.ts";
import {
  askedParts,
  askedText,
  askProblem,
  decidedProblem,
  type ToolAskQuestion,
  trimmedAsk,
} from "./toolAsks.ts";

// Fork-only. Questions are derived from projected messages; only resolutions are irreplaceable.

// The line the Tracker's Veto adds for a choice made without asking (`decisionMessages.veto`).
const VETO_PREFIX = "Veto: ";
const VETO_LINE = /^\s*Veto: /m;

// The full answer stays in the database; the snapshot carries a preview of the question's own part.
const ANSWER_TEXT_LIMIT = 300;

const preview = (text: string) =>
  text.length > ANSWER_TEXT_LIMIT ? `${text.slice(0, ANSWER_TEXT_LIMIT - 1)}…` : text;

/** A question's own part of the message that answered it (answerPart), cut to a preview. */
const answerPreview = (message: string, label: string) => preview(answerPart(message, label));

/**
 * When an open question reads as stale: N past its current wording's asking (`asked_at`, which a re-ask
 * moves to its newest revision) or past Keep, whichever is later.
 */
const staleAfter = (askedAt: string, keptAt: string | null) =>
  DateTime.formatIso(
    DateTime.add(DateTime.makeUnsafe(keptAt !== null && keptAt > askedAt ? keptAt : askedAt), {
      milliseconds: THREAD_DECISION_STALE_AFTER_MS,
    }),
  );

/**
 * A closed question's answer as its agent reads it: a message's answer is the whole message, so its own part;
 * settled by the agent, the quoted words or the drop's reason as given.
 */
const answerForAgent = (row: {
  readonly label: string;
  readonly answerText: string | null;
  readonly settledBy: string | null;
}) =>
  row.answerText === null
    ? null
    : row.settledBy === "agent"
      ? row.answerText
      : answerPreview(row.answerText, row.label);

// A pinned message's row in the Tracker shows its first line, cut to this; the message is in the thread.
const PINNED_LINE_LIMIT = 200;

// A markdown code fence's own line (```ts, ~~~): it renders as no text.
const FENCE_LINE = /^(`{3,}|~{3,})[^`]*$/;

/**
 * A message's first line with text, read as the timeline's minimap reads a message
 * (`resolveTimelineMinimapPreview`): context chips as their labels, then a quote of the agent as its
 * quoted text (before any cut, which would leave half a citation link). The client shows the line's
 * markdown as plain text with raw HTML as written (`markdownPlainText` with `escapeHtml`).
 */
const firstLineOf = (text: string) => {
  const shown = isAttachmentOnlyBootstrapPrompt(text)
    ? ""
    : assistantCitationsToPlainText(
        replaceComposerContextReferences(text, (reference) => reference.label),
      );
  const line =
    shown
      .split("\n")
      .map((candidate) => candidate.trim())
      .find((candidate) => candidate !== "" && !FENCE_LINE.test(candidate)) ?? "";
  if (line.length <= PINNED_LINE_LIMIT) return line;
  const end = PINNED_LINE_LIMIT - (splitsSurrogatePair(line, PINNED_LINE_LIMIT - 1) ? 2 : 1);
  return `${line.slice(0, end)}…`;
};

interface MessageRow {
  readonly messageId: string;
  readonly role: string;
  readonly createdAt: string;
  readonly runId: string | null;
  readonly runStatus: string | null;
  /** The run's place in its thread (`orchestration_v2_projection_runs.ordinal`); null without a run. */
  readonly runOrdinal: number | null;
  /** 1 when its run ended before it started (`neverStarted`), so the agent never received the message. */
  readonly neverStarted: number | null;
  readonly streaming: number;
  readonly text: string | null;
  readonly userAuthored: number;
  /**
   * 1 when sent at or after the judge took over (fork migration 005); else the rules alone read it, and
   * no reply's label lines go to the finder.
   */
  readonly judged: number | null;
}

interface QuestionRow {
  readonly label: string;
  readonly text: string;
  readonly sourceMessageId: string;
  readonly askedAt: string;
  readonly state: ThreadDecisionQuestion["state"];
  readonly answerText: string | null;
  readonly answerMessageId: string | null;
  readonly resolvedAt: string | null;
  /** 'agent' when t3_question settled it (fork migration 008); NULL otherwise. */
  readonly settledBy: string | null;
  /** Beside settled_by 'agent': 'replaced' or 'withdrawn' (fork migration 014); NULL otherwise. */
  readonly settledHow: ThreadDecisionQuestion["settledHow"];
  /** When the owner pressed Keep on it while stale (fork migration 014). */
  readonly keptAt: string | null;
  /** The columns fork migration 011 added: a tool-asked question's parts, NULL on a reply's. */
  readonly origin: "reply" | "tool";
  readonly optionsJson: string | null;
  readonly pick: string | null;
  readonly reason: string | null;
  readonly context: string | null;
  readonly blocks: string | null;
  readonly oneWay: number | null;
  readonly matchedOption: string | null;
  /** The run whose `ask` asked its current wording (`askingRun`); NULL for a reply's. */
  readonly askedInRun: string | null;
  /** That run's reply (`askingReply`); NULL until it has one to show. */
  readonly askedInRunReply: string | null;
}

/** A question a reply withdraws, with the asking it was read in and the reply's sentence saying so. */
interface ReadWithdrawal {
  readonly label: string;
  readonly askedIn: string;
  readonly sentence: string;
}

/** A message's closing as applied: each question it closes, with the asking it was read in. */
interface ReadClosing {
  readonly answered: ReadonlyArray<{ readonly label: string; readonly askedIn: string }>;
  readonly dropped: ReadonlyArray<{ readonly label: string; readonly askedIn: string }>;
}

// A tool-asked question's options as stored (fork migration 011); the server wrote them, from a checked ask.
const decodeOptions = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ThreadDecisionOption)),
);
const optionsOf = (json: string | null) =>
  json === null ? null : Option.getOrNull(decodeOptions(json));
const encodeOptions = Schema.encodeSync(Schema.fromJsonString(Schema.Array(ThreadDecisionOption)));

// The id of one `ask` or `decided` call: what its rows name as the reply that asked them (`askedIn`). Not a
// message id: the call has none, and `origin` tells such rows apart.
const newCallId = () => `ask-${SecureRandom.uuidV4Unsafe()}`;

// From the line's text, not its label's origin: `ask` numbers outside the thread's lock, so a line no reading
// took can land under a label it took meanwhile (FORK.md, "Asked through t3_question"). A tool label's shaped
// line is held to applyRows' check (`pickNamed`): with a pick it names another than the card's; with none it
// is an echo the old rule stored (Q118), shown no more.
const unreadLineKind = (
  origin: "reply" | "tool" | null,
  line: string,
): ThreadDecisionUnreadLine["kind"] | undefined =>
  origin !== "tool" || !asksByPattern(line)
    ? "unreadable"
    : pickNamed(line) === undefined
      ? undefined
      : "otherPick";

const ARTIFACT_TITLE_LIMIT = 200;
const ARTIFACT_DESCRIPTION_LIMIT = 1000;

// A Claude Artifact call's turn item is provider data: any field may be missing or of another type.
const decodeArtifactItem = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      status: Schema.optional(Schema.Unknown),
      input: Schema.optional(Schema.Unknown),
      output: Schema.optional(Schema.Unknown),
    }),
  ),
);

interface ArtifactItemRow {
  readonly itemId: string;
  readonly updatedAt: string;
  /** Only for Claude's Artifact calls; null for every other tool item. */
  readonly payload: string | null;
  /** Fork (Agent pins): only for a finished tool call whose input has `pin`; null for every other. */
  readonly pinPayload: string | null;
}

// Fork (Agent pins). A tool item's name, input and output as stored: provider data, so any may be missing.
const decodeToolItem = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      toolName: Schema.optional(Schema.Unknown),
      input: Schema.optional(Schema.Unknown),
      output: Schema.optional(Schema.Unknown),
    }),
  ),
);

/** What a stored send_to_user item showed the user, and whether its call asked to pin it. */
const sentItemOf = (payload: string) => {
  const item = Option.getOrUndefined(decodeToolItem(payload));
  const text =
    item === undefined
      ? undefined
      : sentMessageFromToolItem({
          toolName: typeof item.toolName === "string" ? item.toolName : null,
          output: item.output,
        });
  return text === undefined
    ? undefined
    : { text, pin: Predicate.isObject(item?.input) && item.input.pin === true };
};

interface ArtifactRow {
  readonly id: string;
  readonly url: string;
  readonly title: string | null;
  readonly description: string | null;
  readonly mentionedOnly: number;
  readonly linkedByUser: number;
  readonly updatedAt: string;
  readonly typeUrl: string | null;
  readonly typeName: string | null;
  readonly pageFormat: string | null;
  readonly notFoundAt: string | null;
}

/** A row's type: a learned name first, then a core type's, else none (the panel says "Typed artifact"). */
const artifactType = (row: ArtifactRow): ThreadArtifact["type"] => {
  if (row.typeUrl !== null) {
    return {
      kind: "typed",
      url: row.typeUrl,
      name: row.typeName ?? CORE_ARTIFACT_TYPE_NAMES.get(row.typeUrl) ?? null,
    };
  }
  return row.pageFormat === "html" || row.pageFormat === "markdown"
    ? { kind: "page", format: row.pageFormat }
    : null;
};

const toThreadArtifact = (row: ArtifactRow): ThreadArtifact => ({
  id: row.id,
  url: row.url,
  title: row.title,
  description: row.description,
  mentionedOnly: row.mentionedOnly === 1,
  updatedAt: row.updatedAt,
  linkedByUser: row.linkedByUser === 1,
  type: artifactType(row),
  notFoundAt: row.notFoundAt,
});

export const NOT_AN_ARTIFACT_LINK =
  "Not a claude.ai artifact link. Paste one like https://claude.ai/artifact/… or https://claude.ai/code/artifact/….";

// An answered AskUserQuestion card (a `user_input_request` turn item) is provider data: its questions
// in the card's order, and answers keyed by question id, or by the question's text in older cards.
const decodeCard = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      questions: Schema.Array(Schema.Struct({ id: Schema.String, question: Schema.String })),
      questionAnswer: Schema.Struct({ answers: Schema.Record(Schema.String, Schema.Unknown) }),
    }),
  ),
);

/** One card question's selections as reply text: a string or an array of strings, else unusable. */
const cardSelections = (answer: unknown): string | null => {
  const chosen: ReadonlyArray<unknown> = Array.isArray(answer) ? answer : [answer];
  if (!chosen.every((value): value is string => typeof value === "string")) return null;
  const text = chosen
    .map((value) => value.trim())
    .filter((value) => value !== "")
    .join(", ");
  return text === "" ? null : text;
};

/**
 * What a card answers, as the reply a person would type, by the label its question text starts with
 * (session-kit's Q_LINE, as the terminal reads it). A label asked in parts ("Q28 (1 of 3)") gathers
 * them in the card's order; one missing or unusable part leaves the label unanswered.
 */
const cardReplies = (
  questions: ReadonlyArray<{ readonly id: string; readonly question: string }>,
  answers: Readonly<Record<string, unknown>>,
): ReadonlyMap<string, string> => {
  const parts = new Map<string, Array<string | null>>();
  for (const question of questions) {
    const label = Q_LINE.exec(question.question)?.[1];
    if (label === undefined) continue;
    const answer = answers[question.id] ?? answers[question.question];
    parts.set(label, [...(parts.get(label) ?? []), cardSelections(answer)]);
  }
  const replies = new Map<string, string>();
  for (const [label, selections] of parts) {
    if (selections.every((part) => part !== null)) {
      replies.set(label, `${label}: ${selections.join("; ")}`);
    }
  }
  return replies;
};

// A user message as the parked pass reads it: its text and the context records riding on it. Records are
// provider-shaped data any build may have written, so each is decoded alone and an odd one is skipped.
const decodeSentMessage = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      text: Schema.String,
      context: Schema.optional(Schema.Struct({ records: Schema.Array(Schema.Unknown) })),
    }),
  ),
);
const decodeParkedRecord = Schema.decodeUnknownOption(ParkedContextRecord);

// A thread's stored move, as upstream's orchestrator writes it on the thread's payload.
const decodeHandoff = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2ThreadHandoff),
);

/**
 * The parked items a message of `threadId` carries: its parked chips' records that its text also
 * references, as `projectComposerContextForProvider` sends them, and that name this thread. A record
 * whose chip was deleted from the text before the send never reached the agent; one naming another
 * thread (a chip pasted across threads or machines, where the same id is another item) marks nothing.
 */
const parkedItemsCarried = (threadId: ThreadId, payload: string): ReadonlyArray<number> => {
  const message = Option.getOrUndefined(decodeSentMessage(payload));
  if (message?.context === undefined) return [];
  const referenced = new Set(
    collectComposerContextReferences(message.text).map((reference) => reference.contextId),
  );
  return message.context.records.flatMap((candidate) => {
    const record = Option.getOrUndefined(decodeParkedRecord(candidate));
    return record !== undefined &&
      record.payload.threadId === threadId &&
      referenced.has(record.contextId)
      ? [record.payload.itemId]
      : [];
  });
};

export interface ThreadParkRequest {
  readonly threadId: ThreadId;
  readonly items: ReadonlyArray<{ readonly kind: ThreadParkedKindWord; readonly text: string }>;
  readonly parkedBy: ThreadParkedItem["parkedBy"];
}

export const PLACEHOLDER_PARK_MESSAGE =
  "not parked: the text is empty or a placeholder. Park only what the user asked to set aside, or a real follow-up.";

/** A side chat never holds parks; in its pane, the Parked tab shown is its parent's. */
export const SIDE_CHAT_PARK_MESSAGE =
  "not parked: a side chat has no Parked tab; park it in the main thread.";

/** Nor does a thread another agent drives (`isDelegatedAppThread`): a subagent or a delegated task. */
export const SUBAGENT_PARK_MESSAGE =
  "not parked: a subagent has no Parked tab; park it in the main thread.";

/**
 * Nor does a workflow run's agent step (MAIN-114): its thread is read through the run. For the
 * step's agent calling t3_park; the composer's refusal (composerParkDecision) is for the owner.
 */
export const WORKFLOW_STEP_PARK_MESSAGE =
  "not parked: a workflow step's thread has no Parked tab; put follow-ups in the step's result.";

/**
 * Nor a thread moving or moved to a linked environment (Q101): it would stay on a hidden copy. Names
 * where it went by what upstream stores on the source (the link's label, the continuation's id) and
 * the source's title, which the continuation was imported with.
 */
export const movedParkMessage = (move: OrchestrationV2ThreadMove, title: string) => {
  // The link's label is a free string; an empty one would read "moving to ;".
  const machine = move.label.trim() === "" ? "another machine" : move.label;
  return move.state === "departing"
    ? `not parked: this thread is moving to ${machine}; once the move is done, park it in the thread there.`
    : `not parked: this thread moved to ${machine}, where it continues as "${title}" (thread ${move.threadId}); park it there.`;
};

const RESOLVED_PARKED_STATE = { done: "done", drop: "dropped" } as const;

/**
 * Why t3_question refuses a thread: the same threads `park` refuses (`threadRole`), since only the
 * main thread's agent speaks for the owner there (MAIN-127).
 */
export const QUESTION_REFUSAL = {
  sideChat:
    "not settled: a side chat's agent does not settle questions; the main thread's agent does.",
  subagent:
    "not settled: a subagent does not settle the user's questions; say in your report what you would settle, and why.",
  workflowStep:
    "not settled: a workflow step does not settle the user's questions; put it in the step's result.",
} as const;

/** One of the caller thread's questions as t3_question lists it. */
export interface AgentQuestion {
  readonly label: string;
  readonly text: string;
  readonly state: ThreadDecisionQuestion["state"];
  /**
   * The reply that asked it, or the `ask` call: what `answer` and `drop` name it by, so a re-ask since
   * is refused.
   */
  readonly askedIn: string;
  readonly askedAt: string;
  readonly origin: ThreadDecisionQuestion["origin"];
  /** What a tool-asked question offered; null for a reply's. */
  readonly options: ReadonlyArray<ThreadDecisionOption> | null;
  /** "" for a reply's question asked without one. */
  readonly pick: string;
  /** The owner's part of the message that answered it, the agent's quoted words, or its drop reason. */
  readonly answer: string | null;
  /** The message that answered it, or that the agent cited; null while open, and for a card or a drop. */
  readonly answerMessageId: string | null;
  /**
   * While open, the user's newest messages typed since it was asked that reached the agent (newest first,
   * at most TYPED_SINCE_LIMIT): what `answer` can cite as `source`. Empty once closed.
   */
  readonly typedSince: ReadonlyArray<string>;
  /** The option the answer chose, when it reads as one. */
  readonly matchedOption: string | null;
  /** Who closed it: the owner (a message, a card, Dismiss) or this thread's agent; null while open. */
  readonly answeredBy: "user" | "agent" | null;
  /** Each `ask` of a tool-asked label, oldest first; empty for a reply's. */
  readonly revisions: ReadonlyArray<{
    readonly askedIn: string;
    readonly askedAt: string;
    readonly text: string;
  }>;
}

/** An agent's `ask` of its own thread's questions; a `label` re-asks one it asked through `ask`. */
export interface ThreadQuestionAsk {
  readonly threadId: ThreadId;
  readonly questions: ReadonlyArray<ToolAskQuestion>;
}

/** What `ask` returns per question: its label, the call it is now asked in, and its state after. */
export interface AskedQuestion {
  readonly label: string;
  readonly askedIn: string;
  readonly state: ThreadDecisionQuestion["state"];
  /** The answer that keeps a re-ask closed (`answerForAgent`); null when it is open. */
  readonly answer: string | null;
  /** The labels its `replaces` closed; none when the re-ask stayed closed. */
  readonly replaced: ReadonlyArray<string>;
}

/** Whether `text` says `words`, ignoring case and how whitespace runs: an answer must quote the owner. */
const quotes = (text: string, words: string) => {
  const flat = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  return flat(text).includes(flat(words));
};

/** t3_question lists at most this many closed questions, newest first, after every open one. */
const AGENT_QUESTIONS_CLOSED_LIMIT = 50;

/** An open question lists at most this many of the user's messages since it was asked (`typedSince`). */
const TYPED_SINCE_LIMIT = 3;

/**
 * An agent settling one of its own thread's open questions, as t3_question lists it (`label` and
 * `askedIn`). `answer`: the user's words, said in their message `source`; without one, their newest
 * message since the question was asked. `drop`: moot or replaced.
 */
export type ThreadQuestionSettlement = {
  readonly threadId: ThreadId;
  readonly label: string;
  readonly askedIn: string;
} & (
  | {
      readonly action: "answer";
      readonly words: string;
      readonly source?: string | undefined;
    }
  | { readonly action: "drop"; readonly reason: string }
);

/**
 * What `settle` says of a question closed before the call, the parser's or Dismiss's closing included: who
 * closed it, from which message, and the answer or reason, so the agent reads the answer instead of retrying.
 */
const alreadyClosed = (row: {
  readonly label: string;
  readonly state: string;
  readonly answerText: string | null;
  readonly answerMessageId: string | null;
  readonly settledBy: string | null;
}) => {
  const by =
    row.settledBy === "agent"
      ? row.answerMessageId === null
        ? "you"
        : `you, citing the user's message ${row.answerMessageId}`
      : row.answerMessageId === null
        ? "the user"
        : `the user's message ${row.answerMessageId}`;
  const answer = answerForAgent(row);
  return `${row.label} is already ${row.state} by ${by}${answer === null ? "" : `: "${answer}"`}. Nothing to settle.`;
};

export class ThreadDecisions extends Context.Service<
  ThreadDecisions,
  {
    /**
     * Reads the thread's messages, answered question cards and Artifact tool calls after their
     * watermarks, and which parked items its messages carried; true when a row changed.
     */
    readonly sync: (threadId: ThreadId) => Effect.Effect<boolean, ThreadDecisionsError>;
    readonly snapshot: (
      threadId: ThreadId,
    ) => Effect.Effect<ThreadDecisionsSnapshot, ThreadDecisionsError>;
    readonly subscribe: (
      threadId: ThreadId,
    ) => Stream.Stream<ThreadDecisionsSnapshot, ThreadDecisionsError>;
    /**
     * Every thread whose rows changed, as they change (FORK.md, "Phone alerts"). The hub slides at
     * 256 and is not kept across a restart, so a reader also looks again at its own moments.
     */
    readonly changed: Stream.Stream<ThreadId>;
    readonly reopen: (
      input: ThreadDecisionQuestionInput,
    ) => Effect.Effect<void, ThreadDecisionsError>;
    /** Closes an open question as `dismissed`; nothing reaches the agent. */
    readonly dismiss: (
      input: ThreadDecisionQuestionInput,
    ) => Effect.Effect<void, ThreadDecisionsError>;
    /** Keep on a stale open question: it reads as stale again N from now; nothing reaches the agent. */
    readonly keepQuestion: (
      input: ThreadDecisionKeepInput,
    ) => Effect.Effect<void, ThreadDecisionsError>;
    /** The thread's questions for its agent (t3_question's `list`): open first, in asking order. */
    readonly agentQuestions: (
      threadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<AgentQuestion>, ThreadDecisionsError>;
    /**
     * Closes an open question as its agent settled it (t3_question's `answer` and `drop`); says so, or how
     * it was already closed.
     */
    readonly settle: (
      input: ThreadQuestionSettlement,
    ) => Effect.Effect<string, ThreadDecisionsError>;
    /**
     * Records questions its agent asks through t3_question's `ask`, at once, with the next labels; a
     * `label` re-asks one it asked so before, as a new revision, reopening it if closed.
     */
    readonly ask: (
      input: ThreadQuestionAsk,
    ) => Effect.Effect<ReadonlyArray<AskedQuestion>, ThreadDecisionsError>;
    /** Records choices its agent made without asking (t3_question's `decided`); each gets a Veto. */
    readonly decided: (input: {
      readonly threadId: ThreadId;
      readonly items: ReadonlyArray<string>;
    }) => Effect.Effect<void, ThreadDecisionsError>;
    /**
     * Starts the one-time judging of the thread's messages from before the judge took over, in the
     * service's scope; refused while one runs, once one succeeded, or with nothing to read. The fiber
     * ends with its outcome, which the snapshot's `readBack` also carries.
     */
    readonly readBack: (
      threadId: ThreadId,
    ) => Effect.Effect<Fiber.Fiber<ThreadDecisionsReadBack>, ThreadDecisionsError>;
    /** Parks every item or none. */
    readonly park: (input: ThreadParkRequest) => Effect.Effect<void, ThreadDecisionsError>;
    readonly updateParked: (
      input: ThreadParkedUpdateInput,
    ) => Effect.Effect<void, ThreadDecisionsError>;
    /** Adds an artifact by its link; one the thread already lists keeps its row. */
    readonly linkArtifact: (
      input: ThreadArtifactLinkInput,
    ) => Effect.Effect<void, ThreadDecisionsError>;
    /** Removes an artifact the user linked; other rows come from the thread itself. */
    readonly unlinkArtifact: (
      input: ThreadArtifactUnlinkInput,
    ) => Effect.Effect<void, ThreadDecisionsError>;
    /** Hides a published or mentioned artifact from the thread's list, or shows any hidden one again. */
    readonly setArtifactHidden: (
      input: ThreadArtifactHiddenInput,
    ) => Effect.Effect<void, ThreadDecisionsError>;
    /**
     * Pins or unpins one of the thread's messages (MAIN-144); pinning one already pinned, or unpinning
     * one that is not, changes nothing. Refuses a message not in this thread's transcript.
     */
    readonly setPinned: (
      input: Omit<ThreadPinInput, "kind"> & { readonly kind?: ThreadPinKind },
    ) => Effect.Effect<void, ThreadDecisionsError>;
    /**
     * An agent's pin (t3_message_pin): `itemId` names a turn item, a user message, an agent reply or a
     * send_to_user message, which is pinned as the agent's. Returns the id the pin names; there is no unpin.
     */
    readonly agentPin: (input: {
      readonly threadId: ThreadId;
      readonly itemId: string;
    }) => Effect.Effect<{ readonly messageId: MessageId }, ThreadDecisionsError>;
    /** Hides an unread label line's warning (`dismissed`); nothing reaches the agent. */
    readonly dismissUnreadLine: (
      input: ThreadDecisionUnreadLineInput,
    ) => Effect.Effect<void, ThreadDecisionsError>;
    /**
     * The rows to send with a move whose import carries `messageIds`, in that order (FORK.md,
     * "Tracker rows on a handoff"), read after a sync; undefined when that sync did not finish or they
     * cannot be read, and the thread moves without.
     */
    readonly handoffRows: (
      threadId: ThreadId,
      messageIds: ReadonlyArray<MessageId>,
    ) => Effect.Effect<ThreadHandoffRows | undefined>;
    /**
     * Gives a thread an import made the rows its move carried (another machine's, checked here), timed
     * by the `clock` that timed its history, in place of any a sync read there; once, however often
     * the import is sent, and never over rows of its own. A failure leaves it the rows a sync reads.
     */
    readonly receiveHandoffRows: (
      threadId: ThreadId,
      rows: unknown,
      clock: HandoffClock,
      sent: ReadonlyArray<Pick<OrchestratorMcpImportedMessage, "role" | "text">>,
    ) => Effect.Effect<void>;
  }
>()("t3/decisions/ThreadDecisions") {}

export const layer = Layer.effect(
  ThreadDecisions,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const scope = yield* Effect.scope;
    const judge = yield* DecisionJudge.DecisionJudge;
    const locks = yield* KeyedLock.make<ThreadId>();
    // Subscribers re-read their thread on a signal, so a slow one only needs recent thread ids.
    const changes = yield* PubSub.sliding<ThreadId>(256);
    const fail = (message: string) => (cause: unknown) =>
      new ThreadDecisionsError({ message, cause });
    // Each thread's read-back while it runs, and how its last one ended, since the server started.
    // `reopened`: what the owner reopened while it ran, which it then leaves open (`readBack`).
    const readBacks = new Map<
      ThreadId,
      { progress: ThreadDecisionsReadBack; readonly reopened: Set<string> }
    >();

    yield* sweepDeletedThreads;

    // Fork migration 005 writes the one row; without it no message counts as judged.
    const cutoff = yield* sql`SELECT 1 FROM fork_decision_judge_cutoff`;
    if (cutoff.length === 0) {
      yield* Effect.logWarning(
        "Decision judge cutoff is missing, so the rules alone close questions",
      );
    }

    // Upstream's user-authored test (ProjectionStore), plus the payloads that mark automation, over a
    // messages row named `message`.
    const userAuthored = () => sql`(
      json_extract(message.payload_json, '$.createdBy') = 'user'
      AND json_type(message.payload_json, '$.idleCompaction') IS NULL
      AND json_type(message.payload_json, '$.senderThreadId') IS NULL
      AND json_type(message.payload_json, '$.scheduledTaskId') IS NULL
      AND json_type(message.payload_json, '$.linkedSender') IS NULL
      AND json_type(message.payload_json, '$.delegatedCompletion') IS NULL
      AND json_type(message.payload_json, '$.notification') IS NULL
    )`;

    // A runs row named `run` that ended before it started: a queued run cancelled, or one that failed to start
    // (the Orchestrator's failQueuedRunStart marks it `failed`). The agent never received its messages. NULL
    // without a run.
    const neverStarted = () => sql`(
      run.status IN ('cancelled', 'failed') AND json_extract(run.payload_json, '$.startedAt') IS NULL
    )`;

    // A messages row whose run, a runs row named `run`, has begun (a steer joins one that has), or that has
    // no run: the agent has it. A send still queued is not, and the owner may yet cancel it, or anyone edit
    // it through t3_queue.
    const runStarted = () => sql`(
      run.run_id IS NULL OR json_extract(run.payload_json, '$.startedAt') IS NOT NULL
    )`;

    // True for a messages or turn-items row (its run joined as `run`, NULL without one) that no rewind took
    // out of the transcript. A rewind keeps the rows and marks the runs after the edited message
    // `rolled_back` (CheckpointRollbackService); upstream's timeline hides them
    // (createOrchestrationV2TurnItemVisibility), and the Tracker reads the same transcript.
    const inTranscript = () => sql`(run.status IS NOT 'rolled_back')`;

    // A messages row (its run joined as `run`) a person typed that reached the agent: what t3_question's
    // `answer` may cite (MAIN-127). A send still queued is not one: the owner can cancel it, t3_queue edit it.
    const typedToAgent = () => sql`(
      message.role = 'user' AND ${userAuthored()} AND ${runStarted()} AND ${inTranscript()}
    )`;

    // The run whose t3_question `ask` asked a question's current wording (its revision of that `askedIn`),
    // for the fork_thread_decision_questions row in scope; NULL for a reply's question, or an ask from no run.
    // One run's calls are one asking, as one reply's questions are: "go with your picks" and the composer's
    // card take them together.
    const askingRun = () => sql`(
      SELECT revision.run_id FROM fork_thread_decision_question_revisions AS revision
      WHERE revision.thread_id = fork_thread_decision_questions.thread_id
        AND revision.label = fork_thread_decision_questions.label
        AND revision.asked_in = fork_thread_decision_questions.source_message_id
    )`;

    // The reply of the row's asking run (askingRun) in scope: the run's last assistant message, as
    // syncMessages' replyByRun reads a run's reply, once the run has ended and that message is done; NULL
    // while the run goes on, once a rewind took it, and without an asking run. The Tracker's Show jumps
    // to it: the reply the owner read when the questions arrived.
    const askingReply = () => sql`(
      SELECT CASE WHEN message.streaming = 0 THEN message.message_id END
      FROM orchestration_v2_projection_messages AS message
      JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
      WHERE message.thread_id = fork_thread_decision_questions.thread_id
        AND message.run_id = ${askingRun()} AND message.role = 'assistant'
        AND run.status IN ${sql.in([...ENDED_RUN_STATUSES])} AND ${inTranscript()}
      ORDER BY message.created_at DESC, message.message_id DESC
      LIMIT 1
    )`;

    // A messages row (its run joined as `run`) that reached, or waits to reach, the agent: its run did not
    // end before it started, and no rewind took it out. Not runStarted: a send still queued counts here.
    const reached = () => sql`(${neverStarted()} IS NOT 1 AND ${inTranscript()})`;

    // The ids of the thread's messages a rewind took out of the transcript: through its rewound runs (by the
    // runs' thread index), then their messages (by run).
    const rewoundMessages = (threadId: ThreadId) => sql`
      SELECT message.message_id
      FROM orchestration_v2_projection_runs AS run
      JOIN orchestration_v2_projection_messages AS message ON message.run_id = run.run_id
      WHERE run.thread_id = ${threadId} AND NOT ${inTranscript()}
    `;

    // Whether a thread is a main thread, and if not, what it is. `delegated` is isDelegatedAppThread in
    // SQL: a JSON null delegatedFrom reads as NULL too. Held to the contracts' parkRefusal by "refuses to
    // park exactly the threads parkRefusal refuses"; park and t3_question both refuse by it.
    const threadRole = Effect.fn("ThreadDecisions.threadRole")(function* (threadId: ThreadId) {
      const [thread] = yield* sql<{
        readonly side_chat: number | null;
        readonly delegated: number;
        readonly workflow_step: number | null;
      }>`
        SELECT json_extract(payload_json, '$.lineage.sideChat') AS side_chat,
          (json_extract(payload_json, '$.lineage.relationshipToParent') IS 'subagent'
            OR json_extract(payload_json, '$.delegatedFrom') IS NOT NULL) AS delegated,
          json_extract(payload_json, '$.lineage.workflowStep') AS workflow_step
        FROM orchestration_v2_projection_threads
        WHERE thread_id = ${threadId} AND deleted_at IS NULL
      `;
      if (thread === undefined) return "missing" as const;
      if (thread.side_chat === 1) return "sideChat" as const;
      if (thread.delegated === 1) return "subagent" as const;
      if (thread.workflow_step === 1) return "workflowStep" as const;
      return "main" as const;
    });

    // A main thread's move under way or made, which refuses a park (the contracts' parkRefusal, held to
    // it by the same test as threadRole). A stored handoff that does not decode reads as none: upstream
    // writes it through its schema, and refusing on one would leave a thread that never parks.
    const threadMove = Effect.fn("ThreadDecisions.threadMove")(function* (threadId: ThreadId) {
      const [thread] = yield* sql<{ readonly title: string; readonly handoff: string | null }>`
        SELECT title, json_extract(payload_json, '$.handoff') AS handoff
        FROM orchestration_v2_projection_threads
        WHERE thread_id = ${threadId}
      `;
      if (thread?.handoff == null) return null;
      const handoff = Option.getOrNull(decodeHandoff(thread.handoff));
      return handoff?.state === "departing" || handoff?.state === "departed"
        ? { move: handoff, title: thread.title }
        : null;
    });

    // The option each answered tool-asked question's answer chose (fork migration 011's `matched_option`), for
    // rows not yet matched. Inside the caller's transaction, after its closings. Ceiling: an answer that chose
    // no option is read again on every closing in its thread; a thread holds few such rows.
    const matchOptions = Effect.fn("ThreadDecisions.matchOptions")(function* (threadId: ThreadId) {
      const rows = yield* sql<{
        readonly label: string;
        readonly answerText: string;
        readonly optionsJson: string;
        readonly pick: string;
      }>`
        SELECT label, answer_text AS "answerText", options_json AS "optionsJson", pick
        FROM fork_thread_decision_questions
        WHERE thread_id = ${threadId} AND origin = 'tool' AND state = 'answered'
          AND options_json IS NOT NULL AND answer_text IS NOT NULL AND matched_option IS NULL
      `;
      for (const row of rows) {
        const options = optionsOf(row.optionsJson);
        const matched =
          options === null ? null : matchedOption(row.answerText, row.label, options, row.pick);
        if (matched === null) continue;
        yield* sql`
          UPDATE fork_thread_decision_questions SET matched_option = ${matched}
          WHERE thread_id = ${threadId} AND label = ${row.label}
        `;
      }
    });

    // Closes, as one message's closing, the open questions it names, each only while still asked as it was
    // read (`askedIn`): `ask` re-asks outside the thread's lock, so during a judge call, and the answer was
    // given to the wording read. A question asked again since stays open for the next sync. Inside the
    // caller's transaction.
    const applyClosing = Effect.fn("ThreadDecisions.applyClosing")(function* (
      threadId: ThreadId,
      row: Pick<MessageRow, "messageId" | "createdAt"> & { readonly text: string },
      closing: ReadClosing,
    ) {
      let closed = 0;
      for (const [state, questions] of [
        ["answered", closing.answered],
        ["dropped", closing.dropped],
      ] as const) {
        for (const question of questions) {
          const rows = yield* sql`
            UPDATE fork_thread_decision_questions
            SET state = ${state}, answer_text = ${row.text},
              answer_message_id = ${row.messageId}, resolved_at = ${row.createdAt}, settled_by = NULL,
              settled_how = NULL, settled_in = NULL
            WHERE thread_id = ${threadId} AND state = 'open' AND label = ${question.label}
              AND source_message_id = ${question.askedIn}
            RETURNING label
          `;
          closed += rows.length;
        }
      }
      if (closed > 0) yield* matchOptions(threadId);
      return closed;
    });

    // `label` as applyRows left it from the replies still in the transcript and read, once a rewind took the
    // one that last asked it (none: no such reply asked it). Mirrors syncMessages' replyByRun (a run's reply
    // is its last assistant message) and applyRows' upsert (the newest shaped asking, else the first).
    const askedInTranscript = Effect.fn("ThreadDecisions.askedInTranscript")(function* (
      threadId: ThreadId,
      label: string,
    ) {
      const replies = yield* sql<{
        readonly messageId: string;
        readonly createdAt: string;
        readonly text: string;
      }>`
        SELECT message.message_id AS "messageId", message.created_at AS "createdAt",
          json_extract(message.payload_json, '$.text') AS text
        FROM orchestration_v2_projection_messages AS message
        LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
        JOIN fork_thread_decision_sync AS sync ON sync.thread_id = message.thread_id
        WHERE message.thread_id = ${threadId} AND message.role = 'assistant'
          AND message.streaming = 0 AND ${inTranscript()}
          AND (message.created_at, message.message_id) <= (sync.after_created_at, sync.after_message_id)
          AND instr(json_extract(message.payload_json, '$.text'), ${label}) > 0
          AND (message.run_id IS NULL OR NOT EXISTS (
            SELECT 1 FROM orchestration_v2_projection_messages AS later
            WHERE later.run_id = message.run_id AND later.role = 'assistant'
              AND (later.created_at, later.message_id) > (message.created_at, message.message_id)
          ))
        ORDER BY message.created_at, message.message_id
      `;
      // What the finder found in a reply the pattern could not read (applyRows' `found` rows): the
      // pattern alone would call a question only the finder read never asked, and the rewind delete it.
      const foundIn = new Map(
        (yield* sql<{ readonly messageId: string; readonly text: string }>`
          SELECT message_id AS "messageId", line AS text FROM fork_thread_decision_finder_lines
          WHERE thread_id = ${threadId} AND label = ${label} AND state = 'found'
        `).map((row) => [row.messageId, row.text]),
      );
      let asked: { text: string; sourceMessageId: string; askedAt: string } | undefined;
      for (const reply of replies) {
        const text =
          readReplyDecisions(reply.text).questions.find((q) => q.label === label)?.text ??
          foundIn.get(reply.messageId);
        if (text === undefined) continue;
        if (asked === undefined || asksByPattern(text)) {
          asked = { text, sourceMessageId: reply.messageId, askedAt: reply.createdAt };
        }
      }
      return asked;
    });

    // Undoes what rewound messages asked, answered or decided (FORK.md, "After an edit"). A question a reply
    // still in the transcript asked too keeps its state and takes that reply's wording: the reopen below
    // undoes a closing a rewound message or card made, and a Dismiss, an agent's drop or an agent's answer
    // citing a message still there stays. The state before the rewound re-ask is not recorded.
    const pruneRewound = Effect.fn("ThreadDecisions.pruneRewound")(function* (threadId: ThreadId) {
      // A question it reopens is kept from now, as Reopen keeps one: an old one is not stale at once.
      const now = DateTime.formatIso(yield* DateTime.now);
      const gone = yield* sql<{ readonly label: string }>`
        SELECT label FROM fork_thread_decision_questions
        WHERE thread_id = ${threadId} AND source_message_id IN (${rewoundMessages(threadId)})
      `;
      for (const { label } of gone) {
        const asked = yield* askedInTranscript(threadId, label);
        yield* asked === undefined
          ? sql`DELETE FROM fork_thread_decision_questions WHERE thread_id = ${threadId} AND label = ${label}`
          : sql`
              UPDATE fork_thread_decision_questions
              SET text = ${asked.text}, source_message_id = ${asked.sourceMessageId},
                asked_at = ${asked.askedAt}
              WHERE thread_id = ${threadId} AND label = ${label}
            `;
      }
      // A tool-asked question's revisions from a rewound run go (FORK.md, "Asked through t3_question"): the row
      // takes back its newest revision still in the transcript and keeps its state, as a reply's re-ask does
      // above, or goes with its last revision.
      const rewoundRevisions = yield* sql<{ readonly label: string; readonly askedIn: string }>`
        SELECT revision.label, revision.asked_in AS "askedIn"
        FROM fork_thread_decision_question_revisions AS revision
        JOIN orchestration_v2_projection_runs AS run ON run.run_id = revision.run_id
        WHERE revision.thread_id = ${threadId} AND NOT ${inTranscript()}
      `;
      const rewoundAsks = [...new Set(rewoundRevisions.map((revision) => revision.askedIn))];
      for (const label of new Set(rewoundRevisions.map((revision) => revision.label))) {
        yield* sql`
          DELETE FROM fork_thread_decision_question_revisions
          WHERE thread_id = ${threadId} AND label = ${label} AND ${sql.in("asked_in", rewoundAsks)}
        `;
        const [kept] = yield* sql<{
          readonly askedIn: string;
          readonly askedAt: string;
          readonly text: string;
          readonly optionsJson: string | null;
          readonly pick: string;
          readonly reason: string;
          readonly context: string | null;
          readonly blocks: string | null;
          readonly oneWay: number;
        }>`
          SELECT asked_in AS "askedIn", asked_at AS "askedAt", text, options_json AS "optionsJson",
            pick, reason, context, blocks, one_way AS "oneWay"
          FROM fork_thread_decision_question_revisions
          WHERE thread_id = ${threadId} AND label = ${label}
          ORDER BY revision DESC
          LIMIT 1
        `;
        yield* kept === undefined
          ? sql`DELETE FROM fork_thread_decision_questions WHERE thread_id = ${threadId} AND label = ${label}`
          : sql`
              UPDATE fork_thread_decision_questions
              SET text = ${kept.text}, source_message_id = ${kept.askedIn}, asked_at = ${kept.askedAt},
                options_json = ${kept.optionsJson}, pick = ${kept.pick}, reason = ${kept.reason},
                context = ${kept.context}, blocks = ${kept.blocks}, one_way = ${kept.oneWay}
              WHERE thread_id = ${threadId} AND label = ${label}
            `;
      }
      // A question a rewound `ask` replaced, or a rewound reply withdrew, names it in `settled_in`. A card's
      // closing records no item, so it is found by its updated_at among the rewound runs' answered cards.
      // Ceiling: a card in the transcript resolved at the same millisecond in the same thread reopens too;
      // a column naming the card (a fork migration) is the upgrade path.
      const reopened = yield* sql`
        UPDATE fork_thread_decision_questions
        SET state = 'open', answer_text = NULL, answer_message_id = NULL, resolved_at = NULL,
          settled_by = NULL, settled_how = NULL, settled_in = NULL, matched_option = NULL,
          kept_at = ${now}
        WHERE thread_id = ${threadId} AND state IN ('answered', 'dropped')
          AND (
            answer_message_id IN (${rewoundMessages(threadId)})
            OR settled_in IN (${rewoundMessages(threadId)})
            ${rewoundAsks.length === 0 ? sql`` : sql`OR ${sql.in("settled_in", rewoundAsks)}`}
            OR (answer_message_id IS NULL AND settled_by IS NULL AND resolved_at IN (
              SELECT item.updated_at
              FROM orchestration_v2_projection_runs AS run
              JOIN orchestration_v2_projection_turn_items AS item ON item.run_id = run.run_id
              WHERE run.thread_id = ${threadId} AND NOT ${inTranscript()}
                AND item.type = 'user_input_request' AND item.status = 'completed'
            ))
          )
        RETURNING label
      `;
      // A choice `decided` recorded names its call, not a message: its run says whether it was rewound.
      const undecided = yield* sql`
        DELETE FROM fork_thread_decided_without_asking
        WHERE thread_id = ${threadId} AND (
          message_id IN (${rewoundMessages(threadId)})
          OR run_id IN (
            SELECT run.run_id FROM orchestration_v2_projection_runs AS run
            WHERE run.thread_id = ${threadId} AND NOT ${inTranscript()}
          )
        )
        RETURNING message_id
      `;
      // A `sent` pin names a turn item, whose run says whether it was rewound.
      const unpinned = yield* sql`
        DELETE FROM fork_thread_pinned_messages
        WHERE thread_id = ${threadId} AND (
          message_id IN (${rewoundMessages(threadId)})
          OR (kind = 'sent' AND message_id IN (
            SELECT item.turn_item_id
            FROM orchestration_v2_projection_runs AS run
            JOIN orchestration_v2_projection_turn_items AS item ON item.run_id = run.run_id
            WHERE run.thread_id = ${threadId} AND NOT ${inTranscript()}
          ))
        )
        RETURNING message_id
      `;
      // A rewound reply's lines go (their warnings, and what the finder found in it); one a rewound reply's
      // asking cleared is unread again.
      const unwarned = yield* sql`
        DELETE FROM fork_thread_decision_finder_lines
        WHERE thread_id = ${threadId} AND message_id IN (${rewoundMessages(threadId)})
        RETURNING line_number
      `;
      const rewarned = yield* sql`
        UPDATE fork_thread_decision_finder_lines SET state = 'unread', cleared_by = NULL
        WHERE thread_id = ${threadId} AND (
          cleared_by IN (${rewoundMessages(threadId)})
          ${rewoundAsks.length === 0 ? sql`` : sql`OR ${sql.in("cleared_by", rewoundAsks)}`}
        )
        RETURNING line_number
      `;
      return (
        gone.length > 0 ||
        rewoundRevisions.length > 0 ||
        reopened.length > 0 ||
        undecided.length > 0 ||
        unpinned.length > 0 ||
        unwarned.length > 0 ||
        rewarned.length > 0
      );
    }, sql.withTransaction);

    // Rows in order, in one transaction: the questions a run's reply asks (the pattern's, then the finder's
    // in `found`, with the reply's unread label lines) and what it withdraws (`withdrawn`), the closing found
    // for each user message among them, then the watermark past the last row.
    const applyRows = Effect.fn("ThreadDecisions.applyRows")(function* (
      threadId: ThreadId,
      rows: ReadonlyArray<MessageRow>,
      replies: ReadonlySet<string>,
      closings: ReadonlyMap<string, ReadClosing>,
      found: ReadonlyMap<string, FinderReading> = new Map(),
      withdrawn: ReadonlyMap<string, ReadonlyArray<ReadWithdrawal>> = new Map(),
    ) {
      const last = rows.at(-1);
      if (last === undefined) return false;
      // Read before the thread was deleted, perhaps before a judge's wait: writing now would put back
      // rows a compaction pass's sweep (sweepDeletedThreads) already removed, until the next pass.
      const [deleted] = yield* sql`
        SELECT 1 FROM orchestration_v2_projection_threads
        WHERE thread_id = ${threadId} AND deleted_at IS NOT NULL
      `;
      if (deleted !== undefined) return false;
      // The picks of the questions asked through t3_question's `ask`, which the text never rewrites. Read once:
      // nothing in this transaction asks one.
      const toolPicks = new Map(
        (yield* sql<{ readonly label: string; readonly pick: string }>`
          SELECT label, pick FROM fork_thread_decision_questions
          WHERE thread_id = ${threadId} AND origin = 'tool'
        `).map((tool) => [tool.label, tool.pick]),
      );
      let changed = false;
      for (const row of rows) {
        if (row.text === null) continue;
        if (replies.has(row.messageId)) {
          const read = readReplyDecisions(row.text);
          // A re-ask never reopens a question answered by a message the reply could not have seen: one of a later
          // run (Q46, 2026-11-19), or of a run still queued (its ordinal changes only when it starts). A steer shares
          // the reply's run. Either run unknown (imported, a card's answer): time order; the reply's case needs this
          // branch, as `ordinal > NULL OR status = 'queued'` holds for a queued answer.
          const unlessAnsweredLater =
            row.runOrdinal === null
              ? sql``
              : sql`AND NOT EXISTS (
                  SELECT 1
                  FROM orchestration_v2_projection_messages AS answer
                  JOIN orchestration_v2_projection_runs AS answer_run
                    ON answer_run.run_id = answer.run_id
                  WHERE answer.message_id = fork_thread_decision_questions.answer_message_id
                    AND (answer_run.ordinal > ${row.runOrdinal} OR answer_run.status = 'queued')
                )`;
          const finder = found.get(row.messageId);
          const toolAsked = new Set<string>();
          for (const question of [...read.questions, ...(finder?.questions ?? [])]) {
            // Only a re-ask in session-kit's shape (key words and a question, a pick or not) reopens or
            // rewords a known label (askedInTranscript mirrors it). An unshaped line about it ("Q4 remains open", or an agent echoing "Q7: nothing to change."
            // after the user answered) changes nothing: echoes reopened answered questions (2026-11-17). A
            // label never seen before is still recorded.
            const shaped = asksByPattern(question.text);
            // The text never rewrites a question asked through t3_question's `ask` (its re-ask is `ask`'s
            // `label`). A shaped line of one naming another pick warns (`otherPick`); one repeating the pick,
            // or with none (an agent listing back what it asked, Q118), is an echo and quiet.
            const toolPick = toolPicks.get(question.label);
            if (toolPick !== undefined) {
              toolAsked.add(question.label);
              const linePick = pickNamed(question.text);
              const differs =
                linePick !== undefined && optionComparable(linePick) !== optionComparable(toolPick);
              const line = !differs
                ? undefined
                : "lineNumber" in question
                  ? { lineNumber: question.lineNumber, line: question.text }
                  : askingLine(row.text, question);
              if (line !== undefined) {
                const warned = yield* sql`
                  INSERT INTO fork_thread_decision_finder_lines (
                    thread_id, message_id, line_number, label, line, state
                  ) VALUES (
                    ${threadId}, ${row.messageId}, ${line.lineNumber}, ${question.label}, ${line.line},
                    'unread'
                  )
                  ON CONFLICT DO UPDATE SET state = 'unread', line = excluded.line
                  RETURNING line_number
                `;
                changed ||= warned.length > 0;
              }
              continue;
            }
            const asked = yield* sql`
              INSERT INTO fork_thread_decision_questions (
                thread_id, label, label_number, text, source_message_id, asked_at, state
              ) VALUES (
                ${threadId}, ${question.label}, ${Number(question.label.slice(1))},
                ${question.text}, ${row.messageId}, ${row.createdAt}, 'open'
              )
              ON CONFLICT (thread_id, label) DO UPDATE SET
                ${shaped ? sql`text = excluded.text, source_message_id = excluded.source_message_id, asked_at = excluded.asked_at,` : sql``}
                state = 'open',
                answer_text = NULL,
                answer_message_id = NULL,
                resolved_at = NULL,
                settled_by = NULL,
                settled_how = NULL,
                settled_in = NULL
              WHERE ${shaped ? sql`source_message_id <> excluded.source_message_id` : sql`0`}
                ${unlessAnsweredLater}
              RETURNING label
            `;
            changed ||= asked.length > 0;
            if (asked.length === 0) continue;
            // An earlier reply's unread line of this label is answered by this asking, now recorded.
            const cleared = yield* sql`
              UPDATE fork_thread_decision_finder_lines
              SET state = 'cleared', cleared_by = ${row.messageId}
              WHERE thread_id = ${threadId} AND label = ${question.label} AND state = 'unread'
                AND message_id <> ${row.messageId}
              RETURNING line_number
            `;
            changed ||= cleared.length > 0;
          }
          // The lines sent to the finder (`pending`): those it gave no reading of warn, the others go. What
          // it found is kept (`found`) for askedInTranscript, which reads the replies again after a rewind.
          if (finder !== undefined) {
            for (const line of finder.unread) {
              const warned = yield* sql`
                UPDATE fork_thread_decision_finder_lines SET state = 'unread'
                WHERE thread_id = ${threadId} AND message_id = ${row.messageId}
                  AND line_number = ${line.lineNumber} AND state = 'pending'
                RETURNING line_number
              `;
              changed ||= warned.length > 0;
            }
            yield* sql`
              DELETE FROM fork_thread_decision_finder_lines
              WHERE thread_id = ${threadId} AND message_id = ${row.messageId} AND state = 'pending'
            `;
            for (const question of finder.questions) {
              if (toolAsked.has(question.label)) continue;
              yield* sql`
                INSERT INTO fork_thread_decision_finder_lines (
                  thread_id, message_id, line_number, label, line, state
                ) VALUES (
                  ${threadId}, ${row.messageId}, ${question.lineNumber}, ${question.label},
                  ${question.text}, 'found'
                )
              `;
            }
          }
          // Each only while still asked as it was read, as applyClosing closes: `ask` re-asks unlocked.
          for (const withdrawal of withdrawn.get(row.messageId) ?? []) {
            const closed = yield* sql`
              UPDATE fork_thread_decision_questions
              SET state = 'dropped', answer_text = ${withdrawal.sentence}, answer_message_id = NULL,
                resolved_at = ${row.createdAt}, settled_by = 'agent', settled_how = 'withdrawn',
                settled_in = ${row.messageId}
              WHERE thread_id = ${threadId} AND state = 'open' AND label = ${withdrawal.label}
                AND source_message_id = ${withdrawal.askedIn}
              RETURNING label
            `;
            changed ||= closed.length > 0;
          }
          yield* sql`
            DELETE FROM fork_thread_decided_without_asking
            WHERE thread_id = ${threadId} AND message_id = ${row.messageId}
          `;
          for (const [ordinal, text] of read.decidedWithoutAsking.entries()) {
            yield* sql`
              INSERT INTO fork_thread_decided_without_asking (
                thread_id, message_id, ordinal, text, created_at
              ) VALUES (${threadId}, ${row.messageId}, ${ordinal}, ${text}, ${row.createdAt})
            `;
            changed = true;
          }
          continue;
        }
        // The snapshot reads vetoes from the user's messages that reached (or wait to reach) the agent, so one with a veto line
        // changes it.
        changed ||=
          row.role === "user" &&
          row.userAuthored === 1 &&
          row.neverStarted !== 1 &&
          VETO_LINE.test(row.text);
        const closing = closings.get(row.messageId);
        if (closing === undefined) continue;
        if (closing.answered.length > 0 || closing.dropped.length > 0) {
          yield* applyClosing(threadId, { ...row, text: row.text }, closing);
          changed = true;
        }
      }
      yield* sql`
        INSERT INTO fork_thread_decision_sync (thread_id, after_created_at, after_message_id)
        VALUES (${threadId}, ${last.createdAt}, ${last.messageId})
        ON CONFLICT (thread_id) DO UPDATE SET
          after_created_at = excluded.after_created_at,
          after_message_id = excluded.after_message_id
      `;
      return changed;
    }, sql.withTransaction);

    // What a user's message closes among the open questions asked before it: the rules' explicit answers,
    // plus what the judge's verdict closes besides when `useJudge` (`judgedClosing`; `judged` false when it
    // gives none; no call otherwise, owner's Q38). Outside any transaction: a model call takes seconds.
    // `skip`: questions the owner reopened during a read-back.
    const closingOf = Effect.fn("ThreadDecisions.closingOf")(function* (
      threadId: ThreadId,
      row: Pick<MessageRow, "messageId" | "createdAt"> & { readonly text: string },
      useJudge: boolean,
      skip: ReadonlySet<string> = new Set(),
    ) {
      // A tool-asked question's options ride after its reason, so the judge can read "the second one".
      const open = (yield* sql<
        JudgedQuestion & { readonly askedIn: string; readonly optionsJson: string | null }
      >`
        SELECT label, text, COALESCE(${askingRun()}, source_message_id) AS turn,
          source_message_id AS "askedIn", asked_at AS "askedAt", options_json AS "optionsJson"
        FROM fork_thread_decision_questions
        WHERE thread_id = ${threadId} AND state = 'open' AND asked_at < ${row.createdAt}
        ORDER BY asked_at, label_number
      `)
        .filter((question) => !skip.has(question.label))
        .map(({ optionsJson, ...question }) => {
          const options = optionsOf(optionsJson);
          return options === null
            ? question
            : {
                ...question,
                text: `${question.text} (options: ${options.map((option, index) => `${index + 1}. ${option.label}`).join("; ")})`,
              };
        });
      if (open.length === 0) return undefined;
      const asRead = (closing: Closing): ReadClosing => ({
        answered: open.filter((question) => closing.answered.includes(question.label)),
        dropped: open.filter((question) => closing.dropped.includes(question.label)),
      });
      if (!useJudge) return { closing: asRead(closingFor(row.text, open)), judged: false };
      // The reply the message follows: whether a bare "yes" assents to the question block depends on it.
      const [reply] = yield* sql<{ readonly text: string }>`
        SELECT json_extract(message.payload_json, '$.text') AS text
        FROM orchestration_v2_projection_messages AS message
        LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
        WHERE message.thread_id = ${threadId} AND message.role = 'assistant' AND ${inTranscript()}
          AND json_extract(message.payload_json, '$.text') IS NOT NULL
          AND (message.created_at, message.message_id) < (${row.createdAt}, ${row.messageId})
        ORDER BY message.created_at DESC, message.message_id DESC
        LIMIT 1
      `;
      const judged = yield* judge.judge({
        threadId,
        messageId: row.messageId,
        open,
        reply: reply?.text,
        message: row.text,
      });
      return judged === undefined
        ? { closing: asRead(closingFor(row.text, open)), judged: false }
        : { closing: asRead(judged), judged: true };
    });

    // The finder's reading of each reply among `rows` with a label line the pattern did not read, for
    // applyRows (FORK.md, "Label lines the pattern cannot read"). Outside any transaction: it may wait on a
    // model. The lines are recorded `pending` first, so a reply already tried is not sent again: a restart
    // before applyRows committed its outcome finds them, and they warn as if the finder had not answered.
    const readUnreadLines = Effect.fn("ThreadDecisions.readUnreadLines")(function* (
      threadId: ThreadId,
      rows: ReadonlyArray<MessageRow>,
      replies: ReadonlySet<string>,
      useFinder: (row: MessageRow) => boolean,
    ) {
      const readings = new Map<string, FinderReading>();
      for (const row of rows) {
        if (row.text === null || !replies.has(row.messageId) || !useFinder(row)) continue;
        const unread = unreadLabelLines(row.text);
        if (unread.length === 0) continue;
        // A known label's unread line is not sent: a status line ("Q54 is recorded.") costs no call and no
        // warning. Ceiling: a re-ask the pattern cannot read (a bold lead-in "**Q7, …:** … My pick is …")
        // is skipped with it, as before session-kit's pattern-first parser; it re-asks once written in shape. A label first asked earlier in the
        // same batch has no row yet.
        const known = new Set(
          (yield* sql<{ readonly label: string }>`
            SELECT label FROM fork_thread_decision_questions WHERE thread_id = ${threadId}
          `).map((question) => question.label),
        );
        const lines = unread.filter((line) => !known.has(line.label));
        // Before the no-lines return: a restart can leave `pending` lines whose labels have since gained
        // rows (an agent's tool writes questions outside the sync), and applyRows ends them only through a
        // reading, so a tried reply always gets one, with no lines left to warn when none is.
        const [tried] = yield* sql`
          SELECT 1 FROM fork_thread_decision_finder_lines
          WHERE thread_id = ${threadId} AND message_id = ${row.messageId}
          LIMIT 1
        `;
        if (tried !== undefined) {
          readings.set(row.messageId, finderReading(undefined, lines));
          continue;
        }
        if (lines.length === 0) continue;
        yield* Effect.forEach(
          lines,
          (line) => sql`
            INSERT INTO fork_thread_decision_finder_lines (
              thread_id, message_id, line_number, label, line, state
            ) VALUES (
              ${threadId}, ${row.messageId}, ${line.lineNumber}, ${line.label}, ${line.line}, 'pending'
            )
          `,
          { discard: true },
        ).pipe(sql.withTransaction);
        // Ceiling: one call after another under the thread's lock, as the judge's; a batch of N such replies
        // (a subscribe after a stretch on an official build) waits up to N × 20 s. Upgrade path: calls in
        // parallel, applied in order.
        const found = yield* judge.find({
          threadId,
          messageId: row.messageId,
          excerpts: lines.map((line) => line.excerpt),
        });
        readings.set(row.messageId, finderReading(found, lines));
      }
      return readings;
    });

    // What each reply among `rows` withdraws of this thread's questions open before it (FORK.md, "Stale
    // questions"): the prefilter's sentences, read by the model; nothing when it is unsure or gives no
    // answer. Outside any transaction, as the finder. Ceiling: a question a reply earlier in the same rows
    // asked has no row yet, so it is not withdrawn; one asked in an earlier sync is.
    const readWithdrawals = Effect.fn("ThreadDecisions.readWithdrawals")(function* (
      threadId: ThreadId,
      rows: ReadonlyArray<MessageRow>,
      replies: ReadonlySet<string>,
      useModel: (row: MessageRow) => boolean,
    ) {
      const withdrawals = new Map<string, ReadonlyArray<ReadWithdrawal>>();
      for (const row of rows) {
        if (row.text === null || !replies.has(row.messageId) || !useModel(row)) continue;
        const open = yield* sql<{
          readonly label: string;
          readonly text: string;
          readonly askedIn: string;
        }>`
          SELECT label, text, source_message_id AS "askedIn"
          FROM fork_thread_decision_questions
          WHERE thread_id = ${threadId} AND state = 'open' AND asked_at < ${row.createdAt}
        `;
        const candidates = withdrawalCandidates(
          row.text,
          open.map((question) => question.label),
        );
        if (candidates.sentences.length === 0) continue;
        const named = open.filter((question) => candidates.labels.includes(question.label));
        const read = yield* judge.withdrawn({
          threadId,
          messageId: row.messageId,
          open: named,
          sentences: candidates.sentences,
        });
        if (read !== undefined) withdrawals.set(row.messageId, read);
      }
      return withdrawals;
    });

    // A watermark naming a message the thread lacks marks a re-import's restore (only the purge deletes
    // one). Returns where it moves so the copies' assistant tail (T3 stamps a reply as it starts, the
    // transcript as it ends) is not read again: up to the first user message, where a terminal continuation
    // starts. Not while deleted: mid-purge, what is left returns. An empty id (nothing read) is no restore.
    const restoredWatermark = Effect.fn("ThreadDecisions.restoredWatermark")(function* (
      threadId: ThreadId,
      watermark: { readonly afterCreatedAt: string; readonly afterMessageId: string },
    ) {
      if (watermark.afterMessageId === "") return undefined;
      const [copied] = yield* sql<{ readonly createdAt: string; readonly messageId: string }>`
        SELECT message.created_at AS "createdAt", message.message_id AS "messageId"
        FROM orchestration_v2_projection_messages AS message
        WHERE message.thread_id = ${threadId}
          AND NOT EXISTS (
            SELECT 1 FROM orchestration_v2_projection_messages
            WHERE thread_id = ${threadId} AND message_id = ${watermark.afterMessageId}
          )
          AND EXISTS (
            SELECT 1 FROM orchestration_v2_projection_threads
            WHERE thread_id = ${threadId} AND deleted_at IS NULL
          )
          AND NOT EXISTS (
            SELECT 1 FROM orchestration_v2_projection_messages AS sent
            WHERE sent.thread_id = ${threadId} AND sent.role = 'user'
              AND (sent.created_at, sent.message_id) >
                (${watermark.afterCreatedAt}, ${watermark.afterMessageId})
              AND (sent.created_at, sent.message_id) <= (message.created_at, message.message_id)
          )
        ORDER BY message.created_at DESC, message.message_id DESC
        LIMIT 1
      `;
      return copied;
    });

    // Under the thread's lock, but in several transactions, so no model call runs inside one: the rows before
    // each user message are applied first, so the questions it may close include those they asked; then its
    // closing is found, then applied with the watermark past it. Each step commits its own watermark, so a
    // failure part way keeps what was read and resumes after it.
    const syncMessages = Effect.fn("ThreadDecisions.syncMessages")(function* (threadId: ThreadId) {
      const [stored] = yield* sql<{
        readonly afterCreatedAt: string;
        readonly afterMessageId: string;
      }>`
        SELECT after_created_at AS "afterCreatedAt", after_message_id AS "afterMessageId"
        FROM fork_thread_decision_sync WHERE thread_id = ${threadId}
      `;
      const copied = stored && (yield* restoredWatermark(threadId, stored));
      // Stored at once: syncCards reads it from the table.
      if (copied !== undefined) {
        yield* sql`
          UPDATE fork_thread_decision_sync
          SET after_created_at = ${copied.createdAt}, after_message_id = ${copied.messageId}
          WHERE thread_id = ${threadId}
        `;
      }
      const watermark =
        copied === undefined
          ? stored
          : { afterCreatedAt: copied.createdAt, afterMessageId: copied.messageId };
      // The judge reads only what a person sent since it took over, in a thread the fork has read before:
      // older history was answered under the rules, and a thread opened for the first time (an imported
      // session, or one an official build ran) shows its questions at once at no model cost. A new thread's
      // first pass runs on its first message, before any question, so its answers are judged.
      const judgedThread = watermark !== undefined;
      // The finder reads what the judge would: its cost follows the owner's Q38 as the judge's does.
      const useFinder = (row: MessageRow) => judgedThread && row.judged === 1;
      const rows = yield* sql<MessageRow>`
        SELECT
          message.message_id AS "messageId",
          message.role,
          message.created_at AS "createdAt",
          message.run_id AS "runId",
          run.status AS "runStatus",
          run.ordinal AS "runOrdinal",
          ${neverStarted()} AS "neverStarted",
          message.streaming,
          json_extract(message.payload_json, '$.text') AS text,
          ${userAuthored()} AS "userAuthored",
          message.created_at >= (SELECT judged_from FROM fork_decision_judge_cutoff) AS judged
        FROM orchestration_v2_projection_messages AS message
        LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
        WHERE message.thread_id = ${threadId} AND ${inTranscript()}
          AND (message.created_at, message.message_id) >
            (${watermark?.afterCreatedAt ?? ""}, ${watermark?.afterMessageId ?? ""})
        ORDER BY message.created_at, message.message_id
      `;
      // A streaming message or a running run's reply may still grow, so stop before it; a steer
      // sent during the run is read once the run ends.
      const blocked = rows.findIndex(
        (row) =>
          row.streaming === 1 ||
          (row.role === "assistant" &&
            row.runStatus !== null &&
            !ENDED_RUN_STATUSES.has(row.runStatus)),
      );
      const ready = blocked === -1 ? rows : rows.slice(0, blocked);

      // A run's reply is its last assistant message; earlier ones narrate tool calls (mirrored by
      // askedInTranscript).
      const replyByRun = new Map<string, string>();
      for (const row of ready) {
        if (row.role === "assistant") replyByRun.set(row.runId ?? row.messageId, row.messageId);
      }
      const replies = new Set(replyByRun.values());

      // A run that asked through t3_question has its reply now, which the snapshot's askedInRunReply
      // names (askingReply): publish, though the reply may change no row.
      const replyRuns = [
        ...new Set(
          ready.flatMap((row) =>
            row.role === "assistant" && row.runId !== null ? [row.runId] : [],
          ),
        ),
      ];
      let changed =
        replyRuns.length > 0 &&
        (yield* sql`
          SELECT 1 FROM fork_thread_decision_question_revisions
          WHERE thread_id = ${threadId} AND ${sql.in("run_id", replyRuns)}
          LIMIT 1
        `).length > 0;
      let start = 0;
      for (const [index, row] of ready.entries()) {
        // A message whose run never started never reached the agent, so it answers nothing.
        if (
          row.role !== "user" ||
          row.userAuthored !== 1 ||
          row.text === null ||
          row.neverStarted === 1
        )
          continue;
        const before = ready.slice(start, index);
        changed =
          (yield* applyRows(
            threadId,
            before,
            replies,
            new Map(),
            yield* readUnreadLines(threadId, before, replies, useFinder),
            yield* readWithdrawals(threadId, before, replies, useFinder),
          )) || changed;
        const closing = (yield* closingOf(
          threadId,
          { ...row, text: row.text },
          judgedThread && row.judged === 1,
        ))?.closing;
        // A message read while questions were open publishes even when it closes none: the composer hides
        // them from the send until the snapshot's `lastTypedMessageRead` names it (FORK.md, "Hidden while a send is judged").
        changed =
          (yield* applyRows(
            threadId,
            [row],
            replies,
            new Map(closing === undefined ? [] : [[row.messageId, closing]]),
          )) ||
          closing !== undefined ||
          changed;
        start = index + 1;
      }
      const rest = ready.slice(start);
      changed =
        (yield* applyRows(
          threadId,
          rest,
          replies,
          new Map(),
          yield* readUnreadLines(threadId, rest, replies, useFinder),
          yield* readWithdrawals(threadId, rest, replies, useFinder),
        )) || changed;
      // `heldBack`: it stopped before a message that may still grow, so its watermark is short of the
      // thread's end.
      return { changed, heldBack: blocked !== -1 };
    });

    // Answers given on AskUserQuestion cards. A card is read once, in (updated_at, turn_item_id) order,
    // so a question reopened by hand stays open. Its own watermark: it runs whether or not new messages
    // arrived, since a card is answered mid-run and the run's end is what syncs.
    const syncCards = Effect.fn("ThreadDecisions.syncCards")(function* (threadId: ThreadId) {
      const [watermark] = yield* sql<{
        readonly afterCreatedAt: string;
        readonly afterMessageId: string;
        readonly afterItemUpdatedAt: string;
        readonly afterItemId: string;
      }>`
        SELECT
          after_created_at AS "afterCreatedAt",
          after_message_id AS "afterMessageId",
          after_item_updated_at AS "afterItemUpdatedAt",
          after_item_id AS "afterItemId"
        FROM fork_thread_decision_sync WHERE thread_id = ${threadId}
      `;
      // The message pass stops before a message that may still change. A card answered after it waits,
      // so it never closes a question before the questions asked up to then are recorded.
      const [unread] = yield* sql<{ readonly createdAt: string }>`
        SELECT message.created_at AS "createdAt"
        FROM orchestration_v2_projection_messages AS message
        LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
        WHERE message.thread_id = ${threadId} AND ${inTranscript()}
          AND (message.created_at, message.message_id) >
            (${watermark?.afterCreatedAt ?? ""}, ${watermark?.afterMessageId ?? ""})
        ORDER BY message.created_at, message.message_id
        LIMIT 1
      `;
      const cards = yield* sql<{
        readonly itemId: string;
        readonly updatedAt: string;
        readonly payload: string;
      }>`
        SELECT item.turn_item_id AS "itemId", item.updated_at AS "updatedAt",
          item.payload_json AS payload
        FROM orchestration_v2_projection_turn_items AS item
        LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
        WHERE item.thread_id = ${threadId} AND item.type = 'user_input_request'
          AND item.status = 'completed' AND ${inTranscript()}
          AND (item.updated_at, item.turn_item_id) >
            (${watermark?.afterItemUpdatedAt ?? ""}, ${watermark?.afterItemId ?? ""})
          ${unread === undefined ? sql`` : sql`AND item.updated_at < ${unread.createdAt}`}
        ORDER BY item.updated_at, item.turn_item_id
      `;
      const last = cards.at(-1);
      if (last === undefined) return false;

      let changed = false;
      for (const card of cards) {
        const read = Option.getOrNull(decodeCard(card.payload));
        if (read === null) continue;
        for (const [label, text] of cardReplies(read.questions, read.questionAnswer.answers)) {
          // Only this label's row: option text naming another label, or "go with your picks",
          // answers nothing else. A question asked again after the card stays open.
          const open = yield* sql<{
            readonly label: string;
            readonly turn: string;
            readonly askedAt: string;
          }>`
            SELECT label, source_message_id AS turn, asked_at AS "askedAt"
            FROM fork_thread_decision_questions
            WHERE thread_id = ${threadId} AND label = ${label} AND state = 'open'
              AND asked_at < ${card.updatedAt}
          `;
          if (open.length === 0) continue;
          // The card names its label, so any selection answers it, a doubt or a question
          // ("Q9: Ship now?") included; the rules only tell a drop. A card is read once and never judged.
          const state = closingFor(text, open).dropped.includes(label) ? "dropped" : "answered";
          yield* sql`
            UPDATE fork_thread_decision_questions
            SET state = ${state}, answer_text = ${text}, answer_message_id = NULL,
              resolved_at = ${card.updatedAt}, settled_by = NULL, settled_how = NULL, settled_in = NULL
            WHERE thread_id = ${threadId} AND state = 'open' AND label = ${label}
          `;
          changed = true;
        }
      }
      if (changed) yield* matchOptions(threadId);
      yield* sql`
        INSERT INTO fork_thread_decision_sync (
          thread_id, after_created_at, after_message_id, after_item_updated_at, after_item_id
        ) VALUES (${threadId}, '', '', ${last.updatedAt}, ${last.itemId})
        ON CONFLICT (thread_id) DO UPDATE SET
          after_item_updated_at = excluded.after_item_updated_at,
          after_item_id = excluded.after_item_id
      `;
      return changed;
    }, sql.withTransaction);

    const syncArtifacts = Effect.fn("ThreadDecisions.syncArtifacts")(function* (
      threadId: ThreadId,
    ) {
      const [stored] = yield* sql<{
        readonly afterMessageCreatedAt: string;
        readonly afterMessageId: string;
        readonly afterItemUpdatedAt: string;
        readonly afterItemId: string;
      }>`
        SELECT
          after_message_created_at AS "afterMessageCreatedAt",
          after_message_id AS "afterMessageId",
          after_item_updated_at AS "afterItemUpdatedAt",
          after_item_id AS "afterItemId"
        FROM fork_thread_artifact_sync WHERE thread_id = ${threadId}
      `;
      // A re-import's copied replies would link again a mention the user unlinked. Stored at once, as
      // syncMessages stores its own: a later assistant-only tail must not be judged against a moving point.
      const copied =
        stored &&
        (yield* restoredWatermark(threadId, {
          afterCreatedAt: stored.afterMessageCreatedAt,
          afterMessageId: stored.afterMessageId,
        }));
      if (copied !== undefined) {
        yield* sql`
          UPDATE fork_thread_artifact_sync
          SET after_message_created_at = ${copied.createdAt}, after_message_id = ${copied.messageId}
          WHERE thread_id = ${threadId}
        `;
      }
      const watermark =
        stored === undefined || copied === undefined
          ? stored
          : {
              ...stored,
              afterMessageCreatedAt: copied.createdAt,
              afterMessageId: copied.messageId,
            };
      // A tool item is re-read whenever it changes, so one still running is read again once done.
      // Every tool item moves the watermark; only Claude's Artifact calls pay for their payload.
      const items = yield* sql<ArtifactItemRow>`
        SELECT
          turn_item_id AS "itemId",
          updated_at AS "updatedAt",
          CASE WHEN json_extract(payload_json, '$.toolName') = 'Artifact'
            AND json_extract(payload_json, '$.nativeItemRef.driver') = 'claudeAgent'
          THEN payload_json END AS payload,
          CASE WHEN status = 'completed' AND json_extract(payload_json, '$.input.pin') = 1
          THEN payload_json END AS "pinPayload"
        FROM orchestration_v2_projection_turn_items
        WHERE thread_id = ${threadId} AND type = 'dynamic_tool'
          AND (updated_at, turn_item_id) >
            (${watermark?.afterItemUpdatedAt ?? ""}, ${watermark?.afterItemId ?? ""})
        ORDER BY updated_at, turn_item_id
      `;
      const messages = yield* sql<{
        readonly messageId: string;
        readonly createdAt: string;
        readonly streaming: number;
        readonly text: string | null;
      }>`
        SELECT
          message_id AS "messageId",
          created_at AS "createdAt",
          streaming,
          CASE WHEN role = 'assistant'
            AND json_extract(payload_json, '$.text') LIKE '%claude.ai/%artifact/%'
          THEN json_extract(payload_json, '$.text') END AS text
        FROM orchestration_v2_projection_messages
        WHERE thread_id = ${threadId}
          AND (created_at, message_id) >
            (${watermark?.afterMessageCreatedAt ?? ""}, ${watermark?.afterMessageId ?? ""})
        ORDER BY created_at, message_id
      `;
      // A message still streaming holds what came after it, calls too, so a catch-up sync reads the
      // same order an incremental one does.
      const blocked = messages.findIndex((row) => row.streaming === 1);
      const ready = blocked === -1 ? messages : messages.slice(0, blocked);
      const heldFrom = blocked === -1 ? undefined : messages[blocked]?.createdAt;
      const readyItems =
        heldFrom === undefined ? items : items.filter((item) => item.updatedAt < heldFrom);
      const lastItem = readyItems.at(-1);
      const lastMessage = ready.at(-1);
      const heldBack = blocked !== -1;
      if (lastItem === undefined && lastMessage === undefined) return { changed: false, heldBack };

      let changed = false;
      // Fork (Agent pins): send_to_user's `pin`. The watermark passes each finished call once, so a pin
      // the person removed stays removed.
      const pinSent = function* (item: ArtifactItemRow) {
        if (item.pinPayload === null || sentItemOf(item.pinPayload)?.pin !== true) return;
        const pinned = yield* sql`
          INSERT INTO fork_thread_pinned_messages (thread_id, message_id, pinned_at, pinned_by, kind)
          SELECT ${threadId}, ${item.itemId}, ${item.updatedAt}, 'agent', 'sent'
          WHERE EXISTS (
            SELECT 1 FROM orchestration_v2_projection_turn_items AS sent
            LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = sent.run_id
            WHERE sent.turn_item_id = ${item.itemId} AND ${inTranscript()}
          )
          ON CONFLICT DO NOTHING
          RETURNING message_id
        `;
        changed ||= pinned.length > 0;
      };
      const readItem = function* (item: ArtifactItemRow) {
        yield* pinSent(item);
        if (item.payload === null) return;
        const payload = Option.getOrNull(decodeArtifactItem(item.payload));
        if (payload === null) return;
        const { call, typeNames } = readArtifactCall(payload);
        // Global: a name one thread learns names the type wherever it shows, read when a snapshot is.
        for (const name of typeNames) {
          const learned = yield* sql`
            INSERT INTO fork_artifact_type_names (type_url, title, learned_at)
            VALUES (${name.url}, ${name.title}, ${item.updatedAt})
            ON CONFLICT (type_url) DO UPDATE SET
              title = excluded.title, learned_at = excluded.learned_at
            WHERE excluded.learned_at >= learned_at AND excluded.title <> title
            RETURNING type_url
          `;
          changed ||= learned.length > 0;
          // The same name again is news too: an older thread read later must not revert it.
          if (learned.length === 0) {
            yield* sql`
              UPDATE fork_artifact_type_names SET learned_at = ${item.updatedAt}
              WHERE type_url = ${name.url} AND title = ${name.title}
                AND learned_at < ${item.updatedAt}
            `;
          }
        }
        if (call === null) return;
        if (call.kind !== "published") {
          // Either link form names the row: its own id, or the publish's uuid. A missing artifact
          // never adds a row, nor marks one first seen at or after it: an incremental sync read it
          // before that row existed, and 006's replay must agree. A read only clears what an
          // earlier not-found set.
          const marked =
            call.kind === "notFound"
              ? yield* sql`
                  UPDATE fork_thread_artifacts SET not_found_at = ${item.updatedAt}
                  WHERE thread_id = ${threadId}
                    AND (link_id = ${call.link.id} OR artifact_id = ${call.link.id})
                    AND (not_found_at IS NULL OR not_found_at < ${item.updatedAt})
                    AND first_seen_at < ${item.updatedAt}
                  RETURNING link_id
                `
              : yield* sql`
                  UPDATE fork_thread_artifacts SET not_found_at = NULL
                  WHERE thread_id = ${threadId}
                    AND (link_id = ${call.link.id} OR artifact_id = ${call.link.id})
                    AND not_found_at <= ${item.updatedAt}
                  RETURNING link_id
                `;
          changed ||= marked.length > 0;
          return;
        }
        const id = call.link.id;
        const description = call.description;
        const artifactId = call.artifactId;
        const typeUrl = call.type.kind === "typed" ? call.type.url : null;
        const pageFormat = call.type.kind === "page" ? call.type.format : null;
        // A `code/artifact/{uuid}` link read, or linked, before this publish named the same artifact.
        const [linked] =
          artifactId === null || artifactId === id
            ? []
            : yield* sql<{
                readonly firstSeenAt: string;
                readonly title: string | null;
                readonly hiddenAt: string | null;
              }>`
                DELETE FROM fork_thread_artifacts
                WHERE thread_id = ${threadId} AND link_id = ${artifactId}
                  AND source IN ('mention', 'manual')
                RETURNING first_seen_at AS "firstSeenAt", title, hidden_at AS "hiddenAt"
              `;
        // A title the user gave the link folded in here stands when the publish names none.
        const title = call.title ?? linked?.title ?? null;
        const firstSeenAt =
          linked !== undefined && linked.firstSeenAt < item.updatedAt
            ? linked.firstSeenAt
            : item.updatedAt;
        const upserted = yield* sql`
          INSERT INTO fork_thread_artifacts (
            thread_id, link_id, artifact_id, url, title, description, source, first_seen_at,
            updated_at, type_url, page_format, not_found_at
          ) VALUES (
            ${threadId}, ${id}, ${artifactId}, ${call.link.url},
            substr(${title}, 1, ${ARTIFACT_TITLE_LIMIT}),
            substr(${description}, 1, ${ARTIFACT_DESCRIPTION_LIMIT}), 'tool',
            ${firstSeenAt}, ${item.updatedAt}, ${typeUrl}, ${pageFormat}, NULL
          )
          ON CONFLICT (thread_id, link_id) DO UPDATE SET
            artifact_id = COALESCE(excluded.artifact_id, artifact_id),
            url = excluded.url,
            title = COALESCE(excluded.title, title),
            description = COALESCE(excluded.description, description),
            source = 'tool',
            first_seen_at = MIN(first_seen_at, excluded.first_seen_at),
            updated_at = excluded.updated_at,
            type_url = COALESCE(excluded.type_url, type_url),
            page_format = CASE WHEN COALESCE(excluded.type_url, type_url) IS NULL
              THEN excluded.page_format ELSE NULL END,
            not_found_at = CASE WHEN not_found_at <= excluded.updated_at THEN NULL
              ELSE not_found_at END
          WHERE source <> 'tool' OR excluded.updated_at >= updated_at
          RETURNING link_id
        `;
        changed ||= upserted.length > 0 || linked !== undefined;
        // The folded row's hide carries over in a statement of its own: 006's replay meets a tool row
        // a later publish wrote, which the upsert skips.
        const hiddenAt = linked?.hiddenAt ?? null;
        if (hiddenAt !== null) {
          yield* sql`
            UPDATE fork_thread_artifacts SET hidden_at = COALESCE(hidden_at, ${hiddenAt})
            WHERE thread_id = ${threadId} AND link_id = ${id}
          `;
        }
        // An Artifact type is for good (the upsert's COALESCE), so an older call naming it still
        // types the row the upsert skipped: migration 006's replay meets a row a later untyped
        // publish already wrote.
        if (typeUrl !== null && upserted.length === 0) {
          const typed = yield* sql`
            UPDATE fork_thread_artifacts SET type_url = ${typeUrl}, page_format = NULL
            WHERE thread_id = ${threadId} AND link_id = ${id} AND type_url IS NULL
            RETURNING link_id
          `;
          changed ||= typed.length > 0;
        }
      };
      const readMessage = function* (row: (typeof ready)[number]) {
        if (row.text === null) return;
        for (const { id, url } of artifactLinksIn(row.text)) {
          const [published] = yield* sql<{ readonly linkId: string }>`
            SELECT link_id AS "linkId" FROM fork_thread_artifacts
            WHERE thread_id = ${threadId} AND artifact_id = ${id}
          `;
          const upserted = yield* sql`
            INSERT INTO fork_thread_artifacts (
              thread_id, link_id, artifact_id, url, title, description, source, first_seen_at,
              updated_at
            ) VALUES (
              ${threadId}, ${published?.linkId ?? id}, NULL, ${url}, NULL, NULL, 'mention',
              ${row.createdAt}, ${row.createdAt}
            )
            ON CONFLICT (thread_id, link_id) DO UPDATE SET
              first_seen_at = MIN(first_seen_at, excluded.first_seen_at),
              updated_at = CASE WHEN source = 'mention'
                THEN MAX(updated_at, excluded.updated_at) ELSE updated_at END
            WHERE excluded.first_seen_at < first_seen_at
              OR (source = 'mention' AND excluded.updated_at > updated_at)
            RETURNING link_id
          `;
          changed ||= upserted.length > 0;
        }
      };
      // In time order, so a not-found and a later read or publish of the same artifact end as the
      // later, and a not-found after a reply links it marks that row however many syncs it takes.
      // A call before a message at the same time, so a reply linking what it published keeps the title.
      const inOrder = [
        ...readyItems.map((item) => ({ at: item.updatedAt, item })),
        ...ready.map((row) => ({ at: row.createdAt, row })),
      ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
      for (const entry of inOrder) {
        yield* "item" in entry ? readItem(entry.item) : readMessage(entry.row);
      }
      yield* sql`
        INSERT INTO fork_thread_artifact_sync (
          thread_id, after_message_created_at, after_message_id, after_item_updated_at,
          after_item_id
        ) VALUES (
          ${threadId},
          ${lastMessage?.createdAt ?? watermark?.afterMessageCreatedAt ?? ""},
          ${lastMessage?.messageId ?? watermark?.afterMessageId ?? ""},
          ${lastItem?.updatedAt ?? watermark?.afterItemUpdatedAt ?? ""},
          ${lastItem?.itemId ?? watermark?.afterItemId ?? ""}
        )
        ON CONFLICT (thread_id) DO UPDATE SET
          after_message_created_at = excluded.after_message_created_at,
          after_message_id = excluded.after_message_id,
          after_item_updated_at = excluded.after_item_updated_at,
          after_item_id = excluded.after_item_id
      `;
      return { changed, heldBack };
    }, sql.withTransaction);

    // Every (item, message) pair of the thread's user messages carrying an item's chip, oldest message
    // first, each with whether it `reached` the agent.
    // Ceiling: it reads every user message of the thread naming a parked record, each sync; thousands
    // would want a watermark over the messages already read.
    const carriedPairs = Effect.fn("ThreadDecisions.carriedPairs")(function* (threadId: ThreadId) {
      const messages = yield* sql<{
        readonly messageId: string;
        readonly createdAt: string;
        readonly payload: string;
        readonly reached: number;
      }>`
        SELECT message.message_id AS "messageId", message.created_at AS "createdAt",
          message.payload_json AS payload,
          ${reached()} AS "reached"
        FROM orchestration_v2_projection_messages AS message
        LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
        WHERE message.thread_id = ${threadId} AND message.role = 'user'
          AND instr(message.payload_json, '"parked"') > 0
        ORDER BY message.created_at, message.message_id
      `;
      return messages.flatMap((message) =>
        parkedItemsCarried(threadId, message.payload).map((itemId) => ({
          itemId,
          messageId: message.messageId,
          createdAt: message.createdAt,
          reached: message.reached === 1,
        })),
      );
    });

    // Sent and back to Open, from the records; FORK.md, "Parked items", has the rules (MAIN-75). An item
    // is Sent while a message carrying it reached (or waits to reach) the agent and no Reopen set that
    // message aside, so each sync re-reads every pair: a chip removed from a queued message and put
    // back marks the item again.
    const syncParkedSends = Effect.fn("ThreadDecisions.syncParkedSends")(function* (
      threadId: ThreadId,
    ) {
      const pairKey = (itemId: number, messageId: string) => `${itemId}:${messageId}`;
      const setAside = new Set(
        (yield* sql<{ readonly itemId: number; readonly messageId: string }>`
          SELECT item_id AS "itemId", message_id AS "messageId"
          FROM fork_thread_parked_set_aside WHERE thread_id = ${threadId}
        `).map((row) => pairKey(row.itemId, row.messageId)),
      );
      const live = (yield* carriedPairs(threadId)).filter(
        (pair) => pair.reached && !setAside.has(pairKey(pair.itemId, pair.messageId)),
      );
      // A Sent item is read back only from a message the thread has. A null one is a row the old Send
      // button marked; one the thread lacks was purged with its delete (a rewind keeps its messages), and
      // a re-import's copy carries no chips: in both, nothing can read the item back, so it stays Sent.
      const items = yield* sql<{
        readonly id: number;
        readonly state: string;
        readonly sentMessageId: string | null;
      }>`
        SELECT id, state, sent_message_id AS "sentMessageId"
        FROM fork_thread_parked_items AS item
        WHERE thread_id = ${threadId} AND (
          state = 'open'
          OR (state = 'sent' AND EXISTS (
            SELECT 1 FROM orchestration_v2_projection_messages
            WHERE thread_id = ${threadId} AND message_id = item.sent_message_id
          ))
        )
      `;
      const now = DateTime.formatIso(yield* DateTime.now);
      let changed = false;
      for (const item of items) {
        const carriers = live.filter((pair) => pair.itemId === item.id);
        if (
          item.state === "sent" &&
          carriers.some((pair) => pair.messageId === item.sentMessageId)
        ) {
          continue;
        }
        const carrier = carriers[0];
        if (carrier === undefined && item.state === "open") continue;
        yield* carrier === undefined
          ? sql`
              UPDATE fork_thread_parked_items
              SET state = 'open', sent_message_id = NULL, resolved_at = NULL, updated_at = ${now}
              WHERE id = ${item.id}
            `
          : sql`
              UPDATE fork_thread_parked_items
              SET state = 'sent', sent_message_id = ${carrier.messageId},
                resolved_at = ${carrier.createdAt}, updated_at = ${now}
              WHERE id = ${item.id}
            `;
        changed = true;
      }
      return changed;
    }, sql.withTransaction);

    // `complete`: no part failed, and none stopped before a message still streaming. Each part's failure
    // is logged and the rest still run, so `sync` itself succeeds; a move needs to know, as rows read
    // after a partial sync miss what it did not read.
    const syncReporting = Effect.fn("ThreadDecisions.sync")(function* (threadId: ThreadId) {
      let complete = true;
      const unlessHeldBack = (part: { readonly changed: boolean; readonly heldBack: boolean }) =>
        Effect.sync(() => {
          if (part.heldBack) complete = false;
          return part.changed;
        });
      const partFailed = (message: string) => (cause: unknown) =>
        Effect.logWarning(message, { threadId, cause }).pipe(
          Effect.andThen(
            Effect.sync(() => {
              complete = false;
            }),
          ),
          Effect.as(false),
        );
      const parkedChanged = yield* syncParkedSends(threadId).pipe(
        Effect.catch(partFailed("Failed to read the parked items a thread's messages carried")),
      );
      // Published as soon as its own transaction commits: the rest of the sync can wait seconds on the
      // decision judge, or fail, and neither may hold back a Sent (Sol round 3, S6).
      if (parkedChanged) yield* PubSub.publish(changes, threadId);
      const changed = yield* locks
        .withLock(
          threadId,
          Effect.all([
            // First, in its own transaction and published at once: a message sent after a rewind is
            // judged against the questions the transcript leaves open, and may wait on the judge.
            pruneRewound(threadId).pipe(
              Effect.tap((pruned) => (pruned ? PubSub.publish(changes, threadId) : Effect.void)),
            ),
            syncMessages(threadId).pipe(Effect.flatMap(unlessHeldBack)),
            // After the messages, so a card never closes a question before its reply is read. Each in its
            // own transaction: a failure here must not hide decisions already committed.
            syncCards(threadId).pipe(
              Effect.catch(partFailed("Failed to read answers on question cards")),
            ),
            syncArtifacts(threadId).pipe(
              Effect.flatMap(unlessHeldBack),
              Effect.catch(partFailed("Failed to sync thread artifacts")),
            ),
          ]).pipe(Effect.map((changes) => changes.some(Boolean))),
        )
        .pipe(Effect.mapError(fail("Could not read this thread's decisions.")));
      if (changed) yield* PubSub.publish(changes, threadId);
      return { changed: changed || parkedChanged, complete };
    });
    const sync: ThreadDecisions["Service"]["sync"] = (threadId) =>
      syncReporting(threadId).pipe(Effect.map(({ changed }) => changed));

    const snapshot = Effect.fn("ThreadDecisions.snapshot")(
      function* (threadId: ThreadId) {
        // Newest asking first (a reply, or one run's `ask` calls), its blocking questions first within it.
        const questions = yield* sql<QuestionRow>`
          SELECT * FROM (
            SELECT
              label, text, source_message_id AS "sourceMessageId", asked_at AS "askedAt", state,
              answer_text AS "answerText",
              answer_message_id AS "answerMessageId",
              resolved_at AS "resolvedAt",
              settled_by AS "settledBy",
              CASE WHEN settled_by = 'agent' THEN settled_how END AS "settledHow", kept_at AS "keptAt",
              origin, options_json AS "optionsJson", pick, reason, context, blocks,
              one_way AS "oneWay", matched_option AS "matchedOption", ${askingRun()} AS "askedInRun",
              ${askingReply()} AS "askedInRunReply", label_number
            FROM fork_thread_decision_questions
            WHERE thread_id = ${threadId}
          )
          ORDER BY
            MAX("askedAt") OVER (PARTITION BY COALESCE("askedInRun", "sourceMessageId")) DESC,
            COALESCE("askedInRun", "sourceMessageId"), blocks IS NULL, "askedAt" DESC, label_number ASC
        `;
        const decided = yield* sql<{
          readonly messageId: string;
          readonly ordinal: number;
          readonly text: string;
          readonly createdAt: string;
          readonly origin: "reply" | "tool";
        }>`
          SELECT message_id AS "messageId", ordinal, text, created_at AS "createdAt", origin
          FROM fork_thread_decided_without_asking
          WHERE thread_id = ${threadId}
          ORDER BY created_at DESC, ordinal ASC
          LIMIT ${THREAD_DECIDED_WITHOUT_ASKING_LIMIT}
        `;
        // A choice is vetoed once a message the user sent after its reply, and that reached (or waits to reach) the agent,
        // holds the panel's line `Veto: <text>`, trimmed as the panel reads its draft. One read for the
        // thread's messages with a veto line; the lines are matched here.
        const oldest = decided.at(-1)?.createdAt;
        const vetoes =
          oldest === undefined
            ? []
            : yield* sql<{ readonly createdAt: string; readonly text: string }>`
                SELECT message.created_at AS "createdAt",
                  json_extract(message.payload_json, '$.text') AS text
                FROM orchestration_v2_projection_messages AS message
                LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
                WHERE message.thread_id = ${threadId} AND message.role = 'user'
                  AND message.created_at > ${oldest}
                  AND ${userAuthored()}
                  AND ${reached()}
                  AND instr(json_extract(message.payload_json, '$.text'), ${VETO_PREFIX}) > 0
              `;
        const vetoLines = vetoes.map((message) => ({
          createdAt: message.createdAt,
          lines: new Set(message.text.split("\n").map((line) => line.trim())),
        }));
        const parkedRows = yield* sql<ThreadParkedItem>`
          SELECT * FROM (
            SELECT id, kind, text, state, parked_by AS "parkedBy", created_at AS "createdAt",
              updated_at AS "updatedAt", resolved_at AS "resolvedAt"
            FROM fork_thread_parked_items
            WHERE thread_id = ${threadId} AND state = 'open'
            ORDER BY created_at ASC, id ASC
          )
          UNION ALL
          SELECT * FROM (
            SELECT id, kind, text, state, parked_by AS "parkedBy", created_at AS "createdAt",
              updated_at AS "updatedAt", resolved_at AS "resolvedAt"
            FROM fork_thread_parked_items
            WHERE thread_id = ${threadId} AND state <> 'open'
            ORDER BY resolved_at DESC, id DESC
            LIMIT ${THREAD_PARKED_RESOLVED_LIMIT}
          )
        `;
        const parked = parkedRows.map((row) => ({
          ...row,
          // Stored in the new words (an older build may still write the old ones); said in the older
          // word, which every client reads (ThreadParkedItem's `kind`). No build writes any other; one
          // would show as the person's rather than vanish.
          kind: OLDER_KIND_WORD[parkKind(row.kind) ?? "me"],
        }));
        // Type names join here, so a name learned after a row was written still names it.
        const artifactRows = (hidden: boolean) => sql<ArtifactRow>`
          SELECT artifact.link_id AS id, artifact.url, artifact.title, artifact.description,
            artifact.source <> 'tool' AS "mentionedOnly",
            artifact.source = 'manual' AS "linkedByUser",
            artifact.updated_at AS "updatedAt",
            artifact.type_url AS "typeUrl", names.title AS "typeName",
            artifact.page_format AS "pageFormat", artifact.not_found_at AS "notFoundAt"
          FROM fork_thread_artifacts AS artifact
          LEFT JOIN fork_artifact_type_names AS names ON names.type_url = artifact.type_url
          WHERE artifact.thread_id = ${threadId}
            AND NOT (artifact.source = 'mention' AND (artifact.url IN ${sql.in([...CORE_ARTIFACT_TYPE_NAMES.keys()])}
              OR EXISTS (SELECT 1 FROM fork_artifact_type_names AS known
                WHERE known.type_url = artifact.url)))
            AND ${hidden ? sql`artifact.hidden_at IS NOT NULL` : sql`artifact.hidden_at IS NULL`}
          ORDER BY artifact.updated_at DESC, artifact.link_id ASC
          LIMIT ${THREAD_ARTIFACTS_LIMIT}
        `;
        const artifacts = yield* artifactRows(false);
        const hiddenArtifacts = yield* artifactRows(true);
        const [artifactCount] = yield* sql<{ readonly count: number; readonly hidden: number }>`
          SELECT COUNT(*) - COUNT(artifact.hidden_at) AS count, COUNT(artifact.hidden_at) AS hidden
          FROM fork_thread_artifacts AS artifact
          WHERE artifact.thread_id = ${threadId}
            AND NOT (artifact.source = 'mention' AND (artifact.url IN ${sql.in([...CORE_ARTIFACT_TYPE_NAMES.keys()])}
              OR EXISTS (SELECT 1 FROM fork_artifact_type_names AS known
                WHERE known.type_url = artifact.url)))
        `;
        // The newest person-typed message at or before the watermark; a card read before any message
        // leaves the watermark at ('', ''), which passes none.
        const [lastTypedRead] = yield* sql<{ readonly messageId: string }>`
          SELECT message.message_id AS "messageId"
          FROM orchestration_v2_projection_messages AS message
          JOIN fork_thread_decision_sync AS sync ON sync.thread_id = message.thread_id
          WHERE message.thread_id = ${threadId} AND message.role = 'user' AND ${userAuthored()}
            AND (message.created_at, message.message_id) <= (sync.after_created_at, sync.after_message_id)
          ORDER BY message.created_at DESC, message.message_id DESC
          LIMIT 1
        `;
        // Offered until the thread's read-back ran: open questions asked before the judge took over.
        const [readBack] = yield* sql<{ readonly count: number }>`
          SELECT COUNT(*) AS count
          FROM fork_thread_decision_questions AS question
          JOIN fork_decision_judge_cutoff AS cutoff ON question.asked_at < cutoff.judged_from
          WHERE question.thread_id = ${threadId} AND question.state = 'open'
            AND NOT EXISTS (
              SELECT 1 FROM fork_thread_decision_sync AS sync
              WHERE sync.thread_id = question.thread_id AND sync.read_back_at IS NOT NULL
            )
        `;
        // In transcript order. A rewound message's pin is left out here, as setPinned refuses one, before
        // pruneRewound deletes it at the next sync; the inner join drops one whose message the projection
        // no longer holds.
        const pinnedMessages = yield* sql<{
          readonly messageId: string;
          readonly role: ThreadPinnedMessage["role"];
          readonly text: string | null;
          readonly createdAt: string;
          readonly pinnedBy: string;
        }>`
          SELECT message.message_id AS "messageId", message.role,
            json_extract(message.payload_json, '$.text') AS text,
            message.created_at AS "createdAt", pin.pinned_by AS "pinnedBy"
          FROM fork_thread_pinned_messages AS pin
          JOIN orchestration_v2_projection_messages AS message
            ON message.message_id = pin.message_id AND message.thread_id = pin.thread_id
          LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
          WHERE pin.thread_id = ${threadId} AND pin.kind = 'message' AND ${inTranscript()}
        `;
        // Fork (Agent pins): a `sent` pin's text is the send_to_user call's output, while its run stays.
        const pinnedSent = yield* sql<{
          readonly messageId: string;
          readonly payload: string;
          readonly createdAt: string;
          readonly pinnedBy: string;
        }>`
          SELECT item.turn_item_id AS "messageId", item.payload_json AS payload,
            COALESCE(json_extract(item.payload_json, '$.startedAt'), item.updated_at) AS "createdAt",
            pin.pinned_by AS "pinnedBy"
          FROM fork_thread_pinned_messages AS pin
          JOIN orchestration_v2_projection_turn_items AS item
            ON item.turn_item_id = pin.message_id AND item.thread_id = pin.thread_id
          LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
          WHERE pin.thread_id = ${threadId} AND pin.kind = 'sent' AND ${inTranscript()}
        `;
        const pinned = [
          ...pinnedMessages.map((row) => ({ ...row, kind: "message" as const })),
          ...pinnedSent.flatMap(({ payload, ...row }) => {
            const sent = sentItemOf(payload);
            return sent === undefined
              ? []
              : [{ ...row, role: "assistant" as const, text: sent.text, kind: "sent" as const }];
          }),
        ].toSorted((a, b) =>
          a.createdAt === b.createdAt
            ? a.messageId.localeCompare(b.messageId)
            : a.createdAt < b.createdAt
              ? -1
              : 1,
        );
        // In transcript order; a rewound reply's are left out here before pruneRewound deletes them. A line
        // written before its question closed is filtered, not cleared, so it warns again if the question
        // reopens; one written after (another pick on an answered `ask` question) still warns. Every closing
        // sets `resolved_at`.
        const unreadLines = yield* sql<{
          readonly messageId: string;
          readonly createdAt: string;
          readonly lineNumber: number;
          readonly label: string;
          readonly line: string;
          readonly origin: "reply" | "tool" | null;
        }>`
          SELECT unread.message_id AS "messageId", message.created_at AS "createdAt",
            unread.line_number AS "lineNumber", unread.label, unread.line, question.origin
          FROM fork_thread_decision_finder_lines AS unread
          JOIN orchestration_v2_projection_messages AS message
            ON message.message_id = unread.message_id AND message.thread_id = unread.thread_id
          LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
          LEFT JOIN fork_thread_decision_questions AS question
            ON question.thread_id = unread.thread_id AND question.label = unread.label
          WHERE unread.thread_id = ${threadId} AND unread.state = 'unread' AND ${inTranscript()}
            AND (question.state IS NULL OR question.state = 'open'
              OR message.created_at > question.resolved_at)
          ORDER BY message.created_at, message.message_id, unread.line_number
        `;
        return {
          threadId,
          questions: questions.map((row): ThreadDecisionQuestion => ({
            label: row.label,
            ...(row.origin === "tool"
              ? {
                  ...askedParts(row.label, row.text, row.pick ?? "", row.reason ?? ""),
                  pick: row.pick ?? "",
                  reason: row.reason ?? "",
                }
              : splitQuestion(row.text)),
            sourceMessageId: MessageId.make(row.sourceMessageId),
            askedAt: row.askedAt,
            state: row.state,
            // A withdrawal's sentence, or "Replaced by Q<n>", is shown whole, never cut at a label it names.
            answerText:
              row.answerText === null
                ? null
                : row.settledHow === null
                  ? answerPreview(row.answerText, row.label)
                  : preview(row.answerText),
            answerMessageId:
              row.answerMessageId === null ? null : MessageId.make(row.answerMessageId),
            resolvedAt: row.resolvedAt,
            settledByAgent: row.settledBy === "agent",
            origin: row.origin,
            options: optionsOf(row.optionsJson),
            context: row.context,
            blocks: row.blocks,
            oneWay: row.oneWay === 1,
            matchedOption: row.matchedOption,
            askedInRun: row.askedInRun,
            askedInRunReply:
              row.askedInRunReply === null ? null : MessageId.make(row.askedInRunReply),
            settledHow: row.settledHow,
            staleAfter: row.state === "open" ? staleAfter(row.askedAt, row.keptAt) : null,
          })),
          decidedWithoutAsking: decided.map((row) => ({
            ...row,
            messageId: MessageId.make(row.messageId),
            vetoed: vetoLines.some(
              (message) =>
                message.createdAt > row.createdAt && message.lines.has(`${VETO_PREFIX}${row.text}`),
            ),
          })),
          openCount: questions.filter((row) => row.state === "open").length,
          parked,
          parkedOpenCount: parked.filter((item) => item.state === "open").length,
          artifacts: artifacts.map(toThreadArtifact),
          artifactCount: artifactCount?.count ?? 0,
          hiddenArtifacts: hiddenArtifacts.map(toThreadArtifact),
          hiddenArtifactCount: artifactCount?.hidden ?? 0,
          lastTypedMessageRead:
            lastTypedRead === undefined ? null : MessageId.make(lastTypedRead.messageId),
          readBackCount: readBack?.count ?? 0,
          readBack: readBacks.get(threadId)?.progress ?? null,
          pinned: pinned.map((row): ThreadPinnedMessage => ({
            messageId: MessageId.make(row.messageId),
            role: row.role,
            firstLine: firstLineOf(row.text ?? ""),
            createdAt: row.createdAt,
            pinnedBy: row.pinnedBy === "agent" ? "agent" : "user",
            kind: row.kind,
          })),
          unreadLines: unreadLines.flatMap(({ origin, ...row }): ThreadDecisionUnreadLine[] => {
            const kind = unreadLineKind(origin, row.line);
            return kind === undefined
              ? []
              : [{ ...row, messageId: MessageId.make(row.messageId), kind }];
          }),
        };
      },
      NodeSqliteClient.readOnly,
      Effect.mapError(fail("Could not read this thread's decisions.")),
    );

    const subscribe = (threadId: ThreadId) =>
      Stream.unwrap(
        Effect.gen(function* () {
          // Subscribes before reading, then backfills replies written while another build ran, in the
          // background: messages sent since the judge took over are each judged, which can take seconds,
          // and the panel shows the current rows meanwhile. It runs in the service's scope, so a client
          // leaving does not cut the backlog short; what it changes publishes as usual.
          const subscription = yield* PubSub.subscribe(changes);
          yield* sync(threadId).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Failed to sync thread decisions", { threadId, cause }),
            ),
            Effect.forkIn(scope),
          );
          return Stream.concat(
            Stream.fromEffect(snapshot(threadId)),
            Stream.fromSubscription(subscription).pipe(
              Stream.filter((changed) => changed === threadId),
              Stream.mapEffect(() => snapshot(threadId)),
            ),
          );
        }),
      );

    // A question asked again since the user saw it (a new source message) is not the one they reopen.
    // One already open, asked again or reopened elsewhere, is what Reopen asks for, so it succeeds.
    const reopen = Effect.fn("ThreadDecisions.reopen")(function* (
      input: ThreadDecisionQuestionInput,
    ) {
      const state = yield* locks
        .withLock(
          input.threadId,
          Effect.gen(function* () {
            // Kept from now: Undo on a question asked long ago must not show it stale at once.
            const now = DateTime.formatIso(yield* DateTime.now);
            const reopened = yield* sql`
              UPDATE fork_thread_decision_questions
              SET state = 'open', answer_text = NULL, answer_message_id = NULL, resolved_at = NULL,
                settled_by = NULL, settled_how = NULL, settled_in = NULL, matched_option = NULL,
                kept_at = ${now}
              WHERE thread_id = ${input.threadId} AND label = ${input.label}
                AND source_message_id = ${input.sourceMessageId} AND state <> 'open'
              RETURNING label
            `;
            if (reopened.length > 0) {
              const reading = readBacks.get(input.threadId);
              if (reading?.progress.running === true) reading.reopened.add(input.label);
              return "reopened";
            }
            const [current] = yield* sql<{ readonly state: string }>`
              SELECT state FROM fork_thread_decision_questions
              WHERE thread_id = ${input.threadId} AND label = ${input.label}
            `;
            if (current === undefined) return "unknown";
            return current.state === "open" ? "alreadyOpen" : "askedAgain";
          }),
        )
        .pipe(Effect.mapError(fail(`Could not reopen ${input.label}.`)));
      if (state === "unknown") {
        return yield* new ThreadDecisionsError({
          message: `${input.label} is not a question in this thread.`,
        });
      }
      if (state === "askedAgain") {
        return yield* new ThreadDecisionsError({
          message: `${input.label} was asked again since; nothing was reopened.`,
        });
      }
      if (state === "reopened") yield* PubSub.publish(changes, input.threadId);
    });

    // Not under the thread's lock, unlike Reopen: it would wait out a judge call (up to 20 s). A sync's
    // closings write only open questions, so none lands on a dismissed one; its re-ask upsert does reopen
    // one, by design, as it reopens any closed question. A question asked again since the user saw it
    // (a new source message) is refused, so a re-ask racing the click is not dismissed unseen.
    const dismiss = Effect.fn("ThreadDecisions.dismiss")(function* (
      input: ThreadDecisionQuestionInput,
    ) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const dismissed = yield* sql`
        UPDATE fork_thread_decision_questions
        SET state = 'dismissed', answer_text = NULL, answer_message_id = NULL, resolved_at = ${now},
          settled_by = NULL, settled_how = NULL, settled_in = NULL
        WHERE thread_id = ${input.threadId} AND label = ${input.label}
          AND source_message_id = ${input.sourceMessageId} AND state = 'open'
        RETURNING label
      `.pipe(Effect.mapError(fail(`Could not dismiss ${input.label}.`)));
      if (dismissed.length === 0) {
        return yield* new ThreadDecisionsError({
          message: `${input.label} is no longer open as shown (closed, or asked again); nothing was dismissed.`,
        });
      }
      yield* PubSub.publish(changes, input.threadId);
    });

    // Not under the thread's lock, as Dismiss. Only an open question is kept: one closed since the badge
    // showed has nothing to keep.
    const keepQuestion = Effect.fn("ThreadDecisions.keepQuestion")(function* (
      input: ThreadDecisionKeepInput,
    ) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const kept = yield* sql`
        UPDATE fork_thread_decision_questions SET kept_at = ${now}
        WHERE thread_id = ${input.threadId} AND label = ${input.label} AND state = 'open'
        RETURNING label
      `.pipe(Effect.mapError(fail(`Could not keep ${input.label}.`)));
      if (kept.length === 0) {
        return yield* new ThreadDecisionsError({
          message: `${input.label} is no longer open; nothing was kept.`,
        });
      }
      yield* PubSub.publish(changes, input.threadId);
    });

    const refuseUnlessMain = Effect.fn("ThreadDecisions.refuseUnlessMain")(function* (
      threadId: ThreadId,
    ) {
      const role = yield* threadRole(threadId).pipe(
        Effect.mapError(fail("Could not read this thread.")),
      );
      if (role === "main") return;
      return yield* new ThreadDecisionsError({
        message: role === "missing" ? "This thread was not found." : QUESTION_REFUSAL[role],
      });
    });

    // The thread's newest messages the user typed that reached the agent, newest first.
    const newestTyped = (threadId: ThreadId, limit: number) =>
      sql<{ readonly id: string; readonly createdAt: string }>`
        SELECT message.message_id AS id, message.created_at AS "createdAt"
        FROM orchestration_v2_projection_messages AS message
        LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
        WHERE message.thread_id = ${threadId} AND ${typedToAgent()}
        ORDER BY message.created_at DESC, message.message_id DESC
        LIMIT ${limit}
      `;

    // Open first in asking order, those that block something first within one asking; then the newest closed.
    const agentQuestions = Effect.fn("ThreadDecisions.agentQuestions")(function* (
      threadId: ThreadId,
    ) {
      yield* refuseUnlessMain(threadId);
      return yield* Effect.gen(function* () {
        const columns = sql`label, text, state, source_message_id AS "askedIn", asked_at AS "askedAt",
          origin, options_json AS "optionsJson", pick, answer_text AS "answerText",
          answer_message_id AS "answerMessageId", matched_option AS "matchedOption",
          settled_by AS "settledBy"`;
        const rows = yield* sql<
          Pick<
            AgentQuestion,
            "label" | "text" | "state" | "askedIn" | "askedAt" | "answerMessageId"
          > &
            Pick<QuestionRow, "origin" | "optionsJson" | "pick" | "matchedOption" | "settledBy"> & {
              readonly answerText: string | null;
            }
        >`
          SELECT * FROM (
            SELECT ${columns}
            FROM fork_thread_decision_questions
            WHERE thread_id = ${threadId} AND state = 'open'
            ORDER BY
              MIN(asked_at) OVER (PARTITION BY COALESCE(${askingRun()}, source_message_id)),
              COALESCE(${askingRun()}, source_message_id), blocks IS NULL, asked_at, label_number
          )
          UNION ALL
          SELECT * FROM (
            SELECT ${columns}
            FROM fork_thread_decision_questions
            WHERE thread_id = ${threadId} AND state <> 'open'
            ORDER BY resolved_at DESC, label_number
            LIMIT ${AGENT_QUESTIONS_CLOSED_LIMIT}
          )
        `;
        const revisions = yield* sql<{
          readonly label: string;
          readonly askedIn: string;
          readonly askedAt: string;
          readonly text: string;
        }>`
          SELECT label, asked_in AS "askedIn", asked_at AS "askedAt", text
          FROM fork_thread_decision_question_revisions
          WHERE thread_id = ${threadId}
          ORDER BY revision
        `;
        // The newest few after an open question's asking are among the thread's newest few: one read serves all.
        const typed = rows.some((row) => row.state === "open")
          ? yield* newestTyped(threadId, TYPED_SINCE_LIMIT)
          : [];
        return rows.map((row): AgentQuestion => ({
          label: row.label,
          text: row.text,
          state: row.state,
          askedIn: row.askedIn,
          askedAt: row.askedAt,
          origin: row.origin,
          options: optionsOf(row.optionsJson),
          pick: row.origin === "tool" ? (row.pick ?? "") : splitQuestion(row.text).pick,
          answer: answerForAgent(row),
          answerMessageId: row.answerMessageId,
          typedSince:
            row.state === "open"
              ? typed.filter((message) => message.createdAt > row.askedAt).map(({ id }) => id)
              : [],
          matchedOption: row.matchedOption,
          answeredBy: row.state === "open" ? null : row.settledBy === "agent" ? "agent" : "user",
          revisions: revisions
            .filter((revision) => revision.label === row.label)
            .map(({ label: _label, ...revision }) => revision),
        }));
      }).pipe(Effect.mapError(fail("Could not list this thread's questions.")));
    });

    // Outside the thread's lock, as Dismiss: a closed question is reported first (the parser often closed it
    // already), then a re-ask since listing is refused. The words are quoted from a message the user typed
    // that reached the agent; a cited one may predate the question (a preference stated early), an omitted
    // one is the newest since it was asked.
    const settle = Effect.fn("ThreadDecisions.settle")(function* (input: ThreadQuestionSettlement) {
      yield* refuseUnlessMain(input.threadId);
      const now = DateTime.formatIso(yield* DateTime.now);
      const outcome = yield* Effect.gen(function* () {
        const [current] = yield* sql<{
          readonly label: string;
          readonly state: string;
          readonly askedIn: string;
          readonly askedAt: string;
          readonly answerText: string | null;
          readonly answerMessageId: string | null;
          readonly settledBy: string | null;
        }>`
          SELECT label, state, source_message_id AS "askedIn", asked_at AS "askedAt",
            answer_text AS "answerText", answer_message_id AS "answerMessageId", settled_by AS "settledBy"
          FROM fork_thread_decision_questions
          WHERE thread_id = ${input.threadId} AND label = ${input.label}
        `;
        if (current === undefined) return "unknown" as const;
        if (current.state !== "open") return { alreadyClosed: alreadyClosed(current) } as const;
        if (current.askedIn !== input.askedIn) return "askedAgain" as const;
        let source: string | null = null;
        if (input.action === "answer") {
          if (input.source === undefined) {
            const [newest] = yield* newestTyped(input.threadId, 1);
            if (newest === undefined || newest.createdAt <= current.askedAt)
              return "nothingSince" as const;
            source = newest.id;
          } else source = input.source;
          const [typed] = yield* sql<{ readonly text: string | null }>`
            SELECT json_extract(message.payload_json, '$.text') AS text
            FROM orchestration_v2_projection_messages AS message
            LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
            WHERE message.thread_id = ${input.threadId} AND message.message_id = ${source}
              AND ${typedToAgent()}
          `;
          if (typed === undefined) return { notTyped: source } as const;
          if (!quotes(typed.text ?? "", input.words))
            return { notQuoted: source, newest: input.source === undefined } as const;
        }
        const [state, text] =
          input.action === "answer"
            ? (["answered", input.words] as const)
            : (["dropped", input.reason] as const);
        // The row is still as read: a write transaction begins IMMEDIATE (nodeSqliteClient).
        yield* sql`
          UPDATE fork_thread_decision_questions
          SET state = ${state}, answer_text = ${text}, answer_message_id = ${source},
            resolved_at = ${now}, settled_by = 'agent', settled_how = NULL, settled_in = NULL
          WHERE thread_id = ${input.threadId} AND label = ${input.label}
        `;
        yield* matchOptions(input.threadId);
        // An omitted source was read here, so the agent is told which message it cited.
        return {
          settled: input.action === "answer" && input.source === undefined ? source : null,
        } as const;
      }).pipe(sql.withTransaction, Effect.mapError(fail(`Could not settle ${input.label}.`)));
      const label = input.label;
      if (typeof outcome === "object" && "settled" in outcome) {
        yield* PubSub.publish(changes, input.threadId);
        const citing = outcome.settled === null ? "" : `, citing ${outcome.settled}`;
        return `${label} is closed in the user's Tracker as settled by you${citing}; they can undo it there.`;
      }
      if (typeof outcome === "object" && "alreadyClosed" in outcome) return outcome.alreadyClosed;
      return yield* new ThreadDecisionsError({
        message:
          outcome === "unknown"
            ? `not settled: ${label} is not a question in this thread.`
            : outcome === "askedAgain"
              ? `not settled: ${label} was asked again since you listed it; list again.`
              : outcome === "nothingSince"
                ? `not settled: the user typed nothing that reached you since ${label} was asked; cite the message that answers it as \`source\`.`
                : "notTyped" in outcome
                  ? `not settled: ${outcome.notTyped} is not a message the user typed in this thread that reached you; cite the user's own message.`
                  : outcome.newest
                    ? `not settled: \`words\` are not in ${outcome.notQuoted}, the user's newest message since ${label} was asked; quote their words from it, or cite another from \`typedSince\` as \`source\`.`
                    : `not settled: \`words\` are not in ${outcome.notQuoted}; quote the user's own words from it.`,
      });
    });

    // The run that called a tool now: the thread's newest run that started and has not ended. Its id ties what
    // `ask` and `decided` record to the transcript (a rewind of it takes them out); its ordinal is what a
    // re-ask can have seen. None when the call comes from no running run.
    const callerRun = (threadId: ThreadId) =>
      sql<{ readonly runId: string; readonly ordinal: number }>`
        SELECT run_id AS "runId", ordinal FROM orchestration_v2_projection_runs
        WHERE thread_id = ${threadId} AND json_extract(payload_json, '$.startedAt') IS NOT NULL
          AND ${sql.in("status", [...ENDED_RUN_STATUSES])} IS NOT 1
        ORDER BY ordinal DESC
        LIMIT 1
      `.pipe(Effect.map(([run]) => run));

    // t3_question's `ask` (FORK.md, "Asked through t3_question"): it never waits, so it takes no thread lock (a
    // judge call can hold it 20 s). One transaction numbers and writes the rows, so no sync takes a label between
    // them: past the highest the thread holds, asked in text or here, or named on a warned line. A reply not yet
    // synced can still hold one (FORK.md's known limit (a)).
    const ask = Effect.fn("ThreadDecisions.ask")(function* (input: ThreadQuestionAsk) {
      yield* refuseUnlessMain(input.threadId);
      const problem = askProblem(input.questions);
      if (problem !== undefined) {
        return yield* new ThreadDecisionsError({ message: `not asked:\n${problem}` });
      }
      const { threadId } = input;
      const now = DateTime.formatIso(yield* DateTime.now);
      const askedIn = newCallId();
      const outcome = yield* Effect.gen(function* () {
        const run = yield* callerRun(threadId);
        const reasked = input.questions.flatMap((q) => (q.label === undefined ? [] : [q.label]));
        // `replaces` names only this thread's open questions; askProblem refused a repeat and a label the
        // call asks itself. Refused here, before any write, so no call ends half-replaced.
        const replaced = input.questions.flatMap((q) => q.replaces ?? []);
        const named = [...reasked, ...replaced];
        const known = new Map(
          (named.length === 0
            ? []
            : yield* sql<{
                readonly label: string;
                readonly origin: string;
                readonly state: string;
              }>`
                SELECT label, origin, state FROM fork_thread_decision_questions
                WHERE thread_id = ${threadId} AND ${sql.in("label", named)}
              `
          ).map((row) => [row.label, row]),
        );
        const refused = [
          ...reasked.flatMap((label) =>
            known.get(label)?.origin === "tool"
              ? []
              : known.has(label)
                ? [
                    `${label} was asked in a reply; ask it again there, or ask a new question without \`label\`.`,
                  ]
                : [
                    `${label} is not a question you asked in this thread; leave \`label\` out to ask a new one.`,
                  ],
          ),
          ...replaced.flatMap((label) => {
            const state = known.get(label)?.state;
            return state === undefined
              ? [
                  `replaces: ${label} is not a question in this thread; name only this thread's open questions.`,
                ]
              : state === "open"
                ? []
                : [`replaces: ${label} is already ${state}; it needs no replacing.`];
          }),
        ];
        if (refused.length > 0) return { refused: refused.join("\n") } as const;
        const [highest] = yield* sql<{ readonly number: number | null }>`
          SELECT MAX(number) AS number FROM (
            SELECT label_number AS number FROM fork_thread_decision_questions WHERE thread_id = ${threadId}
            UNION ALL
            SELECT CAST(substr(label, 2) AS INTEGER) FROM fork_thread_decision_finder_lines
            WHERE thread_id = ${threadId}
          )
        `;
        let next = (highest?.number ?? 0) + 1;
        const asked: AskedQuestion[] = [];
        for (const question of input.questions) {
          const q = trimmedAsk(question);
          const label = question.label ?? `Q${next++}`;
          // A re-ask leaves a question that a message the calling run could not have seen closed (a later
          // run's, or one still queued, with or without a calling run: applyRows' rule for a reply) exactly as it is, with no revision: that
          // answer was given to the wording it holds. The result gives the answer instead.
          if (question.label !== undefined) {
            const [kept] = yield* sql<{
              readonly state: ThreadDecisionQuestion["state"];
              readonly askedIn: string;
              readonly answerText: string | null;
              readonly settledBy: string | null;
            }>`
              SELECT state, source_message_id AS "askedIn", answer_text AS "answerText",
                settled_by AS "settledBy"
              FROM fork_thread_decision_questions
              WHERE thread_id = ${threadId} AND label = ${label} AND state <> 'open'
                AND EXISTS (
                  SELECT 1
                  FROM orchestration_v2_projection_messages AS answer
                  JOIN orchestration_v2_projection_runs AS answer_run
                    ON answer_run.run_id = answer.run_id
                  WHERE answer.message_id = fork_thread_decision_questions.answer_message_id
                    AND (${run === undefined ? sql`0` : sql`answer_run.ordinal > ${run.ordinal}`}
                      OR answer_run.status = 'queued')
                )
            `;
            // Its `replaces` close nothing: no new wording asks in their place.
            if (kept !== undefined) {
              asked.push({
                label,
                askedIn: kept.askedIn,
                state: kept.state,
                answer: answerForAgent({ label, ...kept }),
                replaced: [],
              });
              continue;
            }
          }
          // `settled_in` names this call, so a rewind of its run reopens them (pruneRewound).
          for (const old of question.replaces ?? []) {
            yield* sql`
              UPDATE fork_thread_decision_questions
              SET state = 'dropped', answer_text = ${`Replaced by ${label}`}, answer_message_id = NULL,
                resolved_at = ${now}, settled_by = 'agent', settled_how = 'replaced',
                settled_in = ${askedIn}
              WHERE thread_id = ${threadId} AND label = ${old}
            `;
          }
          const text = askedText(label, q);
          const optionsJson = q.options === null ? null : encodeOptions(q.options);
          const oneWay = q.oneWay ? 1 : 0;
          const [revision] = yield* sql<{ readonly last: number | null }>`
            SELECT MAX(revision) AS last FROM fork_thread_decision_question_revisions
            WHERE thread_id = ${threadId} AND label = ${label}
          `;
          yield* sql`
            INSERT INTO fork_thread_decision_question_revisions (
              thread_id, label, revision, asked_in, run_id, asked_at, text, options_json, pick, reason,
              context, blocks, one_way
            ) VALUES (
              ${threadId}, ${label}, ${(revision?.last ?? 0) + 1}, ${askedIn}, ${run?.runId ?? null},
              ${now}, ${text}, ${optionsJson}, ${q.pick}, ${q.reason}, ${q.context}, ${q.blocks},
              ${oneWay}
            )
          `;
          if (question.label === undefined) {
            yield* sql`
              INSERT INTO fork_thread_decision_questions (
                thread_id, label, label_number, text, source_message_id, asked_at, state, origin,
                options_json, pick, reason, context, blocks, one_way
              ) VALUES (
                ${threadId}, ${label}, ${Number(label.slice(1))}, ${text}, ${askedIn}, ${now}, 'open',
                'tool', ${optionsJson}, ${q.pick}, ${q.reason}, ${q.context}, ${q.blocks}, ${oneWay}
              )
            `;
            asked.push({
              label,
              askedIn,
              state: "open",
              answer: null,
              replaced: question.replaces ?? [],
            });
            continue;
          }
          // Any other re-ask takes the new wording and reopens the question.
          yield* sql`
            UPDATE fork_thread_decision_questions
            SET text = ${text}, source_message_id = ${askedIn}, asked_at = ${now},
              options_json = ${optionsJson}, pick = ${q.pick}, reason = ${q.reason},
              context = ${q.context}, blocks = ${q.blocks}, one_way = ${oneWay}, state = 'open',
              answer_text = NULL, answer_message_id = NULL, resolved_at = NULL, settled_by = NULL,
              settled_how = NULL, settled_in = NULL, matched_option = NULL
            WHERE thread_id = ${threadId} AND label = ${label}
          `;
          // A warning of a line asking this label is answered by this asking, as a reply's asking clears it.
          yield* sql`
            UPDATE fork_thread_decision_finder_lines SET state = 'cleared', cleared_by = ${askedIn}
            WHERE thread_id = ${threadId} AND label = ${label} AND state = 'unread'
          `;
          asked.push({
            label,
            askedIn,
            state: "open",
            answer: null,
            replaced: question.replaces ?? [],
          });
        }
        return { asked } as const;
      }).pipe(sql.withTransaction, Effect.mapError(fail("Could not record these questions.")));
      if ("refused" in outcome) {
        return yield* new ThreadDecisionsError({ message: `not asked:\n${outcome.refused}` });
      }
      yield* PubSub.publish(changes, threadId);
      return outcome.asked;
    });

    // t3_question's `decided`: choices made without asking, recorded as a reply's "Decided without asking"
    // section is, under the call's own id (no message names them), with the calling run for a rewind.
    const decided = Effect.fn("ThreadDecisions.decided")(function* (input: {
      readonly threadId: ThreadId;
      readonly items: ReadonlyArray<string>;
    }) {
      yield* refuseUnlessMain(input.threadId);
      const problem = decidedProblem(input.items);
      if (problem !== undefined) {
        return yield* new ThreadDecisionsError({ message: `not recorded:\n${problem}` });
      }
      const now = DateTime.formatIso(yield* DateTime.now);
      const askedIn = newCallId();
      yield* Effect.gen(function* () {
        const run = yield* callerRun(input.threadId);
        for (const [ordinal, text] of input.items.entries()) {
          yield* sql`
            INSERT INTO fork_thread_decided_without_asking (
              thread_id, message_id, ordinal, text, created_at, origin, run_id
            ) VALUES (
              ${input.threadId}, ${askedIn}, ${ordinal}, ${text.trim()}, ${now}, 'tool',
              ${run?.runId ?? null}
            )
          `;
        }
      }).pipe(sql.withTransaction, Effect.mapError(fail("Could not record these choices.")));
      yield* PubSub.publish(changes, input.threadId);
    });

    // The messages a read-back judges: what the sync read from before the judge took over, typed by a
    // person, reaching the agent, and after the first question still open from then. Or why there are none.
    const readBackMessages = Effect.fn("ThreadDecisions.readBackMessages")(function* (
      threadId: ThreadId,
    ) {
      const [state] = yield* sql<{
        readonly judgedFrom: string;
        readonly readBackAt: string | null;
        readonly afterCreatedAt: string | null;
        readonly afterMessageId: string | null;
      }>`
        SELECT cutoff.judged_from AS "judgedFrom", sync.read_back_at AS "readBackAt",
          sync.after_created_at AS "afterCreatedAt", sync.after_message_id AS "afterMessageId"
        FROM fork_decision_judge_cutoff AS cutoff
        LEFT JOIN fork_thread_decision_sync AS sync ON sync.thread_id = ${threadId}
      `;
      if (state === undefined || state.afterCreatedAt === null) return "nothing" as const;
      if (state.readBackAt !== null) return "done" as const;
      const [first] = yield* sql<{ readonly askedAt: string | null }>`
        SELECT MIN(asked_at) AS "askedAt" FROM fork_thread_decision_questions
        WHERE thread_id = ${threadId} AND state = 'open' AND asked_at < ${state.judgedFrom}
      `;
      if (first?.askedAt == null) return "nothing" as const;
      return yield* sql<{
        readonly messageId: string;
        readonly createdAt: string;
        readonly text: string;
      }>`
        SELECT message.message_id AS "messageId", message.created_at AS "createdAt",
          json_extract(message.payload_json, '$.text') AS text
        FROM orchestration_v2_projection_messages AS message
        LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
        WHERE message.thread_id = ${threadId} AND message.role = 'user' AND ${userAuthored()}
          AND json_extract(message.payload_json, '$.text') IS NOT NULL
          AND ${reached()}
          AND message.created_at < ${state.judgedFrom}
          AND (message.created_at, message.message_id) <=
            (${state.afterCreatedAt}, ${state.afterMessageId})
          AND message.created_at > ${first.askedAt}
        ORDER BY message.created_at, message.message_id
      `;
    });

    // The judge over `readBackMessages`, on the owner's click only (MAIN-129: a model call per message). In
    // the service's scope, as `subscribe`'s sync, so a reload does not cut it short; the snapshot's
    // `readBack` carries its progress to every client. Locked per message, so a send waits for one judge
    // call. What the owner reopens meanwhile stays open (`reopened`); a reopen before it is not told apart.
    const readBack = Effect.fn("ThreadDecisions.readBack")(function* (threadId: ThreadId) {
      const reading: { progress: ThreadDecisionsReadBack; readonly reopened: Set<string> } = {
        progress: { running: true, read: 0, total: 0, closed: 0, error: null },
        reopened: new Set(),
      };
      const progress = (change: Partial<ThreadDecisionsReadBack>) =>
        Effect.suspend(() => {
          reading.progress = { ...reading.progress, ...change };
          return PubSub.publish(changes, threadId);
        });
      // A message the judge gave no verdict on does not count as read: the rules read it on its first
      // pass, and recording the read-back without the judge would end the offer for nothing (C-P1-1).
      const judgeAll = Effect.fn("ThreadDecisions.readBack.judgeAll")(
        function* (
          messages: ReadonlyArray<
            Pick<MessageRow, "messageId" | "createdAt"> & { readonly text: string }
          >,
        ) {
          let unanswered = 0;
          for (const row of messages) {
            const closedNow = yield* locks.withLock(
              threadId,
              Effect.gen(function* () {
                // A rewind since the list was read (its sync waits on this lock between two messages).
                const [kept] = yield* sql`
                  SELECT 1 FROM orchestration_v2_projection_messages AS message
                  LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
                  WHERE message.message_id = ${row.messageId} AND ${inTranscript()}
                `;
                if (kept === undefined) return 0;
                const found = yield* closingOf(threadId, row, true, reading.reopened);
                if (found === undefined) return 0;
                if (!found.judged) {
                  unanswered += 1;
                  return 0;
                }
                return yield* applyClosing(threadId, row, found.closing).pipe(sql.withTransaction);
              }),
            );
            yield* progress({
              read: reading.progress.read + 1,
              closed: reading.progress.closed + closedNow,
            });
          }
          if (unanswered > 0) {
            return `${unanswered} of ${messages.length} messages got no answer from the judge; nothing recorded, try again.`;
          }
          const now = DateTime.formatIso(yield* DateTime.now);
          yield* sql`
            UPDATE fork_thread_decision_sync SET read_back_at = ${now} WHERE thread_id = ${threadId}
          `;
          return null;
        },
        Effect.catchCause((cause) =>
          Effect.logWarning("Thread decisions read-back failed", { threadId, cause }).pipe(
            Effect.as("Could not read this thread's earlier messages."),
          ),
        ),
        Effect.flatMap((error) => progress({ running: false, error })),
        Effect.map(() => reading.progress),
      );
      // Uninterruptible from the check and the claim to the fork, so a request dropped in between still
      // forks the run; any other end before the fork (nothing to read, an SQL error, a defect) gives the
      // claim back and publishes it, so no client is left showing a run that is not there.
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const previous = readBacks.get(threadId);
          if (previous?.progress.running === true) {
            return yield* new ThreadDecisionsError({
              message: "This thread's earlier messages are already being read.",
            });
          }
          readBacks.set(threadId, reading);
          return yield* Effect.gen(function* () {
            const messages = yield* readBackMessages(threadId).pipe(
              Effect.mapError(fail("Could not read this thread's earlier messages.")),
            );
            if (typeof messages === "string") {
              return yield* new ThreadDecisionsError({
                message:
                  messages === "done"
                    ? "This thread's earlier messages were already read."
                    : "No open question in this thread was asked before the judge took over.",
              });
            }
            yield* progress({ total: messages.length });
            return yield* restore(judgeAll(messages)).pipe(Effect.forkIn(scope));
          }).pipe(
            Effect.onError(() =>
              Effect.suspend(() => {
                if (previous === undefined) readBacks.delete(threadId);
                else readBacks.set(threadId, previous);
                return PubSub.publish(changes, threadId);
              }),
            ),
          );
        }),
      );
    });

    const refusePlaceholder = (text: string) =>
      isPlaceholder(text)
        ? Effect.fail(new ThreadDecisionsError({ message: PLACEHOLDER_PARK_MESSAGE }))
        : Effect.void;

    const park = Effect.fn("ThreadDecisions.park")(function* (input: ThreadParkRequest) {
      if (input.items.length === 0) {
        return yield* new ThreadDecisionsError({ message: "Nothing to park." });
      }
      yield* Effect.forEach(input.items, (item) => refusePlaceholder(item.text), {
        discard: true,
      });
      const now = DateTime.formatIso(yield* DateTime.now);
      const parked = yield* Effect.gen(function* () {
        // Every park passes here (the Parked tab's field, t3_park, any client), not only `/park`'s.
        const role = yield* threadRole(input.threadId);
        if (role !== "main") return role;
        // In the transaction, so a move that starts after this check reads the rows this writes
        // (ThreadHandoff.departOnce reads them once departing).
        const moved = yield* threadMove(input.threadId);
        if (moved !== null) return moved;
        for (const item of input.items) {
          yield* sql`
            INSERT INTO fork_thread_parked_items (
              thread_id, kind, text, state, parked_by, created_at, updated_at
            ) VALUES (
              ${input.threadId}, ${PARK_KIND_OF_WORD[item.kind]}, ${item.text.trim()}, 'open',
              ${input.parkedBy},
              ${now}, ${now}
            )
          `;
        }
        return "parked";
      }).pipe(sql.withTransaction, Effect.mapError(fail("Could not park this.")));
      if (parked === "missing") {
        return yield* new ThreadDecisionsError({ message: "This thread was not found." });
      }
      if (parked === "sideChat") {
        return yield* new ThreadDecisionsError({ message: SIDE_CHAT_PARK_MESSAGE });
      }
      if (parked === "subagent") {
        return yield* new ThreadDecisionsError({ message: SUBAGENT_PARK_MESSAGE });
      }
      if (parked === "workflowStep") {
        return yield* new ThreadDecisionsError({ message: WORKFLOW_STEP_PARK_MESSAGE });
      }
      if (parked !== "parked") {
        return yield* new ThreadDecisionsError({
          message: movedParkMessage(parked.move, parked.title),
        });
      }
      yield* PubSub.publish(changes, input.threadId);
    });

    const updateParked = Effect.fn("ThreadDecisions.updateParked")(function* (
      input: ThreadParkedUpdateInput,
    ) {
      if (input.action === "edit") yield* refusePlaceholder(input.text);
      const now = DateTime.formatIso(yield* DateTime.now);
      const reopening = input.action === "reopen";
      const set = (() => {
        switch (input.action) {
          case "edit":
            return sql`text = ${input.text.trim()}`;
          case "move":
            return sql`kind = ${PARK_KIND_OF_WORD[input.kind]}`;
          case "reopen":
            return sql`state = 'open', resolved_at = NULL, sent_message_id = NULL`;
          case "done":
          case "drop":
            return sql`state = ${RESOLVED_PARKED_STATE[input.action]}, resolved_at = ${now}`;
        }
      })();
      const updated = yield* Effect.gen(function* () {
        const rows = yield* sql`
          UPDATE fork_thread_parked_items SET ${set}, updated_at = ${now}
          WHERE thread_id = ${input.threadId} AND id = ${input.id}
            AND ${reopening ? sql`state <> 'open'` : sql`state = 'open'`}
          RETURNING id
        `;
        // Every message recorded carrying it so far no longer marks it Sent, read now rather than from
        // what a sync has seen: one recorded just before this but not yet synced would undo the Reopen.
        // Only a message recorded after this marks it again.
        if (reopening && rows.length > 0) {
          for (const pair of yield* carriedPairs(input.threadId)) {
            if (pair.itemId !== input.id) continue;
            yield* sql`
              INSERT INTO fork_thread_parked_set_aside (thread_id, item_id, message_id)
              VALUES (${input.threadId}, ${input.id}, ${pair.messageId})
              ON CONFLICT DO NOTHING
            `;
          }
        }
        return rows;
      }).pipe(sql.withTransaction, Effect.mapError(fail("Could not update this item.")));
      if (updated.length === 0) {
        return yield* new ThreadDecisionsError({
          message: reopening
            ? "This item is not resolved."
            : "This item is no longer open in this thread.",
        });
      }
      yield* PubSub.publish(changes, input.threadId);
    });

    const linkArtifact = Effect.fn("ThreadDecisions.linkArtifact")(function* (
      input: ThreadArtifactLinkInput,
    ) {
      const link = parseArtifactLink(input.url);
      if (link === null) {
        return yield* new ThreadDecisionsError({ message: NOT_AN_ARTIFACT_LINK });
      }
      const title = input.title ?? null;
      const now = DateTime.formatIso(yield* DateTime.now);
      const linked = yield* locks
        .withLock(
          input.threadId,
          Effect.gen(function* () {
            const [thread] = yield* sql`
              SELECT 1 FROM orchestration_v2_projection_threads
              WHERE thread_id = ${input.threadId} AND deleted_at IS NULL
            `;
            if (thread === undefined) return false;
            // Either link form finds a listed artifact: its own id first, else its publish's uuid.
            const [listed] = yield* sql<{ readonly linkId: string; readonly source: string }>`
              SELECT link_id AS "linkId", source FROM fork_thread_artifacts
              WHERE thread_id = ${input.threadId}
                AND (link_id = ${link.id} OR artifact_id = ${link.id})
              ORDER BY link_id = ${link.id} DESC
            `;
            if (listed !== undefined) {
              // A mention becomes the user's link (their title, and Unlink), dated now so it lists
              // among the newest rows; a published row keeps its own, and a title the user gives
              // fills one it lacks. The message watermark is not reset, so an unlinked mention stays
              // gone. Either shows again if hidden: the user named it.
              yield* listed.source === "mention"
                ? sql`
                    UPDATE fork_thread_artifacts
                    SET source = 'manual', title = COALESCE(${title}, title), updated_at = ${now},
                      hidden_at = NULL
                    WHERE thread_id = ${input.threadId} AND link_id = ${listed.linkId}
                  `
                : sql`
                    UPDATE fork_thread_artifacts
                    SET title = COALESCE(title, ${title}), hidden_at = NULL
                    WHERE thread_id = ${input.threadId} AND link_id = ${listed.linkId}
                  `;
              return true;
            }
            yield* sql`
              INSERT INTO fork_thread_artifacts (
                thread_id, link_id, artifact_id, url, title, description, source, first_seen_at,
                updated_at
              ) VALUES (
                ${input.threadId}, ${link.id}, NULL, ${link.url}, ${title}, NULL, 'manual', ${now},
                ${now}
              )
            `;
            return true;
          }).pipe(sql.withTransaction),
        )
        .pipe(Effect.mapError(fail("Could not link this artifact.")));
      if (!linked) {
        return yield* new ThreadDecisionsError({ message: "This thread was not found." });
      }
      yield* PubSub.publish(changes, input.threadId);
    });

    const unlinkArtifact = Effect.fn("ThreadDecisions.unlinkArtifact")(function* (
      input: ThreadArtifactUnlinkInput,
    ) {
      const removed = yield* locks
        .withLock(
          input.threadId,
          sql`
            DELETE FROM fork_thread_artifacts
            WHERE thread_id = ${input.threadId} AND link_id = ${input.id} AND source = 'manual'
            RETURNING link_id
          `,
        )
        .pipe(Effect.mapError(fail("Could not unlink this artifact.")));
      if (removed.length === 0) {
        return yield* new ThreadDecisionsError({
          message: "Only an artifact you linked can be unlinked from this thread.",
        });
      }
      yield* PubSub.publish(changes, input.threadId);
    });

    const setArtifactHidden = Effect.fn("ThreadDecisions.setArtifactHidden")(function* (
      input: ThreadArtifactHiddenInput,
    ) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const hidden = input.hidden ? 1 : 0;
      // A manual link is unlinked, not hidden: linking it again brings it back. Hiding twice keeps the
      // first time.
      const changed = yield* locks
        .withLock(
          input.threadId,
          sql`
            UPDATE fork_thread_artifacts
            SET hidden_at = CASE WHEN ${hidden} THEN COALESCE(hidden_at, ${now}) END
            WHERE thread_id = ${input.threadId} AND link_id = ${input.id}
              AND (source <> 'manual' OR NOT ${hidden})
            RETURNING link_id
          `,
        )
        .pipe(
          Effect.mapError(
            fail(input.hidden ? "Could not hide this artifact." : "Could not show this artifact."),
          ),
        );
      if (changed.length === 0) {
        return yield* new ThreadDecisionsError({
          message: "Only an artifact this thread published or mentioned can be hidden or shown.",
        });
      }
      yield* PubSub.publish(changes, input.threadId);
    });

    // Whether `id` names what a pin of `kind` may hold, in the thread's transcript: a person's or agent's
    // projected message, or a finished send_to_user item (Agent pins).
    const pinnable = Effect.fn("ThreadDecisions.pinnable")(function* (
      threadId: ThreadId,
      id: string,
      kind: ThreadPinKind,
    ) {
      if (kind === "sent") {
        const [item] = yield* sql<{ readonly payload: string }>`
          SELECT item.payload_json AS payload
          FROM orchestration_v2_projection_turn_items AS item
          JOIN orchestration_v2_projection_threads AS thread
            ON thread.thread_id = item.thread_id AND thread.deleted_at IS NULL
          LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
          WHERE item.turn_item_id = ${id} AND item.thread_id = ${threadId}
            AND item.type = 'dynamic_tool' AND item.status = 'completed' AND ${inTranscript()}
        `;
        return item !== undefined && sentItemOf(item.payload) !== undefined;
      }
      const [found] = yield* sql`
        SELECT 1
        FROM orchestration_v2_projection_messages AS message
        JOIN orchestration_v2_projection_threads AS thread
          ON thread.thread_id = message.thread_id AND thread.deleted_at IS NULL
        LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
        WHERE message.message_id = ${id} AND message.thread_id = ${threadId}
          AND message.role IN ('user', 'assistant') AND ${inTranscript()}
      `;
      return found !== undefined;
    });

    // A pin already there keeps who pinned it: an agent's pin of what the person pinned changes nothing.
    const insertPin = (
      threadId: ThreadId,
      id: string,
      kind: ThreadPinKind,
      by: ThreadPinnedBy,
      now: string,
    ) => sql`
      INSERT INTO fork_thread_pinned_messages (thread_id, message_id, pinned_at, pinned_by, kind)
      VALUES (${threadId}, ${id}, ${now}, ${by}, ${kind})
      ON CONFLICT DO NOTHING
      RETURNING message_id
    `;

    // No thread lock: the read and the write are one transaction, so a pin either lands before a rewind marks
    // its run (and that rewind's pruneRewound removes it) or reads the rewound run and is refused.
    const setPinned = Effect.fn("ThreadDecisions.setPinned")(function* (
      input: Omit<ThreadPinInput, "kind"> & { readonly kind?: ThreadPinKind },
    ) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const kind = input.kind ?? "message";
      const outcome = yield* Effect.gen(function* () {
        if (!input.pinned) {
          const removed = yield* sql`
            DELETE FROM fork_thread_pinned_messages
            WHERE thread_id = ${input.threadId} AND message_id = ${input.messageId}
            RETURNING message_id
          `;
          return removed.length > 0 ? "changed" : "unchanged";
        }
        if (!(yield* pinnable(input.threadId, input.messageId, kind))) return "notFound";
        const added = yield* insertPin(input.threadId, input.messageId, kind, "user", now);
        return added.length > 0 ? "changed" : "unchanged";
      }).pipe(
        sql.withTransaction,
        Effect.mapError(fail(input.pinned ? "Could not pin this message." : "Could not unpin it.")),
      );
      if (outcome === "notFound") {
        return yield* new ThreadDecisionsError({
          message: "This message is not in this thread's chat, so it cannot be pinned.",
        });
      }
      if (outcome === "changed") yield* PubSub.publish(changes, input.threadId);
    });

    // As setPinned, from a turn item's id (what t3_thread_read gives an agent): a message item pins its
    // message, a send_to_user item itself. Every other item is refused, saying what it is.
    const agentPin = Effect.fn("ThreadDecisions.agentPin")(function* (input: {
      readonly threadId: ThreadId;
      readonly itemId: string;
    }) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const outcome = yield* Effect.gen(function* () {
        const [item] = yield* sql<{
          readonly type: string;
          readonly messageId: string | null;
          readonly rewound: number;
        }>`
          SELECT item.type, json_extract(item.payload_json, '$.messageId') AS "messageId",
            NOT ${inTranscript()} AS rewound
          FROM orchestration_v2_projection_turn_items AS item
          LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
          WHERE item.turn_item_id = ${input.itemId} AND item.thread_id = ${input.threadId}
        `;
        if (item === undefined) {
          // A side chat's or fork's t3_thread_read lists its parent's items under their own ids: name the
          // thread that holds one, in the same family, so the agent pins it there.
          const [owner] = yield* sql<{ readonly threadId: string }>`
            SELECT owner.thread_id AS "threadId"
            FROM orchestration_v2_projection_turn_items AS item
            JOIN orchestration_v2_projection_threads AS owner
              ON owner.thread_id = item.thread_id AND owner.deleted_at IS NULL
            JOIN orchestration_v2_projection_threads AS here ON here.thread_id = ${input.threadId}
            WHERE item.turn_item_id = ${input.itemId}
              AND json_extract(owner.payload_json, '$.lineage.rootThreadId')
                = json_extract(here.payload_json, '$.lineage.rootThreadId')
          `;
          return owner === undefined
            ? ({ refused: "unknown" } as const)
            : ({ refused: "inherited", threadId: owner.threadId } as const);
        }
        const target =
          item.type === "user_message" || item.type === "assistant_message"
            ? item.messageId === null
              ? undefined
              : { id: item.messageId, kind: "message" as const }
            : item.type === "dynamic_tool"
              ? { id: input.itemId, kind: "sent" as const }
              : undefined;
        if (target === undefined) return { refused: "notMessage", type: item.type } as const;
        // A rewound send_to_user call is a message the edit took away, as a rewound reply is.
        if (item.rewound === 1) return { refused: "rewound" } as const;
        if (!(yield* pinnable(input.threadId, target.id, target.kind))) {
          return target.kind === "message"
            ? ({ refused: "rewound" } as const)
            : ({ refused: "notMessage", type: item.type } as const);
        }
        const added = yield* insertPin(input.threadId, target.id, target.kind, "agent", now);
        return { pinned: target.id, changed: added.length > 0 };
      }).pipe(sql.withTransaction, Effect.mapError(fail("Could not pin this message.")));
      if ("refused" in outcome) {
        return yield* new ThreadDecisionsError({
          message:
            outcome.refused === "unknown"
              ? `This thread has no item ${input.itemId} to pin: none by that id, or one inherited from a deleted thread. Pass an \`itemId\` that t3_thread_read gave for this thread.`
              : outcome.refused === "inherited"
                ? `Item ${input.itemId} is in thread ${outcome.threadId}; pin it there: call again with \`threadId\` ${outcome.threadId}.`
                : outcome.refused === "rewound"
                  ? `Item ${input.itemId} is no longer in this thread's chat (an edit rewound it), so it cannot be pinned.`
                  : `Item ${input.itemId} (${outcome.type}) is not a message in this thread's chat. Pin a user message, an agent reply, or a finished send_to_user message (\`view: "activity"\` lists those).`,
        });
      }
      if (outcome.changed) yield* PubSub.publish(changes, input.threadId);
      return { messageId: MessageId.make(outcome.pinned) };
    });

    // No thread lock, as Dismiss: one statement, and only a line still warning is dismissed, so one a sync
    // cleared or a rewind took away meanwhile is refused rather than hidden for good.
    const dismissUnreadLine = Effect.fn("ThreadDecisions.dismissUnreadLine")(function* (
      input: ThreadDecisionUnreadLineInput,
    ) {
      const dismissed = yield* sql`
        UPDATE fork_thread_decision_finder_lines SET state = 'dismissed'
        WHERE thread_id = ${input.threadId} AND message_id = ${input.messageId}
          AND line_number = ${input.lineNumber} AND state = 'unread'
        RETURNING line_number
      `.pipe(Effect.mapError(fail("Could not dismiss this warning.")));
      if (dismissed.length === 0) {
        return yield* new ThreadDecisionsError({
          message: "This line no longer warns (asked again, or rewound); nothing was dismissed.",
        });
      }
      yield* PubSub.publish(changes, input.threadId);
    });

    // A sync, then the read under the thread's lock, so a running sync lands in the rows; one that did
    // not finish sends none (the watermark there would skip what it did not read). A pin after the read
    // stays here; a park is refused once the thread is departing (`park` checks the move in its write).
    // FORK.md, "Tracker rows on a handoff".
    const handoffRows: ThreadDecisions["Service"]["handoffRows"] = (threadId, messageIds) =>
      syncReporting(threadId).pipe(
        Effect.flatMap(({ complete }) =>
          complete
            ? locks.withLock(
                threadId,
                readHandoffRows(threadId, messageIds).pipe(
                  sql.withTransaction,
                  Effect.provideService(SqlClient.SqlClient, sql),
                ),
              )
            : Effect.logWarning(
                "A moving thread's sync did not finish; it moves without its Tracker rows, and the thread there reads its history",
                { threadId },
              ).pipe(Effect.as(undefined)),
        ),
        Effect.catch((cause) =>
          Effect.logWarning(
            "Failed to sync or read a moving thread's Tracker rows; it moves without them",
            { threadId, cause },
          ).pipe(Effect.as(undefined)),
        ),
      );

    // Under the thread's lock, so a sync of the history the import just wrote either finished first, and
    // is replaced, or runs after, from the watermark this sets. A payload the contract refuses is
    // dropped whole, and the thread reads its own history.
    const receiveHandoffRows: ThreadDecisions["Service"]["receiveHandoffRows"] = Effect.fn(
      "ThreadDecisions.receiveHandoffRows",
    )(
      function* (
        threadId: ThreadId,
        raw: unknown,
        clock: HandoffClock,
        sent: ReadonlyArray<Pick<OrchestratorMcpImportedMessage, "role" | "text">>,
      ) {
        const written = yield* locks.withLock(
          threadId,
          writeHandoffRows(threadId, raw, clock, sent).pipe(
            sql.withTransaction,
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
        );
        if (written === "written") yield* PubSub.publish(changes, threadId);
        if (written === "continued") {
          yield* Effect.logWarning(
            "A moved thread was used before its Tracker rows were written; it keeps its own",
            { threadId },
          );
        }
        if (written === "mismatched") {
          yield* Effect.logWarning(
            "A moved thread's Tracker rows name another history than the one its import wrote; none were written",
            { threadId },
          );
        }
      },
      (effect, threadId) =>
        effect.pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Failed to write a moved thread's Tracker rows", { threadId, cause }),
          ),
        ),
    );

    return ThreadDecisions.of({
      handoffRows,
      receiveHandoffRows,
      sync,
      snapshot,
      subscribe,
      changed: Stream.fromPubSub(changes),
      reopen,
      dismiss,
      keepQuestion,
      agentQuestions,
      settle,
      ask,
      decided,
      readBack,
      park,
      updateParked,
      linkArtifact,
      unlinkArtifact,
      setArtifactHidden,
      setPinned,
      agentPin,
      dismissUnreadLine,
    });
  }),
);

const LISTENER_CONCURRENCY = 4;

/** Keeps decisions current as replies finish and the user answers, whether or not a client watches. */
export const layerListener = Layer.effectDiscard(
  Effect.gen(function* () {
    const decisions = yield* ThreadDecisions;
    const eventSink = yield* EventSink.EventSinkV2;
    const afterSequence = yield* eventSink.latestSequence().pipe(Effect.orDie);
    yield* Stream.merge(
      eventSink.stream({ afterSequence, eventType: "message.updated" }).pipe(
        // The user's message closes questions; an assistant message finishing covers a reply that
        // stops streaming after its run already reads as ended, which no run event would follow.
        Stream.filter(
          (stored) =>
            stored.event.type === "message.updated" &&
            (stored.event.payload.role === "user" || stored.event.payload.role === "assistant") &&
            !stored.event.payload.streaming,
        ),
      ),
      eventSink
        .stream({ afterSequence, eventType: "run.updated" })
        .pipe(
          Stream.filter(
            (stored) =>
              stored.event.type === "run.updated" &&
              ENDED_RUN_STATUSES.has(stored.event.payload.status),
          ),
        ),
    ).pipe(
      // A few at once: a sync may wait seconds on the decision judge, and must not hold up other threads.
      // The per-thread lock keeps one thread's syncs in order; a sync after a slow one finds little left.
      // Ceiling: 4 threads judged at once; a fifth waits for a slot.
      Stream.mapEffect(
        (stored) =>
          decisions.sync(stored.event.threadId).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Failed to sync thread decisions", {
                threadId: stored.event.threadId,
                cause,
              }),
            ),
          ),
        { concurrency: LISTENER_CONCURRENCY, unordered: true },
      ),
      Stream.runDrain,
      Effect.catchCause((cause) =>
        Effect.logError("Thread decisions listener stopped; decisions sync only on subscribe", {
          cause,
        }),
      ),
      Effect.forkScoped,
    );
  }),
);
