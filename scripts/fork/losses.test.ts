// oxlint-disable effecttsgo/node-builtin-import -- The tests lose things in throwaway repos and run verify on them.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { droppedBy, lost, lostNames, takenAway, testTitles } from "./losses.ts";
import { logged, mergedRepo, NEW } from "./testing.ts";

describe("a test's names", () => {
  it("counts what is lost, so one test of two with a name is missed too", () => {
    expect(lost(["a", "b", "b"], ["b", "a"])).toEqual(["b"]);
    expect(lost(["a"], ["a", "c"])).toEqual([]);
  });
  it("reads a test's title whatever the call: each, effect, a modifier, an alias, any quote", () => {
    expect(
      testTitles(
        [
          'it("one", () => {});',
          "it.effect('two', () => run);",
          'test.each([[1, f(2)], [3, 4]])("three %s", () => {});',
          "it.skipIf(process.platform === `win32`)(`four`, () => {});",
          'it.effect(\n  "five \\"quoted\\"",\n  () => {});',
          'effectIt.effect("six", () => run);',
          'itRunsReplayFixtures("seven", {});',
          'gradeIt("eight", () => {});',
          // A group's name, and what only looks like a call of a test.
          'it.layer(Layer.mergeAll(a, b))("a group", (it) => {});',
          'expect(/^gh/.test("gh pr view")).toBe(true);',
          'const edit = submit("not a test");',
        ].join("\n"),
      ),
    ).toEqual(["one", "two", "three %s", "four", 'five \\"quoted\\"', "six", "seven", "eight"]);
  });
  it("misses the target's tests and the fork's own, but not one either side meant to drop", () => {
    const sides = {
      base: ["old", "dropped by the fork", "dropped by upstream"],
      before: ["old", "dropped by upstream", "the fork's"],
      target: ["old", "dropped by the fork", "upstream's new"],
      head: ["old", "upstream's new", "the fork's"],
    };
    expect(lostNames(sides)).toEqual([]);
    expect(lostNames({ ...sides, head: ["old"] })).toEqual(["upstream's new", "the fork's"]);
    // New on both sides, as when the fork took it over early: one is enough.
    expect(lostNames({ base: [], before: ["n"], target: ["n"], head: ["n"] })).toEqual([]);
    expect(lostNames({ base: [], before: ["n"], target: ["n"], head: [] })).toEqual(["n"]);
  });
  it("takes a name for dropped on purpose only by the base's text and one side's", () => {
    const both = { base: ["works"], before: ["works"], target: ["works"] };
    expect(takenAway("api > works", both)).toBe(false);
    expect(takenAway("api > works", { ...both, target: [] })).toBe(true);
    expect(takenAway("api > works", { ...both, before: [] })).toBe(true);
    // Nothing at the base names it, so nobody took it away; nor is it another test's ending.
    expect(takenAway("api > works", { ...both, base: ["%s"], target: [] })).toBe(false);
    expect(takenAway("api > it works", { ...both, target: [] })).toBe(false);
  });
});

describe("--dropped", () => {
  it("accepts a path, or one test by its name, its title in the file, or its describe", () => {
    const dropped = droppedBy(["a.ts", "b.test.ts::api > works", "c.test.ts::row %s of ${n}"]);
    expect(dropped.path("a.ts", "gone")).toBe(true);
    expect(dropped.path("b.test.ts", "gone")).toBe(false);
    expect(dropped.test("a.ts", "any", "gone")).toBe(false);
    expect(dropped.test("b.test.ts", "api > works", "gone")).toBe(true);
    expect(dropped.test("b.test.ts", "api > works > twice", "gone")).toBe(true);
    expect(dropped.test("b.test.ts", "api > works too", "gone")).toBe(false);
    expect(dropped.test("b.test.ts", "table > row 1 of 2", "gone")).toBe(false);
    expect(dropped.test("c.test.ts", "row %s of ${n}", "gone")).toBe(true);
    expect(dropped.test("c.test.ts", "table > row 1 of 2", "gone")).toBe(true);
    expect(dropped.test("c.test.ts", "table > rows", "gone")).toBe(false);
    expect(dropped.accepted()).toEqual([
      "a.ts: gone",
      "b.test.ts::api > works: gone",
      "b.test.ts::api > works > twice: gone",
      "c.test.ts::row %s of ${n}: gone",
      "c.test.ts::table > row 1 of 2: gone",
    ]);
  });
});

