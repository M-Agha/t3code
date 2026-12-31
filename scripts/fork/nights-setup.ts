// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// What a Mac needs for the overnight run (FORK.md, "The overnight run"): makes what is not there yet, and
// names what is left to a person. The nights stay off, as the switch file is a person's to write.
//   node scripts/fork/nights-setup.ts
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { fail } from "./git.ts";
import {
  CLONE,
  fetchForkMain,
  FORK_MAIN,
  git,
  HOME,
  isSupervised,
  NIGHTS,
  project,
  read,
  switchFile,
  t3,
  WORK,
  write,
} from "./nights.ts";

/** What this Mac lacks for a night, or for the install that follows it: better known now than after the agents' work. */
export const lacks = (): string[] => {
  const flows = NodePath.join(HOME, ".t3/workflows");
  const runs = (command: string, ...args: string[]) =>
    NodeChildProcess.spawnSync(command, args, { timeout: 60_000 }).status === 0;
  const mail = (ident: string) => /<(.*)>/.exec(git("var", ident))?.[1] ?? "";
  const theirs = git("log", "--first-parent", "-20", "--format=%ae", FORK_MAIN).split("\n");
  return [
    ...(read(flows, "upstream-upgrade.role") === "upgrader" ? [] : ["the role upgrader"]),
    ...(read(flows, "desktop-app.mode") === "official" ? [] : ["upstream's own app"]),
    ...(NodeFS.existsSync(NodePath.join(WORK, "job-proved"))
      ? []
      : ["a first install by the job with the owner there"]),
    ...(isSupervised() ? [] : [`a T3 project of ${CLONE} on Supervised`]),
    ...(/^[A-Z0-9_]*=pk_live_/m.test(read(CLONE, ".env")) ? [] : [`${CLONE}/.env with its key`]),
    // They go into a public repository.
    ...(["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"].every((ident) => theirs.includes(mail(ident)))
      ? []
      : ["the address that fork/main's commits have"]),
    ...["mise", "jq", "cargo", "mergiraf"].filter((command) => !runs(command, "--version")),
    ...(runs("gh", "auth", "status") ? [] : ["a login of gh"]),
  ];
};
/** Points the job of the morning at the scripts of this folder's, so that both halves are always of one age. */
export const passScriptsOn = (folder: string): void => {
  const link = NodePath.join(NIGHTS, "bin");
  NodeFS.rmSync(`${link}.new`, { force: true });
  NodeFS.symlinkSync(`${folder}/bin`, `${link}.new`);
  NodeFS.renameSync(`${link}.new`, link);
};

/** The checkout that people and the daily workflow use. */
const MAIN = NodePath.join(HOME, "repos/t3code");
const AGENTS = NodePath.join(HOME, "Library/LaunchAgents");
const LABEL = "com.t3tools.t3code.fork.nights";

/** Runs what takes a while in the open. Where it fails, the setup ends, and can run again. */
const run = (cwd: string, command: string, ...args: string[]): void => {
  console.log(`$ ${command} ${args.join(" ")}`);
  const { status, error } = NodeChildProcess.spawnSync(command, args, {
    cwd,
    // CI: pnpm asks nothing.
    env: { ...process.env, GIT_DIR: undefined, CI: "true" },
    stdio: "inherit",
  });
  if (status !== 0) fail(`${command} failed: ${error?.message ?? `it exited ${status}`}`);
};
const urlOf = (remote: string): string =>
  NodeChildProcess.execFileSync("git", ["-C", MAIN, "remote", "get-url", remote], {
    encoding: "utf8",
    env: { ...process.env, GIT_DIR: undefined },
  }).trim();
