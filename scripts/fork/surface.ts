// What the fork costs at each upstream merge. `surface --check` (run by verify) holds the replayed
// conflicts under a ceiling: they, and not the files or hunks edited, are what a merge stops on
// (with mergiraf, rpc.ts holds 222 fork lines and no conflict, agentContextBudget.json 3 and ten).
import { DIFF, git, lines } from "./git.ts";
import type { Replayed } from "./merge.ts";

/**
 * The most conflicted files the fork may have, summed over `against`: its present shape, on `base`,
 * merged with upstream at each of those Nightlies. A ratchet: lower it whenever the count falls, and
 * raise it only for an edit FORK.md gives a reason for. The count belongs to its base (a newer one
 * lies further from every tag), so an upgrade measures and records it anew.
 */
export const CEILING: Ceiling = {
  base: "v0.1.19-nightly.20261230.7032",
  against: [
    "v0.1.15-nightly.20261207.5864",
    "v0.1.16-nightly.20261211.6068",
    "v0.1.17-nightly.20261215.6253",
    "v0.1.17-nightly.20261216.6303",
    "v0.1.17-nightly.20261217.6360",
    "v0.1.17-nightly.20261217.6386",
    "v0.1.18-nightly.20261221.6559",
    "v0.1.18-nightly.20261223.6683",
    "v0.1.18-nightly.20261225.6800",
    "v0.1.19-nightly.20261228.6952",
  ],
  mergiraf: 336,
  git: 615,
};
export interface Ceiling {
  readonly base: string;
  readonly against: ReadonlyArray<string>;
  /** With mergiraf solving what it can, as `merge` does: the number checked wherever it runs. */
  readonly mergiraf: number;
  /** With git alone, checked where mergiraf does not start. */
  readonly git: number;
}

const total = (runs: ReadonlyArray<Replayed>, by: "byGit" | "byMergiraf"): number =>
  runs.reduce((sum, run) => sum + (run[by]?.length ?? 0), 0);
/** Why the replayed conflicts do not pass; null when they do. `base` is the Nightly the fork sits on. */
export const replayProblem = (
  runs: ReadonlyArray<Replayed>,
  base: string,
  ceiling: Ceiling = CEILING,
): string | null => {
  const withMergiraf = runs.every((run) => run.byMergiraf !== null);
  const now = { git: total(runs, "byGit"), mergiraf: total(runs, "byMergiraf") };
  if (base !== ceiling.base)
    return withMergiraf
      ? `CEILING in scripts/fork/surface.ts was measured on ${ceiling.base}, and the fork sits on ${base}: record base ${base}, mergiraf ${now.mergiraf}, git ${now.git} (it was ${ceiling.mergiraf} and ${ceiling.git}), in a commit after the merge`
      : `CEILING in scripts/fork/surface.ts was measured on ${ceiling.base}, and the fork sits on ${base}: install mergiraf (or name it in MERGIRAF) to measure it anew`;
  const by = withMergiraf ? "mergiraf" : "git";
  return now[by] > ceiling[by]
    ? `${now[by]} replayed conflicts with ${by === "git" ? "git alone" : by}, ${ceiling[by]} allowed: move the new edit out of upstream's lines (a fork file behind a one-line seam)`
    : null;
};
/** The replay as `surface` prints it: conflicts by Nightly, then the files that conflict most. */
export const replayReport = (
  runs: ReadonlyArray<Replayed>,
  base: string,
  ceiling: Ceiling = CEILING,
): string => {
  const withMergiraf = runs.every((run) => run.byMergiraf !== null);
  const row = (name: string, byGit: string, byMergiraf: string) =>
    `${name.padEnd(32)}${byGit.padStart(5)}${withMergiraf ? byMergiraf.padStart(10) : ""}`;
  const files = new Map<string, number>();
  for (const run of runs)
    for (const path of run.byMergiraf ?? run.byGit) files.set(path, (files.get(path) ?? 0) + 1);
  const most = [...files].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20);
  const now = { git: total(runs, "byGit"), mergiraf: total(runs, "byMergiraf") };
  const by = withMergiraf ? "mergiraf" : "git";
  return [
    `Conflicted files when the fork, on ${base}, is merged with upstream at:`,
    row("", "git", "mergiraf"),
    ...runs.map((run) =>
      row(run.against, String(run.byGit.length), String(run.byMergiraf?.length ?? "")),
    ),
    row("total", String(now.git), String(now.mergiraf)),
    ...(withMergiraf
      ? []
      : ["mergiraf does not start here (MERGIRAF names its binary): git's count is checked."]),
    ...(base === ceiling.base && now[by] < ceiling[by]
      ? [
          `Below the ceiling (${ceiling[by]}): record mergiraf ${withMergiraf ? now.mergiraf : "<run with mergiraf>"}, git ${now.git} in CEILING, scripts/fork/surface.ts, to keep it there.`,
        ]
      : []),
    "",
    `The ${most.length} files that conflict most:`,
    ...most.map(([path, count]) => `${String(count).padStart(4)}  ${path}`),
  ].join("\n");
};

