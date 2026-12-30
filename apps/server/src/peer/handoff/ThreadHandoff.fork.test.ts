import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { THREAD_HANDOFF_ROWS_VERSION } from "@t3tools/contracts/threadDecisions";
import { expect, it } from "@effect/vitest";
import * as Fiber from "effect/Fiber";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Queue from "effect/Queue";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as AssetSigner from "../../assets/AssetSigner.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as DecisionJudge from "../../decisions/DecisionJudge.ts";
import * as ThreadDecisions from "../../decisions/ThreadDecisions.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ServerHttp from "../../http.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { ProjectToolkit } from "../../mcp/toolkits/project/tools.ts";
import * as CommandReceiptStore from "../../orchestration-v2/CommandReceiptStore.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import * as ImportedHistory from "../../orchestration-v2/importedHistory.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadImportService from "../../orchestration-v2/ThreadImportService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../../testkit/CapturingCodexAdapter.ts";
import * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import * as PeerForwarding from "../PeerForwarding.ts";
import * as PeerLinks from "../PeerLinks.ts";
import { descriptorOf, layerLinkingEnvironment, linkTo, servePeer } from "../PeerLinks.testkit.ts";
import * as PeerMcpClient from "../PeerMcpClient.ts";
import * as HandoffGit from "./HandoffGit.ts";
import * as HandoffImport from "./HandoffImport.ts";
import * as ThreadHandoff from "./ThreadHandoff.ts";
import { withTrackerRows } from "./withTrackerRows.ts";

// Fork-only (FORK.md, "Tracker rows on a handoff"). The two environments are ThreadHandoff.test.ts's,
// cut to what these moves need, each with a Tracker of its own.

const laptop = descriptorOf("environment-laptop", "Laptop");
// A fork box, as every fork environment says it reads the Tracker rows a move carries.
const box = descriptorOf("environment-box", "Box", {
  forkThreadRows: THREAD_HANDOFF_ROWS_VERSION,
});
// The same box as an official build describes it: nothing about the fork's rows.
const officialBox = descriptorOf("environment-box", "Box");

// (fork) Each environment's Tracker, on its own database; nothing here reaches the judge.
// Fresh: the test's layers share one memo map, and each environment has a database of its own.
const layerDecisions = () =>
  Layer.fresh(
    ThreadDecisions.layer.pipe(
      Layer.provide(
        Layer.succeed(
          DecisionJudge.DecisionJudge,
          DecisionJudge.DecisionJudge.of({
            judge: () => Effect.undefined,
            find: () => Effect.undefined,
            withdrawn: () => Effect.undefined,
          }),
        ),
      ),
    ),
  );
const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };

const git = (cwd: string, args: ReadonlyArray<string>) =>
  VcsProcess.VcsProcess.pipe(
    Effect.flatMap((processes) =>
      processes.run({
        operation: "ThreadHandoff.test",
        command: "git",
        cwd,
        args,
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
        },
      }),
    ),
    Effect.map((result) => result.stdout),
    Effect.orDie,
  );

/** An origin and the laptop's and the box's clones of it. */
const makeRepos = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-thread-handoff-" });
  const origin = path.join(root, "origin.git");
  const seed = path.join(root, "seed");
  yield* fileSystem.makeDirectory(seed);
  yield* git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  yield* git(seed, ["init", "--quiet", "--initial-branch=main"]);
  yield* fileSystem.writeFileString(path.join(seed, "app.ts"), "export const version = 1;\n");
  yield* git(seed, ["add", "."]);
  yield* git(seed, ["commit", "--quiet", "-m", "start"]);
  yield* git(seed, ["remote", "add", "origin", origin]);
  yield* git(seed, ["push", "--quiet", "origin", "main"]);
  const laptopRepo = path.join(root, "laptop");
  const boxRepo = path.join(root, "box");
  yield* git(root, ["clone", "--quiet", origin, laptopRepo]);
  yield* git(root, ["clone", "--quiet", origin, boxRepo]);
  // A local remote names no repository to match on, so each clone knows the origin by a
  // forge address that git rewrites to the local one.
  const forgeUrl = "https://github.com/acme/handoff-app.git";
  for (const repo of [laptopRepo, boxRepo]) {
    yield* git(repo, ["remote", "set-url", "origin", forgeUrl]);
    yield* git(repo, ["config", `url.${origin}.insteadOf`, forgeUrl]);
  }
  return { root, laptopRepo, boxRepo, origin, forgeUrl };
});

const seedProject = (id: string, workspaceRoot: string) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const store = yield* ProjectStore.ProjectStoreV2;
      yield* store.apply({
        sequence: 1,
        eventId: EventId.make(`seed-project:${id}`),
        aggregateKind: "project",
        aggregateId: ProjectId.make(id),
        occurredAt: "2026-10-01T00:00:00.000Z",
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        type: "project.created",
        payload: {
          projectId: ProjectId.make(id),
          title: "app",
          workspaceRoot,
          defaultModelSelection: null,
          scripts: [],
          createdAt: "2026-10-01T00:00:00.000Z",
          updatedAt: "2026-10-01T00:00:00.000Z",
        },
      });
    }),
  ).pipe(Layer.provide(ProjectStore.layer));

