// The page and the sidebar must say the same of a thread, and the page places it by rules of its own:
// 6872 made the sidebar ask for the owner after a blocked tool call, and the page called that thread
// quiet. So each fact the sidebar's row reads is tried here on both, alone and with each other.
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadListStatus,
  type ThreadListRowStatusInput,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { RunId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import { readCatchUp } from "./catchUp.logic";

const NOW = Date.UTC(2026, 11, 25, 12);
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

type Place = "needs you" | "limited" | "running" | "reply" | "quiet";

/** Where the page puts each status of the sidebar's row; one that upstream adds is a type error. */
const PLACE: Record<Exclude<ThreadListStatus, "ready">, Place> = {
  approval: "needs you",
  input: "needs you",
  action: "needs you",
  request: "needs you",
  failed: "needs you",
  limited: "limited",
  preparing: "running",
  working: "running",
  waiting: "running",
  connecting: "running",
  reconnecting: "running",
  offline: "running",
};

type Row = ThreadListRowStatusInput;
type Source = NonNullable<Row["source"]>;
type Values<Of> = { readonly [Key in keyof Of]-?: ReadonlyArray<Of[Key]> };

/**
 * What else the row can hold, beside a thread of `THREADS`. A fact its rule starts to read is a type
 * error here: give the values that matter, and the test says whether the page reads it too.
 */
const FACTS: Values<Omit<Row, "latestRun" | "runtime" | "source">> = {
  hasPendingApprovals: [true],
  hasPendingUserInput: [true],
  pendingSubagentRequest: ["approval", "user_input"],
  pendingGuestMessageCount: [1],
  blockedOnThreadWait: [true],
  connectionPhase: ["connecting", "reconnecting", "offline"],
  remoteWorking: [true],
  // Picks only between two statuses that are both the owner's to act on.
  pendingBackgroundTasks: [],
  lastVisitedAt: [minutesAgo(10)],
};
const SOURCE_FACTS: Values<Source> = {
  // As pendingBackgroundTasks.
  pendingRuntimeRequest: [],
  latestRunQuiet: [true],
  lastResultAt: [DateTime.makeUnsafe(minutesAgo(300))],
  latestRunPermissionDenied: [true],
};

const ran = (status: "completed" | "failed" | "running" | "preparing", failure?: "usage_limit") => {
  const active = status === "running" || status === "preparing";
  const run = {
    runId: RunId.make("run"),
    status,
    requestedAt: minutesAgo(21),
    startedAt: minutesAgo(21),
    completedAt: active ? null : minutesAgo(20),
    assistantMessageId: null,
  };
  const runtime = {
    status,
    activeRunId: active ? run.runId : null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: null,
    lastError: null,
    updatedAt: minutesAgo(20),
    ...(failure === undefined ? {} : { lastErrorClass: failure }),
  };
  return { latestRun: run, runtime } satisfies Pick<Row, "latestRun" | "runtime">;
};
const THREADS: Record<string, Pick<Row, "latestRun" | "runtime">> = {
  finished: ran("completed"),
  failed: ran("failed"),
  "out of usage": ran("failed", "usage_limit"),
  running: ran("running"),
  preparing: ran("preparing"),
  "between turns": {
    ...ran("completed"),
    runtime: { ...ran("completed").runtime, status: "idle" },
  },
};

const placeOnPage = (thread: ReturnType<typeof makeThreadFixture>): Place => {
  const page = readCatchUp({
    threads: [thread],
    hiddenCount: 0,
    movedAt: new Map(),
    workflows: null,
    server: null,
    nowMs: NOW,
  });
  if (page.needs.length > 0) return "needs you";
  if (page.running.length > 0) return "running";
  if (page.replies.length > 0) return "reply";
  return page.needsLeftOut.length > 0 ? "limited" : "quiet";
};

it("the page puts a thread where the sidebar's row says it stands", () => {
  const facts = [
    { name: "nothing more", over: {}, source: {} },
    ...Object.entries(FACTS).flatMap(([key, values]) =>
      values.map((value) => ({ name: `${key} ${value}`, over: { [key]: value }, source: {} })),
    ),
    ...Object.entries(SOURCE_FACTS).flatMap(([key, values]) =>
      values.map((value) => ({ name: `${key} ${value}`, over: {}, source: { [key]: value } })),
    ),
  ];
  const apart = Object.entries(THREADS).flatMap(([thread, state]) =>
    facts.flatMap((one, index) =>
      facts.slice(index).flatMap((other) => {
        const plain = makeThreadFixture({ lastVisitedAt: minutesAgo(600), ...state });
        const shell = {
          ...plain,
          ...one.over,
          ...other.over,
          source: { ...plain.source, ...one.source, ...other.source },
        };
        const status = resolveThreadListRowStatus(shell);
        // Opening a failed run settles its row; the page keeps it until it runs again or is old.
        const keptFailure = status === "ready" && resolveThreadListStatus(shell) === "failed";
        const unread = hasUnseenCompletion(shell) ? "reply" : "quiet";
        const sidebar = keptFailure ? PLACE.failed : status === "ready" ? unread : PLACE[status];
        const page = placeOnPage(shell);
        return page === sidebar
          ? []
          : [`${thread}, ${one.name}, ${other.name}: sidebar ${status} (${sidebar}), page ${page}`];
      }),
    ),
  );
  expect(
    apart,
    "The catch-up page says something else of these threads than the sidebar's row. Read the same " +
      "fact in readCatchUp (catchUp.logic.ts), as the row's rule in threadStatus.ts does.",
  ).toEqual([]);
});
