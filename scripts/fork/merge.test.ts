// oxlint-disable effecttsgo/node-builtin-import -- The test runs real git merges in throwaway repos, as the script under test does.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  mergeRefusal,
  mergeStopped,
  NO_MERGIRAF,
  previewReport,
  type MergeState,
} from "./merge.ts";
import { fakeMergiraf, forkRepo, NEW, OLD, verifiableFork } from "./testing.ts";

const LATER = "v0.1.19-nightly.20261229.6999";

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
      { byGit: ["a.ts", "b.ts"], left: ["a.ts"], solved: ["b.ts"] },
      doc,
      true,
    );
    expect(report.split("\n")[0]).toBe(
      "Merging upstream/main into fork/main (442 upstream commits): 1 file to resolve, mergiraf merges 1 alone.",
    );
    expect(report).toContain("- a.ts (FORK.md:2)");
    expect(report).toContain("- b.ts (FORK.md does not name it)");
    expect(report).not.toContain(NO_MERGIRAF);
    const none = { byGit: [], left: [], solved: [] };
    expect(previewReport(merge, none, doc, true)).toMatch(/: no conflict\.$/);
    const plain = previewReport(merge, { byGit: ["a.ts"], left: ["a.ts"], solved: [] }, doc, false);
    expect(plain).toContain("1 file to resolve (without mergiraf).");
    expect(plain).toContain(NO_MERGIRAF);
    // Mergiraf can stop on a file git alone merges.
    expect(previewReport(merge, { byGit: [], left: ["a.ts"], solved: [] }, doc, true)).toContain(
      ": 1 file to resolve",
    );
  });
  it("says a merge that never began moved nothing", () => {
    expect(
      mergeStopped({ merging: false, conflicted: [], remembered: [], before: "abc", doc: "" }),
    ).toEqual([expect.stringContaining("fork/main is still abc")]);
  });
  it("sends a merge that stopped without a conflict to git's message, not to files to resolve", () => {
    const stopped = mergeStopped({
      merging: true,
      conflicted: [],
      remembered: [],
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
      expect(out).toContain("clean.ts (FORK.md does not name it)");
      expect(out).not.toContain("filled in");
    });
  });
  it("commits a merge that conflicts nowhere, never fast-forwarding, and names what mergiraf solved", () => {
    forkRepo(({ dir, git, sync }) => {
      const before = git("rev-parse", "HEAD");
      const { status, out } = sync(["merge", "--target", NEW], { MERGIRAF: fakeMergiraf(dir) });
      expect(status, out).toBe(0);
      expect(git("rev-parse", "HEAD^1")).toBe(before);
      expect(git("log", "-1", "--format=%s")).toBe(`(fork) merge upstream ${NEW}`);
      expect(out).toContain("Merged by mergiraf alone");
      expect(out).toContain("  a.ts (FORK.md:2)");
      expect(out).toContain(`git reset --hard ${before}`);
      // Nothing of the driver stays behind, nor does the branch move twice.
      expect(git("config", "--local", "--list")).not.toContain("mergiraf");
      expect(git("status", "--porcelain")).toBe("");
      expect(sync(["merge", "--target", NEW]).out).toContain("tags the same commit");
    });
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
  it("names a file mergiraf leaves in conflict as one to resolve, never as one it merged", () => {
    forkRepo(({ dir, sync }) => {
      const { status, out } = sync(["preview"], { MERGIRAF: fakeMergiraf(dir, ["a.ts"]) });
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
      expect(sync(["preview"], env).out).toContain("mergiraf merges 2 alone");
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
      ({ dir, sync }) => {
        const env = { MERGIRAF: fakeMergiraf(dir) };
        expect(sync(["merge", "--target", NEW], env).status).toBe(0);
        const plain = sync(["surface"]).out;
        expect(plain).toMatch(new RegExp(`^${OLD} +1$`, "m"));
        expect(plain).toMatch(/files that conflict most:\n +1 {2}a\.ts$/m);
        expect(sync(["surface"], env).out).toMatch(new RegExp(`^${OLD} +1 +0$`, "m"));
        const leaves = { MERGIRAF: fakeMergiraf(dir, ["a.ts"]) };
        expect(sync(["surface"], leaves).out).toMatch(new RegExp(`^${OLD} +1 +1$`, "m"));
      },
      { fork: verifiableFork() },
    );
  });
  it("previews without touching a ref, the index or the checkout", () => {
    forkRepo(({ dir, git, sync }) => {
      const state = () => [
        git("for-each-ref"),
        git("status", "--porcelain"),
        git("ls-files", "-s"),
      ];
      const was = state();
      const { status, out } = sync(["preview"], { MERGIRAF: fakeMergiraf(dir) });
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
