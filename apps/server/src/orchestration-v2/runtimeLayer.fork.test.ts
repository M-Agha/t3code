// Fork-only: the review-rounds workflow (FORK.md) sends findings to a builder that may be busy.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Stream from "effect/Stream";

import { makeScheduledTaskServiceLayer } from "../../testkit/ScheduledTaskHarness.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkflowAgentThreads from "../workflows/WorkflowAgentThreads.ts";
import { WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import { WorkflowForge, unavailable as unavailableForge } from "../workflows/WorkflowForge.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadIssueService from "./ThreadIssueService.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";

const layerTest = WorkflowAgentThreads.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      ThreadIssueService.layer,
      PeerMcpClient.layer.pipe(Layer.provideMerge(PeerLinks.layer)),
      ProviderRegistry.layerEmpty,
      Layer.succeed(WorkflowForge, unavailableForge),
    ),
  ),
  // The real threads, launches and projects, on one database in memory.
  Layer.provideMerge(makeScheduledTaskServiceLayer()),
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(ServerEnvironment.ServerEnvironment, {
        getEnvironmentId: Effect.succeed(EnvironmentId.make("workflow-busy")),
        getDescriptor: Effect.die("unused ServerEnvironment.getDescriptor"),
      }),
      ServerSettings.layerTest(),
      FetchHttpClient.layer,
      NodeCrypto.layer,
    ),
  ),
);

it.effect("queues steps behind their thread's own running turn, and collects a result", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const eventSink = yield* EventSink.EventSinkV2;
    const threadManagement = yield* ThreadManagementService.ThreadManagementService;
    const agents = yield* WorkflowAgents;
    const threadId = ThreadId.make("workflow-busy");
    yield* orchestrator.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make("workflow-busy:thread"),
      threadId,
      projectId: ProjectId.make("workflow-busy"),
      title: "Workflow busy",
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make("workflow-busy:own"),
      threadId,
      messageId: MessageId.make("workflow-busy:own"),
      text: "Work of its own.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    const runs = Effect.map(orchestrator.getThreadProjection(threadId), (thread) => thread.runs);
    const own = (yield* runs)[0]!;
    const now = yield* DateTime.now;
    const becomes = (run: OrchestrationV2Run, status: "running" | "completed") =>
      eventSink.write({
        commandId: CommandId.make(`${run.id}:${status}`),
        events: [
          {
            id: EventId.make(`${run.id}:${status}`),
            type: "run.updated",
            threadId,
            runId: run.id,
            occurredAt: now,
            payload: {
              ...run,
              status,
              startedAt: now,
              completedAt: status === "completed" ? now : null,
            },
          },
        ],
      });
    yield* becomes(own, "running");

    const send = (step: string, outputSchema: { readonly type: "object" } | undefined) =>
      agents.start({
        key: `workflow-busy/${step}/0`,
        origin: { runId: "workflow-busy", workflow: "busy", step },
        title: step,
        prompt: "Settle the findings.",
        outputSchema,
        model: undefined,
        project: undefined,
        environment: undefined,
        thread: threadId,
      });
    const turn = yield* send("fix-1", { type: "object" });
    const told = yield* send("report", undefined);
    assert.deepEqual(
      (yield* runs).map((run) => [run.id, run.status, run.explicitQueue]),
      [
        [own.id, "running", undefined],
        // Sent as a later turn. Without that mark, a provider that takes messages into a running
        // turn would get `report`, which asks for no result, in the middle of its work.
        [RunId.make(turn.turnId), "queued", true],
        [RunId.make(told.turnId), "queued", true],
      ],
    );

    const started = yield* orchestrator.streamDomainEvents.pipe(
      Stream.filter(
        (event) =>
          event.type === "run.updated" &&
          event.payload.id === turn.turnId &&
          event.payload.status !== "queued",
      ),
      Stream.runHead,
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* becomes((yield* runs)[0]!, "completed");
    yield* Fiber.join(started);
    yield* threadManagement.submitRunOutput({
      threadId,
      commandId: CommandId.make("workflow-busy:submit"),
      json: '{"head":"abc"}',
    });
    yield* becomes((yield* runs)[1]!, "completed");

    const result = yield* agents.result(turn);
    assert.deepEqual([result.ending, result.output], ["completed", { head: "abc" }]);
  }).pipe(Effect.provide(layerTest)),
);
