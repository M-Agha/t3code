// Fork: what fakeEnvironment.ts asks of the fork, one call per seam. It imports only types from there,
// so the two modules have no cycle at load.
import type { ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";
import { createOrchestrationV2TurnItemVisibility } from "@t3tools/shared/orchestrationV2Timeline";
import * as DateTime from "effect/DateTime";

import type { FakeThread } from "./fakeEnvironment";

export interface ForkFakeThread extends FakeThread {
  /** Fork (Parked): makes this a subagent T3 started under that thread (delegate_task), which takes messages.
   *  Only its shell says so: the fake server's getThreadFamily reads upstream's fields and gives it alone. */
  readonly delegateOf?: ThreadId;
  /** Fork (Parked): makes this a workflow run's agent step (MAIN-114). */
  readonly workflowStep?: true;
  /** Fork (Tracker): puts this in one of `extraProjects`, so in a folder no other case's thread uses. */
  readonly inProject?: ProjectId;
  /** Fork (Tundra on the phone): its branch, where a picture needs another than upstream's "main". */
  readonly onBranch?: string;
  /** Fork (The Messages tab): when its person last sent a message. */
  readonly lastSentAt?: string;
  /** Fork (The Messages tab): the run at work, as its shell says. */
  readonly atWork?: RunId;
  /** Fork (Tundra on the phone): its thread group, whose rows are drawn as an outline where groups are on. */
  readonly inGroup?: string;
}

/** The parts of a thread's shell that a fork fixture sets, over upstream's. */
export function forkShellOf(
  thread: ForkFakeThread,
): Partial<
  Pick<
    OrchestrationV2ThreadShell,
    | "lineage"
    | "createdBy"
    | "creationSource"
    | "projectId"
    | "branch"
    | "group"
    | "pendingRuntimeRequest"
    | "status"
    | "latestUserAuthoredMessageAt"
    | "activeRunId"
    | "visibleItemCount"
  >
> {
  const isVisible = createOrchestrationV2TurnItemVisibility({ ...thread, attempts: [] });
  const place = {
    // Fork (The Messages tab): without a rewound run's items, as the server counts.
    visibleItemCount: thread.items.filter(isVisible).length,
    ...(thread.inProject ? { projectId: thread.inProject } : {}),
    ...(thread.onBranch ? { branch: thread.onBranch } : {}),
    ...(thread.atWork ? { activeRunId: thread.atWork } : {}),
    ...(thread.lastSentAt
      ? { latestUserAuthoredMessageAt: DateTime.makeUnsafe(thread.lastSentAt) }
      : {}),
    ...(thread.inGroup ? { group: { id: thread.inGroup, name: thread.inGroup } } : {}),
  };
  if (thread.delegateOf) {
    const request = thread.runtimeRequests?.[0];
    return {
      ...place,
      // What a subagent waits for shows in its parent's chat, by its shell, while its run is live.
      ...(request
        ? {
            status: "waiting" as const,
            pendingRuntimeRequest: {
              id: request.id,
              kind: request.kind,
              createdAt: request.createdAt,
            },
          }
        : {}),
      lineage: {
        rootThreadId: thread.delegateOf,
        parentThreadId: thread.delegateOf,
        relationshipToParent: "subagent",
      },
      createdBy: "agent",
      creationSource: "mcp",
    };
  }
  if (thread.workflowStep) {
    return {
      ...place,
      lineage: {
        rootThreadId: thread.id,
        parentThreadId: null,
        relationshipToParent: null,
        workflowStep: true,
      },
    };
  }
  return place;
}

let takesFiles = true;
let takesSecrets = false;
let machine: string | null = null;

/** Until disposed, the environments installed are a machine of this name (upstream's is fixed). */
export function machineNamed(name: string): Disposable {
  machine = name;
  return { [Symbol.dispose]: () => void (machine = null) };
}

/** Until disposed, the environments installed are servers that take no attached files. */
export function serverTakesNoFiles(): Disposable {
  takesFiles = false;
  return { [Symbol.dispose]: () => void (takesFiles = true) };
}

/** Until disposed, the environments installed are servers that keep a pasted secret in a file. */
export function serverTakesSecrets(): Disposable {
  takesSecrets = true;
  return { [Symbol.dispose]: () => void (takesSecrets = false) };
}

export function forkServerConfig(served: ServerConfig): ServerConfig {
  const named =
    machine === null
      ? served
      : { ...served, environment: { ...served.environment, label: machine } };
  const config = takesSecrets ? { ...named, pastedSecretFiles: true } : named;
  if (takesFiles) return config;
  const { fileAttachments: _, ...capabilities } = config.environment.capabilities;
  return { ...config, environment: { ...config.environment, capabilities } };
}
