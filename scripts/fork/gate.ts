// oxlint-disable effecttsgo/node-builtin-import -- A one-shot fork tool; synchronous Node APIs keep it small.
// What a night's merge must pass (overnight.ts). The gate is a script's findings, never the word of the
// agent that made it: `verify` is its heart, and around it stands what an agent could turn to make `verify`
// pass. Then the two reviews are held to one rule: a P1 stops the night, unless it is mended once.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

import { readCi } from "./ci.ts";
import { clean, requireHook } from "./clone.ts";
import { droppedBy, SAYS } from "./losses.ts";
import { changedIn, movesOf, treeOf } from "./merges.ts";
import { fetchForkMain, FORK_MAIN, git, inClone, pause, PUSH, write } from "./nights.ts";
import {
  type Finding,
  type Loss,
  forkMain,
  heavy,
  hold,
  known,
  made,
  modelOf,
  night,
  note,
  plain,
  refuseEarly,
  requireCommit,
  requireTime,
  requireUnmoved,
  requireUntouched,
  short,
  tell,
  upgradeOf,
} from "./tonight.ts";

const SURFACE = "scripts/fork/surface.ts";
/**
 * What says what passes: GitHub's own, the lint, every Vite and Vitest config with what it runs before the
 * tests (gate.test.ts reads them all for that), and the scripts, but for those that only build the app or
 * show it at work. The `.test.ts` files are the reviewers', and so is every other setting.
 */
