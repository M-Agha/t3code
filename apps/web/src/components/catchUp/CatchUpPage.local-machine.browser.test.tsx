// oxlint-disable t3code/no-mock-soup-in-tests -- no machine may serve this app, so it needs a module graph of its own and cannot join ChatView.fork.browser.test.tsx, whose socket fake (the same vi.mock) this is.
// Fork (Catch up): which machine the page reads while none serves the app, as in the desktop app with
// Local environment off. In a file of its own: a registered machine outlives a test.
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
  type ConnectionDriverProgress,
  ConnectionTransientError,
} from "@t3tools/client-runtime/connection";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

// Their first transform takes seconds; importing them here keeps that out of the test's timeout.
import "~/components/ChatView";
import "~/components/catchUp/CatchUpPage";
import { environmentCatalog } from "~/connection/catalog";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentPresentations, environmentSummaries } from "~/state/presentation";
import { hostEnvironmentIdAtom, primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { environmentShell } from "~/state/shell";
import {
  answerRpc,
  fakeDriver,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { openApp } from "../../../test/openApp";
import { act } from "../../../test/render";
import { catchUpEnvironmentIdAtom } from "./catchUpMachine";

// The socket is the only fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const save = (environmentId: EnvironmentId) => {
  const connectionId = `bearer:${environmentId}`;
  const label = environmentId;
  const url = `https://${environmentId}.example`;
  return runAtomCommand(
    appAtomRegistry,
    environmentCatalog.register,
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget({ environmentId, label, connectionId }),
      profile: new BearerConnectionProfile({
        connectionId,
        environmentId,
        label,
        httpBaseUrl: url,
        wsBaseUrl: url.replace("https", "wss"),
      }),
      credential: new BearerConnectionCredential({ token: "token" }),
    }),
  );
};
/** The fake driver as the app calls it: a try also reports how far it is. */
interface ReportingDriver {
  connect: (
    entry: Parameters<FakeDriver["connect"]>[0],
    reportProgress: (progress: ConnectionDriverProgress) => Effect.Effect<void>,
  ) => ReturnType<FakeDriver["connect"]>;
}

/** A connection made or lost takes longer than waitFor's second on a busy machine. */
const soon = (check: () => void) => vi.waitFor(check, { timeout: 5_000 });
const gone = new ConnectionTransientError({ reason: "network", detail: "It does not answer." });

/** The app's own address answers as no machine, so none becomes its primary. */
const serveNoMachine = (): Disposable => {
  const serving = globalThis.fetch;
  globalThis.fetch = (input, init) =>
    String(input instanceof Request ? input.url : input).includes("/.well-known/t3/environment")
      ? Promise.resolve(new Response(null, { status: 404 }))
      : serving(input, init);
  return { [Symbol.dispose]: () => void (globalThis.fetch = serving) };
};

/**
 * The page's app with no machine serving it, and two saved: another first, then this one.
 * `away`: this one does not answer; `alone`: only this one is saved.
 */
