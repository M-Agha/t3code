// oxlint-disable effecttsgo/node-builtin-import -- The tests read a file of the throwaway repo.
// What `verify` names as lost by the upgrade's merge and by the commits after it, in repos of their own: each case gives the whole list, so that a name too many fails it like one too few.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";

import { fakeMergiraf, mergedRepo, NEW, OLD } from "./testing.ts";

/** What each problem's first words say. */
const KINDS = {
  either: "one side removed these and the other changed them",
  settled: "git settled these",
  gone: "files of upstream's or the fork's are gone",
  tests: "tests of upstream's or the fork's are gone",
  forks: "the fork's edit to these is gone",
  upstreams: "upstream's change to these is gone",
};
type Named = Partial<Record<keyof typeof KINDS, string[]>>;
const namedIn = (out: string): Named => {
  const named: Named = {};
  let kind: keyof typeof KINDS = "settled";
  for (const line of out.slice(out.indexOf("== Quick checks")).split("\n")) {
    const what = (Object.keys(KINDS) as Array<keyof typeof KINDS>).find((one) =>
      line.startsWith(`- [ ] ${KINDS[one]}`),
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
  /** Makes the target's merge anew, on the old head with what `ready` does to it; `stops` as it is told. */
  readonly again: (ready: () => void, stops?: boolean) => void;
  /** A commit of the upgrade's own after the merge. */
  readonly later: (files?: Files, gone?: ReadonlyArray<string>) => void;
  /** What `verify` names, held to its exit code. */
  readonly lost: (...args: string[]) => Named;
}
/** The fork has two files and two tests of its own, and `fork/main` stays where the target found it. */
const upgraded = (body: (repo: Upgrade) => void, more: Parameters<typeof mergedRepo>[1] = {}) =>
  mergedRepo(
    (repo) => {
      const { git, write, commit, sync, verify } = repo;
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
        again: (ready, stops = false) => {
          git("reset", "-q", "--hard", "HEAD^1");
          ready();
          git("switch", "-qC", "fork/main");
          const { status, out } = sync(["merge", "--target", NEW], {
            MERGIRAF: fakeMergiraf(repo.dir),
          });
          expect(status, out).toBe(stops ? 1 : 0);
          if (!stops) settle();
        },
        later: (files = {}, gone = []) => {
          put(files, gone);
          commit("(fork) after the merge");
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

describe("the merge changes only what git did not settle", () => {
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
    const [BIN, RUN] = ["own/f.bin", "own/run.txt"];
    upgraded(
      ({ git, settle, later, lost }) => {
        settle({ [F]: nine(), [BIN]: "\0old", [RUN]: "one\n" });
        expect(lost()).toEqual({ settled: [BIN, F, RUN] });
        // Half of it is not all of it, and of a binary nobody can tell.
        later({ [F]: nine([1, "next"]), [BIN]: "\0next and more", [RUN]: "two\n" });
        expect(lost()).toEqual({ settled: [BIN, F] });
        later({ [F]: nine([1, "next"], [5, "mine"], [9, "next"]), [BIN]: "\0next" });
        expect(lost()).toEqual({});
        git("mv", F, "own/g.ts");
        later();
        expect(lost()).toEqual({});
      },
      {
        upstream: { [F]: nine(), [BIN]: "\0old", [RUN]: "one\n" },
        next: { [F]: nine([1, "next"], [9, "next"]), [BIN]: "\0next", [RUN]: "two\n" },
      },
    );
  });
  it("asks for a file's mode too, which no edit of the file brings back", () => {
    upgraded(
      ({ dir, settle, later, lost }) => {
        const mode = (path: string, bits: number) =>
          NodeFS.chmodSync(NodePath.join(dir, path), bits);
        mode(OWN, 0o755);
        settle({ [F]: nine() });
        later({ [OWN]: "another\n" });
        expect(lost()).toEqual({ settled: [F, OWN] });
        mode(OWN, 0o644);
        // An edit is back, whatever mode the file has by then.
        mode(F, 0o755);
        later({ [F]: nine([1, "here"], [9, "next"]) });
        expect(lost()).toEqual({});
      },
      { upstream: { [F]: nine() }, next: { [F]: nine([9, "next"]) } },
    );
  });
  it("asks nothing of the route tree, which its generator writes", () => {
    const ROUTE = "apps/web/src/routes/next.tsx";
    const TREE = "apps/web/src/routeTree.gen.ts";
    upgraded(
      ({ settle, later, lost }) => {
        settle({ [TREE]: "index.tsx\nnext.tsx\n" });
        expect(lost()).toEqual({});
        // Its copy from before the merge.
        later({ [TREE]: "index.tsx\n" }, [ROUTE]);
        expect(lost("--dropped", ROUTE)).toEqual({});
      },
      { next: { [ROUTE]: "", [TREE]: "index.tsx\nnext.tsx // upstream's\n" } },
    );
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
    upgraded(({ dir, git, again, settle, lost }) => {
      const at = (digit: string) => {
        // git reads a submodule whose folder is missing as a change.
        NodeFS.mkdirSync(NodePath.join(dir, "own/module"), { recursive: true });
        git("update-index", "--add", "--cacheinfo", `160000,${digit.repeat(40)},own/module`);
      };
      const commit = (digit: string) => {
        at(digit);
        git("commit", "-qm", `(fork) module ${digit}`);
      };
      again(() => commit("1"));
      expect(lost()).toEqual({});
      at("2");
      git("commit", "-q", "--amend", "--no-edit");
      commit("3");
      expect(lost()).toEqual({ settled: ["own/module"] });
      commit("1");
      expect(lost()).toEqual({});
      // In a commit after the merge it is the upgrade's own to move.
      git("reset", "-q", "--hard", "HEAD~2");
      at("1");
      settle();
      commit("3");
      expect(lost()).toEqual({});
    });
  });
});

describe("what git did not settle is held to both sides", () => {
  const clash = {
    upstream: { [F]: nine(), [OWN]: "old\n" },
    fork: { [F]: nine([5, "fork"]), [OWN]: "fork\n" },
    next: { [F]: nine([5, "upstream"]), [OWN]: "upstream\n" },
    leaves: [F, OWN],
  };
  it("names a whole edit of either side, until the file changed again", () => {
    upgraded(({ git, settle, later, lost }) => {
      settle({ [F]: nine([5, "fork"]), [OWN]: "upstream\n" });
      expect(lost()).toEqual({ forks: [OWN], upstreams: [F] });
      expect(lost("--dropped", F, "--dropped", OWN)).toEqual({});
      git("branch", "-q", "left");
      git("mv", F, "own/g.ts");
      later();
      expect(lost()).toEqual({ forks: [OWN], upstreams: ["own/g.ts"] });
      git("reset", "-q", "--hard", "left");
      later({ [F]: nine([5, "both"]), [OWN]: "both\n" });
      expect(lost()).toEqual({});
    }, clash);
  });
  it("names the other side's edit of a binary that both sides changed", () => {
    const [BIN, NEXTS] = ["own/f.bin", "own/next.bin"];
    upgraded(
      ({ git, settle, later, lost }) => {
        // git leaves the fork's in the tree, which settles nothing.
        settle({ [BIN]: "\0fork" });
        expect(lost()).toEqual({ upstreams: [BIN] });
        settle({ [BIN]: "\0both" });
        expect(lost()).toEqual({});
        // The fork left the other one as it was, and has no edit in it to lose.
        git("mv", NEXTS, "own/is.bin");
        later();
        expect(lost()).toEqual({});
      },
      {
        upstream: { [BIN]: "\0old", [NEXTS]: "\0theirs" },
        fork: { [BIN]: "\0fork" },
        next: { [BIN]: "\0upstream", [NEXTS]: "\0theirs now" },
        leaves: [BIN],
      },
    );
  });
  it("names both edits where the merge has neither", () => {
    upgraded(({ settle, lost }) => {
      settle({ [F]: nine(), [OWN]: "both\n" });
      expect(lost()).toEqual({ forks: [F], upstreams: [F] });
    }, clash);
  });
  const tested = {
    upstream: { [T]: tests("stays", "goes") },
    fork: { [T]: tests("stays", "goes", "fork's") },
    next: { [T]: tests("stays", "goes", "upstream's") },
    leaves: [T],
  };
  it("asks for no test of an open file that is gone with its name", () => {
    upgraded(({ settle, lost }) => {
      settle({}, [T]);
      expect(lost()).toEqual({ gone: [T] });
      expect(lost("--dropped", T)).toEqual({});
    }, tested);
  });
  it("names a test of either side that the answer lacks, and takes back the upgrade's own", () => {
    upgraded(({ settle, later, lost }) => {
      settle({ [T]: `${tests("stays", "goes")}// Of both.\n` });
      expect(lost()).toEqual({ tests: [`${T}::fork's`, `${T}::upstream's`] });
      settle({ [T]: tests("stays", "goes", "fork's", "upstream's", "own") });
      expect(lost()).toEqual({});
      later({ [T]: tests("stays", "goes", "fork's", "upstream's") });
      expect(lost()).toEqual({});
      later({ [T]: tests("stays", "goes", "fork's") });
      expect(lost()).toEqual({ upstreams: [T], tests: [`${T}::upstream's`] });
    }, tested);
  });
  it("asks for no title that both sides changed, nor for a test that one side took away", () => {
    upgraded(
      ({ settle, lost }) => {
        settle({ [T]: tests("stays", "upstream's", "fork's") });
        expect(lost()).toEqual({});
      },
      { ...tested, fork: { [T]: tests("stays", "fork's") } },
    );
    upgraded(
      ({ settle, lost }) => {
        settle({ [T]: tests("stays", "upstream's", "fork's") });
        expect(lost()).toEqual({});
      },
      { ...tested, next: { [T]: tests("stays", "upstream's") } },
    );
    const IT = "pkgs/b/it.test.ts";
    upgraded(({ lost }) => expect(lost()).toEqual({ upstreams: [IT] }), {
      upstream: { [IT]: `${tests("fork drops")}${nine()}` },
      fork: { [IT]: nine() },
      next: { [IT]: `${tests("fork drops")}${nine([9, "upstream"])}` },
      drops: [IT],
    });
  });
  it("asks for no title of a file that is no test", () => {
    const text = (...names: string[]) => `${tests(...names)}${nine()}`;
    upgraded(
      ({ settle, lost }) => {
        settle({ [OWN]: `${nine()}// Neither.\n` });
        expect(lost()).toEqual({});
      },
      {
        upstream: { [OWN]: text("said") },
        fork: { [OWN]: text("said", "fork's") },
        next: { [OWN]: text("said", "upstream's") },
        leaves: [OWN],
      },
    );
  });
  const sides = ["upstream", "the fork"].flatMap((who) => [
    [who, "kept"],
    [who, "removed"],
  ]);
  it.each(sides)(
    "asks once of a file that %s removed and the other side changed: %s",
    (who, how) => {
      const isKept = how === "kept";
      // No copy of another file, or git would read the removal as a move.
      const word = (...changed: ReadonlyArray<readonly [number, string]>) =>
        nine(...changed).replaceAll("line", "word");
      const [IT, KEPT] = ["own/it.ts", word([5, "changed"])];
      upgraded(
        ({ settle, later, lost }) => {
          settle(isKept ? { [IT]: KEPT } : {}, isKept ? [] : [IT]);
          const asks = (what: string) => {
            expect(lost(), what).toEqual({ either: [IT] });
            expect(lost("--dropped", IT), what).toEqual({});
          };
          asks(how);
          later(isKept ? {} : { [IT]: word([5, "back"]) }, isKept ? [IT] : []);
          asks("a commit went the other way");
        },
        {
          upstream: { [IT]: word() },
          leaves: [IT],
          ...(who === "upstream"
            ? { fork: { [IT]: KEPT }, nextDrops: [IT] }
            : { forkDrops: [IT], next: { [IT]: KEPT } }),
        },
      );
    },
  );
  it("asks once of a file that the fork removed and upstream had moved", () => {
    const [WAS, TO] = ["own/was.ts", "own/to.ts"];
    upgraded(
      ({ settle, later, lost }) => {
        settle({}, [TO]);
        expect(lost()).toEqual({ either: [TO] });
        later({ [WAS]: long() });
        expect(lost("--dropped", TO)).toEqual({});
      },
      {
        upstream: { [WAS]: long() },
        forkDrops: [WAS],
        nextMoves: { [WAS]: TO },
        leaves: [TO],
      },
    );
  });
  const asked = {
    upstream: { "own/it.ts": long() },
    fork: { "own/it.ts": long("line", [1, "fork"]) },
    nextDrops: ["own/it.ts"],
    leaves: ["own/it.ts"],
  };
  it("asks nothing more of such a file: no test it was kept without, no older text it was moved with", () => {
    upgraded(
      ({ settle, lost }) => {
        settle({ [T]: tests("stays") });
        expect(lost()).toEqual({ either: [T] });
      },
      { ...tested, next: {}, nextDrops: [T] },
    );
    upgraded(({ git, settle, later, lost }) => {
      settle();
      git("mv", "own/it.ts", "own/moved.ts");
      later({ "own/moved.ts": long() });
      expect(lost()).toEqual({ either: ["own/it.ts"] });
    }, asked);
  });
  it("names no new file of the upgrade's own at the old place of such a file", () => {
    const [IT, MOVED] = ["own/it.ts", "own/moved.ts"];
    upgraded(
      ({ git, settle, later, lost }) => {
        settle();
        const given = ["--dropped", MOVED];
        expect(lost()).toEqual({ either: [MOVED] });
        git("branch", "-q", "before");
        // The file itself may go on, under another name and without the edit.
        git("mv", MOVED, "own/last.ts");
        later({ "own/last.ts": long() });
        expect(lost(...given)).toEqual({});
        git("reset", "-q", "--hard", "before");
        later({ [IT]: "new\n" });
        expect(lost(...given)).toEqual({});
        later({}, [IT]);
        expect(lost(...given)).toEqual({});
      },
      { ...asked, forkDrops: [IT], fork: { [MOVED]: long("line", [1, "fork"]) }, leaves: [MOVED] },
    );
  });
  it("names no place that is gone of a file each side had moved to another", () => {
    const [WAS, THEIRS, OURS] = ["own/was.ts", "own/theirs.ts", "own/ours.ts"];
    upgraded(
      ({ settle, lost }) => {
        settle({ [THEIRS]: long(), [OURS]: long() }, [WAS]);
        expect(lost()).toEqual({});
        settle({ [OURS]: long() }, [THEIRS]);
        expect(lost()).toEqual({});
      },
      {
        upstream: { [WAS]: long() },
        forkDrops: [WAS],
        fork: { [OURS]: long() },
        nextMoves: { [WAS]: THEIRS },
        leaves: [WAS, THEIRS, OURS],
      },
    );
  });
  it("names a file in the way of a folder by the path a commit has", () => {
    // The fork's own file where upstream has a folder now.
    upgraded(
      ({ git, settle, later, lost }) => {
        const [at = ""] = git("ls-files", "own/thing~*").split("\n");
        settle({ "own/thing.md": nine() }, [at]);
        // Moved by hand, it is there.
        expect(lost()).toEqual({});
        later({}, ["own/thing.md"]);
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
  it.each(["upstream", "the fork"])(
    "names a test lost in a file that git moved along with a folder that %s renamed",
    (mover) => {
      const [THERE, IS] = ["pkgs/b/was/x.test.ts", "pkgs/b/now/x.test.ts"];
      const of = (at: string) =>
        Object.fromEntries([1, 2, 3].map((one) => [`pkgs/b/${at}/${one}.ts`, `// ${one}\n`]));
      const [was, now] = [of("was"), of("now")];
      const added = { [THERE]: tests("one", "two") };
      upgraded(
        ({ settle, later, lost }) => {
          settle({ [IS]: tests("one") });
          expect(lost()).toEqual({ tests: [`${IS}::two`] });
          later({ [IS]: tests("one", "two") });
          expect(lost()).toEqual({});
        },
        {
          upstream: was,
          ...(mover === "upstream"
            ? { fork: added, next: now, nextDrops: Object.keys(was) }
            : { fork: now, forkDrops: Object.keys(was), next: added }),
          leaves: [IS],
        },
      );
    },
  );
  it.each(["upstream", "the fork"])(
    "names the tests lost in a file that %s had moved, by its name at HEAD",
    (mover) => {
      const [WAS, IS] = ["pkgs/b/was.test.ts", "pkgs/b/is.test.ts"];
      const LATER = "pkgs/b/later.test.ts";
      const four = ["one", "two", "three", "four"];
      const [there, here] = [tests(...four, "mover's"), tests(...four, "other's")];
      upgraded(
        ({ git, settle, later, lost }) => {
          settle({ [IS]: `${tests(...four)}// Of both.\n` });
          expect(lost()).toEqual({ tests: [`${IS}::mover's`, `${IS}::other's`] });
          // Another name brings none back, and hides none that is.
          git("mv", IS, LATER);
          later();
          expect(lost()).toEqual({ tests: [`${LATER}::mover's`, `${LATER}::other's`] });
          later({ [LATER]: tests(...four, "mover's", "other's") });
          expect(lost()).toEqual({});
        },
        {
          upstream: { [WAS]: tests(...four) },
          ...(mover === "upstream"
            ? { fork: { [WAS]: here }, nextDrops: [WAS], next: { [IS]: there } }
            : { forkDrops: [WAS], fork: { [IS]: there }, next: { [WAS]: here } }),
          leaves: [WAS, IS],
        },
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
        ({ git, settle, later, lost }) => {
          expect(git("status", "--porcelain")).toContain("now/x.ts");
          settle({}, ["now/x.ts"]);
          expect(lost()).toEqual({ gone: ["now/x.ts"] });
          later({ "now/x.ts": long("line", [50, "back"]) });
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

describe("no plain commit takes a thing away", () => {
  it("names a file and a test that a commit took away, whoever had it, and no file it renamed", () => {
    const [THEIRS, NEXT] = ["own/next.ts", "pkgs/b/next.test.ts"];
    const files = { [THEIRS]: "next\n", [NEXT]: tests("next") };
    upgraded(
      ({ git, later, lost }) => {
        const IS = "pkgs/b/renamed.test.ts";
        later({ "own/fix.ts": "a fix\n" });
        git("mv", T, IS);
        later();
        expect(lost()).toEqual({});
        // Pushed, and fork/main moved up: nothing but the merge itself says what came in.
        git("push", "-q", "origin", "HEAD:refs/heads/fork/main");
        git("branch", "-qf", "fork/main", "HEAD");
        later({ [IS]: tests("stays", "new") }, [THEIRS, OWN, "own/fix.ts", NEXT]);
        // The fix was the upgrade's own, which can take it back.
        const [gone, GOES] = [[THEIRS, OWN, NEXT], `${IS}::goes`];
        expect(lost()).toEqual({ gone, tests: [GOES] });
        expect(lost(...[...gone, GOES].flatMap((one) => ["--dropped", one]))).toEqual({});
        later({ [IS]: tests("new", "stays", "goes"), [OWN]: "old\n", ...files });
        expect(lost()).toEqual({});
      },
      { next: files },
    );
  });
  it("names a test file moved to a name no runner takes, until it has one again", () => {
    const OFF = "pkgs/b/t.disabled.ts";
    upgraded(({ git, later, lost }) => {
      git("mv", T, OFF);
      later();
      expect(lost()).toEqual({ gone: [T] });
      expect(lost("--dropped", T)).toEqual({});
      git("mv", OFF, "pkgs/b/again.test.ts");
      later();
      expect(lost()).toEqual({});
      // Neither side had changed this one.
      git("mv", "pkgs/a/a.test.ts", "pkgs/a/a.disabled.ts");
      later();
      expect(lost()).toEqual({ gone: ["pkgs/a/a.test.ts"] });
    });
    // One side had switched it off: what the other changed in it runs nowhere, where it changed it.
    const [WAS, five] = ["pkgs/b/was.test.ts", ["one", "two", "three", "four", "five"]];
    const was = { [WAS]: tests(...five) };
    upgraded(({ lost }) => expect(lost()).toEqual({ gone: [OFF] }), {
      upstream: was,
      forkDrops: [WAS],
      fork: { [OFF]: tests(...five) },
      next: { [WAS]: tests(...five, "upstream's") },
    });
    upgraded(({ lost }) => expect(lost()).toEqual({}), {
      upstream: was,
      nextMoves: { [WAS]: OFF },
    });
  });
  it.each([
    ["a test", "same.test.ts"],
    ["the runner's settings", "vitest.config.ts"],
  ])("takes no file that upstream moved for one like it that a commit removed: %s", (_, name) => {
    const [A, B, TO] = [`pkgs/a/${name}`, `pkgs/b/${name}`, `pkgs/b/moved-${name}`];
    upgraded(
      ({ git, later, lost }) => {
        expect(lost()).toEqual({});
        later({}, [A]);
        expect(lost()).toEqual({ gone: [A] });
        // Moved by a commit of its own it is no loss.
        git("reset", "-q", "--hard", "HEAD~1");
        git("mv", A, `pkgs/a/to-${name}`);
        later();
        expect(lost()).toEqual({});
      },
      { upstream: { [A]: tests("one", "two"), [B]: tests("one", "two") }, nextMoves: { [B]: TO } },
    );
  });
  it("tells two files of one text apart that upstream had both moved", () => {
    const of = (...at: string[]) => at.map((one) => `pkgs/${one}/vitest.config.ts`);
    const [A = "", B = "", C = "", D = ""] = of("a", "b", "b/a", "a/b");
    upgraded(
      ({ git, later, lost }) => {
        for (const gone of [C, D]) {
          later({}, [gone]);
          expect(lost(), gone).toEqual({ gone: [gone] });
          git("reset", "-q", "--hard", "HEAD~1");
        }
      },
      {
        upstream: { [A]: long(), [B]: long() },
        nextDrops: [A, B],
        next: { [C]: long(), [D]: long() },
      },
    );
  });
  it("lets one side take away what the other left as it was, and names what is put back of it", () => {
    const five = ["one", "two", "three", "four", "stays"];
    const IT = "pkgs/b/it.test.ts";
    upgraded(
      ({ git, later, lost }) => {
        expect(git("show", `HEAD:${IT}`)).not.toContain("goes");
        expect(lost()).toEqual({});
        // By any text, and by whichever side it was removed.
        later({ "own/theirs.ts": "another\n", "own/ours.ts": "ours\n" });
        expect(lost()).toEqual({ forks: ["own/ours.ts"], upstreams: ["own/theirs.ts"] });
        later({}, ["own/theirs.ts", "own/ours.ts"]);
        expect(lost()).toEqual({});
      },
      {
        upstream: {
          [IT]: tests(...five, "goes"),
          "own/theirs.ts": "theirs\n",
          "own/ours.ts": "ours\n",
        },
        forkDrops: ["own/ours.ts"],
        fork: { [IT]: `// Ours.\n${tests(...five, "goes")}` },
        nextDrops: ["own/theirs.ts"],
        next: { [IT]: tests(...five) },
      },
    );
  });
  it("lets the upgrade take its own work back", () => {
    const [MORE, EXTRA] = ["own/new.ts", tests("stays", "goes", "extra")];
    upgraded(({ git, settle, later, lost }) => {
      later({ [F]: nine([1, "wrong"]), [MORE]: "", [T]: EXTRA });
      later({ [F]: nine(), [T]: tests("stays", "goes") }, [MORE]);
      expect(lost()).toEqual({});
      // What the merge commit has more than git's goes as it is told to.
      git("reset", "-q", "--hard", "HEAD~2");
      settle({ [MORE]: "extra\n", [T]: EXTRA });
      expect(lost()).toEqual({ settled: [MORE, T] });
      later({ [T]: tests("stays", "goes") }, [MORE]);
      expect(lost()).toEqual({});
    });
  });
  it("names a file that one side moved and that stands at its old place too", () => {
    upgraded(
      ({ git, settle, later, lost }) => {
        const sound = git("rev-parse", "HEAD");
        settle({ "a/old.ts": nine() });
        expect(lost()).toEqual({ settled: ["a/old.ts"] });
        git("reset", "-q", "--hard", sound);
        later({ "a/old.ts": nine() });
        expect(lost()).toEqual({ upstreams: ["a/old.ts"] });
        // A move alone is no loss when it is undone.
        later({}, ["a/new.ts"]);
        expect(lost()).toEqual({});
      },
      { upstream: { "a/old.ts": nine() }, nextMoves: { "a/old.ts": "a/new.ts" } },
    );
  });
  it("names a file both sides had changed, put back to the copy of either or to the one before both", () => {
    upgraded(({ git, later, lost }) => {
      const all = { "HEAD^1": ["upstreams"], [NEW]: ["forks"], [OLD]: ["forks", "upstreams"] };
      for (const [copy, gone] of Object.entries(all)) {
        git("checkout", "-q", copy, "--", "clean.ts");
        later();
        expect(lost(), copy).toEqual(Object.fromEntries(gone.map((side) => [side, ["clean.ts"]])));
        git("reset", "-q", "--hard", "HEAD~1");
      }
    });
  });
  it("names an edit that both sides had made, once its copy from before is back", () => {
    upgraded(
      ({ git, later, lost }) => {
        expect(lost()).toEqual({});
        git("mv", F, "own/g.ts");
        later();
        expect(lost()).toEqual({});
        later({ "own/g.ts": nine() });
        expect(lost()).toEqual({ forks: ["own/g.ts"], upstreams: ["own/g.ts"] });
      },
      {
        upstream: { [F]: nine() },
        fork: { [F]: nine([9, "a fix"]) },
        next: { [F]: nine([9, "a fix"]) },
      },
    );
  });
  it("names an edit undone beside other changes, until it is back with more, whatever the file's name", () => {
    upgraded(
      ({ git, later, lost }) => {
        later({ [F]: nine([1, "fork"], [5, "mine"]) });
        expect(lost()).toEqual({ upstreams: [F] });
        git("mv", F, "own/g.ts");
        later();
        expect(lost()).toEqual({ upstreams: ["own/g.ts"] });
        later({ "own/g.ts": nine([1, "fork"], [5, "mine"], [9, "upstream"]) });
        expect(lost()).toEqual({});
      },
      {
        upstream: { [F]: nine() },
        fork: { [F]: nine([1, "fork"]) },
        next: { [F]: nine([9, "upstream"]) },
      },
    );
  });
  it("holds a file that came back to all it had: its tests, its edit, and not its text", () => {
    const X = "own/x.ts";
    upgraded(
      ({ later, lost }) => {
        later({}, [X, T]);
        expect(lost()).toEqual({ gone: [X, T] });
        later({ [X]: nine([5, "and more"]), [T]: tests("stays") });
        expect(lost()).toEqual({ tests: [`${T}::goes`] });
        later({ [T]: tests("goes", "stays") });
        expect(lost()).toEqual({});
      },
      { next: { [X]: nine() } },
    );
  });
});

describe("what each side brought is asked for where the file is at HEAD", () => {
  const X = "own/x.ts";
  it("lets the upgrade undo what it had put back of upstream's removals", () => {
    const [SHIM, IT] = ["lib/old.ts", "pkgs/b/up.test.ts"];
    upgraded(
      ({ later, lost }) => {
        later({
          "lib/x.ts": "whole\n",
          [SHIM]: 'export * from "./new.ts";\n',
          [IT]: tests("stays", "dropped"),
        });
        expect(lost()).toEqual({ upstreams: [SHIM, "lib/x.ts", IT] });
        later({ [IT]: tests("stays") }, ["lib/x.ts", SHIM]);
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
  });
  it("names a loss in a file that upstream moved there, whatever new file stands at its old place", () => {
    const TO = "own/to.ts";
    upgraded(
      ({ git, later, lost }) => {
        const shim = { [X]: 'export * from "./to.ts";\n' };
        later({ [TO]: long() });
        expect(lost()).toEqual({ forks: [TO] });
        later(shim);
        expect(lost()).toEqual({ forks: [TO], upstreams: [X] });
        expect(lost("--dropped", X)).toEqual({ forks: [TO] });
        git("reset", "-q", "--hard", "HEAD~2");
        later(shim);
        expect(lost("--dropped", X)).toEqual({});
        later({}, [TO]);
        expect(lost("--dropped", X)).toEqual({ gone: [TO] });
      },
      {
        upstream: { [X]: long() },
        fork: { [X]: long("line", [1, "fork"]) },
        nextMoves: { [X]: TO },
      },
    );
    const [IS, five] = ["pkgs/b/is.test.ts", ["one", "two", "three", "four", "five"]];
    upgraded(
      ({ later, lost }) => {
        later({ [T]: tests("fork's"), [IS]: `${tests(...five)}// Mine.\n` });
        expect(lost("--dropped", T)).toEqual({ tests: [`${IS}::fork's`] });
      },
      {
        upstream: { [T]: tests(...five) },
        fork: { [T]: tests(...five, "fork's") },
        nextMoves: { [T]: IS },
      },
    );
  });
  it("finds a file that upstream moved and wrote anew for the most part, where git no longer sees the move", () => {
    const TO = "own/to.ts";
    // The fork had taken away most of what upstream left as it was.
    const next = Array.from({ length: 45 }, (_, at) => [at + 1, "next"] as const);
    const forks = `${long().split("\n").slice(0, 55).join("\n")}\n`;
    upgraded(
      ({ git, later, lost }) => {
        expect(lost()).toEqual({});
        expect(git("diff", "-M", "--name-status", "HEAD^1", "HEAD", "--", X, TO)).not.toContain(
          "R",
        );
        later({ [TO]: long("line", ...next) });
        expect(lost()).toEqual({ forks: [TO] });
        later({}, [TO]);
        expect(lost()).toEqual({ gone: [TO] });
      },
      {
        upstream: { [X]: long() },
        fork: { [X]: forks },
        nextDrops: [X],
        next: { [TO]: long("line", ...next) },
      },
    );
  });
  it("finds a file that upstream split at its larger part, whichever part the fork's is more like", () => {
    const [TO, PART, TEST, TEST_TO, TEST_PART] = [
      "own/to.ts",
      "own/part.ts",
      "pkgs/b/x.test.ts",
      "pkgs/b/to.test.ts",
      "pkgs/b/part.test.ts",
    ];
    const cut = (text: string, ...ranges: ReadonlyArray<readonly [number, number]>) =>
      ranges
        .flatMap(([from, to]) => text.split("\n").slice(from, to))
        .map((line) => `${line}\n`)
        .join("");
    const many = tests(...Array.from({ length: 99 }, (_, at) => `test ${at}`));
    upgraded(
      ({ git, settle, later, lost }) => {
        const [both, bothTests] = [cut(long(), [0, 5]), cut(many, [0, 5])];
        settle({ [TO]: both, [TEST_TO]: bothTests });
        expect(git("diff", "-M", "--name-status", "HEAD^1", "HEAD", "--", X, TO, PART)).toContain(
          `${X}\t${PART}`,
        );
        expect(lost()).toEqual({});
        later({ [TO]: cut(long(), [0, 60]) });
        expect(lost()).toEqual({ forks: [TO] });
        later({}, [TO, TEST_TO]);
        expect(lost()).toEqual({ gone: [TO, TEST_TO] });
        // git had stopped on it, so the merge commit itself may be what removes it.
        git(
          "reset",
          "-q",
          "--hard",
          git("commit-tree", "HEAD^{tree}", "-m", "the target", "-p", "HEAD~2^1", "-p", NEW),
        );
        expect(lost()).toEqual({ gone: [TO, TEST_TO] });
      },
      {
        upstream: { [X]: long(), [TEST]: many },
        fork: { [X]: cut(long(), [0, 5], [60, 99]), [TEST]: cut(many, [0, 5], [60, 99]) },
        nextDrops: [X, TEST],
        next: {
          [TO]: cut(long(), [0, 60]),
          [PART]: cut(long(), [60, 99]),
          [TEST_TO]: cut(many, [0, 60]),
          [TEST_PART]: cut(many, [60, 99]),
        },
        leaves: [TO, TEST_TO],
      },
    );
  });
  it.each([true, false])(
    "names a file that the fork had moved as gone, with a file like upstream's next one beside it: %s",
    (isBeside) => {
      const [TO, next] = ["own/to.ts", long("line", [50, "next"])];
      upgraded(
        ({ later, lost }) => {
          expect(lost()).toEqual({});
          later({}, [TO]);
          expect(lost()).toEqual({ gone: [TO] });
        },
        {
          upstream: { [X]: long() },
          forkDrops: [X],
          fork: { [TO]: long(), ...(isBeside ? { "own/part.ts": next } : {}) },
          next: { [X]: next },
        },
      );
    },
  );
  it.each([true, false])(
    "finds the fork's edit in a file that upstream moved, with git's merges told to see moves: %s",
    (sees) => {
      const TO = "own/to.ts";
      upgraded(
        ({ git, again, settle, later, lost }) => {
          again(() => git("config", "merge.renames", String(sees)), !sees);
          if (sees) later({ [TO]: long() });
          // git stopped on the fork's copy at the old place, and has upstream's at the new one.
          else settle({}, [X]);
          expect(lost()).toEqual({ forks: [TO] });
          later({ [TO]: long("line", [1, "fork"]) });
          expect(lost()).toEqual({});
        },
        {
          upstream: { [X]: long() },
          fork: { [X]: long("line", [1, "fork"]) },
          nextMoves: { [X]: TO },
        },
      );
    },
  );
  const SIDES = ["upstream", "the fork"] as const;
  const three = (at: string, ...edit: ReadonlyArray<readonly [number, string]>): Files =>
    Object.fromEntries(
      [1, 2, 3].map((one) => [`${at}/${one}.ts`, long(`word ${one}`, ...(one === 1 ? edit : []))]),
    );
  it.each(SIDES.flatMap((side) => [`${side}'s`, "a line"].map((text) => [side, text] as const)))(
    "names a new file that git moved with its folder, which %s renamed, onto a new one: %s",
    (renames, its) => {
      // git's conflict text is more like the longer one of the two, and is neither.
      const text = its === "a line" ? "a line\n" : long(its);
      const isUpstreams = renames === "upstream";
      const added: Files = { "was/x.ts": text };
      const moved: Files = { ...three("now"), "now/x.ts": "another's\n" };
      upgraded(
        ({ settle, lost }) => {
          settle({ "now/x.ts": "another's\n" });
          expect(lost()).toEqual({ gone: ["was/x.ts"] });
          expect(lost("--dropped", "was/x.ts")).toEqual({});
        },
        {
          upstream: three("was"),
          leaves: ["now/x.ts"],
          ...(isUpstreams
            ? { fork: added, nextDrops: Object.keys(three("was")), next: moved }
            : { fork: moved, forkDrops: Object.keys(three("was")), next: added }),
        },
      );
    },
  );
  it.each(SIDES.flatMap((side) => [true, false].map((edits) => [side, edits] as const)))(
    "follows a file that one side moved in a folder which %s renamed, its copy edited too: %s",
    (renames, edits) => {
      // As a pattern, the one's name takes the other's.
      const [TO, OTHERS] = ["now/[1].ts", "now/1.ts"];
      const own = edits ? ([[1, "renamed"]] as const) : [];
      const moved: Files = { "was/[1].ts": long("word 1", [90, "moved"]) };
      const isUpstreams = renames === "upstream";
      upgraded(
        ({ settle, lost }) => {
          settle({ [TO]: long("word 1", ...own, [90, "moved"]) }, [OTHERS]);
          expect(lost()).toEqual({});
          settle({ [TO]: long("word 1", ...own) });
          const named = { [isUpstreams ? "forks" : "upstreams"]: [TO] };
          expect(lost()).toEqual(named);
          expect(lost("--dropped", OTHERS)).toEqual(named);
        },
        {
          upstream: three("was"),
          leaves: [TO],
          ...(isUpstreams
            ? {
                forkDrops: ["was/1.ts"],
                fork: moved,
                nextDrops: Object.keys(three("was")),
                next: three("now", ...own),
              }
            : {
                forkDrops: Object.keys(three("was")),
                fork: three("now", ...own),
                nextDrops: ["was/1.ts"],
                next: moved,
              }),
        },
      );
    },
  );
  it.each(SIDES)(
    "follows a file moved into a folder that %s renamed, and that side had grown at its old place",
    (renames) => {
      const [OLD_PLACE, TO] = ["pkgs/b/f.ts", "now/f.ts"];
      const grown = long("more", [1, "first"]) + long("still more");
      const moved: Files = { "was/f.ts": long("word", [90, "moved"]) };
      const renamed: Files = { ...three("now"), [OLD_PLACE]: long("word") + grown };
      const isUpstreams = renames === "upstream";
      upgraded(
        ({ settle, later, lost }) => {
          settle();
          expect(lost()).toEqual({});
          later({ [TO]: long("word") + grown });
          expect(lost()).toEqual({ [isUpstreams ? "forks" : "upstreams"]: [TO] });
          later({ [TO]: long("word", [90, "moved"]) });
          expect(lost()).toEqual({ [isUpstreams ? "upstreams" : "forks"]: [TO] });
          later({}, [TO]);
          expect(lost()).toEqual({ gone: [TO] });
        },
        {
          upstream: { ...three("was"), [OLD_PLACE]: long("word") },
          leaves: [TO],
          ...(isUpstreams
            ? {
                forkDrops: [OLD_PLACE],
                fork: moved,
                nextDrops: Object.keys(three("was")),
                next: renamed,
              }
            : {
                forkDrops: Object.keys(three("was")),
                fork: renamed,
                nextDrops: [OLD_PLACE],
                next: moved,
              }),
        },
      );
    },
  );
  it("finds the fork's edit in a file that git set aside, as its merges see no move into a folder there", () => {
    const [FILE, IN] = ["own/p", "own/p/a"];
    upgraded(
      ({ git, again, settle, lost }) => {
        again(() => git("config", "merge.renames", "false"), true);
        const [aside = ""] = git("ls-files", `${FILE}~*`).split("\n");
        settle({}, [aside]);
        expect(lost()).toEqual({ forks: [IN] });
      },
      {
        upstream: { [FILE]: long() },
        fork: { [FILE]: long("line", [1, "fork"]) },
        nextDrops: [FILE],
        next: { [IN]: long() },
      },
    );
  });
  const [THEIRS, OURS] = ["own/theirs.ts", "own/ours.ts"];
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
      ({ settle, lost }) => {
        const all: ReadonlyArray<readonly [string, Named]> = [
          [long("line", [50, "upstream's, and the fork's"]), {}],
          [long("line", [50, "fork"]), { upstreams: ["own/g.ts"] }],
          [long("line", [50, "upstream"]), { forks: ["own/g.ts"] }],
          [long(), { forks: ["own/g.ts"], upstreams: ["own/g.ts"] }],
        ];
        for (const [text, named] of all) {
          settle({ "own/g.ts": text }, [X]);
          expect(lost(), JSON.stringify(named)).toEqual(named);
        }
      },
      {
        upstream: { [X]: long() },
        fork: { [X]: long("line", [50, "fork"]) },
        next: { [X]: long("line", [50, "upstream"]) },
        leaves: [X],
      },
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
  it("knows upstream's new file again that the upgrade renamed", () => {
    upgraded(
      ({ git, later, lost }) => {
        // Two, as git looks for no more than its limit allows.
        git("config", "diff.renameLimit", "1");
        later({ "own/1.ts": long("1", [50, "a"]), "own/2.ts": long("2", [50, "b"]) }, [
          X,
          "own/y.ts",
        ]);
        expect(lost()).toEqual({});
        later({}, ["own/1.ts"]);
        expect(lost()).toEqual({ gone: [X] });
      },
      { next: { [X]: long("1"), "own/y.ts": long("2") } },
    );
  });
});

describe("verify takes one merge of the target into what fork/main was, and plain commits after it", () => {
  const FIX = "own/fix.ts";
  type Git = Upgrade["git"];
  const merge = (git: Git, ...heads: string[]) =>
    git("merge", "-q", "--no-ff", "-m", "(fork) takes it in", ...heads);
  /** A merge of these, with the files that the upgrade has. */
  const join = (git: Git, ...parents: string[]) => {
    const of = parents.flatMap((parent) => ["-p", parent]);
    git("reset", "-q", "--hard", git("commit-tree", "HEAD^{tree}", "-m", "(fork) all", ...of));
  };
  /** With what it does to the upgrade, where `fork/main` and `other` each have a commit that it lacks. */
  const shapes: ReadonlyArray<readonly [string, RegExp, (git: Git, repo: Upgrade) => void]> = [
    ["a landing that is not in it", /: fork\/main has commits that \w{11} lacks/, () => {}],
    ["one merged in cleanly", /is a merge after/, (git) => merge(git, "fork/main")],
    [
      "one merged with a conflict",
      /is a merge after/,
      (git, { write }) => {
        expect(() => merge(git, "clashes")).toThrow();
        write(FIX, "both\n");
        git("commit", "-qa", "--no-edit");
      },
    ],
    [
      "one merged the other way round",
      /is a merge after/,
      (git) => {
        git("switch", "-q", "--detach", "fork/main");
        merge(git, "upgrade/6952");
        git("switch", "-qC", "upgrade/6952");
      },
    ],
    ["two heads in one merge", /is a merge after/, (git) => merge(git, "fork/main", "other")],
    [
      "a branch that had taken the upgrade in",
      /is a merge after/,
      (git) => {
        git("switch", "-q", "other");
        merge(git, "upgrade/6952");
        git("switch", "-q", "upgrade/6952");
        git("merge", "-q", "--ff-only", "other");
      },
    ],
    [
      "the target merged beside another head",
      /is no merge of \S+ alone/,
      (git) => join(git, "other~1", NEW, "other"),
    ],
    [
      "the fork merged into the target",
      /is no merge of \S+ alone/,
      (git) => join(git, NEW, "fork/main"),
    ],
  ];
  const landed = (body: (repo: Upgrade) => void) =>
    upgraded(
      (repo) => {
        const { git, commit, later } = repo;
        for (const [branch, file] of [
          ["clashes", FIX],
          ["other", "own/other.ts"],
          ["fork/main", "own/landed.ts"],
        ] as const) {
          git("switch", "-qC", branch, "upgrade/6952^1");
          commit(`(fork) on ${branch}`, { [file]: `${branch}\n` });
        }
        git("switch", "-q", "upgrade/6952");
        later({ [FIX]: "a fix\n", [F]: nine([1, "fix"], [9, "upstream"]) });
        body(repo);
      },
      { upstream: { [F]: nine() }, next: { [F]: nine([9, "upstream"]) } },
    );
  it.each(shapes)("refuses %s, and asks nothing else", (_, says, shape) => {
    landed((repo) => {
      shape(repo.git, repo);
      const { status, out } = repo.verify([]);
      expect(status, out).toBe(2);
      expect(out).toMatch(says);
      expect(out).toContain("; the old ends keep a name:\n  git branch keep/head-");
      expect(out).not.toContain("== ");
    });
  });
  it("refuses an upgrade on top of a merge that origin's fork/main does not have, until it has it", () => {
    upgraded(({ git, commit, again, verify, lost }) => {
      git("switch", "-qc", "other", "HEAD^1");
      commit("(fork) on other", { "own/other.ts": "other\n" });
      git("switch", "-q", "upgrade/6952");
      again(() => merge(git, "other"));
      const { status, out } = verify([]);
      expect(status, out).toBe(2);
      expect(out).toContain(
        `: ${git("rev-parse", "--short=11", "HEAD^1")} is a merge before that of`,
      );
      expect(out).not.toContain("== ");
      git("push", "-q", "origin", "HEAD^1:refs/heads/fork/main");
      expect(lost()).toEqual({});
    });
  });
  const TARGET = `(fork) merge upstream ${NEW}`;
  const more = (name: string): Files => ({ [`own/${name}.ts`]: `${name}\n` });
  /** What is done to the upgrade, and the subjects of what is there once it is made anew. */
  const anew: ReadonlyArray<readonly [string, (repo: Upgrade) => void, ReadonlyArray<string>]> = [
    [
      "with a commit before the merge that an older fork/main lacks",
      ({ git, commit, again }) => {
        again(() => commit("(fork) prep", more("prep")));
        commit("(fork) fix", more("fix"));
        git("branch", "-qf", "fork/main", "HEAD~2^1");
        lands(git, commit, "upgrade/6952");
      },
      ["fix", "prep", TARGET, "lands"],
    ],
    [
      "on fork/main itself",
      ({ git, commit }) => {
        commit("(fork) fix", more("fix"));
        git("switch", "-qC", "fork/main");
        lands(git, commit, "fork/main");
      },
      ["fix", TARGET, "lands"],
    ],
    [
      "whose target was merged beside another head",
      ({ git, commit }) => {
        const start = git("rev-parse", "HEAD^1");
        git("switch", "-qc", "other", start);
        commit("(fork) other", more("other"));
        git("switch", "-q", "upgrade/6952");
        join(git, start, NEW, "other");
        commit("(fork) fix", more("fix"));
      },
      ["fix", "other", TARGET],
    ],
    [
      "with a fork/main here that is ahead of it",
      ({ git, commit }) => {
        git("switch", "-qC", "fork/main");
        commit("(fork) mine", more("mine"));
        git("switch", "-q", "upgrade/6952");
        commit("(fork) fix", more("fix"));
      },
      ["mine", "fix", TARGET],
    ],
    [
      "with no commit after the merge",
      ({ git, commit }) => lands(git, commit, "upgrade/6952"),
      [TARGET, "lands"],
    ],
    [
      "that was pushed without its fix",
      ({ git, commit }) => {
        git("push", "-q", "origin", "HEAD:refs/heads/fork/main");
        commit("(fork) fix", more("fix"));
        lands(git, commit, "upgrade/6952");
      },
      ["fix", "lands", TARGET],
    ],
    [
      "with fork/main here at the first of its two commits, by a clock that went back between them",
      ({ git, write, commit }) => {
        lands(git, commit, "upgrade/6952");
        for (const [at, date] of [
          ["one", "2027-01-02T12:00:00Z"],
          ["two", "2027-01-01T12:00:00Z"],
        ] as const) {
          write("own/fix.ts", `${at}\n`);
          git("add", "-A");
          vi.stubEnv("GIT_COMMITTER_DATE", date);
          git("commit", "-qm", `(fork) ${at}`);
          vi.unstubAllEnvs();
          if (at === "one") git("branch", "-qf", "fork/main");
        }
      },
      ["two", "one", TARGET, "lands"],
    ],
    [
      "in a clone without a fork/main of its own",
      ({ git, commit }) => {
        lands(git, commit, "upgrade/6952");
        commit("(fork) fix", more("fix"));
        git("branch", "-qD", "fork/main");
      },
      ["fix", TARGET, "lands"],
    ],
  ];
  /** A commit on top of origin's fork/main, which the upgrade lacks. */
  const lands = (
    git: Git,
    commit: Upgrade["commit"],
    branch: string,
    name = "lands",
    files = more(name),
  ) => {
    git("switch", "-q", "--detach", "origin/fork/main");
    commit(`(fork) ${name}`, files);
    git("push", "-q", "origin", "HEAD:refs/heads/fork/main");
    git("switch", "-q", branch);
  };
  /** Runs these lines as an agent does, as one call. */
  const shell = (dir: string, block: string, leaves: ReadonlyArray<string> = []) => {
    const env = { ...process.env, MERGIRAF: fakeMergiraf(dir, leaves) };
    const run = NodeChildProcess.spawnSync("sh", ["-c", block], {
      cwd: dir,
      encoding: "utf8",
      env,
    });
    return `${run.stdout}${run.stderr}`;
  };
  /** The commands that the refusal prints, a line each. */
  const way = (verify: Upgrade["verify"]) => {
    const { status, out } = verify([]);
    expect(status, out).toBe(2);
    return out.split("\n").filter((line) => line.startsWith("  "));
  };
  const subjectsOf = (git: Git) => git("log", "--format=%s", `${NEW}..HEAD`).split("\n");
  const said = (...subjects: ReadonlyArray<string>) =>
    [...subjects, "its edits"].map((one) => (one.startsWith("(fork)") ? one : `(fork) ${one}`));
  it.each(anew)("goes through once an upgrade %s is made anew as it says", (_, shape, subjects) => {
    upgraded((repo) => {
      const { dir, git, verify, lost } = repo;
      shape(repo);
      const isPushed = git("merge-base", NEW, "origin/fork/main") === git("rev-parse", NEW);
      const isAlone = git("branch", "--list", "fork/main") === "";
      const steps = way(verify);
      expect(steps).toHaveLength(isAlone ? 4 : 5);
      const made = shell(dir, steps.join("\n"));
      expect(made.includes("tags the same commit as the fork's base"), made).toBe(isPushed);
      const out = isPushed ? shell(dir, steps.at(-1) ?? "") : made;
      const isBare = subjects.every((one) => one === TARGET || one === "lands");
      expect(out.includes("empty commit set passed"), out).toBe(isBare);
      // Commits of two branches come in either order.
      const sorted = (list: ReadonlyArray<string>) =>
        subjects.includes("mine") ? list.toSorted() : list;
      expect(sorted(subjectsOf(git)), out).toEqual(sorted(said(...subjects)));
      expect(git("status", "--porcelain")).toBe("");
      expect(lost()).toEqual({});
    });
  });
  it("keeps what was fixed since the upgrade was made anew, when it is made anew once more", () => {
    upgraded(({ dir, git, commit, verify, lost }) => {
      commit("(fork) fix", more("fix"));
      lands(git, commit, "upgrade/6952");
      const first = way(verify).join("\n");
      shell(dir, first);
      git("switch", "-qc", "upgrade/again");
      commit("(fork) fix two", more("fix-two"));
      // The old lines do nothing now.
      const head = git("rev-parse", "HEAD");
      expect(shell(dir, first)).toContain("already exists");
      expect(git("rev-parse", "HEAD")).toBe(head);
      git("switch", "-q", "fork/main");
      commit("(fork) mine", more("mine"));
      lands(git, commit, "upgrade/again", "lands-too");
      const out = shell(dir, way(verify).join("\n"));
      // Two branches come together, in either order.
      const all = said("fix two", "mine", "fix", TARGET, "lands-too", "lands");
      expect(subjectsOf(git).toSorted(), out).toEqual(all.toSorted());
      expect(lost()).toEqual({});
    });
  });
  it("brings the fixes of an upgrade in one worktree to the fork/main of another", () => {
    upgraded(({ dir, git, commit, verify }) => {
      commit("(fork) fix", more("fix"));
      lands(git, commit, "upgrade/6952");
      const other = NodePath.join(dir, "..", "other");
      git("worktree", "add", "-q", other, "fork/main");
      const out = shell(dir, [`cd '${other}' &&`, ...way(verify)].join("\n"));
      const made = git("log", "--format=%s", `${NEW}..fork/main`).split("\n");
      expect(made, out).toEqual(said("fix", TARGET, "lands"));
    });
  });
  it.each([
    ["upgrade/6952", "origin"],
    ["fork/main", "origin"],
    ["upgrade/6952", "fork"],
  ])(
    "brings what was committed to fork/main since the lines were printed: the upgrade on %s, a remote called %s",
    (branch, remote) => {
      upgraded(({ dir, git, commit, verify, lost }) => {
        if (remote === "fork") git("update-ref", "refs/remotes/fork/main", "HEAD");
        commit("(fork) fix", more("fix"));
        if (branch === "fork/main") git("switch", "-qC", branch);
        lands(git, commit, branch);
        const block = way(verify).join("\n");
        git("switch", "-q", "fork/main");
        commit("(fork) mine", more("mine"));
        const out = shell(dir, block);
        // Two branches come together in the first, in either order.
        const all = said("mine", "fix", TARGET, "lands");
        expect(subjectsOf(git).toSorted(), out).toEqual(all.toSorted());
        expect(lost()).toEqual({});
      });
    },
  );
  it("stops before it moves a fork/main made since the lines were printed, where there was none", () => {
    upgraded(({ dir, git, commit, verify }) => {
      lands(git, commit, "upgrade/6952");
      git("branch", "-qD", "fork/main");
      const block = way(verify).join("\n");
      git("switch", "-qc", "fork/main", "origin/fork/main");
      commit("(fork) mine", more("mine"));
      const head = git("rev-parse", "HEAD");
      expect(shell(dir, block)).toContain("already exists");
      expect(git("rev-parse", "HEAD", "refs/heads/fork/main")).toBe(`${head}\n${head}`);
      expect(git("status", "--porcelain")).toBe("");
    });
  });
  it("loses nothing where the merge in it stops, and goes on once that is settled", () => {
    upgraded(
      ({ dir, git, write, commit, verify, lost }) => {
        commit("(fork) fix", more("fix"));
        lands(git, commit, "upgrade/6952", "lands", { [F]: nine([5, "fork"]) });
        const steps = way(verify);
        const out = shell(dir, steps.join("\n"), [F]);
        expect(git("rev-parse", "HEAD"), out).toBe(git("rev-parse", "origin/fork/main"));
        expect(git("rev-parse", "MERGE_HEAD"), out).toBe(git("rev-parse", NEW));
        write(F, nine([5, "both"]));
        git("add", "-A");
        git("commit", "-q", "--no-edit");
        const last = shell(dir, steps.at(-1) ?? "");
        expect(subjectsOf(git), last).toEqual(said("fix", TARGET, "lands"));
        expect(lost()).toEqual({});
      },
      { upstream: { [F]: nine() }, next: { [F]: nine([5, "upstream"]) } },
    );
  });
  it("takes no remote's branch for a fork/main that this clone lacks", () => {
    upgraded(({ git, commit, verify, lost }) => {
      git("switch", "-q", "--detach");
      commit("(fork) elsewhere", more("elsewhere"));
      git("update-ref", "refs/remotes/fork/main", "HEAD");
      git("switch", "-q", "upgrade/6952");
      git("branch", "-qD", "fork/main");
      expect(lost()).toEqual({});
      lands(git, commit, "upgrade/6952");
      expect(way(verify).join()).not.toContain("keep/main");
    });
  });
});
