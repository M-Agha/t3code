// oxlint-disable effecttsgo/node-builtin-import -- The tests read and write saved runs on disk, as the script under test does.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  freshProgress,
  inSlots,
  macUnits,
  nodeEnv,
  readReport,
  sameWords,
  requireVp,
  savedProgress,
  saveProgress,
  sortFailures,
  suiteUnits,
  suiteWidth,
  unreadRuns,
  type FileRun,
} from "./suite.ts";

describe("Vitest's report", () => {
  // `vp run --filter @t3tools/tailscale test --reporter=json` with zz-probe (failing, passing,
  // skipped, todo) and zz-broken (throws on import) added, kept to the fields read.
  const root = "/home/dev/t3code";
  const at = (name: string) => `${root}/packages/tailscale/src/${name}.test.ts`;
  const report = JSON.stringify({
    testResults: [
      {
        name: at("zz-probe"),
        status: "failed",
        message: "",
        assertionResults: [
          {
            ancestorTitles: ["probe group"],
            status: "failed",
            title: "fails on purpose",
            failureMessages: [`Error: no ${root}/a.txt\n    at x`],
          },
          { ancestorTitles: ["probe group"], status: "passed", title: "passes" },
          { ancestorTitles: ["probe group"], status: "skipped", title: "is skipped" },
          { ancestorTitles: ["probe group"], status: "todo", title: "is todo" },
        ],
      },
      { name: at("zz-broken"), status: "failed", message: "boom\nline 2", assertionResults: [] },
      { name: at("zz-silent"), status: "failed", message: "", assertionResults: [] },
      {
        name: at("zz-unhandled"),
        status: "passed",
        message: "",
        assertionResults: [{ ancestorTitles: [], status: "passed", title: "passes" }],
      },
    ],
  });
  const file = (name: string) => `packages/tailscale/src/${name}.test.ts`;
  it("names each test by its end, a file that failed with none, and drops the checkout's path", () => {
    expect(readReport(report, "", root)).toEqual({
      homeless: [],
      files: {
        [file("zz-probe")]: {
          passed: ["probe group > passes"],
          skipped: ["probe group > is skipped", "probe group > is todo"],
          failed: [{ test: "probe group > fails on purpose", message: "Error: no a.txt" }],
          error: null,
        },
        [file("zz-broken")]: { passed: [], skipped: [], failed: [], error: "boom" },
        [file("zz-silent")]: {
          passed: [],
          skipped: [],
          failed: [],
          error: "failed with no failed test",
        },
        [file("zz-unhandled")]: { passed: ["passes"], skipped: [], failed: [], error: null },
      },
    });
    for (const text of ["JSON report written to x", "", "{}"])
      expect(readReport(text, "", "/")).toBeNull();
  });
  it("tells a file's own error from its tests' and one failed check of a test from another", () => {
    // Vitest 5.1.2's own messages for two soft checks, a check in a helper and a message of three lines.
    const path = `${root}/pkgs/a/x.test.ts`;
    const same = "AssertionError: expected false to be true // Object.is equality";
    const failed = (title: string, ...failureMessages: string[]) => ({
      ancestorTitles: [],
      status: "failed",
      title,
      failureMessages,
    });
    const vitest = "at file:///r/node_modules/@vitest/runner/dist/index.js:145:11";
    const text = JSON.stringify({
      testResults: [
        {
          name: path,
          status: "failed",
          message: "file hook",
          assertionResults: [
            failed("one", `${same}\n    at ${path}:5:37\n    ${vitest}`),
            failed("two", `${same}\n    at ${path}:1206:7\n    ${vitest}`),
            failed("soft", `${same}\n    at ${path}:5:37`, `Error: b\n    at ${path}:6:1`),
            failed("helper", `${same}\n    at check (${path}:2:49)\n    at ${path}:7:5`),
            failed("browser", `${same}\n    at http://localhost:1/${path}?import&browserv=1:9:3`),
            failed("long", `AssertionError: one\ntwo\nthree: expected 1 to be 2\n    ${vitest}`),
          ],
        },
      ],
    });
    const file = readReport(text, "", root)?.files["pkgs/a/x.test.ts"];
    expect(file?.error).toBe("file hook");
    const said = file?.failed.map(({ message }) => message) ?? [];
    expect(said).toEqual([
      `${same} (line 5)`,
      `${same} (line 1206)`,
      `${same} (line 5); Error: b (line 6)`,
      `${same} (line 2, 7)`,
      `${same} (line 9)`,
      "AssertionError: one … three: expected 1 to be 2",
    ]);
    expect(sameWords(said[0] ?? "", said[1] ?? "")).toBe(false);
  });
  it("finds the errors no test caught in the text output, the only place that has them", () => {
    // Vitest 5.1.2's own output for a thrown timer callback and a rejected string, stacks cut. The
    // second names no file, and each heading says what kind it was.
    const output = [
      "⎯⎯⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯⎯⎯",
      "",
      "Vitest caught 2 unhandled errors during the test run.",
      "This might cause false positive tests. Resolve unhandled errors to make sure your tests are not affected.",
      "",
      "⎯⎯⎯⎯⎯ \u001b[31mUncaught Exception\u001b[39m ⎯⎯⎯⎯⎯",
      "Error: boom one",
      " ❯ Timeout._onTimeout src/zz-unhandled.test.ts:2:77",
      "",
      `This error originated in "src/zz-unhandled.test.ts" test file. It doesn't mean the error was thrown inside the file itself, but while it was running.`,
      "",
      "⎯⎯⎯⎯ Unhandled Rejection ⎯⎯⎯⎯⎯",
      "Unknown Error: just text",
      "⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯",
      "",
    ].join("\n");
    const read = readReport(report, output, root);
    expect(read?.files[file("zz-unhandled")]?.error).toBe("outside every test: Error: boom one");
    expect(read?.homeless).toEqual(["Unknown Error: just text"]);
    // A run from the root names the file from there.
    const fromRoot = output.replace(
      '"src/zz-',
      `"${file("zz-unhandled").replace("unhandled.test.ts", "")}`,
    );
    expect(readReport(report, fromRoot, root)?.homeless).toEqual(["Unknown Error: just text"]);
  });
  it("keeps both runs of a file two Vitest projects include", () => {
    const one = (status: string) => ({
      name: `${root}/a.test.ts`,
      status,
      message: "",
      assertionResults: [{ ancestorTitles: [status], status, title: "t" }],
    });
    const read = readReport(
      JSON.stringify({ testResults: [one("failed"), one("passed")] }),
      "",
      root,
    );
    expect(read?.files["a.test.ts"]).toMatchObject({
      passed: ["passed > t"],
      failed: [{ test: "failed > t" }],
    });
  });
});