const openUnserved = async (
  name: string,
  { away = false, alone = false }: { readonly away?: boolean; readonly alone?: boolean } = {},
) => {
  const other = EnvironmentId.make(`a-other-${name}`);
  const local = EnvironmentId.make(`b-this-${name}`);
  const stack = new AsyncDisposableStack();
  onTestFinished(() => stack.disposeAsync());
  stack.use(installFakeEnvironment([]));
  stack.use(serveNoMachine());
  const reads: Array<EnvironmentId> = [];
  stack.use(
    answerRpc(WS_METHODS.catchUpSubscribe, (_input, environmentId) => {
      reads.push(environmentId);
      return Stream.never;
    }),
  );
  const dropped = Promise.withResolvers<void>();
  const closed = Effect.andThen(
    Effect.promise(() => dropped.promise),
    Effect.fail(gone),
  );
  let line: Effect.Effect<void, typeof gone> = away ? Effect.fail(gone) : Effect.void;
  const driver: ReportingDriver = fakeDriver;
  const connect = fakeDriver.connect;
  const spy = vi.spyOn(driver, "connect").mockImplementation((entry, reportProgress) =>
    entry.target.environmentId !== local
      ? connect(entry)
      : Effect.gen(function* () {
          // The real driver's first step, which puts the machine in "connecting".
          yield* reportProgress({ stage: "preparing" });
          yield* line;
          const lease = yield* connect(entry);
          return { ...lease, session: { ...lease.session, closed } };
        }),
  );
  stack.defer(() => spy.mockRestore());
  for (const id of alone ? [local] : [other, local]) {
    await save(id);
    stack.defer(async () => {
      await runAtomCommand(appAtomRegistry, environmentCatalog.remove, id);
    });
  }
  if (!away) {
    // Its threads are here before the page opens, as in an app that has shown them before.
    const loaded = environmentShell.hasSnapshotAtom(local);
    stack.defer(appAtomRegistry.mount(loaded));
    await soon(() => expect(appAtomRegistry.get(loaded)).toBe(true));
  }
  const knowLocal = () => act(() => appAtomRegistry.set(hostEnvironmentIdAtom, local));
  stack.defer(() => appAtomRegistry.set(hostEnvironmentIdAtom, null));
  const phase = () => appAtomRegistry.get(environmentPresentations.connectionPhaseAtom(local));
  return {
    other,
    local,
    reads,
    phase,
    knowLocal,
    open: async () => void stack.use(await openApp("/catch-up")),
    /** Its connection is lost, and no new one is answered. */
    drop: () => {
      line = Effect.fail(gone);
      return act(() => dropped.resolve());
    },
    /** Tries it again now; the try stays open until the returned function lets it connect. */
    retry: async () => {
      const held = Promise.withResolvers<void>();
      line = Effect.promise(() => held.promise);
      await act(async () => {
        await runAtomCommand(appAtomRegistry, environmentCatalog.retryNow, local);
      });
      return () => act(() => held.resolve());
    },
    enable: (enabled: boolean) =>
      act(async () => {
        const input = { environmentId: local, enabled };
        await runAtomCommand(appAtomRegistry, environmentCatalog.setEnabled, input);
      }),
  };
};

it("reads this Mac's own service, though another connected machine comes first", async () => {
  const { other, local, reads, knowLocal, open } = await openUnserved("first");
  await open();
  // With no machine known as this one, as in the hosted app: the first connected.
  await soon(() => expect(reads).toEqual([other]));
  const connected = appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom);
  expect(connected).toEqual([other, local]);
  expect(appAtomRegistry.get(primaryEnvironmentIdAtom)).toBeNull();

  await knowLocal();
  await soon(() => expect(reads).toEqual([other, local]));
});

it("reads the other machine while this Mac's connection is switched off", async () => {
  const { other, local, reads, knowLocal, open, enable } = await openUnserved("off");
  await knowLocal();
  await open();
  await soon(() => expect(reads).toEqual([local]));
  await enable(false);
  await soon(() => expect(reads).toEqual([local, other]));
  await enable(true);
  await soon(() => expect(reads).toEqual([local, other, local]));
});

it("reads the other machine until this Mac, never reached before, has connected", async () => {
  const { other, local, reads, phase, knowLocal, open, retry } = await openUnserved("away", {
    away: true,
  });
  await knowLocal();
  await open();
  await soon(() => expect(phase()).toBe("reconnecting"));
  await soon(() => expect(reads).toEqual([other]));

  const letConnect = await retry();
  await soon(() => expect(phase()).toBe("connecting"));
  // Asked of the choice itself: a machine that is not connected yet is never read.
  expect(appAtomRegistry.get(catchUpEnvironmentIdAtom)).toBe(other);
  await letConnect();
  await soon(() => expect(reads).toEqual([other, local]));
});

it("waits for a machine when this Mac is the only one and is switched off", async () => {
  const { local, reads, knowLocal, open, enable } = await openUnserved("alone", { alone: true });
  await knowLocal();
  await open();
  await soon(() => expect(reads).toEqual([local]));
  const nothing = page.getByText("Waiting for a machine to connect.");
  await expect.element(nothing, { timeout: 5_000 }).not.toBeInTheDocument();
  await enable(false);
  await expect.element(nothing, { timeout: 5_000 }).toBeVisible();
});

it("stays on this Mac when its connection drops, and says so", async () => {
  const { local, reads, phase, knowLocal, open, drop } = await openUnserved("dropped");
  await knowLocal();
  await open();
  await soon(() => expect(reads).toEqual([local]));
  await drop();
  await soon(() => expect(phase()).toBe("reconnecting"));
  await expect.element(page.getByText(/^Not connected/), { timeout: 5_000 }).toBeVisible();
  expect(reads).toEqual([local]);
});
