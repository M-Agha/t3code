// Fork-only (FORK.md, "The catch-up page"): which machine the page is of.
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../../connection/catalog";
import { environmentSummaries } from "../../state/presentation";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentShell } from "../../state/shell";

/**
 * This machine while its threads are here to show, else the first connected one. It asks for the
 * threads and not the connection: a drop or a retry must not swap the page under the reader. A
 * machine switched off keeps its threads in memory, but every list leaves them out.
 */
export const catchUpEnvironmentIdAtom = Atom.make((get) => {
  const local = get(localEnvironmentIdAtom);
  const enabled = new Set(enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom)));
  return local !== null && enabled.has(local) && get(environmentShell.hasSnapshotAtom(local))
    ? local
    : (get(environmentSummaries.connectedEnvironmentIdsAtom)[0] ?? null);
});
