// Fork (Parked): the fork's cases of composerSend.logic.test.ts.
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { describe, expect, it } from "vite-plus/test";
import { useComposerDraftStore } from "../../composerDraftStore";
import { parkedContextRecord } from "../../lib/composerContextRecords";
import { composerDraftContentChanged, composerParkDecision } from "./composerSend.logic";

// A chip removed while an image held the send must not go out with it.
it("counts a parked chip changed during upload preparation as an edit", () => {
  const threadRef = scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("thread"));
  useComposerDraftStore.getState().setPrompt(threadRef, "before");
  const draft = useComposerDraftStore.getState().getComposerDraft(threadRef)!;
  const parked = parkedContextRecord({ id: 7, text: "Add a doctor check" }, ThreadId.make("a"));
  expect(composerDraftContentChanged(draft, { ...draft })).toBe(false);
  expect(composerDraftContentChanged(draft, { ...draft, parkedContexts: [parked] })).toBe(true);
});

describe("composerParkDecision", () => {
  const lineage = {
    parentThreadId: null,
    relationshipToParent: null,
    rootThreadId: ThreadId.make("thread"),
  };
  const thread = { lineage, title: "Fix CI" };
  const send = {
    prompt: "/park fix the flaky test",
    directAnnotation: false,
    editingQueuedRun: false,
    parkInFlight: false,
    hasNonPromptContent: false,
    threadStarted: true,
    thread,
  };
  const move = {
    handoffId: "handoff-1",
    environmentId: EnvironmentId.make("laptop"),
    label: "Laptop",
  };
  const sideChat = { ...thread, lineage: { ...lineage, sideChat: true } };
  const subagent = {
    ...thread,
    lineage: { ...lineage, relationshipToParent: "subagent" as const },
  };
  const workflowStep = { ...thread, lineage: { ...lineage, workflowStep: true } };

  it("parks the command's items", () => {
    expect(composerParkDecision(send)).toEqual({
      kind: "park",
      command: { parks: [{ kind: "me", text: "fix the flaky test" }], placeholders: 0 },
    });
  });

  it.each([
    ["a message that only mentions it", { prompt: "please /park this" }],
    ["a direct annotation", { directAnnotation: true }],
  ])("passes on %s", (_name, change) => {
    expect(composerParkDecision({ ...send, ...change })).toEqual({ kind: "pass" });
  });

  it.each<[string, Partial<Parameters<typeof composerParkDecision>[0]>]>([
    ["while editing a queued message", { editingQueuedRun: true }],
    ["while a park is in flight", { parkInFlight: true }],
    ["with attachments or context", { hasNonPromptContent: true }],
    ["before the thread started", { threadStarted: false }],
    ["in a side chat, even a bare /park", { thread: sideChat, prompt: "/park" }],
    ["in a subagent, even a bare /park", { thread: subagent, prompt: "/park" }],
    ["in a workflow step, even a bare /park", { thread: workflowStep, prompt: "/park" }],
    ["when every item is a placeholder", { prompt: "/park tbd" }],
    ["when an item is too long", { prompt: `/park ${"x".repeat(4_001)}` }],
  ])("refuses %s", (_name, change) => {
    expect(composerParkDecision({ ...send, ...change }).kind).toBe("refuse");
  });

  it("parks while a move waits for the turn to end, or after one failed", () => {
    for (const handoff of [
      { ...move, state: "pending" as const },
      { ...move, state: "failed" as const, lastError: "refused" },
    ]) {
      expect(composerParkDecision({ ...send, thread: { ...thread, handoff } }).kind).toBe("park");
    }
  });

  it("refuses a park on a thread moving or moved away, naming where it went", () => {
    const moving = { ...thread, handoff: { ...move, state: "departing" as const } };
    expect(composerParkDecision({ ...send, thread: moving })).toEqual({
      kind: "refuse",
      title: "This thread is moving to Laptop",
      description: "Once the move is done, park it in the thread there.",
    });
    const moved = {
      ...thread,
      handoff: {
        ...move,
        state: "departed" as const,
        threadId: ThreadId.make("thread:import:abc"),
      },
    };
    expect(composerParkDecision({ ...send, prompt: "/park", thread: moved })).toEqual({
      kind: "refuse",
      title: "This thread moved to Laptop",
      description: "It continues there as “Fix CI”; park it there.",
    });
    // A link stored with no label still names a place.
    expect(
      composerParkDecision({
        ...send,
        thread: { ...thread, handoff: { ...move, label: " ", state: "departing" as const } },
      }),
    ).toEqual(expect.objectContaining({ title: "This thread is moving to another machine" }));
    // A side chat's own words first, as the server's.
    expect(
      composerParkDecision({ ...send, thread: { ...sideChat, handoff: moved.handoff } }),
    ).toEqual(expect.objectContaining({ title: "A side chat can't park" }));
  });
});
