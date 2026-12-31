// Fork (Early resume on room). FORK.md, "Early resume on room": what it asks of an armed thread, and
// upstream's resume sent before the reset.
import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Command,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import type * as ProjectionStore from "./ProjectionStore.ts";
import * as UsageLimitRecovery from "./usageLimitRecovery.ts";

/**
 * The snooze is the arm's own: it was armed with `snooze` and ends at the armed reset. Every
 * snooze by hand turns `snooze` off; the end is compared too, so a new writer that forgets to
 * fails closed.
 */
export const isArmSnooze = (
  recovery: { readonly snooze?: boolean | undefined; readonly resetAt: string } | null | undefined,
  snoozedUntilMs: number,
) => recovery?.snooze === true && snoozedUntilMs === Date.parse(recovery.resetAt);

/**
 * A resume that ended before the reset its thread was armed with: whatever reset the refusal names
 * (the same, none, or another login's own), the thread is still waiting out the limit it was armed
 * for. `forkLimitRecoveryCandidates.ts` asks the same in SQL.
 */
export const endedBeforeReset = (
  run: Pick<OrchestrationV2Run, "completedAt" | "requestedAt">,
  recovery: { readonly resetAt: string },
) => DateTime.toEpochMillis(run.completedAt ?? run.requestedAt) < Date.parse(recovery.resetAt);

export const stoppedAt = (thread: ProjectionStore.ProjectionLimitRecoveryCandidate) =>
  DateTime.toEpochMillis(
    thread.latestRunCompletedAt ?? thread.latestRunRequestedAt ?? thread.updatedAt,
  );

/**
 * The stop time an armed thread could resume early from, when the account has room
 * after it; null when only its reset can resume it. A snooze the arm set itself
 * (ending at the reset) does not hold it; one set by hand does.
 */
export function earlyResumeSince(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  nowMs: number,
): number | null {
  const recovery = thread.limitRecovery;
  const resetMs = Date.parse(thread.usageLimitResetAt ?? "");
  const stopMs = stoppedAt(thread);
  if (
    !recovery?.autoResume ||
    recovery.runId !== thread.latestRunId ||
    recovery.resetAt !== thread.usageLimitResetAt ||
    !(resetMs > nowMs)
  )
    return null;
  if (thread.snoozedUntil != null) {
    const snoozedUntilMs = DateTime.toEpochMillis(thread.snoozedUntil);
    if (snoozedUntilMs > nowMs && !isArmSnooze(recovery, snoozedUntilMs)) return null;
  }
  return stopMs;
}

/**
 * Upstream's command. With `room`, the resume it sends at the reset, now: the account has room by a
 * check after the stop. Ask only for a thread `earlyResumeSince` names: a snooze still running is
 * then the arm's, which ends at the reset.
 */
export function limitRecoveryCommand(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  autoResume: boolean,
  nowMs: number,
  snooze = false,
  room = false,
): OrchestrationV2Command | null {
  if (!room) return UsageLimitRecovery.limitRecoveryCommand(thread, autoResume, nowMs, snooze);
  const command = UsageLimitRecovery.limitRecoveryCommand(
    thread,
    autoResume,
    Date.parse(thread.usageLimitResetAt ?? ""),
    snooze,
  );
  if (command?.type !== "message.dispatch") return command;
  // An id of its own, so its refused receipt cannot refuse the one at the reset.
  const early = (id: string) => `limit-early:${id.slice(id.indexOf(":") + 1)}`;
  return {
    ...command,
    commandId: CommandId.make(early(command.commandId)),
    messageId: MessageId.make(early(command.messageId)),
  };
}
