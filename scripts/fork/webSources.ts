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
  NodeChildProcess.execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" })
    .split("\n")
    .filter((line) => line !== "");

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
    const text = NodeFS.readFileSync(NodePath.join(REPO_ROOT, file), "utf8");
    const { errors, program } = parseSync(file, text, { preserveParens: false });
    // A file that parses in part would hide what the scan looks for.
    if (errors.length > 0) throw new Error(`${file} does not parse: ${errors[0]?.message}`);
    return { file, text, program };
  });
