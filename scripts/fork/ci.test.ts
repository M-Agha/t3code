// oxlint-disable effecttsgo/node-builtin-import -- One test reads a run in a throwaway repo, with a stand-in for gh.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

import { ciProblem, leftJobs, type CiFacts } from "./ci.ts";
import { joinRuns, macUnits } from "./suite.ts";
import { fakeGitHub, forkRepo, type FakeJob, type ForkRepo } from "./testing.ts";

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
  run_attempt: 1,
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
  jobs: [job("Server 1"), job("Packages")],
  artifacts: {
    artifacts: [artifact("reports-server-1"), artifact("reports-packages-all")],
  },
};

describe("whether GitHub's run can stand in for the suite", () => {
  it("takes a whole run, green or red", () => {
    expect(ciProblem("me/fork", "abc", whole)).toBeNull();
    expect(
      ciProblem("me/fork", "abc", {
        ...whole,
        run: run({ conclusion: "failure" }),
        jobs: [job("Server 1", { conclusion: "failure" })],
      }),
    ).toBeNull();
  });
  it.each([
    ["another commit's", { run: run({ headSha: "abd" }) }, "is of abd"],
    [
      "a cancelled run, whose jobs say so",
      { jobs: [job("Server 1", { conclusion: "cancelled" })] },
      "its job Server 1 ended cancelled",
    ],
    ["a run with no job", { jobs: [] }, "has no jobs"],
    ["a run whose last attempt has none", { run: run({ attempt: 2 }) }, "has no jobs"],
    [
      "a run of a Mac's job alone",
      { jobs: [job("Mac service", { labels: ["macos-26"] })] },
      "has no jobs",
    ],
    [
      "a job that never ran",
      { jobs: [job("Server 1", { conclusion: "skipped" })] },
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
      "its job Server 1 has no report of its last attempt: where that expired, gh run rerun 7 -R me/fork makes it again",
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
    expect(ciProblem("me/fork", "abc", { ...whole, ...more })).toContain(why);
  });
});

const linux = { name: "Server 1", files: { "a.test.ts": { adds: "passed" } } };
/** What readCi says of HEAD, with the stand-in for gh that `env` finds. */
const readWith = ({ dir, git }: ForkRepo, env: Readonly<Record<string, string>>) => {
  const ci = NodeURL.pathToFileURL(NodePath.join(dir, "scripts/fork/ci.ts")).href;
  const script = `import { readCi } from ${JSON.stringify(ci)};
    console.log(JSON.stringify(readCi(process.argv[1])));`;
  return JSON.parse(
    NodeChildProcess.execFileSync(
      process.execPath,
      ["--input-type=module", "-e", script, git("rev-parse", "HEAD")],
      { cwd: dir, encoding: "utf8", env: { ...process.env, ...env } },
    ),
  );
};
describe("a run that still goes on", () => {
  it("is waited for while one job has no result and the rest are green", () => {
    forkRepo((repo) => {
      const reads = (...more: FakeJob[]) =>
        readWith(
          repo,
          fakeGitHub(repo, [linux, ...more], { status: "in_progress", conclusion: "" }),
        );
      const going = { name: "Server 2", files: null, conclusion: null, waits: true } as const;
      // Read as no run at all, it would have the whole suite run here.
      expect(reads(going)).toEqual({
        kind: "running",
        why: "https://github.com/someone/fork/actions/runs/7 has not ended (in_progress)",
        left: [],
      });
      // A Mac's that is red already is said at once; Linux's are read once none of them goes on.
      const waits = { ...going, name: "Mac service", runner: "macos-26" };
      const red = { name: "Server 3", files: { "c.test.ts": "it does not load" } };
      const redMac = { name: "Mac 2", files: null, conclusion: "failure", runner: "macos-26" };
      expect(reads(going, red, redMac)).toMatchObject({
        kind: "running",
        left: [{ name: "Mac 2", said: "failed" }],
      });
      // The control: a red one is read once a Mac's job is all the run waits for, and has no runner.
      expect(reads(red, waits)).toMatchObject({
        kind: "run",
        files: { "c.test.ts": { errors: ["it does not load"] } },
        left: [{ name: "Mac service", said: "still waits for a runner", todo: null }],
      });
      expect(reads({ ...red, files: null, conclusion: "failure" }, waits)).toMatchObject({
        kind: "none",
        why: expect.stringMatching(/its job Server 3 has no report .* rerun 7 -R someone\/fork /),
        left: [{ name: "Server 3", said: "failed" }, { name: "Mac service" }],
      });
      const runs = { name: "Mac service", files: null, conclusion: null, runner: "macos-26" };
      expect(reads(runs).kind).toBe("running");
    });
  });
  it("does not hide a red job of an older run, however many newer ones the commit has", () => {
    forkRepo((repo) => {
      const mac = { name: "Mac 2", files: null, runner: "macos-26" };
      fakeGitHub(repo, [linux, { ...mac, conclusion: "failure" }]);
      const unrun = { ...mac, conclusion: "cancelled", waits: true } as const;
      // gh lists 20 runs unless told.
      const newer = Array.from({ length: 21 }, (_, at) => 8 + at);
      const envs = newer.map((databaseId) => fakeGitHub(repo, [linux, unrun], { databaseId }));
      expect(readWith(repo, envs[0] ?? {}).left).toMatchObject([
        {
          name: "Mac 2",
          said: "failed, and a later one never ran (cancelled, no runner took it)",
          todo: expect.stringContaining("gh run rerun 7 "),
        },
      ]);
    });
  });
  it("says that its jobs cannot be told when their list is cut short", () => {
    forkRepo((repo) => {
      const env = fakeGitHub(repo, [linux]);
      expect(readWith(repo, env)).toMatchObject({ kind: "run", left: [] });
      const list = NodePath.join(repo.dir, "../github/7/jobs");
      const whole = NodeFS.readFileSync(list, "utf8");
      NodeFS.writeFileSync(list, whole.replace('"total_count":1', '"total_count":101'));
      expect(readWith(repo, env)).toMatchObject({
        kind: "none",
        why: "only 1 of the 101 jobs of https://github.com/someone/fork/actions/runs/7 were read",
        left: [{ name: "jobs", said: "cannot be told" }],
      });
    });
  });
});

describe("GitHub's jobs that no report is read of", () => {
  /** How a job can stand: a letter for each. As run 52575102192 had it, one that never ran has no step. */
  const STANDS = {
    P: { conclusion: "success", said: "passed" },
    F: { conclusion: "failure", said: "failed" },
    C: { conclusion: "cancelled", said: "ended cancelled" },
    N: { conclusion: "cancelled", steps: [], said: "never ran (cancelled, no runner took it)" },
    W: { conclusion: null, steps: [], said: "still waits for a runner" },
    R: { conclusion: null, said: "still runs" },
  } as const;
  const LETTERS = ["P", "F", "C", "N", "W", "R"] as const;
  const sequences = LETTERS.flatMap((a) => [
    [a],
    ...LETTERS.flatMap((b) => [[a, b], ...LETTERS.map((c) => [a, b, c])]),
  ]);
  /** The jobs of one name in time order, each in a run of its own, or in an attempt of one run. */
  const inRuns = (letters: (typeof LETTERS)[number][], more: object, isOneRun: boolean) => {
    const jobs = letters.map((letter, index) =>
      job("Mac service", {
        html_url: `job ${index}`,
        started_at: `2026-12-29T0${index}:50:00Z`,
        run_attempt: isOneRun ? index + 1 : 1,
        ...STANDS[letter],
        ...more,
      }),
    );
    // GitHub lists the newest first.
    return isOneRun
      ? [{ run: run({ attempt: jobs.length }), jobs }]
      : jobs.map((one, index) => ({ run: run({ databaseId: index }), jobs: [one] })).toReversed();
  };
  it("are red from one that ran and did not pass until a later one passes", () => {
    const wrong: string[] = [];
    for (const letters of sequences)
      for (const isOneRun of [true, false]) {
        const word = letters.join("");
        const isRed = /[FC][^P]*$/.test(word);
        // The last that ran: what came after it says nothing.
        const at = word.search(/[PFC][^PFC]*$/);
        const last = STANDS[letters.at(-1) ?? "P"].said;
        const said = at < 0 ? last : STANDS[letters[at] ?? "P"].said;
        const later = isRed && at < letters.length - 1 ? `, and a later one ${last}` : "";
        const rerun = `gh run rerun ${isOneRun ? 7 : at} --failed -R me/fork`;
        const replaced =
          "a later run of the commit cancels the one before it (fork-tests.yml's concurrency), and where that was the reason --dropped is the answer; else ";
        const want = {
          name: "Mac service",
          said: `${said}${later}`,
          todo: isRed
            ? `${letters[at] === "C" ? replaced : ""}read job ${at}, then ${rerun}, and verify --resume once it has ended`
            : null,
          unread: true,
        };
        const mac = leftJobs("me/fork", inRuns(letters, { labels: ["macos-26"] }, isOneRun), []);
        // A Linux job is read, or its tests run here: only a red one is named.
        const linux = leftJobs("me/fork", inRuns(letters, {}, isOneRun), []);
        for (const [who, got, meant] of [
          ["mac", mac, [want]],
          ["linux", linux, isRed ? [want] : []],
        ] as const)
          if (JSON.stringify(got) !== JSON.stringify(meant))
            wrong.push(`${who} ${word}: ${JSON.stringify(got)}, not ${JSON.stringify(meant)}`);
      }
    expect(sequences).toHaveLength(6 + 36 + 216);
    expect(wrong.slice(0, 5)).toEqual([]);
  });
  it("leave out one whose report is read, by the attempt that ran it last", () => {
    const failed = job("Server 1", { conclusion: "failure" });
    const again = { ...failed, id: 2, run_attempt: 2 };
    const runs = [{ run: run({ attempt: 2 }), jobs: [again, failed] }];
    expect(leftJobs("me/fork", runs, [again])).toEqual([]);
    expect(leftJobs("me/fork", runs, [failed])).toHaveLength(1);
  });
  it("are run again only once a run that goes on is cancelled", () => {
    const mac = { labels: ["macos-26"], conclusion: "failure" };
    const waits = job("Mac 1", { ...mac, conclusion: null, steps: [] });
    const going = { run: run({ status: "in_progress" }), jobs: [job("Mac 0", mac), waits] };
    expect(leftJobs("me/fork", [going], []).map(({ todo }) => todo)).toEqual([
      expect.stringContaining(
        "then gh run cancel 7 -R me/fork and gh run rerun 7 --failed -R me/fork, and",
      ),
      null,
    ]);
  });
  it("hold no run up: it stands in for the suite with none of them read", () => {
    const mac = job("Mac service", { labels: ["macos-26"], conclusion: "failure" });
    expect(ciProblem("me/fork", "abc", { ...whole, jobs: [...whole.jobs, mac] })).toBeNull();
  });
});

describe("what GitHub leaves to the Mac", () => {
  const none = { passed: [], skipped: [], unrun: [], failed: [], errors: [] };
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
    // The server's shard and the files no package runs go one file at a time, so each takes one slot;
    // web keeps to its four pages.
    expect(units.map(({ pkg, args, slots }) => ({ pkg, args, slots }))).toEqual([
      { pkg: "a", args: ["/repo/a/mac.test.ts"], slots: 4 },
      { pkg: "b", args: ["/repo/b/new.test.ts"], slots: 4 },
      { pkg: "t3", args: ["--shard=1/1", "/repo/t3/s.ts"], slots: 1 },
      { pkg: "@t3tools/web", args: ["--maxWorkers=4", "/repo/web/w.ts"], slots: 4 },
      { pkg: null, args: ["--shard=1/1", "--maxWorkers=1", "/repo/stray.test.ts"], slots: 1 },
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
      unrun: [],
      failed: [...failed, { test: "w", message: "n" }],
      errors: [],
      // Once each, though `z` passed in one run and failed in the other.
      ran: ["x", "z", "y", "w"],
    });
    expect(
      joinRuns({ ...none, errors: ["one", "two"] }, { ...none, errors: ["two", "three"] }).errors,
    ).toEqual(["one", "two", "three"]);
    // What a broken hook keeps from running in one ran where the other ran it, and its author's skip stays one.
    const kept = joinRuns(
      { ...none, passed: ["x"], unrun: ["y", "z", "v"] },
      { ...none, passed: ["y"], skipped: ["x", "z"] },
    );
    expect(kept).toMatchObject({ skipped: ["z"], unrun: ["v"], ran: ["x", "y"] });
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
