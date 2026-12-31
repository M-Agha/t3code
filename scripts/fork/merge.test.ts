// oxlint-disable effecttsgo/node-builtin-import -- The test runs real git merges in throwaway repos, as the script under test does.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { mergeRefusal, mergeStopped, previewReport, type MergeState } from "./merge.ts";
import { CEILING } from "./surface.ts";
import { fakeMergiraf, forkRepo, NEW, OLD, verifiableFork } from "./testing.ts";

const LATER = "v0.1.19-nightly.20261229.6999";
const TREE = "apps/web/src/routeTree.gen.ts";

describe("whether a merge may start", () => {
  const ok: MergeState = {
    rebasing: false,
    merging: false,
    dirty: false,
    branch: "fork/main",
    hasOrigin: true,
  };
  it("refuses a rebase or merge in progress, changes, another branch, and a fork/main behind origin's", () => {
    expect(mergeRefusal(ok)).toBeNull();
    expect(mergeRefusal({ ...ok, rebasing: true })).toContain("a rebase is in progress");
    expect(mergeRefusal({ ...ok, merging: true })).toContain("a merge is in progress");
    expect(mergeRefusal({ ...ok, dirty: true })).toContain("has changes");
    expect(mergeRefusal({ ...ok, branch: "feat/x" })).toBe("check out fork/main first");
    expect(mergeRefusal({ ...ok, hasOrigin: false })).toContain("commits local fork/main lacks");
  });
});

describe("what a person reads", () => {
  it("previews on one line how many files stop and how many mergiraf merges, then names each", () => {
    const merge = { ours: "fork/main", theirs: "upstream/main", commits: 442 };
    const doc = "one\n`a.ts` is the seam\n";
    const report = previewReport(
      merge,
      { byGit: ["a.ts", "b.ts"], left: ["a.ts"], solved: ["b.ts"], tree: "", plain: "" },
      doc,
      null,
    );
    expect(report.split("\n")[0]).toBe(
      "Merging upstream/main into fork/main (442 upstream commits): 1 file to resolve, mergiraf merges 1 alone.",
    );
    expect(report).toContain("- a.ts (FORK.md:2)");
    expect(report).toContain("- b.ts (FORK.md does not name it)");
    expect(report).not.toContain("git's own merge");
    const none = { byGit: [], left: [], solved: [], tree: "", plain: "" };
    expect(previewReport(merge, none, doc, null)).toMatch(/: no conflict\.$/);
    const plain = previewReport(
      merge,
      { ...none, byGit: ["a.ts"], left: ["a.ts"] },
      doc,
      "git's own merge runs",
    );
    expect(plain).toContain("1 file to resolve (without mergiraf).");
    expect(plain).toContain("\ngit's own merge runs.\n");
    // Mergiraf can stop on a file git alone merges.
    expect(previewReport(merge, { ...none, left: ["a.ts"] }, doc, null)).toContain(
      ": 1 file to resolve",
    );
  });
  it("says a merge that never began moved nothing", () => {
    expect(mergeStopped({ merging: false, unmerged: new Map(), before: "abc", doc: "" })).toEqual([
      expect.stringContaining("fork/main is still abc"),
    ]);
  });
  it("sends a merge that stopped without a conflict to git's message, not to files to resolve", () => {
    const stopped = mergeStopped({
      merging: true,
      unmerged: new Map(),
      before: "abc",
      doc: "",
    });
    expect(stopped[0]).toContain("The merge stopped without a conflict: read git's message above");
  });
});

