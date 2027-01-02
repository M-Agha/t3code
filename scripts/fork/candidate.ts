// oxlint-disable effecttsgo/node-builtin-import -- A one-shot fork tool; synchronous Node APIs keep it small.
// From a night's commit to the build that waits for the morning (overnight.ts): built once, tried on a copy
// of the owner's data, and laid down with the scripts that install it. Morning takes it from there.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { clean } from "./clone.ts";
import {
  CANDIDATES,
  candidates,
  CLONE,
  fetchForkMain,
  FORK_MAIN,
  git,
  inClone,
  installerRuns,
  isIn,
  now,
  PUSH,
  read,
  sha256Of,
  WORK,
  write,
} from "./nights.ts";
import {
  heavy,
  hold,
  known,
  made,
  night,
  note,
  plain,
  requireCommit,
  requireUntouched,
  short,
  tell,
} from "./tonight.ts";

const lastLine = (said: string): string => plain(said.trim().split("\n").at(-1) ?? "");
const archiveOf = (version: string): string => `release/t3-${version}-darwin-arm64.tar.gz`;

export const build = (): void => {
  const commit = known(made.commit, "commit");
  requireUntouched(commit);
  clean();
  const { status, said } = heavy("build", "bash", "scripts/fork/build.sh", "--official");
  if (status !== 0) hold(`the build failed: ${lastLine(said)} (${night}/build.txt)`);
  requireCommit(commit);
  const version = known(
    read(CLONE, ".git/fork-builds")
      .split("\n")
      .findLast((line) => line.endsWith(` ${commit}`))
      ?.split(" ")[0],
    `build of ${short(commit)}`,
  );
  const sha256 = sha256Of(NodePath.join(CLONE, archiveOf(version)));
  note({ built: { commit, version, sha256 } });
};

export const trial = (): void => {
  const { version } = known(made.built, "build");
  const script = NodePath.join(import.meta.dirname, "trial.ts");
  const archive = NodePath.join(CLONE, archiveOf(version));
  const { status, said } = heavy("trial", "node", script, archive, night);
  // Node may say something of its own around the trial's line.
  if (status !== 0)
    hold(plain(/^.*(?:failed its trial|no trial): .*$/m.exec(said)?.[0] ?? lastLine(said)));
  tell(lastLine(said));
  note({ tried: version });
};

/** Lays the build down like a checkout, so that its own scripts install it, whatever fork/main has by then. */
export const candidate = (): void => {
  const { commit, version, sha256 } = known(made.built, "build");
  if (made.cleared !== commit) hold(`${short(commit)} did not pass every step, so it goes nowhere`);
  NodeFS.mkdirSync(CANDIDATES, { recursive: true });
  const parent = NodeFS.realpathSync(CANDIDATES);
  const remove = (name: string): void => {
    if (/^[0-9a-f]{40}$/.test(name))
      NodeFS.rmSync(NodePath.join(parent, name), { recursive: true, force: true });
  };
  const folder = NodePath.join(parent, commit);
  const archive = NodePath.join(folder, archiveOf(version));
  const isIt = () => NodeFS.existsSync(archive) && sha256Of(archive) === sha256;
  // A run that was cut off once all was there: an install may read from it by now.
  const isWhole =
    candidates().some((one) => one.commit === commit && one.sha256 === sha256) && isIt();
  if (!isWhole) {
    remove(commit);
    NodeFS.mkdirSync(NodePath.join(folder, "release"), { recursive: true });
    const scripts = NodePath.join(folder, "scripts.tar");
    git("archive", "-o", scripts, commit, "--", "scripts/fork", "evals/fork", "package.json");
    NodeChildProcess.execFileSync("tar", ["-xf", scripts, "-C", folder]);
    NodeFS.rmSync(scripts);
    for (const path of [archiveOf(version), "release/upstream"])
      NodeFS.cpSync(NodePath.join(CLONE, path), NodePath.join(folder, path), {
        recursive: true,
        mode: NodeFS.constants.COPYFILE_FICLONE,
      });
    if (!isIt()) hold(`the archive of ${version} is not the one that was tried`);
    // The last one: without it, a folder is no candidate.
    write(NodePath.join(folder, "candidate.json"), JSON.stringify({ version, sha256 }));
  }

  // An install that runs, or was cut off, still reads from the folder of its own.
  if (!installerRuns() && !NodeFS.existsSync(NodePath.join(WORK, "run")))
    for (const name of NodeFS.readdirSync(parent)) if (name !== commit) remove(name);
  // On fork/main the night's branch says nothing more.
  const { branch, began = now() } = made;
  if (branch !== undefined && fetchForkMain() && isIn(commit, FORK_MAIN))
    inClone([...PUSH, "--delete", "origin", `refs/heads/${branch}`]);
  const minutes = Math.round((now() - began) / 60);
  tell(`Ready after ${Math.floor(minutes / 60)} h ${minutes % 60} min.`);
  note({ state: "candidate" });
};
