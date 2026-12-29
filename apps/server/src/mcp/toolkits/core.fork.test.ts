import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { parkKind } from "@t3tools/shared/sessionKit/parks";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";

import * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import { makeRun, runEvent, threadCreatedEvent } from "../../../testkit/PersistenceFixtures.ts";
import * as ThreadDecisions from "../../decisions/ThreadDecisions.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as McpHttpServer from "../McpHttpServer.ts";
import * as McpInvocationContext from "../McpInvocationContext.ts";
import * as McpToolAccessTestkit from "../McpToolAccess.testkit.ts";
import { CHILD_PARK_REFUSAL } from "./thread/forkHandlers.ts";

// Fork-only: the fork's thread tools through the production registration. The helpers are the parts
// of core.test.ts's these cases need.

const environmentId = EnvironmentId.make("mcp-core-environment");
const threadId = ThreadId.make("mcp-core-thread");

const declaredFailure = (result: McpSchema.CallToolResult) => {
  const text = result.content[0];
  return result.isError === true && text?.type === "text" ? JSON.parse(text.text) : undefined;
};

const scope: McpInvocationContext.McpInvocationScope = {
  environmentId,
  requestNamespace: "mcp-core-session",
  thread: {
    threadId,
    providerSessionId: "mcp-core-session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  issuedAt: 0,
  capabilities: new Set(["orchestration"]),
};

const clientScope = (
  access: McpInvocationContext.McpClientCaller["access"],
  sessionId = "session-1",
): McpInvocationContext.McpInvocationScope => ({
  environmentId,
  requestNamespace: `client:${sessionId}`,
  thread: undefined,
  client: { sessionId, label: "Claude Code", access },
  issuedAt: 0,
  capabilities: new Set(["orchestration", "worktree", "pull-requests", "issues"]),
});

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "mcp-core", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "mcp-core", version: "1" },
  },
  getClient: Effect.die("unused"),
});

interface CoreSupportOptions {
  readonly seedThreads?: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly wrapThreads?: (
    real: ThreadManagement.ThreadManagementService["Service"],
  ) => Partial<ThreadManagement.ThreadManagementService["Service"]>;
}

const seedThreadsLayer = (shells: ReadonlyArray<OrchestrationV2ThreadShell>) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      if (shells.length === 0) return;
      const eventSink = yield* EventSink.EventSinkV2;
      const events = shells.flatMap((shell, index) => {
        const threadEvent = threadCreatedEvent(
          `seed:core:thread:${index}`,
          McpToolAccessTestkit.idleThreadProjection(shell).thread,
        );
        if (shell.activeRunId === null) return [threadEvent];
        const run = makeRun(shell.id, shell.activeRunId, shell.createdAt, {
          providerInstanceId: shell.providerInstanceId,
          modelSelection: shell.modelSelection,
          userMessageId: MessageId.make(`msg:core:${index}`),
          status: "running",
          startedAt: null,
        });
        return [threadEvent, runEvent(`seed:core:run:${index}`, "run.created", run)];
      });
      yield* eventSink.write({ events });
    }),
  );

const layerCoreSupport = (options: CoreSupportOptions) => {
  const layerSupport = seedThreadsLayer(options.seedThreads ?? []).pipe(
    Layer.provideMerge(
      McpToolkitSupport.makeMcpTestBaseLayer({
        prefix: "t3-mcp-core-",
        name: "mcp-core",
        environmentDescriptor: {
          environmentId,
          label: "Test",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.0",
          capabilities: { repositoryIdentity: false },
        },
      }),
    ),
  );
  const { wrapThreads } = options;
  if (wrapThreads === undefined) return layerSupport;
  return Layer.merge(
    layerSupport,
    Layer.effect(
      ThreadManagement.ThreadManagementService,
      Effect.map(ThreadManagement.ThreadManagementService, (real) =>
        ThreadManagement.ThreadManagementService.of({ ...real, ...wrapThreads(real) }),
      ),
    ).pipe(Layer.provide(layerSupport)),
  );
};

