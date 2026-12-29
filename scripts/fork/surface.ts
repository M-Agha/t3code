// The fork's surface: the upstream files it edits, and how much. Each hunk there is a place an
// upstream merge can conflict, so `surface --check` (run by verify) fails when they grow.
import { DIFF, git, lines } from "./git.ts";

/**
 * The most the fork may edit of upstream's code. A ratchet: lower it whenever the counts fall, and
 * raise it only for a seam FORK.md gives a reason for.
 */
const CEILING: Ceiling = { code: 170, test: 71, hunks: 1022 };
export interface Ceiling {
  /** Upstream code files edited. */
  readonly code: number;
  /** Upstream test files edited. */
  readonly test: number;
  /** Hunks in every upstream file edited, whatever its kind. */
  readonly hunks: number;
}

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

const measured = (files: ReadonlyArray<Edited>): Ceiling => ({
  code: files.filter((file) => file.kind === "code").length,
  test: files.filter((file) => file.kind === "test").length,
  hunks: files.reduce((sum, file) => sum + file.hunks, 0),
});
/** Each count above its ceiling, as a line naming both; empty when the surface did not grow. */
export const surfaceProblems = (
  files: ReadonlyArray<Edited>,
  ceiling: Ceiling = CEILING,
): string[] => {
  const now = measured(files);
  return (
    [
      ["code", "upstream code files edited"],
      ["test", "upstream test files edited"],
      ["hunks", "hunks in upstream's files"],
    ] as const
  ).flatMap(([key, what]) =>
    now[key] > ceiling[key]
      ? [
          `${now[key]} ${what}, ${ceiling[key]} allowed: move the new edit into a file of the fork's own`,
        ]
      : [],
  );
};
/** The table `surface` prints: totals by kind, the 20 files that cost most, and the room left. */
export const surfaceReport = (
  files: ReadonlyArray<Edited>,
  base: string,
  ceiling: Ceiling = CEILING,
): string => {
  const total = (list: ReadonlyArray<Edited>, key: "plus" | "minus" | "hunks") =>
    list.reduce((sum, file) => sum + file[key], 0);
  const row = (name: string, list: ReadonlyArray<Edited>) =>
    `${name.padEnd(8)}${String(list.length).padStart(6)}${String(total(list, "hunks")).padStart(8)}  +${total(list, "plus")} −${total(list, "minus")}`;
  const costly = files
    .filter((file) => file.hunks * file.churn > 0)
    .toSorted((a, b) => b.hunks * b.churn - a.hunks * a.churn || a.path.localeCompare(b.path))
    .slice(0, 20);
  const now = measured(files);
  const below = (["code", "test", "hunks"] as const).filter((key) => now[key] < ceiling[key]);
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
    ...(below.length > 0
      ? [
          "",
          `Below the ceiling: ${below.map((key) => `${key} ${now[key]} of ${ceiling[key]}`).join(", ")}. Lower CEILING in scripts/fork/surface.ts to keep it there.`,
        ]
      : []),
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
