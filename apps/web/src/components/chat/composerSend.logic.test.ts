import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { describe, expect, it } from "vite-plus/test";
import type { ComposerThreadDraftState } from "../../composerDraftStore";
import { parkedContextRecord } from "../../lib/composerContextRecords";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import {
  composerDraftContentChanged,
  environmentsReadingEveryThread,
  composerParkDecision,
  multipleModelSendBlock,
} from "./composerSend.logic";

const local = EnvironmentId.make("local");
const localThread = threadContextRecord(scopeThreadRef(local, ThreadId.make("a")), "Local");

it("detects draft edits during upload preparation without treating upload metadata as an edit", () => {
  const image = {
    type: "image" as const,
    id: "image",
    name: "a.png",
    mimeType: "image/png",
    sizeBytes: 1,
    previewUrl: "blob:image",
    file: new File(["before"], "a.png", { type: "image/png" }),
  };
  const draft: ComposerThreadDraftState = {
    prompt: "before",
    images: [image],
    files: [
      {
        type: "file",
        id: "file",
        name: "a.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1,
        file: null,
      },
    ],
    nonPersistedImageIds: [],
    persistedAttachments: [],
    terminalContexts: [],
    previewAnnotations: [],
    reviewComments: [],
    threadContexts: [],
    environmentContexts: [],
    parkedContexts: [],
    replyTo: null,
    modelSelectionByProvider: {},
    activeProvider: null,
    runtimeMode: null,
    interactionMode: null,
  };
  expect(
    composerDraftContentChanged(draft, {
      ...draft,
      files: [{ ...draft.files[0]!, uploadedAttachmentId: "upload", uploadEnvironmentId: local }],
    }),
  ).toBe(false);
  expect(composerDraftContentChanged(draft, { ...draft, prompt: "after" })).toBe(true);
  expect(composerDraftContentChanged(draft, { ...draft, files: [] })).toBe(true);
  expect(composerDraftContentChanged(draft, { ...draft, threadContexts: [localThread] })).toBe(
    true,
  );
  expect(composerDraftContentChanged(draft, { ...draft, images: [{ ...image }] })).toBe(false);
  expect(
    composerDraftContentChanged(draft, {
      ...draft,
      images: [{ ...image, file: new File(["after"], "a.png", { type: "image/png" }) }],
    }),
  ).toBe(true);
  // Fork (Parked): a chip removed while an image held the send must not go out with it.
  const parked = parkedContextRecord({ id: 7, text: "Add a doctor check" }, ThreadId.make("a"));
  expect(composerDraftContentChanged(draft, { ...draft, parkedContexts: [parked] })).toBe(true);
});

describe("multipleModelSendBlock", () => {
  const ready = {
    selectionCount: 2,
    serverSupportsWorktreeBootstrap: true,
    isLocalDraftThread: true,
    isGitRepo: true,
    branch: "main",
  };

  it("lets a new Git draft with a branch and models start", () => {
    expect(multipleModelSendBlock(ready)).toBeNull();
  });

  it("asks for a server update before checking the draft", () => {
    expect(
      multipleModelSendBlock({
        ...ready,
        serverSupportsWorktreeBootstrap: false,
        isGitRepo: false,
      }),
    ).toBe("server-outdated");
  });

  it.each([
    { isLocalDraftThread: false },
    { isGitRepo: false },
    { branch: null },
    { selectionCount: 0 },
  ])("needs a new Git thread with a branch and models (%o)", (override) => {
    expect(multipleModelSendBlock({ ...ready, ...override })).toBe("needs-new-git-thread");
  });
});

describe("environmentsReadingEveryThread", () => {
  const remote = EnvironmentId.make("remote");
  const remoteThread = threadContextRecord(scopeThreadRef(remote, ThreadId.make("b")), "Remote");
  const readers = (
    threadContexts: ReadonlyArray<typeof localThread>,
    draftEnvironmentId: EnvironmentId,
    linked: ReadonlyArray<EnvironmentId>,
  ) =>
    environmentsReadingEveryThread({
      threadContexts,
      candidateEnvironmentIds: [local, remote],
      draftEnvironmentId,
      linkedEnvironments: new Map(linked.map((id) => [id, id])),
    });

  it("keeps only a machine holding every thread, even when the draft's machine links to it", () => {
    expect(readers([remoteThread], local, [remote])).toEqual([remote]);
  });

  it("counts the draft's machine through its links when the threads are split", () => {
    expect(readers([localThread, remoteThread], local, [remote])).toEqual([local]);
    expect(readers([localThread, remoteThread], local, [])).toEqual([]);
    expect(readers([localThread, remoteThread], remote, [])).toEqual([]);
  });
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
