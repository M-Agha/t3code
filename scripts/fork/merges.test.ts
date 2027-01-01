// oxlint-disable effecttsgo/node-builtin-import -- The tests read a file of the throwaway repo.
// What `verify` names as lost by the upgrade's merges and by the commits after them, in repos of their
// own: each case gives the whole list, so that a name too many fails it like one too few.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { mergedRepo, NEW, OLD } from "./testing.ts";

/** What each problem's first words say. */
const KINDS = {
  either: "one side removed these and the other changed them",
  settled: "git settled these",
  gone: "files of upstream's or the fork's are gone",
  tests: "tests of upstream's or the fork's are gone",
  forks: "the fork's edit to these is gone",
  upstreams: "upstream's change to these is gone",
  its: "its edit to these is gone",
  here: "the edit made here before it to these is gone",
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
/** A file of 99 lines, which git knows again after an edit, whatever its name. */
const long = (line = "line", ...changed: ReadonlyArray<readonly [number, string]>): string =>
  Array.from({ length: 99 }, (_, at) => {
    const word = changed.find(([one]) => one === at + 1)?.[1] ?? line;
    return `${word} ${at + 1}\n`;
  }).join("");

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
  it("names that line too where a later merge changes it", () => {
    upgraded(({ dir, on, takeIn, lost }) => {
      const doc = NodeFS.readFileSync(NodePath.join(dir, "FORK.md"), "utf8");
      on("fork/main", { "own/landed.ts": "" });
      takeIn("fork/main", { "FORK.md": doc.replace("20261228.6952", "20261227.6872") });
      expect(lost()).toEqual({ settled: ["FORK.md"] });
      on("upgrade/6952", { "FORK.md": doc });
      expect(lost()).toEqual({});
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
        // An edit is back, whatever mode the file has by then.
        on("fork/main", { [F]: nine([9, "landed"]) });
        takeIn("fork/main", { [F]: nine() });
        NodeFS.chmodSync(NodePath.join(dir, F), 0o755);
        on("upgrade/6952", { [F]: nine([1, "here"], [9, "landed"]) });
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
      settle({ [F]: nine([1, "fork"], [9, "upstream"]) });
      expect(lost()).toEqual({});
    }, more);
  });
  it("asks for a submodule's commit, which git cannot merge, until HEAD has that very one", () => {
    upgraded(({ git, takeIn, lost }) => {
      const at = (digit: string, path = "own/module") => {
        git("update-index", "--add", "--cacheinfo", `160000,${digit.repeat(40)},${path}`);
        git("commit", "-qm", `(fork) module ${digit}`);
      };
      git("switch", "-q", "fork/main");
      at("1");
      git("switch", "-q", "upgrade/6952");
      takeIn("fork/main");
      git("switch", "-q", "fork/main");
      at("2");
      git("switch", "-q", "upgrade/6952");
      git("merge", "-q", "-s", "ours", "-m", "(fork) keeps the old one", "fork/main");
      at("3");
      expect(lost()).toEqual({ settled: ["own/module"] });
      at("2");
      expect(lost()).toEqual({});
      // Both move it: whole, either side's, as git has no text to merge.
      at("4", "own/other");
      git("switch", "-q", "fork/main");
      at("5", "own/other");
      git("switch", "-q", "upgrade/6952");
      expect(() => git("merge", "-q", "fork/main")).toThrow(/own\/other/);
      git("update-index", "--cacheinfo", `160000,${"4".repeat(40)},own/other`);
      git("commit", "-q", "--no-edit");
      expect(lost()).toEqual({ its: ["own/other"] });
    });
  });
  it("names one side's copy taken whole in a merge on top, whose ever it was and whatever had landed", () => {
    upgraded(
      ({ git, on, takeIn, lost }) => {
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
      },
      { drops: [F] },
    );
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
    upgraded(({ git, on, takeIn, lost }) => {
      on("fork/main", { [F]: nine([5, "landed"]), [OWN]: "landed\n" });
      on("upgrade/6952", { [F]: nine([5, "here"]), [OWN]: "here\n" });
      takeIn("fork/main", { [F]: nine([5, "here"]), [OWN]: "landed\n" });
      expect(lost()).toEqual({ its: [F], here: [OWN] });
      expect(lost("--dropped", F, "--dropped", OWN)).toEqual({});
      git("branch", "-q", "left");
      git("mv", F, "own/g.ts");
      on("upgrade/6952");
      expect(lost()).toEqual({ its: ["own/g.ts"], here: [OWN] });
      git("reset", "-q", "--hard", "left");
      on("upgrade/6952", { [F]: nine([5, "both"]), [OWN]: "both\n" });
      expect(lost()).toEqual({});
    });
  });
  it("asks for no test of an open file that is gone with its name", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", { [T]: tests("stays", "goes", "landed") });
      on("upgrade/6952", { [T]: tests("stays", "goes", "here") });
      takeIn("fork/main", {}, [T]);
      expect(lost()).toEqual({ gone: [T] });
      expect(lost("--dropped", T)).toEqual({});
    });
  });
  it("asks for no test that one side took away in an open file, whoever settled it", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", { [T]: tests("stays", "landed") });
      on("upgrade/6952", { [T]: tests("stays", "goes", "here") });
      takeIn("fork/main", { [T]: tests("stays", "landed", "here") });
      expect(lost()).toEqual({});
    });
    const IT = "pkgs/b/it.test.ts";
    upgraded(({ lost }) => expect(lost()).toEqual({ upstreams: [IT] }), {
      upstream: { [IT]: `${tests("fork drops")}${nine()}` },
      fork: { [IT]: nine() },
      next: { [IT]: `${tests("fork drops")}${nine([9, "upstream"])}` },
      drops: [IT],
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
  const sides = ["upstream", "the fork", "what landed", "the upgrade"].flatMap((who) => [
    [who, "kept"],
    [who, "removed"],
  ]);
  it.each(sides)(
    "asks once of a file that %s removed and the other side changed: %s",
    (who, how) => {
      const isKept = how === "kept";
      const isTarget = who === "upstream" || who === "the fork";
      // No copy of another file, or git would read the removal as a move.
      const word = (...changed: ReadonlyArray<readonly [number, string]>) =>
        nine(...changed).replaceAll("line", "word");
      const [IT, KEPT] = ["own/it.ts", word([5, "changed"])];
      upgraded(
        ({ settle, on, takeIn, lost }) => {
          const removes = who === "what landed" ? "fork/main" : "upgrade/6952";
          if (!isTarget) {
            on(removes, {}, [IT]);
            on(removes === "fork/main" ? "upgrade/6952" : "fork/main", { [IT]: KEPT });
          }
          const settled = [isKept ? { [IT]: KEPT } : {}, isKept ? [] : [IT]] as const;
          if (isTarget) settle(...settled);
          else takeIn("fork/main", ...settled);
          const asks = (what: string) => {
            expect(lost(), what).toEqual({ either: [IT] });
            expect(lost("--dropped", IT), what).toEqual({});
          };
          asks(how);
          on("upgrade/6952", isKept ? {} : { [IT]: word([5, "back"]) }, isKept ? [IT] : []);
          asks("a commit went the other way");
        },
        {
          ...(isTarget ? { upstream: { [IT]: word() }, leaves: [IT] } : { fork: { [IT]: word() } }),
          ...(who === "upstream" ? { fork: { [IT]: KEPT }, nextDrops: [IT] } : {}),
          ...(who === "the fork" ? { forkDrops: [IT], next: { [IT]: KEPT } } : {}),
        },
      );
    },
  );
  it("asks once of a file that the upgrade removed and what landed had moved", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("upgrade/6952", {}, [F]);
      on("fork/main", { "own/to.ts": nine() }, [F]);
      takeIn("fork/main", {}, ["own/to.ts"]);
      expect(lost()).toEqual({ either: ["own/to.ts"] });
      on("upgrade/6952", { [F]: nine() });
      expect(lost("--dropped", "own/to.ts")).toEqual({});
    });
  });
  it("asks for no test of such a file that was kept without it", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", {}, [T]);
      on("upgrade/6952", { [T]: tests("stays", "goes", "here") });
      takeIn("fork/main", { [T]: tests("stays") });
      expect(lost()).toEqual({ either: [T] });
    });
  });
  it("asks nothing more of such a file that was kept, and then moved with an older copy's text", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      on("fork/main", {}, [F]);
      on("upgrade/6952", { [F]: nine([5, "here"]) });
      takeIn("fork/main", { [F]: nine([5, "here"]) });
      git("mv", F, "own/g.ts");
      on("upgrade/6952", { "own/g.ts": nine() });
      expect(lost()).toEqual({ either: [F] });
    });
  });
  it("names no place that is gone of a file each side had moved to another", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      const [THEIRS, OURS] = ["own/theirs.ts", "own/ours.ts"];
      on("fork/main", { [THEIRS]: nine() }, [F]);
      on("upgrade/6952", { [OURS]: nine() }, [F]);
      git("branch", "-q", "before");
      takeIn("fork/main", { [THEIRS]: nine(), [OURS]: nine() }, [F]);
      expect(lost()).toEqual({});
      git("reset", "-q", "--hard", "before");
      takeIn("fork/main", { [OURS]: nine() }, [F, THEIRS]);
      // A rename of one's own: the file is there, and the edit in it is asked for.
      expect(lost()).toEqual({});
    });
  });
  it("names a file in the way of a folder by the path a commit has", () => {
    // The fork's own file where upstream has a folder now.
    upgraded(
      ({ git, settle, on, lost }) => {
        const [at = ""] = git("ls-files", "own/thing~*").split("\n");
        settle({ "own/thing.md": nine() }, [at]);
        // Moved by hand, it is there.
        expect(lost()).toEqual({});
        on("upgrade/6952", {}, ["own/thing.md"]);
        expect(lost()).toEqual({ gone: ["own/thing"] });
        expect(lost("--dropped", "own/thing")).toEqual({});
      },
      {
        fork: { "own/thing": nine() },
        next: { "own/thing/x.ts": "" },
        leaves: ["own/thing~HEAD"],
      },
    );
  });
  it("asks once of a file that upstream made a folder of, and of git's own file in it that changed", () => {
    upgraded(
      ({ git, settle, lost }) => {
        const [at = ""] = git("ls-files", "a/x.ts~*").split("\n");
        settle({ "a/x.ts/index.ts": nine([5, "fork"], [9, "upstream"]) }, [at]);
        expect(lost()).toEqual({ either: ["a/x.ts"], settled: ["a/x.ts/index.ts"] });
      },
      {
        upstream: { "a/x.ts": nine() },
        fork: { "a/x.ts": nine([5, "fork"]) },
        nextDrops: ["a/x.ts"],
        next: { "a/x.ts/index.ts": "export const index = 1;\n" },
        leaves: ["a/x.ts~HEAD"],
      },
    );
  });
  it.each(["upstream", "the fork", "what landed"])(
    "names a test lost in a file that git moved along with a folder that %s renamed",
    (mover) => {
      const [THERE, IS] = ["pkgs/b/was/x.test.ts", "pkgs/b/now/x.test.ts"];
      const of = (at: string) =>
        Object.fromEntries([1, 2, 3].map((one) => [`pkgs/b/${at}/${one}.ts`, `// ${one}\n`]));
      const [was, now] = [of("was"), of("now")];
      const added = { [THERE]: tests("one", "two") };
      const isLater = mover === "what landed";
      upgraded(
        ({ settle, on, takeIn, lost }) => {
          if (isLater) {
            on("upgrade/6952", added);
            on("fork/main", now, Object.keys(was));
            takeIn("fork/main", { [IS]: tests("one") });
          } else settle({ [IS]: tests("one") });
          expect(lost()).toEqual({ tests: [`${IS}::two`] });
          on("upgrade/6952", { [IS]: tests("one", "two") });
          expect(lost()).toEqual({});
        },
        {
          upstream: was,
          ...(mover === "upstream" ? { fork: added, next: now, nextDrops: Object.keys(was) } : {}),
          ...(mover === "the fork" ? { fork: now, forkDrops: Object.keys(was), next: added } : {}),
          ...(isLater ? {} : { leaves: [IS] }),
        },
      );
    },
  );
  it("takes the upgrade's own test away in a file git did not settle, once the merge had it", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", { [T]: `${tests("stays", "goes")}// Landed.\n` });
      on("upgrade/6952", { [T]: tests("stays", "goes", "own") });
      const all = tests("stays", "goes", "own");
      takeIn("fork/main", { [T]: `${all}// Landed.\n` });
      on("upgrade/6952", { [T]: `${tests("stays", "goes")}// Landed.\n` });
      expect(lost()).toEqual({});
    });
  });
  it.each(["merge", "zdiff3"])(
    "asks for no title that both sides changed, by git's marks in the style %s",
    (style) => {
      upgraded(({ git, on, takeIn, lost }) => {
        git("config", "merge.conflictStyle", style);
        on("fork/main", { [T]: tests("stays", "landed") });
        on("upgrade/6952", { [T]: tests("stays", "here") });
        takeIn("fork/main", { [T]: tests("stays", "landed", "here") });
        expect(lost()).toEqual({});
        on("upgrade/6952", { [T]: tests("stays", "here") });
        expect(lost()).toEqual({ its: [T], tests: [`${T}::landed`] });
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
          const LATER = "pkgs/b/later.test.ts";
          expect(lost()).toEqual({ tests: [`${LATER}::mover's`, `${LATER}::other's`] });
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
          on("upgrade/6952", { "now/x.ts": long("line", [50, "back"]) });
          expect(lost()).toEqual({});
          // One side's copy whole, or the one test of it that the other lacks.
          git("reset", "-q", "--hard", "HEAD~1");
          settle({ "now/x.ts": long() });
          expect(lost()).toEqual(
            isUpstream ? { upstreams: ["now/x.ts"] } : { forks: ["now/x.ts"] },
          );
          // The side that moved it alone has no edit to lose.
          settle({ "now/x.ts": long("line", [50, isUpstream ? "upstream" : "fork"]) });
          expect(lost()).toEqual({});
        },
        {
          upstream: { ...three("was"), "a/x.ts": long() },
          ...(isUpstream
            ? {
                // The fork moved a file there, which upstream edited.
                forkDrops: ["a/x.ts"],
                fork: { "was/x.ts": long() },
                nextDrops: Object.keys(three("was")),
                next: { ...three("now"), "a/x.ts": long("line", [50, "upstream"]) },
              }
            : {
                forkDrops: Object.keys(three("was")),
                fork: { ...three("now"), "a/x.ts": long("line", [50, "fork"]) },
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
      // The fix was the upgrade's own, which can take it back.
      const gone = ["own/landed.ts", "pkgs/b/landed.test.ts"];
      const GOES = "pkgs/b/renamed.test.ts::goes";
      expect(lost()).toEqual({ gone, tests: [GOES] });
      const meant = [...gone, GOES].flatMap((one) => ["--dropped", one]);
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
  it("names a test file moved to a name no runner takes, until it has one again", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      const OFF = "pkgs/b/t.disabled.ts";
      git("mv", T, OFF);
      on("upgrade/6952");
      expect(lost()).toEqual({ gone: [T] });
      expect(lost("--dropped", T)).toEqual({});
      on("fork/main", { "own/landed.ts": "" });
      takeIn("fork/main");
      expect(lost()).toEqual({ gone: [T] });
      git("mv", OFF, "pkgs/b/again.test.ts");
      on("upgrade/6952");
      expect(lost()).toEqual({});
    });
  });
  it("asks for no title of a file that is no test", () => {
    upgraded(
      ({ on, takeIn, lost }) => {
        const text = (...names: string[]) => `${tests(...names)}${nine()}`;
        on("upgrade/6952", { [OWN]: text("said", "here") });
        on("fork/main", { [OWN]: text("said", "landed") });
        takeIn("fork/main", { [OWN]: `${nine()}// Neither.\n` });
        on("upgrade/6952", { [F]: nine([5, "no more"]) });
        expect(lost()).toEqual({});
      },
      { fork: { [F]: `test("said");\n${nine()}` } },
    );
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
      expect(lost()).toEqual({ gone: [OWN], upstreams: ["clean.ts"], tests: [`${T}::goes`] });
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
      on("upgrade/6952", { [F]: nine([9, "landed"]) });
      expect(lost()).toEqual({ its: [F] });
      git("reset", "-q", "--hard", "HEAD~1");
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
      // What landed last has all that came in, and lacks the upgrade's own edits alone.
      for (const copy of ["target", "here", "first", "fork/main~1", "fork/main"]) {
        git("checkout", "-q", copy, "--", F);
        on("upgrade/6952");
        expect(lost(), copy).toEqual(copy === "fork/main" ? {} : { its: [F] });
        git("reset", "-q", "--hard", "sound");
      }
      git("checkout", "-q", "target", "--", OWN);
      git("mv", F, "own/g.ts");
      on("upgrade/6952");
      expect(lost()).toEqual({ its: [OWN] });
      on("upgrade/6952", { "own/g.ts": nine([1, "here"]) });
      expect(lost()).toEqual({ its: ["own/g.ts", OWN] });
      expect(lost("--dropped", "own/g.ts", "--dropped", OWN)).toEqual({});
    });
  });
  it("names an edit that landed and that the upgrade had made too, once a commit takes its own back", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      git("branch", "-q", "start");
      // The fix was the landing's first, or the upgrade's: either way its copy from before is back.
      for (const first of ["fork/main", "upgrade/6952"]) {
        git("switch", "-qC", "upgrade/6952", "start");
        git("branch", "-qf", "fork/main", "start^1");
        on(first, { [F]: nine([9, "a fix"]) });
        on(first === "fork/main" ? "upgrade/6952" : "fork/main", { [F]: nine([9, "a fix"]) });
        takeIn("fork/main");
        expect(lost(), first).toEqual({});
        git("mv", F, "own/g.ts");
        on("upgrade/6952");
        expect(lost(), first).toEqual({});
        git("reset", "-q", "--hard", "HEAD~1");
        git("checkout", "-q", "start", "--", F);
        on("upgrade/6952");
        expect(lost(), first).toEqual({ its: [F] });
      }
    });
  });
  it.each(["what landed", "the upgrade", "each"])(
    "asks of a file that %s removed, and is back",
    (who) => {
      upgraded(({ on, takeIn, lost }) => {
        on("fork/main", { "own/landed.ts": "" }, who === "the upgrade" ? [] : [OWN]);
        if (who !== "what landed") on("upgrade/6952", {}, [OWN]);
        takeIn("fork/main");
        on("upgrade/6952", { [OWN]: "old\n" });
        expect(lost()).toEqual(who === "the upgrade" ? {} : { its: [OWN] });
      });
    },
  );
  it("lets the upgrade take its own work back, whatever landed beside it", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      const [NEW, EXTRA] = ["own/new.ts", tests("stays", "goes", "extra")];
      on("upgrade/6952", { [F]: nine([1, "wrong"]), [NEW]: "", [T]: EXTRA });
      on("upgrade/6952", { [T]: tests("stays", "goes") });
      on("fork/main", { [F]: nine([9, "landed"]) });
      takeIn("fork/main");
      on("upgrade/6952", { [F]: nine([9, "landed"]) }, [NEW]);
      expect(lost()).toEqual({});
      // What a merge commit has more than git's goes as it is told to, before the next merge or after it.
      const sound = git("rev-parse", "HEAD");
      for (const isLater of [false, true]) {
        git("reset", "-q", "--hard", sound);
        on("fork/main", { "own/more.ts": `${isLater}` });
        takeIn("fork/main", { [NEW]: "extra\n", [T]: EXTRA });
        expect(lost()).toEqual({ settled: [NEW, T] });
        if (isLater) {
          on("fork/main", { "own/last.ts": "" });
          takeIn("fork/main");
        }
        on("upgrade/6952", { [T]: tests("stays", "goes") }, [NEW]);
        expect(lost()).toEqual({});
      }
    });
  });
  it("names a file that one side moved and that stands at its old place too", () => {
    upgraded(
      ({ git, settle, on, lost }) => {
        const sound = git("rev-parse", "HEAD");
        settle({ "a/old.ts": nine() });
        expect(lost()).toEqual({ settled: ["a/old.ts"] });
        git("reset", "-q", "--hard", sound);
        on("upgrade/6952", { "a/old.ts": nine() });
        expect(lost()).toEqual({ upstreams: ["a/old.ts"] });
        // A move alone is no loss when it is undone.
        on("upgrade/6952", {}, ["a/new.ts"]);
        expect(lost()).toEqual({});
      },
      { upstream: { "a/old.ts": nine() }, nextMoves: { "a/old.ts": "a/new.ts" } },
    );
  });
  it("names a file both sides had changed, put back to the copy of either or to the one before both", () => {
    upgraded(({ git, on, lost }) => {
      const all = { "HEAD^1": ["upstreams"], [NEW]: ["forks"], [OLD]: ["forks", "upstreams"] };
      for (const [copy, gone] of Object.entries(all)) {
        git("checkout", "-q", copy, "--", "clean.ts");
        on("upgrade/6952");
        expect(lost(), copy).toEqual(Object.fromEntries(gone.map((side) => [side, ["clean.ts"]])));
        git("reset", "-q", "--hard", "HEAD~1");
      }
    });
  });
  it("finds what an earlier commit took away in a file that has another name by now", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      const four = ["one", "two", "three", "four"];
      on("fork/main", { [F]: nine([9, "landed"]), [T]: tests(...four, "goes") });
      takeIn("fork/main");
      on("upgrade/6952", { [F]: nine(), [T]: tests(...four) });
      on("fork/main", { "own/more.ts": "" });
      takeIn("fork/main");
      expect(lost()).toEqual({ its: [F], tests: [`${T}::goes`] });
      git("mv", F, "own/g.ts");
      git("mv", T, "pkgs/b/is.test.ts");
      on("upgrade/6952", {
        "own/g.ts": nine([1, "here"], [9, "landed"]),
        "pkgs/b/is.test.ts": tests(...four, "goes"),
      });
      expect(lost()).toEqual({});
    });
  });
  it("names no copy that was put back, once HEAD has all it lacked or all that came in", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      on("fork/main", { [F]: nine([5, "landed"]) });
      takeIn("fork/main");
      // The upgrade wrote over what landed, so that only its own copy tells that it is back.
      on("upgrade/6952", { [F]: nine([1, "here"], [5, "both"]) });
      on("fork/main", { "own/one.ts": "" });
      takeIn("fork/main");
      on("upgrade/6952", { [F]: nine() });
      on("fork/main", { "own/two.ts": "" });
      takeIn("fork/main");
      expect(lost()).toEqual({ its: [F] });
      git("branch", "-q", "back");
      for (const copy of [nine([1, "here"], [5, "both"]), nine([5, "landed"])]) {
        git("reset", "-q", "--hard", "back");
        on("upgrade/6952", { [F]: copy });
        expect(lost(), copy).toEqual({});
      }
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
      expect(lost()).toEqual({ its: [F] });
      on("upgrade/6952", { [F]: nine([1, "again"], [5, "mine"], [9, "landed"]) });
      expect(lost()).toEqual({});
    });
  });
});

