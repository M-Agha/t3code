// oxlint-disable effecttsgo/node-builtin-import -- The tests run verify in throwaway repos and read what it leaves there.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  fakeGitHub,
  fakeMergiraf,
  fakeVp,
  forkRepo,
  NEW,
  verifiable,
  verifiableFork,
  type FakeJob,
  type ForkRepo,
} from "./testing.ts";
import {
  lost,
  lostTitles,
  MUST_RUN,
  mustRunProblems,
  patchChanges,
  testTitles,
  verifyRefusal,
  type VerifyState,
} from "./verify.ts";

const read = (file: string) => NodeFS.readFileSync(file, "utf8");
const logged = (log: string) =>
  read(log)
    .split("\n")
    .filter((line) => line !== "");

describe("what verify reads before it runs anything", () => {
  it("refuses a rebase, an uncommitted merge, changes, and another branch", () => {
    const ok: VerifyState = { rebasing: false, merging: false, dirty: false, branch: "fork/main" };
    expect(verifyRefusal(ok)).toBeNull();
    expect(verifyRefusal({ ...ok, rebasing: true })).toContain("a rebase is in progress");
    expect(verifyRefusal({ ...ok, merging: true })).toContain("the merge is not committed");
    expect(verifyRefusal({ ...ok, dirty: true })).toContain("untracked files");
    expect(verifyRefusal({ ...ok, branch: "(detached)" })).toContain("HEAD is (detached)");
  });
  it("counts what is lost, so one test of two with a name is missed too", () => {
    expect(lost(["a", "b", "b"], ["b", "a"])).toEqual(["b"]);
    expect(lost(["a"], ["a", "c"])).toEqual([]);
  });
  it("reads a test's name whatever the call: each, effect, a modifier, any quote", () => {
    expect(
      testTitles(
        [
          'it("one", () => {});',
          "it.effect('two', () => run);",
          'test.each([[1, f(2)], [3, 4]])("three %s", () => {});',
          "it.skipIf(process.platform === `win32`)(`four`, () => {});",
          'it.effect(\n  "five \\"quoted\\"",\n  () => {});',
          'const edit = submit("not a test");',
        ].join("\n"),
      ),
    ).toEqual(["one", "two", "three %s", "four", 'five \\"quoted\\"']);
  });
  it("misses the target's tests and the fork's own, but not one either side meant to drop", () => {
    const file = (...names: string[]) => names.map((name) => `it("${name}", x);`).join("\n");
    const sides = {
      base: file("old", "dropped by the fork", "dropped by upstream"),
      before: file("old", "dropped by upstream", "the fork's"),
      target: file("old", "dropped by the fork", "upstream's new"),
      head: file("old", "upstream's new", "the fork's"),
    };
    expect(lostTitles(sides)).toEqual([]);
    expect(lostTitles({ ...sides, head: file("old") })).toEqual(["upstream's new", "the fork's"]);
    // A file new at the target, and one only the fork has.
    expect(lostTitles({ base: null, before: null, target: file("n"), head: "" })).toEqual(["n"]);
    expect(lostTitles({ base: null, before: file("f"), target: null, head: "" })).toEqual(["f"]);
  });
  it("tells the fork's own changed lines from upstream's moving around them", () => {
    const before = new Map([
      ["same.ts", [" x", "+fork"]],
      ["around.ts", [" x", "+fork", " y"]],
      ["own.ts", [" x", "+fork", "-gone"]],
      ["left.ts", ["+fork"]],
    ]);
    const after = new Map([
      ["same.ts", [" x", "+fork"]],
      ["around.ts", [" x", "+fork", " z"]],
      ["own.ts", [" x", "+fork 2", "-gone"]],
      ["new.ts", ["+fork"]],
    ]);
    expect(patchChanges(before, after)).toEqual([
      { path: "around.ts", note: "only upstream's lines around the fork's" },
      { path: "left.ts", note: "the fork no longer changes it" },
      { path: "new.ts", note: "new in the fork's patch" },
      { path: "own.ts", note: "the fork's own lines: 1 new, 1 gone" },
    ]);
  });
});

