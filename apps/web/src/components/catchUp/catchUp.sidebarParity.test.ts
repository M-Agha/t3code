// The page and the sidebar must say the same of a thread, and the page places it by rules of its own:
// 6872 made the sidebar ask for the owner after a blocked tool call, and the page called that thread
// quiet. So each fact the sidebar's row reads is tried here on both, alone and with each other, in
// every run status. Two differences are known and named below: `keptFailure` and `rewound`.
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
import * as Struct from "effect/Struct";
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

type Run = NonNullable<Row["latestRun"]>;
type Runtime = NonNullable<Row["runtime"]>;
type Failure = NonNullable<Runtime["lastErrorClass"]>;

/** Every status a run can have, and whether it still runs; one that upstream adds is a type error. */
const RUN: Record<Run["status"], "active" | "ended"> = {
  preparing: "active",
  queued: "active",
  starting: "active",
  running: "active",
  waiting: "active",
  completed: "ended",
  interrupted: "ended",
  failed: "ended",
  cancelled: "ended",
  rolled_back: "ended",
};
/** What a runtime shows and a run cannot: the agent waits on work it left in the background. */
const RUNTIME_ONLY: Record<Exclude<Runtime["status"], Run["status"]>, true> = { idle: true };
const FAILURE: Record<Failure, true> = {
  usage_limit: true,
  provider_error: true,
  transport_error: true,
  permission_error: true,
  validation_error: true,
  unknown: true,
};

/**
 * Each run status with every runtime status `shellRuntime` (models.ts) can give beside it: its own,
 * one a run cannot have, or that of another run still at work. A failure comes in each class.
 */
const THREADS = Struct.keys(RUN).flatMap((status) => {
  const atWork = Struct.keys(RUN).filter((other) => other !== status && RUN[other] === "active");
  return [status, ...Struct.keys(RUNTIME_ONLY), ...atWork].flatMap((runtimeStatus) =>
    (runtimeStatus === "failed" ? [undefined, ...Struct.keys(FAILURE)] : [undefined]).map(
      (failure) => {
        const active = runtimeStatus !== "idle" && RUN[runtimeStatus] === "active";
        const runId = RunId.make("run");
        const latestRun = {
          runId,
          status,
          requestedAt: minutesAgo(21),
          startedAt: minutesAgo(21),
          completedAt: RUN[status] === "active" ? null : minutesAgo(20),
          assistantMessageId: null,
        };
        const runtime = {
          status: runtimeStatus,
          activeRunId: active ? runId : null,
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerName: null,
          lastError: null,
          updatedAt: minutesAgo(20),
          ...(failure === undefined ? {} : { lastErrorClass: failure }),
        };
        const name = `run ${status}, runtime ${runtimeStatus}${failure ? ` (${failure})` : ""}`;
        return { name, latestRun, runtime };
      },
    ),
  );
});

const placeOnPage = (thread: ReturnType<typeof makeThreadFixture>): string => {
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
  // Only this one means the limit; any other part left out says something else of the thread.
  const leftOut = page.needsLeftOut.map(({ words }) => words).join(", ");
  return leftOut === "waiting for usage to come back" ? "limited" : leftOut || "quiet";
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
  const apart = THREADS.flatMap(({ name: thread, ...state }) =>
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
        // Known: opening a failed run settles its row; the page keeps it until it runs again or is old.
        const keptFailure = status === "ready" && resolveThreadListStatus(shell) === "failed";
        // Known: a rewind ends the newest run as `rolled_back` at that moment, and the thread shows it until
        // the next run starts. The sidebar calls it unread; the page wants a completed run.
        const rewound = state.latestRun.status === "rolled_back";
        const unread = hasUnseenCompletion(shell) && !rewound ? "reply" : "quiet";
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
