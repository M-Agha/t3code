import type { ServerProvider } from "@t3tools/contracts/server";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import * as ProviderInstanceRegistry from "../src/provider/ProviderInstanceRegistry.ts";

// Only the binding is read; signing in is not.
const sharedAuth: NonNullable<ProviderInstance["auth"]> = {
  credentialBinding: { owner: "t3", key: "shared" },
  start: () => Effect.die("unused"),
  complete: () => Effect.die("unused"),
  cancel: () => Effect.die("unused"),
  logout: () => Effect.die("unused"),
  subscribe: () => Stream.empty,
};

/**
 * Registered instances for code that looks them up (`DelegateLaunches`' `accountSnapshots`).
 * `sharedLogin` puts them all on one sign-in.
 */
export const fakeProviderInstanceRegistry = (
  providers: ReadonlyArray<ServerProvider>,
  options: {
    /** The snapshot read now; by default the one given. */
    readonly read?: (provider: ServerProvider) => Effect.Effect<ServerProvider>;
    readonly sharedLogin?: boolean;
    /** Folders with a token of their own, by its key. An instance without a sign-in is not asked. */
    readonly folderTokens?: ReadonlyMap<string, string>;
  } = {},
) => {
  const read = options.read ?? Effect.succeed;
  const instances = providers.map((provider): ProviderInstance => ({
    instanceId: provider.instanceId,
    driverKind: provider.driver,
    continuationIdentity: {
      driverKind: provider.driver,
      continuationKey: `fake:${provider.instanceId}`,
    },
    displayName: undefined,
    enabled: true,
    snapshot: {
      resolveMaintenance: () =>
        Effect.succeed(
          makeManualOnlyProviderMaintenanceCapabilities({
            provider: provider.driver,
            packageName: null,
          }),
        ),
      getSnapshot: Effect.suspend(() => read(provider)),
      refresh: Effect.suspend(() => read(provider)),
      streamChanges: Stream.empty,
      applyUsageLimits: () => Effect.void,
    },
    ...(options.sharedLogin ? { auth: sharedAuth } : {}),
    ...(options.folderTokens && {
      usageLimitKeyForCwd: (cwd: string) => {
        const key = options.folderTokens?.get(cwd);
        return Effect.succeed(key === undefined ? undefined : { key, usageLimits: undefined });
      },
    }),
    // Neither is read through a listed instance.
    orchestrationAdapter: {} as ProviderInstance["orchestrationAdapter"],
    textGeneration: {} as ProviderInstance["textGeneration"],
  }));
  return ProviderInstanceRegistry.ProviderInstanceRegistry.of({
    getInstance: (id) => Effect.succeed(instances.find((entry) => entry.instanceId === id)),
    listInstances: Effect.succeed(instances),
    listUnavailable: Effect.succeed([]),
    streamChanges: Stream.empty,
    subscribeChanges: Effect.flatMap(PubSub.unbounded<void>(), PubSub.subscribe),
  });
};

export const layerFakeProviderInstances = (
  ...args: Parameters<typeof fakeProviderInstanceRegistry>
) =>
  Layer.succeed(
    ProviderInstanceRegistry.ProviderInstanceRegistry,
    fakeProviderInstanceRegistry(...args),
  );
