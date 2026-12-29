import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as DesktopManagedPolicy from "../../app/DesktopManagedPolicy.ts";
import * as DesktopShellEnvironment from "../../shell/DesktopShellEnvironment.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { installRelayTelemetryEnabled } from "./window.ts";

// Fork ("Telemetry off by default"): window.test.ts opts in, where upstream's default is on.
it.effect("tells the renderer relay telemetry is off without the opt-in", () =>
  Effect.gen(function* () {
    const listeners = new Map<string, DesktopIpc.DesktopIpcSyncListener>();
    let discoveryFinished = false;
    const ask = () => {
      const event = { returnValue: undefined as unknown };
      listeners.get(IpcChannels.GET_RELAY_TELEMETRY_ENABLED_CHANNEL)?.(event as never);
      return event.returnValue;
    };
    yield* installRelayTelemetryEnabled().pipe(
      Effect.provideService(HostProcess.Environment, {}),
      Effect.provideService(DesktopShellEnvironment.DesktopShellEnvironment, {
        installIntoProcess: Effect.succeed(true),
        awaitDiscovery: Effect.succeed(true),
        awaitUserShellDiscovery: Effect.succeed(true),
        discoveryFinished: Effect.sync(() => discoveryFinished),
        updates: Stream.empty,
      }),
      Effect.provide(
        Layer.mergeAll(
          DesktopIpc.layerTest({
            removeHandler: () => undefined,
            handle: () => undefined,
            removeAllListeners: (channel) => void listeners.delete(channel),
            on: (channel, listener) => void listeners.set(channel, listener),
          }),
          DesktopManagedPolicy.layerTest(undefined),
        ),
      ),
    );
    assert.isFalse(ask());
    discoveryFinished = true;
    assert.isFalse(ask());
  }).pipe(Effect.scoped),
);
