import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as McpToolkitSupport from "../../../../testkit/McpToolkitSupport.ts";
import {
  gitManagerTestLayer,
  pullRequestServiceTestLayer,
  type PullRequestTestThread,
  v2PullRequestThread,
} from "../../../../testkit/PullRequestFixtures.ts";
import * as CatchUpStore from "../../../catchUp/CatchUpStore.ts";
import * as Orchestrator from "../../../orchestration-v2/Orchestrator.ts";
import * as PullRequestSyncReactor from "../../../orchestration-v2/PullRequestSyncReactor.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as PullRequestReviewGuideService from "../../../pullRequest/PullRequestReviewGuideService.ts";
import * as PullRequestWatchService from "../../../pullRequest/PullRequestWatchService.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as WorkspaceFolders from "../../../workspace/WorkspaceFolders.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as PullRequestsHandlers from "./handlers.ts";
import { PullRequestsToolkit } from "./tools.ts";

// Fork-only (FORK.md, "The catch-up page"): the plain words an agent gives with a pull request. The
// harness is the part of handlers.test.ts's these cases need.

const PROJECT_ID = ProjectId.make("project-1");
const THREAD_ID = ThreadId.make("thread-1");

const invocation: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment-1"),
  requestNamespace: "provider-session-1",
  thread: {
    threadId: THREAD_ID,
    providerSessionId: "provider-session-1",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(["pull-requests"]),
  issuedAt: 1,
};

const project: OrchestrationProjectShell = {
  id: PROJECT_ID,
  title: "Project",
  workspaceRoot: "/workspace/project",
  defaultModelSelection: null,
  scripts: [],
  repositoryIdentity: {
    canonicalKey: "github.com/t3tools/t3code",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "git@github.com:T3Tools/T3Code.git",
    },
    provider: SourceControlProviderKind.make("github"),
    displayName: "T3Tools/T3Code",
    owner: "T3Tools",
    name: "T3Code",
  },
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z",
};

function makeThread(pullRequests: ReadonlyArray<ThreadPullRequestLink>): PullRequestTestThread {
  return {
    id: THREAD_ID,
    projectId: PROJECT_ID,
    title: "Thread",
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: "/workspace/worktree",
    pullRequests,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-20T00:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    latestUserMessageAt: "2026-08-20T00:00:00.000Z",
  };
}

const makeLink = (
  number: number,
  source: ThreadPullRequestLink["source"] = "manual",
): ThreadPullRequestLink => ({
  host: "github.com",
  repository: "t3tools/t3code",
  number,
  url: `https://github.com/t3tools/t3code/pull/${number}`,
  source,
  linkedAt: "2026-08-10T00:00:00.000Z",
  snapshot: null,
  stack: null,
});

const layerBaseSupport = WorkspaceFolders.layer.pipe(
  Layer.provideMerge(
    McpToolkitSupport.makeMcpTestBaseLayer({
      prefix: "t3-mcp-prs-",
      name: "mcp-pull-requests",
      environmentDescriptor: {
        environmentId: EnvironmentId.make("environment-1"),
        label: "Test",
        platform: { os: "linux", arch: "x64" },
        serverVersion: "0.0.0",
        capabilities: { repositoryIdentity: false },
      },
    }),
  ),
);