describe("what every child runs with", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("drops the T3 service's address and folder, and puts this Node and the checkout's vp first", () => {
    for (const key of ["T3CODE_PORT", "T3CODE_HOST", "T3CODE_HOME", "KEPT"]) vi.stubEnv(key, "x");
    vi.stubEnv("PATH", "/usr/bin");
    const env = nodeEnv("/checkout");
    expect(Object.keys(env).filter((key) => key.startsWith("T3CODE_"))).toEqual([]);
    expect(env.KEPT).toBe("x");
    expect(env.PATH?.split(NodePath.delimiter)).toEqual([
      NodePath.dirname(process.execPath),
      "/checkout/node_modules/.bin",
      "/usr/bin",
    ]);
  });
});

describe("what a step changed", () => {
  it("is put back when the tool ends by itself before the step does, and not once the step has", () => {
    const script = `
      import { cleanUpOnExit, undoneOnExit } from ${JSON.stringify(NodePath.join(import.meta.dirname, "suite.ts"))};
      cleanUpOnExit();
      undoneOnExit(() => console.log("put back"));
      undoneOnExit(() => console.log("had ended"))();
      process.exit(2);
    `;
    const ended = NodeChildProcess.spawnSync(
      process.execPath,
      ["--input-type=module-typescript", "-e", script],
      { encoding: "utf8" },
    );
    expect(ended).toMatchObject({ status: 2, stdout: "put back\n" });
  });
});

