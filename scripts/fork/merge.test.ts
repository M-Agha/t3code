// oxlint-disable effecttsgo/node-builtin-import -- The test runs real git merges in throwaway repos, as the script under test does.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { mergeRefusal, mergeStopped, previewReport, type MergeState } from "./merge.ts";

const OLD = "v0.1.19-nightly.20261227.6872";
const NEW = "v0.1.19-nightly.20261228.6952";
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
    const none = { byGit: [], left: [], solved: [] };
    expect(previewReport(merge, none, doc, true)).toMatch(/: no conflict\.$/);
    expect(
      previewReport(merge, { byGit: ["a.ts"], left: ["a.ts"], solved: [] }, doc, false),
    ).toContain("1 file to resolve (without mergiraf).");
  });
  it("says a merge that never began moved nothing", () => {
    expect(
      mergeStopped({ merging: false, conflicted: [], remembered: [], before: "abc", doc: "" }),
    ).toEqual([expect.stringContaining("fork/main is still abc")]);
  });
});

/**
 * A fork of an upstream whose next Nightly changes `a.ts` where the fork did, and `list.ts` beside
 * the fork's own entry; the scripts, copied in, run there as they do in the real checkout.
 */
const forkRepo = (body: (repo: ForkRepo) => void) => {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-fork-")),
  );
  const dir = NodePath.join(root, "work");
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  const write = (path: string, text: string) => {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(dir, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(dir, path), text);
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-qm", message);
  };
  try {
    NodeFS.mkdirSync(dir);
    git("init", "-q", "--bare", "../origin.git");
    git("init", "-q", "-b", "main");
    // The user's own config must not decide what these merges do.
    for (const [key, value] of [
      ["user.name", "t"],
      ["user.email", "t@t"],
      ["core.hooksPath", "/dev/null"],
      ["rerere.enabled", "false"],
      ["rerere.autoupdate", "true"],
      ["commit.gpgsign", "false"],
    ] as const)
      git("config", key, value);
    git("remote", "add", "origin", "../origin.git");
    write("package.json", JSON.stringify({ engines: { node: process.version.slice(1) } }));
    write("a.ts", "export const a = 1;\n");
    write("clean.ts", "export const one = 1;\n\n\n\n\nexport const two = 2;\n");
    commit("upstream one");
    git("tag", OLD);
    git("switch", "-qc", "fork/main");
    for (const file of NodeFS.readdirSync(import.meta.dirname))
      if (file.endsWith(".ts") && !file.endsWith(".test.ts"))
        write(
          `scripts/fork/${file}`,
          NodeFS.readFileSync(NodePath.join(import.meta.dirname, file), "utf8"),
        );
    write("FORK.md", "the fork\nits seam: `a.ts`\n");
    write("a.ts", "export const a = 'fork';\n");
    write("clean.ts", "export const one = 'fork';\n\n\n\n\nexport const two = 2;\n");
    commit("(fork) its edits");
    git("push", "-q", "origin", "fork/main");
    git("switch", "-q", "main");
    write("a.ts", "export const a = 2;\n");
    write("clean.ts", "export const one = 1;\n\n\n\n\nexport const two = 3;\n");
    commit("upstream two");
    git("tag", NEW);
    git("update-ref", "refs/remotes/upstream/main", "main");
    git("switch", "-q", "fork/main");
    body({
      dir,
      git,
      write,
      commit,
      sync: (args, env = {}) => {
        const run = NodeChildProcess.spawnSync(
          process.execPath,
          [NodePath.join(dir, "scripts/fork/upstream-sync.ts"), ...args],
          {
            cwd: dir,
            encoding: "utf8",
            env: { ...process.env, MERGIRAF: NodePath.join(root, "absent"), ...env },
          },
        );
        return { status: run.status, out: `${run.stdout}${run.stderr}` };
      },
    });
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};
interface ForkRepo {
  readonly dir: string;
  readonly git: (...args: string[]) => string;
  readonly write: (path: string, text: string) => void;
  readonly commit: (message: string) => void;
  readonly sync: (
    args: ReadonlyArray<string>,
    env?: Readonly<Record<string, string>>,
  ) => { readonly status: number | null; readonly out: string };
}
/** A stand-in for mergiraf: a merge driver that takes the fork's side whole and calls it solved. */
const fakeMergiraf = (dir: string): string => {
  const path = NodePath.join(dir, "..", "mergiraf");
  NodeFS.writeFileSync(path, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  return path;
};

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