const makeHarness = Effect.fn("makeHeadlineHarness")(function* (
  links: ReadonlyArray<ThreadPullRequestLink>,
) {
  const realProjects = yield* ProjectService.ProjectService;
  const realOrchestrator = yield* Orchestrator.OrchestratorV2;
  const realThreads = yield* ThreadManagement.ThreadManagementService;
  const realWorkspaceFolders = yield* WorkspaceFolders.WorkspaceFolders;
  const realCatchUp = yield* CatchUpStore.CatchUpStore;
  const headlines = yield* Ref.make<ReadonlyArray<string>>([]);
  const thread = makeThread(links);
  const layerDependencies = Layer.mergeAll(
    Layer.succeed(
      PullRequestSyncReactor.PullRequestSyncReactor,
      PullRequestSyncReactor.PullRequestSyncReactor.of({
        start: () => Effect.never,
        drain: Effect.void,
        requestSync: () => Effect.void,
      }),
    ),
    // The page's rows are tested with the store itself (CatchUp.test.ts).
    Layer.succeed(
      CatchUpStore.CatchUpStore,
      CatchUpStore.CatchUpStore.of({
        ...realCatchUp,
        setPullRequestHeadline: ({ host, repository, number, headline }) =>
          Ref.update(headlines, (all) => [...all, `${host}/${repository}#${number}: ${headline}`]),
      }),
    ),
    Layer.succeed(
      PullRequestWatchService.PullRequestWatchService,
      PullRequestWatchService.PullRequestWatchService.of({
        setWatching: () => Effect.die("unused"),
      }),
    ),
    Layer.succeed(
      ProjectService.ProjectService,
      ProjectService.ProjectService.of({
        ...realProjects,
        getShell: () => Effect.succeedSome(project),
        listShells: () => Effect.succeed([project]),
      }),
    ),
    Layer.succeed(
      PullRequestReviewGuideService.PullRequestReviewGuideService,
      PullRequestReviewGuideService.PullRequestReviewGuideService.of({
        get: () => Effect.never,
        generate: () => Effect.never,
      }),
    ),
    Layer.succeed(
      Orchestrator.OrchestratorV2,
      Orchestrator.OrchestratorV2.of({
        ...realOrchestrator,
        getThreadShell: () => Effect.succeed(v2PullRequestThread(thread)),
        dispatch: () => Effect.succeed({ sequence: 1, storedEvents: [] }),
      }),
    ),
    pullRequestServiceTestLayer({ addressedProject: () => Effect.succeed(project) }),
    gitManagerTestLayer({
      createPullRequest: (input) =>
        Effect.succeed({
          status: "created",
          url: "https://github.com/t3tools/t3code/pull/43",
          number: 43,
          baseBranch: "main",
          headBranch: "tools",
          title: input.title,
        }),
    }),
    Layer.succeed(
      WorkspaceFolders.WorkspaceFolders,
      WorkspaceFolders.WorkspaceFolders.of({
        ...realWorkspaceFolders,
        forThread: () => Effect.succeed({ folders: [], extraRoots: [] }),
      }),
    ),
    NodeServices.layer,
    ServerSettings.layerTest({}),
    Layer.succeed(
      ThreadManagement.ThreadManagementService,
      ThreadManagement.ThreadManagementService.of({
        ...realThreads,
        getThreadShell: () =>
          Effect.succeed({
            ...v2PullRequestThread(thread),
            activeRunId: RunId.make("run:pr-test"),
            status: "running",
          }),
      }),
    ),
  );
  const toolkit = yield* PullRequestsToolkit.pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(PullRequestsHandlers.layer).pipe(
        Layer.provide(layerDependencies),
      ),
    ),
  );
  const call = <Name extends "link_pull_request" | "pull_request_create">(
    name: Name,
    params: Parameters<typeof toolkit.handle<Name>>[1],
  ) =>
    toolkit
      .handle(name, params)
      .pipe(
        Stream.unwrap,
        Stream.runDrain,
        Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
        Effect.provide(layerDependencies),
      );
  return { headlines, call };
});

it.layer(layerBaseSupport)("pull request headlines", (it) => {
  it.effect("keeps the plain words a link comes with, for one linked before too", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness([makeLink(5)]);
      yield* harness.call("link_pull_request", {
        number: 5,
        headline: " It no longer\nflickers ",
      });
      // A session from before the field, and an empty one.
      yield* harness.call("link_pull_request", { number: 6 });
      yield* harness.call("link_pull_request", { number: 7, headline: " " });
      expect(yield* Ref.get(harness.headlines)).toEqual([
        "github.com/t3tools/t3code#5: It no longer flickers",
      ]);
    }),
  );

  it.effect("keeps the plain words a created pull request comes with", () =>
    Effect.gen(function* () {
      const harness = yield* makeHarness([makeLink(43, "stack-dismissed")]);
      yield* harness.call("pull_request_create", {
        title: "Add tools",
        headline: "You can merge from the chat",
        body: "Adds tools.",
        draft: true,
        private: true,
      });
      expect(yield* Ref.get(harness.headlines)).toEqual([
        "github.com/t3tools/t3code#43: You can merge from the chat",
      ]);
    }),
  );
});
