// Fork (Right panel): the fork's cases of rightPanelStore.test.ts.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useClosedViewStore } from "./closedViewStore";
import { reopenClosedView } from "./reopenClosedView";
import {
  selectActiveRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "./rightPanelStore";

const refA = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));

beforeEach(() => {
  useClosedViewStore.setState({ entries: [] });
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    terminalObservationsByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
});

async function reloadRightPanelStore() {
  const { storage, name } = useRightPanelStore.persist.getOptions();
  const persisted = await storage!.getItem(name!);
  expect(persisted).not.toBeNull();
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  await storage!.setItem(name!, persisted!);
  await useRightPanelStore.persist.rehydrate();
  expect(useRightPanelStore.persist.hasHydrated()).toBe(true);
}

describe("rightPanelStore", () => {
  it("keeps the Tracker, Parked and Artifacts tabs, their order and the active one across a reload", async () => {
    const store = useRightPanelStore.getState();
    store.open(refA, "decisions");
    store.open(refA, "artifacts");
    store.open(refA, "parked");
    store.activateSurface(refA, "artifacts");
    await reloadRightPanelStore();
    const { surfaces, activeSurfaceId } = selectThreadRightPanelState(
      useRightPanelStore.getState().byThreadKey,
      refA,
    );
    expect(surfaces.map((surface) => surface.id)).toEqual(["decisions", "artifacts", "parked"]);
    expect(activeSurfaceId).toBe("artifacts");
  });

  it("reopens a closed Parked or Artifacts tab", async () => {
    const store = useRightPanelStore.getState();
    for (const kind of ["parked", "artifacts"] as const) {
      store.open(refA, kind);
      store.closeSurface(refA, kind);
      await expect(
        reopenClosedView(useClosedViewStore.getState().entries[0]!, {
          workspaceAvailable: true,
          openPreview: () => {
            throw new Error("A Tracker tab must not create a browser session");
          },
        }),
      ).resolves.toBe(true);
      expect(
        selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, refA)?.id,
      ).toBe(kind);
    }
  });
});