it.effect(
  "t3_park parks for the main thread and refuses a delegated child, a side chat, a moved thread or a placeholder",
  () => {
    const child = ThreadId.make("mcp-core-child");
    const sideChat = ThreadId.make("mcp-core-side-chat");
    const moving = ThreadId.make("mcp-core-moving");
    const moved = ThreadId.make("mcp-core-moved");
    const move = {
      handoffId: "handoff-1",
      environmentId: EnvironmentId.make("laptop"),
      label: "Laptop",
    };
    return Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      const park = (caller: ThreadId, text: string) =>
        server.callTool({ name: "t3_park", arguments: { kind: "later", text } }).pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, {
            ...scope,
            thread: {
              threadId: caller,
              providerSessionId: "mcp-core-session",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
          }),
          Effect.provideService(McpSchema.McpServerClient, client),
        );
      expect(declaredFailure(yield* park(child, "follow up on the CI cache"))).toMatchObject({
        code: "invalid_request",
        message: CHILD_PARK_REFUSAL,
      });
      // ThreadDecisions.park's side chat rule, passed on: t3_park has none of its own.
      expect(declaredFailure(yield* park(sideChat, "follow up on the CI cache"))).toMatchObject({
        code: "invalid_request",
        message: ThreadDecisions.SIDE_CHAT_PARK_MESSAGE,
      });
      // And its move rule (the owner's Q101), naming where the thread went.
      expect(declaredFailure(yield* park(moving, "follow up on the CI cache"))).toMatchObject({
        code: "invalid_request",
        message:
          "not parked: this thread is moving to Laptop; once the move is done, park it in the thread there.",
      });
      expect(declaredFailure(yield* park(moved, "follow up on the CI cache"))).toMatchObject({
        code: "invalid_request",
        message:
          'not parked: this thread moved to Laptop, where it continues as "Moved" (thread thread:import:abc); park it there.',
      });
      expect(declaredFailure(yield* park(threadId, "TBD"))).toMatchObject({
        code: "invalid_request",
        message: ThreadDecisions.PLACEHOLDER_PARK_MESSAGE,
      });
      expect((yield* park(threadId, "Migrate CI to the new runner")).isError).not.toBe(true);
      const { parked } = yield* (yield* ThreadDecisions.ThreadDecisions).snapshot(threadId);
      expect(parked.map((item) => [parkKind(item.kind), item.text, item.parkedBy])).toEqual([
        // `later` is an older name for `me`, still accepted.
        ["me", "Migrate CI to the new runner", "agent"],
      ]);
    }).pipe(
      Effect.provide(
        McpHttpServer.layerThreadToolkit.pipe(
          Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
          Layer.provideMerge(
            layerCoreSupport({
              seedThreads: [
                McpToolAccessTestkit.liveThreadShell(threadId),
                {
                  ...McpToolAccessTestkit.liveThreadShell(child, {
                    activeRunId: RunId.make("run:child"),
                  }),
                  lineage: {
                    rootThreadId: threadId,
                    parentThreadId: threadId,
                    relationshipToParent: "subagent",
                  },
                },
                {
                  ...McpToolAccessTestkit.liveThreadShell(sideChat, {
                    activeRunId: RunId.make("run:sideChat"),
                  }),
                  lineage: {
                    rootThreadId: threadId,
                    parentThreadId: threadId,
                    relationshipToParent: "fork",
                    sideChat: true,
                  },
                },
                {
                  ...McpToolAccessTestkit.liveThreadShell(moving, {
                    activeRunId: RunId.make("run:moving"),
                  }),
                  handoff: { ...move, state: "departing" },
                },
                {
                  ...McpToolAccessTestkit.liveThreadShell(moved, {
                    activeRunId: RunId.make("run:moved"),
                  }),
                  title: "Moved",
                  handoff: {
                    ...move,
                    state: "departed",
                    threadId: ThreadId.make("thread:import:abc"),
                  },
                },
              ],
            }),
          ),
        ),
      ),
    );
  },
);