describe("the checkout's vp", () => {
  it("is refused with its reason when it is missing or does not start", () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new Error(`exit ${code}`);
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-vp-"));
    const refused = (script: string | null) => {
      const vp = NodePath.join(dir, "node_modules/.bin/vp");
      NodeFS.mkdirSync(NodePath.dirname(vp), { recursive: true });
      if (script !== null) NodeFS.writeFileSync(vp, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
      expect(() => requireVp(dir)).toThrow("exit 2");
      return error.mock.lastCall?.[0];
    };
    try {
      expect(refused(null)).toContain("ENOENT");
      expect(refused("echo 'no Node 26 here' >&2; exit 3")).toContain("(no Node 26 here)");
      expect(refused("exit 3")).toContain("(exit 3)");
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
      exit.mockRestore();
      error.mockRestore();
    }
  });
});

describe("whose failure it is", () => {
  const run = (more: Partial<FileRun>): FileRun => ({
    passed: [],
    skipped: [],
    failed: [],
    error: null,
    ...more,
  });
  const failed = (...tests: string[]) => tests.map((test) => ({ test, message: "m" }));
  const none = { fresh: [], upstream: [], unsteady: [], otherwise: [], onlyGitHub: [] };
  const sort = (
    first: FileRun,
    again: FileRun | null,
    there: FileRun | null,
    github: FileRun | null = null,
  ) => {
    const sorted = sortFailures(
      [{ pkg: "a", file: "f", run: first }],
      { "a: f": again },
      there === null ? {} : { "a: f": there },
      github === null ? {} : { f: github },
    );
    return {
      fresh: sorted.fresh.map(({ test }) => test),
      upstream: sorted.upstream.map(({ test }) => test),
      unsteady: sorted.unsteady.map(({ test }) => test),
      otherwise: sorted.otherwise.map(({ test }) => test),
      onlyGitHub: sorted.onlyGitHub.map(({ test, message }) => `${test}: ${message}`),
    };
  };
  it("sorts each test of a file by itself", () => {
    expect(
      sort(
        run({ failed: failed("new", "theirs", "crowded") }),
        run({ passed: ["crowded"], failed: failed("new", "theirs") }),
        run({ passed: ["new"], failed: failed("theirs") }),
      ),
    ).toEqual({ ...none, fresh: ["new"], upstream: ["theirs"], unsteady: ["crowded"] });
  });
  it("calls a failure new without the evidence for anything kinder", () => {
    const first = run({ failed: failed("t") });
    // No report alone; skipped alone; no such test or file at the target.
    expect(sort(first, null, null).fresh).toEqual(["t"]);
    expect(sort(first, run({ skipped: ["t"] }), null).fresh).toEqual(["t"]);
    expect(sort(first, run({ failed: failed("t") }), run({ failed: failed("u") })).fresh).toEqual([
      "t",
    ]);
    // Two tests of one name, one of which still fails.
    expect(sort(first, run({ passed: ["t"], failed: failed("t") }), null).fresh).toEqual(["t"]);
    // It passed among the others and fails alone.
    expect(sort(first, run({ passed: ["t"], failed: failed("u") }), null)).toEqual({
      ...none,
      fresh: ["u"],
      unsteady: ["t"],
    });
  });
  it("takes a failure for upstream's own only when the target says the same of it", () => {
    const says = (message: string) => run({ failed: [{ test: "t", message }] });
    const at =
      "Error: no /private/var/folders/x1/T/a-8f/db on 127.0.0.1:54321 after 5012ms, run 0b1e6d2a-4c1f-4e8e-9a35-5f0c2f1d7e60";
    const there =
      "Error: no /tmp/b-31/db on 127.0.0.1:61002 after 4980 ms, run 7d9f3c10-88aa-4b0e-b1c2-0a6e5d4c3b2a";
    expect(sort(says(at), says(at), says(there)).upstream).toEqual(["t"]);
    for (const [here, other] of [
      ["the fork broke it", "electron is not installed"],
      ["expected 3 to be 4", "expected 5 to be 4"],
    ] as const) {
      const sorted = sort(says(here), says(here), says(other));
      expect(sorted).toEqual({ ...none, otherwise: ["t"] });
    }
  });
  it("sorts every message of a test, so that upstream's own hides none the fork made", () => {
    const says = (...messages: string[]) =>
      run({ failed: messages.map((message) => ({ test: "t", message })) });
    const [broke, display] = [says("the fork broke it"), says("no display after 12 ms")];
    // In the suite and alone; alone and in the suite; both in the suite, of two runs of the file.
    for (const [first, again] of [
      [broke, display],
      [display, broke],
      [says("no display after 9 ms", "the fork broke it"), display],
    ] as const)
      expect(sort(first, again, display)).toEqual({ ...none, upstream: ["t"], otherwise: ["t"] });
    expect(sort(run({ error: "boom" }), run({ error: "loose" }), run({ error: "loose" }))).toEqual({
      ...none,
      upstream: [null],
      otherwise: [null],
    });
  });
  it("lays nothing on upstream by a name two tests share, as it does not say which of them failed", () => {
    const [one, two] = [run({ failed: failed("t") }), run({ failed: failed("t", "t") })];
    const half = run({ passed: ["t"], failed: failed("t") });
    expect(sort(one, one, one)).toEqual({ ...none, upstream: ["t"] });
    for (const [here, there] of [
      [two, half],
      [half, half],
      [half, one],
      [one, half],
      [one, run({ skipped: ["t"], failed: failed("t") })],
    ] as const)
      expect(sort(here, here, there)).toEqual({ ...none, otherwise: ["t"] });
  });
  it("leaves to GitHub what only it said, of a test that passes here or that nothing here runs", () => {
    const linux = run({ failed: [{ test: "t", message: "on Linux" }] });
    const both = run({ failed: [...linux.failed, { test: "t", message: "crowded" }] });
    const passes = run({ passed: ["t"] });
    expect(sort(both, passes, null, linux)).toEqual({
      ...none,
      onlyGitHub: ["t: on Linux"],
      unsteady: ["t"],
    });
    const skips = run({ passed: ["u"], skipped: ["t"] });
    expect(sort(linux, skips, skips, linux)).toEqual({ ...none, onlyGitHub: ["t: on Linux"] });
    // The target runs it here, so a skip at HEAD is no proof; nor is one of a failure GitHub never saw.
    expect(sort(linux, skips, passes, linux).fresh).toEqual(["t"]);
    expect(sort(both, skips, skips, linux)).toEqual({
      ...none,
      onlyGitHub: ["t: on Linux"],
      fresh: ["t"],
    });
  });
  it("compares a file that failed outside every test by its message", () => {
    const broken = run({ error: "boom" });
    expect(sort(broken, broken, broken).upstream).toEqual([null]);
    expect(sort(broken, broken, run({ error: "another" })).otherwise).toEqual([null]);
    expect(sort(broken, run({ passed: ["t"] }), null).unsteady).toEqual([null]);
    // It reported nothing at all alone, or wrote no report: neither is a pass.
    expect(sort(broken, run({}), null).fresh).toEqual([null]);
    expect(sort(broken, null, null).fresh).toEqual([null]);
  });
});