const EDITED = "pkgs/b/edited.test.ts";
/** Both sides add a test to one file. */
const bothEdit = {
  upstream: { [EDITED]: 'it("old", "pass");\n' },
  fork: { [EDITED]: 'it("old", "pass");\nit("the fork\'s", "pass");\n' },
  next: { [EDITED]: 'it("old", "pass");\nit("upstream\'s new", "pass");\n' },
};
/** Ends the stopped merge as merge says to. */
const conclude = (git: (...args: string[]) => string) => {
  git("add", "-A");
  git("commit", "-q", "--no-verify", "--no-edit");
};

describe("verify fails on what a merge lost, before the suite", () => {
  it("names the fork's tests in a file resolved to upstream's, and takes them by --dropped", () => {
    mergedRepo(
      ({ git, log, verify }) => {
        git("checkout", "--theirs", "--", EDITED);
        conclude(git);
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toContain(`${EDITED}::the fork's`);
        expect(out).toContain("verify stopped before check:changed and the suite");
        expect(logged(log)).toEqual([]);
        // The edit went with the test: each is named.
        const one = verify(["--dropped", `${EDITED}::the fork's`]);
        expect(one.status, one.out).toBe(1);
        expect(one.out).toContain(`the fork's edit to these is gone`);
        const both = verify(["--dropped", `${EDITED}::the fork's`, "--dropped", EDITED]);
        expect(both.status, both.out).toBe(0);
        const end = both.out.slice(both.out.indexOf("Accepted with --dropped"));
        expect(end).toContain(`${EDITED}::the fork's: `);
        expect(end).toContain(`${EDITED}: `);
      },
      { ...bothEdit, leaves: [EDITED] },
    );
  });
  it("names a test gone from a file the fork edits, one an aliased caller names, and one of a moved file", () => {
    const aliased = "pkgs/a/aliased.test.ts";
    const [was, moved] = ["pkgs/a/was.test.ts", "pkgs/a/moved.test.ts"];
    const five = ["one", "two", "three", "four", "five"].map((name) => `it("${name}", "pass");\n`);
    mergedRepo(
      ({ commit, verify }) => {
        commit("(fork) lose two", {
          [EDITED]: 'it("the fork\'s", "pass");\n',
          [aliased]: 'effectIt.effect("two", "pass");\n',
          [moved]: five.join(""),
        });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toContain(`${EDITED}::old`);
        expect(out).toContain(`${aliased}::one`);
        expect(out).toContain(`${moved}::the fork's`);
      },
      {
        upstream: {
          [EDITED]: 'it("old", "pass");\n',
          [aliased]: 'effectIt.effect("one", "pass");\neffectIt.effect("two", "pass");\n',
          [was]: five.join(""),
        },
        fork: { ...bothEdit.fork, [was]: `${five.join("")}it("the fork's", "pass");\n` },
        nextMoves: { [was]: moved },
      },
    );
  });
  it("names a file of the fork's own or upstream's that is gone, but not one a side had dropped or moved", () => {
    mergedRepo(
      ({ git, commit, verify }) => {
        git("rm", "-q", "own/feature.ts", "docs/new.md");
        commit("(fork) lose two");
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toMatch(
          /2 files of upstream's or the fork's are gone[^\n]*\n\s+- \[ \] docs\/new\.md\n\s+- \[ \] own\/feature\.ts\n/,
        );
        const dropped = verify(["--dropped", "own/feature.ts", "--dropped", "docs/new.md"]);
        expect(dropped.status, dropped.out).toBe(0);
        expect(dropped.out).toMatch(/Accepted with --dropped[^\n]*\n[^]*own\/feature\.ts/);
      },
      {
        upstream: {
          "docs/moved.md": "one\ntwo\nthree\nfour\nfive\n",
          "docs/theirs.md": "",
        },
        fork: {
          "own/feature.ts": "",
          "docs/moved.md": "one\ntwo\nthree\nfour\nfive\nthe fork's\n",
        },
        next: { "docs/new.md": "" },
        nextMoves: { "docs/moved.md": "docs/here.md" },
        nextDrops: ["docs/theirs.md"],
      },
    );
  });
  it("names a source file, or a binary, resolved to one side whole; the other's change is gone", () => {
    const files = ["kept.ts", "taken.ts", "kept.bin", "taken.bin"];
    const all = (text: (file: string) => string) =>
      Object.fromEntries(files.map((file) => [file, text(file)]));
    const at = (side: string) => (file: string) =>
      file.endsWith(".bin") ? `\0${side}` : `${side}\n`;
    // None of these is resolved to one side: one is by hand, one is the same on both, one changed since.
    const fine = ["hand.ts", "same.bin", "since.bin"];
    mergedRepo(
      ({ git, write, commit, verify }) => {
        write("hand.ts", "three\n");
        git("checkout", "--ours", "--", "kept.ts", "kept.bin");
        git("checkout", "--theirs", "--", "taken.ts", "taken.bin");
        conclude(git);
        commit("(fork) a newer picture", { "since.bin": "\0fork 2" });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toContain("- [ ] kept.ts: kept as the fork's");
        expect(out).toContain("- [ ] kept.bin: kept as the fork's");
        expect(out).toContain("- [ ] taken.ts: taken from upstream");
        expect(out).toContain("- [ ] taken.bin: taken from upstream");
        const quick = out.slice(out.indexOf("== Quick checks"));
        expect(quick).toMatch(
          /the fork's edit to these is gone[^\n]*\n\s+- \[ \] taken\.bin\n\s+- \[ \] taken\.ts\n/,
        );
        expect(quick).toMatch(
          /upstream's change to these is gone[^\n]*\n\s+- \[ \] kept\.bin\n\s+- \[ \] kept\.ts\n/,
        );
        for (const file of fine) expect(quick).not.toContain(file);
        const flags = files.flatMap((file) => ["--dropped", file]);
        const accepted = verify(flags);
        expect(accepted.status, accepted.out).toBe(0);
      },
      {
        upstream: {
          ...all(at("one")),
          "hand.ts": "one\n",
          "same.bin": "\0one",
          "since.bin": "\0one",
        },
        fork: {
          ...all(at("fork")),
          "hand.ts": "fork\n",
          "same.bin": "\0both",
          "since.bin": "\0fork",
        },
        next: { ...all(at("two")), "hand.ts": "two\n", "same.bin": "\0both" },
        leaves: [...files, "hand.ts"],
      },
    );
  });
  it("says who settled each conflict, though git's own diff of the merge leaves it out", () => {
    mergedRepo(
      ({ dir, git, sync, verify, write }) => {
        // a.ts, which mergiraf merged, is changed by hand in the merge commit; the kept file is not in
        // `git show --remerge-diff`, since git leaves the fork's copy in the tree.
        write("a.ts", "export const a = 'by hand';\n");
        conclude(git);
        expect(git("show", "--remerge-diff", "--name-only", "--format=")).not.toContain("kept.txt");
        const { out } = verify([]);
        expect(out).toContain("- [ ] kept.txt: kept as the fork's");
        expect(out).toMatch(
          /- \[ \] a\.ts: mergiraf merged it, and the merge commit has it otherwise/,
        );
        // Without mergiraf nothing says that it had a part in it.
        // The fork kept what upstream deleted: that is upstream's change gone.
        expect(out).toMatch(/upstream's change to these is gone[^\n]*\n\s+- \[ \] kept\.txt\n/);
        const plain = sync(["verify", "--target", NEW]).out;
        expect(plain).toContain("- [ ] a.ts: resolved by hand");
        expect(NodeFS.existsSync(NodePath.join(dir, "kept.txt"))).toBe(true);
      },
      {
        upstream: { "kept.txt": "one\n" },
        fork: { "kept.txt": "fork\n" },
        nextDrops: ["kept.txt"],
        leaves: ["kept.txt"],
      },
    );
  });
});

describe("verify asks of every file whether a side's change is gone whole, whoever settled it", () => {
  const own = "export const own = 1;\n";
  const numbers = (first: string, last: string) => `${first}\n2\n3\n4\n${last}\n`;
  /** The problem that starts with `what`, with the files it lists. */
  const named = (out: string, what: string): string[] =>
    [
      ...(new RegExp(`${what}[^\\n]*((?:\\n\\s+- \\[ \\] .+)+)`).exec(out)?.[1] ?? "").matchAll(
        /\] (.+)/g,
      ),
    ].map(([, file = ""]) => file);
  it("names upstream's: put back after a clean merge or mergiraf's, or left out by mergiraf itself", () => {
    mergedRepo(
      ({ git, commit, verify }) => {
        const fine = verify([]);
        expect(fine.status, fine.out).toBe(1);
        expect(named(fine.out, "upstream's change to these is gone")).toEqual(["wrong.ts"]);
        git("checkout", "HEAD^1", "--", "a.ts", "clean.ts", "ours-to.ts");
        commit("(fork) the old head's copies", { "theirs-to.ts": numbers("fork", "5") });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        // early.ts is as the fork had it too, which already held upstream's change.
        const gone = ["a.ts", "clean.ts", "ours-to.ts", "theirs-to.ts", "wrong.ts"];
        expect(named(out, "upstream's change to these is gone")).toEqual(gone);
        expect(out).not.toContain("the fork's edit to these is gone");
        const accepted = verify(gone.flatMap((file) => ["--dropped", file]));
        expect(accepted.status, accepted.out).toBe(0);
      },
      {
        upstream: {
          "wrong.ts": numbers("1", "5"),
          "early.ts": numbers("1", "5"),
          "ours.ts": numbers("ours", "5"),
          "theirs.ts": numbers("1", "5"),
        },
        fork: {
          "wrong.ts": numbers("fork", "5"),
          "early.ts": numbers("fork", "5 more"),
          "ours-to.ts": numbers("ours", "5"),
          "theirs.ts": numbers("fork", "5"),
        },
        forkDrops: ["ours.ts"],
        next: {
          "wrong.ts": numbers("1", "5 more"),
          "early.ts": numbers("1", "5 more"),
          "ours.ts": numbers("ours", "5 more"),
          "theirs-to.ts": numbers("1", "5 more"),
        },
        nextMoves: { "theirs.ts": "theirs-to.ts" },
        drops: ["wrong.ts"],
      },
    );
  });
  it("names the fork's: a line that also stands elsewhere, and a file it had removed that is back", () => {
    const options = (one: string, other: string) =>
      `const one = {\n${one}};\n\n\n\nconst other = {\n${other}};\n`;
    const on = "  on: true,\n";
    mergedRepo(
      ({ git, commit, verify }) => {
        git("checkout", "--theirs", "--", "removed.ts");
        git("add", "-A");
        git("commit", "-q", "--no-verify", "--no-edit");
        git("checkout", NEW, "--", "options.ts", "quiet.ts", "theirs-to.ts");
        // As neither side has it: that the fork had removed it is lost all the same.
        commit("(fork) lose five", { "again.ts": "export const own = 3;\n" });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const gone = ["again.ts", "options.ts", "quiet.ts", "removed.ts", "theirs-to.ts"];
        expect(named(out, "the fork's edit to these is gone")).toEqual(gone);
        expect(out).not.toContain("upstream's change to these is gone");
        const accepted = verify(gone.flatMap((file) => ["--dropped", file]));
        expect(accepted.status, accepted.out).toBe(0);
      },
      {
        upstream: {
          "options.ts": options("", on),
          "removed.ts": own,
          "quiet.ts": own,
          "again.ts": own,
          "theirs.ts": numbers("1", "5"),
        },
        fork: { "options.ts": options(on, on), "theirs.ts": numbers("fork", "5") },
        nextMoves: { "theirs.ts": "theirs-to.ts" },
        forkDrops: ["removed.ts", "quiet.ts", "again.ts"],
        next: { "removed.ts": "export const own = 2;\n" },
        leaves: ["removed.ts"],
      },
    );
  });
});

