// oxlint-disable effecttsgo/node-builtin-import -- A one-shot fork tool; synchronous Node APIs keep it small.
// What a night's merge must pass (overnight.ts). The gate is a script's findings, never the word of the
// agent that made it: `verify` is its heart, and around it stands what an agent could turn to make `verify`
// pass. Then the two reviews are held to one rule: a P1 stops the night, unless it is mended once.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import { readCi } from "./ci.ts";
import { clean, requireHook } from "./clone.ts";
import { git, gitTry } from "./git.ts";
import { treeOf } from "./merges.ts";
import { inClone, pause, PUSH, write } from "./nights.ts";
import {
  type Finding,
  forkMain,
  heavy,
  hold,
  known,
  made,
  modelOf,
  night,
  note,
  plain,
  requireCommit,
  short,
  tell,
  upgradeOf,
} from "./tonight.ts";
import { SAYS } from "./verify.ts";

const SURFACE = "scripts/fork/surface.ts";
/** Whether a file says what passes. The tests are the reviewers', and so is every other setting. */
const isCheck = (path: string): boolean =>
  /^(?:scripts\/fork\/|\.github\/|oxlint-plugin-t3code\/|scripts\/check-changed(?:-command)?\.ts$|vite\.config\.ts$)/.test(
    path,
  ) &&
  !path.endsWith(".test.ts") &&
  !path.startsWith("scripts/fork/verdicts/");
/** The numbers that an upgrade records anew, each on its line of CEILING. */
const RECORDED = /^( {2}(?:base|mergiraf|git): )(?:"v[\w.-]+"|\d+),$/gm;
/** The files that say what passes, and that are neither side's nor git's own merge of the two. */
const changedChecks = (commit: string, start: string, target: string): string[] => {
  // It ends with 1 where it left a conflict in a file, which then is no answer to that file.
  const [tree = ""] = inClone(["merge-tree", "--write-tree", start, target]).stdout.split("\n");
  const [now, ours, merged, theirs] = [treeOf(commit), treeOf(start), treeOf(tree), treeOf(target)];
  const isAllowed = (path: string): boolean =>
    [ours, merged].some((files) => files.get(path) === now.get(path)) ||
    // Upstream lacks every tool of the fork's: that is no leave to delete one.
    (theirs.has(path) && theirs.get(path) === now.get(path));
  const text = (ref: string) => git("show", `${ref}:${SURFACE}`).replace(RECORDED, "$1");
  return [...new Set([...now.keys(), ...ours.keys(), ...theirs.keys()])].filter(
    (path) =>
      isCheck(path) && !isAllowed(path) && !(path === SURFACE && text(commit) === text(start)),
  );
};
/** Files with a conflict's marks in them that neither side has. */
const leftMarks = (commit: string, ...sides: string[]): string[] => {
  const marked = (ref: string) =>
    (gitTry("grep", "-lE", "^(<<<<<<<|>>>>>>>) ", ref) ?? "")
      .split("\n")
      .map((line) => line.slice(ref.length + 1));
  const theirs = sides.flatMap(marked);
  return marked(commit).filter((path) => !theirs.includes(path));
};

const tool = (name: string, ...args: string[]) =>
  heavy(name, "node", "scripts/fork/upstream-sync.ts", name, ...args);
/** The conflicts the fork has with upstream's Nightlies: what the tree records must be what is counted. */
const requireCeiling = (commit: string, start: string): string[] => {
  const recorded = (ref: string) =>
    ["mergiraf", "git"].map((by) =>
      Number(new RegExp(`^  ${by}: (\\d+),$`, "m").exec(git("show", `${ref}:${SURFACE}`))?.[1]),
    );
  const [, byGit, byMergiraf] = /^total +(\d+) +(\d+)$/m.exec(tool("surface").said) ?? [];
  if (byGit === undefined)
    return hold(`the fork's conflicts with upstream could not be counted (${night}/surface.txt)`);
  const [now, was] = [recorded(commit), recorded(start)];
  const counted = [Number(byMergiraf), Number(byGit)];
  if (String(now) !== String(counted))
    return hold(
      `${SURFACE} records ${now.join(" and ")} conflicts with upstream, and ${counted.join(" and ")} were counted`,
    );
  return Number(now[0]) > Number(was[0])
    ? [`The fork's conflicts with upstream rose from ${was[0]} to ${now[0]}.`]
    : [];
};

