// oxlint-disable effecttsgo/node-builtin-import -- A one-shot fork tool; synchronous Node APIs keep it small.
// The suite as GitHub ran it for one commit (.github/workflows/fork-tests.yml): verify reads its
// reports in place of running every test here, and runs here only what they leave out. A run that is
// not whole is refused with its reason, never read as clean.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { git } from "./git.ts";
import { joinReports, nodeEnv, readReport, type Report, type UnitRun } from "./suite.ts";

const WORKFLOW = "fork-tests.yml";
/** The workflow's step that runs the tests: its reports say why it failed. */
const TEST_STEP = "Test";

interface Run {
  readonly databaseId: number;
  readonly attempt: number;
  readonly url: string;
  readonly headSha: string;
  readonly status: string;
  readonly conclusion: string;
}
interface Job {
  readonly id: number;
  readonly name: string;
  readonly html_url: string;
  /** A rerun lists a job it did not run again once more, with its old times. */
  readonly run_attempt: number;
  readonly conclusion: string | null;
  readonly started_at: string;
  readonly completed_at: string | null;
  /** The runners it asked for. */
  readonly labels: ReadonlyArray<string>;
  readonly steps: ReadonlyArray<{ readonly name: string; readonly conclusion: string | null }>;
}
interface Artifact {
  readonly id: number;
  readonly name: string;
  readonly expired: boolean;
  readonly created_at: string;
}
/** A run with the jobs of all its attempts. */
export interface Tried {
  readonly run: Run;
  readonly jobs: ReadonlyArray<Job>;
}
export interface CiFacts extends Tried {
  readonly artifacts: { readonly artifacts: ReadonlyArray<Artifact> };
}

/**
 * The report a job's last attempt uploaded: `Server 3` as `reports-server-3`, `Packages` as
 * `reports-packages-all`. One made outside the job's own time is an earlier attempt's.
 */
const reportOf = (job: Job, { artifacts }: CiFacts): Artifact | undefined => {
  const [, name = "", shard = "all"] = /^(.+?)(?: (\d+))?$/.exec(job.name) ?? [];
  return artifacts.artifacts.find(
    (artifact) =>
      artifact.name === `reports-${name.toLowerCase()}-${shard}` &&
      !artifact.expired &&
      artifact.created_at >= job.started_at &&
      artifact.created_at <= (job.completed_at ?? ""),
  );
};
/**
 * A job on GitHub's Mac runners is not read: its files skip their tests in the other jobs, so this Mac
 * runs them. It often gets no runner, and that must not hold up an upgrade.
 */
const onMac = ({ labels }: Job): boolean => labels.some((label) => label.startsWith("macos"));
const latest = ({ run, jobs }: Tried): Job[] =>
  jobs.filter((job) => job.run_attempt === run.attempt);
const others = (tried: Tried): Job[] => latest(tried).filter((job) => !onMac(job));
/** A job of GitHub's that no report is read of. */
export interface LeftJob {
  readonly name: string;
  readonly said: string;
  /** What to do about it; null when it holds nothing up. */
  readonly todo: string | null;
}
const became = ({ conclusion, steps }: Job): string => {
  if (steps.length === 0)
    return conclusion === null
      ? "still waits for a runner"
      : `never ran (${conclusion}, no runner took it)`;
  if (conclusion === null) return "still runs";
  if (conclusion === "success") return "passed";
  return conclusion === "failure" ? "failed" : `ended ${conclusion}`;
};
/** Runs a run's failed jobs again; GitHub refuses that while one of its jobs still waits. */
const rerunOf = (repo: string, { databaseId, status }: Run): string =>
  `${status === "completed" ? "" : `gh run cancel ${databaseId} -R ${repo} and `}gh run rerun ${databaseId} --failed -R ${repo}`;
/**
 * The jobs on a Mac, and any other that is red and not among `read`. One that ran and did not pass is
 * red until a later one of its name ran and passed, in whatever attempt or run of the commit: one that
 * got no runner says nothing.
 */
