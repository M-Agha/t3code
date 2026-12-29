// Fork (FORK.md, "Tundra on the phone"): what a fork fixture sets reaches the thread's shell.
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { threadWithHistory } from "../test/fakeEnvironment";
import { forkShellOf } from "../test/forkFixtures";

it.each([
  ["a thread", {}],
  ["a delegate's", { delegateOf: ThreadId.make("parent") }],
  ["a workflow step", { workflowStep: true }],
] as const)("%s is in its project, on its branch", (_, kind) => {
  const place = { inProject: ProjectId.make("other"), onBranch: "feature/long" };
  expect(forkShellOf({ ...threadWithHistory("one", 1), ...place, ...kind })).toMatchObject({
    projectId: "other",
    branch: "feature/long",
  });
});
