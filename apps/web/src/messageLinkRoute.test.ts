// Fork (Message links): FORK.md, "Message links".
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  isRedirect,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { usePinnedJumpStore } from "./components/chat/pinnedJumpStore";
import { takeUses } from "./forkUse";
import {
  beforeLoadThreadRoute,
  messageLinkSearch,
  startMessageJump,
  validateMessageSearch,
} from "./messageLinkRoute";
import { hostRightPanel, selectThreadRightPanelState, useRightPanelStore } from "./rightPanelStore";
import { Route as ThreadRoute } from "./routes/_chat.$environmentId.$threadId";

const params = { environmentId: "env-1", threadId: "thread-1" };
const key = scopedThreadKey({
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-1"),
});

describe("the thread route's ?message=", () => {
  beforeEach(() => {
    usePinnedJumpStore.setState({ jump: null, landed: null });
    // A jump reads the width and the pointer of the page, here a wide one with a mouse.
    vi.stubGlobal("window", { document: {}, matchMedia: () => ({ matches: false }) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads an id TanStack parsed as JSON, and drops an empty or structured one", () => {
    expect(validateMessageSearch({ message: " m1 " })).toEqual({ message: "m1" });
    expect(validateMessageSearch({ message: 123 })).toEqual({ message: "123" });
    expect(validateMessageSearch({ message: true })).toEqual({ message: "true" });
    expect(validateMessageSearch({ message: " " })).toEqual({});
    expect(validateMessageSearch({ message: { id: "m1" } })).toEqual({});
    expect(validateMessageSearch({})).toEqual({});
  });

  it("starts no jump on a preload (hovering the link), and one on the navigation", () => {
    const ref = { environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make("thread-1") };
    const panels = useRightPanelStore.getState();
    const maximized = () =>
      selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref).maximized ===
      true;
    panels.open(ref, "decisions");
    panels.setMaximized(ref, true);
    takeUses();
    expect(startMessageJump({ params, search: { message: "m1" }, preload: true })).toBe(false);
    expect(usePinnedJumpStore.getState().jump).toBeNull();
    expect(takeUses()).toEqual([]);
    expect(maximized()).toBe(true);
    expect(startMessageJump({ params, search: { message: "m1" }, preload: false })).toBe(true);
    // Before the thread's page is drawn: a maximized panel would hide the message.
    expect(maximized()).toBe(false);
    expect(takeUses()).toEqual([{ feature: "message-link", count: 1 }]);
    expect(usePinnedJumpStore.getState().jump).toMatchObject({ threadKey: key, messageId: "m1" });
  });

  it("drops ?message= once the jump starts, replacing the history entry", () => {
    expect(beforeLoadThreadRoute({ params, search: {}, preload: false })).toBeUndefined();
    let thrown: unknown;
    try {
      beforeLoadThreadRoute({ params, search: { message: "m1" }, preload: false });
    } catch (error) {
      thrown = error;
    }
    expect(isRedirect(thrown)).toBe(true);
    if (!isRedirect(thrown)) return;
    // toMatchObject reads {} as any object, so search is compared whole.
    expect(thrown.options.search).toEqual({});
    expect(thrown.options).toMatchObject({ params, replace: true });
  });

  it("starts no jump when the router preloads the thread route, and one when it navigates", async () => {
    // The thread route's own functions, under a bare root: the router passes `preload` itself.
    expect(ThreadRoute.options.validateSearch).toBe(validateMessageSearch);
    expect(ThreadRoute.options.beforeLoad).toBe(beforeLoadThreadRoute);
    const rootRoute = createRootRoute();
    const threadRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/$environmentId/$threadId",
      validateSearch: validateMessageSearch,
      beforeLoad: beforeLoadThreadRoute,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([threadRoute]),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();
    await router.preloadRoute({
      to: "/$environmentId/$threadId",
      params,
      search: { message: "m1" },
    });
    expect(usePinnedJumpStore.getState().jump).toBeNull();
    await router.navigate({ to: "/$environmentId/$threadId", params, search: { message: "m1" } });
    expect(usePinnedJumpStore.getState().jump).toMatchObject({ threadKey: key, messageId: "m1" });
  });

  it("opens a thread at a message through its route, and a side chat through its own jump", () => {
    const ref = { environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make("thread-1") };
    expect(messageLinkSearch(ref, ref, undefined)).toEqual({});
    takeUses();
    expect(messageLinkSearch(ref, ref, "m1")).toEqual({ search: { message: "m1" } });
    expect(usePinnedJumpStore.getState().jump).toBeNull();
    // Its route counts that one.
    expect(takeUses()).toEqual([]);
    const parent = { ...ref, threadId: ThreadId.make("parent") };
    expect(messageLinkSearch(ref, parent, "m1")).toEqual({});
    expect(takeUses()).toEqual([{ feature: "message-link", count: 1 }]);
    expect(usePinnedJumpStore.getState().jump).toMatchObject({ threadKey: key, messageId: "m1" });
  });

  it("leaves the own panel of a thread that is a tab in another's", () => {
    const ref = { environmentId: EnvironmentId.make("env-1"), threadId: ThreadId.make("side") };
    const parent = { ...ref, threadId: ThreadId.make("parent") };
    useRightPanelStore.getState().open(ref, "decisions");
    useRightPanelStore.getState().setMaximized(ref, true);
    using _tab = { [Symbol.dispose]: hostRightPanel(ref, parent) };
    messageLinkSearch(ref, parent, "m1");
    const { byThreadKey } = useRightPanelStore.getState();
    expect(selectThreadRightPanelState(byThreadKey, ref).maximized).toBe(true);
  });
});
