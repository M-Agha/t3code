import { describe, expect, it } from "@effect/vitest";
import { MessageId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";

import { usageLimitRecoveryResetAt } from "./orchestrationV2ThreadError.ts";

const MINUTE = 60_000;
const threadId = ThreadId.make("thread:limited");
const at = (minute: number) => DateTime.makeUnsafe(minute * MINUTE);
const iso = (minute: number) => DateTime.formatIso(at(minute));

// The source run stops at minute 0 with a reset at minute 180.
const RESET = 180;

/** A failed run that ended at `minute`, continuing `from`, and its usage-limit error. */
const limited = (
  index: number,
  minute: number,
  resetMinute: number | null,
  from?: OrchestrationV2Run,
) => {
  const run: OrchestrationV2Run = {
    id: RunId.make(`run:${index}`),
    threadId,
    ordinal: index + 1,
    providerInstanceId: ProviderInstanceId.make("claudeAgent"),
    modelSelection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-test" },
    providerThreadId: null,
    userMessageId: MessageId.make(`message:${index}`),
    rootNodeId: null,
    activeAttemptId: null,
    status: "failed",
    queuePosition: null,
    requestedAt: at(minute),
    startedAt: at(minute),
    completedAt: at(minute),
    checkpointId: null,
    contextHandoffId: null,
    ...(from && { usageLimitContinuationOfRunId: from.id }),
  };
  const error: OrchestrationV2TurnItem = {
    id: TurnItemId.make(`error:${index}`),
    threadId,
    runId: run.id,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "failed",
    title: null,
    startedAt: at(minute),
    completedAt: at(minute),
    updatedAt: at(minute),
    type: "error",
    failure: {
      class: "usage_limit",
      message: "Usage limit reached.",
      code: null,
      retryable: null,
      resetAt: resetMinute === null ? null : iso(resetMinute),
    },
  };
  return { run, error };
};

/** The source run, then continuations refused with no reset named at each minute given. */
const chain = (refusedAt: ReadonlyArray<number>) => {
  const entries = [limited(0, 0, RESET)];
  for (const [index, minute] of refusedAt.entries())
    entries.push(limited(index + 1, minute, null, entries.at(-1)!.run));
  const runs = entries.map((entry) => entry.run);
  return usageLimitRecoveryResetAt(
    runs.at(-1)!,
    runs,
    entries.map((entry) => entry.error),
  );
};

describe("usageLimitRecoveryResetAt", () => {
  it("retries a resume refused at the reset after 2, then 5, then 15 minutes, then gives up", () => {
    expect(chain([RESET])).toBe(iso(RESET + 2));
    expect(chain([RESET, RESET + 2])).toBe(iso(RESET + 7));
    expect(chain([RESET, RESET + 2, RESET + 7])).toBe(iso(RESET + 22));
    expect(chain([RESET, RESET + 2, RESET + 7, RESET + 22])).toBeNull();
  });

  it("keeps the reset for a resume refused before it, however many came before", () => {
    expect(chain([10])).toBe(iso(RESET));
    expect(chain(Array.from({ length: 20 }, (_, index) => 5 + index * 8))).toBe(iso(RESET));
  });

  it("spends none of the retries on early refusals", () => {
    expect(chain([10, RESET])).toBe(iso(RESET + 2));
    expect(chain([10, 40, 70, 100, 130, RESET])).toBe(iso(RESET + 2));
    expect(chain([10, 40, 70, 100, 130, RESET, RESET + 2])).toBe(iso(RESET + 7));
  });

  it("counts each run of a cyclic chain once", () => {
    const first = limited(1, 0, null, limited(2, 0, null).run);
    const last = limited(2, 5, null, first.run);
    expect(
      usageLimitRecoveryResetAt(last.run, [first.run, last.run], [first.error, last.error]),
    ).toBe(iso(5 + 5));
  });
});