/** Waits for GitHub's tests of a commit, and with `read`, a run that was read already, for its next attempt. */
const waitForGitHub = (commit: string, read?: string): string => {
  for (let minute = 0; ; minute++) {
    const ci = readCi(commit);
    if (ci.kind === "run" && ci.what !== read) return ci.what;
    if (minute === 60)
      return hold(
        `GitHub's tests of ${short(commit)} did not end in an hour: ${ci.kind === "run" ? "they did not run again" : ci.why}`,
      );
    pause(60);
  }
};
/** Runs the failed jobs of GitHub's run once more. */
const rerun = (run: string): void => {
  const [, repo = "", id = ""] = /github\.com\/(.+?)\/actions\/runs\/(\d+)/.exec(run) ?? [];
  const gh = (verb: string, ...more: string[]) =>
    NodeChildProcess.spawnSync("gh", ["run", verb, id, "-R", repo, ...more], { encoding: "utf8" });
  for (let minute = 0; ; minute++) {
    const { status, stderr } = gh("rerun", "--failed");
    if (status === 0) return;
    if (minute === 10) hold(`GitHub did not run its failed jobs again: ${stderr.trim()}`);
    // It refuses while a job still waits for a Mac there.
    if (minute === 0) gh("cancel");
    pause(60);
  }
};

/** What `verify` says last under one of its headings; before that stands what the tests printed. */
const under = (heading: string, said: string): string => {
  const at = said.lastIndexOf(`\n${heading}`);
  const [text = ""] = at < 0 ? [] : said.slice(at + 1).split("\n== ");
  return text;
};
/** Sorts what `verify` let pass by its name: what the owner decides, what the reviewers do, what is told. */
const sortLosses = (said: string, base: string, target: string) => {
  const upstreams = [base, target].map(treeOf);
  const items = [...under(SAYS.accepted, said).matchAll(/^ {2}- \[ \] (.+)$/gm)].map(
    ([, item = ""]) => {
      const at = item.lastIndexOf(": ");
      const [name, what] = [item.slice(0, at), item.slice(at + 2)];
      const isForks =
        what === SAYS.edit || (what === SAYS.file && !upstreams.some((files) => files.has(name)));
      const kind = isForks ? "owner" : what === SAYS.change ? "told" : "reviewers";
      const why = Object.entries(made.dropped ?? {}).flatMap(([given, reason]) =>
        item.startsWith(`${given.split("::")[0]}:`) ? [reason] : [],
      );
      return { kind, name, why: plain(why.join(" ")) || "no reason given", item };
    },
  );
  const of = (kind: string) => items.filter((one) => one.kind === kind);
  return { owners: of("owner"), reviewers: of("reviewers"), told: of("told") };
};

export const gate = (): void => {
  const { base, start, target } = upgradeOf();
  const commit = known(made.commit, "commit");
  requireCommit(commit);
  clean();
  const marks = leftMarks(commit, start, target);
  if (marks.length > 0) hold(`the merge left a conflict's marks in ${marks.join(", ")}`);
  const changed = changedChecks(commit, start, target);
  if (changed.length > 0)
    hold(
      `the merge changed what checks it: ${changed.join(", ")}. An upgrade by day can land that`,
    );

  // Plain, as every push of a night. It starts GitHub's tests, which `verify` reads in place of its own.
  const { status, stderr } = inClone([
    ...PUSH,
    "origin",
    `${commit}:refs/heads/${known(made.branch, "branch")}`,
  ]);
  if (status !== 0) hold(`GitHub did not take the night's branch: ${stderr.trim()}`);
  const install = ["env", "CI=true", "node_modules/.bin/vp", "i", "--frozen-lockfile"];
  if (heavy("dependencies", ...install).status !== 0)
    hold(`the merge's dependencies did not install (${night}/dependencies.txt)`);
  // That made the hooks' folder anew, by the tool that the merge brings.
  requireHook(forkMain());
  const rise = requireCeiling(commit, start);
  const names = Object.keys(made.dropped ?? {}).flatMap((name) => ["--dropped", name]);
  const run = waitForGitHub(commit);
  let its = tool("verify", "--target", target, ...names);
  const broken = () => [...its.said.matchAll(/^- \[ \] (.+)$/gm)].map(([, line = ""]) => line);
  if (its.status !== 0 && broken().some((line) => /only GitHub saw|gh run rerun/.test(line))) {
    rerun(run);
    waitForGitHub(commit, run);
    its = tool("verify", "--target", target, ...names);
  }
  if (its.status !== 0) {
    const [first = its.said.trim().split("\n").at(-1) ?? "", ...more] = broken();
    hold(
      `verify did not pass: ${plain(first)}${more.length > 0 ? ` And ${more.length} more.` : ""} (${NodePath.join(night, "verify.txt")})`,
    );
  }

  // Its lists are read by their headings, which another version of it may word otherwise.
  if (under(SAYS.sorted, its.said) === "")
    hold(
      `verify passed, but does not say in words known here what the merge gives up (${night}/verify.txt)`,
    );
  const { owners, reviewers, told } = sortLosses(its.said, base, target);
  const named = (items: typeof told) => items.map(({ name, why }) => `${name} (${why})`).join("; ");
  if (owners.length > 0)
    hold(
      `the merge gives up ${owners.map(({ name }) => name).join(", ")}`,
      `the merge of ${target} gives up something of the fork's. Shall it go? ${named(owners)}`,
    );
  const counts = [...under(SAYS.sorted, its.said).matchAll(/^- ([1-9]\d* .+?)[:.,](?: |$)/gm)];
  tell(
    `Tests: ${["no new failure", ...counts.map(([, count]) => count)].join("; ")}.`,
    ...rise,
    ...(told.length > 0
      ? [`Whole files where upstream's change was not taken: ${named(told)}.`]
      : []),
  );
  requireCommit(commit);
  note({ gated: commit, losses: reviewers.map(({ item, why }) => `${item} (${why})`) });
};