/** What each test runs on: a test HTTP server, git, and Node. */
const layerTestHost = Layer.mergeAll(NodeHttpServer.layerTest, VcsProcess.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

/** A real orchestrator on an in-memory database, with a capturing provider. */
const layerOrchestration = (
  name: string,
  workspace: string,
  captured: Ref.Ref<ReadonlyArray<CapturedTurn>>,
  holdTurn?: Effect.Effect<void>,
) => {
  const layerDatabase = SqlitePersistence.layerMemory;
  const layerStores = Layer.mergeAll(
    layerDatabase,
    EventStore.layer.pipe(Layer.provideMerge(layerDatabase)),
    ProjectionStore.layer.pipe(Layer.provideMerge(layerDatabase)),
  );
  const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
    {
      name,
      runtimePolicyOverride: {
        cwd: workspace,
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly", access: { type: "fullAccess" }, networkAccess: false },
      },
    },
    ProviderAdapterRegistry.layerSingle(
      makeCapturingCodexAdapter(captured, {
        response: `${name} replied.`,
        modelSelection,
        ...(holdTurn === undefined ? {} : { holdTurn }),
      }),
    ),
    { databaseLayer: layerDatabase },
  );
  return ThreadManagement.layer.pipe(
    Layer.provideMerge(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
    Layer.provideMerge(Layer.merge(layerOrchestrator, ServerSettings.layerTest())),
    Layer.provideMerge(EventSink.layer.pipe(Layer.provide(layerStores))),
    Layer.provideMerge(layerStores),
  );
};

/** The box: its real tools on a real /mcp, with uploads, on its own repo. */
const serveBox = (
  boxRepo: string,
  stateDir: string,
  captured: Ref.Ref<ReadonlyArray<CapturedTurn>>,
  descriptor = box,
) =>
  Effect.gen(function* () {
    const core = yield* Layer.mergeAll(
      Layer.merge(ThreadImportService.layer, layerDecisions()).pipe(
        Layer.provideMerge(layerOrchestration("box", boxRepo, captured)),
      ),
      VcsProcess.layer,
    ).pipe(
      Layer.provide(NodeCrypto.layer),
      // Not merged out: uploads are signed, stored and read with the served peer's own.
      Layer.provide(
        ServerSecretStore.layer.pipe(
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), stateDir)),
        ),
      ),
      Layer.provideMerge(NodeServices.layer),
      Layer.build,
    );
    const layerCore = Layer.succeedContext(core);
    // One signer for the tool that signs an upload URL and the route that checks it.
    const layerUploads = Layer.succeedContext(
      yield* Layer.mergeAll(AssetSigner.layer, DocumentText.layer).pipe(
        Layer.provide(
          ServerSecretStore.layer.pipe(
            Layer.provideMerge(ServerConfig.layerTest(process.cwd(), stateDir)),
          ),
        ),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        Layer.build,
      ),
    );
    const layerBoxEnv = Layer.succeed(ServerEnvironment.ServerEnvironment, {
      getEnvironmentId: Effect.succeed(descriptor.environmentId),
      getDescriptor: Effect.succeed(descriptor),
    });
    const layerBoxPeerLinks = PeerMcpClient.layer.pipe(
      Layer.provideMerge(PeerLinks.layer),
      Layer.provide(FetchHttpClient.layer),
    );
    const layerBoxSupport = McpToolkitSupport.layerMcpToolkitSupport.pipe(
      Layer.provideMerge(seedProject("project:box", boxRepo)),
      Layer.provide(ServerConfig.layerTest(process.cwd(), stateDir)),
      Layer.provide(layerBoxPeerLinks),
      Layer.provide(layerBoxEnv),
      Layer.provide(FetchHttpClient.layer),
    );
    const tools = Layer.mergeAll(
      McpHttpServer.layerOrchestratorToolkit,
      McpHttpServer.layerProjectRegistration,
      McpHttpServer.layerAttachmentToolkit,
    ).pipe(
      Layer.provide(HandoffImport.layer.pipe(Layer.provide(HandoffGit.layer))),
      // (fork) The project tools take the box's Tracker rows into the box's own ThreadDecisions.
      Layer.provide(
        Layer.succeed(
          ThreadDecisions.ThreadDecisions,
          Context.get(core, ThreadDecisions.ThreadDecisions),
        ),
      ),
      Layer.provide(layerBoxSupport),
      Layer.provide(layerCore),
      Layer.provide(layerUploads),
      Layer.provide(NodeCrypto.layer),
    );
    const served = yield* servePeer(descriptor, tools, ServerHttp.layerAttachmentUploadRoute).pipe(
      Effect.provide(Layer.merge(layerCore, layerUploads)),
    );
    return {
      ...served,
      orchestrator: Context.get(core, Orchestrator.OrchestratorV2),
      decisions: Context.get(core, ThreadDecisions.ThreadDecisions),
    };
  });

