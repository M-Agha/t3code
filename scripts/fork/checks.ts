// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// check:changed as verify runs it: every step but its tests, which the full suite runs once, and with
// the catalog drift the fork's own copy causes told apart from any other (FORK.md, "Translation").
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { git, lines, ROOT_DIR } from "./git.ts";
import { nodeEnv, requireVp, runChild } from "./suite.ts";

// A GT catalog entry's own words: its strings and plural branches, not the variable names.
const entryWords = (value: unknown): string[] => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value))
    return value.flatMap((part) =>
      Array.isArray(part)
        ? part.slice(1).flatMap((arg) => (typeof arg === "string" ? [] : entryWords(arg)))
        : entryWords(part),
    );
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(entryWords);
  return [];
};

/**
 * Why a regenerated en.json is not drift the fork alone causes (FORK.md, "Translation"), or null:
 * the fork never edits a catalog, so the only expected drift is keys whose words its own lines add.
 * An entry with no word of three letters (variables and punctuation only) cannot be traced, and passes.
 */
export const catalogDriftProblem = (
  committed: Readonly<Record<string, unknown>>,
  generated: Readonly<Record<string, unknown>>,
  forkAdded: string,
): string | null => {
  const removed = Object.keys(committed).filter((key) => !(key in generated));
  if (removed.length > 0)
    return `the source no longer has ${removed.length} catalog key(s): ${removed.join(", ")}`;
  const changed = Object.keys(committed).filter(
    (key) => JSON.stringify(committed[key]) !== JSON.stringify(generated[key]),
  );
  if (changed.length > 0)
    return `${changed.length} catalog entry(s) changed: ${changed.join(", ")}`;
  // JSX copy wraps over several added lines, where its entry is one.
  const forkWords = forkAdded.replace(/\n\+?\s*/g, " ");
  const foreign = Object.keys(generated)
    .filter((key) => !(key in committed))
    .filter((key) =>
      entryWords(generated[key])
        .map((word) => word.trim())
        .some((word) => word.length >= 3 && !forkWords.includes(word)),
    );
  return foreign.length === 0
    ? null
    : `${foreign.length} new catalog entry(s) whose words no fork line adds: ${foreign
        .map((key) => JSON.stringify(generated[key]))
        .join("; ")}`;
};

const GT_APPS = ["apps/web", "apps/mobile", "apps/desktop"];
const catalogDir = (app: string) => `${app}/src/i18n/translations`;
const readCatalog = (path: string): Record<string, unknown> =>
  JSON.parse(NodeFS.readFileSync(NodePath.join(ROOT_DIR, path), "utf8"));

/**
 * Whether the catalogs drift only by the fork's own untranslated copy: each app's en.json is
 * regenerated, compared with the committed one, and restored, whatever the outcome.
 */
const forkOnlyCatalogDrift = (target: string): boolean => {
  const touched = git("diff", "--name-only", target, "HEAD", "--", ...GT_APPS.map(catalogDir));
  if (touched !== "") {
    console.log(
      `upstream-sync: the fork changes committed catalogs, which it never should:\n${touched}`,
    );
    return false;
  }
  const forkAdded = lines(git("diff", "--no-color", "-U0", target, "HEAD"))
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .join("\n");
  let clean = true;
  for (const app of GT_APPS) {
    const enJson = `${catalogDir(app)}/en.json`;
    const committed = readCatalog(enJson);
    try {
      const gt = NodeChildProcess.spawnSync(
        process.execPath,
        ["node_modules/gt/bin/main.js", "generate"],
        {
          cwd: NodePath.join(ROOT_DIR, app),
          encoding: "utf8",
          env: nodeEnv(),
        },
      );
      const problem =
        gt.status === 0
          ? catalogDriftProblem(committed, readCatalog(enJson), forkAdded)
          : `gt generate failed: ${gt.stderr.trim() || gt.stdout.trim()}`;
      const added = Object.keys(readCatalog(enJson)).length - Object.keys(committed).length;
      console.log(
        `upstream-sync: ${app}: ${problem ?? `${added} new catalog key(s), each the fork's own copy`}`,
      );
      if (problem !== null) clean = false;
    } finally {
      git("checkout", "--", catalogDir(app));
    }
  }
  const left = git("status", "--porcelain", "--", ...GT_APPS.map(catalogDir));
  if (left !== "") {
    console.log(`upstream-sync: generating left catalog files behind; remove them:\n${left}`);
    return false;
  }
  return clean;
};

const DEFERRED = "upstream-sync: deferred to the full suite";
/** check:changed's steps by outcome, read from its summary lines ("  FAIL  i18n  14.7s"). */
export const checkSteps = (
  output: string,
): { readonly kept: string[]; readonly deferred: string[]; readonly failed: string[] } => {
  // A failing step's own block (`> vp <name>  FAIL  2.0s`, then its output) says it was deferred.
  const deferred = output
    .split(/^> vp /m)
    .slice(1)
    .filter((block) => block.includes(DEFERRED))
    .map((block) => /^(.+?) {2}FAIL {2}/.exec(block)?.[1] ?? "");
  const steps = [
    ...output.matchAll(/^ {2}(pass|FAIL|TIMEOUT) {2}(.+?) {2}(?:[\d.]+s|killed after \d+s)$/gm),
  ].map(([, outcome = "", name = ""]) => ({ outcome, name }));
  return {
    kept: steps.filter(({ name }) => !deferred.includes(name)).map(({ name }) => name),
    deferred: steps.filter(({ name }) => deferred.includes(name)).map(({ name }) => name),
    failed: steps
      .filter(({ outcome, name }) => outcome !== "pass" && !deferred.includes(name))
      .map(({ name }) => name),
  };
};
/**
 * A `vp` for check:changed to find first, which refuses `vp test run …` and hands everything else to
 * the real one. Its test steps would each run again in the full suite; steps upstream adds later
 * still run. Refusing fails the step on purpose: check:changed remembers a pass, and tests it never
 * ran must not be remembered as passing.
 */
const deferringVp = (dir: string, vp: string): void =>
  NodeFS.writeFileSync(
    NodePath.join(dir, "vp"),
    `#!/bin/sh\nif [ "$1 $2" = "test run" ]; then echo "${DEFERRED}"; exit 1; fi\nexec "${vp}" "$@"\n`,
    { mode: 0o755 },
  );
/** Whether check:changed passes against `target`, its test steps aside. */
export const checkChanged = async (target: string): Promise<boolean> => {
  const vp = requireVp(ROOT_DIR);
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-check-"));
  try {
    deferringVp(dir, vp);
    const env = nodeEnv();
    const { exit, output } = await runChild(
      process.execPath,
      ["scripts/check-changed.ts", target],
      {
        cwd: ROOT_DIR,
        env: { ...env, PATH: `${dir}${NodePath.delimiter}${env.PATH ?? ""}` },
        show: true,
      },
    );
    if (exit === 0) return true;
    const { kept, deferred, failed } = checkSteps(output);
    if (deferred.length > 0)
      console.log(
        `\nupstream-sync: check:changed ran ${kept.join(", ")}. Left to the full suite below, which runs every test: ${deferred.join(", ")}.`,
      );
    // It failed, yet neither a step nor a deferral says why: it broke off before its summary.
    if (failed.length === 0) return deferred.length > 0;
    if (failed.length > 1 || failed[0] !== "i18n") {
      console.log(`upstream-sync: check:changed failed: ${failed.join(", ")}`);
      return false;
    }
    console.log("upstream-sync: check:changed failed only on i18n; reading which keys drift:");
    return forkOnlyCatalogDrift(target);
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};