describe("merge, in a repo of its own", () => {
  it("stops on a conflict with git's own state, names FORK.md's line, and aborts back to the old head", () => {
    forkRepo(({ git, sync, dir }) => {
      const before = git("rev-parse", "HEAD");
      const { status, out } = sync(["merge", "--target", NEW]);
      expect(status, out).toBe(1);
      expect(out).toContain("a.ts (FORK.md:2)");
      expect(out).toContain("mergiraf does not start");
      // Nothing is remembered yet, and saying so would have a person add conflict markers.
      expect(out).not.toContain("filled in");
      expect(out).not.toMatch(/Merged by mergiraf|mergiraf failed/);
      expect(git("diff", "--name-only", "--diff-filter=U")).toBe("a.ts");
      expect(NodeFS.existsSync(NodePath.join(dir, ".git/MERGE_HEAD"))).toBe(true);
      expect(sync(["merge", "--target", NEW]).out).toContain("a merge is in progress");
      git("merge", "--abort");
      expect(git("rev-parse", "HEAD")).toBe(before);
      expect(git("status", "--porcelain")).toBe("");
    });
  });
  it("offers a remembered answer again without staging it", () => {
    forkRepo(({ dir, git, write, sync }) => {
      const before = git("rev-parse", "HEAD");
      sync(["merge", "--target", NEW]);
      write("a.ts", "export const a = 'fork 2';\n");
      git("add", "a.ts");
      // rerere.enabled is off in this repo: the folder `merge` made is what turns it on here, too.
      git("config", "--unset", "rerere.enabled");
      git("commit", "-q", "--no-verify", "--no-edit");
      expect(git("log", "-1", "--format=%s")).toBe(`(fork) merge upstream ${NEW}`);
      expect(git("rev-parse", "HEAD^2")).toBe(git("rev-parse", `${NEW}^{commit}`));
      git("reset", "-q", "--hard", before);
      const again = sync(["merge", "--target", NEW]);
      expect(again.status).toBe(1);
      // git merged it, and git drops no line without a conflict.
      expect(again.out).not.toContain("mergiraf wrote");
      expect(again.out).toContain("a.ts (FORK.md:2): git rerere filled in an earlier answer");
      expect(git("diff", "--name-only", "--diff-filter=U")).toBe("a.ts");
      expect(NodeFS.readFileSync(NodePath.join(dir, "a.ts"), "utf8")).toContain("'fork 2'");
    });
  });
  it("never calls a file upstream deleted remembered: rerere keeps no answer for one", () => {
    forkRepo(({ git, commit, sync }) => {
      git("switch", "-q", "main");
      git("rm", "-q", "clean.ts");
      commit("upstream three");
      git("tag", LATER);
      git("update-ref", "refs/remotes/upstream/main", "main");
      git("switch", "-q", "fork/main");
      const { status, out } = sync(["merge", "--target", LATER]);
      expect(status, out).toBe(1);
      expect(git("diff", "--name-only", "--diff-filter=U")).toBe("a.ts\nclean.ts");
      expect(out).toContain("clean.ts (FORK.md does not name it): upstream deleted it");
      expect(out).not.toContain("filled in");
    });
  });
  it("says of a path neither side has any more that both took it away, not that one changed it", () => {
    const text = "one\ntwo\nthree\nfour\nfive\n";
    forkRepo(
      ({ git, sync }) => {
        const { status, out } = sync(["merge", "--target", NEW]);
        expect(status, out).toBe(1);
        expect(git("ls-files", "-u")).toMatch(/ 1\twas\.md/);
        expect(out).toMatch(/ was\.md [^:]*: both sides deleted or moved it: git rm it/);
        expect(out).toMatch(/ ours\.md [^:]*: upstream deleted it/);
      },
      {
        upstream: { "was.md": text },
        fork: { "ours.md": text },
        forkDrops: ["was.md"],
        nextMoves: { "was.md": "theirs.md" },
      },
    );
  });
  it("commits a merge that conflicts nowhere, never fast-forwarding, and names what mergiraf solved", () => {
    const route = "routes/_chat.$id.tsx";
    const three = (one: string) => ({ [route]: `${one}\n`, "own.json": `${one}\n` });
    forkRepo(
      ({ dir, git, sync }) => {
        const before = git("rev-parse", "HEAD");
        const { status, out } = sync(["merge", "--target", NEW], { MERGIRAF: fakeMergiraf(dir) });
        expect(status, out).toBe(0);
        expect(git("rev-parse", "HEAD^1")).toBe(before);
        expect(git("log", "-1", "--format=%s")).toBe(`(fork) merge upstream ${NEW}`);
        expect(out).toContain("Merged by mergiraf alone");
        expect(out).not.toContain("does not start");
        expect(out).toContain("  a.ts (FORK.md:2)");
        expect(out).toContain(
          `Then: vp i, then \`vp run check --no-fmt 'a.ts' '${route}'\` (mergiraf wrote these`,
        );
        expect(out).toContain(`git reset --hard ${before}`);
        // Nothing of the driver stays behind, nor does the branch move twice.
        expect(git("config", "--local", "--list")).not.toContain("mergiraf");
        expect(git("status", "--porcelain")).toBe("");
        expect(sync(["merge", "--target", NEW]).out).toContain("tags the same commit");
      },
      { upstream: three("one"), fork: three("fork"), next: three("theirs") },
    );
  });
  it("moves FORK.md's line on the Nightly the fork sits on, in the merge commit itself", () => {
    const migrations = "apps/server/src/persistence/Migrations";
    forkRepo(
      ({ dir, git, write, commit, sync }) => {
        const before = git("rev-parse", "HEAD");
        const refused = (target: string) => {
          const head = git("rev-parse", "HEAD");
          const { status, out } = sync(["merge", "--target", target]);
          expect(status, out).toBe(2);
          expect(git("rev-parse", "HEAD")).toBe(head);
          expect(NodeFS.existsSync(NodePath.join(dir, ".git/MERGE_HEAD"))).toBe(false);
          return out;
        };
        const moved = `the fork\nits seam: \`a.ts\`\nToday that is\n\`${NEW}\`, whose last upstream migration is 10.`;
        expect(sync(["merge", "--target", NEW], { MERGIRAF: fakeMergiraf(dir) }).status).toBe(0);
        expect(git("show", "HEAD:FORK.md")).toBe(moved);
        expect(git("rev-parse", "HEAD^1")).toBe(before);

        git("reset", "-q", "--hard", before);
        const stopped = sync(["merge", "--target", NEW]);
        expect(stopped.status).toBe(1);
        expect(stopped.out).toContain("but for FORK.md's line on the Nightly the fork sits on");
        write("a.ts", "export const a = 'fork 2';\n");
        git("add", "a.ts");
        git("commit", "-q", "--no-verify", "--no-edit");
        expect(git("show", "HEAD:FORK.md")).toBe(moved);
        expect(git("status", "--porcelain")).toBe("");

        git("reset", "-q", "--hard", before);
        // git cannot begin: another git holds the index.
        write(".git/index.lock", "");
        expect(sync(["merge", "--target", NEW]).out).toContain("failed before it began");
        NodeFS.rmSync(NodePath.join(dir, ".git/index.lock"));
        expect(git("status", "--porcelain")).toBe("");

        commit("(fork) a FORK.md without the line", { "FORK.md": "the fork\n" });
        expect(refused(NEW)).toContain('FORK.md has no line "Today that is `<tag>`');
        git("switch", "-q", "main");
        git("rm", "-qr", migrations);
        commit("upstream three");
        git("tag", LATER);
        git("update-ref", "refs/remotes/upstream/main", "main");
        git("switch", "-q", "fork/main");
        expect(refused(LATER)).toContain(`${LATER} has no numbered migration under ${migrations}/`);
      },
      // 10 comes before 9 by name, and a numbered doc is no migration.
      { next: { [`${migrations}/10_Ten.ts`]: "", "docs/11_eleven.md": "" } },
    );
  });
  it("keeps the fork's copy of a generated file whole, with mergiraf or without", () => {
    forkRepo(
      ({ dir, git, sync }) => {
        const before = git("rev-parse", "HEAD");
        for (const env of [{}, { MERGIRAF: fakeMergiraf(dir, ["a.ts", TREE]) }]) {
          expect(sync(["preview"], env).out.split("\n")[0]).toContain("1 file to resolve");
          const { status, out } = sync(["merge", "--target", NEW], env);
          expect(status, out).toBe(1);
          expect(git("diff", "--name-only", "--diff-filter=U")).toBe("a.ts");
          expect(NodeFS.readFileSync(NodePath.join(dir, TREE), "utf8")).toBe(
            "one\nfork\n\n\n\nend\n",
          );
          expect(out).toContain(`it writes ${TREE} again: commit that`);
          // It wrote all of a.ts but the marks; the generated file is not its.
          expect(out.includes("`vp run check --no-fmt 'a.ts'`")).toBe("MERGIRAF" in env);
          git("merge", "--abort");
          expect(git("rev-parse", "HEAD")).toBe(before);
        }
      },
      {
        upstream: { [TREE]: "one\ntwo\n\n\n\nend\n" },
        fork: { [TREE]: "one\nfork\n\n\n\nend\n" },
        next: { [TREE]: "one\ntheirs\n\n\n\nend, and more of theirs\n" },
      },
    );
  });
  it("refuses before touching anything when origin's fork/main has a commit this one lacks", () => {
    forkRepo(({ git, write, commit, sync }) => {
      const before = git("rev-parse", "HEAD");
      write("other.ts", "");
      commit("(fork) from the other machine");
      git("push", "-q", "origin", "fork/main");
      git("reset", "-q", "--hard", before);
      const { status, out } = sync(["merge", "--target", NEW]);
      expect(status).toBe(2);
      expect(out).toContain("commits local fork/main lacks");
      expect(git("rev-parse", "HEAD")).toBe(before);
    });
  });
  it("refuses to merge during a rebase, over a stray file, or when origin cannot be asked", () => {
    forkRepo(({ dir, git, write, sync }) => {
      const before = git("rev-parse", "HEAD");
      const refused = () => {
        const { status, out } = sync(["merge", "--target", NEW]);
        expect(status, out).toBe(2);
        expect(git("rev-parse", "HEAD")).toBe(before);
        return out;
      };
      write("stray.txt", "");
      expect(refused()).toContain("the working tree has changes");
      NodeFS.rmSync(NodePath.join(dir, "stray.txt"));
      const rebase = NodePath.join(dir, ".git/rebase-merge");
      NodeFS.mkdirSync(rebase);
      expect(refused()).toContain("a rebase is in progress");
      NodeFS.rmSync(rebase, { recursive: true });
      git("remote", "set-url", "origin", "../gone.git");
      expect(refused()).toContain("could not fetch origin's fork/main");
      expect(sync(["merge"]).out).toContain("merge needs --target <tag>");
    });
  });
  it.each([
    ["1.2.3", "run this under the target's Node: mise install node@1.2.3"],
    [">=1.2", "engines.node is `>=1.2`, not one version"],
  ])("refuses to merge under another Node than the target's %s", (node, why) => {
    forkRepo(
      ({ git, sync }) => {
        const before = git("rev-parse", "HEAD");
        const { status, out } = sync(["merge", "--target", NEW]);
        expect(status, out).toBe(2);
        expect(out).toContain(why);
        expect(git("rev-parse", "HEAD")).toBe(before);
      },
      { next: { "package.json": JSON.stringify({ engines: { node } }) } },
    );
  });
  it("makes git's own merge of a file mergiraf fails on, and never calls it remembered", () => {
    const both = { fork: { "both.ts": "the fork's\n" }, next: { "both.ts": "upstream's\n" } };
    forkRepo(({ dir, git, sync }) => {
      const env = { MERGIRAF: fakeMergiraf(dir, [], ["a.ts", "both.ts", "clean.ts"]) };
      const { status, out } = sync(["merge", "--target", NEW], env);
      expect(status, out).toBe(1);
      expect(git("diff", "--name-only", "--diff-filter=U")).toBe("a.ts\nboth.ts\nclean.ts");
      const [conflict, added, clean] = ["a.ts", "both.ts", "clean.ts"].map((file) =>
        NodeFS.readFileSync(NodePath.join(dir, file), "utf8"),
      );
      expect(conflict).toMatch(/^<{7} fork\/main\n.*'fork'[^]*={7}\n.* 2;\n>{7} v0/);
      // Each side added it, so there is no common base to merge from.
      expect(added).toMatch(/^<{7} fork\/main\nthe fork's\n[^]*={7}\nupstream's\n>{7} v0/);
      expect(clean).toBe("export const one = 'fork';\n\n\n\n\nexport const two = 3;\n");
      expect(out).toMatch(
        / a\.ts \(FORK\.md:2\): mergiraf failed on it, so this is git's own merge$/m,
      );
      expect(out).toMatch(
        / clean\.ts [^:]*: mergiraf failed on it, [^\n]*no conflict: read it, then git add$/m,
      );
      expect(out).not.toContain("filled in");

      // The answer to it is remembered as any other's, and filled in though mergiraf fails again.
      NodeFS.writeFileSync(NodePath.join(dir, "a.ts"), "export const a = 'fork 2';\n");
      git("add", "a.ts", "both.ts", "clean.ts");
      git("-c", "rerere.enabled=true", "commit", "-q", "--no-verify", "--no-edit");
      git("reset", "-q", "--hard", "HEAD^1");
      const again = sync(["merge", "--target", NEW], env);
      expect(again.out).toContain("a.ts (FORK.md:2): git rerere filled in an earlier answer");
      expect(NodeFS.readFileSync(NodePath.join(dir, "a.ts"), "utf8")).toContain("'fork 2'");
    }, both);
  });
  it("lets git merge when mergiraf cannot settle a conflict it should know, and says why", () => {
    forkRepo(({ dir, git, sync }) => {
      for (const known of ["known-solved.ts", "known-left.ts"]) {
        const env = { MERGIRAF: fakeMergiraf(dir, [], [known]) };
        expect(sync(["preview"], env).out).toMatch(
          /1 file to resolve \(without mergiraf\)[^]*gives a wrong answer to a conflict it should know \(panicked on known/,
        );
        const { status, out } = sync(["merge", "--target", NEW], env);
        expect(status, out).toBe(1);
        expect(out).toContain("gives a wrong answer to a conflict it should know");
        expect(git("diff", "--name-only", "--diff-filter=U")).toBe("a.ts");
        git("merge", "--abort");
      }
    });
  });
  it("says of a binary, whatever its name, that it holds the fork's side whole", () => {
    const file = "döc 'one'.bin";
    forkRepo(
      ({ git, sync }) => {
        const { status, out } = sync(["merge", "--target", NEW]);
        expect(status, out).toBe(1);
        expect(out).toContain(`${file} (FORK.md does not name it): git cannot merge its content`);
        expect(out).not.toContain("filled in");
        expect(git("show", `:2:${file}`)).toBe("\0fork");
      },
      { upstream: { [file]: "\0one" }, fork: { [file]: "\0fork" }, next: { [file]: "\0two" } },
    );
  });
  it("names a file mergiraf leaves in conflict as one to resolve, never as one it merged", () => {
    forkRepo(({ dir, sync }) => {
      const { status, out } = sync(["preview"], {
        MERGIRAF: fakeMergiraf(dir, ["a.ts"], [], ["clean.ts"]),
      });
      expect(status, out).toBe(0);
      expect(out.split("\n")[0]).toContain("1 file to resolve, mergiraf merges 1 alone.");
      expect(out).toContain("To resolve:\n- a.ts (FORK.md:2)");
      expect(out).toMatch(/Merged by mergiraf alone[^\n]*\n- clean\.ts/);
    });
  });
  it("keeps a trial's attempts out of mergiraf's own folder, where a merge's belong", () => {
    forkRepo(({ dir, sync }) => {
      const data = NodePath.join(dir, "..", "data");
      const env = { MERGIRAF: fakeMergiraf(dir), XDG_DATA_HOME: data };
      expect(sync(["preview"], env).out).toContain("mergiraf merges 1 alone");
      expect(NodeFS.existsSync(data)).toBe(false);
      expect(sync(["merge", "--target", NEW], env).status).toBe(0);
      expect(NodeFS.readdirSync(data)).toEqual(["mergiraf"]);
    });
  });
  it("stops when git cannot merge at all, and never calls that no conflict", () => {
    forkRepo(({ git, sync }) => {
      const stranger = git("commit-tree", "HEAD^{tree}", "-m", "no common history");
      const { status, out } = sync(["preview", "--target", stranger]);
      expect(status).toBe(1);
      expect(out).toContain("refusing to merge unrelated histories");
      expect(out).not.toContain("no conflict");
    });
  });
  it("replays the merge onto an older Nightly, which the fork already holds, from the fork's own base", () => {
    forkRepo(
      ({ dir, commit, sync }) => {
        const env = { MERGIRAF: fakeMergiraf(dir) };
        expect(sync(["merge", "--target", NEW], env).status).toBe(0);
        const checked = sync(["surface", "--check"]);
        expect(checked.status, checked.out).toBe(0);
        const plain = checked.out;
        expect(plain).not.toContain("null");
        expect(plain).toMatch(new RegExp(`^${OLD} +1$`, "m"));
        expect(plain).toMatch(/files that conflict most:\n +1 {2}a\.ts$/m);
        expect(sync(["surface"], env).out).toMatch(new RegExp(`^${OLD} +1 +0$`, "m"));
        const leaves = { MERGIRAF: fakeMergiraf(dir, ["a.ts"]) };
        expect(sync(["surface"], leaves).out).toMatch(new RegExp(`^${OLD} +1 +1$`, "m"));

        // One conflict over the ceiling is always said, and fails only the check.
        const surface = NodeFS.readFileSync(NodePath.join(dir, "scripts/fork/surface.ts"), "utf8");
        commit("(fork) a lower ceiling", {
          "scripts/fork/surface.ts": surface.replace("mergiraf: 9, git: 9", "mergiraf: 0, git: 0"),
        });
        for (const [args, status] of [
          [["surface"], 0],
          [["surface", "--check"], 1],
        ] as const) {
          const over = sync(args);
          expect(over.status, over.out).toBe(status);
          expect(over.out).toContain("1 replayed conflicts with git alone, 0 allowed");
        }
      },
      // A generated file both sides change counts nowhere: the merge itself does not stop on it.
      {
        upstream: { [TREE]: "one\n" },
        fork: { ...verifiableFork(), [TREE]: "fork\n" },
        next: { [TREE]: "theirs\n" },
      },
    );
  });
  it("replays nothing while a tag of the ceiling is not here: fewer would read as fewer conflicts", () => {
    // The ceiling's own Nightlies are not in this repo.
    forkRepo(({ sync }) => {
      const { status, out } = sync(["surface"]);
      expect(status, out).toBe(2);
      expect(out).toContain(`git fetch upstream --no-tags tag ${CEILING.against[0]}`);
      expect(out).not.toContain("replayed");
    });
  });
  it("previews without touching a ref, the index or the checkout", () => {
    forkRepo(({ dir, git, sync }) => {
      const state = () => [
        git("for-each-ref"),
        git("status", "--porcelain"),
        git("ls-files", "-s"),
      ];
      const was = state();
      // One git stops on, and one the two merge otherwise.
      const env = { MERGIRAF: fakeMergiraf(dir, [], [], ["clean.ts"]) };
      const { status, out } = sync(["preview"], env);
      expect(status, out).toBe(0);
      expect(out.split("\n")[0]).toBe(
        "Merging upstream/main into fork/main (1 upstream commit): 0 files to resolve, mergiraf merges 2 alone.",
      );
      expect(sync(["preview", "--target", NEW]).out).toContain(
        "1 file to resolve (without mergiraf)",
      );
      expect(sync(["preview", "--target", "nowhere"]).status).toBe(2);
      expect(state()).toEqual(was);
    });
  });
});
