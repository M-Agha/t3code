// oxlint-disable effecttsgo/node-builtin-import -- One test reads a run in a throwaway repo, with a stand-in for gh.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

import { ciProblem, macJobs, type CiFacts } from "./ci.ts";
import { joinRuns, macUnits } from "./suite.ts";
import { fakeGitHub, forkRepo, type FakeJob } from "./testing.ts";

const run = (more: object = {}) => ({
  databaseId: 7,
  attempt: 1,
  url: "u",
  headSha: "abc",
  status: "completed",
  conclusion: "success",
  ...more,
});
const job = (name: string, more: object = {}) => ({
  id: 1,
  name,
  html_url: "https://github.com/someone/fork/actions/runs/7/job/1",
  conclusion: "success",
  started_at: "2026-12-29T02:50:00Z",
  completed_at: "2026-12-29T02:59:00Z",
  labels: ["ubuntu-24.04"],
  steps: [{ name: "Test", conclusion: "success" }],
  ...more,
});
const artifact = (name: string, more: object = {}) => ({
  id: 1,
  name,
  expired: false,
  created_at: "2026-12-29T02:58:00Z",
  ...more,
});
const whole: CiFacts = {
  run: run(),
  jobs: { total_count: 2, jobs: [job("Server 1"), job("Packages")] },
  artifacts: {
    artifacts: [artifact("reports-server-1"), artifact("reports-packages-all")],
  },
};

describe("whether GitHub's run can stand in for the suite", () => {
  it("takes a whole run, green or red", () => {
    expect(ciProblem("abc", whole)).toBeNull();
    expect(
      ciProblem("abc", {
        ...whole,
        run: run({ conclusion: "failure" }),
        jobs: { total_count: 1, jobs: [job("Server 1", { conclusion: "failure" })] },
      }),
    ).toBeNull();
  });
  it.each([
    ["another commit's", { run: run({ headSha: "abd" }) }, "is of abd"],
    [
      "a cancelled run, whose jobs say so",
      { jobs: { total_count: 1, jobs: [job("Server 1", { conclusion: "cancelled" })] } },
      "its job Server 1 ended cancelled",
    ],
    ["a run with no job", { jobs: { total_count: 0, jobs: [] } }, "has no jobs"],
    [
      "a run of a Mac's job alone",
      { jobs: { total_count: 1, jobs: [job("Mac service", { labels: ["macos-26"] })] } },
      "has no jobs",
    ],
    [
      "a list cut short",
      { jobs: { total_count: 101, jobs: whole.jobs.jobs } },
      "2 of its 101 jobs were read",
    ],
    [
      "a job that never ran",
      { jobs: { total_count: 1, jobs: [job("Server 1", { conclusion: "skipped" })] } },
      "its job Server 1 ended skipped",
    ],
    [
      "a job without a report",
      { artifacts: { artifacts: [artifact("reports-server-1")] } },
      "its job Packages has no report",
    ],
    [
      "an expired report",
      {
        artifacts: {
          artifacts: [
            artifact("reports-server-1", { expired: true }),
            artifact("reports-packages-all"),
          ],
        },
      },
      "its job Server 1 has no report",
    ],
    [
      "a report an earlier attempt of the job left",
      {
        artifacts: {
          artifacts: [
            artifact("reports-server-1", { created_at: "2026-12-29T01:00:00Z" }),
            artifact("reports-packages-all"),
          ],
        },
      },
      "its job Server 1 has no report",
    ],
    [
      "a report made once the job had ended",
      {
        artifacts: {
          artifacts: [
            artifact("reports-server-1", { created_at: "2026-12-29T03:10:00Z" }),
            artifact("reports-packages-all"),
          ],
        },
      },
      "its job Server 1 has no report",
    ],
  ])("refuses %s", (_, more, why) => {
    expect(ciProblem("abc", { ...whole, ...more })).toContain(why);
  });
});

describe("a run that still goes on", () => {
  it("is waited for while one job has no result and the rest are green", () => {
    forkRepo((repo) => {
      const ci = NodeURL.pathToFileURL(NodePath.join(repo.dir, "scripts/fork/ci.ts")).href;
      const script = `import { readCi } from ${JSON.stringify(ci)};
        console.log(JSON.stringify(readCi(process.argv[1])));`;
      const reads = (...more: FakeJob[]) => {
        const jobs = [{ name: "Server 1", files: { "a.test.ts": { adds: "passed" } } }, ...more];
        const env = fakeGitHub(repo, jobs, { status: "in_progress", conclusion: "" });
        return JSON.parse(
          NodeChildProcess.execFileSync(
            process.execPath,
            ["--input-type=module", "-e", script, repo.git("rev-parse", "HEAD")],
            { cwd: repo.dir, encoding: "utf8", env: { ...process.env, ...env } },
          ),
        );
      };
      const going = { name: "Server 2", files: null, conclusion: null, waits: true } as const;
      // Read as no run at all, it would have the whole suite run here.
      expect(reads(going)).toEqual({
        kind: "running",
        why: "https://github.com/someone/fork/actions/runs/7 has not ended (in_progress)",
      });
      // Nor is a red one's log worth ending the run for, while another still runs.
      const waits = { ...going, name: "Mac service", runner: "macos-26" };
      const red = { name: "Server 3", files: null, conclusion: "failure" };
      expect(reads(going, red, waits).why).toMatch(/has not ended \(in_progress\)$/);
      expect(reads(red, waits).why).toContain("gh run cancel 7");
      // The control: the same run can be read once a Mac's job is all it waits for, and has no runner.
      expect(reads(waits)).toMatchObject({
        kind: "run",
        mac: [{ said: "Mac service still waits for a runner", todo: null }],
      });
      const runs = { name: "Mac service", files: null, conclusion: null, runner: "macos-26" };
      expect(reads(runs).kind).toBe("running");
    });
  });
});

