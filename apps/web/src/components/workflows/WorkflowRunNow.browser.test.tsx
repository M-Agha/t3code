// oxlint-disable t3code/no-mock-soup-in-tests -- a fork test from before upstream banned mocks in new tests (6068); upstream grandfathers its own the same way (legacy-mock-soup-allowlist.json).
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Cause from "effect/Cause";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WorkflowRequestError } from "@t3tools/contracts/workflow";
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
  /** Where the page was sent, as the router was asked. */
  navigations: [] as Array<unknown>,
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
vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: (() => (options: unknown) => {
    state.navigations.push(options);
    return Promise.resolve();
  }) as never,
}));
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
          : AsyncResult.failure(Cause.fail(new WorkflowRequestError({ message: state.fail }))),
      );
    }) as never,
}));

const pressRunNow = async (workflow: string) => {
  await page.getByRole("button", { name: "Run a workflow now" }).click();
  await page.getByRole("menuitem", { name: workflow }).click();
};

describe("WorkflowRunNow", () => {
  it("starts a scheduled workflow with a fresh key per press and opens each run on its environment", async () => {
    state.workflows = [
      { name: "upstream-upgrade", scheduled: true },
      { name: "release" },
      { name: "nightly-report", scheduled: true },
    ];
    state.starts = [];
    state.navigations = [];
    const screen = await render(<WorkflowRunNow environmentId={environmentId} />);
    try {
      await page.getByRole("button", { name: "Run a workflow now" }).click();
      const items = page.getByRole("menuitem");
      await expect
        .poll(() => items.elements().map((item) => item.textContent))
        .toEqual(["upstream-upgrade", "nightly-report"]);
      await page.getByRole("menuitem", { name: "upstream-upgrade" }).click();
      await pressRunNow("upstream-upgrade");

      await expect.poll(() => state.navigations.length).toBe(2);
      const [first, second] = state.starts;
      expect(state.starts.map((start) => start.workflow)).toEqual([
        "upstream-upgrade",
        "upstream-upgrade",
      ]);
      expect(first?.idempotencyKey).not.toBe(second?.idempotencyKey);
      // The environment is named: the run is on this server, which need not be the primary one.
      expect(state.navigations).toEqual(
        state.starts.map((start) => ({
          to: "/workflows",
          search: { env: "laptop", run: `run-${start.idempotencyKey}` },
        })),
      );
    } finally {
      await screen.unmount();
    }
  });

  it("shows nothing when no workflow runs on a schedule, or the session cannot operate", async () => {
    state.workflows = [{ name: "release" }];
    const unscheduled = await render(<WorkflowRunNow environmentId={environmentId} />);
    try {
      expect(unscheduled.container.querySelector("button")).toBeNull();
    } finally {
      await unscheduled.unmount();
    }

    state.workflows = [{ name: "upstream-upgrade", scheduled: true }];
    state.operate = false;
    try {
      const readOnly = await render(<WorkflowRunNow environmentId={environmentId} />);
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
    state.navigations = [];
    state.fail = "Workflow upstream-upgrade is not registered.";
    using toast = vi.spyOn(toastManager, "add");
    const screen = await render(<WorkflowRunNow environmentId={environmentId} />);
    try {
      await pressRunNow("upstream-upgrade");
      await expect.poll(() => state.starts.length).toBe(1);
      await expect.poll(() => toast.mock.calls.length).toBe(1);
      expect(toast.mock.calls[0]?.[0]).toMatchObject({
        type: "error",
        title: "Could not start upstream-upgrade",
        description: "Workflow upstream-upgrade is not registered.",
      });
      expect(state.navigations).toEqual([]);
    } finally {
      state.fail = null;
      await screen.unmount();
    }
  });
});