/** What a reviewer gives back; `failed`: why it gave nothing. */
interface Review {
  readonly reviewer: string;
  readonly thread?: string;
  readonly failed?: string;
  readonly findings?: ReadonlyArray<Pick<Finding, "level" | "text">>;
  /** Whether it agrees with everything that the merge gives up. */
  readonly agrees?: boolean;
}
/**
 * Reads the reviews of the commit that passed the gate: both, or after a mend only those that asked for it.
 * With no blocker left the commit counts as reviewed; else the agent mends them, once.
 */
export const review = (input: string): void => {
  const { reviews }: { reviews: ReadonlyArray<Review> } = JSON.parse(input);
  const commit = known(made.gated, "commit that passed the gate");
  const { losses = [] } = made;
  const before = (made.findings ?? []).filter((one) => one.commit !== commit);
  const asked = before.filter(({ level }) => level === "P1");
  const due =
    asked.length === 0 ? ["first", "second"] : [...new Set(asked.map((one) => one.reviewer))];
  const found = due.flatMap((reviewer): Finding[] => {
    const { failed, findings, agrees } =
      reviews.find((one) => one.reviewer === reviewer) ??
      hold(`the ${reviewer} review was not made`);
    if (findings === undefined)
      return hold(`the ${reviewer} review gave no answer: ${plain(failed ?? "no reason noted")}`);
    const doubts: Review["findings"] =
      losses.length > 0 && agrees !== true
        ? [
            {
              level: "P1",
              text: `It does not agree with what the merge gives up: ${losses.join("; ")}`,
            },
          ]
        : [];
    return [...findings, ...doubts].map(({ level, text }) => ({ reviewer, commit, level, text }));
  });
  const findings = [...before, ...found];
  const blockers = found.filter(({ level }) => level === "P1").map(({ text }) => text);
  const file = NodePath.join(night, "reviews.md");
  write(
    file,
    findings
      .map((one) => `- ${one.level}, ${one.reviewer} review of ${short(one.commit)}: ${one.text}`)
      .join("\n"),
  );
  const models = reviews.map(({ reviewer, thread }) => [reviewer, modelOf(thread)]);
  note({ findings, blockers, reviewers: { ...made.reviewers, ...Object.fromEntries(models) } });
  const smaller = findings.length - asked.length - blockers.length;
  const mended = asked.length > 0 && blockers.length === 0 ? `${asked.length} mended, ` : "";
  tell(
    `Reviewed by ${Object.values(made.reviewers ?? {}).join(" and ")}: ${mended}${smaller} smaller findings that wait for a day (${file}).`,
  );
  if (blockers.length > 0 && asked.length > 0)
    hold(`the reviews found what one mend did not settle: ${plain(blockers[0] ?? "")} (${file})`);
  if (blockers.length > 0) return note({ seen: losses });
  const unseen = asked.length === 0 ? [] : losses.filter((one) => !made.seen?.includes(one));
  if (unseen.length > 0)
    hold(`the mend gives up what only one review has seen: ${unseen.join("; ")}`);
  note({ reviewed: commit });
};
