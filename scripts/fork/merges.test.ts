// oxlint-disable effecttsgo/node-builtin-import -- The tests read a file of the throwaway repo.
// What `verify` names as lost by the upgrade's merges and by the commits after them, in repos of their
// own: each case gives the whole list, so that a name too many fails it like one too few.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { mergedRepo } from "./testing.ts";

/** What each problem's first words say. */
const KINDS = {
  settled: "git settled these",
  gone: "files of upstream's or the fork's are gone",
  tests: "tests of upstream's or the fork's are gone",
  forks: "the fork's edit to these is gone",
  upstreams: "upstream's change to these is gone",
  its: "its edit to these is gone",
  here: "the edit made here before it to these is gone",
  older: "a commit after the merge put these back",
};
type Named = Partial<Record<keyof typeof KINDS, string[]>>;
const namedIn = (out: string): Named => {
  const named: Named = {};
  let kind: keyof typeof KINDS = "settled";
  for (const line of out.slice(out.indexOf("== Quick checks")).split("\n")) {
    const what = (Object.keys(KINDS) as Array<keyof typeof KINDS>).find((one) =>
      line.replace(/lost since the merge [^:]*: /, "").startsWith(`- [ ] ${KINDS[one]}`),
    );
    if (what !== undefined) kind = what;
    else if (line.startsWith("  - [ ] ")) (named[kind] ??= []).push(line.slice(8));
    else if (line.startsWith("- [ ] ")) throw new Error(line);
    else if (/^(?:They pass|verify stopped)/.test(line)) break;
  }
  return named;
};

const F = "own/f.ts";
const OWN = "own/old.ts";
const T = "pkgs/b/t.test.ts";
/** Nine lines, of which these are changed: two edits far apart merge cleanly. */
const nine = (...changed: ReadonlyArray<readonly [number, string]>): string =>
  [1, 2, 3, 4, 5, 6, 7, 8, 9]
    .map((at) => `${changed.find(([line]) => line === at)?.[1] ?? "line"} ${at}\n`)
    .join("");
const tests = (...names: string[]): string =>
  names.map((name) => `it("${name}", "pass");\n`).join("");

type Files = Readonly<Record<string, string>>;
type Repo = Parameters<Parameters<typeof mergedRepo>[0]>[0];
interface Upgrade extends Repo {
  /** The target's merge with these files, without those; the upgrade then goes on, on a branch of its own. */
  readonly settle: (files?: Files, gone?: ReadonlyArray<string>) => void;
  /** A commit on `branch`, which starts here where there is none; the upgrade is checked out again. */
  readonly on: (branch: string, files?: Files, gone?: ReadonlyArray<string>) => void;
  /** Merges as git does; with files, the merge commit has those in place of git's, and lacks `gone`. */
  readonly takeIn: (heads: string, files?: Files, gone?: ReadonlyArray<string>) => void;
  /** What `verify` names, held to its exit code. */
  readonly lost: (...args: string[]) => Named;
}
/** The fork has two files and two tests of its own, and `fork/main` stays where the target found it. */
const upgraded = (body: (repo: Upgrade) => void, more: Parameters<typeof mergedRepo>[1] = {}) =>
  mergedRepo(
    (repo) => {
      const { git, write, commit, verify } = repo;
      const put = (files: Files, gone: ReadonlyArray<string>) => {
        for (const [path, text] of Object.entries(files)) write(path, text);
        for (const path of gone) git("rm", "-qf", "--ignore-unmatch", path);
        git("add", "-A");
      };
      const settle: Upgrade["settle"] = (files = {}, gone = []) => {
        put(files, gone);
        const open = git("log", "-1", "--format=%P").split(" ").length === 1;
        git("commit", "-q", "--no-edit", ...(open ? [] : ["--amend"]));
        git("switch", "-qC", "upgrade/6952");
        git("branch", "-qf", "fork/main", "HEAD^1");
      };
      if (more.leaves === undefined) settle();
      body({
        ...repo,
        settle,
        on: (branch, files = {}, gone = []) => {
          if (git("branch", "--list", branch) === "") git("branch", "-q", branch);
          git("switch", "-q", branch);
          put(files, gone);
          commit(`(fork) on ${branch}`);
          git("switch", "-q", "upgrade/6952");
        },
        takeIn: (heads, files, gone = []) => {
          const how = files === undefined ? [] : ["--no-commit"];
          try {
            git(
              "merge",
              "-q",
              "--no-ff",
              ...how,
              "-m",
              `(fork) takes in ${heads}`,
              ...heads.split(" "),
            );
          } catch (stopped) {
            if (files === undefined) throw stopped;
          }
          if (files === undefined) return;
          put(files, gone);
          git("commit", "-q", "--no-edit");
        },
        lost: (...args) => {
          const { status, out } = verify(args);
          const named = namedIn(out);
          expect(status, out).toBe(Object.keys(named).length === 0 ? 0 : 1);
          return named;
        },
      });
    },
    { ...more, fork: { [F]: nine(), [OWN]: "old\n", [T]: tests("stays", "goes"), ...more.fork } },
  );