it.effect(
  "t3_question lists, answers, drops, asks and records the main thread's questions, and refuses a subagent or a workflow step",
  () => {
    const subagent = ThreadId.make("mcp-core-question-subagent");
    const step = ThreadId.make("mcp-core-question-step");
    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const [id, payload] of [
        [threadId, {}],
        [subagent, { lineage: { relationshipToParent: "subagent" } }],
        [step, { lineage: { workflowStep: true } }],
      ] as const) {
        yield* sql`
          INSERT INTO orchestration_v2_projection_threads (
            thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
            created_at, updated_at, payload_json
          ) VALUES (${id}, 'project', 'Thread', 'codex', 'full-access', 'default',
            '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ${JSON.stringify(payload)})
        `;
      }
      for (const [messageId, role, at, text] of [
        [
          "reply",
          "assistant",
          "2026-01-02T00:00:00.000Z",
          "Q4, resume: Resume the run? My pick is yes: it stopped cleanly.\nQ5, table: Rename it? My pick is no: unread.",
        ],
        ["said", "user", "2026-01-02T00:01:00.000Z", "resume it"],
      ] as const) {
        yield* sql`
          INSERT INTO orchestration_v2_projection_messages (
            message_id, thread_id, run_id, node_id, role, streaming, created_at, updated_at,
            payload_json
          ) VALUES (${messageId}, ${threadId}, NULL, NULL, ${role}, 0, ${at}, ${at},
            ${JSON.stringify({ text, createdBy: role === "user" ? "user" : "agent" })})
        `;
      }
      const decisions = yield* ThreadDecisions.ThreadDecisions;
      yield* decisions.sync(threadId);
      const server = yield* McpServer.McpServer;
      const ask = (caller: ThreadId, args: Record<string, unknown>) =>
        server.callTool({ name: "t3_question", arguments: args }).pipe(
          Effect.provideService(McpInvocationContext.McpInvocationContext, {
            ...scope,
            thread: {
              threadId: caller,
              providerSessionId: "mcp-core-session",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
          }),
          Effect.provideService(McpSchema.McpServerClient, client),
        );
      const listed = yield* ask(threadId, { action: "list" });
      expect(listed.structuredContent).toMatchObject({
        questions: [
          { label: "Q4", state: "open", askedIn: "reply", typedSince: ["said"] },
          { label: "Q5", state: "open", askedIn: "reply", typedSince: ["said"] },
        ],
      });
      expect(
        declaredFailure(yield* ask(threadId, { action: "answer", label: "Q4", askedIn: "reply" })),
      ).toMatchObject({ code: "invalid_request", message: "This action needs `words`." });
      // Without `source`, the user's newest message since the question was asked is read.
      const answer = { action: "answer", label: "Q4", askedIn: "reply", words: "resume it" };
      // A `source` that is not the user's message is refused, not passed over for the newest.
      expect(declaredFailure(yield* ask(threadId, { ...answer, source: "reply" }))).toMatchObject({
        code: "invalid_request",
      });
      expect((yield* ask(threadId, answer)).structuredContent).toEqual({
        message:
          "Q4 is closed in the user's Tracker as settled by you, citing said; they can undo it there.",
      });
      // Closed now, so reported whatever `source` says, and not as a failure to retry.
      const again = yield* ask(threadId, { ...answer, source: "latest" });
      expect([again.isError, again.structuredContent]).toEqual([
        false,
        {
          message: `Q4 is already answered by you, citing the user's message said: "resume it". Nothing to settle.`,
        },
      ]);
      // A blank reason is no reason: refused before the service sees it.
      const blank = yield* Effect.flip(
        ask(threadId, { action: "drop", label: "Q5", askedIn: "reply", reason: "  " }),
      );
      expect(blank.message).toContain("Expected a non-blank string");
      expect(
        (yield* ask(threadId, {
          action: "drop",
          label: "Q5",
          askedIn: "reply",
          reason: "the table is gone",
        })).isError,
      ).not.toBe(true);
      const { questions } = yield* decisions.snapshot(threadId);
      expect(
        questions.map((q) => [q.label, q.state, q.answerText, q.answerMessageId, q.settledByAgent]),
      ).toEqual([
        ["Q4", "answered", "resume it", "said", true],
        ["Q5", "dropped", "the table is gone", null, true],
      ]);
      // `ask` returns at once with the next label; a field it breaks comes back as what to change.
      const question = {
        key: "cache database",
        question: "Which database should the cache use?",
        options: [{ label: "Postgres" }, { label: "SQLite" }],
        pick: "SQLite",
        reason: "no server.",
      };
      expect(
        declaredFailure(
          yield* ask(threadId, { action: "ask", questions: [{ ...question, pick: "MySQL" }] }),
        ),
      ).toMatchObject({
        code: "invalid_request",
        message:
          "not asked:\nquestions[0].pick: must be one of the options' labels, as written there.",
      });
      expect(declaredFailure(yield* ask(threadId, { action: "ask" }))).toMatchObject({
        message: "This action needs `questions`.",
      });
      const asked = yield* ask(threadId, { action: "ask", questions: [question] });
      expect(asked.structuredContent).toMatchObject({ asked: [{ label: "Q6", state: "open" }] });
      const decidedWith = (item: unknown) =>
        ask(threadId, { action: "decided", items: [item] }).pipe(
          Effect.map((result) => JSON.stringify(result.structuredContent)),
        );
      // An item as sessions from before headlines send it is recorded, and told what is missing.
      expect(yield* decidedWith("Kept the index.")).toContain("1 had no `headline`");
      const worded = { text: "Named it x.", headline: "It has a new name" };
      expect(yield* decidedWith(worded)).not.toContain("headline");
      const after = yield* decisions.snapshot(threadId);
      expect(after.questions.find((q) => q.label === "Q6")?.origin).toBe("tool");
      expect(after.decidedWithoutAsking.map((item) => item.text).sort()).toEqual([
        "Kept the index.",
        "Named it x.",
      ]);
      for (const [caller, refusal] of [
        [subagent, ThreadDecisions.QUESTION_REFUSAL.subagent],
        [step, ThreadDecisions.QUESTION_REFUSAL.workflowStep],
      ] as const) {
        expect(declaredFailure(yield* ask(caller, { action: "list" }))).toMatchObject({
          code: "invalid_request",
          message: refusal,
        });
        expect(
          declaredFailure(
            yield* ask(caller, { action: "drop", label: "Q4", askedIn: "reply", reason: "x" }),
          ),
        ).toMatchObject({ code: "invalid_request", message: refusal });
        expect(
          declaredFailure(yield* ask(caller, { action: "ask", questions: [question] })),
        ).toMatchObject({ code: "invalid_request", message: refusal });
      }
    }).pipe(
      Effect.provide(
        McpHttpServer.layerThreadToolkit.pipe(
          Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
          // The first sync of a thread reads by the rules alone, so the judge is never asked.
          Layer.provideMerge(
            layerCoreSupport({
              wrapThreads: () => ({
                getThreadShell: (id) => Effect.succeed(McpToolAccessTestkit.liveThreadShell(id)),
              }),
            }),
          ),
        ),
      ),
    );
  },
);

