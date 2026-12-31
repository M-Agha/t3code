// oxlint-disable effecttsgo/node-builtin-import -- A one-shot fork tool; synchronous Node APIs keep it small.
// The suite as GitHub ran it for one commit (.github/workflows/fork-tests.yml): verify reads its
// reports in place of running every test here, and runs here only what they leave out. A run that is
// not whole is refused with its reason, never read as clean.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { git } from "./git.ts";
import {
  homelessLine,
  joinReports,
  nodeEnv,
  readReport,
  unexplained,
  type Report,
} from "./suite.ts";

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
/** What of a job of GitHub's no test file's report answers for. */
export interface LeftJob {
  readonly name: string;
  readonly said: string;
  /** What to do about it; null when it holds nothing up. */
  readonly todo: string | null;
  /** It is an error's words, which the old head's run can have said too. */
  readonly comparable?: true;
  /** No report of the job is read, so none lacks: it is a Mac's, or not of the run that is read. */
  readonly unread?: true;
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
/** Reads a red job, then runs its run's failed jobs again; GitHub refuses that while one still waits. */
const readAndRerun = (repo: string, { databaseId, status }: Run, { html_url }: Job): string =>
  `read ${html_url}, then ${status === "completed" ? "" : `gh run cancel ${databaseId} -R ${repo} and `}gh run rerun ${databaseId} --failed -R ${repo}, and verify --resume once it has ended`;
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
      const replaced =
        ran.job.conclusion === "cancelled"
          ? `a later run of the commit cancels the one before it (${WORKFLOW}'s concurrency), and where that was the reason --dropped is the answer; else `
          : "";
      const todo = `${replaced}${readAndRerun(repo, ran.run, ran.job)}`;
      return [{ name, said: `${became(ran.job)}${later}`, todo, unread: true }];
    }
    return onMac(last) ? [{ name, said: became(ran?.job ?? last), todo: null, unread: true }] : [];
  });
};
const ENDED = ["success", "failure"];
/** Why a run cannot stand in for the suite; null when every job but a Mac's ran and left its report. */
export const ciProblem = (repo: string, sha: string, facts: CiFacts): string | null => {
  const { run } = facts;
  if (run.headSha !== sha) return `it is of ${run.headSha}`;
  if (others(facts).length === 0) return "it has no jobs";
  for (const job of others(facts)) {
    if (!ENDED.includes(job.conclusion ?? ""))
      return `its job ${job.name} ended ${job.conclusion ?? "without a result"}`;
    if (reportOf(job, facts) === undefined)
      return `its job ${job.name} has no report of its last attempt: where that expired, gh run rerun ${run.databaseId} -R ${repo} makes it again`;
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
const anotherVersions = ({ name }: Job): Error =>
  new Error(`${name}'s report is another version's, and a rerun writes the same words again`);
/**
 * What a job's reports say (ci-tests.sh): the test files, and by package what no file carries. A step
 * that failed beside the tests is in no report, and nothing in one hides it.
 */
const readJob = (
  repo: string,
  run: Run,
  job: Job,
  artifact: Artifact,
): { readonly files: Report; readonly left: ReadonlyArray<LeftJob> } => {
  const repoName = NodePath.basename(repo);
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-github-"));
  try {
    const zip = NodePath.join(dir, "reports.zip");
    NodeFS.writeFileSync(zip, gh("api", `repos/${repo}/actions/artifacts/${artifact.id}/zip`));
    NodeChildProcess.execFileSync("unzip", ["-q", zip, "-d", dir], { stdio: "pipe" });
    const packages = NodeFS.readdirSync(dir)
      .filter((file) => file.endsWith(".exit"))
      .map((file) => {
        const exit = NodeFS.readFileSync(NodePath.join(dir, file), "utf8").trim();
        const label = file.slice(0, -".exit".length);
        const report = NodePath.join(dir, `${label}.json`);
        const read = readReport(report, `/home/runner/work/${repoName}/${repoName}`);
        if (read === null && NodeFS.existsSync(report)) throw anotherVersions(job);
        const { files = null, homeless = [] } = read ?? {};
        return { label, exit: exit === "" ? null : Number(exit), files, homeless };
      });
    if (packages.length === 0) throw anotherVersions(job);
    const errors = packages.flatMap(({ label, homeless }) =>
      homeless.map((error) => `(${label}) has ${homelessLine(error)}`),
    );
    // A step has a name and no words: test files that no report carries can fail in it, one more each time.
    const steps = job.steps
      .filter(({ name }) => name !== TEST_STEP)
      .flatMap(({ name, conclusion }) =>
        ["success", "skipped"].includes(conclusion ?? "")
          ? []
          : `has a step "${name}" that ${conclusion === "failure" ? "failed" : "did not end"}`,
      );
    const untold = packages.flatMap(({ label, ...its }) => {
      // ci-tests.sh fails one that ran nothing, which its exit code does not say.
      const isEmpty = its.files !== null && Object.keys(its.files).length === 0;
      const said = isEmpty ? ["reported no test file"] : unexplained(its);
      return said.map((what) => `(${label}) ${what}`);
    });
    if (
      job.conclusion !== "success" &&
      packages.every(({ exit }) => exit === 0) &&
      errors.length + steps.length + untold.length === 0
    )
      untold.push("failed, and nothing says why");
    const one = { name: job.name, todo: readAndRerun(repo, run, job) };
    return {
      files: joinReports(packages.map(({ files }) => files ?? {})),
      left: [
        ...errors.map((said) => ({ ...one, said, comparable: true as const })),
        ...[...steps, ...untold].map((said) => ({ ...one, said })),
      ],
    };
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

export type CiRead = {
  /** What fails verify beside the tests, and what became of each job on a Mac. */
  readonly left: ReadonlyArray<LeftJob>;
} & (
  | { readonly kind: "running" | "none"; readonly why: string }
  | {
      readonly kind: "run";
      readonly what: string;
      readonly files: Report;
      /** The files of a job that `left` has more of than its files' reports say. */
      readonly loose: ReadonlySet<string>;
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
    // One that only waits for a Mac's runner is read now: that can take hours, or never come.
    const going = latest(facts).filter(({ conclusion }) => conclusion === null);
    const waiting = going.filter((job) => onMac(job) && job.steps.length === 0);
    if (run.status !== "completed" && (going.length > waiting.length || linux.length === 0))
      return {
        kind: "running",
        why: `${run.url} has not ended (${run.status})`,
        left: leftJobs(repo, runs, linux),
      };
    const problem = ciProblem(repo, sha, facts);
    if (problem !== null)
      return { kind: "none", why: `${run.url} cannot be read: ${problem}`, left };
    const read = linux.flatMap((job) => {
      const artifact = reportOf(job, facts);
      return artifact === undefined ? [] : [readJob(repo, run, job, artifact)];
    });
    return {
      kind: "run",
      what: `${run.url} (attempt ${run.attempt}, ${read.length} jobs)`,
      files: joinReports(read.map(({ files }) => files)),
      loose: new Set(read.flatMap((one) => (one.left.length > 0 ? Object.keys(one.files) : []))),
      left: [...leftJobs(repo, runs, linux), ...read.flatMap((one) => one.left)],
    };
  } catch (error) {
    return { kind: "none", why: error instanceof Error ? error.message : String(error), left };
  }
};
