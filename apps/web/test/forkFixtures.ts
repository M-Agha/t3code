// Fork: what fakeEnvironment.ts asks of the fork, one call per seam. It imports only types from there,
// so the two modules have no cycle at load.
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";

import type { FakeThread } from "./fakeEnvironment";

export interface ForkFakeThread extends FakeThread {
  /** Fork (Parked): makes this a subagent T3 started under that thread (delegate_task), which takes messages.
   *  Only its shell says so: the fake server's getThreadFamily reads upstream's fields and gives it alone. */
  readonly delegateOf?: ThreadId;
  /** Fork (Parked): makes this a workflow run's agent step (MAIN-114). */
  readonly workflowStep?: true;
  /** Fork (Tracker): puts this in one of `extraProjects`, so in a folder no other case's thread uses. */
  readonly inProject?: ProjectId;
}

/** The parts of a thread's shell that a fork fixture sets, over upstream's. */
export function forkShellOf(
  thread: ForkFakeThread,
): Partial<
  Pick<OrchestrationV2ThreadShell, "lineage" | "createdBy" | "creationSource" | "projectId">
> {
  if (thread.delegateOf) {
    return {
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
      lineage: {
        rootThreadId: thread.id,
        parentThreadId: null,
        relationshipToParent: null,
        workflowStep: true,
      },
    };
  }
  return thread.inProject ? { projectId: thread.inProject } : {};
}

let takesFiles = true;

/** Until disposed, the environments installed are servers that take no attached files. */
export function serverTakesNoFiles(): Disposable {
  takesFiles = false;
  return { [Symbol.dispose]: () => void (takesFiles = true) };
}

export function forkServerConfig(config: ServerConfig): ServerConfig {
  if (takesFiles) return config;
  const { fileAttachments: _, ...capabilities } = config.environment.capabilities;
  return { ...config, environment: { ...config.environment, capabilities } };
}
