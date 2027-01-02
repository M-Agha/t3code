// oxlint-disable effecttsgo/node-builtin-import -- A one-shot fork tool; synchronous Node APIs keep it small.
// The files of the nights' clone (overnight.ts). Agents work in it all night, and what is built there is
// installed: so what git does not show goes before anything is tested or built, and only `land` may push.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { CLONE, git, inClone, MAIN, PUSH, read } from "./nights.ts";
import { hold, requireCommit } from "./tonight.ts";

/** A worktree that `verify` makes (verify.ts). A killed one leaves it, or half of it. */
const VERIFYS = /^t3code-night-verify-\d+(?:-before|-base)?$/;
/** git names the clone itself first. */
const worktrees = (): string[] =>
  [...git("worktree", "list", "--porcelain").matchAll(/^worktree (.+)$/gm)]
    .slice(1)
    .map(([, path = ""]) => path);
/** Removes them. Any other worktree holds someone's work, and stops the night: a clean could reach it. */
export const removeWorktrees = (): void => {
  const beside = NodeFS.realpathSync(NodePath.dirname(CLONE));
  // git keeps one locked whose making was cut off.
  for (const path of worktrees())
    if (VERIFYS.test(NodePath.basename(path))) inClone(["worktree", "unlock", path]);
  for (const name of NodeFS.readdirSync(beside))
    if (VERIFYS.test(name))
      NodeFS.rmSync(NodePath.join(beside, name), { recursive: true, force: true });
  git("worktree", "prune");
  const others = worktrees();
  if (others.length > 0)
    hold(
      `${CLONE} has a worktree that no night made: ${others.join(", ")}. Once it is removed, the nights go on`,
    );
};

/** What the clone's `pre-push` says when it refuses. */
const REFUSED = "the nights push nothing else from this clone";
/** The one gate between this clone and GitHub: an upgrade's branch, the claim, and the commit `land` names. */
const HOOK = `#!/bin/sh
# Written by scripts/fork/clone.ts each night.
while read -r _ commit ref _; do
  case "$ref" in
    refs/heads/upgrade/* | refs/fork/upgrade-claim) continue ;;
    refs/heads/fork/main) [ "$commit" != "\${T3_FORK_LAND:-}" ] || continue ;;
  esac
  echo "$ref: ${REFUSED}" >&2
  exit 1
done
`;
/**
 * Leaves in the clone what its commit has, the packages that are installed, and the `.env` of the owner's
 * checkout. git's hooks run from an ignored folder too, which each install makes: it is made anew, whatever
 * an agent did to it or to git's setting. `to`: what to check out; else it stays on its commit.
 */
export const clean = (...to: string[]): void => {
  // `git status` shows no edit under `--skip-worktree` or `--assume-unchanged`, and a checkout refuses to
  // write over it. An index made anew has neither, and then git writes every file.
  git("read-tree", "HEAD");
  git("checkout", "--quiet", "--force", ...to);
  git("clean", "-ffdxq", "-e", "node_modules");
  // Those three go by git's settings, which an agent may have changed.
  requireCommit(git("rev-parse", "HEAD"));
  NodeFS.copyFileSync(NodePath.join(MAIN, ".env"), NodePath.join(CLONE, ".env"));
  // `vp` goes by the folder that it noted here. Without any note git ends with an error.
  inClone(["config", "--local", "--remove-section", "vp.hooks"]);
  git("config", "core.hooksPath", ".vite-hooks/_");
  NodeChildProcess.execFileSync("node_modules/.bin/vp", ["hooks", "enable"], {
    cwd: CLONE,
    env: { ...process.env, GIT_DIR: undefined },
    stdio: "pipe",
  });
  NodeFS.writeFileSync(NodePath.join(CLONE, ".vite-hooks/pre-push"), HOOK, { mode: 0o755 });
  const exclude = NodePath.join(CLONE, ".git/info/exclude");
  if (!read(exclude).includes("/.vite-hooks/pre-push"))
    NodeFS.appendFileSync(exclude, "/.vite-hooks/pre-push\n");
};
/** Proves that this Mac can push fork/main, and that no step but `land` can. `start`: where it is now. */
export const requireHook = (start: string): void => {
  const probe = git("commit-tree", `${start}^{tree}`, "-p", start, "-m", "a probe, never pushed");
  const tryPush = (env: Record<string, string> = {}) =>
    inClone([...PUSH, "--dry-run", "origin", `${probe}:refs/heads/fork/main`], env);
  // First: git asks the hook only once GitHub has answered.
  const { status, stderr } = tryPush({ T3_FORK_LAND: probe });
  if (status !== 0) hold(`this Mac cannot push to GitHub: ${stderr.trim()}`);
  if (!tryPush().stderr.includes(REFUSED))
    hold("the clone would let any step push fork/main: its pre-push hook does not run");
};
