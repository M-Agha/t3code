// oxlint-disable effecttsgo/node-builtin-import -- Reads the source files that git grep lists.
// The web client's source, parsed, for the tests here that scan it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { parseSync } from "vite-plus";

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");

/** The lines git prints; it throws when git fails. */
export const git = (...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
    .split("\n")
    .filter((line) => line !== "");

/** The text of one of the files git names. */
export const read = (file: string) => NodeFS.readFileSync(NodePath.join(REPO_ROOT, file), "utf8");

export const tagIn = (lines: ReadonlyArray<string>) => {
  const tag = /Today that is `(v[^`]+)`/.exec(lines.join(" "))?.[1];
  if (tag === undefined) throw new Error('FORK.md\'s "Today that is `v…`" names no tag.');
  return tag;
};
/** fork-tests.yml fetches upstream's tags for the job that runs these tests, so there one is never missing. */
export const hasTag = (tag: string, env: { readonly CI?: string | undefined }) => {
  const found = git("tag", "--list", tag).length > 0;
  if (!found && env.CI) throw new Error(`This checkout has no tag ${tag}, which FORK.md names.`);
  return found;
};
/**
 * The tag FORK.md says the fork sits on, which tells our files and lines from upstream's: an older one
 * lacks upstream's newer files.
 */
export const upstream = tagIn(git("grep", "-h", "-A1", "Today that is", "--", "FORK.md"));
/** False only in a local clone without the tags; what needs them skips there. */
export const hasUpstream = hasTag(upstream, process.env);

const MODULES = [
  ":(glob)apps/web/src/**/*.ts",
  ":(glob)apps/web/src/**/*.tsx",
  ":(exclude,glob)**/*.test.*",
  ":(exclude,glob)**/*.story.*",
];

/** The web client's modules, no tests or stories, with a line that matches `pattern` in any case. */
export const webFiles = (pattern: string) =>
  git("grep", "--untracked", "-l", "-i", "-E", "-e", pattern, "--", ...MODULES);

export interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

export const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

/** The parsed source of `webFiles(pattern)`. */
export const webSources = (pattern: string) =>
  webFiles(pattern).map((file) => {
    const text = read(file);
    const { errors, program } = parseSync(file, text, { preserveParens: false });
    // A file that parses in part would hide what the scan looks for.
    if (errors.length > 0) throw new Error(`${file} does not parse: ${errors[0]?.message}`);
    return { file, text, program };
  });
