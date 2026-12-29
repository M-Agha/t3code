// oxlint-disable t3code/no-mock-soup-in-tests -- a fork test from before upstream banned mocks in new tests (6068); upstream grandfathers its own the same way (legacy-mock-soup-allowlist.json).
import { mSource } from "gt-react";
import type { AnyRouter } from "@tanstack/react-router";
import type { WorkflowQuestion, WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { stubGlobal } from "../../../test/render";
import { takeUses } from "~/forkUse";

const state = vi.hoisted(() => ({
  settings: null as unknown as ClientSettings,
  settingsListeners: new Set<() => void>(),
  hydrated: true,
  hydrationListeners: new Set<() => void>(),
  toast: vi.fn(),
  closeToast: vi.fn(),
  live: vi.fn(),
  ids: null as unknown as Atom.Writable<ReadonlyArray<string>>,
  catalog: null as unknown as Atom.Writable<ReadonlyArray<string>>,
  primary: null as unknown as Atom.Writable<string | null>,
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
vi.mock(import("../../state/presentation"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  state.catalog = Atom.make<ReadonlyArray<string>>([]);
  return {
    ...actual,
    environmentSummaries: {
      ...actual.environmentSummaries,
      environmentIdsAtom: state.catalog as never,
    },
  };
});
vi.mock(import("../../state/primaryEnvironment"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  state.primary = Atom.make<string | null>(null);
  return { ...(await original()), primaryEnvironmentIdAtom: state.primary as never };
});
vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  subscribeClientSettings: ((listener: () => void) => {
    state.settingsListeners.add(listener);
    return () => state.settingsListeners.delete(listener);
  }) as never,
  subscribeClientSettingsHydration: ((listener: () => void) => {
    state.hydrationListeners.add(listener);
    return () => state.hydrationListeners.delete(listener);
  }) as never,
  isClientSettingsHydrated: (() => state.hydrated) as never,
  getClientSettings: (() => state.settings) as never,
}));

import {
  askWorkflowNotificationPermission,
  startWorkflowNotifications,
} from "./WorkflowNotificationCoordinator";

const liveAtom = Atom.family((_environmentId: string) =>
  Atom.make<AsyncResult.AsyncResult<WorkflowRunsSnapshot, Error>>(AsyncResult.initial()),
);
state.live.mockImplementation(({ environmentId }: { environmentId: string }) =>
  liveAtom(environmentId),
);

class TestNotification extends EventTarget {
  static permission = "granted";
  static sent: TestNotification[] = [];
  /** The constructor throws, as a browser that rejects desktop presentation does. */
  static refuses = false;
  static requestPermission = vi.fn(async () => "granted");
  close = vi.fn();
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    super();
    if (TestNotification.refuses) throw new TypeError("Illegal constructor");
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
let visibility: DocumentVisibilityState = "visible";
const route: { routeId: string; search: Record<string, unknown> } = {
  routeId: "/_chat/",
  search: {},
};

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
  state.hydrated = true;
  state.hydrationListeners.clear();
  TestNotification.sent = [];
  TestNotification.permission = "granted";
  TestNotification.refuses = false;
  focused = false;
  visibility = "visible";
  route.routeId = "/_chat/";
  route.search = {};
  const stack = new DisposableStack();
  stack.defer(() => localStorage.clear());
  const registry = AtomRegistry.make();
  stack.defer(() => registry.dispose());
  registry.set(state.ids, ["env"]);
  registry.set(state.catalog, ["env"]);
  registry.set(state.primary, null);
  stack.use(stubGlobal("Notification", TestNotification));
  stack.use(vi.spyOn(window, "focus").mockImplementation(() => undefined));
  stack.use(vi.spyOn(document, "hasFocus").mockImplementation(() => focused));
  stack.use(vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility));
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
    listOn: (environmentId: string, ...questions: ReadonlyArray<WorkflowQuestion>) =>
      registry.set(liveAtom(environmentId), AsyncResult.success(snapshot(...questions))),
    fail: () => registry.set(liveAtom("env"), AsyncResult.failure(Cause.fail(new Error("gone")))),
    /** The connected ids with workflows on, then the catalog: a removal's order (registry.ts). */
    environments: (...ids: ReadonlyArray<string>) => {
      registry.set(state.ids, ids);
      registry.set(state.catalog, ids);
    },
    /** The connected ids with workflows on alone, as a reconnect moves them. */
    connected: (...ids: ReadonlyArray<string>) => registry.set(state.ids, ids),
    /** The catalog alone: an environment removed while it was away. */
    catalog: (...ids: ReadonlyArray<string>) => registry.set(state.catalog, ids),
    primary: (id: string | null) => registry.set(state.primary, id),
    hydrate: () => {
      state.hydrated = true;
      for (const listener of state.hydrationListeners) listener();
    },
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
  // Shown, and not a use yet.
  expect(takeUses()).toEqual([]);
  notification.dispatchEvent(new Event("click"));
  expect(takeUses()).toEqual([{ feature: "workflow-notice-open", count: 1 }]);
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

// Lead r1 (LEAD-105) 3: turning the setting off ends the watch at once, not on the next start.
it("announces nothing once turned off, before any restart", () => {
  using app = setup();
  app.start();
  app.list(q1);
  app.changeSettings({ workflowNotifications: false });
  app.list(q1, q2);
  expect(TestNotification.sent).toHaveLength(1);
  expect(state.toast).not.toHaveBeenCalled();
});

// Opus r1 F7: before hydration the setting reads as its default, on.
it("waits for client settings to load before it watches", () => {
  using app = setup();
  // Before hydration the store holds the default, on, though this client turned it off.
  state.hydrated = false;
  app.start();
  app.list(q1);
  expect(state.live).not.toHaveBeenCalled();
  state.settings = { ...state.settings, workflowNotifications: false };
  app.hydrate();
  app.list(q1);
  expect(TestNotification.sent).toHaveLength(0);
  app.changeSettings({ workflowNotifications: true });
  app.list(q1);
  expect(TestNotification.sent).toHaveLength(1);
});

// Opus r2 F3: the real store emits the settings change before it is ready (useSettings.ts), so
// with the switch left on only the hydration listener starts the watch.
it("starts watching once client settings load with the switch on", () => {
  using app = setup();
  state.hydrated = false;
  app.start();
  app.hydrate();
  app.list(q1);
  expect(TestNotification.sent).toHaveLength(1);
});

const many = (count: number, from = 0) =>
  Array.from({ length: count }, (_, index) => question(`run-${from + index}`, `Q${from + index}`));

// Opus r1 F8: past 200 keys a closed question's goes, never an open one's. Evicting an open key
// announced it again on every update while more than 200 were open.
it("forgets only closed questions past 200, so none open is announced twice", () => {
  using app = setup();
  app.start();
  const [first, ...rest] = many(201);
  const closed = question("run-closed", "Closed");
  app.list(first!);
  app.list(first!, closed);
  app.list(first!, ...rest);
  app.list(first!, ...rest);
  expect(TestNotification.sent).toHaveLength(202);
  app.stop();
  app.start();
  app.list(first!, ...rest);
  app.list(closed, first!, ...rest);
  expect(TestNotification.sent.slice(202).map((sent) => sent.options.body)).toEqual(["Closed"]);
});

// Opus r2 F4, Mythos r2 N6: only as many closed keys go as the limit needs, oldest first.
it("forgets the oldest closed question first, and only as many as needed", () => {
  using app = setup();
  app.start();
  const c1 = question("run-c1", "C1");
  const c2 = question("run-c2", "C2");
  const open = many(199);
  app.list(c1);
  app.list(c2);
  app.list(...open);
  expect(TestNotification.sent).toHaveLength(201);
  app.stop();
  app.start();
  app.list(c1, c2, ...open);
  expect(TestNotification.sent.slice(201).map((sent) => sent.options.body)).toEqual(["C1"]);
});

it("keeps each environment's questions apart", () => {
  using app = setup();
  app.environments("env", "env2");
  app.start();
  app.list(q1);
  app.listOn("env2", q1);
  expect(TestNotification.sent).toHaveLength(2);
  expect(
    ["env", "env2"].map((id) =>
      localStorage.getItem(`t3code:fork:announced-workflow-questions:${id}`),
    ),
  ).toEqual([
    JSON.stringify([JSON.stringify(["run-1", "approve"])]),
    JSON.stringify([JSON.stringify(["run-1", "approve"])]),
  ]);
  app.listOn("env2");
  expect(TestNotification.sent.map((sent) => sent.close.mock.calls.length)).toEqual([0, 1]);
  // Mythos r2 N3: each environment's notification is its own, though the keys are the same.
  app.list();
  expect(TestNotification.sent.map((sent) => sent.close.mock.calls.length)).toEqual([1, 1]);
});

// Opus r1 F9: a removed environment closes what it showed. Opus r2 F2: the others' stay open,
// through that sync and an unrelated setting's.
it("closes a removed environment's notifications, and no other's", () => {
  using app = setup();
  app.environments("env", "env2");
  app.start();
  app.list(q2);
  app.listOn("env2", q1);
  app.environments("env");
  app.changeSettings({ inAppNotificationsEnabled: true });
  expect(TestNotification.sent.map((sent) => sent.close.mock.calls.length)).toEqual([0, 1]);
});

// Mythos r2 N1, Opus r2 F1: a reconnect drops the id from the connected ones for a while; the
// environment is still in the catalog and its question still open.
it("keeps a question's notification through a reconnect, and does not show it again", () => {
  using app = setup();
  app.start();
  app.list(q1);
  app.connected();
  app.connected("env");
  app.list(q1);
  expect(TestNotification.sent).toHaveLength(1);
  expect(TestNotification.sent[0]!.close).not.toHaveBeenCalled();
  // Opus r3 F2, Mythos r3 R4: answered while away, it closes on the reconnect's first snapshot.
  app.connected();
  app.list();
  app.connected("env");
  expect(TestNotification.sent[0]!.close).toHaveBeenCalledTimes(1);
});

// Opus r3 F1: removed from the catalog while away, with no change to the connected ids.
it("closes an environment's notifications when it is removed while away", () => {
  using app = setup();
  app.environments("env", "env2");
  app.start();
  app.listOn("env2", q1);
  app.connected("env");
  expect(TestNotification.sent[0]!.close).not.toHaveBeenCalled();
  app.catalog("env");
  expect(TestNotification.sent[0]!.close).toHaveBeenCalled();
});

// Mythos r3 R2, Opus r3 F4: a reconnect that lost the announced keys shows no second toast.
it("shows no second toast for a question whose toast is still up", () => {
  using app = setup();
  focused = true;
  app.start();
  app.list(q1);
  localStorage.clear();
  app.connected();
  app.connected("env");
  expect(state.toast).toHaveBeenCalledTimes(1);
});

it("closes a question's toast once it is no longer open", () => {
  using app = setup();
  state.toast.mockReturnValue("toast-1");
  focused = true;
  app.start();
  app.list(q1);
  app.list();
  expect(state.closeToast).toHaveBeenCalledWith("toast-1");
});

// Mythos r1 F1, Opus r1 F2: nothing shown is not announced, so it is shown once it can be.
it("announces a question once notifications are allowed, not when nothing could be shown", () => {
  using app = setup();
  TestNotification.permission = "default";
  app.start();
  app.list(q1);
  TestNotification.permission = "granted";
  TestNotification.refuses = true;
  app.list(q1, q2);
  expect(TestNotification.sent).toHaveLength(0);
  TestNotification.refuses = false;
  app.list(q1);
  expect(TestNotification.sent.map((sent) => sent.options.body)).toEqual(["Upgrade the fork?"]);
});

// Mythos r2 N4, Opus r2 F6: coming back to T3 announces what could not be shown, with no update.
it("announces a question nothing could show once T3 is in front again", () => {
  using app = setup();
  TestNotification.permission = "default";
  app.start();
  app.list(q1);
  expect(state.toast).not.toHaveBeenCalled();
  focused = true;
  window.dispatchEvent(new Event("focus"));
  expect(state.toast).toHaveBeenCalledTimes(1);
  // Announced, so neither a second return nor the next update shows it again.
  document.dispatchEvent(new Event("visibilitychange"));
  app.list(q1);
  expect(state.toast).toHaveBeenCalledTimes(1);
});

it("asks for notification permission from the toast's click while it is undecided", () => {
  using app = setup();
  TestNotification.permission = "default";
  focused = true;
  app.start();
  app.list(q1);
  const toast = state.toast.mock.calls[0]![0] as { actionProps: { onClick: () => void } };
  toast.actionProps.onClick();
  expect(TestNotification.requestPermission).toHaveBeenCalledTimes(1);
});

// Opus r3 F3, Mythos r3 R5: a tab coming back sends visibilitychange and no focus.
it("announces a question nothing could show once T3 is visible again", () => {
  using app = setup();
  TestNotification.permission = "default";
  visibility = "hidden";
  app.start();
  app.list(q1);
  visibility = "visible";
  focused = true;
  document.dispatchEvent(new Event("visibilitychange"));
  expect(state.toast).toHaveBeenCalledTimes(1);
});

// Mythos r3 R1: old Safari's callback form returns undefined; the click still opens the run.
it("opens the run from a toast's click when the permission request returns nothing", () => {
  using app = setup();
  TestNotification.permission = "default";
  TestNotification.requestPermission.mockImplementationOnce(() => undefined as never);
  focused = true;
  app.start();
  app.list(q1);
  const toast = state.toast.mock.calls[0]![0] as { actionProps: { onClick: () => void } };
  expect(() => toast.actionProps.onClick()).not.toThrow();
  expect(state.navigate).toHaveBeenCalledWith(opened);
});

// Mythos r2 N5.
it("warns once when the browser refuses notifications", () => {
  using app = setup();
  using warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  TestNotification.refuses = true;
  app.start();
  app.list(q1);
  app.list(q1, q2);
  expect(warn).toHaveBeenCalledTimes(1);
});

it("asks for notification permission only while it is undecided", () => {
  using _app = setup();
  TestNotification.permission = "default";
  askWorkflowNotificationPermission();
  TestNotification.permission = "denied";
  askWorkflowNotificationPermission();
  expect(TestNotification.requestPermission).toHaveBeenCalledTimes(1);
});

it("uses a notification, not a toast, while T3 is hidden or on Workflows unfocused", () => {
  using app = setup();
  focused = true;
  visibility = "hidden";
  app.start();
  app.list(q1);
  visibility = "visible";
  focused = false;
  route.routeId = "/_chat/workflows";
  app.list(q1, q2);
  expect(state.toast).not.toHaveBeenCalled();
  expect(TestNotification.sent).toHaveLength(2);
});

it("keeps a question's notification when the list fails after it loaded", () => {
  using app = setup();
  app.start();
  app.list(q1);
  app.fail();
  expect(TestNotification.sent[0]!.close).not.toHaveBeenCalled();
});

// Mythos r1 F2, Opus r1 F1: held back only when the page in front lists that question.
it("holds a question back only while the Workflows page lists its environment", () => {
  using app = setup();
  app.environments("env", "env2");
  focused = true;
  route.routeId = "/_chat/workflows";
  app.start();
  route.search = { env: "env" };
  app.listOn("env2", q1);
  expect(state.toast).toHaveBeenCalledTimes(1);
  // Mythos r2 N2: the page names env, where every click lands, and lists its questions.
  const q0 = question("run-0", "Zeroth");
  app.list(q0);
  expect(state.toast).toHaveBeenCalledTimes(1);
  route.search = { env: "env", definitions: true };
  app.list(q1);
  route.search = { env: "env", file: "upgrade.ts" };
  app.list(q1, q2);
  expect(state.toast).toHaveBeenCalledTimes(3);
  // With no env, the page lists the primary environment with workflows on.
  route.search = {};
  app.primary("env2");
  const q3 = question("run-3", "Third");
  app.listOn("env2", q1, q3);
  expect(state.toast).toHaveBeenCalledTimes(3);
  app.primary(null);
  const q4 = question("run-4", "Fourth");
  app.list(q1, q2, q4);
  expect(state.toast).toHaveBeenCalledTimes(3);
  // Opus r2 F5, Mythos r2 N6: a primary without workflows on is not the page's; the first is.
  app.primary("env3");
  const q5 = question("run-5", "Fifth");
  app.list(q1, q2, q4, q5);
  expect(state.toast).toHaveBeenCalledTimes(3);
});