// Fork (Agent pins): FORK.md, "Pinned messages" (Q684, LEAD-183).
it.effect(
  "t3_message_pin pins in any thread, from a read-only or plan-mode agent too, and links to the message; reads a delegated task's raw id; a read-only client, a fenced link on a thread it did not start and a deleted thread are refused",
  () => {
    const other = ThreadId.make("mcp-core-other");
    const linked = ThreadId.make("mcp-core-linked");
    const deleted = ThreadId.make("mcp-core-deleted");
    const fencedThread = ThreadId.make("mcp-core-fenced-thread");
    const delegated = ThreadId.make("thread:delegated-task:command%3Amcp%3Ax%3A1");
    const fenced = { sessionId: "link-1", label: "Laptop", access: "auto" as const };
    const pins: Array<{ threadId: ThreadId; itemId: string }> = [];
    const support = layerCoreSupport({
      wrapThreads: () => ({
        getThreadShell: (id) =>
          Effect.succeed(
            id === "missing" || id === "thread:delegated-task:command:mcp:x:1"
              ? null
              : id === deleted
                ? {
                    ...McpToolAccessTestkit.liveThreadShell(id),
                    deletedAt: DateTime.makeUnsafe("2026-01-01T00:00:00.000Z"),
                  }
                : id === threadId
                  ? McpToolAccessTestkit.liveThreadShell(id, {
                      runtimeMode: "approval-required",
                      interactionMode: "plan",
                    })
                  : {
                      ...McpToolAccessTestkit.liveThreadShell(id),
                      ...(id === linked || id === fencedThread ? { linkOrigin: fenced } : {}),
                    },
          ),
      }),
    });
    // The real Tracker, its agent pin recorded instead of stored.
    const layerPins = Layer.effect(
      ThreadDecisions.ThreadDecisions,
      Effect.map(ThreadDecisions.ThreadDecisions, (real) =>
        ThreadDecisions.ThreadDecisions.of({
          ...real,
          agentPin: (input) =>
            Effect.sync(() => {
              pins.push(input);
              return { messageId: MessageId.make(`message-for-${input.itemId}`) };
            }),
        }),
      ),
    ).pipe(Layer.provide(support));
    return Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      const pin = (target: ThreadId, invocation: McpInvocationContext.McpInvocationScope) =>
        server
          .callTool({ name: "t3_message_pin", arguments: { threadId: target, itemId: "item-1" } })
          .pipe(
            Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
            Effect.provideService(McpSchema.McpServerClient, client),
          );

      const own = yield* pin(threadId, scope);
      expect(own.isError).toBe(false);
      expect(own.structuredContent).toEqual({
        messageId: "message-for-item-1",
        link: `[${threadId}](t3-thread://v2/mcp-core-environment/${threadId})`,
        messageLink: `[${threadId}](t3-thread://v2/mcp-core-environment/${threadId}?message=message-for-item-1)`,
      });
      // The caller's thread asks before every change and is in plan mode (the mock below); it still pins.
      expect((yield* pin(other, scope)).isError).toBe(false);

      expect(declaredFailure(yield* pin(other, clientScope("read-only")))).toMatchObject({
        code: "capability_denied",
      });
      const linkedClient = {
        ...clientScope("auto"),
        client: { ...fenced, linked: true },
      };
      expect(declaredFailure(yield* pin(other, linkedClient))).toMatchObject({
        code: "capability_denied",
        message: expect.stringContaining("it may change only threads that link started"),
      });
      expect((yield* pin(linked, linkedClient)).isError).toBe(false);
      // A thread a fenced link started is fenced by its own shell's linkOrigin: it pins itself only.
      const fencedAgent = {
        ...scope,
        thread: {
          threadId: fencedThread,
          providerSessionId: "mcp-core-session",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
      };
      expect((yield* pin(fencedThread, fencedAgent)).isError).toBe(false);
      expect(declaredFailure(yield* pin(other, fencedAgent))).toMatchObject({
        code: "capability_denied",
        message: expect.stringContaining("it may change only threads that link started"),
      });
      expect(declaredFailure(yield* pin(ThreadId.make("missing"), scope))).toMatchObject({
        code: "thread_not_found",
      });
      expect(declaredFailure(yield* pin(deleted, scope))).toMatchObject({
        code: "thread_not_found",
      });
      // A delegated task's id with raw colons, as an agent copies it, names the stored thread.
      expect(
        (yield* pin(ThreadId.make("thread:delegated-task:command:mcp:x:1"), scope)).isError,
      ).toBe(false);
      expect(pins).toEqual([
        { threadId, itemId: "item-1" },
        { threadId: other, itemId: "item-1" },
        { threadId: linked, itemId: "item-1" },
        { threadId: fencedThread, itemId: "item-1" },
        { threadId: delegated, itemId: "item-1" },
      ]);
    }).pipe(
      Effect.provide(
        McpHttpServer.layerThreadToolkit.pipe(
          Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
          Layer.provide(layerPins),
          Layer.provide(support),
        ),
      ),
    );
  },
);

// Upstream keeps both private to its files, so the fork's tools carry copies that git does not merge.
it.effect(
  "the fork tools' copies of upstream's commandTool and required are still upstream's",
  () =>
    Effect.gen(function* () {
      const files = yield* FileSystem.FileSystem;
      const cut = (file: string, start: string, end: string) =>
        files.readFileString(`${import.meta.dirname}/thread/${file}`).pipe(
          Effect.map((text) => {
            const from = text.indexOf(start);
            expect(from).toBeGreaterThan(0);
            return text.slice(from, text.indexOf(end, from) + end.length);
          }),
        );
      // Each fork tool names its own success.
      const success = "  success: OrchestrationV2DispatchCommandResult,\n";
      const commandTool = yield* cut("tools.ts", "const commandTool = {", "\n};\n");
      expect(commandTool).toContain(success);
      expect(yield* cut("forkTools.ts", "const commandTool = {", "\n};\n")).toBe(
        commandTool.replace(success, ""),
      );
      expect(yield* cut("forkHandlers.ts", "const required = ", ";\n")).toBe(
        yield* cut("handlers.ts", "const required = ", ";\n"),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);