describe("a run nothing can sort", () => {
  it("is one with no report, a loose error beside other failures, or an exit nothing explains", () => {
    const fails: FileRun = { passed: [], skipped: [], failed: [], error: "boom" };
    const passes: FileRun = { ...fails, error: null, passed: ["t"] };
    const run = { exit: 1, seconds: 1, files: { f: fails }, homeless: [] };
    const runs = {
      sorted: run,
      silent: { ...run, files: null },
      loose: { ...run, homeless: ["just text"] },
      odd: { ...run, files: { f: passes } },
      fine: { ...run, exit: 0, files: { f: passes } },
    };
    expect(
      unreadRuns(
        [...Object.keys(runs), "never"].map((id) => ({ id })),
        runs,
      ),
    ).toEqual([
      "silent wrote no report",
      "loose: errors outside every test that name no file: just text",
      "odd exited 1 and named no failure",
      "never wrote no report",
    ]);
  });
});

describe("running side by side", () => {
  it("splits the server's package into upstream's shards and keeps web to four pages, longest first", () => {
    const units = suiteUnits(["a", "@t3tools/web", "t3"]);
    expect(units.map(({ id, args, slots }) => [id, args, slots])).toEqual([
      ["t3 1/4", ["--shard=1/4"], 1],
      ["t3 2/4", ["--shard=2/4"], 1],
      ["t3 3/4", ["--shard=3/4"], 1],
      ["t3 4/4", ["--shard=4/4"], 1],
      ["@t3tools/web", ["--maxWorkers=4"], 4],
      ["a", [], 4],
    ]);
    expect([3, 4, 11, 16].map(suiteWidth)).toEqual([1, 1, 2, 4]);
  });
  it("splits what GitHub left of the server's into four shards at most, and no more than it has files", () => {
    const shards = (count: number) => {
      const files = Array.from({ length: count }, (_, at) => `t3/${at}.test.ts`);
      const units = macUnits({}, files, () => "t3", "/repo");
      for (const { args, slots } of units)
        expect([args.slice(1), slots]).toEqual([files.map((file) => `/repo/${file}`), 1]);
      expect(new Set(units.map(({ id }) => id)).size).toBe(units.length);
      return units.map(({ args }) => args[0]);
    };
    // With more shards than files, Vitest refuses every one of them: no run would leave a report.
    expect(shards(2)).toEqual(["--shard=1/2", "--shard=2/2"]);
    expect(shards(9)).toEqual([1, 2, 3, 4].map((at) => `--shard=${at}/4`));
  });
  it("never has more at once than its slots, and runs one that wants more than there are alone", async () => {
    const running = new Set<string>();
    const seen: string[] = [];
    await inSlots(
      [
        { id: "a", slots: 1 },
        { id: "b", slots: 1 },
        { id: "c", slots: 2 },
        { id: "d", slots: 9 },
        { id: "e", slots: 1 },
      ],
      2,
      async ({ id }) => {
        running.add(id);
        seen.push([...running].join(""));
        await Promise.resolve();
        running.delete(id);
      },
    );
    expect(seen).toEqual(["a", "ab", "c", "d", "e"]);
  });
});

describe("the saved run", () => {
  it("goes on only with this version's run of the same commit onto the same target", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-saved-"));
    try {
      const path = NodePath.join(dir, "deep", "verify-1.json");
      expect(savedProgress(path, "c", "t")).toBe("no run is saved");
      const progress = freshProgress("c", "t");
      progress.checked = true;
      saveProgress(path, progress);
      expect(savedProgress(path, "c", "t")).toEqual(progress);
      expect(savedProgress(path, "d", "t")).toContain("the saved run is of c, not of d");
      expect(savedProgress(path, "c", "u")).toContain("the saved run is of");
      expect(NodeFS.readdirSync(NodePath.dirname(path))).toEqual(["verify-1.json"]);
      NodeFS.writeFileSync(path, JSON.stringify({ ...progress, format: 0 }));
      expect(savedProgress(path, "c", "t")).toContain("another version's");
      NodeFS.writeFileSync(path, "{");
      expect(savedProgress(path, "c", "t")).toContain("cannot be read");
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});
