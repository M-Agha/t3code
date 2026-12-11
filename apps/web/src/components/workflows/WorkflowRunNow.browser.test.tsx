import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Cause from "effect/Cause";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { toastManager } from "../ui/toast";
import { WorkflowRunNow } from "./WorkflowRunNow";

const environmentId = EnvironmentId.make("laptop");

const state = vi.hoisted(() => ({
  live: { query: "live" },
  workflows: [] as ReadonlyArray<{ name: string; scheduled?: true }>,
  starts: [] as Array<{ workflow: string; idempotencyKey: string }>,
  fail: null as string | null,
  operate: true,
}));
const canOperate = Atom.make(true);
const cannotOperate = Atom.make(false);

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      workflowsLive: (() => state.live) as never,
      startWorkflowRun: {
        ...actual.serverEnvironment.startWorkflowRun,
        permissionAtom: () => (state.operate ? canOperate : cannotOperate),
      },
    },
  };
});
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((request: unknown) => ({
    data: request === state.live ? { workflows: state.workflows, runs: [], questions: [] } : null,
    error: null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));
// The server's start: a second start with the same key would be the same run.
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() =>
    (value: { readonly input: { workflow: string; idempotencyKey: string } }) => {
      state.starts.push(value.input);
      return Promise.resolve(
        state.fail === null
          ? AsyncResult.success({ runId: `run-${value.input.idempotencyKey}` })
          : AsyncResult.failure(Cause.fail({ problem: state.fail })),
      );
    }) as never,
}));

const pressRunNow = async (workflow: string) => {
  await page.getByRole("button", { name: "Run a workflow now" }).click();
  await page.getByRole("menuitem", { name: workflow }).click();
};

describe("WorkflowRunNow", () => {
  it("starts a scheduled workflow with a fresh key per press and opens each run", async () => {
    state.workflows = [
      { name: "upstream-upgrade", scheduled: true },
      { name: "release" },
      { name: "nightly-report", scheduled: true },
    ];
    state.starts = [];
    const opened: Array<string> = [];
    const screen = await render(
      <WorkflowRunNow environmentId={environmentId} onStarted={(runId) => opened.push(runId)} />,
    );
    try {
      await page.getByRole("button", { name: "Run a workflow now" }).click();
      const items = page.getByRole("menuitem");
      await expect
        .poll(() => items.elements().map((item) => item.textContent))
        .toEqual(["upstream-upgrade", "nightly-report"]);
      await page.getByRole("menuitem", { name: "upstream-upgrade" }).click();
      await pressRunNow("upstream-upgrade");

      await expect.poll(() => opened.length).toBe(2);
      const [first, second] = state.starts;
      expect(state.starts.map((start) => start.workflow)).toEqual([
        "upstream-upgrade",
        "upstream-upgrade",
      ]);
      expect(first?.idempotencyKey).not.toBe(second?.idempotencyKey);
      expect(opened).toEqual(state.starts.map((start) => `run-${start.idempotencyKey}`));
    } finally {
      await screen.unmount();
    }
  });

  it("shows nothing when no workflow runs on a schedule, or the session cannot operate", async () => {
    state.workflows = [{ name: "release" }];
    const unscheduled = await render(
      <WorkflowRunNow environmentId={environmentId} onStarted={vi.fn()} />,
    );
    try {
      expect(unscheduled.container.querySelector("button")).toBeNull();
    } finally {
      await unscheduled.unmount();
    }

    state.workflows = [{ name: "upstream-upgrade", scheduled: true }];
    state.operate = false;
    try {
      const readOnly = await render(
        <WorkflowRunNow environmentId={environmentId} onStarted={vi.fn()} />,
      );
      try {
        expect(readOnly.container.querySelector("button")).toBeNull();
      } finally {
        await readOnly.unmount();
      }
    } finally {
      state.operate = true;
    }
  });

  it("says why a start failed and opens nothing", async () => {
    state.workflows = [{ name: "upstream-upgrade", scheduled: true }];
    state.starts = [];
    state.fail = "Workflow upstream-upgrade is not registered.";
    const onStarted = vi.fn();
    using toast = vi.spyOn(toastManager, "add");
    const screen = await render(
      <WorkflowRunNow environmentId={environmentId} onStarted={onStarted} />,
    );
    try {
      await pressRunNow("upstream-upgrade");
      await expect.poll(() => state.starts.length).toBe(1);
      expect(onStarted).not.toHaveBeenCalled();
      await expect.poll(() => toast.mock.calls.length).toBe(1);
      expect(toast.mock.calls[0]?.[0]).toMatchObject({
        type: "error",
        title: "Could not start upstream-upgrade",
      });
    } finally {
      state.fail = null;
      await screen.unmount();
    }
  });
});