describe("the tests that must run", () => {
  const wanted = [{ file: "a.test.ts", within: "guard", guards: "a silent break" }];
  const ran = (run: { passed?: string[]; skipped?: string[] }) =>
    new Map([["a.test.ts", { passed: [], skipped: [], failed: [], error: null, ...run }]]);
  it("stops when none ran, or one was skipped", () => {
    expect(mustRunProblems(ran({ passed: ["guard > holds"] }), wanted)).toEqual([]);
    expect(mustRunProblems(new Map(), wanted)).toEqual([
      "a.test.ts > guard: no test ran; it guards against a silent break",
    ]);
    expect(mustRunProblems(ran({ passed: ["guards > other"] }), wanted)).toHaveLength(1);
    expect(
      mustRunProblems(ran({ passed: ["guard > holds"], skipped: ["guard > late"] }), wanted),
    ).toEqual([expect.stringContaining("1 skipped (guard > late)")]);
  });
  // At the start of a line: a run's test names begin with the outermost describe.
  it("names only describes this tree has, each at the top of its file", () => {
    const gone = MUST_RUN.filter(
      ({ file, within }) =>
        !read(NodePath.join(import.meta.dirname, "../..", file)).includes(`\ndescribe("${within}"`),
    );
    expect(gone).toEqual([]);
  });
});

/** The fork repo with verify's needs in place and the next Nightly merged in. */
const mergedRepo = (
  body: (
    repo: ForkRepo & {
      readonly log: string;
      readonly verify: ForkRepo["sync"];
      /** A finished GitHub run of HEAD, which verify then finds. */
      readonly onGitHub: (
        jobs: ReadonlyArray<FakeJob>,
        run?: Readonly<Record<string, unknown>>,
      ) => void;
    },
  ) => void,
  more: Parameters<typeof forkRepo>[1] = {},
) =>
  forkRepo(
    (repo) => {
      const log = fakeVp(repo.dir);
      let env: Readonly<Record<string, string>> = { MERGIRAF: fakeMergiraf(repo.dir) };
      const merged = repo.sync(["merge", "--target", NEW], env);
      expect(merged.status, merged.out).toBe(0);
      body({
        ...repo,
        log,
        verify: (args) => repo.sync(["verify", "--target", NEW, ...args], env),
        onGitHub: (jobs, run) => {
          env = { ...env, ...fakeGitHub(repo, jobs, run) };
        },
      });
    },
    {
      upstream: { ...verifiable, ...more.upstream },
      fork: { ...verifiableFork(), ...more.fork },
      ...(more.next === undefined ? {} : { next: more.next }),
    },
  );