describe("a merge changes only what git did not settle", () => {
  it("names each other file of the target's merge, but for FORK.md's line on the Nightly", () => {
    upgraded(({ dir, git, settle, lost }) => {
      expect(lost()).toEqual({});
      const doc = NodeFS.readFileSync(NodePath.join(dir, "FORK.md"), "utf8");
      const clean = git("show", "HEAD^1:clean.ts");
      settle({ "clean.ts": `${clean}\n`, "own/new.ts": "", "FORK.md": `${doc}more\n` }, [OWN]);
      const all = ["FORK.md", "clean.ts", "own/new.ts", OWN];
      expect(lost()).toEqual({ settled: all });
      expect(lost(...all.flatMap((file) => ["--dropped", file]))).toEqual({});
    });
  });
  it("asks for it until HEAD has it again, whatever else a later commit changed in the file", () => {
    const BIN = "own/f.bin";
    upgraded(
      ({ git, on, takeIn, lost }) => {
        const both = nine([1, "landed"], [9, "landed"]);
        on("fork/main", { [F]: both, [BIN]: "\0landed", "own/run.sh": "two\n" });
        takeIn("fork/main", { [F]: nine(), [BIN]: "\0old", "own/run.sh": "one\n" });
        const all = [BIN, F, "own/run.sh"];
        expect(lost()).toEqual({ settled: all });
        // Half of it is not all of it, and of a binary nobody can tell.
        const half = {
          [F]: nine([1, "landed"]),
          [BIN]: "\0landed and more",
          "own/run.sh": "two\n",
        };
        on("upgrade/6952", half);
        expect(lost()).toEqual({ settled: [BIN, F] });
        on("upgrade/6952", {
          [F]: nine([1, "landed"], [5, "mine"], [9, "landed"]),
          [BIN]: "\0landed",
        });
        expect(lost()).toEqual({});
        git("mv", F, "own/g.ts");
        on("upgrade/6952");
        expect(lost()).toEqual({});
      },
      { fork: { [BIN]: "\0old", "own/run.sh": "one\n" } },
    );
  });
  it("asks for a file's mode too, which no edit of the file brings back", () => {
    upgraded(
      ({ dir, git, on, takeIn, lost }) => {
        const RUN = NodePath.join(dir, "own/run.sh");
        git("switch", "-q", "fork/main");
        NodeFS.chmodSync(RUN, 0o755);
        on("fork/main");
        takeIn("fork/main", {});
        NodeFS.chmodSync(RUN, 0o644);
        git("add", "-A");
        git("commit", "-q", "--amend", "--no-edit");
        on("upgrade/6952", { "own/run.sh": nine([1, "here"]) });
        expect(lost()).toEqual({ settled: ["own/run.sh"] });
        NodeFS.chmodSync(RUN, 0o755);
        on("upgrade/6952");
        expect(lost()).toEqual({});
      },
      { fork: { "own/run.sh": nine() } },
    );
  });
  it("asks nothing of the route tree, which its generator writes", () => {
    const ROUTE = "apps/web/src/routes/landed.tsx";
    const TREE = "apps/web/src/routeTree.gen.ts";
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", { [ROUTE]: "", [TREE]: "index.tsx\nlanded.tsx\n" });
      takeIn("fork/main");
      expect(lost()).toEqual({});
      // Its copy from before what landed.
      on("upgrade/6952", { [TREE]: "index.tsx\n" }, [ROUTE]);
      expect(lost("--dropped", ROUTE)).toEqual({});
      on("fork/main", { "apps/web/src/routes/later.tsx": "" });
      takeIn("fork/main", { [TREE]: "index.tsx\nlater.tsx\n" });
      expect(lost("--dropped", ROUTE)).toEqual({});
    });
  });
  it("names mergiraf's own answer where it lost a side, and what was changed in it by hand", () => {
    const more = {
      upstream: { [F]: nine() },
      fork: { [F]: nine([1, "fork"]) },
      next: { [F]: nine([9, "upstream"]) },
      drops: [F],
    };
    upgraded(({ settle, lost }) => {
      expect(lost()).toEqual({ upstreams: [F] });
      settle({ [F]: nine([1, "fork"], [5, "by hand"]) });
      expect(lost()).toEqual({ settled: [F] });
    }, more);
  });
  it("names one side's copy taken whole in a merge on top, whose ever it was and whatever had landed", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      on("side", { [F]: nine([1, "side"]) });
      on("upgrade/6952", { [F]: nine([5, "here"]) });
      on("fork/main", { [F]: nine([9, "landed"]) });
      takeIn("fork/main");
      const sound = git("rev-parse", "HEAD");
      for (const copy of [nine([5, "here"], [9, "landed"]), nine([1, "side"])]) {
        git("reset", "-q", "--hard", sound);
        takeIn("side", { [F]: copy });
        expect(lost(), copy).toEqual({ settled: [F] });
      }
      git("reset", "-q", "--hard", sound);
      takeIn("side");
      expect(lost()).toEqual({});
    });
  });
  it("names an edit of a branch that is older than what the target was merged into", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      git("branch", "-q", "feature", "fork/main");
      on("feature", { [OWN]: "feature\n" });
      takeIn("feature", { [OWN]: "old\n" });
      expect(lost()).toEqual({ settled: [OWN] });
    });
  });
  it("holds a merge of several heads to git's merge of them in turn", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      on("one", { [F]: nine([1, "one"]) }, [OWN]);
      on("two", { [F]: nine([9, "two"]), "own/two.ts": "" });
      git("branch", "-q", "start");
      takeIn("one two");
      // What a branch of the upgrade's own takes away is named, whoever merged it.
      expect(lost()).toEqual({ gone: [OWN] });
      git("reset", "-q", "--hard", "start");
      git("merge", "-q", "-s", "ours", "-m", "(fork) loses it all", "one", "two");
      expect(lost()).toEqual({ settled: [F, OWN, "own/two.ts"] });
    });
  });
  it("names what a merge left out, though what lands next has it no more either", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", { [F]: nine([9, "landed"]) });
      takeIn("fork/main", { [T]: tests("stays") }, [OWN]);
      on("fork/main", { [T]: tests("stays") }, [OWN]);
      takeIn("fork/main");
      expect(lost()).toEqual({ settled: [OWN, T] });
    });
  });
});