describe("GitHub's jobs on a Mac", () => {
  const steps = [{ name: "Test", conclusion: "failure" }];
  it.each([
    ["passed", {}, "passed", false],
    ["failed", { conclusion: "failure", steps }, "failed", true],
    ["was stopped", { conclusion: "cancelled", steps }, "ended cancelled", true],
    // As run 52575102192 had it, after three attempts.
    [
      "never ran",
      { conclusion: "cancelled", steps: [] },
      "never ran (cancelled, no runner took it)",
      false,
    ],
    [
      "still waits",
      { conclusion: null, completed_at: null, steps: [] },
      "still waits for a runner",
      false,
    ],
  ])(
    "refuse no run, and are to read when they ran and are red: one that %s",
    (_, more, says, isRed) => {
      const mac = job("Mac service", { labels: ["macos-26"], ...more });
      const facts = { ...whole, jobs: { total_count: 3, jobs: [...whole.jobs.jobs, mac] } };
      // None has a report here: one that is read would be refused for it.
      expect(ciProblem("abc", facts)).toBeNull();
      const todo = `read ${mac.html_url}, then rerun it`;
      expect(macJobs(facts, "rerun it")).toEqual([
        { said: `Mac service ${says}`, todo: isRed ? todo : null },
      ]);
    },
  );
});

describe("what GitHub leaves to the Mac", () => {
  const none = { passed: [], skipped: [], failed: [], error: null };
  it("is each file it skipped a test of, or never reported, by package", () => {
    const units = macUnits(
      {
        "a/ran.test.ts": { ...none, passed: ["x"] },
        "a/mac.test.ts": { ...none, passed: ["x"], skipped: ["y"] },
      },
      ["a/ran.test.ts", "a/mac.test.ts", "b/new.test.ts", "stray.test.ts", "t3/s.ts", "web/w.ts"],
      (file) =>
        file.startsWith("web/") ? "@t3tools/web" : file.includes("/") ? file.split("/")[0]! : null,
      "/repo",
    );
    // The server's shard runs one file at a time, so it takes one slot; web keeps to its four pages.
    expect(units.map(({ pkg, args, slots }) => ({ pkg, args, slots }))).toEqual([
      { pkg: "a", args: ["/repo/a/mac.test.ts"], slots: 4 },
      { pkg: "b", args: ["/repo/b/new.test.ts"], slots: 4 },
      { pkg: "t3", args: ["--shard=1/1", "/repo/t3/s.ts"], slots: 1 },
      { pkg: "@t3tools/web", args: ["--maxWorkers=4", "/repo/web/w.ts"], slots: 4 },
    ]);
  });
  it("answers for the tests GitHub skipped, and clears no failure GitHub saw", () => {
    const failed = [{ test: "z", message: "m" }];
    const there = { ...none, passed: ["x"], skipped: ["y", "w", "todo"], failed };
    const here = {
      ...none,
      passed: ["x", "y", "z"],
      skipped: ["todo"],
      failed: [{ test: "w", message: "n" }],
    };
    expect(joinRuns(there, here)).toEqual({
      passed: ["x", "y", "z"],
      skipped: ["todo"],
      failed: [...failed, { test: "w", message: "n" }],
      error: null,
    });
    expect(joinRuns({ ...none, error: "threw" }, here).error).toBe("threw");
    expect(joinRuns(there, { ...none, error: "threw here" }).error).toBe("threw here");
    expect(joinRuns({ ...none, error: "threw" }, { ...none, error: "again" }).error).toBe(
      "threw; again",
    );
    // Two runs that fail on different tests, or on one for two reasons, keep each.
    expect(
      joinRuns(there, {
        ...none,
        failed: [
          { test: "z", message: "m" },
          { test: "z", message: "o" },
        ],
      }).failed,
    ).toEqual([
      { test: "z", message: "m" },
      { test: "z", message: "o" },
    ]);
    // Three tests of one name stay three: a table that lost a row has two.
    expect(
      joinRuns({ ...none, passed: ["r", "r", "r"] }, { ...none, passed: ["r"] }).passed,
    ).toEqual(["r", "r", "r"]);
  });
});