const CHURN_DAYS = 60;
const KINDS = ["code", "test", "config", "doc"] as const;
type Kind = (typeof KINDS)[number];
export const kindOf = (path: string): Kind => {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (/\.(?:test|spec|story|stories)\.|\/tests?\/|testkit|\/fixtures\//.test(path)) return "test";
  if (name.endsWith(".md")) return "doc";
  return /\.(?:jsonc?|ya?ml)$|config|\.gen\./.test(name) ? "config" : "code";
};

export interface Edited {
  readonly path: string;
  readonly kind: Kind;
  readonly plus: number;
  readonly minus: number;
  /** 0 for a binary file or a mode change. */
  readonly hunks: number;
  /** Upstream commits that touched it in the last `CHURN_DAYS` days. */
  readonly churn: number;
}
/** Each file a `git diff -U0` run with `DIFF`'s flags changes: without context, every `@@` line is a hunk. */
export const editedFiles = (diff: string, churn: ReadonlyMap<string, number>): Edited[] =>
  diff
    .split(/^diff --git /m)
    .slice(1)
    .map((entry) => {
      const [header = "", ...rest] = lines(entry);
      const path = /^a\/(.+) b\/\1$/.exec(header)?.[1] ?? header;
      const first = rest.findIndex((line) => line.startsWith("@@ "));
      const body = first < 0 ? [] : rest.slice(first);
      const count = (mark: string) => body.filter((line) => line.startsWith(mark)).length;
      return {
        path,
        kind: kindOf(path),
        plus: count("+"),
        minus: count("-"),
        hunks: count("@@ "),
        churn: churn.get(path) ?? 0,
      };
    });

/** Information, held to no ceiling: the files edited by kind, and the 20 edited most where upstream works most. */
export const editsReport = (files: ReadonlyArray<Edited>, base: string): string => {
  const sum = (list: ReadonlyArray<Edited>, key: "plus" | "minus" | "hunks") =>
    list.reduce((count, file) => count + file[key], 0);
  const row = (name: string, list: ReadonlyArray<Edited>) =>
    `${name.padEnd(8)}${String(list.length).padStart(6)}${String(sum(list, "hunks")).padStart(8)}  +${sum(list, "plus")} −${sum(list, "minus")}`;
  const costly = files
    .filter((file) => file.hunks * file.churn > 0)
    .toSorted((a, b) => b.hunks * b.churn - a.hunks * a.churn || a.path.localeCompare(b.path))
    .slice(0, 20);
  return [
    `Upstream files the fork edits, since ${base}:`,
    "kind     files   hunks  lines",
    ...KINDS.map((kind) =>
      row(
        kind,
        files.filter((file) => file.kind === kind),
      ),
    ),
    row("all", files),
    "",
    `The ${costly.length} costliest, by hunks times upstream commits in the ${CHURN_DAYS} days before ${base}:`,
    ...costly.map(
      (file) =>
        `${String(file.hunks * file.churn).padStart(6)}  ${file.hunks} hunks × ${file.churn} commits  ${file.path}`,
    ),
  ].join("\n");
};

/** Every upstream file `head` edits, over `base`, the Nightly it sits on. */
export const surfaceAt = (base: string, head: string): Edited[] => {
  const churn = new Map<string, number>();
  // Counted back from the base, not from today, so one commit always measures the same.
  const until = Number(git("log", "-1", "--no-show-signature", "--format=%ct", base));
  const touched = git(
    "-c",
    "core.quotePath=false",
    "log",
    "--no-show-signature",
    "--no-merges",
    "--no-renames",
    "--format=",
    "--name-only",
    `--since=${until - CHURN_DAYS * 24 * 60 * 60}`,
    base,
  );
  for (const path of lines(touched)) churn.set(path, (churn.get(path) ?? 0) + 1);
  return editedFiles(
    git("-c", "core.quotePath=false", ...DIFF, "-U0", "--diff-filter=MDT", base, head),
    churn,
  );
};