export const leftJobs = (
  repo: string,
  runs: ReadonlyArray<Tried>,
  read: ReadonlyArray<Job>,
): LeftJob[] => {
  const byName = new Map<string, { last: Job; ran: { run: Run; job: Job } | undefined }>();
  const inTime = runs
    .flatMap(({ run, jobs }) => jobs.map((job) => ({ run, job })))
    .toSorted(
      ({ job: a }, { job: b }) =>
        Date.parse(a.started_at) - Date.parse(b.started_at) || a.run_attempt - b.run_attempt,
    );
  for (const one of inTime) {
    const { name, steps, conclusion } = one.job;
    const hasRun = steps.length > 0 && conclusion !== null;
    byName.set(name, { last: one.job, ran: hasRun ? one : byName.get(name)?.ran });
  }
  return [...byName].flatMap(([name, { last, ran }]): LeftJob[] => {
    const isRed = ran !== undefined && ran.job.conclusion !== "success";
    if (isRed && !read.includes(ran.job)) {
      const later = last === ran.job ? "" : `, and a later one ${became(last)}`;
      return [
        {
          name,
          said: `${became(ran.job)}${later}`,
          todo: `read ${ran.job.html_url}, then ${rerunOf(repo, ran.run)}, and verify --resume once it has ended`,
        },
      ];
    }
    return onMac(last) ? [{ name, said: became(ran?.job ?? last), todo: null }] : [];
  });
};
const ENDED = ["success", "failure"];
/** Why a run cannot stand in for the suite; null when every job but a Mac's ran and left its report. */
export const ciProblem = (sha: string, facts: CiFacts): string | null => {
  const { run } = facts;
  if (run.headSha !== sha) return `it is of ${run.headSha}`;
  if (others(facts).length === 0) return "it has no jobs";
  for (const job of others(facts)) {
    if (!ENDED.includes(job.conclusion ?? ""))
      return `its job ${job.name} ended ${job.conclusion ?? "without a result"}`;
    if (reportOf(job, facts) === undefined)
      return `its job ${job.name} has no report of its last attempt`;
  }
  return null;
};

const gh = (...args: string[]): Buffer => {
  const run = NodeChildProcess.spawnSync("gh", args, {
    env: nodeEnv(),
    maxBuffer: 512 * 1024 * 1024,
  });
  if (run.status !== 0)
    throw new Error(
      `gh ${args.slice(0, 2).join(" ")} failed: ${run.error?.message ?? run.stderr.toString().trim()}`,
    );
  return run.stdout;
};
const jobsOf = (repo: string, run: Run): Tried => {
  const path = `repos/${repo}/actions/runs/${run.databaseId}/jobs?filter=all&per_page=100`;
  const pages: ReadonlyArray<{ readonly total_count: number; readonly jobs: ReadonlyArray<Job> }> =
    JSON.parse(gh("api", path, "--paginate", "--slurp").toString());
  const jobs = pages.flatMap((page) => page.jobs);
  const total = Math.max(0, ...pages.map((page) => page.total_count));
  if (jobs.length !== total)
    throw new Error(`only ${jobs.length} of the ${total} jobs of ${run.url} were read`);
  return { run, jobs };
};
/**
 * A job's log by package folder (its `##[group]`), and whole; the workflow escapes what is not ASCII. gh
 * names no line's step (2.107.0 prints "UNKNOWN STEP"), so the other steps' lines are in it.
 */
