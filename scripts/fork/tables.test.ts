// Every way a file's copies can stand at the four points of a merge. Each table
// judges by an oracle of its own, written from FORK.md's promise and not from the code: what one side
// had and the other did not take away is at HEAD, or is named. What passes in silence all the same
// stands in a list with its reason, and the list is held to: a combination more or less fails.
import { describe, expect, it } from "vite-plus/test";

import { filesLost, type Files, type Side } from "./losses.ts";

describe("a file's copies at the base, the fork, the target and HEAD", () => {
  /** `base fork target HEAD`: letters are copies that differ, "-" is no file. */
  const SILENT = [
    {
      why: "The fork had removed it, and HEAD has it no more than before: the removal stands. git stops on it, so the merge lists it to read.",
      at: ["A - B -, upstream's"],
    },
    {
      why: "HEAD has a copy no one had, as after any resolution by hand or later edit. What it holds of a change only a reader can say; it is in verify's list of files whose fork patch changed.",
      at: [
        ["- - A B, upstream's", "- A - B, the fork's"],
        ["- A A B, the fork's", "- A A B, upstream's"],
        ["- A B C, the fork's", "- A B C, upstream's"],
        ["A A B C, upstream's", "A B A C, the fork's"],
        ["A - B C, upstream's", "A B - C, the fork's"],
        ["A B B C, the fork's", "A B B C, upstream's"],
        ["A B C D, the fork's", "A B C D, upstream's"],
      ].flat(),
    },
  ];
  const NONE = "-";
  /** What git's own merge can come to; null where it stops. D is a copy made of both sides'. */
  const merges = (base: string, fork: string, target: string): Array<string | null> => {
    if (fork === target || target === base) return [fork];
    if (fork === base) return [target];
    if ([base, fork, target].includes(NONE)) return [null];
    return [fork, target, "D", null];
  };
  /** The four with their copies renamed in the order they come in: one line stands for all its like. */
  const shape = (copies: ReadonlyArray<string>): string => {
    const seen = [...new Set(copies)].filter((copy) => copy !== NONE);
    return copies
      .map((copy) => (copy === NONE ? NONE : "ABCD".charAt(seen.indexOf(copy))))
      .join(" ");
  };
  const at = (path: string, copy: string): Files => new Map(copy === NONE ? [] : [[path, copy]]);
  const [OLD, NEW, OTHER] = ["old.ts", "new.ts", "other.ts"];
  const side = (path: string, copy: string, base: Files): Side => {
    const files = at(path, copy);
    const moved = path !== OLD && files.size > 0;
    return {
      files,
      changed: [OLD, NEW, OTHER].filter((one) => files.get(one) !== base.get(one)),
      moved: new Map(moved ? [[OLD, path]] : []),
      movedFrom: new Map(moved ? [[path, OLD]] : []),
    };
  };
  it("names every change HEAD has nothing of, whoever moved the file", () => {
    const [copies, silent] = [[NONE, "A", "B", "C"], new Map<string, string>()];
    const places = [
      { who: "nobody moved it", forkAt: OLD, targetAt: OLD },
      { who: "the fork moved it", forkAt: NEW, targetAt: OLD },
      { who: "upstream moved it", forkAt: OLD, targetAt: NEW },
      { who: "both moved it alike", forkAt: NEW, targetAt: NEW },
      { who: "each moved it elsewhere", forkAt: NEW, targetAt: OTHER },
    ].flatMap((place) =>
      [...new Set([OLD, place.forkAt, place.targetAt])].map((headAt) => ({ ...place, headAt })),
    );
    for (const { who, forkAt, targetAt, headAt } of places)
      for (const base of copies)
        for (const fork of copies)
          for (const target of copies) {
            // Only a file the base has, and that is still there, was moved.
            const moved = [
              ...(forkAt === OLD ? [] : [fork]),
              ...(targetAt === OLD ? [] : [target]),
            ];
            if (moved.length > 0 && [base, ...moved].includes(NONE)) continue;
            const mergedAt = forkAt === OLD ? targetAt : forkAt;
            const elsewhere = moved.length === 2 && forkAt !== targetAt;
            const stops = elsewhere || (moved.length > 0 && [fork, target].includes(NONE));
            for (const merged of stops ? [null] : merges(base, fork, target))
              for (const head of [...copies, "D"]) {
                const was = at(OLD, base);
                const named = filesLost({
                  base: was,
                  fork: side(forkAt, fork, was),
                  upstream: side(targetAt, target, was),
                  head: at(headAt, head),
                  // What git left where it stopped settles nothing, not even when HEAD has that very copy.
                  merged: merged === null ? at(headAt, head) : at(mergedAt, merged),
                  conflicts: merged === null ? [headAt] : [],
                });
                const clean = head === merged && headAt === mergedAt;
                const lost = (own: string, ownAt: string, other: string): boolean => {
                  // Removed by the other side is not lost, unless this one had changed or moved it.
                  if (head === NONE)
                    return own !== NONE && (other !== NONE || own !== base || ownAt !== OLD);
                  if (own === NONE) return base !== NONE;
                  const [text, place] = [own !== base, ownAt !== OLD];
                  return !clean && ((text && head !== own) || (place && headAt !== ownAt));
                };
                const note = (whose: string) =>
                  silent.set(
                    `${shape([base, fork, target, head])}, ${whose}`,
                    `${who}, git ${merged === null ? "stopped" : `made it ${merged}`}, HEAD has it at ${headAt}`,
                  );
                if (lost(fork, forkAt, target) && named.gone.length + named.forks.length === 0)
                  note("the fork's");
                if (
                  lost(target, targetAt, fork) &&
                  named.gone.length + named.upstreams.length === 0
                )
                  note("upstream's");
              }
          }
    const listed = SILENT.flatMap((one) => one.at);
    expect([...silent].filter(([one]) => !listed.includes(one))).toEqual([]);
    expect(listed.filter((one) => !silent.has(one))).toEqual([]);
  });
});
