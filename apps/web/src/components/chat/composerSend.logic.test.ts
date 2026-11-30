import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { describe, expect, it } from "vite-plus/test";
import type { ComposerThreadDraftState } from "../../composerDraftStore";
import { formatInlineContextReference } from "../../lib/composerContextReferences";
import { parkedContextRecord, threadContextReference } from "../../lib/composerContextRecords";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import {
  approvalRedirectNotice,
  composerDraftContentChanged,
  composerParkDecision,
  loadBalancingSendWarning,
  multipleModelSendBlock,
  referencedThreadContexts,
} from "./composerSend.logic";

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");
const localThread = threadContextRecord(scopeThreadRef(local, ThreadId.make("a")), "Local");
const remoteThread = threadContextRecord(scopeThreadRef(remote, ThreadId.make("b")), "Remote");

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

describe("referencedThreadContexts", () => {
  it("keeps only the attached threads the prompt still links", () => {
    const prompt = `see ${formatInlineContextReference(threadContextReference(remoteThread))}`;
    expect(
      referencedThreadContexts({ prompt, threadContexts: [localThread, remoteThread] }),
    ).toEqual([remoteThread]);
  });
});

describe("loadBalancingSendWarning", () => {
  it("asks the user to wait while resource checks run", () => {
    expect(
      loadBalancingSendWarning({
        pending: true,
        threadContexts: [localThread, remoteThread],
        candidateEnvironmentIds: [],
      }).title,
    ).toBe("Checking machine resources");
  });

  it("blames the attached threads when no machine can read all of them", () => {
    expect(
      loadBalancingSendWarning({
        pending: false,
        threadContexts: [localThread, remoteThread],
        candidateEnvironmentIds: [local, remote],
      }).description,
    ).toMatch(/No machine can read every attached thread/);
  });

  it("blames resources when one machine can read every attached thread", () => {
    expect(
      loadBalancingSendWarning({
        pending: false,
        threadContexts: [localThread],
        candidateEnvironmentIds: [remote, local],
      }).description,
    ).toMatch(/No eligible machine has available resources/);
  });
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

describe("approvalRedirectNotice", () => {
  const settled = {
    draftChanged: false,
    declined: true,
    approvalResponding: false,
    approvalArrived: false,
  };

  it("says the decline went through when the draft changed after it", () => {
    expect(approvalRedirectNotice({ ...settled, draftChanged: true })).toBe(
      "Approval declined. Your message changed, so it wasn't sent.",
    );
    expect(approvalRedirectNotice({ ...settled, draftChanged: true, declined: false })).toBe(
      "Your message changed, so it wasn't sent.",
    );
  });

  it("explains an approval already being answered", () => {
    expect(
      approvalRedirectNotice({ ...settled, declined: false, approvalResponding: true }),
    ).toMatch(/already being answered/);
  });

  it("explains an approval that arrived during the decline", () => {
    expect(approvalRedirectNotice({ ...settled, approvalArrived: true })).toMatch(
      /Another approval arrived/,
    );
  });

  it("stays quiet when the decline failed or the user left the thread", () => {
    expect(approvalRedirectNotice({ ...settled, declined: false })).toBeNull();
    expect(approvalRedirectNotice(settled)).toBeNull();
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
