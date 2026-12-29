// Fork (Parked): FORK.md, "Parked items".
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatInlineContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { expect, it } from "vite-plus/test";

import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { parkedContextRecord, parkedContextReference } from "../../lib/composerContextRecords";
import {
  draftContextRecords,
  hydrateQueuedEditContext,
  recoverQueuedMessageEdit,
} from "./parkedQueuedEdit";

const threadTarget = scopeThreadRef(EnvironmentId.make("env-1"), ThreadId.make("thread-a"));
const editTarget = DraftId.make("queued-edit:parked");
const parked = (id: number, text: string) =>
  parkedContextRecord({ id, text }, threadTarget.threadId);

// The chip names the item, not its text, so a record that changed under it leaves the prompt as it was.
it.each([
  { edit: "untouched", held: parked(7, "Add a doctor check"), result: "clean" },
  { edit: "holding the item's newer text", held: parked(7, "Add two checks"), result: "kept" },
])("a run that leaves the queue finds a parked edit $edit $result", ({ held, result }) => {
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  const store = useComposerDraftStore.getState();
  const record = parked(7, "Add a doctor check");
  const loaded = hydrateQueuedEditContext({
    threadId: threadTarget.threadId,
    sentText: `do ${formatInlineContextReference(parkedContextReference(record))} now`,
    // The second one's chip is not in the text, as after an edit elsewhere.
    context: { version: 1, records: [record, parked(8, "Not in the text")] },
  });
  expect(loaded.parkedContexts).toEqual([record]);
  store.setPrompt(editTarget, loaded.text);
  store.setParkedContexts(editTarget, [held]);

  expect(
    recoverQueuedMessageEdit({
      editTarget,
      threadTarget,
      originalText: loaded.text,
      originalReplyTo: null,
      originalContextRecords: draftContextRecords(loaded),
    }),
  ).toBe(result);
  expect(store.getComposerDraft(threadTarget)?.parkedContexts).toEqual(
    result === "kept" ? [held] : undefined,
  );
});

// An attachment taken out of the edit leaves its text and its chips as they were.
it("keeps an edit whose only change is an attachment taken out", () => {
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  const store = useComposerDraftStore.getState();
  const record = parked(7, "Add a doctor check");
  const text = `do ${formatInlineContextReference(parkedContextReference(record))} now`;
  store.setPrompt(editTarget, text);
  store.setParkedContexts(editTarget, [record]);
  expect(
    recoverQueuedMessageEdit({
      editTarget,
      threadTarget,
      originalText: text,
      originalReplyTo: null,
      originalContextRecords: [record],
      removedExistingAttachment: true,
    }),
  ).toBe("kept");
  expect(store.getComposerDraft(threadTarget)?.parkedContexts).toEqual([record]);
});