describe("what each side brought is asked for at HEAD, whatever the way there", () => {
  const X = "own/x.ts";
  it.each([true, false])(
    "lets the upgrade undo what it had put back of upstream's removals, a landing in between: %s",
    (isLanded) => {
      const [SHIM, IT] = ["lib/old.ts", "pkgs/b/up.test.ts"];
      upgraded(
        ({ git, on, takeIn, lost }) => {
          on("upgrade/6952", {
            "lib/x.ts": "whole\n",
            [SHIM]: 'export * from "./new.ts";\n',
            [IT]: tests("stays", "dropped"),
          });
          if (isLanded) {
            on("fork/main", { [IT]: tests("stays", "dropped", "landed") });
            takeIn("fork/main");
          }
          expect(git("ls-files", "lib/x.ts")).toBe("lib/x.ts");
          expect(lost()).toEqual({ upstreams: [SHIM, "lib/x.ts", IT] });
          on("upgrade/6952", { [IT]: tests("stays", ...(isLanded ? ["landed"] : [])) }, [
            "lib/x.ts",
            SHIM,
          ]);
          expect(lost()).toEqual({});
        },
        {
          upstream: {
            "lib/x.ts": "whole\n",
            [SHIM]: long("shim"),
            [IT]: tests("stays", "dropped"),
          },
          nextDrops: ["lib/x.ts"],
          nextMoves: { [SHIM]: "lib/new.ts" },
          next: { [IT]: tests("stays") },
        },
      );
    },
  );
  const [THEIRS, OURS] = ["own/theirs.ts", "own/ours.ts"];
  it("finds the edit of a landing in a file each side had moved to another place", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      on("fork/main", { [THEIRS]: nine([5, "landed"]) }, [F]);
      on("upgrade/6952", { [OURS]: nine([5, "here"]) }, [F]);
      git("branch", "-q", "before");
      const both = nine([5, "both"]);
      const all: ReadonlyArray<readonly [Files, Named]> = [
        [{ [OURS]: both }, {}],
        [{ [THEIRS]: both }, {}],
        [{ [OURS]: nine([5, "here"]) }, { its: [OURS] }],
        [{ [THEIRS]: nine([5, "landed"]) }, { here: [THEIRS] }],
      ];
      for (const [files, named] of all) {
        git("reset", "-q", "--hard", "before");
        takeIn("fork/main", files, files[OURS] === undefined ? [F, OURS] : [F, THEIRS]);
        expect(lost(), JSON.stringify(named)).toEqual(named);
      }
    });
  });
  it("finds either edit in a file that upstream and the fork had moved apart", () => {
    const both = long("word", [1, "fork"], [9, "upstream"]);
    upgraded(
      ({ settle, lost }) => {
        const all: ReadonlyArray<readonly [Files, Named]> = [
          [{ [OURS]: both }, {}],
          [{ [THEIRS]: both }, {}],
          [{ [OURS]: long("word", [1, "fork"]) }, { upstreams: [OURS] }],
          [{ [THEIRS]: long("word", [9, "upstream"]) }, { forks: [THEIRS] }],
        ];
        for (const [files, named] of all) {
          settle(files, files[OURS] === undefined ? [X, OURS] : [X, THEIRS]);
          expect(lost(), JSON.stringify(named)).toEqual(named);
        }
      },
      {
        upstream: { [X]: long("word") },
        forkDrops: [X],
        fork: { [OURS]: long("word", [1, "fork"]) },
        nextDrops: [X],
        next: { [THEIRS]: long("word", [9, "upstream"]) },
        leaves: [X, OURS, THEIRS],
      },
    );
  });
  it("finds the edits of a file git stopped on that the merge has at another place", () => {
    upgraded(
      ({ git, on, takeIn, lost }) => {
        on("fork/main", { [X]: long("line", [50, "landed"]) });
        on("upgrade/6952", { [X]: long("line", [50, "here"]) });
        git("branch", "-q", "before");
        const all: ReadonlyArray<readonly [string, Named]> = [
          [long("line", [50, "landed, and here"]), {}],
          [long("line", [50, "here"]), { its: ["own/g.ts"] }],
          [long("line", [50, "landed"]), { here: ["own/g.ts"] }],
          [long(), { its: ["own/g.ts"], here: ["own/g.ts"] }],
        ];
        for (const [text, named] of all) {
          git("reset", "-q", "--hard", "before");
          takeIn("fork/main", { "own/g.ts": text }, [X]);
          expect(lost(), JSON.stringify(named)).toEqual(named);
        }
      },
      { fork: { [X]: long() } },
    );
  });
  it("finds upstream's edit in a file the merge keeps in the folder that upstream renamed", () => {
    const three = (at: string) =>
      Object.fromEntries([1, 2, 3].map((one) => [`${at}/${one}.ts`, long(`word ${one}`)]));
    upgraded(
      ({ settle, lost }) => {
        settle({ "was/x.ts": long("line", [50, "upstream"]) }, ["now/x.ts"]);
        expect(lost()).toEqual({});
        settle({ "was/x.ts": long() });
        expect(lost()).toEqual({ upstreams: ["was/x.ts"] });
      },
      {
        upstream: { ...three("was"), "a/x.ts": long() },
        forkDrops: ["a/x.ts"],
        fork: { "was/x.ts": long() },
        nextDrops: Object.keys(three("was")),
        next: { ...three("now"), "a/x.ts": long("line", [50, "upstream"]) },
        leaves: ["now/x.ts"],
      },
    );
  });
  it("holds the upgrade to what landed on it once it was pushed", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      git("branch", "-qf", "fork/main", "HEAD");
      const LANDED = "pkgs/b/landed.test.ts";
      on("fork/main", {
        "own/feature.ts": "feature\n",
        [LANDED]: tests("landed"),
        [T]: tests("stays", "goes", "more"),
        [F]: nine([9, "landed"]),
      });
      on("upgrade/6952", { "own/more.ts": "more\n" });
      takeIn("fork/main");
      expect(lost()).toEqual({});
      on("upgrade/6952", { [T]: tests("stays", "goes"), [F]: nine() }, ["own/feature.ts", LANDED]);
      expect(lost()).toEqual({
        gone: ["own/feature.ts", LANDED],
        its: [T, F].toSorted(),
        tests: [`${T}::more`],
      });
    });
  });
  it("finds upstream's edit in a file it had moved, where mergiraf dropped it", () => {
    upgraded(({ lost }) => expect(lost()).toEqual({ upstreams: ["own/to.ts"] }), {
      upstream: { [X]: long() },
      fork: { [X]: long("line", [1, "fork"]) },
      nextMoves: { [X]: "own/to.ts" },
      next: { "own/to.ts": long("line", [99, "upstream"]) },
      drops: ["own/to.ts"],
    });
  });
  it("finds the other side's whole copy in a file that one side had moved", () => {
    upgraded(
      ({ settle, lost }) => {
        settle({ "own/to.ts": long("line", [50, "fork"]) });
        expect(lost()).toEqual({ upstreams: ["own/to.ts"] });
        settle({ "own/to.ts": long("line", [50, "upstream"]) });
        expect(lost()).toEqual({ forks: ["own/to.ts"] });
      },
      {
        upstream: { [X]: long() },
        fork: { [X]: long("line", [50, "fork"]) },
        nextMoves: { [X]: "own/to.ts" },
        next: { "own/to.ts": long("line", [50, "upstream"]) },
        leaves: ["own/to.ts"],
      },
    );
  });
  it("names a landed file that was renamed, another landing later, and then removed", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      on("fork/main", { [X]: long("landed") });
      takeIn("fork/main");
      git("mv", X, "own/to.ts");
      on("upgrade/6952");
      on("fork/main", { "own/more.ts": "more\n" });
      takeIn("fork/main");
      expect(lost()).toEqual({});
      on("upgrade/6952", {}, ["own/to.ts"]);
      expect(lost()).toEqual({ gone: [X] });
    });
  });
  it("names what a branch of its own brought, which had taken the upgrade in", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      git("branch", "-q", "side", "fork/main");
      on("side", { [F]: nine([9, "side"]), [X]: "side\n" });
      on("upgrade/6952", { "own/fix.ts": "a fix\n" });
      git("switch", "-q", "side");
      git("merge", "-q", "--no-ff", "-m", "(fork) takes the upgrade in", "upgrade/6952");
      git("switch", "-q", "upgrade/6952");
      on("upgrade/6952", { "own/more.ts": "more\n" });
      takeIn("side");
      expect(lost()).toEqual({});
      // Its own fix it may take back, though that branch had it.
      on("upgrade/6952", { [F]: nine() }, [X, "own/fix.ts"]);
      expect(lost()).toEqual({ gone: [X], its: [F] });
    });
  });
  it("names what the second of two heads brought in one merge", () => {
    upgraded(({ git, on, takeIn, lost }) => {
      git("branch", "-q", "two", "fork/main");
      on("fork/main", { [X]: "landed\n" });
      on("two", { [F]: nine([9, "two"]) });
      takeIn("fork/main two");
      expect(lost()).toEqual({});
      on("upgrade/6952", { [F]: nine() }, [X]);
      expect(lost()).toEqual({ gone: [X], its: [F] });
    });
  });
  it("asks nothing of a file that came back with more in it", () => {
    upgraded(
      ({ on, takeIn, lost }) => {
        on("upgrade/6952", {}, [X]);
        on("fork/main", { "own/landed.ts": "landed\n" });
        takeIn("fork/main");
        expect(lost()).toEqual({ gone: [X] });
        on("upgrade/6952", { [X]: nine([5, "and more"]) });
        expect(lost()).toEqual({});
      },
      { next: { [X]: nine() } },
    );
  });
  it("names a file that what landed had removed, back with another text", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", {}, [OWN]);
      takeIn("fork/main");
      expect(lost()).toEqual({});
      on("upgrade/6952", { [OWN]: "another\n" });
      expect(lost()).toEqual({ its: [OWN] });
      // A later landing that has it again has the say, and the upgrade's own text went for it.
      on("fork/main", { [OWN]: "again\n" });
      takeIn("fork/main", { [OWN]: "again\n" });
      expect(lost()).toEqual({ here: [OWN] });
      // And it is that landing's then, which the one that had removed it does not excuse.
      on("upgrade/6952", {}, [OWN]);
      expect(lost()).toEqual({ gone: [OWN] });
    });
  });
  it("holds a test file that came back to the tests it had", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("upgrade/6952", {}, [T]);
      on("fork/main", { "own/landed.ts": "landed\n" });
      takeIn("fork/main");
      on("upgrade/6952", { [T]: tests("stays") });
      expect(lost()).toEqual({ tests: [`${T}::goes`] });
      on("upgrade/6952", { [T]: tests("goes", "stays") });
      expect(lost()).toEqual({});
    });
  });
  it("names one side's whole copy over a conflict, until more of the file has changed", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", { [F]: nine([5, "landed"]) });
      on("upgrade/6952", { [F]: nine([5, "here"]) });
      takeIn("fork/main", { [F]: nine([5, "here"]) });
      expect(lost()).toEqual({ its: [F] });
      on("fork/main", { [F]: nine([1, "more"], [5, "landed"]) });
      takeIn("fork/main");
      expect(lost()).toEqual({});
    });
  });
  it("asks nothing of a branch for what it had put back, once that is undone", () => {
    upgraded(({ on, takeIn, lost }) => {
      on("fork/main", { [F]: nine([9, "landed"]) }, [OWN]);
      takeIn("fork/main");
      on("side", { [F]: nine(), [OWN]: "old\n", [X]: "side\n" });
      on("upgrade/6952", { "own/more.ts": "more\n" });
      takeIn("side");
      expect(lost()).toEqual({ its: [F, OWN] });
      on("upgrade/6952", { [F]: nine([9, "landed"]) }, [OWN]);
      expect(lost()).toEqual({});
      // What else it brought is asked for.
      on("upgrade/6952", {}, [X]);
      expect(lost()).toEqual({ gone: [X] });
    });
  });
  it("takes no file that landed for another like it that is gone", () => {
    upgraded(
      ({ on, takeIn, lost }) => {
        on("fork/main", { "own/like.ts": long("line", [50, "like"]) });
        takeIn("fork/main");
        expect(lost()).toEqual({});
        on("upgrade/6952", {}, [X]);
        expect(lost()).toEqual({ gone: [X] });
      },
      { fork: { [X]: long() } },
    );
  });
  it("knows upstream's new file again that the upgrade renamed, whatever lands then", () => {
    upgraded(
      ({ git, on, takeIn, lost }) => {
        // Two, as git looks for no more than its limit allows.
        git("config", "diff.renameLimit", "1");
        on("upgrade/6952", { "own/1.ts": long("1", [50, "a"]), "own/2.ts": long("2", [50, "b"]) }, [
          X,
          "own/y.ts",
        ]);
        on("fork/main", { "own/landed.ts": "landed\n" });
        takeIn("fork/main");
        expect(lost()).toEqual({});
        on("upgrade/6952", {}, ["own/1.ts"]);
        expect(lost()).toEqual({ gone: [X] });
      },
      { next: { [X]: long("1"), "own/y.ts": long("2") } },
    );
  });
});

