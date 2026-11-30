// Fork-only shim: judge.ts, a verbatim copy, imports `lastTurn` from session-kit's board-file.ts, which
// re-exports it from reply.ts.
import type { Verdict } from "./judge.ts";
import type { Reply } from "./reply.ts";

export { lastTurn } from "./reply.ts";

// session-kit's `withVerdict`, scoped for the fork: it judges every message (the owner's Q30), not only
// labels named in passing, so it has no `readMessage`, and the verdict may close any label the patterns
// did not read explicitly. It adds closings and never reverses an explicit answer.
export const withVerdict = (said: Reply, verdict: Verdict): Reply => {
  const explicit = new Set([...said.answer, ...said.drop]);
  const judged = (labels: ReadonlyArray<string>) => labels.filter((label) => !explicit.has(label));
  return {
    ...said,
    answer: [...said.answer, ...judged(verdict.answered)],
    drop: [...said.drop, ...judged(verdict.dropped)],
  };
};