describe("what git did not settle is held to the merge's own two sides", () => {
  it("names a whole edit of either side of a merge on top, until the file changed again", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", { [F]: nine([5, "landed"]), [OWN]: "landed\n" });
      on("upgrade/6952", { [F]: nine([5, "here"]), [OWN]: "here\n" });
      takeIn("fork/main", { [F]: nine([5, "here"]), [OWN]: "landed\n" });
      expect(lost()).toEqual({ its: [F], here: [OWN] });
      on("upgrade/6952", { [F]: nine([5, "both"]), [OWN]: "both\n" });
      expect(lost()).toEqual({});
    });
  });
  it("names both edits where the merge has neither", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", { [F]: nine([5, "landed"]) });
      on("upgrade/6952", { [F]: nine([5, "here"]) });
      takeIn("fork/main", { [F]: nine() });
      expect(lost()).toEqual({ its: [F], here: [F] });
    });
  });
  it("names an edit that went with its file, where one side had deleted that", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", { [OWN]: "landed\n" });
      on("upgrade/6952", {}, [OWN]);
      takeIn("fork/main", {}, [OWN]);
      expect(lost()).toEqual({ gone: [OWN] });
      // To put it back is what was asked for, and no old copy.
      on("upgrade/6952", { [OWN]: "landed\n" });
      expect(lost()).toEqual({});
    });
  });
  it("names a file that is back, where what landed had deleted it and the merge took that", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", {}, [OWN]);
      on("upgrade/6952", { [OWN]: "here\n" });
      takeIn("fork/main", {}, [OWN]);
      expect(lost()).toEqual({});
      on("upgrade/6952", { [OWN]: "here again\n" });
      expect(lost()).toEqual({ older: [OWN] });
    });
  });
  it("names an edit of the fork's that went with the file upstream deleted, until it is back", () => {
    upgraded(
      ({ settle, on, lost }) => {
        settle({}, ["a/x.ts"]);
        expect(lost()).toEqual({ gone: ["a/x.ts"] });
        on("upgrade/6952", { "a/x.ts": nine([5, "fork"]) });
        expect(lost()).toEqual({});
      },
      {
        upstream: { "a/x.ts": nine() },
        fork: { "a/x.ts": nine([5, "fork"]) },
        nextDrops: ["a/x.ts"],
        leaves: ["a/x.ts"],
      },
    );
  });
  it.each(["merge", "zdiff3"])(
    "asks for no title that both sides changed, by git's marks in the style %s",
    (style) => {
      upgraded(({ git, on, takeIn, lost }) => {
        git("config", "merge.conflictStyle", style);
        on("fork/main", { [T]: tests("stays", "landed") });
        on("upgrade/6952", { [T]: tests("stays", "here") });
        takeIn("fork/main", { [T]: tests("stays", "landed", "here") });
        expect(lost("--dropped", `${T}::goes`)).toEqual({});
        on("upgrade/6952", { [T]: tests("stays", "here") });
        expect(lost("--dropped", `${T}::goes`)).toEqual({ older: [T], tests: [`${T}::landed`] });
      });
    },
  );
  it.each(["what landed", "the upgrade"])(
    "names the tests lost in a file that %s had moved, by its name in the merge",
    (mover) => {
      const IS = "pkgs/b/is.test.ts";
      const four = ["one", "two", "three", "four"];
      upgraded(
        ({ git, on, takeIn, lost }) => {
          const [there, here] = [tests(...four, "mover's"), tests(...four, "other's")];
          const moved = (branch: string) => on(branch, { [IS]: there }, [T]);
          const edited = (branch: string) => on(branch, { [T]: here });
          (mover === "what landed" ? moved : edited)("fork/main");
          (mover === "what landed" ? edited : moved)("upgrade/6952");
          takeIn("fork/main", { [IS]: `${tests(...four)}// Of both.\n` });
          expect(lost()).toEqual({ tests: [`${IS}::mover's`, `${IS}::other's`] });
          // Another name brings none back, and hides none that is.
          git("mv", IS, "pkgs/b/later.test.ts");
          on("upgrade/6952");
          expect(lost().tests).toEqual([`${IS}::mover's`, `${IS}::other's`]);
          on("upgrade/6952", { "pkgs/b/later.test.ts": tests(...four, "mover's", "other's") });
          expect(lost()).toEqual({});
        },
        { fork: { [T]: tests(...four) } },
      );
    },
  );
  it.each(["upstream", "the fork"])(
    "names a file that git moved along with a folder that %s renamed, and left open",
    (mover) => {
      const three = (at: string) =>
        Object.fromEntries(
          [1, 2, 3].map((one) => [`${at}/${one}.ts`, `export const n = ${one};\n`]),
        );
      const isUpstream = mover === "upstream";
      upgraded(
        ({ git, settle, on, lost }) => {
          expect(git("status", "--porcelain")).toContain("now/x.ts");
          settle({}, ["now/x.ts"]);
          expect(lost()).toEqual({ gone: ["now/x.ts"] });
          on("upgrade/6952", { "now/x.ts": nine([5, "back"]) });
          expect(lost()).toEqual({});
        },
        {
          upstream: { ...three("was"), "a/x.ts": nine() },
          ...(isUpstream
            ? {
                // The fork moved a file there, which upstream edited.
                forkDrops: ["a/x.ts"],
                fork: { "was/x.ts": nine() },
                nextDrops: Object.keys(three("was")),
                next: { ...three("now"), "a/x.ts": nine([5, "upstream"]) },
              }
            : {
                forkDrops: Object.keys(three("was")),
                fork: { ...three("now"), "a/x.ts": nine([5, "fork"]) },
                nextMoves: { "a/x.ts": "was/x.ts" },
              }),
          leaves: ["now/x.ts"],
        },
      );
    },
  );
});

