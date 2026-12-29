/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English copy: upstream's translation catalogs have no entries for it, so wrapping it would change nothing on screen. FORK.md, "Translation". */
// Fork-only (FORK.md, "The catch-up page"): what the page says, worked out from the thread list and
// the workflow list this client already holds, and the server's `catchUp.subscribe` for the rest.
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { isThreadRunWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadRequest,
} from "@t3tools/client-runtime/state/thread-status";
import { readWorkflowQuestion } from "@t3tools/client-runtime/workflows";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import {
  type CatchUpMerged,
  type CatchUpQuestion,
  type CatchUpSend,
  type CatchUpSnapshot,
  catchUpAnswerMessage,
  catchUpChoices,
  catchUpWrongMessage,
} from "@t3tools/contracts/catchUp";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import {
  isUntravelledMessageId,
  THREAD_DECISION_STALE_AFTER_MS,
} from "@t3tools/contracts/threadDecisions";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import * as DateTime from "effect/DateTime";

import type { CatchUpPress } from "./pressedActions";

/** No update for this long reads as "silent": a long test run looks the same as a stuck one. */
const SILENT_AFTER_MS = 15 * 60_000;

export type CatchUpTarget =
  | {
      readonly kind: "thread";
      readonly threadId: EnvironmentThreadShell["id"];
      /** The message to open it at. */
      readonly messageId?: MessageId;
    }
  | { readonly kind: "workflow"; readonly runId: string };

export interface CatchUpRow {
  readonly key: string;
  /** The thread or run, by its title. */
  readonly who: string;
  readonly line: string;
  /** ISO time it began or happened; null when unknown. */
  readonly at: string | null;
  readonly target: CatchUpTarget;
}

export interface CatchUpAnswer {
  readonly label: string;
  /** Null for a workflow's choice that wants a reason: the run asks for it. */
  readonly press: CatchUpPress | null;
}

export interface CatchUpNeed extends CatchUpRow {
  /** What waits on the answer. */
  readonly blocks: string | null;
  /** The answers offered; empty without. */
  readonly answers: ReadonlyArray<CatchUpAnswer>;
  /** The first answer is the agent's pick. A workflow recommends none. */
  readonly picked: boolean;
  /** What a workflow wrote behind its question, its first sentence. */
  readonly about: string | null;
  /** It cannot be undone, so it is answered where it was asked, after reading. */
  readonly oneWay: boolean;
}

export interface CatchUpDecidedRow extends CatchUpRow {
  readonly vetoed: boolean;
  /** What "Wrong" sends, shown before it goes; null for an answer to bring back, which sends nothing. */
  readonly message: string | null;
  /** Says it is wrong, or brings back a question the agent answered; null once vetoed, and with a `wait`. */
  readonly press: CatchUpPress | null;
  /** Why it cannot be brought back yet, in place of the button. */
  readonly wait: string | null;
}

export interface CatchUpMergedRow {
  readonly key: string;
  /** The agent's plain words for it, else its title. */
  readonly line: string;
  readonly url: string;
  readonly at: string;
}

export interface CatchUpRunningRow extends CatchUpRow {
  readonly silent: boolean;
}

/** What a panel leaves out: each part is said with its number, so no count hides anything. */
export interface CatchUpPart {
  readonly count: number;
  readonly words: string;
}

export interface CatchUpModel {
  readonly needs: ReadonlyArray<CatchUpNeed>;
  readonly needsLeftOut: ReadonlyArray<CatchUpPart>;
  /** The other open questions, each counted by why it is not the owner's to answer. */
  readonly notYours: ReadonlyArray<CatchUpPart>;
  /** Merged pull requests, those with plain words first. */
  readonly merged: ReadonlyArray<CatchUpMergedRow>;
  readonly mergedTotal: number;
  /** "13 in dotfiles · 1 in corne". */
  readonly mergedWhere: string;
  readonly replies: ReadonlyArray<CatchUpRow>;
  readonly finishedLeftOut: ReadonlyArray<CatchUpPart>;
  readonly decided: ReadonlyArray<CatchUpDecidedRow>;
  readonly decidedTotal: number;
  readonly decidedLeftOut: ReadonlyArray<CatchUpPart>;
  readonly running: ReadonlyArray<CatchUpRunningRow>;
  readonly runningLeftOut: ReadonlyArray<CatchUpPart>;
}