describe("verify fails on a test that stopped running", () => {
  const T = "pkgs/a/t.test.ts";
  it.each([
    ["is skipped here in its file", "pass", { [T]: 'it("runs", "skip");\nit("stays", "pass");\n' }],
    ["is skipped here by a gate outside its file", "gated", { gate: "" }],
    ["is not even reported here", "hidden", { gate: "" }],
  ])("names one that runs at the target and %s", (_, how, files) => {
    mergedRepo(
      ({ commit, log, verify }) => {
        commit("(fork) stop one", files);
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out.slice(out.indexOf("verify FAILED:"))).toContain(`${T}::runs`);
        expect(out).not.toContain(`${T}::stays`);
        expect(logged(log)).toContain(`run a ${T} at the target`);
        const accepted = verify(["--resume", "--dropped", `${T}::runs`]);
        expect(accepted.status, accepted.out).toBe(0);
        expect(accepted.out).toMatch(/Accepted with --dropped[^]*t\.test\.ts::runs/);
      },
      { upstream: { [T]: `it("runs", "${how}");\nit("stays", "pass");\n` } },
    );
  });
  const rows = (...names: string[]) =>
    Object.fromEntries(names.map((row) => [`row ${row}`, "passed"]));
  const others = {
    "pkgs/a/must.test.ts": { "guard > holds": "passed" },
    "pkgs/a/a.test.ts": { adds: "passed" },
    "pkgs/b/b.test.ts": { builds: "passed" },
  };
  const ROWS = "pkgs/a/rows.txt";
  it("names a row GitHub ran before the merge and no longer runs, but none upstream took away", () => {
    // Upstream took a test out of it, by its text; its skip alone has the target asked.
    const S = "pkgs/b/s.test.ts";
    mergedRepo(
      ({ git, write, commit, log, verify, onGitHub }) => {
        write(ROWS, "one\nours\n");
        conclude(git);
        commit("(fork) a shorter table", { [ROWS]: "one\n" });
        onGitHub(
          [
            {
              name: "Packages",
              files: {
                ...others,
                [T]: { ...rows("one", "theirs", "ours"), old: "passed" },
                [S]: { old: "passed", never: "skipped" },
              },
            },
          ],
          {},
          "HEAD^^1",
        );
        onGitHub([
          { name: "Packages", files: { ...others, [T]: rows("one"), [S]: { never: "skipped" } } },
        ]);
        const { status, out } = verify(["--dropped", ROWS]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        // `ours` never ran at the base: the fork's own. `theirs` did, and upstream dropped it.
        expect(failed).toContain(`${T}::row ours`);
        expect(failed).not.toContain("row theirs");
        expect(failed).not.toContain("::old");
        expect(failed).not.toContain("row one");
        expect(logged(log)).toEqual([
          "check",
          `run b ${S}`,
          "install at the target",
          `run b ${S} at the target`,
          `run a ${T} at the target`,
          "install at the base",
          `run a ${T} at the base`,
        ]);
      },
      {
        upstream: {
          [T]: 'it("row %s", "rows");\nit("old", "pass");\n',
          [S]: 'it("old", "pass");\nit("never", "skip");\n',
          [ROWS]: "one\ntheirs\n",
        },
        fork: { [ROWS]: "one\ntheirs\nours\n" },
        next: {
          [T]: 'it("row %s", "rows");\n',
          [S]: 'it("never", "skip");\n',
          [ROWS]: "one\n",
        },
        leaves: [ROWS],
      },
    );
  });
  it("names an upstream row that a resolution to the fork's table left out", () => {
    const table = (...names: string[]) =>
      ['it("row %s", "table");', ...names.map((name) => `// ${name}`), ""].join("\n");
    mergedRepo(
      ({ git, verify, onGitHub }) => {
        git("checkout", "--ours", "--", T);
        conclude(git);
        const jobs = [{ name: "Packages", files: { ...others, [T]: rows("one", "ours") } }];
        onGitHub(jobs, {}, "HEAD^1");
        onGitHub(jobs);
        const { status, out } = verify(["--dropped", T]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain(`${T}::row new`);
        expect(failed).not.toContain("row ours");
      },
      {
        upstream: { [T]: table("one") },
        fork: { [T]: table("one", "ours") },
        next: { [T]: table("one", "new") },
        leaves: [T],
      },
    );
  });
  it("asks the old head here when GitHub has no run of it, and passes what it skipped too", () => {
    const own = "pkgs/b/own.test.ts";
    const hidden = "pkgs/b/hidden.test.ts";
    mergedRepo(
      ({ commit, log, verify }) => {
        const same = verify([]);
        expect(same.status, same.out).toBe(0);
        expect(logged(log)).toContain(`run b ${own} before the merge`);
        // A file the fork had not edited has upstream's tests alone: the target answers for it.
        expect(logged(log)).toContain(`run a ${T} at the target`);
        expect(logged(log)).not.toContain(`run a ${T} before the merge`);
        commit("(fork) stop its own", { gate: "" });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain(`${own}::now gated`);
        expect(failed).toContain(`${hidden}::now hidden`);
        expect(out).not.toContain(`${own}::always skipped`);
      },
      {
        upstream: { [T]: 'it("never here", "skip");\n' },
        fork: {
          [own]: 'it("now gated", "gated");\nit("always skipped", "skip");\n',
          [hidden]: 'it("now hidden", "hidden");\nit("stays", "pass");\n',
        },
      },
    );
  });
  it("asks the old head here about what GitHub skipped, or this Mac does: neither run tells of the other", () => {
    const own = "pkgs/b/own.test.ts";
    mergedRepo(
      ({ commit, log, verify, onGitHub }) => {
        const old = { ...others, [own]: { mac: "skipped", linux: "passed" } };
        onGitHub([{ name: "Packages", files: old }], {}, "HEAD^1");
        const same = verify([]);
        expect(same.status, same.out).toBe(0);
        expect(logged(log)).toContain(`run b ${own} before the merge`);
        commit("(fork) stop the Mac's", { gate: "" });
        onGitHub([{ name: "Packages", files: old }]);
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain(`${own}::mac: ran before the merge`);
        expect(failed).not.toContain(`${own}::linux`);
      },
      { fork: { [own]: 'it("mac", "gated");\nit("linux", "skip");\n' } },
    );
  });
  it("does not take a target or an old head that gives no report for one with nothing to compare", () => {
    const [own, loads] = ["pkgs/b/own.test.ts", "pkgs/b/loads.test.ts"];
    mergedRepo(
      ({ commit, verify }) => {
        const stopped = 'it("runs", "skip");\n';
        commit("(fork) stop them", { [T]: stopped, [own]: stopped, [loads]: stopped });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain(`${T}: the target gave no report of it`);
        expect(failed).toContain(`${loads}: the target gave no report of it`);
        expect(failed).toContain(`${own}: the old head gave no report of it`);
      },
      {
        upstream: {
          [T]: 'it("runs", "vanishes");\n',
          [loads]: 'throw 1;\nit("runs", "pass");\n',
        },
        fork: { [own]: 'it("runs", "vanishes");\n' },
      },
    );
  });
});

describe("verify fails on a failure it cannot lay on upstream", () => {
  it("names one the target fails for another reason, with both reasons, but no file that loads in neither", () => {
    const T = "pkgs/a/why.test.ts";
    mergedRepo(
      ({ commit, verify }) => {
        commit("(fork) break it", { "why.txt": "the fork broke it" });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toMatch(
          /1 that fail at \S+ too, for another reason[^\n]*\n[^\n]*why\.test\.ts::starts: Error: the fork broke it \(there: Error: electron is not installed\)/,
        );
        expect(out).toMatch(
          /1 of upstream's own[^\n]*\n[^\n]*broken\.test\.ts: Error: it does not load/,
        );
        const accepted = verify(["--resume", "--dropped", `${T}::starts`]);
        expect(accepted.status, accepted.out).toBe(0);
      },
      {
        upstream: {
          [T]: 'it("starts", "why");\n',
          "why.txt": "electron is not installed",
          "pkgs/a/broken.test.ts": 'throw 1;\nit("never starts", "pass");\n',
        },
      },
    );
  });
  it("keeps the failure of one GitHub job when another passed the same file", () => {
    mergedRepo(({ verify, onGitHub }) => {
      const rest = {
        "pkgs/a/must.test.ts": { "guard > holds": "passed" },
        "pkgs/b/b.test.ts": { builds: "passed" },
      };
      onGitHub([
        { name: "Server 1", files: { "pkgs/a/a.test.ts": { adds: "failed" } } },
        { name: "Packages", files: { ...rest, "pkgs/a/a.test.ts": { adds: "passed" } } },
      ]);
      const { status, out } = verify([]);
      expect(status, out).toBe(1);
      expect(out).toMatch(/1 that failed on GitHub[^\n]*\n[^\n]*a\.test\.ts > adds/);
    });
  });
});