/** The nights' own clone, with what git does not bring from the other. */
const makeClone = (): void => {
  if (!NodeFS.existsSync(CLONE))
    run(HOME, "git", "clone", "--branch", "fork/main", urlOf("origin"), CLONE);
  // Upstream has thousands of branches.
  if (!git("remote").split("\n").includes("upstream"))
    git("remote", "add", "-t", "main", "upstream", urlOf("upstream"));
  run(CLONE, "git", "fetch", "--quiet", "--tags", "upstream");
  if (!fetchForkMain()) fail("GitHub did not say where fork/main is");
  for (const path of [".env", ".git/rr-cache"])
    if (!NodeFS.existsSync(NodePath.join(CLONE, path)))
      NodeFS.cpSync(NodePath.join(MAIN, path), NodePath.join(CLONE, path), {
        recursive: true,
        mode: NodeFS.constants.COPYFILE_FICLONE,
      });
};
/** Fork/main's scripts for the morning's job: the first night begins only once that has run. */
const makeScripts = (): void => {
  if (NodeFS.existsSync(NodePath.join(NIGHTS, "bin"))) return;
  const bin = NodePath.join(NIGHTS, "setup/bin");
  NodeFS.mkdirSync(bin, { recursive: true, mode: 0o700 });
  git("archive", "-o", `${bin}.tar`, FORK_MAIN, "--", "scripts/fork");
  NodeChildProcess.execFileSync("tar", ["-xf", `${bin}.tar`, "-C", bin]);
  NodeFS.rmSync(`${bin}.tar`);
  passScriptsOn("setup");
};
const xml = (text: string): string =>
  `<string>${text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</string>`;
/** The morning's job, every ten minutes. */
const makeJob = (node: string, path: string): void => {
  const mise = NodeChildProcess.execFileSync("which", ["mise"], { encoding: "utf8" }).trim();
  const script = NodePath.join(NIGHTS, "bin/scripts/fork/morning.ts");
  const log = NodePath.join(NIGHTS, "morning.log");
  const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${xml(LABEL)}
  <key>ProgramArguments</key>
  <array>${[mise, "exec", `node@${node}`, "--", "node", script].map(xml).join("")}</array>
  <key>StartInterval</key><integer>600</integer>
  <key>StandardOutPath</key>${xml(log)}
  <key>StandardErrorPath</key>${xml(log)}
  <key>EnvironmentVariables</key>
  <dict><key>HOME</key>${xml(HOME)}<key>PATH</key>${xml(path)}</dict>
</dict>
</plist>`;
  const file = NodePath.join(AGENTS, `${LABEL}.plist`);
  const domain = `gui/${NodeOS.userInfo().uid}`;
  const launchctl = (...args: string[]) => NodeChildProcess.spawnSync("launchctl", args).status;
  if (read(file) === text && launchctl("print", `${domain}/${LABEL}`) === 0) return;
  // Fails where none is loaded, which is what this wants.
  launchctl("bootout", "--wait", `${domain}/${LABEL}`);
  write(file, text);
  run(HOME, "launchctl", "bootstrap", domain, file);
};
const main = (): void => {
  const service = read(AGENTS, "com.t3tools.t3code.service.plist");
  const path = /<key>PATH<\/key>\s*<string>([^<]*)<\/string>/.exec(service)?.[1];
  if (path === undefined) return fail("T3 does not run in the background on this Mac");
  // T3's own, which the nights run with: what this does not find now, they would not either.
  process.env["PATH"] = path;
  makeClone();
  const { engines, packageManager } = JSON.parse(git("show", `${FORK_MAIN}:package.json`));
  const [pnpm = ""] = String(packageManager).split("+");
  if (!NodeFS.existsSync(NodePath.join(CLONE, "node_modules/.bin/vp"))) {
    const under = ["exec", `node@${engines.node}`, pnpm, "--"];
    run(CLONE, "mise", ...under, "pnpm", "install", "--frozen-lockfile");
  }
  makeScripts();
  if (project() === undefined && t3(["project", "add", CLONE]).status !== 0)
    fail(`T3 did not take ${CLONE} as a project`);
  const flow = NodePath.join(HOME, ".t3/workflows/overnight.ts");
  if (!NodeFS.existsSync(flow)) write(flow, git("show", `${FORK_MAIN}:evals/fork/overnight.ts`));
  makeJob(engines.node, path);

  const left = lacks().map((one) => `- ${one}`);
  console.log(`Left to do by hand:\n${left.join("\n") || "- nothing"}`);
  console.log(`The nights are ${NodeFS.existsSync(switchFile) ? "on" : "off"} (${switchFile}).`);
  if (left.length > 0) process.exitCode = 1;
};

// Not `=== true`: a Node without it would do nothing and end with 0.
if (import.meta.main !== false) main();