/** The laptop: a real orchestrator with a thread mid-conversation, linked to the box. */
const makeLaptop = (
  laptopRepo: string,
  captured: Ref.Ref<ReadonlyArray<CapturedTurn>>,
  holdTurn?: Effect.Effect<void>,
  /** This laptop's own services as the move sees them, over the real ones. */
  seenByTheMove: {
    readonly forwarding?: (
      real: PeerForwarding.PeerForwarding["Service"],
    ) => PeerForwarding.PeerForwarding["Service"];
    readonly threads?: (
      real: ThreadManagement.ThreadManagementService["Service"],
    ) => ThreadManagement.ThreadManagementService["Service"];
    readonly links?: (real: PeerLinks.PeerLinks["Service"]) => PeerLinks.PeerLinks["Service"];
  } = {},
) =>
  Effect.gen(function* () {
    const linking = yield* layerLinkingEnvironment(laptop).pipe(Layer.build);
    const path = yield* Path.Path;
    const core = yield* layerOrchestration("laptop", laptopRepo, captured, holdTurn).pipe(
      Layer.provideMerge(
        ServerSecretStore.layer.pipe(
          Layer.provideMerge(
            ServerConfig.layerTest(
              process.cwd(),
              path.join(path.dirname(laptopRepo), "laptop-state"),
            ),
          ),
        ),
      ),
      Layer.provideMerge(NodeServices.layer),
      Layer.build,
    );
    const layerHere = ThreadHandoff.layer.pipe(
      Layer.provideMerge(
        Layer.effect(
          PeerForwarding.PeerForwarding,
          Effect.map(PeerForwarding.PeerForwarding, seenByTheMove.forwarding ?? ((real) => real)),
        ).pipe(Layer.provide(PeerForwarding.layer)),
      ),
      Layer.provide(HandoffGit.layer),
      // On the orchestrator's database, not the link store's, which is provided first.
      Layer.provideMerge(layerDecisions().pipe(Layer.provide(Layer.succeedContext(core)))),
      Layer.provide(McpToolkitSupport.layerMcpToolkitSupport),
      Layer.provide(seedProject("project:laptop", laptopRepo)),
      Layer.provide(
        Layer.succeed(ServerEnvironment.ServerEnvironment, {
          getEnvironmentId: Effect.succeed(laptop.environmentId),
          getDescriptor: Effect.succeed(laptop),
        }),
      ),
      Layer.provide(
        Layer.effect(
          PeerLinks.PeerLinks,
          Effect.map(PeerLinks.PeerLinks, seenByTheMove.links ?? ((real) => real)),
        ).pipe(Layer.provideMerge(Layer.succeedContext(linking))),
      ),
      Layer.provide(
        Layer.effect(
          ThreadManagement.ThreadManagementService,
          Effect.map(
            ThreadManagement.ThreadManagementService,
            seenByTheMove.threads ?? ((real) => real),
          ),
        ).pipe(Layer.provide(Layer.succeedContext(core))),
      ),
      Layer.provide(Layer.succeedContext(core)),
      Layer.provide(VcsProcess.layer),
      Layer.provide(NodeCrypto.layer),
      // Uploads go to the box's own address, not the test server's.
      Layer.provide(FetchHttpClient.layer),
      Layer.provideMerge(NodeServices.layer),
      Layer.fresh,
    );
    const here = yield* Layer.build(layerHere);
    return {
      links: Context.get(linking, PeerLinks.PeerLinks),
      orchestrator: Context.get(core, Orchestrator.OrchestratorV2),
      threads: Context.get(core, ThreadManagement.ThreadManagementService),
      sink: Context.get(core, EventSink.EventSinkV2),
      handoff: Context.get(here, ThreadHandoff.ThreadHandoff),
      decisions: Context.get(here, ThreadDecisions.ThreadDecisions),
    };
  });

const threadId = ThreadId.make("thread:laptop-login");

/** The laptop's thread: one finished turn about the bug, on the laptop's checkout. */
const createThread = (
  laptopEnv: Effect.Success<ReturnType<typeof makeLaptop>>,
  laptopRepo: string,
  id = threadId,
) =>
  laptopEnv.orchestrator.dispatch({
    type: "thread.create",
    createdBy: "user",
    creationSource: "web",
    commandId: CommandId.make(`command:create:${id}`),
    threadId: id,
    projectId: ProjectId.make("project:laptop"),
    title: "Flaky login test",
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: laptopRepo,
  });

