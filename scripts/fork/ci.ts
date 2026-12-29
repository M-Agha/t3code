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
/** The workflow's step that runs the tests: its reports and its log say why it failed. */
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
export interface CiFacts {
  readonly run: Run;
  readonly jobs: { readonly total_count: number; readonly jobs: ReadonlyArray<Job> };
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
const others = ({ jobs }: CiFacts): Job[] => jobs.jobs.filter((job) => !onMac(job));
export interface MacJob {
  /** What became of it, to print. */
  readonly said: string;
  /** What to do, when its steps ran and did not end in success: a clean Mac saw what this one does not. */
  readonly todo: string | null;
}
export const macJobs = (facts: CiFacts, rerun: string): MacJob[] =>
  facts.jobs.jobs.filter(onMac).map(({ name, conclusion, steps, html_url }) => {
    if (conclusion === "success") return { said: `${name} passed`, todo: null };
    if (conclusion === null) return { said: `${name} still waits for a runner`, todo: null };
    if (steps.length === 0)
      return { said: `${name} never ran (${conclusion}, no runner took it)`, todo: null };
    const ended = conclusion === "failure" ? "failed" : `ended ${conclusion}`;
    return { said: `${name} ${ended}`, todo: `read ${html_url}, then ${rerun}` };
  });
const ENDED = ["success", "failure"];
/** Why a run cannot stand in for the suite; null when every job but a Mac's ran and left its report. */
export const ciProblem = (sha: string, facts: CiFacts): string | null => {
  const { run, jobs } = facts;
  if (run.headSha !== sha) return `it is of ${run.headSha}`;
  if (others(facts).length === 0) return "it has no jobs";
  if (jobs.jobs.length !== jobs.total_count)
    return `only ${jobs.jobs.length} of its ${jobs.total_count} jobs were read`;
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
/** A job's test log by package folder (its `##[group]`), and whole; the workflow escapes what is not ASCII. */
const testLog = (repo: string, job: Job): ((label: string) => string) => {
  const text = gh("run", "view", "--job", String(job.id), "--log", "-R", repo)
    .toString()
    .split("\n")
    .flatMap((line) => {
      const [, step = "", said = ""] = /^[^\t]*\t([^\t]*)\t\S+ ?(.*)$/.exec(line) ?? [];
      return step === TEST_STEP ? [said] : [];
    })
    .join("\n")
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

export type CiRead =
  | { readonly kind: "running"; readonly why: string }
  | {
      readonly kind: "none";
      readonly why: string;
      /** The Mac jobs of a run that is there and cannot be read for another reason. */
      readonly mac: ReadonlyArray<MacJob>;
    }
  | {
      readonly kind: "run";
      readonly what: string;
      readonly url: string;
      /** The command that runs its failed jobs again. */
      readonly rerun: string;
      /** Its Mac jobs, which are not among `jobs`. */
      readonly mac: ReadonlyArray<MacJob>;
      readonly jobs: Readonly<Record<string, UnitRun>>;
    };
/** GitHub's newest run of the fork's tests for exactly this commit that ended, or why there is none to read. */
export const readCi = (sha: string): CiRead => {
  const repo = /github\.com[:/](.+?)(?:\.git)?$/.exec(git("remote", "get-url", "origin"))?.[1];
  if (repo === undefined) return { kind: "none", why: "origin is not on GitHub", mac: [] };
  try {
    const runs: ReadonlyArray<Run> = JSON.parse(
      gh(
        "run",
        "list",
        "-R",
        repo,
        "--workflow",
        WORKFLOW,
        "--commit",
        sha,
        "--json",
        "databaseId,attempt,url,headSha,status,conclusion",
      ).toString(),
    );
    // A second push of the commit starts a second run: until that one ends, the first still answers.
    const run = runs.find(({ conclusion }) => ENDED.includes(conclusion)) ?? runs[0];
    if (run === undefined)
      return {
        kind: "none",
        why: `GitHub has no ${WORKFLOW} run of ${sha} (a push of it to a branch of its own starts one)`,
        mac: [],
      };
    const of = `repos/${repo}/actions/runs/${run.databaseId}`;
    const facts: CiFacts = {
      run,
      jobs: JSON.parse(gh("api", `${of}/jobs?per_page=100`).toString()),
      artifacts: JSON.parse(gh("api", `${of}/artifacts?per_page=100`).toString()),
    };
    const rerun = `gh run rerun ${run.databaseId} --failed -R ${repo}`;
    // One that only waits for a Mac's runner is read now. A failed job's log can be read only once the
    // whole run has ended, which can take hours when no runner comes.
    const left = facts.jobs.jobs.filter(({ conclusion }) => conclusion === null);
    const waiting = left.filter((job) => onMac(job) && job.steps.length === 0);
    const red = others(facts).filter(
      ({ conclusion }) => conclusion !== null && conclusion !== "success",
    );
    const isStuck = red.length > 0 && waiting.length > 0 && left.length === waiting.length;
    if (
      run.status !== "completed" &&
      (left.length > waiting.length || red.length > 0 || others(facts).length === 0)
    ) {
      const names = (jobs: ReadonlyArray<Job>) => jobs.map(({ name }) => name).join(", ");
      const stuck = `: ${names(red)} did not pass, and all that is left waits for a runner (${names(waiting)}). GitHub gives a job's log once the run has ended: to read it now, gh run cancel ${run.databaseId} -R ${repo}`;
      return {
        kind: "running",
        why: `${run.url} has not ended (${run.status})${isStuck ? stuck : ""}`,
      };
    }
    const problem = ciProblem(sha, facts);
    if (problem !== null)
      return {
        kind: "none",
        why: `${run.url} cannot be read: ${problem}`,
        mac: macJobs(facts, rerun),
      };
    const jobs = others(facts).flatMap((job) => {
      const artifact = reportOf(job, facts);
      return artifact === undefined
        ? []
        : [[`GitHub's ${job.name}`, jobRun(repo, job, artifact)] as const];
    });
    return {
      kind: "run",
      what: `${run.url} (attempt ${run.attempt}, ${jobs.length} jobs)`,
      url: run.url,
      mac: macJobs(facts, rerun),
      rerun,
      jobs: Object.fromEntries(jobs),
    };
  } catch (error) {
    return { kind: "none", why: error instanceof Error ? error.message : String(error), mac: [] };
  }
};
