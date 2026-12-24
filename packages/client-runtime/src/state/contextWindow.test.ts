import { ProviderThreadId, RunId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import {
  CLAUDE_RESUME_COMPACTION_NEVER_ANSWER,
  formatClaudeResumeCompactionQuestion,
} from "@t3tools/shared/claudeCompaction";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { compactBeforeSendTokens, promptCacheReading } from "./contextWindow.ts";
import type { ThreadStructure } from "./models.ts";
import { v2Projection } from "./orchestrationV2TestFixtures.ts";

const claude = ProviderInstanceId.make("claudeAgent");
const claudeWork = ProviderInstanceId.make("claude_work");
const claudeOtherHome = ProviderInstanceId.make("claude_other_home");
const codex = ProviderInstanceId.make("codex");
const lastTurnAt = "2026-10-30T14:23:02.000Z";
const returnedAt = "2026-10-30T23:03:21.000Z";

function sendInput(
  overrides: {
    readonly usedTokens?: number;
    readonly promptCacheTtlMs?: number;
    readonly now?: string;
    readonly settings?: Partial<ServerSettings>;
    readonly source?: ProviderInstanceId;
    readonly selected?: ProviderInstanceId;
    readonly onlyEarlierConversationUsage?: boolean;
    readonly unstartedFork?: boolean;
    readonly slashCommands?: ReadonlyArray<string>;
    readonly dismissed?: boolean;
    readonly heldQueue?: boolean;
    readonly pendingRequest?: boolean;
    readonly onlyCompactMessages?: boolean;
    readonly promptOutsideWindow?: boolean;
    readonly text?: string;
    readonly threadIdle?: boolean;
    readonly rewound?: boolean;
  } = {},
) {
  const source = overrides.source ?? claude;
  const sourceSelection = {
    instanceId: source,
    model: source === codex ? "gpt-5.4" : "claude-opus-4-6",
  };
  const providers = [
    { instanceId: claude, driver: "claudeAgent", groupKey: "claude:~/.claude" },
    { instanceId: claudeWork, driver: "claudeAgent", groupKey: "claude:~/.claude" },
    { instanceId: claudeOtherHome, driver: "claudeAgent", groupKey: "claude:~/.claude-other" },
    { instanceId: codex, driver: "codex", groupKey: "codex:~/.codex" },
  ].map(({ instanceId, driver, groupKey }) => ({
    instanceId,
    driver: ProviderDriverKind.make(driver),
    continuation: { groupKey },
    slashCommands: (overrides.slashCommands ?? ["compact"]).map((name) => ({ name })),
  })) as unknown as ReadonlyArray<ServerProvider>;
  const providerThread = (id: string) => ({
    id: ProviderThreadId.make(id),
    driver: providers.find((provider) => provider.instanceId === source)!.driver,
    providerInstanceId: source,
    contextUsage: null,
    updatedAt: DateTime.makeUnsafe(lastTurnAt),
  });
  const visibleTurnItems =
    overrides.promptOutsideWindow === true
      ? [{ item: { type: "assistant_message", text: "Build fixed" } }]
      : [
          {
            item: {
              type: "user_message",
              runId: RunId.make("run-1"),
              text: overrides.onlyCompactMessages === true ? "/compact" : "Fix the build",
              attachments: [],
            },
          },
        ];
  const projection = {
    ...v2Projection,
    thread: {
      ...v2Projection.thread,
      providerInstanceId: source,
      modelSelection: sourceSelection,
      activeProviderThreadId: ProviderThreadId.make("provider-thread-current"),
    },
    providerThreads: [
      providerThread("provider-thread-earlier"),
      providerThread("provider-thread-current"),
    ],
    providerTurns: [
      {
        providerThreadId: ProviderThreadId.make(
          overrides.onlyEarlierConversationUsage === true
            ? "provider-thread-earlier"
            : "provider-thread-current",
        ),
        runAttemptId: "attempt-1",
        tokenUsage: {
          usedTokens: overrides.usedTokens ?? 293_611,
          updatedAt: lastTurnAt,
          ...(overrides.promptCacheTtlMs === undefined
            ? {}
            : { promptCacheTtlMs: overrides.promptCacheTtlMs }),
        },
      },
    ],
    runs: [
      {
        id: RunId.make("run-1"),
        ordinal: 1,
        providerInstanceId: source,
        modelSelection: sourceSelection,
        status: overrides.rewound === true ? "rolled_back" : "completed",
        startedAt: "2026-10-30T14:20:00.000Z",
        contextHandoffId: null,
      },
      ...(overrides.heldQueue === true
        ? [{ id: RunId.make("queued-run"), status: "queued", queueHeld: true, startedAt: null }]
        : []),
    ],
    attempts: [{ id: "attempt-1", runId: RunId.make("run-1") }],
    runtimeRequests: [
      ...(overrides.dismissed === true
        ? [
            {
              kind: "user_input",
              status: "resolved",
              answers: {
                [formatClaudeResumeCompactionQuestion({
                  ageMinutes: 90,
                  estimatedTokens: 250_000,
                })]: CLAUDE_RESUME_COMPACTION_NEVER_ANSWER,
              },
            },
          ]
        : []),
      ...(overrides.pendingRequest === true ? [{ kind: "approval", status: "pending" }] : []),
    ],
    visibleTurnItems,
  } as unknown as ThreadStructure;
  if (overrides.unstartedFork === true) {
    Object.assign(projection, {
      thread: {
        ...projection.thread,
        activeProviderThreadId: null,
        forkedFrom: { type: "run", threadId: "source-thread", runId: "source-run" },
      },
      runs: [],
      providerThreads: [],
      providerTurns: [],
      contextTransfers: [
        {
          type: "fork",
          targetThreadId: projection.thread.id,
          sourceThreadId: "source-thread",
          sourcePoint: { runId: "source-run" },
          sourceProviderInstanceId: source,
          status: "pending",
          sourceTokenUsage: { usedTokens: 293_611, updatedAt: lastTurnAt },
        },
      ],
    });
  }
  const selected = overrides.selected ?? claude;
  return {
    projection,
    visibleTurnItems: visibleTurnItems as never,
    selection: {
      instanceId: selected,
      model: selected === codex ? "gpt-5.4" : "claude-opus-4-6",
    },
    providers,
    settings: { ...DEFAULT_SERVER_SETTINGS, ...overrides.settings },
    text: overrides.text ?? "back again",
    threadIdle: overrides.threadIdle ?? true,
    now: overrides.now ?? returnedAt,
  };
}

describe("compactBeforeSendTokens", () => {
  it.each([
    { name: "a stale Claude thread over 200K", expected: true },
    { name: "within the fallback TTL", now: "2026-10-30T15:23:02.000Z", expected: false },
    { name: "under 200K", usedTokens: 150_000, expected: false },
    { name: "with idle compaction off", settings: { idleCompaction: "off" }, expected: false },
    { name: "on a Codex thread", source: codex, selected: codex, expected: false },
    {
      name: "after Claude's resume dialog was answered Don't ask again",
      dismissed: true,
      expected: false,
    },
    { name: "while the thread is working", threadIdle: false, expected: false },
    { name: "after the turn that filled it was rewound", rewound: true, expected: false },
  ] as const)("$name", ({ name: _name, expected, ...overrides }) => {
    expect(compactBeforeSendTokens(sendInput(overrides as Parameters<typeof sendInput>[0]))).toBe(
      expected ? 293_611 : null,
    );
  });
});

describe("promptCacheReading", () => {
  const hour = 3_600_000;
  const opus = { instanceId: claude, model: "claude-opus-4-6" };
  const fast = { ...opus, options: [{ id: "fastMode", value: true }] };
  const request = (at: string, extra: Record<string, unknown> = {}) => ({
    usedTokens: 1,
    inputTokens: 1,
    updatedAt: at,
    ...extra,
  });
  // Its response ended five minutes after the request started, so expiry and updatedAt + TTL differ.
  const firstRequest = request("2026-10-30T14:05:00.000Z", {
    promptCacheTtlMs: hour,
    promptCacheExpiresAt: "2026-10-30T15:00:00.000Z",
  });
  type Turn = {
    readonly usage: Record<string, unknown>;
    readonly providerThreadId?: string;
    readonly model?: string;
  };
  function cacheInput(
    overrides: {
      readonly turns?: ReadonlyArray<Turn>;
      readonly runSelection?: Record<string, unknown>;
      readonly runRolledBack?: boolean;
      readonly compactedAt?: string;
      readonly selection?: Record<string, unknown> | null;
      readonly freshSession?: boolean;
      readonly handoff?: boolean;
      readonly noProviderThread?: boolean;
    } = {},
  ) {
    const projection = {
      ...v2Projection,
      thread: { ...v2Projection.thread, modelSelection: { ...opus, model: "claude-haiku-4-5" } },
      runs: [
        {
          id: RunId.make("run-1"),
          modelSelection: overrides.runSelection ?? opus,
          status: overrides.runRolledBack === true ? "rolled_back" : "completed",
        },
      ],
      attempts: [{ id: "attempt-1", runId: RunId.make("run-1") }],
      providerTurns: (overrides.turns ?? ([{ usage: firstRequest }] as ReadonlyArray<Turn>)).map(
        (turn) => ({
          providerThreadId: ProviderThreadId.make(
            turn.providerThreadId ?? "provider-thread-current",
          ),
          runAttemptId: "attempt-1",
          tokenUsage: turn.usage,
          ...(turn.model === undefined ? {} : { model: turn.model }),
        }),
      ),
    } as unknown as ThreadStructure;
    const entries =
      overrides.compactedAt === undefined
        ? []
        : [
            {
              item: {
                type: "compaction",
                status: "completed",
                providerThreadId: null,
                completedAt: DateTime.makeUnsafe(overrides.compactedAt),
                updatedAt: DateTime.makeUnsafe(overrides.compactedAt),
              },
            },
          ];
    return {
      projection,
      entries: entries as never,
      providerThread:
        overrides.noProviderThread === true
          ? null
          : { id: ProviderThreadId.make("provider-thread-current") },
      selection: (overrides.selection === undefined ? opus : overrides.selection) as never,
      freshSession: overrides.freshSession ?? false,
      handoff: overrides.handoff ?? false,
    };
  }
  const coldBecause = (overrides: Parameters<typeof cacheInput>[0]) =>
    promptCacheReading(cacheInput(overrides))?.coldBecause;

  it("counts down from the expiry the newest request reported", () => {
    expect(promptCacheReading(cacheInput())).toEqual({
      expiresAtMs: Date.parse("2026-10-30T15:00:00.000Z"),
      ttlMs: hour,
      coldBecause: null,
    });
  });

  it("shows nothing without a provider thread, or when it never reported a cache lifetime", () => {
    expect(promptCacheReading(cacheInput({ noProviderThread: true }))).toBeNull();
    expect(
      promptCacheReading(cacheInput({ turns: [{ usage: request("2026-10-30T14:00:00.000Z") }] })),
    ).toBeNull();
  });

  it("carries the last lifetime over a request served fully from the cache, counted from that request", () => {
    const later = { usage: request("2026-10-30T14:30:00.000Z") };
    // Out of time order, as live upserts can leave them.
    for (const turns of [
      [{ usage: firstRequest }, later],
      [later, { usage: firstRequest }],
    ]) {
      expect(promptCacheReading(cacheInput({ turns }))?.expiresAtMs).toBe(
        Date.parse("2026-10-30T15:30:00.000Z"),
      );
    }
  });

  it("reads only the active provider thread's requests", () => {
    const reading = promptCacheReading(
      cacheInput({
        turns: [
          { usage: firstRequest },
          { usage: request("2026-10-30T14:30:00.000Z"), providerThreadId: "provider-thread-other" },
        ],
      }),
    );
    expect(reading?.expiresAtMs).toBe(Date.parse("2026-10-30T15:00:00.000Z"));
  });

  it("is not renewed by token counts written without a request, as at a compaction", () => {
    const reading = promptCacheReading(
      cacheInput({
        turns: [
          { usage: firstRequest },
          { usage: { usedTokens: 40_000, updatedAt: "2026-10-30T14:30:00.000Z" } },
        ],
      }),
    );
    expect(reading?.expiresAtMs).toBe(Date.parse("2026-10-30T15:00:00.000Z"));
  });

  it("counts a rewound turn, whose prefix is still cached", () => {
    expect(promptCacheReading(cacheInput({ runRolledBack: true }))?.expiresAtMs).toBe(
      Date.parse("2026-10-30T15:00:00.000Z"),
    );
  });

  it.each([
    { name: "another model", selection: { ...opus, model: "claude-sonnet-4-6" } },
    {
      name: "another instance with the same model",
      selection: { ...opus, instanceId: claudeWork },
    },
    { name: "fast mode where the request ran standard", selection: fast },
  ])("reads cold when the next send uses $name", ({ selection }) => {
    expect(coldBecause({ selection })).toBe("selection");
  });

  it("compares with the model that served the request, then the run's, never the thread's", () => {
    const served = { usage: firstRequest, model: "claude-opus-4-6-fallback" };
    expect(coldBecause({ turns: [served] })).toBe("selection");
    expect(
      coldBecause({ turns: [served], selection: { ...opus, model: served.model } }),
    ).toBeNull();
    // The thread's selection (Haiku) differs from the run's; the run's is what was sent.
    expect(coldBecause({})).toBeNull();
  });

  it("reads fast mode unset as off, and keeps the cache across an effort change", () => {
    expect(
      coldBecause({ selection: { ...opus, options: [{ id: "fastMode", value: false }] } }),
    ).toBeNull();
    expect(coldBecause({ runSelection: fast, selection: fast })).toBeNull();
    expect(
      coldBecause({ selection: { ...opus, options: [{ id: "effort", value: "max" }] } }),
    ).toBeNull();
  });

  it("with no selection to compare, reads warm", () => {
    expect(coldBecause({ selection: null })).toBeNull();
  });

  it("names a fresh session first, then a handoff, as the next send's reason to start cold", () => {
    expect(coldBecause({ freshSession: true })).toBe("fresh");
    expect(coldBecause({ handoff: true })).toBe("handoff");
    expect(coldBecause({ freshSession: true, handoff: true })).toBe("fresh");
  });

  it("reads cold after a compaction newer than the newest request, as the Context row does", () => {
    expect(coldBecause({ compactedAt: "2026-10-30T14:10:00.000Z" })).toBe("compacted");
    expect(coldBecause({ compactedAt: "2026-10-30T13:50:00.000Z" })).toBeNull();
  });
});