const seedThread = (laptopEnv: Effect.Success<ReturnType<typeof makeLaptop>>, laptopRepo: string) =>
  Effect.gen(function* () {
    yield* createThread(laptopEnv, laptopRepo);
    yield* laptopEnv.orchestrator.dispatch({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make("command:send:laptop-login"),
      threadId,
      messageId: MessageId.make("message:laptop-login:1"),
      text: "LAPTOP_QUESTION: why does the login test flake?",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    yield* idle(laptopEnv.orchestrator, threadId);
  });

/** The thread's projection once `done` holds, read after each of its events. */
const until = (
  orchestrator: Orchestrator.OrchestratorV2["Service"],
  id: ThreadId,
  done: (projection: OrchestrationV2ThreadProjection) => boolean,
) =>
  orchestrator.streamStoredEvents.pipe(
    Stream.filter((stored) => stored.event.threadId === id),
    Stream.mapEffect(() => orchestrator.getThreadProjection(id)),
    Stream.filter(done),
    Stream.runHead,
    Effect.flatMap(Effect.fromOption),
    Effect.orDie,
  );

const idle = (orchestrator: Orchestrator.OrchestratorV2["Service"], id: ThreadId) =>
  until(
    orchestrator,
    id,
    (projection) =>
      projection.runs.length > 0 &&
      projection.runs.every(
        (run) => !["queued", "starting", "running", "waiting", "preparing"].includes(run.status),
      ),
  );

it.live.each([
  { peer: "a fork, which reads them", descriptor: box, carried: true },
  { peer: "a fork over a limited link", descriptor: box, link: "auto" as const, carried: true },
  { peer: "an official build, which would refuse them", descriptor: officialBox, carried: false },
  {
    peer: "a fork reading another version of them",
    descriptor: descriptorOf("environment-box", "Box", {
      forkThreadRows: THREAD_HANDOFF_ROWS_VERSION + 1,
    }),
    carried: false,
  },
])("(fork) the Tracker's rows move with a thread only to $peer", ({ descriptor, link, carried }) =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns, descriptor);
      const a = yield* makeLaptop(laptopRepo, turns);
      yield* linkTo(a.links, b, link ?? "full-access");
      yield* seedThread(a, laptopRepo);

      yield* a.orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:send:laptop-login:2"),
        threadId,
        messageId: MessageId.make("message:laptop-login:2"),
        text: "And on CI?",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
      });
      yield* idle(a.orchestrator, threadId);

      // On the laptop: every message pinned, an item parked, an artifact linked.
      const sent = (yield* a.orchestrator.getThreadProjection(threadId)).messages;
      expect(sent.map((message) => message.text)).toEqual([
        "LAPTOP_QUESTION: why does the login test flake?",
        "And on CI?",
      ]);
      for (const message of sent) {
        yield* a.decisions.setPinned({ threadId, messageId: message.id, pinned: true });
      }
      yield* a.decisions.park({
        threadId,
        items: [{ kind: "me", text: "Check the CI logs." }],
        parkedBy: "user",
      });
      yield* a.decisions.linkArtifact({ threadId, url: "https://claude.ai/artifact/loginNotes" });
      // Read up to date, as the move's own sync leaves it.
      yield* a.decisions.sync(threadId);
      const before = yield* a.decisions.snapshot(threadId);

      const moved = yield* a.handoff.start({ threadId, environmentId: box.environmentId });
      if (moved.state !== "departed") return yield* Effect.die("not departed");

      // On the box: the same rows, the pins on that copy's own messages; or none at all.
      const there = yield* b.decisions.snapshot(moved.threadId);
      expect(there.pinned.map((pin) => [pin.messageId, pin.role, pin.firstLine])).toEqual(
        carried
          ? [
              [`${moved.threadId}:000000`, "user", sent[0]?.text],
              // Since 6992 a move carries what the timeline shows, so the reply between them too.
              [`${moved.threadId}:000002`, "user", sent[1]?.text],
            ]
          : [],
      );
      expect(there.parked.map((item) => [item.text, item.state, item.parkedBy])).toEqual(
        carried ? [["Check the CI logs.", "open", "user"]] : [],
      );
      expect(there.artifacts.map((artifact) => artifact.url)).toEqual(
        carried ? ["https://claude.ai/artifact/loginNotes"] : [],
      );
      // The laptop's copy keeps its rows: it is read-only, not gone.
      expect(yield* a.decisions.snapshot(threadId)).toEqual(before);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it("upstream's own cases move to a machine that reads this version of the rows", () => {
  expect(
    THREAD_HANDOFF_ROWS_VERSION,
    "ThreadHandoff.test.ts's `box` reads version 1: give it the new one, or its moves carry no rows.",
  ).toBe(1);
});

it.live(
  "a carried pin names its message, though the subagents' reports are imported before it",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const { root, laptopRepo, boxRepo } = yield* makeRepos;
        const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
        const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
        const releases = yield* Queue.unbounded<void>();
        const a = yield* makeLaptop(laptopRepo, turns, Queue.take(releases));
        yield* linkTo(a.links, b, "full-access");
        const seeding = yield* seedThread(a, laptopRepo).pipe(Effect.forkScoped);
        const asked = (yield* until(a.orchestrator, threadId, (projection) =>
          projection.runs.some((run) => run.status === "running"),
        )).runs.at(-1)!;
        yield* a.orchestrator.dispatch({
          type: "delegated_task.request",
          commandId: CommandId.make("command:delegate:laptop-login"),
          parentThreadId: threadId,
          parentRunId: asked.id,
          parentNodeId: asked.rootNodeId!,
          task: "SUBAGENT_TASK: bisect the flake",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          completionWake: "always",
          createdBy: "agent",
          creationSource: "mcp",
        });
        // The thread's own turn ends; its subagent is still at work.
        yield* Queue.offer(releases, undefined);
        yield* Fiber.join(seeding);
        // Dispose before stopping so the completion cannot wake the parent during the move.
        const [task] = (yield* a.orchestrator.getThreadProjection(threadId)).subagents;
        yield* a.orchestrator.dispatch({
          type: "delegated_task.completion-delivery.dispose",
          commandId: CommandId.make("command:delegate:laptop-login:dispose"),
          parentThreadId: threadId,
          taskId: task!.id,
        });
        yield* a.threads.stopDelegatedTasks({
          threadId,
          commandId: CommandId.make("command:delegate:laptop-login:stop"),
        });
        yield* until(a.orchestrator, threadId, (projection) =>
          ["cancelled", "interrupted"].includes(projection.subagents[0]?.status ?? ""),
        );
        // A pin is carried by its message's place in the import, and since 6253 upstream puts the
        // reports ahead of the last exchange.
        const [asked0] = (yield* a.orchestrator.getThreadProjection(threadId)).messages;
        yield* a.decisions.setPinned({ threadId, messageId: asked0!.id, pinned: true });
        yield* a.handoff.start({ threadId, environmentId: box.environmentId });
        const moved = (yield* a.orchestrator.getThreadProjection(threadId)).thread.handoff;
        if (moved?.state !== "departed") return yield* Effect.die("the thread did not move");
        const there = yield* idle(b.orchestrator, moved.threadId);
        const reports = there.messages.find((message) =>
          message.text.includes("Task: SUBAGENT_TASK: bisect the flake"),
        );
        const pins = (yield* b.decisions.snapshot(moved.threadId)).pinned;
        const askedThere = there.messages.find((message) => message.text === asked0!.text);
        expect(pins.map((pin) => [pin.messageId, pin.firstLine])).toEqual([
          [askedThere!.id, asked0!.text],
        ]);
        expect(there.messages.indexOf(askedThere!)).toBeGreaterThan(
          there.messages.indexOf(reports!),
        );
      }),
    ).pipe(Effect.provide(layerTestHost)),
);