describe("from a merge on, no plain commit takes a thing away", () => {
  it("names a file and a test that a commit took away, whoever had it, and no file it renamed", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      on("fork/main", { "own/landed.ts": "", "pkgs/b/landed.test.ts": tests("landed") });
      on("upgrade/6952", { "own/fix.ts": "a fix\n" });
      takeIn("fork/main");
      expect(lost()).toEqual({});
      git("mv", T, "pkgs/b/renamed.test.ts");
      on("upgrade/6952");
      expect(lost()).toEqual({});
      // Pushed, and fork/main moved up: nothing but the merges themselves says what landed.
      git("push", "-q", "origin", "HEAD:refs/heads/fork/main");
      git("branch", "-qf", "fork/main", "HEAD");
      on("upgrade/6952", { "pkgs/b/renamed.test.ts": tests("stays", "new") }, [
        "own/landed.ts",
        "own/fix.ts",
        "pkgs/b/landed.test.ts",
      ]);
      const gone = ["own/fix.ts", "own/landed.ts", "pkgs/b/landed.test.ts"];
      expect(lost()).toEqual({ gone, tests: [`${T}::goes`] });
      const meant = [...gone, `${T}::goes`].flatMap((one) => ["--dropped", one]);
      expect(lost(...meant)).toEqual({});
      on("upgrade/6952", {
        "pkgs/b/renamed.test.ts": tests("new", "stays", "goes"),
        "own/fix.ts": "another\n",
        "own/landed.ts": "",
        "pkgs/b/landed.test.ts": tests("landed"),
      });
      expect(lost()).toEqual({});
    });
  });
  it("names what was taken away before a merge, on the upgrade's line or a branch of it", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      git("branch", "-q", "start");
      on("fork/main", { "own/landed.ts": "" });
      on("upgrade/6952", { [T]: tests("stays") }, [OWN]);
      takeIn("fork/main");
      expect(lost()).toEqual({ gone: [OWN], tests: [`${T}::goes`] });
      // Two lines that each took in what landed, and the one drops what is the other's too.
      git("reset", "-q", "--hard", "start");
      git("switch", "-qc", "side");
      takeIn("fork/main");
      git("switch", "-q", "upgrade/6952");
      on("side", { [T]: tests("stays"), "clean.ts": `${git("show", "HEAD^1:clean.ts")}\n` }, [OWN]);
      on("upgrade/6952", { "own/more.ts": "" });
      takeIn("fork/main");
      takeIn("side");
      expect(lost()).toEqual({ gone: [OWN], older: ["clean.ts"], tests: [`${T}::goes`] });
      // To undo that is what was asked for, and puts no old copy back.
      git("checkout", "-q", "start", "--", "clean.ts", OWN, T);
      on("upgrade/6952");
      expect(lost()).toEqual({});
    });
  });
  it("lets what landed drop a test of a file that the upgrade had changed and moved", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      const five = ["one", "two", "three", "four", "stays"];
      on("fork/main", { [T]: tests(...five, "goes") });
      takeIn("fork/main");
      git("mv", T, "pkgs/b/is.test.ts");
      on("upgrade/6952", { "pkgs/b/is.test.ts": `// Ours.\n${tests(...five, "goes")}` });
      on("fork/main", { [T]: tests(...five) });
      takeIn("fork/main");
      expect(git("show", "HEAD:pkgs/b/is.test.ts")).not.toContain("goes");
      expect(lost()).toEqual({});
    });
  });
  it("names once what two branches lack", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("upgrade/6952", {}, [OWN]);
      on("side", { "own/side.ts": "" });
      on("upgrade/6952", { "own/more.ts": "" });
      takeIn("side");
      expect(lost()).toEqual({ gone: [OWN] });
    });
  });
  it("lets what landed take away what an earlier merge had brought", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      on("fork/main", { [F]: nine([9, "landed"]), "own/landed.ts": "" });
      takeIn("fork/main");
      on("fork/main", { [F]: nine(), [T]: tests("new name", "stays") }, [OWN, "own/landed.ts"]);
      // What a merge of its own left out is no loss of the upgrade's.
      git("branch", "-q", "left", "fork/main~1");
      on("left", { "own/left.ts": "" });
      git("switch", "-q", "fork/main");
      git("merge", "-q", "-s", "ours", "-m", "(fork) without it", "left");
      git("switch", "-q", "upgrade/6952");
      takeIn("fork/main");
      expect(lost()).toEqual({});
      // A branch that lacks the target's merge reads as what landed: what it takes away is not named.
      on("fork/main", { "own/more.ts": "" }, [F]);
      takeIn("fork/main");
      expect(lost()).toEqual({});
    });
  });
  it("names a file put back to any copy an earlier merge was made of", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      git("branch", "-q", "target");
      on("upgrade/6952", { [F]: nine([1, "here"]) });
      git("branch", "-q", "here");
      on("fork/main", { [F]: nine([9, "landed"]) }, [OWN]);
      takeIn("fork/main");
      git("branch", "-q", "first");
      on("upgrade/6952", { [F]: nine([1, "here"], [3, "then"], [9, "landed"]) });
      on("fork/main", { [F]: nine([5, "again"], [9, "landed"]) });
      takeIn("fork/main");
      git("branch", "-q", "sound");
      for (const copy of ["target", "here", "first", "fork/main", "fork/main~1"]) {
        git("checkout", "-q", copy, "--", F);
        on("upgrade/6952");
        expect(lost(), copy).toEqual({ older: [F] });
        git("reset", "-q", "--hard", "sound");
      }
      git("checkout", "-q", "target", "--", OWN);
      git("mv", F, "own/g.ts");
      on("upgrade/6952");
      expect(lost()).toEqual({ older: [OWN] });
      on("upgrade/6952", { "own/g.ts": nine([1, "here"]) });
      expect(lost()).toEqual({ older: ["own/g.ts", OWN] });
      expect(lost("--dropped", "own/g.ts", "--dropped", OWN)).toEqual({});
    });
  });
  it("names it though what lands then edits the file elsewhere, until the edit is back", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      on("fork/main", { [F]: nine([9, "landed"]) });
      takeIn("fork/main");
      on("upgrade/6952", { [F]: nine() });
      on("fork/main", { [F]: nine([1, "again"], [9, "landed"]) });
      takeIn("fork/main");
      expect(git("show", `HEAD:${F}`)).toBe(nine([1, "again"]).trim());
      expect(lost()).toEqual({ older: [F] });
      on("upgrade/6952", { [F]: nine([1, "again"], [5, "mine"], [9, "landed"]) });
      expect(lost()).toEqual({});
    });
  });
});