describe("verify, in a repo of its own", () => {
  it("sorts a new failure, upstream's own and an unsteady one, by running each again", () => {
    mergedRepo(
      ({ dir, git, commit, log, verify }) => {
        // What a commit after the merge broke: the target's version of the file passes.
        commit("(fork) a fix", { "pkgs/a/new.test.ts": 'it("breaks", "fail");\n' });
        const { status, stdout, out } = verify([]);
        expect(status, out).toBe(1);
        const sorted = stdout.slice(stdout.indexOf("== The suite, sorted"));
        expect(sorted).toMatch(
          /1 new failures:[^\n]*\n {2}- \[ \] a: pkgs\/a\/new\.test\.ts > breaks: Error: breaks\n/,
        );
        expect(sorted).toMatch(
          /1 of upstream's own:[^\n]*\n {2}- \[ \] b: pkgs\/b\/theirs\.test\.ts > never worked: Error: never worked\n/,
        );
        expect(sorted).toMatch(
          /1 unsteady:[^\n]*\n {2}- \[ \] a: pkgs\/a\/a\.test\.ts > adds: Error: adds\n/,
        );
        expect(sorted).toContain("verify FAILED:\n- [ ] 1 new failures");
        expect(out).toContain(
          "Left to the full suite below, which runs every test: test (1 files)",
        );
        // Each test once, then the failed files alone, and at the target only what failed twice.
        const runs = logged(log);
        expect(runs.slice(0, 1)).toEqual(["check"]);
        expect(runs.slice(1, 3).toSorted()).toEqual(["run a", "run b"]);
        expect(runs.slice(3)).toEqual([
          "run a pkgs/a/a.test.ts",
          "run a pkgs/a/new.test.ts",
          "run b pkgs/b/theirs.test.ts",
          "install",
          "run a pkgs/a/new.test.ts at the target",
          "run b pkgs/b/theirs.test.ts at the target",
        ]);
        // The target's worktree is gone, from git's list and from the disk.
        expect(git("worktree", "list").split("\n")).toHaveLength(1);
        expect(
          NodeFS.readdirSync(NodePath.dirname(dir)).filter((name) => /-verify-/.test(name)),
        ).toEqual([]);

        // The same commit goes on where it stopped: nothing but check:changed's pass is left to redo.
        NodeFS.writeFileSync(log, "");
        const again = verify(["--resume"]);
        expect(again.status).toBe(1);
        expect(again.stdout.slice(again.stdout.indexOf("== The suite, sorted"))).toBe(sorted);
        expect(logged(log)).toEqual([]);

        // With the new failure fixed, what upstream breaks itself and what is unsteady do not block.
        commit("(fork) the fix's fix", { "pkgs/a/new.test.ts": 'it("breaks", "pass");\n' });
        const fixed = verify(["--resume"]);
        expect(fixed.out).toContain("Nothing to resume: the saved run is of");
        expect(fixed.status, fixed.out).toBe(0);
        expect(fixed.out).toContain("push: git push origin fork/main");
      },
      {
        upstream: {
          "pkgs/a/a.test.ts": 'it("adds", "crowded");\n',
          "pkgs/a/new.test.ts": 'it("breaks", "pass");\n',
          "pkgs/b/theirs.test.ts": 'it("never worked", "fail");\n',
        },
      },
    );
  });
  it("lists what the merge left to read: who resolved each conflict, and each changed fork patch", () => {
    mergedRepo(
      ({ commit, verify }) => {
        commit("(fork) another picture", { "logo.bin": "\0again" });
        const { status, out } = verify([]);
        expect(status, out).toBe(0);
        expect(out).toMatch(/git show --remerge-diff [0-9a-f]{11}: how each conflict was resolved/);
        expect(out).toContain("- [ ] a.ts: merged by mergiraf alone");
        expect(out).toContain("- [ ] a.ts: the fork's own lines: 1 new, 1 gone");
        expect(out).toContain("- [ ] logo.bin: a binary file whose content differs");
        expect(out).not.toContain("same.bin");
      },
      {
        upstream: { "logo.bin": "\0one", "same.bin": "\0one" },
        fork: { "logo.bin": "\0fork", "same.bin": "\0fork" },
      },
    );
  });
  it("stops before the suite, naming each: a lost test file, a lost test, a must-run test gone", () => {
    mergedRepo(
      ({ git, commit, log, verify }) => {
        git("rm", "-q", "pkgs/a/gone.test.ts");
        commit("(fork) lose three", {
          "pkgs/a/a.test.ts": 'it("other", "pass");\n',
          "pkgs/a/must.test.ts": 'it("holds", "pass");\n',
        });
        const { status, out } = verify([]);
        expect(status).toBe(1);
        expect(out).toContain("1 test files of upstream's or the fork's are gone");
        expect(out).toContain("  - [ ] pkgs/a/gone.test.ts");
        expect(out).toContain(
          `upstream's tests are gone from a file the fork did not edit: pkgs/a/a.test.ts: "adds"`,
        );
        expect(out).toContain('pkgs/a/must.test.ts has no describe("guard")');
        expect(out).toContain("verify stopped before check:changed and the suite");
        expect(logged(log)).toEqual([]);
        const dropped = verify(["--dropped", "pkgs/a/gone.test.ts"]);
        expect(dropped.out).not.toContain("are gone; name each one");
      },
      { next: { "pkgs/a/gone.test.ts": 'it("new upstream", "pass");\n' } },
    );
  });
  it("counts upstream's stories, which the packages run as tests", () => {
    mergedRepo(
      ({ git, commit, log, verify }) => {
        git("rm", "-q", "pkgs/a/stories/Sync.story.ts");
        commit("(fork) lose a story");
        const { status, out } = verify([]);
        expect(status).toBe(1);
        expect(out).toContain("  - [ ] pkgs/a/stories/Sync.story.ts");
        expect(logged(log)).toEqual([]);
      },
      { upstream: { "pkgs/a/stories/Sync.story.ts": 'it("syncs", "pass");\n' } },
    );
  });
  it("stops before the suite on a test file no Vite test project includes", () => {
    mergedRepo(({ commit, log, verify }) => {
      commit("(fork) a test nothing runs", { "unlisted/u.test.ts": 'it("waits", "pass");\n' });
      const { status, out } = verify([]);
      expect(status).toBe(1);
      expect(out).toMatch(
        /no Vite test project includes these[^\n]*\n\s+- \[ \] unlisted\/u\.test\.ts/,
      );
      expect(logged(log)).toEqual([]);
    });
  });
  it("fails a must-run test that was skipped, an error outside every test, and a failed check", () => {
    mergedRepo(({ commit, verify }) => {
      commit("(fork) three more", {
        "bad-types.ts": "",
        "pkgs/a/must.test.ts": 'describe("guard", () => {\n  it("holds", "skip");\n});\n',
        "pkgs/b/b.test.ts": 'it("builds", "outside");\n',
      });
      const { status, out } = verify([]);
      expect(status).toBe(1);
      const failed = out.slice(out.indexOf("verify FAILED:"));
      expect(failed).toContain("check:changed failed");
      expect(failed).toContain("must run, and did not: pkgs/a/must.test.ts > guard: 1 skipped");
      expect(out).toContain("b: pkgs/b/b.test.ts: outside every test: Error: loose");
      expect(failed).toContain("1 new failures");
    });
  });
  it("runs a test file no package runs once from the root", () => {
    mergedRepo(({ commit, log, verify }) => {
      commit("(fork) a stray", { "stray/s.test.ts": 'it("strays", "pass");\n' });
      const { status, out } = verify([]);
      expect(status, out).toBe(0);
      expect(logged(log).at(-1)).toBe("run root stray/s.test.ts");
    });
  });
  it("stopped by a signal, ends its test scripts whole and keeps what had ended for --resume", () => {
    mergedRepo(({ dir, log, verify }) => {
      const parent = NodePath.dirname(dir);
      const hold = NodePath.join(parent, "hold");
      const held = NodePath.join(parent, "held");
      NodeFS.writeFileSync(hold, "");
      const saved = NodePath.join(dir, ".git/upstream-sync/verify-6952.json");
      // A SIGTERM to verify alone, as `kill` sends it, once package a is saved and b hangs.
      const stop = `
        const fs = require("node:fs");
        const child = require("node:child_process").spawn(process.execPath, ${JSON.stringify([NodePath.join(dir, "scripts/fork/upstream-sync.ts"), "verify", "--target", NEW])}, { stdio: "ignore" });
        const has = (file, text) => fs.existsSync(file) && fs.readFileSync(file, "utf8").includes(text);
        const wait = setInterval(() => {
          if (!has(${JSON.stringify(saved)}, '"a":') || !has(${JSON.stringify(held)}, "")) return;
          clearInterval(wait);
          child.kill("SIGTERM");
        }, 50);
        child.on("close", (code, signal) => { clearInterval(wait); console.log(JSON.stringify({ code, signal })); });`;
      const stopped = NodeChildProcess.spawnSync(process.execPath, ["-e", stop], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, MERGIRAF: NodePath.join(parent, "mergiraf") },
        timeout: 60_000,
      });
      expect(JSON.parse(stopped.stdout), stopped.stderr).toEqual({ code: null, signal: "SIGTERM" });
      // The hung script's own child is what a signal to the script alone would leave running.
      const pid = Number(read(held));
      const gone = () => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      };
      for (let tries = 0; !gone() && tries < 50; tries++)
        NodeChildProcess.spawnSync("sleep", ["0.1"]);
      expect(gone(), `pid ${pid} still runs`).toBe(true);

      NodeFS.rmSync(hold);
      NodeFS.writeFileSync(log, "");
      const { status, out } = verify(["--resume"]);
      expect(status, out).toBe(0);
      expect(logged(log)).toEqual(["run b"]);
    });
  });
});