const CHECKS = [
  /^(?:\.github|oxlint-plugin-t3code|packages\/shared\/src\/testing|apps\/server\/src\/testUtils)\//,
  /^(?:(?:apps|packages|infra)\/[^/]+\/)?scripts\/(?!scenarios\/|build-|lib\/(?:brand-assets|fork-))/,
  /(?:^|\/)vi(?:te|test)(?:\.[\w-]+)*\.config\.[cm]?[jt]s$/,
  /^apps\/(?:web\/test\/(?:browserSetup|forkBrowserSetup|i18n)|mobile\/src\/i18n\/testing)\.ts$/,
];
const isCheck = (path: string): boolean =>
  CHECKS.some((check) => check.test(path)) && !path.endsWith(".test.ts");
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
  const marked = (ref: string) => {
    const { status, stdout, stderr } = inClone(["grep", "-lE", "^(<<<<<<<|>>>>>>>) ", ref]);
    // 1: there is none.
    if (status !== 0 && status !== 1)
      hold(`git could not look for a conflict's marks in ${short(ref)}: ${stderr.trim()}`);
    return stdout.split("\n").map((line) => line.slice(ref.length + 1));
  };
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
    hold(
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
/**
 * Who decides on what `verify` let pass by its name. The reviewers do where the path is upstream's alone, and
 * on GitHub's jobs; upstream's own change is only told. All else is the owner's: what the fork has a hand in,
 * a failure that may be the fork's fix gone, and whatever has no place here.
 */
const decider = (base: string, start: string, target: string) => {
  const [forks, upstreams] = [changedIn(base, start), treeOf(target)];
  const { movedFrom } = movesOf(base, target);
  const isUpstreams = (path: string): boolean =>
    upstreams.has(path) && ![path, movedFrom.get(path) ?? path].some((one) => forks.includes(one));
  const theirs = [SAYS.file, SAYS.title, SAYS.stopped, SAYS.otherwise, SAYS.onGitHub];
  const isJob = new RegExp(`^[^:]+: ${SAYS.job} `);
  return (item: string): "owner" | "reviewers" | "told" => {
    // A test's name or an error can end in those words too: in a line of its own, or after more than a path.
    if (item.includes("\n")) return "owner";
    const [path = ""] = item.split(/::|: /);
    if (item === `${path}: ${SAYS.change}`) return "told";
    const isTheirs = theirs.some((what) => item.endsWith(`: ${what}`)) && isUpstreams(path);
    return isJob.test(item) || isTheirs ? "reviewers" : "owner";
  };
};
/** Whether a name that was given to `--dropped` took an item of the list, by `verify`'s own rule. */
const takes = (name: string, item: string): boolean => {
  const [, path = "", test = "", what = ""] = /^(.+?)::([^]+): (.+)$/.exec(item) ?? [];
  return item.startsWith(`${name}: `) || droppedBy([name]).test(path, test, what);
};
/**
 * What `verify` let pass by its name, with the agent's reason. The clone's `verify` is the merge's, and may
 * word it otherwise than this copy knows: held, where a list or what a name took is not to be found.
 */
const lossesOf = (said: string) => {
  const given = Object.entries(made.dropped ?? {});
  const list = under(SAYS.accepted, said);
  // As `todo` prints them: the later lines of an item stand further in.
  const items = [...list.matchAll(/^ {2}- \[ \] (.+(?:\n {6}.*)*)$/gm)].map(([, text = ""]) => {
    const item = text.replaceAll("\n      ", "\n");
    const why = given.flatMap(([name, reason]) => (takes(name, item) ? [reason] : []));
    return { item, why: plain(why.join(" ")) || "no reason given" };
  });
  const idle = under(SAYS.idle, said);
  const lost = given
    .map(([name]) => name)
    .filter((name) => !idle.includes(`'${name}'`) && !items.some(({ item }) => takes(name, item)));
  if (list === "" || under(SAYS.sorted, said) === "" || lost.length > 0)
    hold(
      `verify passed, but does not say in words known here what the merge gives up${lost.length > 0 ? ` by the name ${lost.join(", ")}` : ""} (${night}/verify.txt)`,
    );
  return items;
};

export const gate = (): void => {
  const { base, start, target } = upgradeOf();
  const commit = known(made.commit, "commit");
  requireUntouched(commit);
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
    const why = `verify did not pass: ${plain(first)}${more.length > 0 ? ` And ${more.length} more.` : ""} (${NodePath.join(night, "verify.txt")})`;
    // Where GitHub does not answer, this is all that is known.
    if (fetchForkMain()) {
      const there = git("rev-parse", FORK_MAIN);
      refuseEarly(known(made.merged, "merge"), there);
      // With 2 it refuses a merge that lacks what landed, in words for who makes the upgrade anew.
      requireUnmoved(there, its.status === 2 ? "" : `${why}. And `);
    }
    hold(why);
  }

  const losses = lossesOf(its.said);
  const decides = decider(base, start, target);
  const of = (who: string) => losses.filter(({ item }) => decides(item) === who);
  const [owners, told] = [of("owner"), of("told")];
  if (owners.length > 0)
    hold(
      `the merge gives up what may be the fork's: ${owners.map(({ item }) => plain(item)).join("; ")}`,
      `the merge of ${target} gives up what may be the fork's. Shall it go? ${named(owners)}`,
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
  note({ gated: commit, losses: of("reviewers") });
  // `verify` can take an hour, and the reviewers begin once this ends.
  requireTime();
};

const named = (losses: ReadonlyArray<Loss>): string =>
  losses.map(({ item, why }) => `${plain(item)} (${why})`).join("; ");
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
              text: `It does not agree with what the merge gives up: ${named(losses)}`,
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
    `Reviewed by agents set to ${Object.values(made.reviewers ?? {}).join(" and ")}: ${mended}${smaller} smaller findings that wait for a day (${file}).`,
  );
  if (blockers.length > 0 && asked.length > 0)
    hold(`the reviews found what one mend did not settle: ${plain(blockers[0] ?? "")} (${file})`);
  if (blockers.length > 0) return note({ seen: losses.map(({ item }) => item) });
  const unseen = asked.length === 0 ? [] : losses.filter(({ item }) => !made.seen?.includes(item));
  if (unseen.length > 0) hold(`the mend gives up what only one review has seen: ${named(unseen)}`);
  note({ reviewed: commit });
};
