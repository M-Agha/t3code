// oxlint-disable t3code/no-mock-soup-in-tests -- upstream's hook is private: to compare ours with it, all that useThreadActions.ts imports is stubbed here.
// Fork (Mark unread from here). FORK.md, "Mark unread from here".
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";

const requests = vi.hoisted(() => [] as unknown[]);
const answers = vi.hoisted(() => [] as Promise<unknown>[]);
const local = vi.hoisted(() => [] as unknown[]);
const server = vi.hoisted(() => ({
  answer: "success" as "success" | "refused" | "interrupted",
  operates: true,
  configLoaded: true,
  thread: null as object | null,
}));

vi.mock("../state/use-atom-command", async () => {
  const { threadEnvironment } = await import("../state/threads");
  return {
    useAtomCommand: (command: unknown, options: unknown) => (request: object) => {
      requests.push(
        command === threadEnvironment.markUnread
          ? { request, options }
          : { command, request, options },
      );
      const answer = Promise.resolve(
        server.answer === "success"
          ? AsyncResult.success(undefined)
          : AsyncResult.failure(
              server.answer === "refused" ? Cause.fail(new Error("refused")) : Cause.interrupt(),
            ),
      );
      answers.push(answer);
      return answer;
    },
  };
});
vi.mock("../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/entities")>()),
  readEnvironmentServerConfigLoaded: () => server.configLoaded,
  readThreadShell: () => server.thread,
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
  useUiStateStore: (select: (store: unknown) => unknown) =>
    select({ markThreadUnread: (...call: unknown[]) => void local.push(call) }),
}));
// What the rest of upstream's useThreadActions reads when it is called outside a component.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useCallback: (callback: unknown) => callback,
  useMemo: (create: () => unknown) => create(),
  useRef: (value: unknown) => ({ current: value }),
}));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({}) }));
vi.mock("../state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => vi.fn() }));
vi.mock("./useSettings", () => ({ useClientSettings: () => false }));
vi.mock("./useHandleNewThread", () => ({ useNewThreadHandler: () => vi.fn() }));
vi.mock("../composerDraftStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../composerDraftStore")>()),
  useComposerDraftStore: () => vi.fn(),
}));
vi.mock("../terminalUiStateStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../terminalUiStateStore")>()),
  useTerminalUiStateStore: () => vi.fn(),
}));

const { useMarkUnreadFrom } = await import("./useMarkUnreadFrom");
const { useThreadActions } = await import("./useThreadActions");
const { toastManager } = await import("../components/ui/toast");

it("sends the message's time to a server that tracks visits, and none for the thread menu's form", async () => {
  const target = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
  const markUnreadFrom = useMarkUnreadFrom();
  await markUnreadFrom(target, "2026-11-21T10:00:04.000Z");
  await markUnreadFrom(target);
  // The hook toasts a failure itself, so the command does not report it as well.
  const options = { reportFailure: false };
  expect(requests).toEqual([
    {
      request: {
        environmentId: "env",
        input: { threadId: "thread", from: "2026-11-21T10:00:04.000Z" },
      },
      options,
    },
    { request: { environmentId: "env", input: { threadId: "thread" } }, options },
  ]);
});

it("toasts a refused command once and returns it, and sends nothing for a read-only client", async () => {
  const target = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
  const markUnreadFrom = useMarkUnreadFrom();
  const addToast = vi.spyOn(toastManager, "add");
  requests.length = 0;
  server.answer = "refused";
  try {
    expect(await markUnreadFrom(target, "2026-11-21T10:00:04.000Z")).toMatchObject({
      _tag: "Failure",
    });
    expect(addToast).toHaveBeenCalledOnce();
    expect(addToast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", title: "Could not mark thread unread" }),
    );
    server.operates = false;
    expect(await markUnreadFrom(target, "2026-11-21T10:00:04.000Z")).toBe("skipped");
    expect(requests).toHaveLength(1);
  } finally {
    server.answer = "success";
    server.operates = true;
    addToast.mockRestore();
  }
});

// Upstream keeps its hook private, so ours repeats it. A change of theirs that ours lacks fails here.
it.each([
  ["a server that tracks visits", { thread: { lastVisitedAt: null } }, "request"],
  ["a thread not loaded here", { thread: null }, "request"],
  ["a server that refuses", { answer: "refused" }, "toast"],
  ["an interrupted request", { answer: "interrupted" }, "toast"],
  ["a read-only client", { operates: false }, "nothing"],
  ["a server with no visits", { thread: { latestRun: { completedAt: "T" } } }, "local"],
  ["a server with no visits and a thread that never ran", { thread: {} }, "local"],
  ["a read-only client of a server with no visits", { operates: false, thread: {} }, "local"],
  ["a server whose config is not read yet", { configLoaded: false }, "local"],
] as const)("without a message it does what upstream's does: %s", async (_, state, does) => {
  const target = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
  using addToast = vi.spyOn(toastManager, "add").mockReturnValue("");
  const before = { ...server };
  Object.assign(server, state);
  const asked = async (markUnread: (thread: typeof target) => unknown) => {
    requests.length = local.length = 0;
    addToast.mockClear();
    await markUnread(target);
    // Upstream's returns before the server's answer.
    await Promise.all(answers);
    return structuredClone({ requests, local, toasts: addToast.mock.calls });
  };
  try {
    const theirs = await asked(useThreadActions().markThreadUnread);
    expect(await asked(useMarkUnreadFrom())).toEqual(theirs);
    expect({
      requests: theirs.requests.length,
      local: theirs.local.length,
      toasts: theirs.toasts.length,
    }).toEqual({
      requests: does === "request" || does === "toast" ? 1 : 0,
      local: does === "local" ? 1 : 0,
      toasts: does === "toast" ? 1 : 0,
    });
  } finally {
    Object.assign(server, before);
  }
});
