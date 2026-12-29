import { describe, expect, it } from "vite-plus/test";

import { ciProblem, type CiFacts } from "./ci.ts";
import { fill, macUnits } from "./suite.ts";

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
  conclusion: "success",
  started_at: "2026-12-29T02:50:00Z",
  completed_at: "2026-12-29T02:59:00Z",
  steps: [],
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
    ["a cancelled run", { run: run({ conclusion: "cancelled" }) }, "ended cancelled"],
    ["a timed-out run", { run: run({ conclusion: "timed_out" }) }, "ended timed_out"],
    ["a run with no job", { jobs: { total_count: 0, jobs: [] } }, "has no jobs"],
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
  ])("refuses %s", (_, more, why) => {
    expect(ciProblem("abc", { ...whole, ...more })).toContain(why);
  });
});

describe("what GitHub leaves to the Mac", () => {
  const none = { passed: [], skipped: [], failed: [], error: null };
  it("is each file it skipped a test of, or never reported, by package", () => {
    const units = macUnits(
      {
        "a/ran.test.ts": { ...none, passed: ["x"] },
        "a/mac.test.ts": { ...none, passed: ["x"], skipped: ["y"] },
      },
      ["a/ran.test.ts", "a/mac.test.ts", "b/new.test.ts", "stray.test.ts"],
      (file) => (file.includes("/") ? file.slice(0, 1) : null),
      "/repo",
    );
    expect(units.map(({ pkg, args }) => ({ pkg, args }))).toEqual([
      { pkg: "a", args: ["/repo/a/mac.test.ts"] },
      { pkg: "b", args: ["/repo/b/new.test.ts"] },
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
    expect(fill(there, here)).toEqual({
      passed: ["x", "y", "z"],
      skipped: ["todo"],
      failed: [...failed, { test: "w", message: "n" }],
      error: null,
    });
    expect(fill({ ...none, error: "threw" }, here).error).toBe("threw");
  });
});
