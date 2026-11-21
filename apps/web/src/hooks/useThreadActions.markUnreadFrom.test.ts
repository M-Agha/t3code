// oxlint-disable t3code/no-mock-soup-in-tests -- a fork test from before upstream banned mocks in new tests (6068); upstream grandfathers its own the same way (legacy-mock-soup-allowlist.json).
// Fork (Mark unread from here). FORK.md, "Mark unread from here".
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";

const requests = vi.hoisted(() => [] as unknown[]);
const server = vi.hoisted(() => ({ refuses: false, operates: true }));

vi.mock("../state/use-atom-command", () => ({
  useAtomCommand: () => async (request: unknown) => {
    requests.push(request);
    return server.refuses
      ? AsyncResult.failure(Cause.fail(new Error("refused")))
      : AsyncResult.success(undefined);
  },
}));
vi.mock("../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/entities")>()),
  readEnvironmentServerConfigLoaded: () => true,
}));
vi.mock("../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/session")>()),
  readEnvironmentScope: () => server.operates,
}));
vi.mock("gt-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("gt-react")>()),
  useMessages: () => (message: string) => message,
}));
vi.mock("../uiStateStore", () => ({
  useUiStateStore: (select: (store: unknown) => unknown) => select({ markThreadUnread: () => {} }),
}));

const { useMarkThreadUnread } = await import("./useThreadActions");
const { toastManager } = await import("../components/ui/toast");

it("sends the message's time to a server that tracks visits, and none for the thread menu's form", async () => {
  const target = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
  const markThreadUnread = useMarkThreadUnread();
  await markThreadUnread(target, "2026-11-21T10:00:04.000Z");
  await markThreadUnread(target);
  expect(requests).toEqual([
    { environmentId: "env", input: { threadId: "thread", from: "2026-11-21T10:00:04.000Z" } },
    { environmentId: "env", input: { threadId: "thread" } },
  ]);
});

it("toasts a refused command once and returns it, and sends nothing for a read-only client", async () => {
  const target = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
  const markThreadUnread = useMarkThreadUnread();
  const addToast = vi.spyOn(toastManager, "add");
  requests.length = 0;
  server.refuses = true;
  try {
    expect(await markThreadUnread(target, "2026-11-21T10:00:04.000Z")).toMatchObject({
      _tag: "Failure",
    });
    expect(addToast).toHaveBeenCalledOnce();
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", title: "Could not mark thread unread" }),
    );
    server.operates = false;
    expect(await markThreadUnread(target, "2026-11-21T10:00:04.000Z")).toBe("skipped");
    expect(requests).toHaveLength(1);
  } finally {
    server.refuses = false;
    server.operates = true;
    addToast.mockRestore();
  }
});
