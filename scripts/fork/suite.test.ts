// oxlint-disable effecttsgo/node-builtin-import -- The tests read and write saved runs on disk, as the script under test does.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { ran } from "./losses.ts";
import { FORMAT, type FileRun } from "./report.ts";
import {
  askedOf,
  asker,
  freshProgress,
  inSlots,
  joinRuns,
  looseEnds,
  macUnits,
  nodeEnv,
  readReport,
  requireVp,
  sameWords,
  savedProgress,
  saveProgress,
  sortFailures,
  suiteOf,
  suiteUnits,
  suiteWidth,
} from "./suite.ts";

describe("the reporter's report", () => {
  const none = { passed: [], skipped: [], unrun: [], failed: [], errors: [] };
  const read = (text: string | null) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-report-"));
    try {
      const path = NodePath.join(dir, "report.json");
      if (text !== null) NodeFS.writeFileSync(path, text);
      return readReport(path, "/home/dev/t3code");
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  };
  it("loses the checkout's path, and keeps both runs of a file two Vitest projects include", () => {
    const file = "/home/dev/t3code/a.test.ts";
    const failed = [{ test: "t", message: "Error: no /home/dev/t3code/a.txt" }];
    const files = [
      { ...none, file, failed },
      { ...none, file, passed: ["t"], errors: ["loose\n  cwd: '/home/dev/t3code'"] },
    ];
    expect(read(JSON.stringify({ format: FORMAT, files, homeless: ["just text"] }))).toEqual({
      files: {
        "a.test.ts": {
          passed: ["t"],
          skipped: [],
          unrun: [],
          failed: [{ test: "t", message: "Error: no a.txt" }],
          errors: ["loose\n  cwd: '<root>'"],
          ran: ["t"],
        },
      },
      homeless: ["just text"],
    });
  });
  it("is none where it is missing, cut short, Vitest's own or another version's", () => {
    const [vitests, other] = [{ testResults: [] }, { format: "fork 1", files: [], homeless: [] }];
    for (const text of [
      null,
      "",
      '{"format":"fo',
      "null",
      ...[vitests, other].map((it) => JSON.stringify(it)),
    ])
      expect(read(text), String(text)).toBeNull();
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
    unrun: [],
    failed: [],
    errors: [],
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
      github === null ? { f: first } : {},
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
    // So is every error outside the tests: two in one run, or one in the suite and one alone.
    const [boom, loose] = [run({ errors: ["boom"] }), run({ errors: ["loose"] })];
    const both = run({ errors: ["loose", "boom"] });
    for (const [first, again] of [
      [both, both],
      [boom, loose],
      [loose, boom],
    ] as const)
      expect(sort(first, again, loose)).toEqual({ ...none, upstream: [null], otherwise: [null] });
    expect(sort(both, both, both)).toEqual({ ...none, upstream: [null, null] });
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
    // Nor by that of one test, of a file that two projects run, which passes in one and fails in the other.
    const joined = joinRuns(run({ passed: ["t"] }), one);
    const [runs, at] = [[{ pkg: "a", file: "f", run: one }], { "a: f": one }];
    const { upstream, otherwise } = sortFailures(runs, at, { "a: f": joined }, {}, { f: one });
    expect(upstream).toEqual([]);
    expect(otherwise.map(({ there }) => there)).toEqual([
      "m, by a name that two tests share, or one that two runs differ on",
    ]);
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
    // The same outside its tests, where none of them runs here: one that does could have met it.
    const hook = run({ skipped: ["t"], errors: ["hook on Linux"] });
    const idle = run({ skipped: ["t"] });
    for (const there of [idle, null])
      expect(sort(hook, idle, there, hook)).toEqual({
        ...none,
        onlyGitHub: ["null: hook on Linux"],
      });
    for (const [again, there] of [
      [idle, passes],
      [idle, run({ failed: failed("t") })],
      [run({ failed: failed("t") }), idle],
      [null, idle],
    ] as const)
      expect(sort(hook, again, there, hook).fresh).toContain(null);
    expect(sort(hook, idle, run({ errors: ["another"] }), hook).otherwise).toEqual([null]);
    expect(sort(hook, hook, idle, hook).fresh).toEqual([null]);
    expect(sort(run({ errors: ["here"] }), idle, idle, hook)).toEqual({
      ...none,
      onlyGitHub: ["null: hook on Linux"],
      fresh: [null],
    });
  });
  it("takes for one message what differs in a path, an id, a port or a time of its run alone", () => {
    for (const [one, other] of [
      ["no /tmp/a-1/x", "no /private/tmp/a-2/y"],
      ["no /var/folders/a/b", "no /var/folders/c/d"],
      ["0193a5f0-1c2d-7e3f-8a4b-5c6d7e8f9a0b", "0193a5f0-ffff-7e3f-8a4b-5c6d7e8f9a0b"],
      ["no http://web.local:51234/", "no http://web.local:60001/"],
      ["ws://[::1]:51234/ closed", "ws://[::1]:60001/ closed"],
      ["no localhost:51234", "no localhost:60001"],
      // A Mac's number and Linux's of one refused connection.
      ["  code: 'ECONNREFUSED'\n  errno: -61", "  code: 'ECONNREFUSED'\n  errno: -111"],
      ["ended after 12 ms", "ended after 1.5s"],
    ] as const)
      expect(sameWords(one, other), one).toBe(true);
    for (const [one, other] of [
      ['{"n":1234}', '{"n":5678}'],
      ["{n:12345}", "{n:54321}"],
      ["rev:1001", "rev:1002"],
      ["at ws.ts:1234:5", "at ws.ts:2345:5"],
      ["expected { port: 1234 }", "expected { port: 5678 }"],
      ["  status: 1", "  status: 2"],
      ["not the port: 1234", "not the port: 5678"],
      ["code: 1234", "code: 5678"],
      ["no /home/a", "no /home/b"],
      ["exit 1", "exit 2"],
    ] as const)
      expect(sameWords(one, other), one).toBe(false);
  });
  it("compares a file that failed outside every test by its message", () => {
    const broken = run({ errors: ["boom"] });
    expect(sort(broken, broken, broken).upstream).toEqual([null]);
    expect(sort(broken, broken, run({ errors: ["another"] })).otherwise).toEqual([null]);
    expect(sort(broken, run({ passed: ["t"] }), null).unsteady).toEqual([null]);
    // It reported nothing at all alone, or wrote no report: neither is a pass.
    expect(sort(broken, run({}), null).fresh).toEqual([null]);
    expect(sort(broken, null, null).fresh).toEqual([null]);
  });
});

