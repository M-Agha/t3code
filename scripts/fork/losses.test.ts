// oxlint-disable effecttsgo/node-builtin-import -- The tests lose things in throwaway repos and run verify on them.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { allThere, droppedBy, inBoth, lost, lostNames, SAYS, testTitles } from "./losses.ts";
import { logged, mergedRepo, NEW, OLD } from "./testing.ts";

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
    // Both sides kept one, whatever each took away of the base's three.
    const three = ["n", "n", "n"];
    expect(lostNames({ base: three, before: ["n"], target: ["n"], head: [] })).toEqual(["n"]);
    // Upstream took one of two away, so the one that is left is all there is to keep.
    const [one, two] = [["n"], ["n", "n"]];
    expect(lostNames({ base: two, before: two, target: one, head: one })).toEqual([]);
    expect([inBoth(two, one), inBoth(one, two)]).toEqual([one, one]);
  });
  it("finds each title a test of its own: no row, twin or longer name answers for another", () => {
    const rows = ["t > row 1", "t > row 2"];
    expect(allThere(["works", "row %s"], ["own > works", ...rows])).toBe(true);
    expect(allThere(["works", "row %s"], rows)).toBe(false);
    expect(allThere(["works", "works"], ["own > works", ...rows])).toBe(false);
    expect(allThere(["works"], ["it works", "works > twice"])).toBe(false);
    // A table that left no row, beside another's; one with no word of its own takes what is left.
    expect(allThere(["case %s", "row %s"], rows)).toBe(false);
    expect(allThere(["%s", "works"], ["own > works"])).toBe(false);
    expect(allThere(["%s", "works"], ["own > works", "t > one"])).toBe(true);
    // The title without a placeholder chooses first, and the file escapes what a name does not.
    expect(allThere(["%s works", "it works"], ["it works", "that works"])).toBe(true);
    expect(allThere(['says \\"no\\"', "costs $5"], ['says "no"', "costs $5"])).toBe(true);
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
    // By now each name took something.
    expect(dropped.idle()).toEqual([]);
    expect(dropped.accepted()).toEqual([
      "a.ts: gone",
      "b.test.ts::api > works: gone",
      "b.test.ts::api > works > twice: gone",
      "c.test.ts::row %s of ${n}: gone",
      "c.test.ts::table > row 1 of 2: gone",
    ]);
  });
  it("says which names took nothing", () => {
    const dropped = droppedBy([
      "a.ts",
      "b.ts",
      "a.test.ts::works",
      // It takes what the one above it takes, so neither is idle.
      "a.test.ts::api > works",
      "a.test.ts::runs",
      "b",
      "a > works",
    ]);
    dropped.path("a.ts", "gone");
    dropped.path("c.ts", "gone");
    dropped.test("a.test.ts", "api > works", "gone");
    dropped.title("b.test.ts", "runs", "gone");
    dropped.path("b", "it wrote no report");
    expect(dropped.idle()).toEqual(["b.ts", "a.test.ts::runs", "a > works"]);
  });
  it("takes a lost title only as it stands, and no pattern without a word of its own for a test's name", () => {
    const alone = ["%s", "$name", "${a}: ${b}"];
    const dropped = droppedBy([...alone, "row %s", "works"].map((given) => `a.test.ts::${given}`));
    for (const title of [...alone, "row %s", "works"])
      expect(dropped.title("a.test.ts", title, "gone")).toBe(true);
    for (const title of ["keeps the user's data", "row 1", "api > works", "it works"])
      expect(dropped.title("a.test.ts", title, "gone")).toBe(false);
    expect(dropped.title("b.test.ts", "works", "gone")).toBe(false);
    expect(dropped.test("a.test.ts", "row 1", "gone")).toBe(true);
    for (const name of ["keeps the user's data", "api > one: two"])
      expect(dropped.test("a.test.ts", name, "gone")).toBe(false);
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
  it("takes a table's title for that table alone, and its rows by their full names", () => {
    const T = "pkgs/a/t.test.ts";
    mergedRepo(
      ({ commit, verify, onGitHub }) => {
        commit("(fork) lose three", { [T]: 'it("stays", "pass");\n' });
        const others = {
          "pkgs/a/must.test.ts": { "guard > holds": "passed" },
          "pkgs/a/a.test.ts": { adds: "passed" },
          "pkgs/b/b.test.ts": { builds: "passed" },
        };
        const tests = { one: "passed", "keeps the user's data": "passed", stays: "passed" };
        onGitHub([{ name: "Packages", files: { ...others, [T]: tests } }], {}, "HEAD~2");
        const table = ["--dropped", `${T}::%s`, "--dropped", `${T}::keeps %s`];
        const { status, out } = verify(table);
        expect(status, out).toBe(1);
        expect(out).toContain(`- [ ] ${T}::keeps the user's data\n`);
        for (const title of ["%s", "keeps %s"]) expect(out).not.toContain(`- [ ] ${T}::${title}\n`);
        const titles = [...table, "--dropped", `${T}::keeps the user's data`];
        const rows = verify(titles);
        expect(rows.status, rows.out).toBe(1);
        expect(rows.out.slice(rows.out.indexOf("verify FAILED:"))).toContain(`- [ ] ${T}::one: `);
        const named = verify([...titles, "--dropped", `${T}::one`, "--resume"]);
        expect(named.status, named.out).toBe(0);
      },
      {
        upstream: {
          [T]: 'it("%s", "table");\nit("keeps %s", "table");\n// one\nit("keeps the user\'s data", "pass");\nit("stays", "pass");\n',
        },
      },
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
  it("names upstream's test gone from a file the fork had moved", () => {
    const [was, is] = ["pkgs/a/was.test.ts", "pkgs/a/is.test.ts"];
    const five = [1, 2, 3, 4, 5].map((at) => `it("test ${at}", "pass");\n`).join("");
    mergedRepo(
      ({ commit, verify }) => {
        commit("(fork) loses one", { [is]: `${five}// The fork's.\n` });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toContain(`  - [ ] ${is}::upstream's\n`);
      },
      {
        upstream: { [was]: five },
        fork: { [is]: `${five}// The fork's.\n` },
        forkDrops: [was],
        next: { [was]: `it("upstream's", "pass");\n${five}` },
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
          /- \[ \] files of upstream's or the fork's are gone; name each one meant to go with --dropped <path>:\n  - \[ \] docs\/new\.md\n  - \[ \] own\/feature\.ts\n(?! )/,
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
        // The nights' gate asks the owner at the one, and only tells of the other.
        for (const line of [`taken.ts: ${SAYS.edit}`, `kept.ts: ${SAYS.change}`])
          expect(accepted.out).toContain(`  - [ ] ${line}\n`);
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
        // The fork kept what upstream deleted: a person says so, or removes it.
        expect(out).toMatch(/one side removed these and the other[^\n]*\n\s+- \[ \] kept\.txt\n/);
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
        // Of bytes git leaves the fork's copy in the tree: only its list of conflicts then tells.
        const wrong = ["bytes.ts", "wrong.ts"];
        expect(named(fine.out, "upstream's change to these is gone")).toEqual(wrong);
        git("checkout", "HEAD^1", "--", "a.ts", "clean.ts", "ours-to.ts");
        git("checkout", OLD, "--", "both.ts");
        commit("(fork) the old head's copies", { "theirs-to.ts": numbers("fork", "5") });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        // early.ts is as the fork had it too, which already held upstream's change.
        const back = ["a.ts", "both.ts", "clean.ts", "ours-to.ts", "theirs-to.ts"];
        const gone = [...back, ...wrong].toSorted();
        expect(named(out, "upstream's change to these is gone")).toEqual(gone);
        // The common base's copy has the fork's edit no more than upstream's.
        expect(named(out, "the fork's edit to these is gone")).toEqual(["both.ts"]);
        const accepted = verify(gone.flatMap((file) => ["--dropped", file]));
        expect(accepted.status, accepted.out).toBe(0);
      },
      {
        upstream: {
          "bytes.ts": "\0one",
          "wrong.ts": numbers("1", "5"),
          "both.ts": numbers("1", "5"),
          "early.ts": numbers("1", "5"),
          "ours.ts": numbers("ours", "5"),
          "theirs.ts": numbers("1", "5"),
        },
        fork: {
          "bytes.ts": "\0fork",
          "wrong.ts": numbers("fork", "5"),
          "both.ts": numbers("fork", "5"),
          "early.ts": numbers("fork", "5 more"),
          "ours-to.ts": numbers("ours", "5"),
          "theirs.ts": numbers("fork", "5"),
        },
        forkDrops: ["ours.ts"],
        next: {
          "bytes.ts": "\0two",
          "wrong.ts": numbers("1", "5 more"),
          "both.ts": numbers("1", "5 more"),
          "early.ts": numbers("1", "5 more"),
          "ours.ts": numbers("ours", "5 more"),
          "theirs-to.ts": numbers("1", "5 more"),
        },
        nextMoves: { "theirs.ts": "theirs-to.ts" },
        drops: ["bytes.ts", "wrong.ts"],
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
        const back = ["again.ts", "options.ts", "quiet.ts", "theirs-to.ts"];
        expect(named(out, "the fork's edit to these is gone")).toEqual(back);
        expect(named(out, "one side removed these and the other changed")).toEqual(["removed.ts"]);
        const gone = [...back, "removed.ts"];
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
    // Upstream took a test out of it, which the base's run says; its skip alone has the target asked.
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
          // GitHub skipped `never`, and no test in its run answers for the title `row %s`.
          "install before the merge",
          `run b ${S} before the merge`,
          `run a ${T} before the merge`,
          "install at the base",
          `run b ${S} at the base`,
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
  it.each([
    ["one that fails in it", "fail", ["two"]],
    ["each when an error in it names no file", "litters", ["one", "two"]],
  ])("asks a commit for a package's files in one run, and again alone for %s", (_, how, again) => {
    const [one, two] = ["pkgs/a/one.test.ts", "pkgs/a/two.test.ts"];
    const file = (red: string, runs: string) => `it("red", "${red}");\nit("runs", "${runs}");\n`;
    mergedRepo(
      ({ commit, log, verify }) => {
        commit("(fork) skip both", { [one]: file("pass", "skip"), [two]: file("pass", "skip") });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        for (const name of [one, two])
          expect(failed).toContain(`${name}::runs: ran before the merge and runs at the target\n`);
        const there = logged(log).filter((line) => line.endsWith(" at the target"));
        expect(there).toEqual([
          "install at the target",
          `run a ${one} ${two} at the target`,
          ...again.map((name) => `run a pkgs/a/${name}.test.ts at the target`),
        ]);
        expect(out).toContain(
          `a, files to compare at the target: ${2 - again.length} answered after`,
        );
      },
      { upstream: { [one]: file("pass", "pass"), [two]: file(how, "pass") } },
    );
  });
  it("names a row that ran on both sides, though upstream's text no longer names it", () => {
    mergedRepo(
      ({ commit, verify, onGitHub }) => {
        commit("(fork) a shorter table", { [ROWS]: "kept\n" });
        const old = { ...others, [T]: { old: "passed", dropped: "passed", stays: "passed" } };
        onGitHub([{ name: "Packages", files: old }], {}, "HEAD~2");
        const { status, out } = verify(["--dropped", ROWS]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain(`${T}::old: ran before the merge and runs at the target\n`);
        // The control: the base ran it, and upstream's own run no longer has it.
        expect(failed).not.toContain(`${T}::dropped`);
      },
      {
        upstream: { [T]: 'it("old", "pass");\nit("dropped", "pass");\nit("stays", "pass");\n' },
        next: { [T]: 'it("%s", "rows");\nit("stays", "pass");\n', [ROWS]: "old\nkept\n" },
      },
    );
  });
  it("names the fork's test beside one of its title that upstream took away", () => {
    const file = (theirs: string, how: string) =>
      `${theirs}it("other", "pass");\nit("third", "pass");\n${how === "" ? "" : `describe("own", () => {\n  it("works", "${how}");\n});\n`}`;
    mergedRepo(
      ({ commit, verify }) => {
        commit("(fork) skip its own", { [T]: file("", "skip") });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain("1 tests stopped running");
        expect(failed).toContain(`${T}::own > works: ran before the merge\n`);
      },
      {
        upstream: { [T]: file('it("works", "pass");\n', "") },
        fork: { [T]: file('it("works", "pass");\n', "pass") },
        next: { [T]: file("", "") },
      },
    );
  });
  it("asks about a file with a title no test has, though a table's rows outnumber it", () => {
    const table = 'it("row %s", "table");\n// 1\n// 2\n';
    mergedRepo(
      ({ commit, verify, onGitHub }) => {
        const old = { stays: "passed", "row 1": "passed", "row 2": "passed" };
        onGitHub([{ name: "Packages", files: { ...others, [T]: old } }], {}, "HEAD^1");
        const same = verify([]);
        expect(same.status, same.out).toBe(0);
        commit("(fork) stop upstream's new one", { gate: "" });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain(`${T}::runs: runs at the target\n`);
      },
      {
        upstream: { [T]: `it("stays", "pass");\n${table}` },
        next: { [T]: `it("stays", "pass");\n${table}it("runs", "hidden");\n` },
      },
    );
  });
  it.each([
    ["left out", { stays: "passed" }],
    ["broke before", "it does not load"],
  ])("asks the old head here about a test GitHub's run of it %s", (_, tests) => {
    // The Mac runs `mac` at the base, the old head and the target; the other two files are the fork's.
    // A caller such as `submit` gives no title, so that only the runs can tell.
    const [own, odd] = ["pkgs/b/own.test.ts", "pkgs/b/odd.test.ts"];
    mergedRepo(
      ({ commit, log, verify, onGitHub }) => {
        commit("(fork) stop the Mac's", { gate: "" });
        const old = { ...others, [T]: tests, [own]: tests, [odd]: tests };
        onGitHub([{ name: "Packages", files: old }], {}, "HEAD~2");
        const [stays, mac] = [{ stays: "passed" }, { mac: "skipped" }];
        const both = { ...stays, ...mac };
        const now = { ...others, [T]: both, [own]: stays, [odd]: both };
        onGitHub([{ name: "Packages", files: now }]);
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain("3 tests stopped running");
        expect(failed).toContain(`${T}::mac: ran before the merge and runs at the target\n`);
        for (const file of [own, odd])
          expect(failed).toContain(`${file}::mac: ran before the merge\n`);
        expect(logged(log)).toContain(`run a ${T} before the merge`);
      },
      {
        upstream: { [T]: 'submit("mac", "gated");\nit("stays", "pass");\n' },
        fork: {
          [own]: 'it("mac", "hidden");\nit("stays", "pass");\n',
          [odd]: 'submit("mac", "gated");\nit("stays", "pass");\n',
        },
      },
    );
  });
  it("asks about a file whose old run names a test this one lacks, though that run skipped it", () => {
    const own = "pkgs/b/own.test.ts";
    const OWN_ROWS = "pkgs/b/rows.txt";
    const run = (mac: Readonly<Record<string, string>>) => [
      { name: "Packages", files: { ...others, [own]: { ...mac, stays: "passed" } } },
    ];
    mergedRepo(
      ({ commit, verify, onGitHub }) => {
        commit("(fork) a shorter table", { [OWN_ROWS]: "one\n" });
        onGitHub(run({ one: "skipped", two: "skipped" }), {}, "HEAD~2");
        onGitHub(run({ one: "passed" }));
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out.slice(out.indexOf("verify FAILED:"))).toContain(`${own}::two: ran before`);
      },
      { fork: { [own]: 'it("%s", "rows");\nit("stays", "pass");\n', [OWN_ROWS]: "one\ntwo\n" } },
    );
  });
  it("says when the base gives no report of a file, whatever its titles say, and names all that ran on either side", () => {
    // Upstream put its own `works` in the place of the base's, which the fork had removed.
    const file = (...within: string[]) =>
      `it("both", "gated");\nit("stays", "vanishes");\n${within.map((name) => `describe("${name}", () => {\n  it("works", "gated");\n});\n`).join("")}`;
    const stays = (text: string) => text.replace("vanishes", "pass");
    mergedRepo(
      ({ git, write, commit, log, verify }) => {
        write(T, `// Merged by hand.\n${stays(file("upstream's"))}`);
        conclude(git);
        commit("(fork) stop them", { gate: "" });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(logged(log)).toContain(`run a ${T} at the base`);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain(`- [ ] ${T}: the base gave no report of it to compare\n`);
        // The base's silence hides no name: `--dropped` with the file alone accepts none of these.
        expect(failed).toContain("2 tests stopped running");
        expect(failed).toContain(`${T}::both: ran before the merge and runs at the target\n`);
        expect(failed).toContain(`${T}::upstream's > works: runs at the target\n`);
        const names = [T, `${T}::both`, `${T}::upstream's > works`];
        const accepted = verify(["--resume", ...names.flatMap((name) => ["--dropped", name])]);
        expect(accepted.status, accepted.out).toBe(0);
      },
      {
        // The base's file ends its run before it reports.
        upstream: { [T]: file("base's") },
        fork: { [T]: stays(file()) },
        next: { [T]: stays(file("upstream's")) },
        leaves: [T],
      },
    );
  });
  it("asks the old head about a file that breaks here in the target's words, as upstream's own does", () => {
    const [mended, theirs] = ["pkgs/b/mended.test.ts", "pkgs/b/theirs.test.ts"];
    const [starts, breaks] = ['it("starts", "pass");\n', 'throw 1;\nit("starts", "pass");\n'];
    mergedRepo(
      ({ commit, verify }) => {
        commit("(fork) lose the mending", { [mended]: `${breaks}// The fork's.\n` });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toMatch(/1 of upstream's own:[^\n]*\n[^\n]*theirs\.test\.ts: /);
        expect(out).toContain(
          `- [ ] ${mended}: Error: it does not load (the file had none in these words, lines included, before the merge, and the base has one)\n`,
        );
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain(`- [ ] ${mended}: the base gave no report of it to compare\n`);
        // The control: this one never ran a test, so nothing of it is lost.
        expect(failed).not.toContain(theirs);
      },
      {
        upstream: { [mended]: breaks, [theirs]: breaks },
        // With a line of its own, or the commit would take the whole edit back, which stops it sooner.
        fork: { [mended]: `${starts}// Mended.\n` },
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
  it("names a test that is gone from a file whose text shows no sign, by the runs its failure had made", () => {
    mergedRepo(
      ({ commit, log, verify }) => {
        commit("(fork) stop one", { gate: "" });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        expect(out).toMatch(/1 of upstream's own:[^\n]*\n[^\n]*t\.test\.ts > fails: /);
        expect(out.slice(out.indexOf("verify FAILED:"))).toContain(
          `- [ ] ${T}::unread: ran before the merge and runs at the target\n`,
        );
        expect(logged(log).filter((line) => line.startsWith(`run a ${T} before`))).toHaveLength(1);
      },
      { upstream: { [T]: 'it("fails", "fail");\nsubmit("unread", "hidden");\n' } },
    );
  });
  it("asks the old head here when GitHub has no run of it, and passes what it skipped too", () => {
    const own = "pkgs/b/own.test.ts";
    const hidden = "pkgs/b/hidden.test.ts";
    // No title in it is known, before the merge or now.
    const bare = "pkgs/b/bare.test.ts";
    mergedRepo(
      ({ commit, log, verify }) => {
        const same = verify([]);
        expect(same.status, same.out).toBe(0);
        expect(logged(log)).toContain(`run b ${own} before the merge`);
        // A file the fork had not edited is asked about too: what lets its tests run can be the fork's.
        expect(logged(log)).toContain(`run a ${T} at the target`);
        expect(logged(log)).toContain(`run a ${T} before the merge`);
        const edited = 'submit("now bare", "hidden");\n// edited\n';
        commit("(fork) stop its own", { gate: "", [bare]: edited });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain(`${own}::now gated`);
        expect(failed).toContain(`${bare}::now bare`);
        expect(failed).toContain(`${hidden}::now hidden`);
        expect(out).not.toContain(`${own}::always skipped`);
      },
      {
        upstream: { [T]: 'it("never here", "skip");\n' },
        fork: {
          [own]: 'it("now gated", "gated");\nit("always skipped", "skip");\n',
          [hidden]: 'it("now hidden", "hidden");\nit("stays", "pass");\n',
          [bare]: 'submit("now bare", "hidden");\n',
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
        for (const file of [T, loads])
          expect(failed).toContain(`${file}: the target and the old head gave no report of it`);
        expect(failed).toContain(`${own}: the old head gave no report of it`);
        const paths = [T, own, loads].flatMap((file) => ["--dropped", file]);
        const accepted = verify(["--resume", ...paths]);
        expect(accepted.status, accepted.out).toBe(0);
        const taken = accepted.out.slice(accepted.out.indexOf("Accepted with --dropped"));
        for (const file of [T, loads])
          expect(taken).toContain(`${file}: the target and the old head gave no report of it`);
        expect(taken).toContain(`${own}: the old head gave no report of it`);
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

describe("verify, where a hook or a layer above a test broke", () => {
  const [layer, loads] = ["pkgs/a/layer.test.ts", "pkgs/a/loads.test.ts"];
  const [runs, stopped] = ['it("runs", "pass");\n', 'it("runs", "skip");\n'];
  it("names a test that HEAD skips, though the target only failed to start it", () => {
    mergedRepo(
      ({ commit, verify }) => {
        commit("(fork) stop them", { [layer]: stopped, [loads]: stopped });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const failed = out.slice(out.indexOf("verify FAILED:"));
        expect(failed).toContain(
          `- [ ] ${layer}::runs: ran before the merge and is kept from running by a broken hook at the target\n`,
        );
        expect(failed).toContain(`- [ ] ${loads}::runs: ran before the merge\n`);
        // The file's name alone does not take its test.
        const taken = verify([
          "--resume",
          ...[loads, `${loads}::runs`, layer].flatMap((name) => ["--dropped", name]),
        ]);
        expect(taken.status, taken.out).toBe(1);
      },
      {
        upstream: { [layer]: runs, [loads]: runs },
        next: { [layer]: 'it("runs", "under");\n', [loads]: `throw 1;\n${runs}` },
      },
    );
  });
  it("names the tests that a break of the target's too keeps from running, also once --dropped takes the break", () => {
    const listed = [layer, loads].map((file) => `\n  - [ ] ${file}::runs`).join("");
    mergedRepo(
      ({ commit, verify }) => {
        commit("(fork) break it otherwise", { "why.txt": "the fork broke it" });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const taken = verify(["--resume", "--dropped", loads]);
        expect(taken.status, taken.out).toBe(0);
        for (const said of [out, taken.out])
          expect(said).toMatch(
            new RegExp(
              `\\n- 2 tests that ran before the merge and do not run here, for a break [^\\n]*:${RegExp.escape(listed)}\\n`,
            ),
          );
      },
      {
        upstream: { [layer]: runs, [loads]: runs, "why.txt": "no electron" },
        next: { [layer]: 'it("runs", "under");\n', [loads]: `throw why;\n${runs}` },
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
  it("names a file that loads in neither, but breaks here with other words, and takes it by its path", () => {
    const file = "pkgs/a/broken.test.ts";
    mergedRepo(
      ({ commit, verify }) => {
        commit("(fork) break it otherwise", { "why.txt": "the fork broke it" });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const line = `${file}: Error: the fork broke it (there: Error: no electron)`;
        expect(out).toContain(`- [ ] ${line}\n`);
        expect(out).toContain("- [ ] 1 failures the target has for another reason");
        const accepted = verify(["--resume", "--dropped", file]);
        expect(accepted.status, accepted.out).toBe(0);
        const end = accepted.out.slice(accepted.out.indexOf("Accepted with --dropped"));
        expect(end).toContain(`- [ ] ${file}: it fails at the target for another reason\n`);
      },
      {
        upstream: { [file]: 'throw why;\nit("never starts", "pass");\n', "why.txt": "no electron" },
      },
    );
  });
  it("names a fix of the fork's that is gone, though the target fails the same way, but nothing upstream broke itself", () => {
    const [moved, loads] = ["pkgs/a/moved.test.ts", "pkgs/a/loads.test.ts"];
    const [noBase, noOld] = ["pkgs/b/no-base.test.ts", "pkgs/b/no-old.test.ts"];
    const [broke, never] = ["pkgs/a/broke.test.ts", "pkgs/a/never.test.ts"];
    const test = (how: string) => `it("starts", "${how}");\n`;
    mergedRepo(
      ({ git, write, commit, log, verify }) => {
        const forks = `${test("fail")}// The fork's.\n`;
        write(noBase, forks);
        write(noOld, forks);
        git("add", "-A");
        git("commit", "-q", "--no-edit");
        commit("(fork) lose what the fix relied on", { mend: "no longer" });
        const { status, out } = verify([]);
        expect(status, out).toBe(1);
        const sorted = out.slice(out.indexOf("== The suite, sorted"));
        expect(sorted).toContain("- 0 new failures");
        expect(sorted).toMatch(
          /2 of upstream's own:[^\n]*\n[^\n]*broke\.test\.ts > starts: Error: starts \(not so at the base or before the merge: upstream broke it\)\n[^\n]*never\.test\.ts > starts: Error: starts\n/,
        );
        for (const line of [
          `${loads}: Error: it does not load (the file had none in these words, lines included, before the merge, and the base has one)`,
          `${moved}::starts: Error: starts (it passed before the merge, and not at the base)`,
          `${noBase}::starts: Error: starts (the base gave no report of it)`,
          `${noOld}::starts: Error: starts (the old head gave no report of it)`,
        ])
          expect(sorted).toContain(`- [ ] ${line}\n`);
        expect(sorted).toContain("- [ ] 4 failures that may be the fork's fix gone");
        // Only what failed at the target too is asked about, and the base only of what passed.
        const asked = logged(log);
        expect(asked).toContain(`run a ${never} before the merge`);
        expect(asked).not.toContain(`run a ${never} at the base`);
        expect(asked).not.toContain("run a pkgs/a/a.test.ts before the merge");

        // The test the old head ran in the file that no longer loads is a name of its own.
        const names = [loads, moved, noBase, noOld].map((file) => `${file}::starts`);
        const accepted = verify([
          "--resume",
          ...[loads, ...names, noOld].flatMap((name) => ["--dropped", name]),
        ]);
        expect(accepted.status, accepted.out).toBe(0);
        const end = accepted.out.slice(accepted.out.indexOf("Accepted with --dropped"));
        expect(end).toContain(
          `- [ ] ${moved}::starts: it passed before the merge, and not at the base\n`,
        );
      },
      {
        upstream: {
          mend: "no",
          "pkgs/a/old.test.ts": test("unmended"),
          [loads]: `throw unmended;\n${test("pass")}`,
          [noBase]: test("vanishes"),
          [noOld]: test("pass"),
          [broke]: test("pass"),
          [never]: test("fail"),
        },
        fork: { mend: "yes", [noBase]: test("pass"), [noOld]: test("vanishes") },
        next: { [noBase]: test("fail"), [noOld]: test("fail"), [broke]: test("fail") },
        nextMoves: { "pkgs/a/old.test.ts": moved },
        leaves: [noBase, noOld],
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
      expect(out).toMatch(/1 that failed on GitHub[^\n]*\n[^\n]*a\.test\.ts::adds: /);
    });
  });
});
