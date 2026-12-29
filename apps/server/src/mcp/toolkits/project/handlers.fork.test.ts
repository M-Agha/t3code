import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, EventId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import { BeforeFirstRun } from "../../../orchestration-v2/beforeFirstRun.ts";
import * as ProjectStore from "../../../orchestration-v2/ProjectStore.ts";
import * as ThreadImportService from "../../../orchestration-v2/ThreadImportService.ts";
import * as DocumentText from "../../../provider/DocumentText.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as ProjectHandlers from "./handlers.ts";
import { ProjectToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment");

/** Fork-only: handlers.test.ts's `clientLaunchHarness`, cut to a linked environment's import. */
const linkedImportHarness = (input: {
  readonly importThread: ThreadImportService.ThreadImportService["Service"]["importThread"];
}) => {
  const projectId = ProjectId.make("project:client-target");
  const modelSelection = {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    model: "claude-opus",
  };
  const layerBase = McpToolkitSupport.makeMcpTestBaseLayer({
    prefix: "t3-client-launch-",
    name: "mcp-project-handlers",
    environmentDescriptor: {
      environmentId,
      label: "Test",
      platform: { os: "linux", arch: "x64" },
      serverVersion: "0.0.0",
      capabilities: { repositoryIdentity: false },
    },
  });
  const layerSeed = Layer.effectDiscard(
    Effect.gen(function* () {
      const projectStore = yield* ProjectStore.ProjectStoreV2;
      yield* projectStore.apply({
        sequence: 1,
        eventId: EventId.make("seed:project:client-target"),
        aggregateKind: "project",
        aggregateId: projectId,
        occurredAt: "2026-01-01T00:00:00.000Z",
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        type: "project.created",
        payload: {
          projectId,
          title: "client-target",
          workspaceRoot: "/projects/client-target",
          defaultModelSelection: modelSelection,
          scripts: [],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      });
    }),
  );
  const layerSupport = layerSeed.pipe(Layer.provideMerge(layerBase));

  const layerDependencies = Layer.mergeAll(
    layerSupport,
    Layer.effect(
      ThreadImportService.ThreadImportService,
      Effect.map(ThreadImportService.ThreadImportService, (real) =>
        ThreadImportService.ThreadImportService.of({ ...real, importThread: input.importThread }),
      ),
    ).pipe(Layer.provide(layerSupport)),
    Layer.succeed(McpInvocationContext.McpInvocationContext, {
      environmentId,
      requestNamespace: "client:session-1",
      thread: undefined,
      client: {
        sessionId: "session-1",
        label: "Claude Code",
        access: "full-access",
        linked: true,
        hostedAppUrl: undefined,
      },
      issuedAt: 0,
      capabilities: new Set(["orchestration" as const]),
    }),
    DocumentText.layer.pipe(Layer.provideMerge(NodeServices.layer)),
  );

  return Effect.gen(function* () {
    const built = yield* Layer.build(
      McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer).pipe(
        Layer.provideMerge(layerDependencies),
      ),
    );
    const toolkit = yield* ProjectToolkit.pipe(Effect.provideContext(built));
    const call = <Name extends keyof typeof ProjectToolkit.tools>(
      name: Name,
      params: Parameters<typeof toolkit.handle<Name>>[1],
    ) =>
      toolkit
        .handle(name, params)
        .pipe(Stream.unwrap, Stream.runCollect, Effect.provideContext(built));
    return { projectId, modelSelection, built, call };
  });
};

// (fork) FORK.md, "Tracker rows on a handoff".
it.effect("an import writes no message later than now, and takes rows it cannot read", () =>
  Effect.scoped(
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-11-30T12:00:00.000Z"));
      const seen: Array<
        Parameters<ThreadImportService.ThreadImportService["Service"]["importThread"]>[0]
      > = [];
      let before: BeforeFirstRun["Service"] | undefined;
      const { projectId, modelSelection, call } = yield* linkedImportHarness({
        importThread: (input) =>
          Effect.serviceOption(BeforeFirstRun).pipe(
            Effect.map((given) => {
              seen.push(input);
              before = Option.getOrUndefined(given);
              return {
                threadId: ThreadId.make("thread:import:test"),
                projectId: input.projectId,
                created: true,
                runId: null,
              };
            }),
          ),
      });
      const result = yield* call("t3_thread_import", {
        source: {
          environmentId: EnvironmentId.make("elsewhere"),
          threadId: ThreadId.make("thread-there"),
          handoffId: "handoff-skewed",
        },
        projectId,
        title: "Moved",
        modelSelection,
        // The source's clock runs a day ahead of this one.
        messages: [
          { role: "user", text: "Migrate it.", createdAt: "2026-11-29T12:00:00.000Z" },
          { role: "assistant", text: "Started.", createdAt: "2026-12-01T12:00:00.000Z" },
        ],
        forkThreadRows: { questions: "not rows" },
        runtimeMode: "approval-required",
        interactionMode: "plan",
      });
      expect(result.at(-1)?.result).toMatchObject({ projectId, created: true });
      expect(seen.map((input) => input.messages.map((message) => message.createdAt))).toEqual([
        ["2026-11-29T12:00:00.000Z", "2026-11-30T11:59:59.999Z"],
      ]);
      // The modes the move asks for, not the link's own.
      expect(seen[0]).toMatchObject({ runtimeMode: "approval-required", interactionMode: "plan" });
      // Rows go to the Tracker, which checks them; the tool's schema lets any through.
      expect(before).toBeTypeOf("function");
    }),
  ),
);