describe("the one question is for the sides that its merge has", () => {
  const [IT, MOVED, GIVEN] = ["own/it.ts", "own/moved.ts", ["--dropped", "own/it.ts"]];
  const asked = {
    upstream: { [IT]: long() },
    fork: { [IT]: long("line", [1, "fork"]) },
    nextDrops: [IT],
    leaves: [IT],
  };
  it("asks for what lands later in a file that was kept, and then moved", () => {
    upgraded(({ git, settle, on, takeIn, lost }) => {
      settle();
      git("mv", IT, MOVED);
      on("upgrade/6952");
      expect(lost()).toEqual({ either: [IT] });
      on("fork/main", { [IT]: long("line", [1, "fork"], [99, "landed"]) });
      git("branch", "-q", "before");
      takeIn("fork/main");
      expect(lost(...GIVEN)).toEqual({});
      git("checkout", "-q", "HEAD^1", "--", MOVED);
      on("upgrade/6952");
      expect(lost(...GIVEN)).toEqual({ its: [MOVED] });
      git("reset", "-q", "--hard", "before");
      takeIn("fork/main", { [MOVED]: long("line", [1, "fork"]) });
      expect(lost(...GIVEN)).toEqual({ settled: [MOVED] });
    }, asked);
  });
  it("names a new file at the old place where a landing brought it, and not the upgrade's own", () => {
    upgraded(
      ({ git, settle, on, takeIn, lost }) => {
        settle();
        const given = ["--dropped", MOVED];
        expect(lost()).toEqual({ either: [MOVED] });
        git("branch", "-q", "before");
        // The file itself may go on, under another name and without the edit.
        git("mv", MOVED, "own/last.ts");
        on("upgrade/6952", { "own/last.ts": long() });
        expect(lost(...given)).toEqual({});
        git("reset", "-q", "--hard", "before");
        on("upgrade/6952", { [IT]: "new\n" });
        expect(lost(...given)).toEqual({});
        on("upgrade/6952", {}, [IT]);
        expect(lost(...given)).toEqual({});
        git("reset", "-q", "--hard", "before");
        on("fork/main", { [IT]: "landed\n" });
        takeIn("fork/main");
        expect(lost(...given)).toEqual({});
        on("upgrade/6952", {}, [IT]);
        expect(lost(...given)).toEqual({ gone: [IT] });
      },
      {
        ...asked,
        forkDrops: [IT],
        fork: { [MOVED]: long("line", [1, "fork"]) },
        leaves: [MOVED],
      },
    );
  });
});
