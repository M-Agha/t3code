// Fork-only (FORK.md, "The catch-up page"): what the page says, worked out from the thread list and
// the workflow list this client already holds. No request, no model.
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { isThreadRunWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadListStatus,
  resolveThreadRequest,
} from "@t3tools/client-runtime/state/thread-status";
import { readWorkflowQuestion } from "@t3tools/client-runtime/workflows";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import { THREAD_DECISION_STALE_AFTER_MS } from "@t3tools/contracts/threadDecisions";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import * as DateTime from "effect/DateTime";

/** No update for this long reads as "silent": a long test run looks the same as a stuck one. */
const SILENT_AFTER_MS = 15 * 60_000;

export type CatchUpTarget =
  | { readonly kind: "thread"; readonly threadId: EnvironmentThreadShell["id"] }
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

export interface CatchUpRunningRow extends CatchUpRow {
  readonly silent: boolean;
}

/** What a panel leaves out: each part is said with its number, so no count hides anything. */
export interface CatchUpPart {
  readonly count: number;
  readonly words: string;
}

export interface CatchUpModel {
  readonly needs: ReadonlyArray<CatchUpRow>;
  readonly needsLeftOut: ReadonlyArray<CatchUpPart>;
  readonly replies: ReadonlyArray<CatchUpRow>;
  readonly finishedLeftOut: ReadonlyArray<CatchUpPart>;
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

export const firstSentence = (text: string, limit = 150): string => {
  const line = plain(text);
  return cutAtWord(/^.+?[.!?](?=\s|$)/.exec(line)?.[0] ?? line, limit);
};

/** The asking sentence of a question: its last one that ends in "?". */
export const askingSentence = (text: string, limit = 170): string => {
  const line = plain((text.split(/\n\s*\n/)[0] ?? "").split(/\bMy pick is\b/)[0] ?? "").replace(
    /^.*? asks: /,
    "",
  );
  return cutAtWord((line.match(/[^.?!]*\?/g)?.at(-1) ?? line).trim(), limit);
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

const leftOut = (
  ...parts: ReadonlyArray<readonly [count: number, words: string]>
): ReadonlyArray<CatchUpPart> =>
  parts.flatMap(([count, words]) => (count > 0 ? [{ count, words }] : []));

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
  readonly nowMs: number;
}): CatchUpModel => {
  const { nowMs } = input;
  const now = new Date(nowMs).toISOString();
  const helpers = helpersByThread(input.threads);
  const needs: CatchUpRow[] = [];
  const replies: CatchUpRow[] = [];
  const running: CatchUpRunningRow[] = [];
  let limited = 0;
  let snoozed = 0;
  let settledReplies = 0;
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
      needs.push({ ...row, line: REQUEST_LINE[request], at: requestedAt(thread) });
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
    const finished = thread.latestRun?.status === "completed" && hasUnseenCompletion(thread);
    if (thread.settledOverride === "settled") {
      if (finished) settledReplies += 1;
      continue;
    }
    if (effectiveSnoozed(thread, { now })) {
      snoozed += 1;
      continue;
    }
    const status = resolveThreadListStatus(thread);
    if (status === "limited") limited += 1;
    else if (status === "failed") {
      needs.push({
        ...row,
        line: "Stopped on an error and is not trying again.",
        at: thread.latestRun?.completedAt ?? thread.updatedAt,
      });
    } else if (finished) {
      replies.push({ ...row, line: "New reply.", at: thread.latestRun?.completedAt ?? null });
    } else quiet += 1;
  }

  const runs = input.workflows?.runs ?? [];
  for (const question of input.workflows?.questions ?? []) {
    needs.push({
      key: `${question.runId}:${question.name}`,
      who: runs.find((run) => run.runId === question.runId)?.title ?? "A workflow",
      line: askingSentence(readWorkflowQuestion(question).title),
      at: question.askedAt,
      target: { kind: "workflow", runId: question.runId },
    });
  }
  const paused = runs.filter((run) => run.status === "paused" && run.resumesAt === null).length;

  const isOld = (row: CatchUpRow) =>
    row.at !== null && nowMs - Date.parse(row.at) > THREAD_DECISION_STALE_AFTER_MS;
  const fresh = needs.filter((row) => !isOld(row)).sort(oldestFirst);
  return {
    needs: fresh,
    needsLeftOut: leftOut(
      [needs.length - fresh.length, "older than three days"],
      [limited, "waiting for usage to come back"],
      [paused, "paused workflow runs"],
      [input.workflows?.unlisted?.questions ?? 0, "more workflow questions"],
    ),
    replies: replies.sort(newestFirst),
    finishedLeftOut: leftOut([settledReplies, "unread in settled threads"]),
    running: running.sort(
      (a, b) => Number(b.silent) - Number(a.silent) || a.who.localeCompare(b.who),
    ),
    runningLeftOut: leftOut(
      [quiet, "quiet with nothing new"],
      [snoozed, "snoozed"],
      [forOtherMachine, "at work for another machine"],
      [input.hiddenCount, "hidden by your tag filter"],
    ),
  };
};