const testLog = (repo: string, job: Job): ((label: string) => string) => {
  const said = gh("run", "view", "--job", String(job.id), "--log", "-R", repo)
    .toString()
    .split("\n")
    .flatMap((line) => /^[^\t]*\t[^\t]*\t\S+ ?(.*)$/.exec(line)?.[1] ?? []);
  if (said.length === 0) throw new Error(`nothing of ${job.name}'s log could be read`);
  const text = said
    .join("\n")
    // gh prints the escape a colour starts with as two plain characters.
    .replaceAll("^[[", "\u001b[")
    .replace(/\\u([0-9a-f]{4})/g, (_, code: string) => String.fromCodePoint(parseInt(code, 16)));
  const groups = new Map(
    text.split(/^##\[group\]/m).map((part) => {
      const folder = part.slice(0, part.indexOf("\n"));
      return [folder.replaceAll("/", "_"), part];
    }),
  );
  return (label) => groups.get(label) ?? text;
};
const jobRun = (repo: string, job: Job, artifact: Artifact): UnitRun => {
  const name = NodePath.basename(repo);
  const root = `/home/runner/work/${name}/${name}`;
  const passed = job.conclusion === "success";
  const logOf = passed ? () => "" : testLog(repo, job);
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-github-"));
  try {
    const zip = NodePath.join(dir, "reports.zip");
    NodeFS.writeFileSync(zip, gh("api", `repos/${repo}/actions/artifacts/${artifact.id}/zip`));
    NodeChildProcess.execFileSync("unzip", ["-q", zip, "-d", dir], { stdio: "pipe" });
    const reports = NodeFS.readdirSync(dir).filter((file) => file.endsWith(".json"));
    const read: Report[] = [];
    // A step beside the tests that failed is in no report, and a failed test must not hide it.
    const homeless = job.steps
      .filter(
        (step) =>
          step.name !== TEST_STEP && !["success", "skipped"].includes(step.conclusion ?? ""),
      )
      .map(
        (step) =>
          `the step "${step.name}" ${step.conclusion === "failure" ? "failed" : "did not end"}`,
      );
    for (const file of reports) {
      const report = readReport(
        NodeFS.readFileSync(NodePath.join(dir, file), "utf8"),
        logOf(file.slice(0, -".json".length)),
        root,
      );
      if (report === null) throw new Error(`${job.name}'s ${file} is no Vitest report`);
      read.push(report.files);
      homeless.push(...report.homeless);
    }
    const files = joinReports(read);
    if (Object.keys(files).length === 0) throw new Error(`${job.name}'s report names no test file`);
    const took = Date.parse(job.completed_at ?? "") - Date.parse(job.started_at);
    return { exit: passed ? 0 : 1, seconds: Math.round(took / 1000), files, homeless };
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

export type CiRead = {
  /** Its jobs that no report is read of: verify holds up a red one. */
  readonly left: ReadonlyArray<LeftJob>;
} & (
  | { readonly kind: "running" | "none"; readonly why: string }
  | {
      readonly kind: "run";
      readonly what: string;
      readonly url: string;
      /** The command that runs its failed jobs again. */
      readonly rerun: string;
      readonly jobs: Readonly<Record<string, UnitRun>>;
    }
);
/** GitHub's newest run of the fork's tests for exactly this commit that ended, or why there is none to read. */
export const readCi = (sha: string): CiRead => {
  const repo = /github\.com[:/](.+?)(?:\.git)?$/.exec(git("remote", "get-url", "origin"))?.[1];
  if (repo === undefined) return { kind: "none", why: "origin is not on GitHub", left: [] };
  // Once the jobs are known, every answer carries the red ones. Without them nobody can say there is none.
  let left: ReadonlyArray<LeftJob> = [
    { name: "jobs", said: "cannot be told", todo: "verify --resume once gh answers" },
  ];
  try {
    const listed: ReadonlyArray<Run> = JSON.parse(
      gh(
        "run",
        "list",
        "-R",
        repo,
        "--workflow",
        WORKFLOW,
        "--commit",
        sha,
        "--limit",
        "100",
        "--json",
        "databaseId,attempt,url,headSha,status,conclusion",
      ).toString(),
    );
    const runs = listed.map((run) => jobsOf(repo, run));
    left = leftJobs(repo, runs, []);
    // A second push of the commit starts a second run: until that one ends, the first still answers.
    const tried = runs.find(({ run }) => ENDED.includes(run.conclusion)) ?? runs[0];
    if (tried === undefined)
      return {
        kind: "none",
        why: `GitHub has no ${WORKFLOW} run of ${sha} (a push of it to a branch of its own starts one)`,
        left,
      };
    const { run } = tried;
    const facts: CiFacts = {
      ...tried,
      artifacts: JSON.parse(
        gh("api", `repos/${repo}/actions/runs/${run.databaseId}/artifacts?per_page=100`).toString(),
      ),
    };
    const linux = others(facts);
    // One that only waits for a Mac's runner is read now. A failed job's log can be read only once the
    // whole run has ended, which can take hours when no runner comes.
    const going = latest(facts).filter(({ conclusion }) => conclusion === null);
    const waiting = going.filter((job) => onMac(job) && job.steps.length === 0);
    const red = linux.filter(({ conclusion }) => conclusion !== null && conclusion !== "success");
    const isStuck = red.length > 0 && waiting.length > 0 && going.length === waiting.length;
    if (
      run.status !== "completed" &&
      (going.length > waiting.length || red.length > 0 || linux.length === 0)
    ) {
      const names = (jobs: ReadonlyArray<Job>) => jobs.map(({ name }) => name).join(", ");
      const stuck = `: ${names(red)} did not pass, and all that is left waits for a runner (${names(waiting)}). GitHub gives a job's log once the run has ended: to read it now, gh run cancel ${run.databaseId} -R ${repo}`;
      return {
        kind: "running",
        why: `${run.url} has not ended (${run.status})${isStuck ? stuck : ""}`,
        left: leftJobs(repo, runs, linux),
      };
    }
    const problem = ciProblem(sha, facts);
    if (problem !== null)
      return { kind: "none", why: `${run.url} cannot be read: ${problem}`, left };
    const jobs = linux.flatMap((job) => {
      const artifact = reportOf(job, facts);
      return artifact === undefined
        ? []
        : [[`GitHub's ${job.name}`, jobRun(repo, job, artifact)] as const];
    });
    return {
      kind: "run",
      what: `${run.url} (attempt ${run.attempt}, ${jobs.length} jobs)`,
      url: run.url,
      left: leftJobs(repo, runs, linux),
      rerun: rerunOf(repo, run),
      jobs: Object.fromEntries(jobs),
    };
  } catch (error) {
    return { kind: "none", why: error instanceof Error ? error.message : String(error), left };
  }
};
