// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// How the fork's upgrade tools (upstream-sync.ts and the modules beside it) run git and read its patches.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

// Every git call and child runs at the repo root: CI runs this package's tests from scripts/, where
// `git ls-tree` would list paths relative to it.
export const ROOT_DIR = NodePath.resolve(import.meta.dirname, "..", "..");

export const gitRun = (...args: string[]) =>
  NodeChildProcess.spawnSync("git", args, {
    cwd: ROOT_DIR,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
export const git = (...args: string[]): string =>
  NodeChildProcess.execFileSync("git", args, {
    cwd: ROOT_DIR,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  }).trimEnd();
export const gitTry = (...args: string[]): string | null => {
  const result = gitRun(...args);
  return result.status === 0 ? result.stdout.trimEnd() : null;
};
/**
 * What git says is changed or untracked here. status.showUntrackedFiles=no would hide untracked files from
 * a bare `git status`; and it takes no lock, as it also runs beside the tests. A `.merge_file_` is git's
 * own, for the seconds in which `preview` or `surface` hands a file to mergiraf: nobody's change.
 */
export const statusNow = (): string[] =>
  lines(
    git(
      "--no-optional-locks",
      "status",
      "--porcelain",
      "--untracked-files=normal",
      "--",
      ":(exclude,glob).merge_file_??????",
    ),
  );
/** Ends the tool before it acted (exit 2): a precondition does not hold. */
export const fail = (message: string): never => {
  console.error(`${NodePath.basename(process.argv[1] ?? "", ".ts")}: ${message}`);
  process.exit(2);
};
/** The upstream Nightly a commit of the fork sits on. */
export const baseTagOf = (ref: string): string =>
  gitTry("describe", "--tags", "--abbrev=0", "--match", "v*-nightly.*", ref) ??
  fail(`no upstream Nightly tag below ${ref}; run git fetch upstream --tags`);
export const lines = (text: string): string[] => (text === "" ? [] : text.split("\n"));

// Every patch these tools parse: prefixes, colour, external drivers and hunk merging pinned, whatever
// the user's git config (diff.noprefix, diff.external, diff.interHunkContext).
export const DIFF = [
  "diff",
  "--no-color",
  "--no-ext-diff",
  "--no-renames",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--inter-hunk-context=0",
];
/** Each file's hunk lines (with their `+`, `-` or ` ` mark), from `git diff` output run with `DIFF`'s flags. */
export const diffBodies = (diff: string): Map<string, string[]> => {
  const byFile = new Map<string, string[]>();
  let current: string[] | null = null;
  let header = false;
  let oldPath = "";
  for (const line of lines(diff)) {
    if (line.startsWith("diff --git ")) {
      header = true;
      current = null;
    } else if (header && line.startsWith("@@ ")) header = false;
    else if (header && line.startsWith("--- ")) oldPath = /^--- a\/(.+)$/.exec(line)?.[1] ?? "";
    else if (header && line.startsWith("+++ ")) {
      current = [];
      byFile.set(/^\+\+\+ b\/(.+)$/.exec(line)?.[1] ?? oldPath, current);
    } else if (current !== null && !header && /^[-+ ]/.test(line)) current.push(line);
  }
  return byFile;
};

export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The FORK.md lines that name `path` in full: a basename alone names no file once two share it. */
export const seamLines = (doc: string, path: string): number[] => {
  const pattern = new RegExp(String.raw`(?<![\w./-])${escapeRegExp(path)}(?![\w-])`);
  return lines(doc).flatMap((line, at) => (pattern.test(line) ? [at + 1] : []));
};