/** Stored text as one plain line: no markdown, question label, thread nickname, ticket or PR number. */
export const plain = (text: string): string =>
  text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\(fork\)\s*/, "")
    .replace(/^Q\d+,[^:]{0,40}:\s*/, "")
    .replace(/^[A-Z][A-Z0-9]{3,}:\s*/, "")
    .replace(/[*`]/g, "")
    .replace(/\s*\(?#\d+\)?/g, "")
    .trim();

const cutAtWord = (text: string, limit: number): string => {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit - 1);
  const space = cut.lastIndexOf(" ");
  return `${space > 0 ? cut.slice(0, space) : cut}…`;
};

/** Its first sentence, past any heading: "## Done" says less than what follows it. */
export const firstSentence = (text: string, limit = 150): string => {
  const line = plain(text.replace(/^#{1,6}\s.*$/gm, ""));
  return cutAtWord(/^.+?[.!?](?=\s|$)/.exec(line)?.[0] ?? line, limit);
};

/**
 * Between two sentences: past a mark, or past a mark and what closes it, where no small letter goes
 * on ("Shall we (or can we?) build?"). The dot of "e.g.", "i.e." or "vs." ends none, nor that of "etc."
 * before a small letter.
 */
const SENTENCE_END =
  /(?<=[.!?])(?<!\b(?:e\.g|i\.e|vs)\.)(?!(?<=\betc\.)\s+\p{Ll})\s+|(?<=[.!?][)"'”’]+)\s+(?!\p{Ll})/u;

/** The asking sentence of a question: its last one that ends in "?", or in "?!", "?)" or '?"'. */
export const askingSentence = (text: string, limit = 170): string => {
  const line = plain((text.split(/\n\s*\n/)[0] ?? "").split(/\bMy pick is\b/)[0] ?? "").replace(
    /^.*? asks: /,
    "",
  );
  const asking = line.split(SENTENCE_END).findLast((one) => /\?[!?)"'”’]*$/.test(one));
  return cutAtWord(asking ?? line, limit);
};

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** "58 min ago", "2 h 05 min ago", "17 h ago", "3 d ago". */
export const ago = (iso: string, nowMs: number): string => {
  const minutes = Math.floor((nowMs - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (minutes < 600) return `${hours} h ${String(minutes % 60).padStart(2, "0")} min ago`;
  return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
};

/** What the page must say of itself: that it lacks the server's part, or shows an older reading of it. */
export const pageNotice = (page: {
  readonly connected: boolean;
  readonly error: string | null;
  /** The server's newest reading failed. */
  readonly behind: boolean;
  /** When the reading shown was made, in words; null without one. */
  readonly readAt: string | null;
}): string | null => {
  const problem = !page.connected
    ? "Not connected"
    : (page.error ?? (page.behind ? "The server could not read what changed" : null));
  if (problem === null) return null;
  return page.readAt === null
    ? `${problem}, so questions, choices and merges are missing here.`
    : `${problem}. This page is not up to date: its last reading is from ${page.readAt}.`;
};

/** The parts with something in them; `one` is a part's words for a count of 1, where they differ. */
const leftOut = (
  ...parts: ReadonlyArray<readonly [count: number, words: string, one?: string]>
): ReadonlyArray<CatchUpPart> =>
  parts.flatMap(([count, words, one]) =>
    count > 0 ? [{ count, words: count === 1 ? (one ?? words) : words }] : [],
  );

/** A thread the owner reads in their list: not a helper, a side chat, a workflow's step or a moved copy. */
const isListed = (thread: EnvironmentThreadShell) =>
  isListedThreadLineage(thread.lineage) &&
  thread.archivedAt === null &&
  thread.handoff?.state !== "departed";

const REQUEST_LINE = {
  approval: "Waits for your approval.",
  input: "Asked you a question on a card.",
  action: "Waits for something only you can do.",
  request: "Holds a guest's message for you to send or dismiss.",
} as const;

const requestedAt = (thread: EnvironmentThreadShell): string | null => {
  const request = thread.source.pendingRuntimeRequest;
  return (
    thread.pendingUserInputAt ??
    (request ? DateTime.formatIso(request.createdAt) : null) ??
    // A helper's request names no time on the thread it stops.
    thread.latestRun?.startedAt ??
    null
  );
};

/** Live helpers per listed thread, and when each last changed; a helper's own helper counts too. */
const helpersByThread = (threads: ReadonlyArray<EnvironmentThreadShell>) => {
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const helpers = new Map<string, Array<EnvironmentThreadShell>>();
  for (const thread of threads) {
    if (isListedThreadLineage(thread.lineage) || !threadRuntimeIsActive(thread.runtime)) continue;
    const seen = new Set<string>();
    let top: EnvironmentThreadShell | undefined = thread;
    while (top !== undefined && !isListedThreadLineage(top.lineage) && !seen.has(top.id)) {
      seen.add(top.id);
      top = top.lineage.parentThreadId === null ? undefined : byId.get(top.lineage.parentThreadId);
    }
    if (top === undefined || seen.has(top.id)) continue;
    helpers.set(top.id, [...(helpers.get(top.id) ?? []), thread]);
  }
  return helpers;
};

/** Where to open a question: the reply that asked it, or that of the run whose `ask` did. */
const askedAtMessage = ({ question }: CatchUpQuestion) => {
  const messageId =
    question.origin === "reply" ? question.sourceMessageId : question.askedInRunReply;
  return messageId === null || isUntravelledMessageId(messageId) ? {} : { messageId };
};

const questionLine = ({ headline, question }: CatchUpQuestion, limit?: number) =>
  headline ?? askingSentence(question.question, limit);

const answerPress = (
  key: string,
  who: string,
  label: string,
  text: string,
  send: CatchUpSend,
): CatchUpPress => ({
  key,
  says: label,
  title: "Sending your answer",
  description: `${text} (to ${who})`,
  send,
});

const readMerged = (merged: ReadonlyArray<CatchUpMerged>) => {
  const plainFirst = [
    ...merged.filter((one) => one.headline !== null),
    ...merged.filter((one) => one.headline === null),
  ];
  const byRepository = new Map<string, number>();
  for (const { repository } of merged) {
    const name = repository.split("/").at(-1) ?? repository;
    byRepository.set(name, (byRepository.get(name) ?? 0) + 1);
  }
  return {
    merged: plainFirst.map((one): CatchUpMergedRow => ({
      key: one.url,
      line: one.headline ?? plain(one.title),
      url: one.url,
      at: one.mergedAt,
    })),
    mergedWhere: [...byRepository].map(([name, count]) => `${count} in ${name}`).join(" · "),
  };
};

const newestFirst = (a: CatchUpRow, b: CatchUpRow) => (b.at ?? "").localeCompare(a.at ?? "");
const oldestFirst = (a: CatchUpRow, b: CatchUpRow) => (a.at ?? "").localeCompare(b.at ?? "");

export const readCatchUp = (input: {
  /** One environment's threads, as the lists show them. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  /** Threads the owner's tag filter hides from every list. */
  readonly hiddenCount: number;
  /** When each running thread last changed, epoch ms: the quiet list holds that time back. */
  readonly movedAt: ReadonlyMap<string, number>;
  readonly workflows: WorkflowRunsSnapshot | null;
  /** Null when it could not be read; the page then says what is missing. */
  readonly server: CatchUpSnapshot | null;
  readonly nowMs: number;
}): CatchUpModel => {
  const { nowMs, server } = input;
  const sinceMs = server === null ? 0 : Date.parse(server.since.at);
  const replyText = new Map(server?.replies.map((reply) => [reply.threadId, reply.text]));
  const now = new Date(nowMs).toISOString();
  const helpers = helpersByThread(input.threads);
  const needs: CatchUpNeed[] = [];
  const need = (row: CatchUpRow) =>
    needs.push({ ...row, blocks: null, answers: [], picked: false, about: null, oneWay: false });
  const replies: CatchUpRow[] = [];
  const running: CatchUpRunningRow[] = [];
  let limited = 0;
  let snoozed = 0;
  let settledReplies = 0;
  let earlierReplies = 0;
  let forOtherMachine = 0;
  let quiet = 0;

  for (const thread of input.threads) {
    if (!isListed(thread)) continue;
    const row = {
      key: thread.id,
      who: thread.title,
      target: { kind: "thread", threadId: thread.id },
    } as const;

    // First, for every listed thread, a task from another machine or a settled one included: a request
    // stops an agent until the owner acts, wherever its thread sits.
    const request = resolveThreadRequest(thread);
    if (request !== null) {
      need({ ...row, line: REQUEST_LINE[request], at: requestedAt(thread) });
      continue;
    }

    const live = helpers.get(thread.id) ?? [];
    const helperCount = Math.max(live.length, thread.runningSubagentCount ?? 0);
    const working = isThreadRunWorking(thread);
    if (working || helperCount > 0) {
      if (thread.delegatedFrom != null) {
        forOtherMachine += 1;
        continue;
      }
      const moved = Math.max(
        ...[thread, ...live].map((one) => input.movedAt.get(one.id) ?? Date.parse(one.updatedAt)),
      );
      running.push({
        ...row,
        line: [
          ...(working ? ["working"] : []),
          ...(helperCount > 0 ? [`${plural(helperCount, "helper")} at work`] : []),
        ].join(", "),
        at: new Date(moved).toISOString(),
        silent: nowMs - moved > SILENT_AFTER_MS,
      });
      continue;
    }

    if (thread.delegatedFrom != null) continue;
    // Not `rolled_back`, though the sidebar may call it unread: a rewind leaves no reply to show.
    const finished = thread.latestRun?.status === "completed" && hasUnseenCompletion(thread);
    if (thread.settledOverride === "settled") {
      if (finished) settledReplies += 1;
      continue;
    }
    if (effectiveSnoozed(thread, { now })) {
      snoozed += 1;
      continue;
    }
    // The sidebar row's own rule, so a failed run the owner has opened is quiet here too.
    const status = resolveThreadListRowStatus(thread);
    if (status === "limited") limited += 1;
    else if (status === "failed") {
      need({
        ...row,
        line: "Stopped on an error and is not trying again.",
        at: thread.latestRun?.completedAt ?? thread.updatedAt,
      });
    } else if (status === "action") {
      // Every request was taken above, so this is the row's other "Needs you".
      need({
        ...row,
        line: "Its last run ended on blocked tool calls.",
        at: thread.latestRun?.completedAt ?? thread.updatedAt,
      });
    } else if (!finished) quiet += 1;
    else {
      // A quiet scheduled check has no result of its own: the unread one is from before it.
      const { latestRunQuiet, lastResultAt } = thread.source;
      const resultAt =
        latestRunQuiet === true && lastResultAt != null
          ? DateTime.formatIso(lastResultAt)
          : (thread.latestRun?.completedAt ?? null);
      if (Date.parse(resultAt ?? "") <= sinceMs) earlierReplies += 1;
      else {
        replies.push({
          ...row,
          line: firstSentence(replyText.get(thread.id) ?? "", 130) || "New reply.",
          at: resultAt,
        });
      }
    }
  }

  const runs = input.workflows?.runs ?? [];
  for (const question of input.workflows?.questions ?? []) {
    const { runId, name, askedAt } = question;
    const { title, choices, body } = readWorkflowQuestion(question);
    const key = `${runId}:${name}:${askedAt}`;
    const who = runs.find((run) => run.runId === runId)?.title ?? "A workflow";
    needs.push({
      key,
      who,
      line: askingSentence(title),
      at: askedAt,
      target: { kind: "workflow", runId },
      blocks: null,
      picked: false,
      about: body === null ? null : firstSentence(body),
      answers: choices.map(({ value, requireReason }) => ({
        label: value,
        press: requireReason
          ? null
          : answerPress(key, who, value, value, {
              kind: "workflow",
              runId,
              name,
              askedAt,
              choice: value,
            }),
      })),
      oneWay: false,
    });
  }
  const paused = runs.filter((run) => run.status === "paused" && run.resumesAt === null).length;

  let old = 0;
  const fresh = needs.filter((row) => {
    const isOld = row.at !== null && nowMs - Date.parse(row.at) > THREAD_DECISION_STALE_AFTER_MS;
    if (isOld) old += 1;
    return !isOld;
  });
  for (const asked of server?.questions ?? []) {
    const { question } = asked;
    // The Tracker's own "stale?", which Keep puts off.
    if (question.staleAfter !== null && Date.parse(question.staleAfter) <= nowMs) {
      old += 1;
      continue;
    }
    const { threadId, threadTitle } = asked;
    // With its asking, so one asked again is a row of its own.
    const key = `${threadId}:${question.label}:${question.askedAt}`;
    fresh.push({
      key,
      who: threadTitle,
      line: questionLine(asked),
      at: question.askedAt,
      target: { kind: "thread", threadId, ...askedAtMessage(asked) },
      picked: true,
      about: null,
      blocks: question.blocks === null ? null : firstSentence(question.blocks, 90),
      answers: catchUpChoices(question).map((choice) => ({
        label: choice,
        press: answerPress(key, threadTitle, choice, catchUpAnswerMessage(question.label, choice), {
          kind: "answer",
          threadId,
          label: question.label,
          sourceMessageId: question.sourceMessageId,
          choice,
        }),
      })),
      oneWay: question.oneWay,
    });
  }

  const decided = [
    ...(server?.decided ?? []).map((made): CatchUpDecidedRow => {
      const { threadId, threadTitle, choice } = made;
      const key = `${threadId}:${choice.messageId}:${choice.ordinal}`;
      return {
        key,
        who: threadTitle,
        line: made.headline ?? firstSentence(choice.text),
        at: choice.createdAt,
        target: { kind: "thread", threadId },
        vetoed: choice.vetoed,
        message: catchUpWrongMessage(choice.text),
        wait: null,
        press: choice.vetoed
          ? null
          : {
              key,
              says: "it is wrong",
              title: "Saying it is wrong",
              description: `To ${threadTitle}`,
              send: {
                kind: "wrong",
                threadId,
                messageId: choice.messageId,
                ordinal: choice.ordinal,
              },
            },
      };
    }),
    ...(server?.agentAnswered ?? []).map((asked): CatchUpDecidedRow => {
      const { threadId, threadTitle, question } = asked;
      const { label, sourceMessageId } = question;
      const key = `${threadId}:${label}:${question.resolvedAt}`;
      return {
        key,
        who: threadTitle,
        line: `${questionLine(asked, 110)} Took: ${question.answerText ?? "its own pick"}`,
        at: question.resolvedAt,
        target: { kind: "thread", threadId, ...askedAtMessage(asked) },
        vetoed: false,
        message: null,
        press: asked.canBringBack
          ? {
              key,
              says: "bring it back",
              title: `Bringing back ${label}`,
              description: `It waits for you again, in ${threadTitle}`,
              send: { kind: "reopen", threadId, label, sourceMessageId },
            }
          : null,
        wait: asked.canBringBack ? null : "Bring back works once its agent is done",
      };
    }),
  ];
  const others = server?.notYours;
  return {
    needs: fresh.sort(oldestFirst),
    needsLeftOut: leftOut(
      [old, "older than three days"],
      [limited, "waiting for usage to come back"],
      [paused, "paused workflow runs", "paused workflow run"],
      [
        input.workflows?.unlisted?.questions ?? 0,
        "more workflow questions",
        "more workflow question",
      ],
      [server?.parkedForYou ?? 0, "notes parked for you", "note parked for you"],
    ),
    notYours: leftOut(
      [others?.helperEnded ?? 0, "from helpers that ended", "from a helper that ended"],
      [
        others?.helperAsking ?? 0,
        "from helpers to their lead agent",
        "from a helper to its lead agent",
      ],
      [others?.settled ?? 0, "in settled threads", "in a settled thread"],
      [others?.workflowStep ?? 0, "in workflow steps", "in a workflow step"],
      [others?.delegated ?? 0, "in work for another machine"],
      [others?.sideChat ?? 0, "in side chats", "in a side chat"],
      [others?.gone ?? 0, "in archived threads", "in an archived thread"],
    ),
    ...readMerged(server?.merged ?? []),
    mergedTotal: server?.mergedTotal ?? 0,
    replies: replies.sort(newestFirst),
    finishedLeftOut: leftOut(
      [(server?.mergedTotal ?? 0) - (server?.merged.length ?? 0), "more merged, older than these"],
      [earlierReplies, "unread replies from before then", "unread reply from before then"],
      [settledReplies, "unread replies in settled threads", "unread reply in a settled thread"],
    ),
    decided: decided.sort(newestFirst),
    decidedTotal: (server?.decidedTotal ?? 0) + (server?.agentAnswered.length ?? 0),
    decidedLeftOut: leftOut(
      [(server?.decidedTotal ?? 0) - (server?.decided.length ?? 0), "more, older than these"],
      [server?.decidedByHelpers ?? 0, "made inside delegated work, for its lead agent to review"],
    ),
    running: running.sort(
      (a, b) => Number(b.silent) - Number(a.silent) || a.who.localeCompare(b.who),
    ),
    runningLeftOut: leftOut(
      [quiet, "quiet with nothing new"],
      [server?.openPullRequests ?? 0, "pull requests open", "pull request open"],
      [snoozed, "snoozed"],
      [forOtherMachine, "at work for another machine"],
      [input.hiddenCount, "hidden by your tag filter"],
    ),
  };
};
