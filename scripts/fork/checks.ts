// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// check:changed as verify runs it: every step but its tests, which the full suite runs once, and with
// the catalog drift the fork's own copy causes told apart from any other (FORK.md, "Translation").
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { git, lines, ROOT_DIR } from "./git.ts";
import { lost } from "./losses.ts";
import { nodeEnv, requireVp, runChild, undoneOnExit } from "./suite.ts";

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
const forkOnlyCatalogDrift = async (target: string): Promise<boolean> => {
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
    if (!NodeFS.existsSync(NodePath.join(ROOT_DIR, enJson))) {
      console.log(`upstream-sync: no catalog at ${enJson}: did upstream move it?`);
      return false;
    }
    const committed = readCatalog(enJson);
    const restore = () => {
      git("checkout", "--", catalogDir(app));
    };
    const restored = undoneOnExit(restore);
    try {
      const gt = await runChild(process.execPath, ["node_modules/gt/bin/main.js", "generate"], {
        cwd: NodePath.join(ROOT_DIR, app),
        env: nodeEnv(),
      });
      const problem =
        gt.exit === 0
          ? catalogDriftProblem(committed, readCatalog(enJson), forkAdded)
          : `gt generate failed: ${gt.output.trim()}`;
      const added = Object.keys(readCatalog(enJson)).length - Object.keys(committed).length;
      console.log(
        `upstream-sync: ${app}: ${problem ?? `${added} new catalog key(s), each the fork's own copy`}`,
      );
      if (problem !== null) clean = false;
    } finally {
      restore();
      restored();
    }
  }
  const left = git("status", "--porcelain", "--", ...GT_APPS.map(catalogDir));
  if (left !== "") {
    console.log(`upstream-sync: generating left catalog files behind; remove them:\n${left}`);
    return false;
  }
  return clean;
};

/** Each failing step's own output (`> vp <name>  FAIL  2.0s`, then what it printed). */
const stepBlocks = (output: string): Map<string, string> =>
  new Map(
    output
      .split(/^> vp /m)
      .slice(1)
      .flatMap((block) => {
        const [, name = "", said = ""] =
          /^(.+?) {2}FAIL {2}[^\n]*\n([^]*?)(?:\ncheck:changed summary\n[^]*)?$/.exec(block) ?? [];
        return name === "" ? [] : [[name, said] as const];
      }),
  );
/**
 * check:changed's steps by outcome, read from its summary lines ("  FAIL  i18n  14.7s"). `deferral` is
 * what a deferred step prints: a marker made for that one run, as this file's own text can stand in a
 * failing step's output.
 */
export const checkSteps = (
  output: string,
  deferral: string,
): { readonly kept: string[]; readonly deferred: string[]; readonly failed: string[] } => {
  const deferred = [...stepBlocks(output)]
    .filter(([, said]) => said.includes(deferral))
    .map(([name]) => name);
  const [, summary = ""] = output.split(/^check:changed summary$(?![^]*^check:changed summary$)/m);
  // Whatever word it gives one: upstream may add an outcome, and none but `pass` is a pass.
  const steps = [...summary.matchAll(/^ {2}(\w+) {2}(\S.*?) {2}\S.*$/gm)].map(
    ([, outcome = "", name = ""]) => ({ outcome, name }),
  );
  return {
    kept: steps.filter(({ name }) => !deferred.includes(name)).map(({ name }) => name),
    deferred: steps.filter(({ name }) => deferred.includes(name)).map(({ name }) => name),
    failed: steps
      .filter(({ outcome, name }) => outcome !== "pass" && !deferred.includes(name))
      .map(({ name }) => name),
  };
};
/**
 * The failed steps that the target fails too, each line this checkout's step printed being one the
 * target's prints: a line of its own is something the fork broke. Numbers (times, counts, positions)
 * are passed over, a step's name being the same but for how many files it names; and a step that timed
 * out printed nothing to compare.
 */
export const failedThereToo = (
  failed: ReadonlyArray<string>,
  here: string,
  there: string,
): string[] => {
  const steady = (text: string) =>
    text
      .replaceAll(new RegExp(String.raw`${String.fromCharCode(27)}\[[0-9;]*m`, "g"), "")
      .replace(/\d+(?:\.\d+)?/g, "#");
  const said = (output: string) =>
    new Map(
      [...stepBlocks(output)].map(([name, text]) => [
        steady(name),
        steady(text)
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line !== ""),
      ]),
    );
  const [ours, theirs] = [said(here), said(there)];
  return failed.filter((name) => {
    const printed = ours.get(steady(name)) ?? [];
    return printed.length > 0 && lost(printed, theirs.get(steady(name)) ?? []).length === 0;
  });
};