describe("this Mac's runs of HEAD", () => {
  const run = (more: Partial<FileRun>): FileRun => ({
    passed: [],
    skipped: [],
    unrun: [],
    failed: [],
    errors: [],
    ...more,
  });
  it("have every package's run of a file and every lone one, each with tests that another lacks", async () => {
    const red = { test: "both", message: "m" };
    const alone: Readonly<Record<string, FileRun>> = {
      a: run({ passed: ["a's", "both"] }),
      b: run({ passed: ["b's"], failed: [red] }),
    };
    const { here, alone: lone } = await suiteOf({
      units: ["a", "b"].map((pkg) => {
        const files = { f: run({ passed: [`${pkg}'s, not alone`], failed: [red] }) };
        return { id: pkg, pkg, run: { exit: 1, seconds: 1, files, homeless: [] } };
      }),
      github: null,
      expected: ["f"],
      packageOf: () => "a",
      alone: async ({ pkg }) => alone[pkg ?? ""] ?? null,
      atTarget: async () => null,
    });
    const tests = ["a's", "both", "b's"];
    expect(lone).toEqual({ f: run({ passed: tests, failed: [red], ran: tests }) });
    expect(here.f?.passed.toSorted()).toEqual([
      "a's",
      "a's, not alone",
      "b's",
      "b's, not alone",
      "both",
    ]);
    expect(here.f?.failed).toEqual([red]);
  });
  it("count no test for run that the lone run alone passed, and one that fails in both of two Vitest projects once", async () => {
    const red = { test: "fails", message: "m" };
    const other = run({ passed: ["alone"], failed: [{ ...red, message: "n" }] });
    const lone = joinRuns(run({ passed: ["alone"], failed: [red] }), other);
    const files = { f: run({ failed: [red] }) };
    const { files: found } = await suiteOf({
      units: [{ id: "a", pkg: "a", run: { exit: 1, seconds: 1, files, homeless: [] } }],
      github: null,
      expected: ["f"],
      packageOf: () => "a",
      alone: async () => lone,
      atTarget: async () => null,
    });
    expect(ran(found.get("f"))).toEqual(["fails"]);
  });
});

