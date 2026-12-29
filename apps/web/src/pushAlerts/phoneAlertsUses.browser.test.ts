// oxlint-disable t3code/no-mock-soup-in-tests -- the one mock ChatView.browser.test.tsx has too: a connection driver that opens no socket.
// Fork (FORK.md, "The use counter"): which server the app tells of uses, through the app's own
// `presenceServerOf`, connection catalog and RPC. phoneAlerts.browser.test.ts has the timing, with
// servers it makes up.
import type { AnyRouter } from "@tanstack/react-router";
import type * as Context from "effect/Context";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import {
  ENVIRONMENT_ID,
  type FakeDriver,
  installFakeEnvironment,
} from "../../test/fakeEnvironment";
import { recordUses } from "../../test/forkUses";
import { stubGlobal } from "../../test/render";
import { saveMachine } from "../../test/savedMachine";
import { connectionAtomRuntime } from "../connection/runtime";
import { countUse } from "../forkUse";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSummaries } from "../state/presentation";
import { hostEnvironmentIdAtom, startHostEnvironmentLookup } from "../state/primaryEnvironment";
import { startPhoneAlerts } from "./phoneAlerts";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const OTHER = "environment-other";
const HOST = "environment-host";

const router = {
  state: { matches: [] },
  subscribe: () => () => {},
  navigate: async () => {},
} as unknown as AnyRouter;

const start = (registry: AtomRegistry.AtomRegistry): Disposable => ({
  [Symbol.dispose]: startPhoneAlerts(registry, router, mSource),
});

const connected = (registry: AtomRegistry.AtomRegistry, ids: ReadonlyArray<string>) =>
  vi.waitFor(() =>
    expect([...registry.get(environmentSummaries.connectedEnvironmentIdsAtom)].toSorted()).toEqual(
      [...ids].toSorted(),
    ),
  );

/** Tundra goes out of sight and comes back: the next press is told to every server at once. */
const hide = () => {
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  visibility.mockRestore();
};

/** A press, once every one of these servers has heard of it. */
const pressHeardBy = async (uses: ReturnType<typeof recordUses>, ids: ReadonlyArray<string>) => {
  const before = uses.heard.length;
  await userEvent.click(document.body);
  await vi.waitFor(() =>
    expect(new Set(uses.heard.slice(before).map((message) => message.environmentId))).toEqual(
      new Set(ids),
    ),
  );
};

const withUses = (uses: ReturnType<typeof recordUses>) =>
  uses.heard.filter((message) => message.uses !== undefined);

it("tells the server that serves the app of a use, once, and no other server", async () => {
  using _environment = installFakeEnvironment([]);
  using uses = recordUses();
  const registry = AtomRegistry.make();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  using _alerts = start(registry);
  await using _other = await saveMachine(registry, OTHER, "https://other.example");
  await connected(registry, [ENVIRONMENT_ID, OTHER]);
  countUse("parked-open");
  await pressHeardBy(uses, [ENVIRONMENT_ID, OTHER]);
  const told = [
    {
      environmentId: ENVIRONMENT_ID,
      uses: { touch: false, counts: [{ feature: "parked-open", count: 1 }] },
    },
  ];
  expect(withUses(uses)).toEqual(told);
  hide();
  await pressHeardBy(uses, [ENVIRONMENT_ID, OTHER]);
  expect(withUses(uses)).toEqual(told);
});

it("with Local environment off tells the service on this computer, once it is known, and no other server", async () => {
  using _environment = installFakeEnvironment([]);
  let answer = (_id: string) => {};
  let catalog: string | null = null;
  using _bridge = stubGlobal("desktopBridge", {
    getLocalEnvironmentEnabled: () => false,
    getLocalEnvironmentBootstraps: () => [],
    getClientPlatform: () => "darwin",
    getHostEnvironmentId: () => new Promise<string>((resolve) => (answer = resolve)),
    getConnectionCatalog: async () => catalog,
    setConnectionCatalog: async (raw: string) => {
      catalog = raw;
      return true;
    },
  });
  using uses = recordUses();
  // The lookup answers into the app's own registry.
  const registry = appAtomRegistry;
  using _host = { [Symbol.dispose]: () => registry.set(hostEnvironmentIdAtom, null) };
  startHostEnvironmentLookup();
  using _alerts = start(registry);
  await using _other = await saveMachine(registry, OTHER, "https://other.example");
  await using _service = await saveMachine(registry, HOST, "https://host.example");
  await connected(registry, [HOST, OTHER]);
  countUse("parked-open");
  await pressHeardBy(uses, [HOST, OTHER]);
  hide();
  await pressHeardBy(uses, [HOST, OTHER]);
  expect(withUses(uses)).toEqual([]);

  hide();
  answer(HOST);
  await vi.waitFor(() => expect(registry.get(hostEnvironmentIdAtom)).toBe(HOST));
  await pressHeardBy(uses, [HOST, OTHER]);
  const told = [
    { environmentId: HOST, uses: { touch: false, counts: [{ feature: "parked-open", count: 1 }] } },
  ];
  expect(withUses(uses)).toEqual(told);
  hide();
  await pressHeardBy(uses, [HOST, OTHER]);
  expect(withUses(uses)).toEqual(told);
});

it("tells no server of what a guest does", async () => {
  using _environment = installFakeEnvironment([]);
  const address = window.location.href;
  window.history.replaceState(window.history.state, "", "/guest?share=share-1");
  using _page = {
    [Symbol.dispose]: () => window.history.replaceState(window.history.state, "", address),
  };
  using uses = recordUses();
  const registry = AtomRegistry.make();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  using _alerts = start(registry);
  countUse("message-link");
  await userEvent.click(document.body);
  // The page has settled that it connects to nothing.
  await vi.waitFor(() =>
    expect(AsyncResult.isFailure(registry.get(connectionAtomRuntime))).toBe(true),
  );
  hide();
  await userEvent.click(document.body);
  expect(registry.get(environmentSummaries.environmentIdsAtom)).toEqual([]);
  expect(uses.heard).toEqual([]);
});