describe("verify, with GitHub's run of the commit", () => {
  const must = { "pkgs/a/must.test.ts": { "guard > holds": "passed" } };
  const suiteOf = (out: string) => out.slice(out.indexOf("== The suite, sorted"));
  it("reads it in place of the suite, and runs here only what it skipped or left out", () => {
    mergedRepo(
      ({ log, verify, onGitHub }) => {
        onGitHub([
          { name: "Server 1", files: { ...must, "pkgs/a/a.test.ts": { adds: "passed" } } },
          { name: "Packages", files: { "pkgs/b/mac.test.ts": { any: "passed", mac: "skipped" } } },
        ]);
        const { status, out } = verify([]);
        expect(status, out).toBe(0);
        expect(out).toContain("https://github.com/someone/fork/actions/runs/7");
        expect(logged(log)).toEqual(["check", "run b pkgs/b/b.test.ts pkgs/b/mac.test.ts"]);
      },
      { fork: { "pkgs/b/mac.test.ts": 'it("any", "pass");\nit("mac", "pass");\n' } },
    );
  });
  it("asks this Mac whose each failure is, and lets none pass that it cannot repeat", () => {
    mergedRepo(
      ({ commit, log, verify, onGitHub }) => {
        commit("(fork) a fix", { "pkgs/a/new.test.ts": 'it("breaks", "fail");\n' });
        onGitHub([
          {
            name: "Server 1",
            files: {
              ...must,
              "pkgs/a/a.test.ts": { adds: "failed" },
              "pkgs/a/new.test.ts": { breaks: "failed" },
            },
          },
          {
            name: "Packages",
            files: {
              "pkgs/b/b.test.ts": { builds: "passed" },
              "pkgs/b/theirs.test.ts": { "never worked": "failed" },
            },
          },
        ]);
        const { status, out } = verify([]);
        expect(status).toBe(1);
        const sorted = suiteOf(out);
        expect(sorted).toMatch(/1 new failures:[^\n]*\n[^\n]*new\.test\.ts > breaks/);
        expect(sorted).toMatch(/1 of upstream's own:[^\n]*\n[^\n]*theirs\.test\.ts > never worked/);
        expect(sorted).toMatch(
          /1 that failed on GitHub[^\n]*\n[^\n]*a\.test\.ts > adds: Error: adds on Linux/,
        );
        expect(sorted).toContain("- [ ] 1 failures only GitHub saw");
        expect(sorted).toContain("0 unsteady");
        expect(logged(log)).not.toContain("run a");
      },
      {
        upstream: {
          "pkgs/a/new.test.ts": 'it("breaks", "pass");\n',
          "pkgs/b/theirs.test.ts": 'it("never worked", "fail");\n',
        },
      },
    );
  });
  it("does not pass a job that failed beyond its tests: another step, or an error no test caught", () => {
    mergedRepo(({ verify, onGitHub }) => {
      const files = {
        ...must,
        "pkgs/a/a.test.ts": { adds: "passed" },
        "pkgs/b/b.test.ts": { builds: "passed" },
      };
      onGitHub([
        { name: "Packages", files, conclusion: "failure", failedStep: "Test release checks" },
      ]);
      const step = verify([]);
      expect(step.status).toBe(1);
      expect(suiteOf(step.out)).toContain('the step "Test release checks" failed');
      const log = [
        "Vitest caught 1 unhandled error during the test run.",
        "",
        "\\u23af\\u23af Uncaught Exception \\u23af\\u23af",
        "Error: loose",
        "",
        'This error originated in "a.test.ts" test file. It',
      ].join("\n");
      onGitHub([{ name: "Packages", files, conclusion: "failure", log }]);
      const loose = verify([]);
      expect(loose.status).toBe(1);
      expect(suiteOf(loose.out)).toContain("outside every test: Error: loose");
    });
  });
  it("runs the suite here when the run is not whole, and waits for one that has not ended", () => {
    mergedRepo(({ log, verify, onGitHub }) => {
      onGitHub([{ name: "Server 1", files: null }]);
      const partial = verify([]);
      expect(partial.status, partial.out).toBe(0);
      expect(partial.out).toContain("its job Server 1 has no report");
      expect(logged(log).slice(1).toSorted()).toEqual(["run a", "run b"]);

      NodeFS.writeFileSync(log, "");
      onGitHub([], { status: "in_progress", conclusion: "" });
      const running = verify([]);
      expect(running.status).toBe(1);
      expect(running.out).toContain("has not ended");
      expect(logged(log)).toEqual(["check"]);
    });
  });
});
