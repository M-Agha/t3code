// Fork (Parked): upstream's queuedMessageEdit.ts for a queued message with parked chips: an edit
// loads their records, knows when they changed, and holds them in a draft slot of their own.
import type {
  ComposerContextRecord,
  ParkedContextRecord,
} from "@t3tools/contracts/composerContext";
import { collectInlineContextIds } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import * as Equal from "effect/Equal";

import { useComposerDraftStore } from "../../composerDraftStore";
import { isParkedContextRecord } from "../../lib/composerContextRecords";
import * as Upstream from "./queuedMessageEdit";

// The rest is upstream's own; the names below stand in for theirs.
export * from "./queuedMessageEdit";

export interface HydratedQueuedEditContext extends Upstream.HydratedQueuedEditContext {
  readonly parkedContexts: ParkedContextRecord[];
}

type EditDraftContexts = Parameters<typeof Upstream.draftContextRecords>[0] &
  Pick<HydratedQueuedEditContext, "parkedContexts">;

export const draftContextRecords = (
  draft: EditDraftContexts,
): ReadonlyArray<ComposerContextRecord> => [
  ...Upstream.draftContextRecords(draft),
  ...draft.parkedContexts,
];

export const hydrateQueuedEditContext = (
  input: Parameters<typeof Upstream.hydrateQueuedEditContext>[0],
): HydratedQueuedEditContext => {
  const referenced = new Set(collectInlineContextIds(input.sentText));
  return {
    ...Upstream.hydrateQueuedEditContext(input),
    parkedContexts: (input.context?.records ?? [])
      .filter(isParkedContextRecord)
      .filter((record) => referenced.has(record.contextId)),
  };
};

/** The records of a queued message that its edit draft does not hold in its parked slot. */
export const withoutParkedRecords = (
  records: ReadonlyArray<ComposerContextRecord>,
): ReadonlyArray<ComposerContextRecord> =>
  records.filter((record) => !isParkedContextRecord(record));

export const recoverQueuedMessageEdit = (
  input: Parameters<typeof Upstream.recoverQueuedMessageEdit>[0],
): ReturnType<typeof Upstream.recoverQueuedMessageEdit> => {
  const original = input.originalContextRecords;
  if (original === undefined) return Upstream.recoverQueuedMessageEdit(input);
  const parked = useComposerDraftStore
    .getState()
    .getComposerDraft(input.editTarget)?.parkedContexts;
  const parkedChanged = !Equal.equals(parked ?? [], original.filter(isParkedContextRecord));
  return Upstream.recoverQueuedMessageEdit({
    ...input,
    originalContextRecords: withoutParkedRecords(original),
    // Upstream counts this as a change of the edit, whatever else it finds.
    removedExistingAttachment: parkedChanged || input.removedExistingAttachment === true,
  });
};