it.live("a move sent twice carries one reading of the rows, and a later pin stays here", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      const sent: Array<unknown> = [];
      const landed = yield* Deferred.make<void>();
      const pinned = yield* Deferred.make<void>();
      // The first import lands on the box and its reply is lost; the owner pins before the next send.
      const a = yield* makeLaptop(laptopRepo, turns, undefined, {
        forwarding: (real) => ({
          ...real,
          call: (scope, tool, environmentId, params) =>
            tool.name === "t3_thread_import"
              ? Effect.suspend(() => {
                  sent.push(params);
                  return real.call(scope, tool, environmentId, params);
                }).pipe(
                  Effect.tap(() =>
                    sent.length > 1
                      ? Effect.void
                      : Deferred.succeed(landed, undefined).pipe(
                          Effect.andThen(Deferred.await(pinned)),
                          Effect.andThen(
                            new OrchestratorMcpFailure({
                              code: "orchestration_error",
                              message: "The linked environment stopped answering.",
                            }),
                          ),
                        ),
                  ),
                )
              : real.call(scope, tool, environmentId, params),
        }),
      });
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, laptopRepo);
      yield* a.decisions.park({
        threadId,
        items: [{ kind: "me", text: "Check the CI logs." }],
        parkedBy: "user",
      });
      yield* a.orchestrator.dispatch({
        type: "thread.pin",
        commandId: CommandId.make("command:pin:laptop-login"),
        threadId,
        orderKey: "gm",
      });
      const moving = yield* a.handoff
        .start({ threadId, environmentId: box.environmentId })
        .pipe(Effect.forkScoped);
      yield* Deferred.await(landed);
      const [asked] = (yield* a.orchestrator.getThreadProjection(threadId)).messages;
      yield* a.decisions.setPinned({ threadId, messageId: asked!.id, pinned: true });
      yield* Deferred.succeed(pinned, undefined);
      const moved = yield* Fiber.join(moving);
      if (moved.state !== "departed") return yield* Effect.die("not departed");

      expect(sent).toHaveLength(2);
      expect(sent[1]).toEqual(sent[0]);
      // The rows join upstream's own arguments, here where the thread was pinned.
      expect(sent[0]).toMatchObject({ pin: { orderKey: "gm" }, forkThreadRows: { pins: [] } });
      const there = yield* b.decisions.snapshot(moved.threadId);
      expect(there.parked.map((item) => item.text)).toEqual(["Check the CI logs."]);
      expect(there.pinned).toEqual([]);
      expect((yield* idle(b.orchestrator, moved.threadId)).runs).toHaveLength(1);
      expect((yield* a.decisions.snapshot(threadId)).pinned).toHaveLength(1);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

