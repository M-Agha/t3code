// Fork (Parked): `/park` is T3-local and must never reach the provider; this client has no Parked
// tab to put it in (FORK.md rule 5).
import { readParkCommand } from "@t3tools/shared/sessionKit/parks";

/** The alert that refuses a send of `/park`, or null when the text is no park command or answers an approval. */
export const composerParkRefusal = (input: {
  readonly text: string;
  readonly queuedEdit: boolean;
  readonly answersApproval: boolean;
}): readonly [title: string, message: string] | null => {
  if (readParkCommand(input.text) === null) return null;
  if (input.queuedEdit) return ["Queued message not updated", "A queued message can't be parked."];
  if (input.answersApproval) return null;
  return ["Park from the web composer", "Mobile can't park items yet."];
};