describe("what no file of a run carries", () => {
  it("is a missing report, an error that names no file, and an exit nothing explains", () => {
    const passes: FileRun = { passed: ["t"], skipped: [], unrun: [], failed: [], errors: [] };
    const fails: FileRun = { ...passes, errors: ["boom"] };
    const run = { exit: 1, files: { f: fails }, homeless: [] };
    expect(looseEnds(run)).toEqual([]);
    expect(looseEnds({ ...run, exit: 0, files: { f: passes } })).toEqual([]);
    expect(looseEnds(undefined)).toEqual(["did not run"]);
    expect(looseEnds({ ...run, files: null })).toEqual(["wrote no report"]);
    expect(looseEnds({ ...run, files: {} })).toEqual(["exited 1 and named no failure"]);
    expect(looseEnds({ ...run, files: { f: passes } })).toEqual(["exited 1 and named no failure"]);
    expect(looseEnds({ ...run, exit: null, files: { f: passes } })).toEqual([
      "exited on a signal and named no failure",
    ]);
    // Each is said whatever else failed, but the exit code, which it explains.
    const homeless = ["one", "two"];
    const said = homeless.map(
      (error) => `an error outside every test that names no file: ${error}`,
    );
    expect(looseEnds({ ...run, homeless })).toEqual(said);
    expect(looseEnds({ ...run, homeless, files: { f: passes } })).toEqual(said);
    expect(looseEnds({ ...run, homeless, files: null })).toEqual([...said, "wrote no report"]);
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
  it("puts what no package runs beside the packages, one file at a time in each of four at most", () => {
    const packageOf = (file: string) => (file.startsWith("a/") ? "a" : null);
    const files = ["a/1.test.ts", "docs/2.test.ts", "docs/3.test.ts"];
    const units = macUnits({}, files, packageOf, "/repo");
    const loose = ["--maxWorkers=1", "/repo/docs/2.test.ts", "/repo/docs/3.test.ts"];
    expect(units).toEqual([
      expect.objectContaining({ pkg: "a", args: ["/repo/a/1.test.ts"] }),
      {
        id: "files no package runs 1/2",
        pkg: null,
        args: ["--shard=1/2", ...loose],
        slots: 1,
      },
      {
        id: "files no package runs 2/2",
        pkg: null,
        args: ["--shard=2/2", ...loose],
        slots: 1,
      },
    ]);
    expect(macUnits({}, ["a/1.test.ts"], () => "a", "/repo")).toHaveLength(1);
    const nine = Array.from({ length: 9 }, (_, at) => `docs/${at}.test.ts`);
    expect(macUnits({}, nine, packageOf, "/repo")).toHaveLength(4);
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
  it("gives every run that a commit gave of a file, whichever package made it", () => {
    const passes = (test: string): FileRun => ({
      passed: [test],
      skipped: [],
      unrun: [],
      failed: [],
      errors: [],
    });
    const [one, other] = [passes("a"), passes("b")];
    const at = { sha: "t", dir: "", name: "the target", where: "at the target" };
    const asked = askedOf({
      ...freshProgress("c", "t"),
      asked: {
        t: {
          "pkgs/a: x.test.ts": one,
          "root: x.test.ts": other,
          "pkgs/a: src/x.test.ts": one,
          "pkgs/a: x.test.tsx": one,
        },
        other: { "pkgs/a: x.test.ts": one },
      },
    });
    expect(asked(at, "x.test.ts")).toEqual([one, other]);
    expect(asked({ ...at, sha: "none" }, "x.test.ts")).toEqual([]);
  });
  it("asks a commit again about a file it gave no report of, and never about one it did", async () => {
    const dir = NodeFS.realpathSync(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-asker-")),
    );
    const put = (name: string, text: string, mode = 0o644) => {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(dir, name)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(dir, name), text, { mode });
    };
    const file = "scripts/fork/suite.ts";
    const run = { passed: ["a"], skipped: [], unrun: [], failed: [], errors: [] };
    const report = { format: FORMAT, files: [{ file: `${dir}/${file}`, ...run }], homeless: [] };
    // It counts its runs, and reports only once `answers` is there.
    put(
      "node_modules/.bin/vp",
      `#!/bin/sh
[ "$1" != --version ] || exit 0
echo run >> "${dir}/runs"
[ ! -f "${dir}/answers" ] || cp "${dir}/answers" "$FORK_REPORT"
`,
      0o755,
    );
    const saved = NodePath.join(dir, "verify.json");
    saveProgress(saved, freshProgress("c", "t"));
    const at = { sha: "HEAD", dir, name: "the target", where: "at the target" };
    const runs = () =>
      NodeFS.readFileSync(NodePath.join(dir, "runs"), "utf8").split("\n").length - 1;
    /** One run of verify's, which goes on with what the one before it saved. */
    const resumed = () => {
      const progress = savedProgress(saved, "c", "t");
      if (typeof progress === "string") throw new Error(progress);
      const worktrees = { open: async () => undefined, close: () => undefined };
      return asker(
        progress,
        () => saveProgress(saved, progress),
        worktrees,
      )(at, { pkg: "p", file });
    };
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(await resumed()).toBeNull();
      expect(await resumed()).toBeNull();
      expect(runs()).toBe(2);
      put("answers", JSON.stringify(report));
      expect(await resumed()).toMatchObject({ passed: ["a"] });
      expect(await resumed()).toMatchObject({ passed: ["a"] });
      expect(runs()).toBe(3);
    } finally {
      log.mockRestore();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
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