// The rows name a message by its place among the sent ones, found by its role, time and text.
it.live("a pin lands on its own message past ones that share its role, time or text", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      const reads: Array<unknown> = [];
      let arrive: Effect.Effect<unknown> = Effect.void;
      const a = yield* makeLaptop(laptopRepo, turns, undefined, {
        // Read in pages of three, and more messages arrive after the first page.
        threads: (real) => ({
          ...real,
          getTimelinePage: (id, options) =>
            real.getTimelinePage(id, { ...options, limit: 3 }).pipe(
              Effect.tap(() => {
                reads.push(options);
                return reads.length === 1 ? arrive : Effect.void;
              }),
            ),
        }),
      });
      yield* linkTo(a.links, b, "full-access");
      yield* createThread(a, laptopRepo);
      // Past the 200,000 characters a message is sent with; six of these fill the 4 MiB budget.
      const long = "\u8a9e".repeat(200_001);
      const history = [
        // An exact twin of the first pinned one, which the budget leaves out.
        { role: "user", text: long, createdAt: "2026-10-06T10:01:00.000Z" },
        // Pinned, the first that is sent, and a twin that is sent too.
        { role: "user", text: long, createdAt: "2026-10-06T10:01:00.000Z" },
        { role: "user", text: long, createdAt: "2026-10-06T10:01:00.000Z" },
        { role: "assistant", text: long, createdAt: "2026-10-06T10:02:00.000Z" },
        { role: "assistant", text: long, createdAt: "2026-10-06T10:03:00.000Z" },
        { role: "assistant", text: long, createdAt: "2026-10-06T10:04:00.000Z" },
        { role: "assistant", text: long, createdAt: "2026-10-06T10:05:00.000Z" },
        // Pinned, the last that is sent.
        { role: "assistant", text: "Done.", createdAt: "2026-10-06T10:06:00.000Z" },
        // Those that arrive, each the last one but for its role, its text or its time.
        { role: "user", text: "Done.", createdAt: "2026-10-06T10:06:00.000Z" },
        { role: "assistant", text: "Not done.", createdAt: "2026-10-06T10:06:00.000Z" },
        { role: "assistant", text: "Done.", createdAt: "2026-10-06T10:07:00.000Z" },
      ] as const;
      const events = history.map((message, index) =>
        ImportedHistory.importedMessageEvents({ prefix: "seed", threadId, index, message }),
      );
      yield* a.sink.write({ events: events.slice(0, 8).flat() });
      arrive = a.sink.write({ events: events.slice(8).flat() }).pipe(Effect.orDie);
      for (const id of ["000001", "000007"]) {
        yield* a.decisions.setPinned({
          threadId,
          messageId: MessageId.make(`${threadId}:${id}`),
          pinned: true,
        });
      }

      const moved = yield* a.handoff.start({ threadId, environmentId: box.environmentId });
      if (moved.state !== "departed") return yield* Effect.die("not departed");
      // The eight there at first: the rows' messages are the ones the move read, not a second reading.
      expect(reads).toHaveLength(3);
      expect((yield* a.orchestrator.getThreadProjection(threadId)).messages).toHaveLength(11);
      const there = yield* idle(b.orchestrator, moved.threadId);
      expect(
        there.messages.filter((message) => message.id.startsWith(`${moved.threadId}:0`)),
      ).toHaveLength(7);
      const { pinned } = yield* b.decisions.snapshot(moved.threadId);
      expect(pinned.map((pin) => pin.messageId).toSorted()).toEqual([
        `${moved.threadId}:000000`,
        `${moved.threadId}:000006`,
      ]);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

// Upstream sends the time an item starts: later than its message's when that was sent on later, and
// earlier than its last change when a reply took a while.
it.live("a pin lands on a message sent on later, and on a reply that took a while", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      const a = yield* makeLaptop(laptopRepo, turns);
      yield* linkTo(a.links, b, "full-access");
      yield* createThread(a, laptopRepo);
      const at = (minute: number) => DateTime.makeUnsafe(Date.UTC(2026, 9, 6, 10, minute));
      const events = [
        { role: "user", text: "Steered in.", written: 1, started: 4, ended: 5 },
        { role: "assistant", text: "Took a while.", written: 6, started: 6, ended: 9 },
      ] as const;
      yield* a.sink.write({
        events: events.flatMap(({ role, text, written, started, ended }, index) =>
          ImportedHistory.importedMessageEvents({
            prefix: "seed",
            threadId,
            index,
            message: { role, text, createdAt: DateTime.formatIso(at(written)) },
          }).map((event) =>
            event.type === "turn-item.updated"
              ? {
                  ...event,
                  payload: {
                    ...event.payload,
                    startedAt: at(started),
                    completedAt: at(ended),
                    updatedAt: at(ended),
                  },
                }
              : event,
          ),
        ),
      });
      for (const id of ["000000", "000001"]) {
        yield* a.decisions.setPinned({
          threadId,
          messageId: MessageId.make(`${threadId}:${id}`),
          pinned: true,
        });
      }
      const moved = yield* a.handoff.start({ threadId, environmentId: box.environmentId });
      if (moved.state !== "departed") return yield* Effect.die("not departed");
      const { pinned } = yield* b.decisions.snapshot(moved.threadId);
      expect(pinned.map((pin) => [pin.messageId, pin.firstLine]).toSorted()).toEqual([
        [`${moved.threadId}:000000`, "Steered in."],
        [`${moved.threadId}:000001`, "Took a while."],
      ]);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

interface Said {
  readonly id: string;
  readonly role?: "user" | "assistant";
  readonly text?: string;
  readonly minute?: number;
}
const saidAt = (minute = 1) => DateTime.makeUnsafe(Date.UTC(2026, 9, 6, 10, minute));

/**
 * Moves over stand-ins: a thread shows what `shown` holds, `matched` takes the ids its rows are for, and
 * the other machine refuses an import while `peer.refuses`.
 */
const moves = () => {
  const shown: { now: ReadonlyArray<Said> } = { now: [] };
  const matched: Array<ReadonlyArray<string>> = [];
  const peer = { refuses: false };
  const read = (id: ThreadId = threadId, beforePosition = Number.POSITIVE_INFINITY) =>
    Effect.flatMap(ThreadManagement.ThreadManagementService, (threads) =>
      threads.getTimelinePage(id, {
        view: "messages",
        beforePosition,
        limit: 2_000,
      }),
    );
  const send = (messages: ReadonlyArray<Said>) =>
    Effect.flatMap(PeerForwarding.PeerForwarding, (forwarding) =>
      forwarding.call({} as never, ProjectToolkit.tools.t3_thread_import, box.environmentId, {
        source: { environmentId: laptop.environmentId, threadId, handoffId: "handoff" },
        messages: messages.map(({ id, role = "user", text = id, minute }) => ({
          role,
          text,
          createdAt: DateTime.formatIso(saidAt(minute)),
        })),
      } as never),
    ).pipe(Effect.match({ onFailure: (error) => error.message, onSuccess: () => "sent" }));
  const layer = Layer.mergeAll(
    Layer.succeed(PeerForwarding.PeerForwarding, {
      call: () =>
        Effect.suspend(() => (peer.refuses ? Effect.fail({ message: "refused" }) : Effect.void)),
    } as never),
    Layer.succeed(PeerLinks.PeerLinks, {
      resolve: () => Effect.succeed({ capabilities: box.capabilities }),
    } as never),
    Layer.succeed(ThreadManagement.ThreadManagementService, {
      getTimelinePage: () =>
        Effect.sync(() => ({
          items: shown.now.map(({ id, role = "user", text = id, minute }, position) => ({
            position,
            item: {
              type: `${role}_message`,
              messageId: MessageId.make(id),
              text,
              startedAt: saidAt(minute),
            },
          })),
        })),
    } as never),
    Layer.succeed(ThreadDecisions.ThreadDecisions, {
      handoffRows: (_: ThreadId, ids: ReadonlyArray<string>) =>
        Effect.sync(() => void matched.push(ids)),
    } as never),
  );
  return { shown, matched, peer, read, send, layer };
};

// Upstream may come to read the conversation another way (6992 did): a move that fails says so.
it.effect("a move sends rows only for what it last read, and none it did not read", () => {
  const { shown, matched, read, send, layer } = moves();
  return withTrackerRows(
    Effect.gen(function* () {
      expect(yield* send([{ id: "kept" }])).toBe(
        "The conversation could not be read. Move it again.",
      );
      shown.now = [{ id: "rewound" }];
      yield* read();
      shown.now = [{ id: "kept" }];
      yield* read();
      expect(yield* send([{ id: "kept" }, { id: "rewound" }])).toBe("sent");
      expect(matched).toEqual([["kept", "handoff-report:0"]]);
      // Landed: nothing of the conversation stays in memory.
      expect(yield* send([{ id: "kept" }])).toBe(
        "The conversation could not be read. Move it again.",
      );
    }),
  ).pipe(Effect.provide(layer));
});

it.effect("a sent message is not taken for a later one of another role, time or text", () => {
  const { shown, matched, read, send, layer } = moves();
  const sent: Said = { id: "sent", role: "user", text: "Go on.", minute: 1 };
  return withTrackerRows(
    Effect.gen(function* () {
      const others: ReadonlyArray<Said> = [
        { ...sent, id: "another role", role: "assistant" },
        { ...sent, id: "another time", minute: 2 },
        { ...sent, id: "another text", text: "Stop." },
      ];
      for (const other of others) {
        shown.now = [sent, other];
        yield* read();
        yield* send([sent]);
      }
      expect(matched).toEqual([["sent"], ["sent"], ["sent"]]);
    }),
  ).pipe(Effect.provide(layer));
});

// Upstream holds room for the user's first and last typed prompt when automated ones fill a move.
it.effect("messages left out between two that are sent take neither one's row", () => {
  const { shown, matched, read, send, layer } = moves();
  const typed: ReadonlyArray<Said> = [
    { id: "typed first", text: "Go on.", minute: 1 },
    { id: "typed last", text: "Go on.", minute: 5 },
  ];
  return withTrackerRows(
    Effect.gen(function* () {
      shown.now = [
        typed[0]!,
        { id: "left out", text: "Go on.", minute: 2 },
        typed[1]!,
        { id: "left out too", text: "Go on.", minute: 6 },
        { id: "newest", minute: 7 },
      ];
      yield* read();
      yield* send([...typed, { id: "newest", minute: 7 }]);
      expect(matched).toEqual([["typed first", "typed last", "newest"]]);
    }),
  ).pipe(Effect.provide(layer));
});

it.effect(
  "a refused move keeps its reading for the next send, till ten other threads are read",
  () => {
    const { shown, peer, read, send, layer } = moves();
    const others = Array.from({ length: 10 }, (_, index) => ThreadId.make(`other-${index}`));
    return withTrackerRows(
      Effect.gen(function* () {
        shown.now = [{ id: "kept" }];
        yield* read();
        yield* read(others[0]);
        // Read again, it is the newest reading: nine others since, and the tenth is the one to go.
        yield* read();
        yield* Effect.forEach(others.slice(1), (other) => read(other));
        peer.refuses = true;
        expect(yield* send([{ id: "kept" }])).toBe("refused");
        peer.refuses = false;
        expect(yield* send([{ id: "kept" }])).toBe("sent");
        yield* read();
        yield* Effect.forEach(others, (other) => read(other));
        // Its next page alone is no reading of it.
        yield* read(threadId, 5);
        expect(yield* send([{ id: "kept" }])).toBe(
          "The conversation could not be read. Move it again.",
        );
      }),
    ).pipe(Effect.provide(layer));
  },
);

it.live("a move sent twice to an official build asks once whether it reads the rows", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns, officialBox);
      let resolved = 0;
      // How often the link had been resolved as each send left, and as the first one's reply was lost.
      const atSend: Array<number> = [];
      let atLoss = 0;
      const a = yield* makeLaptop(laptopRepo, turns, undefined, {
        links: (real) => ({
          ...real,
          resolve: (environmentId) =>
            Effect.suspend(() => {
              resolved += 1;
              return real.resolve(environmentId);
            }),
        }),
        forwarding: (real) => ({
          ...real,
          call: (scope, tool, environmentId, params) => {
            if (tool.name !== "t3_thread_import")
              return real.call(scope, tool, environmentId, params);
            atSend.push(resolved);
            return real.call(scope, tool, environmentId, params).pipe(
              Effect.tap(() => {
                if (atSend.length > 1) return Effect.void;
                atLoss = resolved;
                return new OrchestratorMcpFailure({
                  code: "orchestration_error",
                  message: "The linked environment stopped answering.",
                });
              }),
            );
          },
        }),
      });
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, laptopRepo);
      const moved = yield* a.handoff.start({ threadId, environmentId: box.environmentId });
      expect(moved.state).toBe("departed");
      expect(atSend).toHaveLength(2);
      expect(atLoss).toBeGreaterThan(0);
      expect(atSend[1]).toBe(atLoss);
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

it.live("a move whose link is gone when its rows are read fails and leaves the thread here", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      let imports = 0;
      let unlink: Effect.Effect<unknown> = Effect.void;
      const a = yield* makeLaptop(laptopRepo, turns, undefined, {
        // The move reads the conversation first, then the link for its rows.
        threads: (real) => ({
          ...real,
          getTimelinePage: (id, options) =>
            real.getTimelinePage(id, options).pipe(Effect.tap(() => unlink)),
        }),
        forwarding: (real) => ({
          ...real,
          call: (scope, tool, environmentId, params) => {
            if (tool.name === "t3_thread_import") imports += 1;
            return real.call(scope, tool, environmentId, params);
          },
        }),
      });
      unlink = a.links.unlink(box.environmentId).pipe(Effect.orDie);
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, laptopRepo);
      const failure = yield* Effect.flip(
        a.handoff.start({ threadId, environmentId: box.environmentId }),
      );
      const message = `This environment is not linked to ${box.environmentId}. t3_environment_links lists the linked ones.`;
      expect(failure.message).toBe(message);
      expect(imports).toBe(0);
      const { thread } = yield* a.orchestrator.getThreadProjection(threadId);
      expect(thread.handoff).toMatchObject({ state: "failed", lastError: message });
    }),
  ).pipe(Effect.provide(layerTestHost)),
);