/**
 * Runs check:changed in the checkout at `root` against `ref`, its test steps left out: a `vp` that it
 * finds first refuses `vp test run …` and hands everything else to the real one. Its test steps would
 * each run again in the full suite; steps upstream adds later still run. Refusing fails the step on
 * purpose: check:changed remembers a pass, and tests it never ran must not be remembered as passing.
 */
const runChecks = async (root: string, ref: string) => {
  const vp = requireVp(root);
  const deferral = `upstream-sync: deferred to the full suite (${NodeCrypto.randomUUID()})`;
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-check-"));
  try {
    NodeFS.writeFileSync(
      NodePath.join(dir, "vp"),
      `#!/bin/sh\nif [ "$1 $2" = "test run" ]; then echo "${deferral}"; exit 1; fi\nexec "${vp}" "$@"\n`,
      { mode: 0o755 },
    );
    const env = nodeEnv(root);
    const { exit, output } = await runChild(process.execPath, ["scripts/check-changed.ts", ref], {
      cwd: root,
      env: { ...env, PATH: `${dir}${NodePath.delimiter}${env.PATH ?? ""}` },
      show: true,
    });
    // Without this checkout's own folder, so that its output compares with another's.
    const said = output.replaceAll(`${root}/`, "");
    return { exit, output: said, ...checkSteps(said, deferral) };
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};
export interface Checked {
  readonly passed: boolean;
  /** The steps that failed and passed for upstream's own: a person reads each. */
  readonly excused: ReadonlyArray<string>;
  /** Those the target fails the same way, and the old head did not: upstream broke them, or a fix is lost. */
  readonly doubted: ReadonlyArray<string>;
}
/**
 * Whether check:changed passes against `target`, its test steps aside. A step that fails is asked of
 * the target and then of the old head, each checked against `base` in a folder of its own: one that
 * fails at both the same way is upstream's own, and is excused. The base itself cannot be asked who
 * broke it, as check:changed checks what a commit changed, and against itself it changed nothing.
 */
export const checkChanged = async (
  target: string,
  base: string,
  openTarget: () => Promise<string>,
  openOldHead: () => Promise<string>,
): Promise<Checked> => {
  const settled = (passed: boolean): Checked => ({ passed, excused: [], doubted: [] });
  const { exit, output, kept, deferred, failed } = await runChecks(ROOT_DIR, target);
  if (exit === 0) return settled(true);
  if (deferred.length > 0)
    console.log(
      `\nupstream-sync: check:changed ran ${kept.join(", ")}. Left to the full suite below, which runs every test: ${deferred.join(", ")}.`,
    );
  // It failed, yet neither a step nor a deferral says why: it broke off before its summary.
  if (failed.length === 0) return settled(deferred.length > 0);
  const ours = [...failed];
  if (ours.includes("i18n")) {
    console.log("upstream-sync: check:changed failed on i18n; reading which keys drift:");
    if (await forkOnlyCatalogDrift(target)) ours.splice(ours.indexOf("i18n"), 1);
  }
  if (ours.length === 0) return settled(true);
  console.log(
    `upstream-sync: check:changed failed: ${ours.join(", ")}; asking the target the same`,
  );
  const there = await runChecks(await openTarget(), base);
  const theirs = failedThereToo(ours, output, there.output);
  const old = theirs.length === 0 ? null : await runChecks(await openOldHead(), base);
  const excused = old === null ? [] : failedThereToo(theirs, output, old.output);
  const doubted = theirs.filter((name) => !excused.includes(name));
  if (excused.length > 0)
    console.log(
      `upstream-sync: upstream's own, as the target and the old head fail it the same way: ${excused.join(", ")}`,
    );
  if (doubted.length > 0)
    console.log(
      `upstream-sync: the target fails it the same way, and the old head did not: ${doubted.join(", ")}`,
    );
  const left = ours.filter((name) => !theirs.includes(name));
  if (left.length > 0) console.log(`upstream-sync: check:changed failed: ${left.join(", ")}`);
  return { passed: left.length === 0, excused, doubted };
};
