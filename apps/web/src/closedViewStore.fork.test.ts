// Fork (Right panel): the fork's cases of closedViewStore.test.ts.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useClosedViewStore } from "./closedViewStore";

const refA = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));

beforeEach(() => {
  useClosedViewStore.setState({ entries: [] });
});

describe("closedViewStore", () => {
  it("keeps closed Tracker, Parked and Artifacts tabs through a migration, so they can reopen", async () => {
    const store = useClosedViewStore.getState();
    const surfaces = [
      { id: "decisions", kind: "decisions" },
      { id: "parked", kind: "parked" },
      { id: "artifacts", kind: "artifacts" },
    ] as const;
    const ids = surfaces.map((surface) =>
      store.remember({ kind: "panel-tab", threadRef: refA, surface }),
    );
    // Saved by an earlier version, so the entries go through the migration's validation.
    const { storage, name } = useClosedViewStore.persist.getOptions();
    await storage!.setItem(name!, {
      state: { entries: useClosedViewStore.getState().entries },
      version: 1,
    });
    await useClosedViewStore.persist.rehydrate();
    expect(useClosedViewStore.getState().entries.map((entry) => entry.id)).toEqual(
      ids.toReversed(),
    );
  });
});
