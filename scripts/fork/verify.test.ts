// oxlint-disable effecttsgo/node-builtin-import -- The tests run verify in throwaway repos and read what it leaves there.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { fakeMergiraf, forkRepo, logged, mergedRepo, NEW, OLD, type FakeJob } from "./testing.ts";
import {
  MUST_RUN,
  mustRunProblems,
  patchChanges,
  verifyRefusal,
  type VerifyState,
} from "./verify.ts";

const read = (file: string) => NodeFS.readFileSync(file, "utf8");

describe("what verify reads before it runs anything", () => {
  it("refuses a rebase, an uncommitted merge, changes, another commit than --head, and one fork/main is ahead of", () => {
    const ok: VerifyState = {
      rebasing: false,
      merging: false,
      dirty: false,
      head: "a".repeat(40),
      wanted: null,
      lacks: [],
    };
    expect(verifyRefusal(ok)).toBeNull();
    expect(verifyRefusal({ ...ok, rebasing: true })).toContain("a rebase is in progress");
    expect(verifyRefusal({ ...ok, merging: true })).toContain("the merge is not committed");
    expect(verifyRefusal({ ...ok, dirty: true })).toContain("untracked files");
    expect(verifyRefusal({ ...ok, wanted: ok.head })).toBeNull();
    expect(verifyRefusal({ ...ok, wanted: "b".repeat(40) })).toContain(
      "--head is bbbbbbbbbbb, and aaaaaaaaaaa is checked out",
    );
    expect(verifyRefusal({ ...ok, lacks: ["origin/fork/main"] })).toContain(
      "origin/fork/main has commits that aaaaaaaaaaa lacks",
    );
    expect(verifyRefusal({ ...ok, lacks: ["fork/main"] })).toContain("git merge fork/main");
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
  const ran = (run: { passed?: string[]; skipped?: string[]; unrun?: string[] }) =>
    new Map([
      ["a.test.ts", { passed: [], skipped: [], unrun: [], failed: [], errors: [], ...run }],
    ]);
  it("stops when none ran, or one was skipped or kept from running", () => {
    expect(mustRunProblems(ran({ passed: ["guard > holds"] }), wanted)).toEqual([]);
    expect(mustRunProblems(new Map(), wanted)).toEqual([
      "a.test.ts > guard: no test ran; it guards against a silent break",
    ]);
    expect(mustRunProblems(ran({ passed: ["guards > other"] }), wanted)).toHaveLength(1);
    for (const how of ["skipped", "unrun"])
      expect(
        mustRunProblems(ran({ passed: ["guard > holds"], [how]: ["guard > late"] }), wanted),
      ).toEqual([expect.stringContaining("1 did not run (guard > late)")]);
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

/** Sends verify a SIGTERM, to it alone, as `kill` does, once each file holds its text and it said `says`. */
const stopWhen = (
  dir: string,
  ready: ReadonlyArray<readonly [file: string, text: string]>,
  says = "",
): unknown => {
  const script = NodePath.join(dir, "scripts/fork/upstream-sync.ts");
  const stop = `
    const fs = require("node:fs");
    const child = require("node:child_process").spawn(process.execPath, ${JSON.stringify([script, "verify", "--target", NEW])}, { stdio: ["ignore", "pipe", "ignore"] });
    let said = "";
    child.stdout.on("data", (chunk) => { said += chunk; });
    const has = ([file, text]) => fs.existsSync(file) && fs.readFileSync(file, "utf8").includes(text);
    const wait = setInterval(() => {
      if (!said.includes(${JSON.stringify(says)}) || !${JSON.stringify(ready)}.every(has)) return;
      clearInterval(wait);
      child.kill("SIGTERM");
    }, 50);
    child.on("close", (code, signal) => { clearInterval(wait); console.log(JSON.stringify({ code, signal })); });`;
  const { stdout } = NodeChildProcess.spawnSync(process.execPath, ["-e", stop], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, MERGIRAF: fakeMergiraf(dir) },
    timeout: 60_000,
  });
  return JSON.parse(stdout);
};
/** A `gt` that writes each app's catalog from its source, as `gt generate` does; `held` makes it hang. */
const fakeGt = (held = "") => `const fs = require("node:fs");
const copy = fs.readFileSync("src/copy.ts", "utf8");
if (copy.includes("no such tag")) { console.error("gt: cannot parse"); process.exit(1); }
if (copy.includes("stray")) fs.writeFileSync("src/i18n/translations/de.json", "{}");
const words = [...copy.matchAll(/"([^"]+)"/g)].map(([, text]) => [text, text]);
fs.writeFileSync("src/i18n/translations/en.json", JSON.stringify(Object.fromEntries(words)));
if (${JSON.stringify(held)}) { fs.writeFileSync(${JSON.stringify(held)}, ""); setTimeout(() => {}, 60_000); }
`;
const APPS = ["apps/web", "apps/mobile", "apps/desktop"];
const catalog = (app: string) => `${app}/src/i18n/translations/en.json`;
/** Each app's source and its catalog, in step. */
const catalogs = (): Record<string, string> =>
  Object.fromEntries(
    APPS.flatMap((app) => [
      [`${app}/src/copy.ts`, 'm("Settings");\n'],
      [catalog(app), '{"Settings":"Settings"}'],
    ]),
  );

describe("verify, in a repo of its own", () => {
  it("sorts a new failure, upstream's own and an unsteady one, by running each again", () => {
    mergedRepo(
      ({ dir, git, commit, log, verify }) => {
        // What a commit after the merge broke: the target's version of the file passes.
        commit("(fork) a fix", { "pkgs/a/new.test.ts": 'it("breaks", "fail");\n' });
        const { status, stdout, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).not.toMatch(/Nothing to resume|starts over|run vp i if|does not start here/);
        expect(out).not.toMatch(/are gone|is gone|stopped running|Accepted with/);
        expect(out).toContain("It runs here: origin is not on GitHub.");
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
        expect(out).toContain("== pkgs/a/a.test.ts alone at HEAD: passes");
        expect(out).toContain("== pkgs/a/new.test.ts alone at HEAD: fails");
        expect(out).toContain("== pkgs/a/new.test.ts alone at the target: passes");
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
          "install at the target",
          "run a pkgs/a/new.test.ts at the target",
          "run b pkgs/b/theirs.test.ts at the target",
          // What the target fails too may be a fix of the fork's that the merge lost.
          "install before the merge",
          "run b pkgs/b/theirs.test.ts before the merge",
          // The fork changed it since the merge: the old head may have run a test it has no more.
          "run a pkgs/a/new.test.ts before the merge",
        ]);
        // The other commits' worktrees are gone, from git's list and from the disk.
        expect(git("worktree", "list").split("\n")).toHaveLength(1);
        expect(
          NodeFS.readdirSync(NodePath.dirname(dir)).filter((name) => /-verify-/.test(name)),
        ).toEqual([]);

        // The same commit goes on where it stopped: nothing but check:changed's pass is left to redo.
        NodeFS.writeFileSync(log, "");
        const again = verify(["--resume"]);
        expect(again.status).toBe(1);
        expect(again.out).not.toContain("Nothing to resume");
        expect(again.stdout.slice(again.stdout.indexOf("== The suite, sorted"))).toBe(sorted);
        expect(logged(log)).toEqual([]);

        // With the new failure fixed, what upstream breaks itself and what is unsteady do not block.
        commit("(fork) the fix's fix", { "pkgs/a/new.test.ts": 'it("breaks", "pass");\n' });
        const fixed = verify(["--resume"]);
        expect(fixed.out).toContain("Nothing to resume: the saved run is of");
        expect(fixed.status, fixed.out).toBe(0);
        expect(fixed.out).toContain(
          `push: git push origin ${git("rev-parse", "HEAD")}:refs/heads/fork/main`,
        );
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
      ({ git, write, commit, sync, verify }) => {
        write("slipped-in.ts", "");
        git("add", "slipped-in.ts");
        git("commit", "-q", "--amend", "--no-edit");
        const merged = git("rev-parse", "HEAD");
        commit("(fork) another picture", {
          "logo.bin": "\0again",
          "pnpm-lock.yaml": "",
          "docs/how.md": "",
          "pkgs/b/edited.test.ts": 'it("the fork\'s", "pass");\n',
        });
        // Another machine's work, pulled in after the upgrade: a newer merge, and not the target's.
        git("switch", "-qc", "elsewhere", "HEAD^");
        commit("(fork) from the other machine", { "other.ts": "" });
        git("switch", "-q", "fork/main");
        git("merge", "-q", "--no-ff", "--no-edit", "elsewhere");
        // In a file the fork edits a lost test is lost too: the edit names what it replaced.
        const lost = verify([]);
        expect(lost.status, lost.out).toBe(1);
        expect(lost.out).toContain("  - [ ] pkgs/b/edited.test.ts::upstream's\n");
        const { status, out } = verify(["--dropped", "pkgs/b/edited.test.ts::upstream's"]);
        expect(status, out).toBe(0);
        expect(out).toContain(
          `git show --remerge-diff ${merged.slice(0, 11)}: how each conflict was resolved`,
        );
        expect(out).toContain("run vp i if you have not since the merge");
        expect(out).toContain("- [ ] a.ts: merged by mergiraf alone");
        expect(out).toMatch(
          /- \[ \] slipped-in\.ts: changed in the merge where nothing conflicted; .* a commit after it$/m,
        );
        expect(out).toMatch(
          /- \[ \] FORK\.md: .* but for the line on the Nightly the fork sits on$/m,
        );
        const plain = sync(["verify", "--target", NEW, "--resume"]).out;
        expect(plain).toContain(
          "git's own merge runs, and leaves more conflicts, so what it solved alone is not marked",
        );
        expect(plain).toContain("- [ ] a.ts: resolved by hand");
        expect(out).toContain("- [ ] a.ts: the fork's own lines: 0 new, 1 gone");
        expect(out).toContain("- [ ] logo.bin: a binary file whose content differs");
        expect(out.split("a binary file whose content differs")).toHaveLength(2);
      },
      {
        // A doc that shows a test is no test file: rewriting it loses none.
        upstream: {
          "logo.bin": "\0one",
          "same.bin": "\0one",
          "docs/how.md": 'it("shows one", () => {});\n',
          "pkgs/b/edited.test.ts": 'it("upstream\'s", "pass");\n',
        },
        fork: {
          "logo.bin": "\0fork",
          "same.bin": "\0fork",
          "pkgs/b/edited.test.ts": 'it("upstream\'s", "pass");\nit("the fork\'s", "pass");\n',
        },
      },
    );
  });
  it("stops before the suite, naming each: a lost test file, a lost test, a must-run test gone, a ceiling", () => {
    mergedRepo(
      ({ dir, git, commit, log, verify }) => {
        git("rm", "-q", "pkgs/a/gone.test.ts");
        const surface = read(NodePath.join(dir, "scripts/fork/surface.ts"));
        commit("(fork) lose three", {
          "scripts/fork/surface.ts": surface.replace(`{ base: "${NEW}"`, `{ base: "${OLD}"`),
          "pkgs/a/a.test.ts": 'it("other", "pass");\n',
          "pkgs/a/must.test.ts": 'it("holds", "pass");\n',
        });
        const { status, out } = verify([]);
        expect(status).toBe(1);
        expect(out).toContain("1 files of upstream's or the fork's are gone");
        expect(out).toContain("  - [ ] pkgs/a/gone.test.ts");
        expect(out).toContain("  - [ ] pkgs/a/a.test.ts::adds");
        expect(out).toContain('pkgs/a/must.test.ts has no describe("guard")');
        expect(out).toContain(`CEILING in scripts/fork/surface.ts was measured on ${OLD}`);
        expect(out).toContain("verify stopped before check:changed and the suite");
        expect(logged(log)).toEqual([]);
        const dropped = verify(["--dropped", "pkgs/a/gone.test.ts"]);
        expect(dropped.out).not.toMatch(/are gone; name each one|gone\.test\.ts::new upstream/);
        expect(dropped.out).toMatch(
          /Accepted with --dropped[^\n]*\n {2}- \[ \] pkgs\/a\/gone\.test\.ts: /,
        );
      },
      { next: { "pkgs/a/gone.test.ts": 'it("new upstream", "pass");\n' } },
    );
  });
  it("refuses a tag this clone lacks, one no merge brought in, and a tree with nothing to test", () => {
    forkRepo(({ dir, sync }) => {
      const refused = (target: string) => {
        const { status, out } = sync(["verify", "--target", target]);
        expect(status, out).toBe(2);
        return out;
      };
      expect(sync(["verify"]).out).toContain("verify needs --target <tag>");
      const absent = "v0.1.19-nightly.20261231.9999";
      expect(refused(absent)).toContain(`tag ${absent} is not fetched here`);
      expect(refused(NEW)).toContain(`the commit checked out holds no merge of ${NEW}`);
      expect(sync(["merge", "--target", NEW], { MERGIRAF: fakeMergiraf(dir) }).status).toBe(0);
      expect(refused(NEW)).toContain("found no workspace package with a test script");
    });
  });
  it("checks the commit checked out, on any branch or none, that has all of fork/main here and at origin", () => {
    mergedRepo(({ dir, git, commit, log, sync, verify }) => {
      const refused = (...more: string[]) => {
        const { status, out } = sync(["verify", "--target", NEW, ...more]);
        expect(status, out).toBe(2);
        return out;
      };
      const merged = git("rev-parse", "HEAD");
      git("switch", "-qc", "upgrade/6952");
      commit("(fork) a fix", { "other.ts": "" });
      const head = git("rev-parse", "HEAD");
      const push = `push: git push origin ${head}:refs/heads/fork/main`;
      const branch = verify(["--head", "upgrade/6952"]);
      expect(branch.status, branch.out).toBe(0);
      expect(branch.out).toContain(push);
      git("switch", "-q", "--detach");
      const detached = verify(["--head", head, "--resume"]);
      expect(detached.status, detached.out).toBe(0);
      expect(detached.out).toContain(push);

      // A clone need not have a fork/main: origin's is asked all the same.
      git("branch", "-qD", "fork/main");
      const alone = verify(["--resume"]);
      expect(alone.status, alone.out).toBe(0);
      expect(alone.out).toContain(push);
      git("branch", "-q", "fork/main", merged);

      // The files on disk are what runs, so another commit's name is refused and never checked out.
      NodeFS.writeFileSync(log, "");
      expect(refused("--head", "fork/main")).toContain(
        `--head is ${merged.slice(0, 11)}, and ${head.slice(0, 11)} is checked out`,
      );
      expect(refused("--head", "no-such")).toContain("no commit no-such here");

      // A commit on fork/main here, and then one only origin has, which this clone has not fetched.
      git("switch", "-q", "fork/main");
      commit("(fork) landed meanwhile", { "landed.ts": "" });
      git("switch", "-q", "--detach", head);
      expect(refused()).toContain(`: fork/main has commits that ${head.slice(0, 11)} lacks`);
      git("push", "-q", "origin", "fork/main");
      git("branch", "-qf", "fork/main", merged);
      git("update-ref", "refs/remotes/origin/fork/main", merged);
      expect(refused()).toContain(`: origin/fork/main has commits that ${head.slice(0, 11)} lacks`);

      // An old origin/fork/main would pass: a fetch that fails is said, and nothing runs.
      git("update-ref", "refs/remotes/origin/fork/main", merged);
      NodeFS.renameSync(
        NodePath.join(dir, "../origin.git"),
        NodePath.join(dir, "../elsewhere.git"),
      );
      expect(refused("--resume")).toContain("could not fetch origin's fork/main");
      expect(logged(log)).toEqual([]);
    });
  });
  it.each([
    ["the checkout moved to another commit", "commits"],
    ["a tracked file was edited", "edits"],
    ["a file was added", "adds"],
  ])(
    "does not name a commit for the push where %s while it ran, nor resumes that run",
    (_, how) => {
      mergedRepo(({ git, commit, log, verify }) => {
        commit("(fork) a test", { "pkgs/a/moves.test.ts": `it("moves", "${how}");\n` });
        const head = git("rev-parse", "HEAD");
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toContain(`the checkout did not stay at ${head.slice(0, 11)}`);
        expect(out).not.toContain("push: git push");
        // Put back as it was, the commit is the saved run's again.
        git("reset", "-q", "--hard", head);
        git("clean", "-qfd");
        NodeFS.writeFileSync(log, "");
        const again = verify(["--resume"]);
        expect(again.out).toContain("Nothing to resume: no run is saved");
        expect(again.out).not.toContain("push: git push");
        expect(logged(log)).toContain("run a");
      });
    },
  );
  it("sees an edit put back before the end, and leaves nothing of a run killed after one to resume", () => {
    mergedRepo(({ dir, git, commit, log, verify }) => {
      const at = (name: string) => NodePath.join(dir, "..", name);
      commit("(fork) a test", { "pkgs/a/moves.test.ts": 'it("moves", "edits");\n' });
      NodeFS.writeFileSync(at("hold"), "");
      const saved = NodePath.join(dir, ".git/upstream-sync/verify-6952.json");
      // Package a's run edits the file and ends while b's hangs.
      const stopped = stopWhen(dir, [[at("held"), ""]], "The checkout changed ( M pkgs/a/moves.");
      expect(stopped).toEqual({ code: null, signal: "SIGTERM" });
      expect(NodeFS.existsSync(saved)).toBe(false);
      NodeFS.rmSync(at("hold"));

      // Package b's run puts back what a's changed.
      git("checkout", "-q", "HEAD", "--", ".");
      commit("(fork) another", { "pkgs/b/undoes.test.ts": 'it("undoes", "undoes");\n' });
      NodeFS.writeFileSync(log, "");
      const { status, out } = verify([]);
      expect(git("status", "--porcelain")).toBe("");
      expect(status, out).toBe(1);
      expect(out).toContain("  - [ ]  M pkgs/a/moves.test.ts");
      expect(NodeFS.existsSync(saved)).toBe(false);
    });
  });
  it("sees a change made while a resumed run has nothing left to save", () => {
    mergedRepo(({ dir, verify }) => {
      expect(verify([]).status).toBe(0);
      NodeFS.writeFileSync(NodePath.join(dir, "../adds-list"), "");
      const { status, out } = verify(["--resume"]);
      expect(status, out).toBe(1);
      expect(out).toContain("  - [ ] ?? added.ts");
    });
  });
  it("holds HEAD to what landed on fork/main and was merged in after the target", () => {
    const [mine, landed, late] = ["own/mine.ts", "pkgs/b/landed.test.ts", "pkgs/b/late.test.ts"];
    const B = "pkgs/b/b.test.ts";
    const builds = 'it("builds", "pass");\n';
    mergedRepo(
      ({ git, write, commit, log, verify }) => {
        const upgrade = git("rev-parse", "HEAD");
        git("switch", "-qc", "upgrade/6952");
        // It lands on the fork as it was before the merge, and takes a file of it away.
        git("switch", "-q", "fork/main");
        git("reset", "-q", "--hard", `${upgrade}^1`);
        git("rm", "-q", "own/old.test.ts");
        commit("(fork) landed meanwhile", {
          [mine]: "export const mine = 2;\n",
          [landed]: 'it("landed", "pass");\n',
          [late]: 'it("stays", "pass");\n',
          [B]: `${builds}it("landed too", "pass");\n`,
        });
        // One merge of two heads, and fork/main is not the first of them.
        git("switch", "-qc", "beside", upgrade);
        commit("(fork) beside it", { "beside.ts": "" });
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "-s", "ours", "-m", "(fork) loses it all", "beside", "fork/main");
        const none = verify([]);
        expect(none.status, none.out).toBe(1);
        for (const one of [landed, late, mine, `${B}::landed too`])
          expect(none.out.split(`  - [ ] ${one}\n`), one).toHaveLength(2);
        expect(logged(log)).toEqual([]);

        // Merged as it should be, what landed is what the runs compare with, and what it dropped is gone.
        git("reset", "-q", "--hard", upgrade);
        git("merge", "-q", "--no-ff", "-m", "(fork) takes it in", "fork/main");
        // It lands once more, with a branch of its own whose file it then took away: the last is the old head.
        git("switch", "-qc", "tried", "fork/main");
        commit("(fork) try it", { "own/tried.ts": "" });
        git("switch", "-q", "fork/main");
        git("merge", "-q", "--no-ff", "-m", "(fork) takes the try", "tried");
        git("rm", "-q", "own/tried.ts");
        commit("(fork) landed again", {
          [late]: 'submit("late", "gated");\nit("stays", "pass");\n',
        });
        const again = git("rev-parse", "HEAD");
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "--no-ff", "-m", "(fork) takes that in", "fork/main");
        const whole = verify([]);
        expect(whole.status, whole.out).toBe(0);
        expect(whole.out).toContain(
          `- fork/main moved on to ${again.slice(0, 11)} before the upgrade was on it`,
        );
        write("gate", "");
        commit("(fork) a gate");
        const gated = verify([]);
        expect(gated.status, gated.out).toBe(1);
        expect(gated.out).toContain(`${late}::late: ran before the merge\n`);
        // What the upgrade had of its own by then a merge can lose, and a commit may take away.
        for (const how of [["--no-commit"], ["-m", "(fork) takes it in"]]) {
          git("reset", "-q", "--hard", upgrade);
          commit("(fork) a fix", { "own/fix.ts": "" });
          git("merge", "-q", "--no-ff", ...how, "fork/main");
          git("rm", "-qf", "own/fix.ts");
          git("commit", "-q", "-m", "(fork) without the fix");
          const { status, out } = verify([]);
          expect(status, out).toBe(how.length === 1 ? 1 : 0);
          if (status === 1) expect(out).toMatch(/lost since the merge [^]*- \[ \] own\/fix\.ts\n/);
        }

        // A branch of the upgrade itself, or of upstream, is no old head: it lacks what the merge lost.
        git("branch", "-qf", "fork/main", `${upgrade}^1`);
        for (const from of ["HEAD", OLD]) {
          git("reset", "-q", "--hard", upgrade);
          git("rm", "-q", mine);
          commit("(fork) loses one");
          git("switch", "-qC", "side", from);
          commit("(fork) on the side", { "side.ts": "" });
          git("switch", "-q", "upgrade/6952");
          git("merge", "-q", "--no-ff", "-m", "(fork) takes it in", "side");
          expect(verify([]).out, from).toContain(`  - [ ] ${mine}\n`);
        }
      },
      {
        upstream: { [B]: builds },
        fork: { [mine]: "export const mine = 1;\n", "own/old.test.ts": 'it("old", "pass");\n' },
      },
    );
  });
  it("says of a merge after the target's which side's edit HEAD has nothing of", () => {
    mergedRepo(
      ({ git, commit, verify }) => {
        const upgrade = git("rev-parse", "HEAD");
        git("switch", "-qc", "side");
        commit("(fork) an edit on the side", { "own/theirs.ts": "2\n" });
        git("switch", "-qc", "upgrade/6952", upgrade);
        commit("(fork) an edit here", { "own/ours.ts": "2\n" });
        git("merge", "-q", "--no-ff", "--no-commit", "side");
        git("checkout", "-q", upgrade, "--", "own");
        commit("(fork) loses both");
        // What lands after gives one of them another name.
        git("switch", "-q", "fork/main");
        git("reset", "-q", "--hard", `${upgrade}^1`);
        git("mv", "own/ours.ts", "own/moved.ts");
        commit("(fork) landed meanwhile");
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "--no-ff", "-m", "(fork) takes that in", "fork/main");
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toMatch(
          /: its edit to these is gone, whole [^\n]*\n\s+- \[ \] own\/theirs\.ts\n/,
        );
        expect(out).toMatch(
          /: the edit made here before it to these is gone, whole [^\n]*\n\s+- \[ \] own\/ours\.ts\n/,
        );
      },
      { fork: { "own/theirs.ts": "theirs 1\n", "own/ours.ts": "ours 1\n" } },
    );
  });
  it("names what a merge on a branch of the upgrade lost, until it is back", () => {
    mergedRepo(({ git, commit, verify }) => {
      const upgrade = git("rev-parse", "HEAD");
      git("switch", "-qc", "upgrade/6952");
      git("branch", "-qf", "fork/main", `${upgrade}^1`);
      git("switch", "-q", "fork/main");
      commit("(fork) landed meanwhile", { "own/landed.ts": "" });
      git("switch", "-q", "upgrade/6952");
      commit("(fork) a fix", { "own/fix.ts": "" });
      const fix = git("rev-parse", "HEAD");
      git("switch", "-qc", "side");
      git("merge", "-q", "-s", "ours", "--no-commit", "fork/main");
      git("rm", "-qf", "own/fix.ts");
      git("commit", "-q", "-m", "(fork) loses both");
      git("switch", "-q", "upgrade/6952");
      git("merge", "-q", "--no-ff", "-m", "(fork) takes the branch in", "side");
      const both = verify([]);
      expect(both.status, both.out).toBe(1);
      expect(both.out).toMatch(/fork's are gone[^\n]*\n\s+- \[ \] own\/landed\.ts\n/);
      expect(both.out).toMatch(/lost since the merge [^\n]*\n\s+- \[ \] own\/fix\.ts\n/);
      // Once it is back, that a merge had lost it is no matter.
      git("checkout", "-q", fix, "--", "own/fix.ts");
      git("checkout", "-q", "fork/main", "--", "own/landed.ts");
      commit("(fork) puts both back");
      const back = verify([]);
      expect(back.status, back.out).toBe(0);
    });
  });
  it("does not take a branch that never landed for the old head", () => {
    mergedRepo(
      ({ git, commit, verify }) => {
        const upgrade = git("rev-parse", "HEAD");
        git("switch", "-qc", "upgrade/6952");
        git("branch", "-qf", "fork/main", `${upgrade}^1`);
        // Cut from the old head, it removes a test.
        git("switch", "-qc", "side", "fork/main");
        git("rm", "-q", "own/old.test.ts");
        commit("(fork) without a test");
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "--no-ff", "-m", "(fork) takes that branch in", "side");
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toContain("  - [ ] own/old.test.ts\n");
      },
      { fork: { "own/old.test.ts": 'it("old", "pass");\n' } },
    );
  });
  it("lets a landing take away what an earlier merge had brought", () => {
    const [mine, old, T] = ["own/mine.ts", "own/old.ts", "pkgs/b/t.test.ts"];
    mergedRepo(
      ({ git, commit, verify }) => {
        const upgrade = git("rev-parse", "HEAD");
        git("switch", "-qc", "upgrade/6952");
        git("branch", "-qf", "fork/main", `${upgrade}^1`);
        const takeIn = (branch: string) => {
          git("switch", "-q", "upgrade/6952");
          git("merge", "-q", "--no-ff", "-m", `(fork) takes ${branch} in`, branch);
        };
        // An edit lands and is reverted, a file goes, a test gets another name, and a branch came in before.
        git("switch", "-qc", "side");
        commit("(fork) on the side", { "own/side.ts": "" });
        takeIn("side");
        git("switch", "-q", "fork/main");
        commit("(fork) landed", { [mine]: "export const mine = 2;\n" });
        takeIn("fork/main");
        git("switch", "-q", "fork/main");
        git("rm", "-q", old);
        commit("(fork) landed again", {
          [mine]: "export const mine = 1;\n",
          [T]: 'it("new name", "pass");\nit("stays", "pass");\n',
        });
        // What a merge of fork/main's own left out is no loss of the upgrade's.
        git("switch", "-qc", "left", "HEAD^1");
        commit("(fork) left out", { "own/left.ts": "" });
        git("switch", "-q", "fork/main");
        git("merge", "-q", "-s", "ours", "-m", "(fork) without it", "left");
        takeIn("fork/main");
        const { status, out } = verify([]);
        expect(status, out).toBe(0);
      },
      {
        fork: {
          [mine]: "export const mine = 1;\n",
          [old]: "",
          [T]: 'it("old name", "pass");\nit("stays", "pass");\n',
        },
      },
    );
  });
  it.each([
    ["what landed", "the fix", "fork/main"],
    ["the upgrade", "what landed", "fork/main"],
    ["a branch of the upgrade", "the fix", "side"],
  ])("names a test lost in a merge where %s had moved its file", (mover, lost, other) => {
    const [was, is] = ["pkgs/b/was.test.ts", "pkgs/b/is.test.ts"];
    const five = [1, 2, 3, 4, 5].map((at) => `it("test ${at}", "pass");\n`).join("");
    mergedRepo(
      ({ git, commit, verify }) => {
        const upgrade = git("rev-parse", "HEAD");
        git("switch", "-qc", "upgrade/6952");
        git("branch", "-qf", "fork/main", `${upgrade}^1`);
        git("branch", "-q", "side");
        for (const [branch, side] of [
          [other, other === "side" ? "a branch of the upgrade" : "what landed"],
          ["upgrade/6952", "the upgrade"],
        ] as const) {
          git("switch", "-q", branch);
          if (side === mover) git("mv", was, is);
          commit(
            `(fork) ${side}`,
            side === mover
              ? { [is]: `it("the mover's", "pass");\n${five}` }
              : { [was]: `${five}it("${lost}", "pass");\n` },
          );
        }
        git("merge", "-q", "--no-ff", "--no-commit", other);
        commit("(fork) takes it in, without two tests", { [is]: five });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        for (const one of [lost, "the mover's"]) expect(out).toContain(`  - [ ] ${is}::${one}\n`);
        // Another name for the file brings no test back, and hides none that is.
        const later = "pkgs/b/later.test.ts";
        const all = `${five}it("${lost}", "pass");\nit("the mover's", "pass");\n`;
        git("mv", is, later);
        commit("(fork) move it again");
        expect(verify([]).out).toContain(`  - [ ] ${is}::${lost}\n`);
        commit("(fork) put both back there", { [later]: all });
        expect(verify([]).out).not.toContain(`${is}::`);
        git("reset", "-q", "--hard", "HEAD~2");
        commit("(fork) put both back", { [is]: all });
        // That the upgrade gave a file of the fork's another name is named on its own.
        const meant = mover === "what landed" ? [] : ["--dropped", was];
        const back = verify(meant);
        expect(back.status, back.out).toBe(0);
        if (mover !== "what landed") return;
        // Where the merge has it, a commit may take away what is the upgrade's own.
        git("reset", "-q", "--soft", "HEAD^1");
        git("commit", "-q", "--amend", "--no-edit");
        commit("(fork) without it", { [is]: `${five}it("the mover's", "pass");\n` });
        expect(verify([]).status).toBe(0);
      },
      { fork: { [was]: five } },
    );
  });
  it("compares with the head that landed, by GitHub's run of that one", () => {
    const [T, ROWS] = ["pkgs/a/t.test.ts", "pkgs/a/rows.txt"];
    mergedRepo(
      ({ git, commit, verify, onGitHub }) => {
        const upgrade = git("rev-parse", "HEAD");
        const ran = (...rows: string[]) => [
          {
            name: "Packages",
            files: {
              "pkgs/a/must.test.ts": { "guard > holds": "passed" },
              "pkgs/a/a.test.ts": { adds: "passed" },
              "pkgs/b/b.test.ts": { builds: "passed" },
              [T]: Object.fromEntries(rows.map((row) => [`row ${row}`, "passed"])),
            },
          },
        ];
        onGitHub(ran("one"), {}, `${upgrade}^1`);
        git("switch", "-qc", "upgrade/6952");
        git("branch", "-qf", "fork/main", `${upgrade}^1`);
        git("switch", "-q", "fork/main");
        commit("(fork) landed meanwhile", { [ROWS]: "one\nlanded\n" });
        onGitHub(ran("one", "landed"), { databaseId: 9 }, "fork/main");
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "--no-ff", "-m", "(fork) takes it in", "fork/main");
        commit("(fork) loses the row", { [ROWS]: "one\n" });
        onGitHub(ran("one"));
        const { status, out } = verify(["--dropped", ROWS]);
        expect(status, out).toBe(1);
        expect(out.slice(out.indexOf("verify FAILED:"))).toContain(`${T}::row landed: ran before`);
      },
      { fork: { [T]: 'it("row %s", "rows");\n', [ROWS]: "one\n" } },
    );
  });
  it.each([
    ["is the upgrade too", "HEAD"],
    ["never moved on", "first"],
    ["is between two landings", "landing"],
  ])(
    "finds the old head once the upgrade is on origin's fork/main, where the one here %s",
    (_, here) => {
      mergedRepo(({ git, commit, verify }) => {
        const upgrade = git("rev-parse", "HEAD");
        git("branch", "-q", "first", `${upgrade}^1`);
        git("switch", "-qc", "upgrade/6952");
        git("switch", "-q", "fork/main");
        git("reset", "-q", "--hard", "first");
        commit("(fork) landed meanwhile", { "own/landing.ts": "" });
        git("branch", "-q", "landing");
        commit("(fork) landed again", { "own/landed.ts": "" });
        const landed = git("rev-parse", "HEAD");
        git("push", "-q", "origin", "fork/main");
        git("reset", "-q", "--hard", "first");
        // A head it was moved away from again, which nothing took in, was never the fork's.
        commit("(fork) taken back", { "own/stray.ts": "" });
        const stray = git("rev-parse", "HEAD");
        git("switch", "-q", "upgrade/6952");
        git("branch", "-qf", "fork/main", "first");
        git("merge", "-q", "--no-ff", "-m", "(fork) takes it in", landed);
        const says = `- fork/main moved on to ${landed.slice(0, 11)} before the upgrade was on it`;
        const before = verify([]);
        expect(before.status, before.out).toBe(0);
        expect(before.out).toContain(says);

        git("update-ref", "refs/remotes/origin/fork/main", stray);
        git("push", "-q", "origin", "HEAD:refs/heads/fork/main");
        git("branch", "-qf", "fork/main", here);
        git("rm", "-q", "own/landed.ts", "own/landing.ts");
        commit("(fork) a fix that loses both");
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toContain(says);
        expect(out).not.toContain("is an old head too");
        for (const one of ["own/landed.ts", "own/landing.ts"])
          expect(out).toContain(`  - [ ] ${one}\n`);
      });
    },
  );
  it("holds HEAD to two old heads of which neither has the other", () => {
    mergedRepo(
      ({ dir, git, write, commit, sync, verify }) => {
        // The target was merged into a commit that origin lacked, and origin moved on beside it.
        const origin = git("rev-parse", "HEAD^1");
        git("reset", "-q", "--hard", origin);
        const [theirs, ours] = ["1\n2\n3\n4\n5\n", "here\n2\n3\n4\n5\n"];
        commit("(fork) not pushed yet", { "own/here.ts": "", "theirs.ts": ours });
        const first = git("rev-parse", "HEAD");
        const merged = sync(["merge", "--target", NEW], { MERGIRAF: fakeMergiraf(dir) });
        expect(merged.status, merged.out).toBe(0);
        write("own/upgrade.ts", "");
        git("add", "-A");
        git("commit", "-q", "--amend", "--no-edit");
        const upgrade = git("rev-parse", "HEAD");
        const lose = (file: string, files: Readonly<Record<string, string>> = {}) => {
          if (Object.keys(files).length === 0) git("rm", "-q", file);
          commit("(fork) loses one", files);
          const { status, out } = verify([]);
          expect(status, out).toBe(1);
          expect(out).toContain(`  - [ ] ${file}\n`);
          git("reset", "-q", "--hard", "HEAD^1");
        };
        // Origin behind it is no old head.
        lose("own/here.ts");

        git("switch", "-qc", "there", origin);
        git("rm", "-q", "own/old.ts");
        commit("(fork) landed meanwhile", { "own/there.ts": "" });
        const there = git("rev-parse", "HEAD");
        git("push", "-q", "origin", "there:fork/main");
        git("switch", "-q", "fork/main");
        git("merge", "-q", "--no-ff", "-m", "(fork) takes it in", "there");
        expect(git("merge-base", upgrade, "there")).toBe(origin);
        // What one of them took away the other does not ask for.
        const both = verify([]);
        expect(both.status, both.out).toBe(0);
        expect(both.out).toContain(
          `- ${first.slice(0, 11)} is an old head too, and ${there.slice(0, 11)} lacks it`,
        );
        lose("own/here.ts");
        lose("theirs.ts", { "theirs.ts": theirs });
        // What the upgrade's own merge had added, a commit may take away.
        git("rm", "-q", "own/upgrade.ts");
        commit("(fork) without it");
        const without = verify([]);
        expect(without.status, without.out).toBe(0);
        // A clone made since then has seen nothing of origin's but where it is.
        NodeFS.rmSync(NodePath.join(dir, ".git/logs/refs/remotes/origin/fork/main"));
        lose("own/there.ts");
      },
      { upstream: { "theirs.ts": "1\n2\n3\n4\n5\n" }, fork: { "own/old.ts": "" } },
    );
  });
  it("names what landed where a commit after a sound merge puts the upgrade's own copy back", () => {
    const lines = (first: string, last: string) => `${first}\n2\n3\n4\n5\n6\n7\n8\n${last}\n`;
    const files = ["own/back.ts", "own/mine.ts", "theirs.ts"];
    mergedRepo(
      ({ git, commit, verify }) => {
        const upgrade = git("rev-parse", "HEAD");
        git("switch", "-qc", "upgrade/6952");
        git("switch", "-q", "fork/main");
        git("reset", "-q", "--hard", `${upgrade}^1`);
        git("rm", "-q", "own/back.ts");
        commit("(fork) landed meanwhile", {
          "own/mine.ts": "export const mine = 2;\n",
          "theirs.ts": lines("fork", "landed"),
        });
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "--no-ff", "-m", "(fork) takes it in", "fork/main");
        const sound = verify([]);
        expect(sound.status, sound.out).toBe(0);
        git("checkout", "-q", upgrade, "--", ...files);
        commit("(fork) a fix that loses it");
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const listed = files.map((file) => `\\s+- \\[ \\] ${file}\\n`).join("");
        expect(out).toMatch(
          new RegExp(`the fork's edit to these is gone, whole [^\\n]*\\n${listed}`),
        );
      },
      {
        upstream: { "theirs.ts": lines("1", "9") },
        fork: {
          "own/back.ts": "export const back = 1;\n",
          "own/mine.ts": "export const mine = 1;\n",
          "theirs.ts": lines("fork", "9"),
        },
      },
    );
  });
  it("lets a commit take what landed in the place of the upgrade's own", () => {
    mergedRepo(
      ({ git, write, commit, verify }) => {
        write("a.ts", "export const a = 'both';\n");
        git("commit", "-qa", "--no-edit");
        git("switch", "-qc", "upgrade/6952");
        git("switch", "-q", "fork/main");
        git("reset", "-q", "--hard", "HEAD^1");
        commit("(fork) landed meanwhile", { "a.ts": "export const a = 2;\n" });
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "-s", "ours", "--no-commit", "fork/main");
        commit("(fork) takes it in", { "a.ts": "export const a = 'all three';\n" });
        commit("(fork) as it landed", { "a.ts": "export const a = 2;\n" });
        const { status, out } = verify([]);
        expect(status, out).toBe(0);
      },
      { leaves: ["a.ts"] },
    );
  });
  it("lets through what a landing took away too, and what a branch of the upgrade did", () => {
    const [mine, old, T] = ["own/mine.ts", "own/old.ts", "pkgs/b/t.test.ts"];
    const titles = (...names: string[]) => names.map((name) => `it("${name}", "pass");\n`).join("");
    mergedRepo(
      ({ git, commit, verify }) => {
        const upgrade = git("rev-parse", "HEAD");
        git("switch", "-qc", "upgrade/6952");
        git("branch", "-qf", "fork/main", `${upgrade}^1`);
        const takeIn = (branch: string, ...how: string[]) =>
          git("merge", "-q", "--no-ff", "-m", `(fork) takes ${branch} in`, ...how, branch);
        // A merge leaves out an edit, a file and a test; the next landing has none of them either.
        git("switch", "-q", "fork/main");
        commit("(fork) landed", { [mine]: "export const mine = 2;\n" });
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "-s", "ours", "--no-commit", "fork/main");
        git("rm", "-qf", old);
        commit("(fork) takes it in without them", { [T]: titles("stays") });
        const left = verify([]);
        expect(left.status, left.out).toBe(1);
        for (const one of [mine, old, `${T}::goes`]) expect(left.out).toContain(`  - [ ] ${one}\n`);
        git("switch", "-q", "fork/main");
        git("rm", "-q", old);
        commit("(fork) landed again", {
          [mine]: "export const mine = 1;\n",
          [T]: titles("stays"),
        });
        git("switch", "-q", "upgrade/6952");
        takeIn("fork/main");
        const landed = verify([]);
        expect(landed.status, landed.out).toBe(0);

        // Two branches each take in what landed, and one of them then drops what is the upgrade's own.
        git("reset", "-q", "--hard", upgrade);
        const U = "pkgs/b/u.test.ts";
        commit("(fork) of the upgrade's own", { "own/new.ts": "", [U]: titles("stays", "goes") });
        // As old as the target's merge: `git merge-base` then takes what landed, which has neither.
        const then = git("show", "-s", "--format=%cI", upgrade);
        git("commit", "-q", "--amend", "--no-edit", `--date=${then}`);
        git("rebase", "-q", "--force-rebase", "--committer-date-is-author-date", "HEAD^");
        git("switch", "-qc", "side");
        takeIn("fork/main");
        git("rm", "-q", "own/new.ts");
        commit("(fork) drops them", { [U]: titles("stays") });
        git("switch", "-q", "upgrade/6952");
        commit("(fork) of its own", { "own/more.ts": "" });
        takeIn("fork/main");
        takeIn("side");
        expect(git("merge-base", "HEAD^1", "side")).toBe(git("rev-parse", "fork/main"));
        const crossed = verify([]);
        expect(crossed.status, crossed.out).toBe(0);

        // A merge loses a test in a file that its branch moved; the landing drops it where the file was.
        git("reset", "-q", "--hard", upgrade);
        git("switch", "-qc", "mover");
        git("mv", T, "pkgs/b/moved.test.ts");
        commit("(fork) moves it", {});
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "--no-ff", "--no-commit", "mover");
        commit("(fork) takes it in without a test", { "pkgs/b/moved.test.ts": titles("stays") });
        takeIn("fork/main");
        const moved = verify(["--dropped", T]);
        expect(moved.status, moved.out).toBe(0);

        // Here the landing moved it, and has the one of the two lost tests that it did not drop.
        git("reset", "-q", "--hard", upgrade);
        git("switch", "-qc", "other");
        commit("(fork) of another branch", { "own/other.ts": "" });
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "--no-ff", "--no-commit", "other");
        commit("(fork) takes it in without either test", { [T]: "// none\n" });
        git("switch", "-q", "fork/main");
        git("mv", T, "pkgs/b/landed.test.ts");
        commit("(fork) landed elsewhere", {});
        git("switch", "-q", "upgrade/6952");
        expect(() => takeIn("fork/main")).toThrow();
        commit("(fork) takes fork/main in", { "pkgs/b/landed.test.ts": "// none\n" });
        const elsewhere = verify([]);
        expect(elsewhere.status, elsewhere.out).toBe(1);
        expect(elsewhere.out).toContain(`  - [ ] ${T}::stays\n`);
        expect(elsewhere.out).not.toContain("::goes");
      },
      { fork: { [mine]: "export const mine = 1;\n", [old]: "", [T]: titles("stays", "goes") } },
    );
  });
  it("names a file of the fork's that git moved with a folder upstream renamed, and HEAD has nowhere", () => {
    const three = (at: string) =>
      Object.fromEntries([1, 2, 3].map((one) => [`${at}/${one}.ts`, `export const n = ${one};\n`]));
    mergedRepo(
      ({ git, write, verify }) => {
        expect(git("status", "--porcelain")).toContain("now/own.ts");
        git("rm", "-qf", "now/own.ts", "now/own.test.ts");
        write("was/own.test.ts", 'it("stays", "pass");\n');
        git("add", "-A");
        git("commit", "-q", "--no-verify", "--no-edit");
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toContain("  - [ ] was/own.ts\n");
        expect(out).toContain("  - [ ] was/own.test.ts::goes\n");
      },
      {
        upstream: three("was"),
        fork: {
          "was/own.ts": "export const own = 1;\n",
          "was/own.test.ts": 'it("stays", "pass");\nit("goes", "pass");\n',
        },
        nextDrops: Object.keys(three("was")),
        next: three("now"),
        leaves: ["now/own.ts", "now/own.test.ts"],
      },
    );
  });
  it("tells how the target's merge was settled from what it merged, not from what landed since", () => {
    mergedRepo(
      ({ git, write, commit, verify }) => {
        write("a.ts", "export const a = 'fork';\n");
        git("commit", "-qa", "--no-edit");
        git("switch", "-qc", "upgrade/6952");
        // What lands takes upstream's text: seen from there, nothing was in conflict.
        git("switch", "-q", "fork/main");
        git("reset", "-q", "--hard", "HEAD^1");
        commit("(fork) landed meanwhile", { "a.ts": "export const a = 2;\n" });
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "--no-ff", "-m", "(fork) takes it in", "fork/main");
        const { status, out } = verify([]);
        expect(status, out).toBe(0);
        expect(out).toContain("  - [ ] a.ts: kept as the fork's\n");
      },
      { leaves: ["a.ts"] },
    );
  });
  it("gives its verdict before it removes a worktree, and passes where one cannot be removed", () => {
    mergedRepo(
      ({ git, verify }) => {
        const { status, stdout } = verify([]);
        expect(status, stdout).toBe(0);
        const verdict = stdout.indexOf("push: git push origin");
        expect(verdict).toBeGreaterThan(0);
        expect(stdout.indexOf("Could not remove ")).toBeGreaterThan(verdict);
        expect(stdout).toMatch(
          /Could not remove [^\n]*-verify-6952 \([^]*?locked[^]*?: git worktree remove -f -f /,
        );
        // The other one goes all the same.
        expect(git("worktree", "list").split("\n")).toHaveLength(2);
      },
      {
        upstream: {
          "pkgs/b/theirs.test.ts": 'it("never worked", "fail");\nit("locks", "locks");\n',
        },
      },
    );
  });
  it("says to delete the folder itself where git has let go of a worktree it could not remove", () => {
    mergedRepo(
      ({ dir, verify }) => {
        const left = NodePath.join(dir, "../work-verify-6952");
        const stuck = NodePath.join(left, "node_modules/stuck");
        try {
          const { status, stdout } = verify([]);
          expect(status, stdout).toBe(0);
          expect(NodeFS.existsSync(stuck)).toBe(true);
          expect(stdout).toMatch(
            /Could not remove [^\n]*: git no longer lists it, so move or delete/,
          );
          expect(stdout).not.toContain("git worktree remove -f -f");
          expect(verify(["--resume"]).status).toBe(0);
        } finally {
          NodeFS.chmodSync(stuck, 0o755);
        }
      },
      {
        upstream: {
          "pkgs/b/theirs.test.ts": 'it("never worked", "fail");\nit("sticks", "sticks");\n',
        },
      },
    );
  });
  it("does not ask for a test file the fork had dropped before the merge", () => {
    mergedRepo(({ dir, git, write, commit, sync, verify }) => {
      git("reset", "-q", "--hard", "HEAD^1");
      git("rm", "-q", "pkgs/b/b.test.ts");
      commit("(fork) drop a test");
      const merged = sync(["merge", "--target", NEW], { MERGIRAF: fakeMergiraf(dir) });
      expect(merged.status, merged.out).toBe(0);
      // What git leaves there for a moment, while `preview` or `surface` merges beside it, is nobody's change.
      write(".merge_file_a1B2c3", "");
      const { status, out } = verify([]);
      expect(status, out).toBe(0);
      // An untracked file is in no commit the runs would then vouch for.
      write("stray.txt", "");
      const stray = verify(["--resume"]);
      expect(stray.status).toBe(2);
      expect(stray.out).toContain("untracked files");
      // Nor is a file git's own but by that name in that place.
      for (const file of ["pkgs/.merge_file_a1B2c3", ".merge_file_a1B2c3d"]) {
        git("clean", "-qfd");
        write(file, "");
        expect(verify(["--resume"]).out, file).toContain("untracked files");
      }
    });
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
  it("stops before the suite on a route tree its generator writes otherwise, or does not write", () => {
    const tree = "apps/web/src/routeTree.gen.ts";
    mergedRepo(
      ({ dir, git, commit, log, verify }) => {
        const stopped = () => {
          const { status, out } = verify([]);
          expect(status, out).toBe(1);
          expect(out).toContain("verify stopped before check:changed and the suite");
          expect(logged(log)).toEqual([]);
          return out;
        };
        // The merge kept the fork's tree, which lacks the route upstream added.
        expect(git("show", `HEAD:${tree}`)).toBe("catch-up.tsx\nindex.tsx");
        const stale = stopped();
        expect(stale).toContain(`- [ ] ${tree}: kept as the fork's`);
        expect(stale).toContain(`- [ ] ${tree} was not what its generator writes; it is now`);
        expect(stale).not.toContain("did not write");
        expect(git("status", "--porcelain")).toBe(`M ${tree}`);
        commit("(fork) the route tree");
        expect(git("show", `HEAD:${tree}`)).toBe("catch-up.tsx\nindex.tsx\nnew.tsx");
        const { status, out } = verify([]);
        expect(status, out).toBe(0);

        // With the fork's route gone its line in the tree is too, which needs no word of its own.
        const route = "apps/web/src/routes/catch-up.tsx";
        git("rm", "-q", route);
        commit("(fork) a route less", { [tree]: "index.tsx\nnew.tsx\n" });
        const less = verify(["--dropped", route]);
        expect(less.status, less.out).toBe(0);

        NodeFS.writeFileSync(log, "");
        commit("(fork) two routes at one path", { "apps/web/src/routes/broken.tsx": "" });
        expect(stopped()).toContain(`did not write ${tree}`);
        expect(git("status", "--porcelain")).toBe("");
        expect(read(NodePath.join(dir, tree))).toContain("new.tsx");
      },
      {
        fork: { "apps/web/src/routes/catch-up.tsx": "", [tree]: "catch-up.tsx\nindex.tsx\n" },
        next: { "apps/web/src/routes/new.tsx": "", [tree]: "index.tsx\nnew.tsx\n" },
      },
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
  it("asks the target about what fails only alone, and of two packages' runs of a file keeps the worse", () => {
    mergedRepo(
      ({ commit, log, verify }) => {
        commit("(fork) two files that b's run takes in too", {
          "shared/a.test.ts": 'it("in a", "a");\n',
          "shared/b.test.ts": 'it("in b", "b");\n',
          "pkgs/a/also": "shared/a.test.ts\nshared/b.test.ts\n",
          "pkgs/b/also": "shared/a.test.ts\nshared/b.test.ts\n",
        });
        const { status, out } = verify([]);
        expect(status).toBe(1);
        expect(out).toMatch(/1 of upstream's own:[^\n]*\n[^\n]*lonely\.test\.ts > alone/);
        expect(out).toMatch(/1 unsteady:[^\n]*\n[^\n]*lonely\.test\.ts > beside others/);
        // One that writes no report alone is asked of the target, and cleared by neither.
        expect(out).toContain("== pkgs/a/vanishes.test.ts alone at HEAD: no report (exit 137)");
        expect(logged(log)).toContain("run a pkgs/a/vanishes.test.ts at the target");
        expect(out).toMatch(/3 new failures:[^\n]*\n[^\n]*a: pkgs\/a\/vanishes\.test\.ts > goes/);
        // Each fails in one package and passes in the other, whichever ran last. The target has
        // neither, so it is not asked.
        expect(logged(log).filter((run) => /shared.*at the target/.test(run))).toEqual([]);
        for (const failure of ["b: shared/a.test.ts > in a", "a: shared/b.test.ts > in b"])
          expect(out.slice(out.indexOf("3 new failures"))).toContain(`- [ ] ${failure}`);
      },
      {
        upstream: {
          "pkgs/a/lonely.test.ts": 'it("beside others", "crowded");\nit("alone", "lonely");\n',
          "pkgs/a/vanishes.test.ts": 'it("goes", "vanishes");\n',
        },
      },
    );
  });
  it("does not pass a package that wrote no report, and runs that one again on --resume", () => {
    mergedRepo(({ commit, log, verify }) => {
      commit("(fork) a crash", {
        "pkgs/b/dies.test.ts": 'it("dies", "dies");\n',
        "stray/s.test.ts": 'it("strays", "pass");\n',
      });
      const { status, out } = verify([]);
      expect(status).toBe(1);
      expect(out).toContain("- [ ] b: wrote no report: read its output above");
      expect(out).toMatch(/== b exited 137 after \d+ s: no report\n.*Killed: 9/);
      expect(out).toMatch(/== a exited 0 after \d+ s: 2 files, 2 tests, 0 files failed/);
      // What b would have run is its own failure, never files no package runs.
      expect(logged(log)).toEqual(expect.arrayContaining(["check", "run a", "run b"]));
      expect(logged(log)).toHaveLength(3);
      NodeFS.writeFileSync(log, "");
      const resumed = verify(["--resume"]);
      expect(resumed.status).toBe(1);
      expect(resumed.out).not.toContain("starts over");
      expect(logged(log)).toEqual(["run b"]);
      // Its name lets it pass, as it was read: not run again, and still not the files it says nothing of.
      NodeFS.writeFileSync(log, "");
      const named = verify(["--resume", "--dropped", "b"]);
      expect(named.status).toBe(1);
      expect(named.out).not.toContain("- [ ] b: wrote no report: read");
      expect(named.out).toMatch(
        /3 test files never ran:[^\n]*\n {2}- \[ \] pkgs\/b\/b\.test\.ts\n {2}- \[ \] pkgs\/b\/dies\.test\.ts\n {2}- \[ \] stray\/s\.test\.ts\n/,
      );
      expect(logged(log)).toEqual([]);
      expect(verify([]).out).toContain("A run of this commit is saved; this one starts over");
      expect(logged(log)).toHaveLength(3);
    });
  });
  it("counts a file's tests as run when it loads by itself alone", () => {
    mergedRepo(({ commit, verify }) => {
      commit("(fork) one that is unsteady", {
        "pkgs/a/must.test.ts":
          'throw crowded;\ndescribe("guard", () => {\n  it("holds", "pass");\n});\n',
      });
      const { status, out } = verify([]);
      expect(status, out).toBe(0);
      expect(out).toMatch(/1 unsteady:[^\n]*\n[^\n]*must\.test\.ts: Error: it does not load/);
    });
  });
  it("counts an error that names no file against the one file that ran alone", () => {
    mergedRepo(({ commit, verify }) => {
      commit("(fork) one that leaves an error behind", {
        "pkgs/a/new.test.ts": 'it("starts", "strays");\n',
      });
      const { status, out } = verify([]);
      expect(status, out).toBe(1);
      expect(out).toMatch(
        /1 new failures:[^\n]*\n[^\n]*new\.test\.ts: it ran alone: an error outside every test that names no file: Error: loose\n/,
      );
    });
  });
  it("sorts each error outside the tests by itself, beside another one or a failed test", () => {
    const files = {
      "pkgs/a/loose.test.ts": 'it("theirs", "outside");\n',
      "pkgs/a/hook.test.ts": 'it("theirs", "hook");\n',
      "pkgs/a/red.test.ts": 'it("theirs", "fail");\n',
    };
    mergedRepo(
      ({ commit, verify }) => {
        const known = verify([]);
        expect(known.status, known.out).toBe(0);
        const ours = Object.entries({
          ...files,
          "pkgs/a/red.test.ts": 'it("theirs", "fail");\nit("ours", "hook");\n',
        });
        commit(
          "(fork) one more error in each",
          Object.fromEntries(
            ours.map(([file, text]) => [
              file,
              text.includes("ours") ? text : `${text}it("ours", "outside");\n`,
            ]),
          ),
        );
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const sorted = out.slice(out.indexOf("== The suite, sorted"));
        expect(sorted).toMatch(
          /3 of upstream's own:[^\n]*\n[^\n]*hook\.test\.ts: in "group": Error: theirs\n[^\n]*loose\.test\.ts: outside every test: Error: theirs\n[^\n]*red\.test\.ts > theirs: Error: theirs\n/,
        );
        expect(sorted).toMatch(
          /1 new failures:[^\n]*\n[^\n]*red\.test\.ts: in "group": Error: ours\n/,
        );
        for (const [file, there] of [
          ["pkgs/a/hook.test.ts", 'in "group": Error: theirs'],
          ["pkgs/a/loose.test.ts", "outside every test: Error: theirs"],
        ] as const)
          expect(sorted).toContain(
            `- [ ] ${file}: outside every test: Error: ours (there: ${there})\n`,
          );
      },
      { upstream: files },
    );
  });
  it("stops when git does not give a file it has, and never reads it as none", () => {
    mergedRepo(({ dir, commit, verify, onGitHub }) => {
      const file = "pkgs/a/a.test.ts";
      commit("(fork) a note", { [file]: 'it("adds", "pass");\n// The fork\'s.\n' });
      onGitHub([], {}, "HEAD^1");
      NodeFS.writeFileSync(
        NodePath.join(dir, "../github/git"),
        `#!/bin/sh
case "$*" in "show "*:${file}) echo "no memory" >&2; exit 128 ;; esac
PATH='${process.env.PATH}' exec git "$@"
`,
        { mode: 0o755 },
      );
      const { status, out } = verify([]);
      expect(status, out).toBe(1);
      expect(out).toContain("no memory");
      expect(out).not.toContain("They pass.");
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
      expect(failed).toContain("must run, and did not: pkgs/a/must.test.ts > guard: 1 did not run");
      expect(out).toContain("b: pkgs/b/b.test.ts: outside every test: Error: builds");
      // "Its output is above": check:changed's as it came, a failed run's once at its end.
      expect(out).toContain("> vp check  FAIL");
      expect(out.split("Vitest's own words")).toHaveLength(3);
      expect(failed).toContain("1 new failures");
    });
  });
  it("passes check:changed when nothing it checks changed, not when it broke off or failed on two", () => {
    mergedRepo(({ commit, verify }) => {
      const script = (text: string) => {
        commit("(fork) another check:changed", { "scripts/check-changed.ts": text });
        return verify([]);
      };
      const passed = script("");
      expect(passed.status, passed.out).toBe(0);
      const broken = script("process.exit(3);\n");
      expect(broken.status).toBe(1);
      expect(broken.out).toContain("- [ ] check:changed failed (its output is above)");
      const two = script(
        'console.log("check:changed summary\\n  FAIL  i18n  0.1s\\n  FAIL  knip  0.1s");\nprocess.exit(1);\n',
      );
      expect(two.status).toBe(1);
      expect(two.out).toContain("check:changed failed: i18n, knip");
    });
  });
  it("passes a failed i18n check only for the fork's own copy, in catalogs it never edits", () => {
    mergedRepo(
      ({ git, write, commit, verify }) => {
        for (const app of APPS) write(`${app}/node_modules/gt/bin/main.js`, fakeGt());
        const run = (copy: string) => {
          commit("(fork) copy", { "apps/web/src/copy.ts": copy });
          const { status, out } = verify([]);
          // Reading the drift leaves the catalogs as they are committed.
          expect(git("diff", "--name-only")).toBe("");
          return { status, out };
        };
        const own = run('m("Settings");\nm("Show parked");\n');
        expect(own.status, own.out).toBe(0);
        expect(own.out).toContain("apps/web: 1 new catalog key(s), each the fork's own copy");
        const lost = run('m("Show parked");\n');
        expect(lost.status).toBe(1);
        expect(lost.out).toContain("apps/web: the source no longer has 1 catalog key(s): Settings");
        const broken = run('m("Settings");\n// no such tag\n');
        expect(broken.status).toBe(1);
        expect(broken.out).toContain("apps/web: gt generate failed: gt: cannot parse");
      },
      { upstream: catalogs() },
    );
  });
  it("fails an i18n check that leaves catalog files behind, or whose committed catalogs the fork edits", () => {
    mergedRepo(
      ({ dir, git, write, commit, verify }) => {
        for (const app of APPS) write(`${app}/node_modules/gt/bin/main.js`, fakeGt());
        const run = (copy: string, files: Readonly<Record<string, string>> = {}) => {
          commit("(fork) copy", { "apps/web/src/copy.ts": copy, ...files });
          const { status, out } = verify([]);
          expect(git("diff", "--name-only")).toBe("");
          return { status, out };
        };
        const stray = run('m("Settings");\n// stray\n');
        expect(stray.status).toBe(1);
        expect(stray.out).toContain("generating left catalog files behind");
        NodeFS.rmSync(NodePath.join(dir, "apps/web/src/i18n/translations/de.json"));
        const edited = run('m("Settings");\nm("Show parked");\n', {
          [catalog("apps/web")]: '{"Settings":"Settings","Show parked":"Show parked"}',
        });
        expect(edited.status).toBe(1);
        expect(edited.out).toContain(
          `the fork changes committed catalogs, which it never should:\n${catalog("apps/web")}`,
        );
      },
      { upstream: catalogs() },
    );
  });
  it("says which catalog is not where it was, and fails", () => {
    mergedRepo(
      ({ verify }) => {
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toContain(`no catalog at ${catalog("apps/web")}: did upstream move it?`);
        expect(out.slice(out.indexOf("verify FAILED:"))).toContain("check:changed failed");
      },
      { upstream: { "apps/web/src/i18n/en.json": "{}" } },
    );
  });
  it("passes a failed step that the target and the old head fail the same way, and not one with a line of the fork's own", () => {
    mergedRepo(
      ({ commit, log, verify }) => {
        const own = verify([]);
        expect(own.status, own.out).toBe(0);
        expect(own.out).toContain(
          "upstream's own, as the target and the old head fail it the same way: check",
        );
        const excused =
          /1 steps of check:changed that fail at \S+ the same way, upstream's own:\n\s+- \[ \] check\n/;
        expect(own.out.slice(own.out.indexOf("== The suite, sorted"))).toMatch(excused);
        expect(logged(log).slice(0, 5)).toEqual([
          "check",
          "install at the target",
          "check at the target",
          "install before the merge",
          "check before the merge",
        ]);
        const resumed = verify(["--resume"]);
        expect(resumed.status, resumed.out).toBe(0);
        expect(resumed.out).toMatch(excused);
        expect(verify([]).out.split("the same way, upstream's own")).toHaveLength(2);
        commit("(fork) one more", {
          // It quotes what a deferred step prints, but for that run's own marker.
          "bad-types.ts":
            "theirs.ts:3:1 no such name\nours.ts:1:1 upstream-sync: deferred to the full suite ",
        });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toContain("upstream-sync: check:changed failed: check\n");
        expect(out.slice(out.indexOf("verify FAILED:"))).toContain("check:changed failed");
        // Upstream's own step excuses no other.
        commit("(fork) another step", {
          "bad-types.ts": "theirs.ts:3:1 no such name",
          "apps/web/src/i18n/en.json": "{}",
        });
        const two = verify([]);
        expect(two.status, two.out).toBe(1);
        expect(two.out).toContain("upstream-sync: check:changed failed: i18n\n");
        expect(two.out).toMatch(excused);
      },
      { upstream: { "bad-types.ts": "theirs.ts:3:1 no such name" } },
    );
  });
  it("does not lay a failed step on the target when the old head passed it, or failed it with a line less", () => {
    const bad = "bad-types.ts";
    const theirs = "theirs.ts:3:1 no such name";
    const other = "other.ts:1:1 no such name";
    for (const old of ["none", other])
      mergedRepo(
        ({ commit, log, verify }) => {
          commit("(fork) lose the mending", { [bad]: `${theirs}\n${other}\n` });
          const { status, out } = verify([]);
          expect(status, out).toBe(1);
          expect(logged(log).slice(0, 5)).toEqual([
            "check",
            "install at the target",
            "check at the target",
            "install before the merge",
            "check before the merge",
          ]);
          const sorted = out.slice(out.indexOf("== The suite, sorted"));
          expect(sorted).not.toContain("the same way, upstream's own");
          expect(sorted).toMatch(
            /- \[ \] 1 steps of check:changed fail as at the target, and did not before the merge[^\n]*\n\s+- \[ \] check\n/,
          );
          // Settled by name, it takes no second run.
          NodeFS.writeFileSync(log, "");
          const accepted = verify(["--resume", "--dropped", "check"]);
          expect(accepted.status, accepted.out).toBe(0);
          expect(logged(log)).toEqual([]);
        },
        { upstream: { [bad]: `${other}\n${theirs}` }, fork: { [bad]: old } },
      );
  });
  it("defers no step for what it prints: this file's own text, nor the marker of an earlier run", () => {
    mergedRepo(({ dir, commit, verify }) => {
      const first = verify([]);
      expect(first.status, first.out).toBe(0);
      const marker = /^upstream-sync: deferred to the full suite .*$/m.exec(first.out)?.[0] ?? "";
      expect(marker).not.toBe("");
      const checks = read(NodePath.join(dir, "scripts/fork/checks.ts"));
      for (const said of [checks, marker]) {
        commit("(fork) a check that prints it", { "bad-types.ts": said });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toContain("upstream-sync: check:changed failed: check\n");
        expect(out.slice(out.indexOf("verify FAILED:"))).toContain("check:changed failed");
      }
    });
  });
  it("puts the route tree back on every way out before its check has ended, and tells all it found", () => {
    const tree = "apps/web/src/routeTree.gen.ts";
    mergedRepo(({ dir, git, commit, verify }) => {
      const parent = NodePath.dirname(dir);
      git("rm", "-q", "pkgs/a/a.test.ts");
      commit("(fork) lose a test, beside a route its tree lacks", {
        "apps/web/src/routes/late.tsx": "",
      });
      const clean = () => expect(git("status", "--porcelain")).toBe("");
      NodeFS.writeFileSync(NodePath.join(parent, "no-list"), "");
      const failed = verify([]);
      expect(failed.status, failed.out).toBe(1);
      expect(failed.out).toMatch(/vp test list failed[^\n]*\na config threw\n/);
      expect(failed.out).toContain("  - [ ] pkgs/a/a.test.ts");
      expect(failed.out).not.toContain("commit it");
      clean();
      NodeFS.rmSync(NodePath.join(parent, "no-list"));

      NodeFS.writeFileSync(NodePath.join(parent, "hold-list"), "");
      expect(stopWhen(dir, [[NodePath.join(parent, "held"), ""]])).toMatchObject({
        signal: "SIGTERM",
      });
      clean();
      NodeFS.rmSync(NodePath.join(parent, "hold-list"));

      NodeFS.rmSync(NodePath.join(dir, "node_modules"), { recursive: true });
      const absent = verify([]);
      expect(absent.status, absent.out).toBe(2);
      expect(absent.out).toContain("vp does not start");
      clean();
      expect(NodeFS.existsSync(NodePath.join(dir, tree))).toBe(true);
    });
  });
  it("puts a catalog back when a signal ends it amid the generator", () => {
    mergedRepo(
      ({ dir, git, write, commit }) => {
        const held = NodePath.join(dir, "..", "held");
        for (const app of APPS) write(`${app}/node_modules/gt/bin/main.js`, fakeGt(held));
        commit("(fork) copy", { "apps/web/src/copy.ts": 'm("Settings");\nm("Show parked");\n' });
        expect(stopWhen(dir, [[held, ""]])).toMatchObject({ signal: "SIGTERM" });
        expect(git("status", "--porcelain")).toBe("");
      },
      { upstream: catalogs() },
    );
  });
  it("runs again on --resume what exited red with a green report", () => {
    mergedRepo(({ dir, log, verify }) => {
      NodeFS.writeFileSync(NodePath.join(dir, "..", "odd-once"), "");
      const { status, out } = verify([]);
      expect(status, out).toBe(1);
      expect(out).toContain("- [ ] b: exited 1 and named no failure: read its output above");
      NodeFS.writeFileSync(log, "");
      const resumed = verify(["--resume"]);
      expect(resumed.status, resumed.out).toBe(0);
      expect(logged(log)).toEqual(["run b"]);
    });
  });
  it("passes a package's error that names no file only by the name its line gives", () => {
    mergedRepo(({ commit, log, verify }) => {
      commit("(fork) one that leaves an error", {
        "pkgs/b/l.test.ts": 'it("litters", "leaves");\n',
      });
      const line =
        "- [ ] b: an error outside every test that names no file: Error: loose: read its output above, then verify --resume, or name it with --dropped 'b'.\n";
      const accepted =
        /== Accepted with --dropped[^\n]*\n {2}- \[ \] b: an error outside every test that names no file: Error: loose\n/;
      // The name accepts what was read: it leaves out no first run, and no other package's again.
      const first = verify(["--dropped", "b"]);
      expect(first.status, first.out).toBe(0);
      expect(first.out).toMatch(accepted);
      for (const args of [["--resume"], ["--resume", "--dropped", "a"]]) {
        NodeFS.writeFileSync(log, "");
        const { status, out } = verify(args);
        expect(status, out).toBe(1);
        expect(out).toContain(line);
        expect(logged(log)).toEqual(["run b"]);
      }
      // A name that took nothing is told, whatever else fails.
      expect(first.out).not.toContain("took nothing");
      expect(verify(["--resume", "--dropped", "a", "--dropped", "b"]).out).toContain(
        "\n--dropped took nothing by these names: 'a'. A name is taken as its line prints it.\n",
      );
      NodeFS.writeFileSync(log, "");
      const { status, out } = verify(["--resume", "--dropped", "b"]);
      expect(status, out).toBe(0);
      expect(logged(log)).toEqual([]);
      expect(out).toMatch(accepted);
    });
  });
  it("runs a test file no package runs once from the root, but none of a vendored repo's", () => {
    mergedRepo(({ commit, log, verify }) => {
      commit("(fork) a stray", {
        "stray/s.test.ts": 'it("strays", "pass");\n',
        ".repos/lib/theirs.test.ts": 'it("is not ours", "pass");\n',
      });
      const { status, out } = verify([]);
      expect(status, out).toBe(0);
      expect(logged(log).at(-1)).toBe("run root stray/s.test.ts");
      commit("(fork) one no run reports", { "unreported/s.test.ts": 'it("hides", "pass");\n' });
      const never = verify([]);
      expect(never.status).toBe(1);
      expect(never.out).toMatch(
        /- \[ \] 1 test files never ran: fix why in a commit[^\n]*\n {2}- \[ \] unreported\/s\.test\.ts/,
      );
    });
  });
  it("asks the target only in a worktree of its own, and goes on in one an ended run left", () => {
    mergedRepo(
      ({ dir, git, commit, log, verify }) => {
        commit("(fork) a fix", { "pkgs/a/new.test.ts": 'it("breaks", "fail");\n' });
        const at = `${dir}-verify-6952`;
        const notes = NodePath.join(at, "notes.md");
        NodeFS.mkdirSync(at);
        NodeFS.writeFileSync(notes, "someone's");
        const blocked = verify([]);
        expect(blocked.status).toBe(2);
        expect(blocked.out).toContain(`${at} is in the way of the target's worktree`);
        expect(read(notes)).toBe("someone's");
        NodeFS.rmSync(at, { recursive: true });

        const noInstall = NodePath.join(dir, "..", "no-install");
        NodeFS.writeFileSync(noInstall, "");
        const uninstalled = verify(["--resume"]);
        expect(uninstalled.status).toBe(2);
        expect(uninstalled.out).toContain("no registry");
        expect(uninstalled.out).toContain(`could not install the target in ${at}`);
        expect(git("worktree", "list")).toContain(at);
        // Git still lists one whose folder someone deleted; its place is taken again.
        NodeFS.rmSync(at, { recursive: true });
        expect(verify(["--resume"]).out).toContain(`could not install the target in ${at}`);
        NodeFS.rmSync(noInstall);

        NodeFS.writeFileSync(log, "");
        expect(verify(["--resume"]).out).toMatch(/1 new failures:[^\n]*\n[^\n]*new\.test\.ts/);
        expect(logged(log)).toEqual([
          "install at the target",
          "run a pkgs/a/new.test.ts at the target",
          "install before the merge",
          "run a pkgs/a/new.test.ts before the merge",
        ]);
        expect(git("worktree", "list")).not.toContain(at);
      },
      { upstream: { "pkgs/a/new.test.ts": 'it("breaks", "pass");\n' } },
    );
  });
  it("leaves no worktree behind: not while GitHub's run goes on, nor a killed run's on --resume", () => {
    mergedRepo(
      ({ dir, git, verify, onGitHub }) => {
        onGitHub([], { status: "in_progress", conclusion: "" });
        const running = verify([]);
        expect(running.status, running.out).toBe(1);
        expect(running.out).toContain("actions/runs/7 has not ended (in_progress)");
        expect(running.out).toContain("== installing the target in");
        expect(git("worktree", "list").split("\n")).toHaveLength(1);

        git("rm", "-q", "bad-types.ts");
        git("commit", "-q", "-m", "(fork) types that hold");
        // What a killed run left, beside a folder and a link at such a place that git has no worktree at.
        const at = (name: string) => `${dir}-verify-6952${name}`;
        const elsewhere = NodePath.join(dir, "..", "someone's");
        git("worktree", "add", "-q", "--detach", at("-before"), "HEAD~2");
        git("worktree", "add", "-q", "--detach", elsewhere, "HEAD");
        NodeFS.symlinkSync(elsewhere, at("-base"));
        NodeFS.mkdirSync(at(""));
        verify([]);
        expect(git("worktree", "list")).toContain(at("-before"));
        verify(["--resume"]);
        const left = git("worktree", "list");
        expect(left).not.toContain(at("-before"));
        expect(NodeFS.existsSync(at("-before"))).toBe(false);
        expect(left).toContain("someone's");
        expect(NodeFS.lstatSync(at("-base")).isSymbolicLink()).toBe(true);
        expect(NodeFS.existsSync(at(""))).toBe(true);
        // One whose folder someone deleted, which git still lists, stops nothing.
        git("worktree", "add", "-q", "--detach", at("-before"), "HEAD~2");
        NodeFS.rmSync(at("-before"), { recursive: true });
        expect(git("worktree", "list")).toContain(at("-before"));
        const gone = verify(["--resume", "--dropped", "bad-types.ts"]);
        expect(gone.status, gone.out).toBe(0);
        expect(git("worktree", "list")).not.toContain(at("-before"));
        // Nor where the quick checks stop it.
        git("worktree", "add", "-q", "--detach", at("-before"), "HEAD~2");
        git("rm", "-q", "clean.ts");
        git("commit", "-q", "-m", "(fork) lose a file");
        expect(verify(["--resume"]).out).toContain("verify stopped before check:changed");
        expect(git("worktree", "list")).not.toContain(at("-before"));
      },
      { fork: { "bad-types.ts": "" } },
    );
  });
  it("removes no worktree that someone works in: at another commit, or with a change", () => {
    const own = "pkgs/a/own.test.ts";
    mergedRepo(
      ({ dir, git, commit, verify }) => {
        const at = `${dir}-verify-6952-before`;
        const stops = (args: string[]) => {
          const { status, out } = verify(args);
          expect(status, out).toBe(2);
          expect(out).toContain(`${at} is in the way of the old head's worktree`);
          expect(git("worktree", "list")).toContain(at);
          return out;
        };
        git("worktree", "add", "-q", "--detach", at, "HEAD");
        expect(stops(["--resume"])).not.toContain("== Quick checks");
        git("-C", at, "checkout", "-q", "HEAD^1");
        NodeFS.writeFileSync(`${at}/a.ts`, "// someone's\n");
        expect(stops(["--resume"])).not.toContain("== Quick checks");
        // Without it the folder is only met when the old head is asked.
        commit("(fork) skip its own", { [own]: 'it("runs", "skip");\n' });
        stops([]);
        expect(NodeFS.readFileSync(`${at}/a.ts`, "utf8")).toBe("// someone's\n");
      },
      { fork: { [own]: 'it("runs", "pass");\n' } },
    );
  });
  it("stopped by a signal, ends its test scripts whole and keeps what had ended for --resume", () => {
    mergedRepo(({ dir, log, verify }) => {
      const parent = NodePath.dirname(dir);
      const hold = NodePath.join(parent, "hold");
      const held = NodePath.join(parent, "held");
      NodeFS.writeFileSync(hold, "");
      const saved = NodePath.join(dir, ".git/upstream-sync/verify-6952.json");
      const stopped = stopWhen(dir, [
        [saved, '"a":'],
        [held, ""],
      ]);
      expect(stopped).toEqual({ code: null, signal: "SIGTERM" });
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
  const owed = (out: string) => out.slice(out.indexOf("verify FAILED:"));
  it("reads it in place of the suite, and runs here only what it skipped or left out", () => {
    const mac = "pkgs/b/fixture/deep/mac.test.ts";
    const stray = "stray/mac.test.ts";
    mergedRepo(
      ({ log, verify, onGitHub }) => {
        onGitHub([
          { name: "Server 1", files: { ...must, "pkgs/a/a.test.ts": { adds: "passed" } } },
          {
            name: "Packages",
            files: { [mac]: { any: "passed", mac: "skipped" }, [stray]: { mac: "skipped" } },
          },
        ]);
        // Newer runs of the same commit, one still going and one cancelled: the one that ended answers.
        const none = [
          { name: "Packages", files: null, conclusion: "cancelled", waits: true },
        ] as const;
        onGitHub(none, { databaseId: 8, conclusion: "cancelled" });
        onGitHub(none, { databaseId: 9, status: "in_progress", conclusion: "" });
        const { status, out } = verify([]);
        expect(status, out).toBe(0);
        expect(out).toContain("https://github.com/someone/fork/actions/runs/7");
        // The two run side by side, so either can log first.
        expect(logged(log)[0]).toBe("check");
        expect(logged(log).slice(1).toSorted()).toEqual([
          `run b pkgs/b/b.test.ts ${mac}`,
          `run root ${stray}`,
        ]);
      },
      {
        fork: {
          [mac]: 'it("any", "pass");\nit("mac", "pass");\n',
          [stray]: 'it("mac", "pass");\n',
          // The nearest package that has a `test` script runs it, past one that has none.
          "pkgs/b/fixture/package.json": JSON.stringify({ name: "fixture" }),
        },
      },
    );
  });
  it("reads the old head from GitHub's run too where both have a file whole and green, and asks here where a job had more to say", () => {
    const mine = "pkgs/a/mine.test.ts";
    const loose = "pkgs/b/loose.test.ts";
    mergedRepo(
      ({ git, commit, log, verify, onGitHub }) => {
        // A changed fork patch is a sign, so each of the two is asked about.
        commit("(fork) edit both", {
          [mine]: 'it("mine", "pass");\n// more\n',
          [loose]: 'it("loose", "pass");\n// more\n',
        });
        const server: FakeJob = {
          name: "Server 1",
          files: { ...must, "pkgs/a/a.test.ts": { adds: "passed" }, [mine]: { mine: "passed" } },
        };
        const packages: FakeJob = {
          name: "Packages",
          files: { "pkgs/b/b.test.ts": { builds: "passed" }, [loose]: { loose: "passed" } },
        };
        onGitHub([server, packages]);
        onGitHub([server, { ...packages, homeless: "Error: loose" }], {}, "HEAD~2");
        expect(git("log", "-1", "--format=%s", "HEAD~2")).toBe("(fork) its edits");
        const { status, out } = verify([]);
        expect(status, out).toBe(0);
        expect(out).toContain("The old head: 1 files read from GitHub's run, 1 asked here.");
        expect(logged(log)).toEqual([
          "check",
          "install before the merge",
          `run b ${loose} before the merge`,
        ]);
      },
      { fork: { [mine]: 'it("mine", "pass");\n', [loose]: 'it("loose", "pass");\n' } },
    );
  });
  it("reads no job of GitHub's own Macs, waits for no runner, and fails on one that ran and is red", () => {
    const mac = "pkgs/b/mac.test.ts";
    const runner = "macos-26";
    mergedRepo(
      ({ log, verify, onGitHub }) => {
        const linux = {
          name: "Packages",
          files: {
            ...must,
            "pkgs/a/a.test.ts": { adds: "passed" },
            "pkgs/b/b.test.ts": { builds: "passed" },
            [mac]: { mac: "skipped" },
          },
        };
        const waits = {
          name: "Mac 3",
          files: null,
          conclusion: null,
          runner,
          waits: true,
        } as const;
        const going = { status: "in_progress", conclusion: "" };
        // A red job is read too, though GitHub reruns none before the Mac's has ended.
        const builds = { "pkgs/b/b.test.ts": { builds: "failed" } };
        onGitHub([{ ...linux, files: { ...linux.files, ...builds } }, waits], going);
        const red = verify([]);
        expect(red.status, red.out).toBe(1);
        expect(red.out).toContain("Read from https://github.com/someone/fork/actions/runs/7");
        expect(suiteOf(red.out)).toMatch(
          /1 that failed on GitHub[^\n]*\n[^\n]*b\.test\.ts::builds: /,
        );
        const failed = { name: "Mac 2", files: { [mac]: { mac: "failed" } }, runner };
        onGitHub([{ name: "Server 1", files: null, conclusion: null }, failed], going);
        expect(verify(["--resume"]).out).toContain("once it has ended.\nGitHub's Mac 2 failed.\n");

        const passed = { name: "Mac 1", files: { [mac]: { mac: "passed" } }, runner };
        onGitHub([linux, passed, waits], going);
        const { status, out } = verify(["--resume"]);
        expect(status, out).toBe(0);
        expect(out).toContain(`GitHub's Mac 1 passed: not read, its files run here.
GitHub's Mac 3 still waits for a runner: not read, its files run here.
`);
        expect(logged(log)).toEqual(["check", `run b ${mac}`, "run b pkgs/b/b.test.ts"]);

        // It passes here all the same: what fails there alone is a clean Mac's to say. That no Linux job
        // can be read, for whatever reason, does not hide it. GitHub reruns no job of a run that still
        // waits.
        for (const [packages, why] of [
          [{ ...linux, files: {} }, "GitHub's Packages (pkgs_a) reported no test file: "],
          [linux, "Read from"],
          [{ ...linux, files: null }, "Packages has no report"],
          [{ ...linux, withheld: true }, "It runs here: gh api repos/someone/fork/"],
        ] as const) {
          onGitHub([packages, failed, waits], going);
          const { status, out } = verify(["--resume"]);
          expect(out).toContain(why);
          expect(status, out).toBe(1);
          expect(owed(out)).toContain(
            "- [ ] GitHub's Mac 2 failed: read https://github.com/someone/fork/actions/runs/7/job/701, then gh run cancel 7 -R someone/fork and gh run rerun 7 --failed -R someone/fork, and verify --resume once it has ended, or name it with --dropped 'Mac 2'.\n",
          );
        }
        // No runner may ever come: the agent can take it on itself, by the job's name.
        const accepted = verify(["--resume", "--dropped", "Mac 2"]);
        expect(accepted.status, accepted.out).toBe(0);
        expect(accepted.out).toContain("- [ ] Mac 2: GitHub's job failed\n");
      },
      { fork: { [mac]: 'it("mac", "pass");\n' } },
    );
  });
  it("holds a red job of GitHub's until a later one of its name passed, in any attempt or run", () => {
    mergedRepo(({ dir, verify, onGitHub }) => {
      const files = {
        ...must,
        "pkgs/a/a.test.ts": { adds: "passed" },
        "pkgs/b/b.test.ts": { builds: "passed" },
      };
      const linux = { name: "Packages", files };
      const mac = { name: "Mac 2", files: null, runner: "macos-26" };
      const red = { ...mac, conclusion: "failure" };
      const unrun = { ...mac, conclusion: "cancelled", waits: true } as const;
      const says = (...args: string[]) => {
        const { status, out } = verify(["--resume", ...args]);
        return `${status}\n${out.includes("verify FAILED:") ? owed(out) : out}`;
      };
      const rerun = (id: number, job: number) =>
        `read https://github.com/someone/fork/actions/runs/${id}/job/${job}, then gh run rerun ${id} --failed -R someone/fork, and verify --resume once it has ended`;
      verify([]);

      // As run 52575102192 had it: a rerun whose job on a Mac got no runner.
      onGitHub([linux, red, { ...linux, attempt: 2 }, { ...unrun, attempt: 2 }]);
      expect(says()).toContain(
        `1\nverify FAILED:\n- [ ] GitHub's Mac 2 failed, and a later one never ran (cancelled, no runner took it): ${rerun(7, 701)}`,
      );
      // A red Linux job that cannot be read is no less red: this Mac skips Linux's own tests.
      onGitHub([{ ...linux, files: null, conclusion: "failure" }]);
      expect(says()).toContain(
        `1\nverify FAILED:\n- [ ] GitHub's Packages failed: ${rerun(7, 700)}`,
      );

      // A landing by fast-forward starts a second run of the commit, which is the one that is read.
      onGitHub([linux, red]);
      onGitHub([linux, unrun], { databaseId: 9 });
      expect(says()).toContain(
        `1\nverify FAILED:\n- [ ] GitHub's Mac 2 failed, and a later one never ran (cancelled, no runner took it): ${rerun(7, 701)}`,
      );
      onGitHub([linux, { ...mac, conclusion: "success" }], { databaseId: 9 });
      expect(says()).toMatch(/^0\n[^]*GitHub's Mac 2 passed: not read, its files run here\.\n/);

      // Without the list of its jobs, nobody knows whether one is red.
      NodeFS.rmSync(NodePath.join(dir, "../github/9/jobs"));
      expect(says()).toMatch(
        /^1\nverify FAILED:\n- \[ \] GitHub's jobs cannot be told: verify --resume once gh answers, or name it with --dropped 'jobs'\.\n/,
      );
      expect(says("--dropped", "jobs")).toMatch(/^0\n/);
    });
  });
  it("asks this Mac whose each failure is, and lets none pass that it cannot repeat", () => {
    mergedRepo(
      ({ commit, log, verify, onGitHub }) => {
        commit("(fork) a fix", {
          "pkgs/a/new.test.ts": 'it("breaks", "fail");\n',
          "pkgs/b/mac.test.ts": 'it("any", "pass");\nit("mac", "fail");\n',
        });
        onGitHub([
          {
            name: "Server 1",
            files: {
              ...must,
              "pkgs/a/a.test.ts": { adds: "failed" },
              "pkgs/a/new.test.ts": { breaks: "failed" },
            },
            // Two reports of one job can name a file: the pass in one hides no failure in the other.
            again: { "pkgs/a/a.test.ts": { adds: "passed" } },
          },
          {
            name: "Packages",
            files: {
              "pkgs/b/b.test.ts": { builds: "passed" },
              "pkgs/b/mac.test.ts": { any: "passed", mac: "skipped" },
              "pkgs/b/theirs.test.ts": { "never worked": "failed" },
            },
          },
        ]);
        const { status, out } = verify([]);
        expect(status).toBe(1);
        const sorted = suiteOf(out);
        expect(sorted).toMatch(
          /3 new failures:[^\n]*\n[^\n]*b: pkgs\/b\/mac\.test\.ts > mac[^\n]*\n[^\n]*a: pkgs\/a\/new\.test\.ts > breaks: Error: breaks on Linux\n[^\n]*> breaks: Error: breaks\n/,
        );
        expect(sorted).toMatch(/1 of upstream's own:[^\n]*\n[^\n]*theirs\.test\.ts > never worked/);
        expect(sorted).toMatch(
          /1 that failed on GitHub[^\n]*\n[^\n]*a\.test\.ts::adds: Error: adds on Linux/,
        );
        expect(sorted).toContain("- [ ] 1 failures only GitHub saw");
        // Its reports say why the tests' own step failed: no second problem to read.
        expect(sorted).not.toContain("GitHub's Server 1");
        expect(sorted).toContain("0 unsteady");
        expect(logged(log)).not.toContain("run a");
        // Upstream has no such file, so its worktree is not asked about one.
        expect(logged(log)).not.toContain("run b pkgs/b/mac.test.ts at the target");
      },
      {
        upstream: {
          "pkgs/a/new.test.ts": 'it("breaks", "pass");\n',
          "pkgs/b/theirs.test.ts": 'it("never worked", "fail");\n',
        },
      },
    );
  });
  it("does not take a failure for upstream's own when GitHub has words for it the target has not", () => {
    const starts = "pkgs/a/why.test.ts";
    mergedRepo(
      ({ verify, onGitHub }) => {
        const files = {
          ...must,
          "pkgs/a/a.test.ts": { adds: "passed" },
          "pkgs/b/b.test.ts": { builds: "passed" },
          [starts]: { starts: "failed: the fork broke it" },
        };
        onGitHub([{ name: "Packages", files }]);
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const sorted = suiteOf(out);
        expect(sorted).toMatch(/1 of upstream's own:[^\n]*\n[^\n]*starts: Error: no display\n/);
        expect(sorted).toContain(
          `- [ ] ${starts}::starts: Error: the fork broke it (there: Error: no display)\n`,
        );
      },
      { upstream: { [starts]: 'it("starts", "why");\n', "why.txt": "no display" } },
    );
  });
  it("reads in GitHub's two runs that the fork had mended on Linux what never passes on this Mac", () => {
    const [was, now] = ["pkgs/a/old.test.ts", "pkgs/a/moved.test.ts"];
    mergedRepo(
      ({ verify, onGitHub }) => {
        const jobs = (file: string, said: string) => [
          {
            name: "Packages",
            files: {
              ...must,
              "pkgs/a/a.test.ts": { adds: "passed" },
              "pkgs/b/b.test.ts": { builds: "passed" },
              [file]: { starts: said },
            },
          },
        ];
        onGitHub(jobs(was, "failed: starts"), {}, "HEAD^1");
        onGitHub(jobs(now, "failed: starts"));
        const before = verify([]);
        expect(before.status, before.out).toBe(0);
        expect(suiteOf(before.out)).toContain("- 1 of upstream's own");
        onGitHub(jobs(was, "passed"), {}, "HEAD^1");
        const mended = verify(["--resume"]);
        expect(mended.status, mended.out).toBe(1);
        expect(suiteOf(mended.out)).toContain(
          `- [ ] ${now}::starts: Error: starts (it passed before the merge, and not at the base)\n`,
        );
      },
      { upstream: { [was]: 'it("starts", "fail");\n' }, nextMoves: { [was]: now } },
    );
  });
  it("judges a failure of a test this Mac skips by GitHub's run before the merge", () => {
    const [linux, edited] = ["pkgs/a/linux.test.ts", "pkgs/a/edited.test.ts"];
    const at = (line: number) => `failed: no inotify (line ${line})`;
    mergedRepo(
      ({ verify, onGitHub }) => {
        const jobs = (said: string, theirs = "passed") => [
          {
            name: "Packages",
            files: {
              ...must,
              "pkgs/a/a.test.ts": { adds: "passed" },
              "pkgs/b/b.test.ts": { builds: "passed" },
              [linux]: { "is Linux's": said, any: "passed" },
              [edited]: { "is Linux's too": theirs },
            },
          },
        ];
        onGitHub(jobs("failed: no inotify"), {}, "HEAD^1");
        onGitHub(jobs("failed: no inotify"));
        const before = verify([]);
        expect(before.status, before.out).toBe(0);
        expect(suiteOf(before.out)).toMatch(
          /1 red on GitHub before this merge too:[^\n]*\n[^\n]*is Linux's: Error: no inotify\n/,
        );
        // The same words of another check are another failure. Where upstream edited the file its lines
        // have other numbers, and the words alone tell.
        onGitHub(jobs(at(1), at(1)), {}, "HEAD^1");
        onGitHub(jobs(at(2), at(3)));
        const other = verify([]);
        expect(other.status, other.out).toBe(1);
        expect(suiteOf(other.out)).toMatch(
          /1 red on GitHub before this merge too:[^\n]*\n[^\n]*is Linux's too: Error: no inotify \(line 3\)\n[^\n]*1 that failed on GitHub[^\n]*\n[^\n]*is Linux's: Error: no inotify \(line 2\) \(before the merge: Error: no inotify \(line 1\)\)\n/,
        );
        onGitHub(jobs("failed: no inotify"), {}, "HEAD^1");
        onGitHub(jobs("failed: of the merge"));
        const now = verify([]);
        expect(now.status, now.out).toBe(1);
        const sorted = suiteOf(now.out);
        expect(sorted).toContain("- 0 new failures");
        expect(sorted).toMatch(
          /1 that failed on GitHub[^\n]*\n[^\n]*is Linux's: Error: of the merge \(before the merge: Error: no inotify\)\n/,
        );
        // A rerun says it again, so its name is the way on: but not where it was green there before the
        // merge, or is new, as the merge or a commit then broke it.
        const name = ["--resume", "--dropped", `${linux}::is Linux's`];
        const named = verify(name);
        expect(named.status, named.out).toBe(0);
        expect(named.out).toMatch(
          /== Accepted with --dropped[^\n]*\n {2}- \[ \] pkgs\/a\/linux\.test\.ts::is Linux's: only GitHub saw it fail\n/,
        );
        onGitHub(jobs("passed"), {}, "HEAD^1");
        const broken = verify(name);
        expect(broken.status, broken.out).toBe(1);
        expect(suiteOf(broken.out)).toMatch(
          /1 that failed on GitHub[^\n]* green there before the merge[^\n]*\n[^\n]*is Linux's: Error: of the merge\n/,
        );
      },
      {
        upstream: {
          [linux]: 'it("is Linux\'s", "skip");\nit("any", "pass");\n',
          [edited]: 'it("is Linux\'s too", "skip");\n',
        },
        next: { [edited]: '// Two lines\n// more.\nit("is Linux\'s too", "skip");\n' },
      },
    );
  });
  it("names a test that stopped on Linux beside an error of its file that was there before the merge", () => {
    const linux = "pkgs/a/linux.test.ts";
    mergedRepo(
      ({ verify, onGitHub }) => {
        const jobs = (two: string) => [
          {
            name: "Packages",
            files: {
              ...must,
              "pkgs/a/a.test.ts": { adds: "passed" },
              "pkgs/b/b.test.ts": { builds: "passed" },
              [linux]: { "beside them": "error: loose", two },
            },
          },
        ];
        onGitHub(jobs("passed"), {}, "HEAD^1");
        onGitHub(jobs("skipped"));
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(suiteOf(out)).toContain("- 1 red on GitHub before this merge too:");
        expect(owed(out)).toContain(`\n  - [ ] ${linux}::two: ran before the merge\n`);
      },
      { upstream: { [linux]: 'it("two", "skip");\n' } },
    );
  });
  it("names a test that lost its green run here, though GitHub fails it as before the merge", () => {
    const half = "pkgs/a/half.test.ts";
    mergedRepo(
      ({ commit, verify, onGitHub }) => {
        const jobs = [
          {
            name: "Packages",
            files: {
              ...must,
              "pkgs/a/a.test.ts": { adds: "passed" },
              "pkgs/b/b.test.ts": { builds: "passed" },
              [half]: { two: "failed: no inotify" },
            },
          },
        ];
        onGitHub(jobs, {}, "HEAD^1");
        onGitHub(jobs);
        const before = verify([]);
        expect(before.status, before.out).toBe(0);
        commit("(fork) a test skipped on the Mac", { [half]: 'it("two", "skip");\n' });
        onGitHub(jobs);
        const red = verify([]);
        expect(red.status, red.out).toBe(1);
        expect(suiteOf(red.out)).toContain("- 1 red on GitHub before this merge too:");
        expect(owed(red.out)).toContain(
          `\n  - [ ] ${half}::two: ran before the merge and at HEAD fails on GitHub and does not run here\n`,
        );
        const named = verify(["--resume", "--dropped", `${half}::two`]);
        expect(named.status, named.out).toBe(0);
      },
      { fork: { [half]: 'it("two", "pass");\n' } },
    );
  });
  it("names the files of a package without a report that GitHub only skipped, also with its name", () => {
    mergedRepo(({ commit, verify, onGitHub }) => {
      const mac = "pkgs/b/mac.test.ts";
      commit("(fork) a test of the Mac's alone", { [mac]: 'it("is the Mac\'s", "dies");\n' });
      const files = {
        ...must,
        "pkgs/a/a.test.ts": { adds: "passed" },
        "pkgs/b/b.test.ts": { builds: "passed" },
        [mac]: { "is the Mac's": "skipped" },
      };
      onGitHub([{ name: "Packages", files }]);
      const id = "b, what GitHub skipped or left out";
      const red = verify([]);
      expect(red.status, red.out).toBe(1);
      expect(owed(red.out)).toContain(`or name it with --dropped '${id}'.`);
      const named = verify(["--resume", "--dropped", id]);
      expect(named.status, named.out).toBe(1);
      expect(owed(named.out)).toMatch(
        /1 test files never ran:[^\n]*\n {2}- \[ \] pkgs\/b\/mac\.test\.ts\n/,
      );
    });
  });
  it("passes a failure only GitHub saw when it was red there before the merge in the same words, and lists it", () => {
    const [was, moved] = ["pkgs/a/was.test.ts", "pkgs/a/moved.test.ts"];
    const adds = "pkgs/a/a.test.ts";
    const builds = "pkgs/b/b.test.ts";
    mergedRepo(
      ({ dir, verify, onGitHub }) => {
        const job = { name: "Packages" };
        const loose = { "beside them": "error: loose" };
        const slow = (ms: number) => ({ cites: `failed: timed out in ${ms}ms` });
        const before = {
          ...must,
          [was]: slow(15_000),
          [adds]: { adds: "failed: of something else" },
          [builds]: { builds: "passed", ...loose },
        };
        onGitHub([{ ...job, files: before }], {}, "HEAD^1");
        const known = { ...must, [moved]: slow(15_001) };
        onGitHub([
          {
            ...job,
            files: {
              ...known,
              [adds]: { adds: "failed" },
              [builds]: { builds: "failed", ...loose },
            },
            // Its name once more, failing for a reason that was there before: it hides no first one.
            again: { [adds]: { adds: "failed: of something else" } },
          },
        ]);
        const made = verify([]);
        expect(made.status, made.out).toBe(1);
        const sorted = suiteOf(made.out);
        const cites = String.raw`[^\n]*moved\.test\.ts > cites: Error: timed out in 15001ms\n`;
        const beside = String.raw`[^\n]*b\.test\.ts: outside every test: Error: loose\n`;
        const listed = (count: number, ...lines: string[]) =>
          new RegExp(
            String.raw`- ${count} red on GitHub before this merge too:[^\n]*\n${lines.join("")}`,
          );
        expect(sorted).toMatch(listed(2, cites, beside));
        expect(sorted).toMatch(
          /- 1 that failed on GitHub[^\n]* green there before the merge[^\n]*\n[^\n]*b\.test\.ts > builds: Error: builds on Linux\n- 2 that failed on GitHub[^\n]*--dropped[^\n]*\n[^\n]*a\.test\.ts::adds: Error: adds on Linux \(before the merge: Error: of something else, by a name that two tests share, or one that two runs differ on\)\n[^\n]*a\.test\.ts::adds: Error: of something else \(/,
        );
        expect(sorted).not.toContain("cannot be told");
        expect(sorted.match(/- \[ \] \d+ failures only GitHub saw.*/g)).toEqual([
          "- [ ] 1 failures only GitHub saw, green there before or new",
          "- [ ] 2 failures only GitHub saw, listed above",
        ]);

        const green = { [adds]: { adds: "passed" }, [builds]: { builds: "passed", ...loose } };
        onGitHub([{ ...job, files: { ...known, ...green } }]);
        const old = verify(["--resume"]);
        expect(old.status, old.out).toBe(0);
        expect(suiteOf(old.out)).toMatch(listed(2, cites, beside));

        NodeFS.rmSync(NodePath.join(dir, "../github/8"), { recursive: true });
        const unknown = verify(["--resume"]);
        expect(unknown.status, unknown.out).toBe(1);
        expect(suiteOf(unknown.out)).toMatch(
          /- 2 that failed on GitHub[^\n]* cannot be told: GitHub has no fork-tests\.yml run of /,
        );
      },
      { upstream: { [was]: 'it("cites", "pass");\n' }, nextMoves: { [was]: moved } },
    );
  });
  it("does not pass a job that failed beyond its tests, unless the old head's did in the same words", () => {
    mergedRepo(({ verify, onGitHub }) => {
      const files = {
        ...must,
        "pkgs/a/a.test.ts": { adds: "passed" },
        "pkgs/b/b.test.ts": { builds: "passed" },
      };
      const green = { name: "Packages", files };
      const step = { ...green, failedStep: "Test release checks" };
      const both = { ...step, homeless: "Error: loose after 12 ms" };
      const said = {
        step: 'GitHub\'s Packages has a step "Test release checks" that failed',
        loose:
          "GitHub's Packages (pkgs_a) has an error outside every test that names no file: Error: loose after 12 ms",
      };
      const rerun =
        "read https://github.com/someone/fork/actions/runs/7/job/700, then gh run rerun 7 --failed -R someone/fork, and verify --resume once it has ended, or name it with --dropped 'Packages'.";
      const says = (...args: string[]) => {
        const { status, out } = verify(["--resume", ...args]);
        return `${status}\n${suiteOf(out)}`;
      };
      verify([]);
      onGitHub([both]);
      const untold = `${rerun} Whether one was red there before the merge cannot be told: GitHub has no fork-tests.yml run of `;
      const red = says();
      expect(red).toMatch(/^1\n/);
      expect(red).toContain(`- [ ] ${said.loose}: ${untold}`);
      expect(red).toContain(`- [ ] ${said.step}: ${rerun}\n`);
      const accepted = says("--dropped", "Packages");
      expect(accepted).toMatch(/^0\n/);
      expect(accepted).toContain(
        '- [ ] Packages: GitHub\'s job has a step "Test release checks" that failed\n',
      );

      // Only an error's words compare, and it is listed: a step has a name, and what failed in it is in no
      // report, so what the merge broke there would pass behind what was red before.
      onGitHub([{ ...both, homeless: "Error: loose after 9 ms" }], {}, "HEAD^1");
      const one = says();
      expect(one).toMatch(/^1\n/);
      expect(one).toContain(`- 1 red on GitHub before this merge too:`);
      expect(one).toContain(`\n  - [ ] ${said.loose}\n`);
      expect(one).toContain(`- [ ] ${said.step}: ${rerun}\n`);
      onGitHub([step]);
      const failed = says();
      expect(failed).toContain(`- [ ] ${said.step}: ${rerun}\n`);
      expect(failed).not.toContain("nothing says why");
      const loose = { ...green, homeless: both.homeless };
      onGitHub([loose]);
      expect(says()).toMatch(/^0\n/);
      // Another job's words are its own.
      onGitHub([{ ...loose, name: "Server 1" }], {}, "HEAD^1");
      expect(says()).toMatch(/^1\n/);

      // A step that never ended says so beside an error that was there before.
      onGitHub([{ ...green, homeless: "Error: loose after 9 ms" }], {}, "HEAD^1");
      onGitHub([{ ...green, homeless: both.homeless, openStep: "Upload" }]);
      const open = says();
      expect(open).toMatch(/^1\n/);
      expect(open).toContain(
        `- [ ] GitHub's Packages has a step "Upload" that did not end: ${rerun}\n`,
      );

      // One that nothing explains has no words to compare.
      const mute = { ...green, conclusion: "failure" };
      onGitHub([mute], {}, "HEAD^1");
      onGitHub([mute]);
      expect(says()).toContain(`- [ ] GitHub's Packages failed, and nothing says why: ${rerun}\n`);
      expect(says("--dropped", "Packages")).toMatch(/^0\n/);
    });
  });
  it("judges each package of a job by itself, whatever another one failed on", () => {
    mergedRepo(({ verify, onGitHub }) => {
      // Red before the merge too, so nothing but the other package can fail verify.
      const files = { ...must, "pkgs/a/a.test.ts": { adds: "failed" } };
      const again = { "pkgs/b/b.test.ts": { builds: "passed" } };
      onGitHub([{ name: "Packages", files, again }], {}, "HEAD^1");
      onGitHub([{ name: "Packages", files, again }]);
      const known = verify([]);
      expect(known.status, known.out).toBe(0);
      for (const [other, said] of [
        [{ again: null }, "wrote no report"],
        [{ again: {} }, "reported no test file"],
        [{ again, exit: 1 }, "exited 1 and named no failure"],
        [{ again, exit: null }, "exited on a signal and named no failure"],
      ] as const) {
        onGitHub([{ name: "Packages", files, ...other }]);
        const { status, out } = verify(["--resume"]);
        expect(status, out).toBe(1);
        expect(owed(out)).toContain(`- [ ] GitHub's Packages (pkgs_b) ${said}: read `);
      }
    });
  });
  it("takes by its name a failure of GitHub's in a package the old run has no report of, and says how to get it", () => {
    mergedRepo(({ verify, onGitHub }) => {
      const files = { ...must, "pkgs/a/a.test.ts": { adds: "passed" } };
      const b = "pkgs/b/b.test.ts";
      const mac = { name: "Mac 1", files: null, conclusion: "failure", runner: "macos-26" };
      const loose = { name: "Server 1", files, homeless: "Error: loose" };
      onGitHub([{ name: "Packages", files, again: null }, loose, mac], {}, "HEAD^1");
      onGitHub([{ name: "Packages", files, again: { [b]: { builds: "failed: no inotify" } } }]);
      const red = verify([]);
      expect(red.status, red.out).toBe(1);
      expect(red.out).toContain(
        "\nIt is not whole: GitHub's Packages (pkgs_b) wrote no report. A rerun may mend that: read https://github.com/someone/fork/actions/runs/8/job/800, then gh run rerun 8 --failed -R someone/fork, and verify --resume once it has ended.\n",
      );
      // Its Mac's red job is none to read, and an error in words of its own is compared by them.
      expect(red.out.match(/It is not whole/g)).toHaveLength(1);
      expect(owed(red.out)).toContain("- [ ] 1 failures only GitHub saw, listed above");
      const line = `\n  - [ ] ${b}::builds: Error: no inotify\n`;
      expect(suiteOf(red.out)).toContain(line);
      const named = verify(["--resume", "--dropped", `${b}::builds`]);
      expect(named.status, named.out).toBe(0);
    });
  });
  it("reads no run whose reports another version wrote, and asks here in its place", () => {
    mergedRepo(({ log, verify, onGitHub }) => {
      const files = { ...must, "pkgs/a/a.test.ts": { adds: "passed" } };
      const again = { "pkgs/b/b.test.ts": { builds: "passed" } };
      onGitHub([{ name: "Packages", files, again }]);
      onGitHub([{ name: "Packages", files, again, writes: "Vitest's" }], {}, "HEAD^1");
      const old = verify([]);
      expect(old.status, old.out).toBe(0);
      expect(old.out).toMatch(
        /The old head is asked here, [^\n]*: Packages's report is another version's, and a rerun writes the same words again\.\n/,
      );
      expect(logged(log)).toEqual(["check"]);
      onGitHub([{ name: "Packages", files, again, writes: "fork 0" }]);
      const now = verify([]);
      expect(now.status, now.out).toBe(0);
      expect(now.out).toContain("It runs here: Packages's report is another version's, ");
      expect(logged(log).slice(2).toSorted()).toEqual(["run a", "run b"]);
    });
  });
  it("runs the suite here when the run is not whole or gh fails, and waits for one that has not ended", () => {
    mergedRepo(({ dir, log, verify, onGitHub }) => {
      onGitHub([{ name: "Server 1", files: null }]);
      const partial = verify([]);
      expect(partial.status, partial.out).toBe(0);
      expect(partial.out).toContain("its job Server 1 has no report");
      expect(logged(log).slice(1).toSorted()).toEqual(["run a", "run b"]);

      NodeFS.rmSync(NodePath.join(dir, "../github/7/jobs"));
      const unread = verify(["--dropped", "jobs"]);
      expect(unread.status, unread.out).toBe(0);
      expect(unread.out).toMatch(/It runs here: gh api repos\/someone\/fork\/.* failed: cat: /);

      NodeFS.writeFileSync(log, "");
      onGitHub([], { status: "in_progress", conclusion: "" });
      const running = verify([]);
      expect(running.status).toBe(1);
      expect(running.out).toContain("has not ended");
      expect(logged(log)).toEqual(["check"]);
    });
  });
});
