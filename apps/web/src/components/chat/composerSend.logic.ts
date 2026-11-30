import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ThreadContextRecord } from "@t3tools/contracts/composerContext";
import { parkRefusal } from "@t3tools/contracts/orchestrationV2";
import { THREAD_PARKED_TEXT_MAX_LENGTH } from "@t3tools/contracts/threadDecisions";
import { type ParkCommand, readParkCommand } from "@t3tools/shared/sessionKit/parks";
import { mSource, msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";
import { collectInlineContextIds } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import type { ComposerThreadDraftState } from "../../composerDraftStore";

/** Compare user content, including edited image bytes, without treating upload metadata as an edit. */
export function composerDraftContentChanged(
  before: ComposerThreadDraftState | null,
  after: ComposerThreadDraftState | null,
): boolean {
  if (before === after) return false;
  if (!before || !after) return true;
  const sameIds = (left: ReadonlyArray<{ id: string }>, right: ReadonlyArray<{ id: string }>) =>
    left.length === right.length && left.every((item, index) => item.id === right[index]?.id);
  return (
    before.prompt !== after.prompt ||
    !sameIds(before.images, after.images) ||
    before.images.some((image, index) => image.file !== after.images[index]?.file) ||
    !sameIds(before.files, after.files) ||
    before.terminalContexts !== after.terminalContexts ||
    before.previewAnnotations !== after.previewAnnotations ||
    before.reviewComments !== after.reviewComments ||
    before.threadContexts !== after.threadContexts ||
    before.environmentContexts !== after.environmentContexts ||
    before.parkedContexts !== after.parkedContexts ||
    before.replyTo !== after.replyTo
  );
}

/** Attached threads the prompt still links to; replacing linked text leaves stale records. */
export function referencedThreadContexts(draft: {
  readonly prompt: string;
  readonly threadContexts: ReadonlyArray<ThreadContextRecord>;
}): ReadonlyArray<ThreadContextRecord> {
  if (draft.threadContexts.length === 0) return [];
  const referenced = new Set(collectInlineContextIds(draft.prompt));
  return draft.threadContexts.filter((record) => referenced.has(record.contextId));
}

interface ThreadReaders {
  readonly threadContexts: ReadonlyArray<ThreadContextRecord>;
  readonly candidateEnvironmentIds: ReadonlyArray<EnvironmentId>;
  /** The draft's machine and the machines it links to, which the send guard also checks. */
  readonly draftEnvironmentId: EnvironmentId | null;
  readonly linkedEnvironments: ReadonlyMap<EnvironmentId, string>;
}

/**
 * The candidates whose agent can read every attached thread. A machine holding all of them
 * comes first; only without one does the draft's machine count through its links.
 */
export function environmentsReadingEveryThread(input: ThreadReaders): EnvironmentId[] {
  const owners = input.candidateEnvironmentIds.filter((environmentId) =>
    input.threadContexts.every((record) => record.environmentId === environmentId),
  );
  if (owners.length > 0) return owners;
  return input.candidateEnvironmentIds.filter(
    (environmentId) =>
      environmentId === input.draftEnvironmentId &&
      input.threadContexts.every(
        (record) =>
          record.environmentId === environmentId ||
          input.linkedEnvironments.has(record.environmentId),
      ),
  );
}

/** Why a send waits for the user to pick a machine when no machine was chosen automatically. */
export function loadBalancingSendWarning(
  input: ThreadReaders & { readonly pending: boolean },
  resolve: MessageResolver = mSource,
) {
  if (input.pending) {
    return {
      title: resolve(msg("Checking machine resources")),
      description: resolve(
        msg("Resource checks are still running. You can choose a machine in the composer."),
      ),
    };
  }
  const noMachineReadsEveryThread =
    input.threadContexts.length > 0 && environmentsReadingEveryThread(input).length === 0;
  return {
    title: resolve(msg("Choose a machine to continue")),
    description: noMachineReadsEveryThread
      ? resolve(
          msg(
            "No machine can read every attached thread. Choose a machine in the composer or remove the threads.",
          ),
        )
      : resolve(
          msg(
            "No eligible machine has available resources. Choose a machine in the composer to override.",
          ),
        ),
  };
}

/**
 * Why a multiple-model send cannot start: the server predates worktree bootstrap, or the
 * draft is not a new thread on a Git branch with at least one model.
 */
export function multipleModelSendBlock(input: {
  readonly selectionCount: number;
  readonly serverSupportsWorktreeBootstrap: boolean;
  readonly isLocalDraftThread: boolean;
  readonly isGitRepo: boolean;
  readonly branch: string | null;
}): "server-outdated" | "needs-new-git-thread" | null {
  if (!input.serverSupportsWorktreeBootstrap) return "server-outdated";
  if (
    !input.isLocalDraftThread ||
    !input.isGitRepo ||
    !input.branch ||
    input.selectionCount === 0
  ) {
    return "needs-new-git-thread";
  }
  return null;
}

/** Why a message sent over pending approvals did not go out, or null to stop quietly. */
export function approvalRedirectNotice(
  input: {
    readonly draftChanged: boolean;
    readonly declined: boolean;
    readonly approvalResponding: boolean;
    readonly approvalArrived: boolean;
  },
  resolve: MessageResolver = mSource,
): string | null {
  if (input.draftChanged) {
    return input.declined
      ? resolve(msg("Approval declined. Your message changed, so it wasn't sent."))
      : resolve(msg("Your message changed, so it wasn't sent."));
  }
  if (input.approvalResponding) {
    return resolve(msg("An approval is already being answered, so your message wasn't sent."));
  }
  if (input.declined && input.approvalArrived) {
    return resolve(msg("Another approval arrived, so your message wasn't sent."));
  }
  return null;
}

/**
 * Why `thread` takes no park, in the words `/park` and the Parked tab show; null when it takes one.
 * ThreadDecisions.park refuses the same threads, in words for t3_park's agent.
 */
export function parkRefusalWords(
  thread: Parameters<typeof parkRefusal>[0] & { readonly title: string },
  resolve: MessageResolver = mSource,
): { readonly title: string; readonly description: string } | null {
  const refusal = parkRefusal(thread);
  if (refusal === null) return null;
  if (refusal === "sideChat") {
    return {
      title: resolve(msg("A side chat can't park")),
      description: resolve(msg("Park in the main thread, whose Parked tab lists it.")),
    };
  }
  if (refusal === "subagent") {
    return {
      title: resolve(msg("A subagent can't park")),
      description: resolve(msg("Park in the main thread, whose Parked tab lists it.")),
    };
  }
  if (refusal === "workflowStep") {
    // For the owner typing in the step's thread; ThreadDecisions' WORKFLOW_STEP_PARK_MESSAGE is
    // for the step's agent calling t3_park.
    return {
      title: resolve(msg("A workflow step can't park")),
      description: resolve(
        msg("Its thread belongs to the workflow run; park in a thread of your own."),
      ),
    };
  }
  // Moving or moved to a linked environment (the owner's Q101): where it went, from the move
  // upstream stores on the thread (the link's label), and this copy's title, which the continuation
  // was imported with (a rename on either side since is not seen here).
  const move = refusal.moved;
  // The link's label is a free string; an empty one would read "moving to".
  const machine = move.label.trim() === "" ? resolve(msg("another machine")) : move.label;
  return move.state === "departing"
    ? {
        title: resolve(msg`This thread is moving to ${{ machine }}`),
        description: resolve(msg("Once the move is done, park it in the thread there.")),
      }
    : {
        title: resolve(msg`This thread moved to ${{ machine }}`),
        description: resolve(
          msg`It continues there as “${{ title: thread.title }}”; park it there.`,
        ),
      };
}

export type ComposerParkDecision =
  | { readonly kind: "pass" }
  | { readonly kind: "refuse"; readonly title: string; readonly description: string }
  | { readonly kind: "park"; readonly command: ParkCommand };

/** What sending `prompt` does with `/park`: park it, refuse it, or pass it on as a message. */
export function composerParkDecision(
  input: {
    readonly prompt: string;
    readonly directAnnotation: boolean;
    readonly editingQueuedRun: boolean;
    readonly parkInFlight: boolean;
    readonly hasNonPromptContent: boolean;
    readonly threadStarted: boolean;
    /**
     * The thread, for why it takes no park (parkRefusal), as t3_park and the server refuse it too;
     * its title is what a moved thread's refusal names it by there.
     */
    readonly thread: (Parameters<typeof parkRefusal>[0] & { readonly title: string }) | undefined;
  },
  resolve: MessageResolver = mSource,
): ComposerParkDecision {
  if (input.directAnnotation) return { kind: "pass" };
  const command = readParkCommand(input.prompt);
  if (command === null) return { kind: "pass" };
  const refused = input.thread === undefined ? null : parkRefusalWords(input.thread, resolve);
  if (refused !== null) return { kind: "refuse", ...refused };
  if (input.editingQueuedRun) {
    return {
      kind: "refuse",
      title: resolve(msg("A queued message can't be parked")),
      description: resolve(msg("Save or cancel the edit, then park from the composer.")),
    };
  }
  if (input.parkInFlight) {
    return {
      kind: "refuse",
      title: resolve(msg("Still parking")),
      description: resolve(msg("Park again once the previous items are saved.")),
    };
  }
  if (input.hasNonPromptContent) {
    return {
      kind: "refuse",
      title: resolve(msg("Parked items take text only")),
      description: resolve(msg("Remove the attachments and context, then park it again.")),
    };
  }
  if (!input.threadStarted) {
    return {
      kind: "refuse",
      title: resolve(msg("Nothing parked")),
      description: resolve(
        msg("Parked items belong to a thread; send its first message, then park."),
      ),
    };
  }
  if (command.parks.length === 0 && command.placeholders > 0) {
    return {
      kind: "refuse",
      title: resolve(msg("Nothing parked")),
      description: resolve(msg("The text is empty or a placeholder.")),
    };
  }
  if (command.parks.some((park) => park.text.length > THREAD_PARKED_TEXT_MAX_LENGTH)) {
    return {
      kind: "refuse",
      title: resolve(msg("Too long to park")),
      description: resolve(
        msg`A parked item holds at most ${{
          max: THREAD_PARKED_TEXT_MAX_LENGTH.toLocaleString("en-US"),
        }} characters.`,
      ),
    };
  }
  return { kind: "park", command };
}
