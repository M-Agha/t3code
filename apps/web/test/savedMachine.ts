// Fork: a machine the app has saved, for a test with more than the server that serves the app.
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { environmentCatalog } from "~/connection/catalog";

/** Saves the machine until disposed; the fake environment answers for it too. */
export async function saveMachine(
  registry: AtomRegistry.AtomRegistry,
  id: string,
  httpBaseUrl: string,
): Promise<AsyncDisposable> {
  const environmentId = EnvironmentId.make(id);
  const connectionId = `bearer:${id}`;
  await runAtomCommand(
    registry,
    environmentCatalog.register,
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget({ environmentId, label: "Other", connectionId }),
      profile: new BearerConnectionProfile({
        connectionId,
        environmentId,
        label: "Other",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace("https", "wss"),
      }),
      credential: new BearerConnectionCredential({ token: "token" }),
    }),
  );
  return {
    [Symbol.asyncDispose]: async () => {
      await runAtomCommand(registry, environmentCatalog.remove, environmentId);
    },
  };
}