// Ending it would leave the thread live on both machines.
it.live("a move that may have landed stays open when its link cannot be read on a retry", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, laptopRepo, boxRepo } = yield* makeRepos;
      const turns = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
      const b = yield* serveBox(boxRepo, path.join(root, "box-state"), turns);
      let repliesLost = true;
      let linkLost: "after the conversation" | "now" | "no" = "no";
      const landed = new Set<unknown>();
      const a = yield* makeLaptop(laptopRepo, turns, undefined, {
        threads: (real) => ({
          ...real,
          getTimelinePage: (id, options) =>
            real.getTimelinePage(id, options).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  if (linkLost !== "no") linkLost = "now";
                }),
              ),
            ),
        }),
        links: (real) => ({
          ...real,
          resolve: (environmentId) =>
            Effect.suspend(() => {
              if (linkLost !== "now") return real.resolve(environmentId);
              linkLost = "no";
              return real.resolve(EnvironmentId.make("environment-gone"));
            }),
        }),
        forwarding: (real) => ({
          ...real,
          call: (scope, tool, environmentId, params) =>
            real.call(scope, tool, environmentId, params).pipe(
              Effect.tap((result) => {
                if (tool.name !== "t3_thread_import") return Effect.void;
                landed.add(result);
                return repliesLost
                  ? new OrchestratorMcpFailure({
                      code: "orchestration_error",
                      message: "The linked environment stopped answering.",
                    })
                  : Effect.void;
              }),
            ),
        }),
      });
      yield* linkTo(a.links, b, "full-access");
      yield* seedThread(a, laptopRepo);
      const state = a.orchestrator
        .getThreadProjection(threadId)
        .pipe(Effect.map(({ thread }) => thread.handoff?.state));

      yield* Effect.flip(a.handoff.start({ threadId, environmentId: box.environmentId }));
      expect(landed.size).toBeGreaterThan(0);
      expect(yield* state).toBe("departing");

      // The conversation is read, then not the link its rows ask about.
      repliesLost = false;
      landed.clear();
      linkLost = "after the conversation";
      yield* a.handoff.settle(threadId);
      expect(linkLost).toBe("no");
      expect(landed.size).toBe(0);
      expect(yield* state).toBe("departing");

      yield* a.handoff.settle(threadId);
      expect(yield* state).toBe("departed");
    }),
  ).pipe(Effect.provide(layerTestHost)),
);
