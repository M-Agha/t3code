import { mSource } from "gt-react";
import type { AnyRouter } from "@tanstack/react-router";
import type { WorkflowQuestion, WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { stubGlobal } from "../../../test/render";

const state = vi.hoisted(() => ({
  settings: null as unknown as ClientSettings,
  settingsListeners: new Set<() => void>(),
  toast: vi.fn(),
  closeToast: vi.fn(),
  live: vi.fn(),
  ids: null as unknown as Atom.Writable<ReadonlyArray<string>>,
  navigate: vi.fn(),
}));
vi.mock(import("../ui/toast"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    toastManager: {
      ...actual.toastManager,
      add: state.toast as never,
      close: state.closeToast as never,
    },
  };
});
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, workflowsLive: state.live as never },
  };
});
vi.mock(import("./useWorkflowEnvironmentIds"), async (original) => {
  // Made here: the factory runs before this module's own bindings exist.
  const { Atom } = await import("effect/reactivity");
  state.ids = Atom.make<ReadonlyArray<string>>([]);
  return { ...(await original()), workflowEnvironmentIdsAtom: state.ids as never };
});
vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  subscribeClientSettings: ((listener: () => void) => {
    state.settingsListeners.add(listener);
    return () => state.settingsListeners.delete(listener);
  }) as never,
  getClientSettings: (() => state.settings) as never,
}));

import { startWorkflowNotifications } from "./WorkflowNotificationCoordinator";

const liveAtom = Atom.family((_environmentId: string) =>
  Atom.make<AsyncResult.AsyncResult<WorkflowRunsSnapshot, never>>(AsyncResult.initial()),
);
state.live.mockImplementation(({ environmentId }: { environmentId: string }) =>
  liveAtom(environmentId),
);

class TestNotification extends EventTarget {
  static permission = "granted";
  static sent: TestNotification[] = [];
  close = vi.fn();
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    super();
    TestNotification.sent.push(this);
  }
}

const question = (runId: string, title: string): WorkflowQuestion => ({
  runId,
  name: "approve",
  request: { title, choices: ["Yes", "No"] },
  askedAt: "2026-12-09T08:00:00.000Z",
  thread: null,
});
const q1 = question("run-1", "Upgrade the fork?");
const q2 = question("run-2", "Install the build?");
const snapshot = (...questions: ReadonlyArray<WorkflowQuestion>): WorkflowRunsSnapshot => ({
  workflows: [],
  runs: [],
  questions,
});

let focused = false;
const route = { routeId: "/_chat/" };

// The mocked modules read `state`, so every test resets it before starting the service.
const setup = () => {
  vi.clearAllMocks();
  localStorage.clear();
  // The work Mac's settings: Thread notifications and in-app notifications off.
  state.settings = {
    ...DEFAULT_CLIENT_SETTINGS,
    notificationMode: "off",
    inAppNotificationsEnabled: false,
  };
  state.settingsListeners.clear();
  TestNotification.sent = [];
  focused = false;
  route.routeId = "/_chat/";
  const stack = new DisposableStack();
  stack.defer(() => localStorage.clear());
  const registry = AtomRegistry.make();
  stack.defer(() => registry.dispose());
  registry.set(state.ids, ["env"]);
  stack.use(stubGlobal("Notification", TestNotification));
  stack.use(vi.spyOn(window, "focus").mockImplementation(() => undefined));
  stack.use(vi.spyOn(document, "hasFocus").mockImplementation(() => focused));
  stack.use(vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible"));
  const router = {
    state: { matches: [route] },
    navigate: state.navigate,
  } as unknown as AnyRouter;
  let stop = () => {};
  return {
    start: () => {
      stop = startWorkflowNotifications(registry, router, mSource);
    },
    stop: () => stop(),
    list: (...questions: ReadonlyArray<WorkflowQuestion>) =>
      registry.set(liveAtom("env"), AsyncResult.success(snapshot(...questions))),
    changeSettings: (patch: Partial<ClientSettings>) => {
      state.settings = { ...state.settings, ...patch };
      for (const listener of state.settingsListeners) listener();
    },
    [Symbol.dispose]: () => {
      stop();
      stack.dispose();
    },
  };
};

const opened = { to: "/workflows", search: { env: "env", run: "run-1" } };

it("announces each open question once, across a restart", () => {
  using app = setup();
  app.start();
  app.list(q1);
  expect(TestNotification.sent.map((sent) => [sent.title, sent.options])).toEqual([
    [
      "Input needed",
      {
        body: "Upgrade the fork?",
        tag: `workflow:${JSON.stringify(["run-1", "approve"])}`,
        silent: true,
      },
    ],
  ]);

  app.stop();
  app.start();
  app.list(q1);
  expect(TestNotification.sent).toHaveLength(1);

  app.list(q1, q2);
  expect(TestNotification.sent.map((sent) => sent.options.body)).toEqual([
    "Upgrade the fork?",
    "Install the build?",
  ]);
});

it("presents while thread notifications and in-app notifications are both off", () => {
  using app = setup();
  app.start();
  app.list(q1);
  expect(TestNotification.sent).toHaveLength(1);
  focused = true;
  app.list(q1, q2);
  expect(state.toast).toHaveBeenCalledTimes(1);
});

it("opens the run in All runs on a click", () => {
  using app = setup();
  app.start();
  app.list(q1);
  const notification = TestNotification.sent[0]!;
  notification.dispatchEvent(new Event("click"));
  expect(notification.close).toHaveBeenCalled();
  expect(state.navigate).toHaveBeenCalledWith(opened);
});

it("shows a toast while T3 is focused, and nothing on the Workflows page", () => {
  using app = setup();
  focused = true;
  app.start();
  app.list(q1);
  expect(TestNotification.sent).toHaveLength(0);
  expect(state.toast).toHaveBeenCalledTimes(1);
  const toast = state.toast.mock.calls[0]![0] as {
    title: string;
    description: string;
    actionProps: { onClick: () => void };
  };
  expect([toast.title, toast.description]).toEqual(["Input needed", "Upgrade the fork?"]);
  toast.actionProps.onClick();
  expect(state.navigate).toHaveBeenCalledWith(opened);

  route.routeId = "/_chat/workflows";
  app.list(q1, q2);
  expect(state.toast).toHaveBeenCalledTimes(1);
  expect(TestNotification.sent).toHaveLength(0);
  // Seen on the page, so it is not announced again once T3 is left.
  focused = false;
  route.routeId = "/_chat/";
  app.list(q2);
  expect(TestNotification.sent).toHaveLength(0);
});

it("closes a question's notification once it is no longer open", () => {
  using app = setup();
  app.start();
  app.list(q1);
  const notification = TestNotification.sent[0]!;
  app.list();
  expect(notification.close).toHaveBeenCalled();
});

it("stays quiet while workflow notifications are off, and turning them off closes what is open", () => {
  using app = setup();
  app.start();
  app.list(q1);
  const notification = TestNotification.sent[0]!;
  app.changeSettings({ workflowNotifications: false });
  expect(notification.close).toHaveBeenCalled();

  state.live.mockClear();
  app.stop();
  app.start();
  app.list(q1, q2);
  expect(state.live).not.toHaveBeenCalled();
  expect(TestNotification.sent).toHaveLength(1);
  expect(state.toast).not.toHaveBeenCalled();
});
