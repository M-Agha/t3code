// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-fetch -- A one-shot fork tool; Node's own APIs keep it small.
// Starts a new build on a copy of the owner's database, so that a broken migration shows before T3 is
// stopped for it. The data is real, so the build runs in a sandbox, and that is tried first.
//   node scripts/fork/trial.ts <t3-<version>-darwin-arm64.tar.gz> <a night's folder in ~/.t3/fork-night>
// Exit 0: every thread is there. 1: the build failed. 2: no trial was made. Its log is `trial.log`.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import { fail } from "./git.ts";

// The sandbox goes by real paths.
const HOME = NodeFS.realpathSync(NodeOS.homedir());
const NIGHTS = NodePath.join(HOME, ".t3/fork-night");
const USERDATA = NodePath.join(HOME, ".t3/userdata");

/** The one folder a trial uses and deletes: `trial`, in a folder that is itself directly in NIGHTS. */
const folderIn = (night: string): string => {
  const parent = NodeFS.realpathSync(night);
  if (NodePath.dirname(parent) !== NodeFS.realpathSync(NIGHTS))
    throw new Error(`${night} is not in ${NIGHTS}`);
  return NodePath.join(parent, "trial");
};
/** When a process began, as the first line of `START` writes it; nothing where there is none. */
const beganAt = (pid: number): string =>
  NodeChildProcess.spawnSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
    env: { LC_ALL: "C", TZ: "UTC" },
  }).stdout.trim();
/** Ends the server of a trial, an earlier one's that was killed too, and only then deletes its folder. */
const clear = async (folder: string): Promise<void> => {
  const file = NodePath.join(folder, "pid");
  const noted = NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").trim() : "";
  const [, digits, began] = /^(\d+) (.+)$/.exec(noted) ?? [];
  const pid = Number(digits);
  // By now the number alone may be another process's.
  const runs = (): boolean => began !== undefined && beganAt(pid) === began;
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    if (runs()) process.kill(pid, signal);
    for (let n = 0; n < 100 && runs(); n++) await NodeTimersPromises.setTimeout(100);
  }
  if (runs()) throw new Error(`the server of the trial (${pid}) does not end`);
  NodeFS.rmSync(folder, { recursive: true, force: true });
};

/** What the build may do: the last rule that fits counts. trial-probe.ts tries all but the last two. */
const profileOf = (folder: string, port: number, program: string): string => `(version 1)
(allow default)
; It starts no program: neither an agent, nor git, nor what a thread left to be run.
(deny process-exec*)
(allow process-exec* (literal ${JSON.stringify(program)}))
(deny network*)
(allow network-bind network-inbound (local ip "localhost:${port}"))
(allow network-outbound (remote ip "localhost:${port}"))
(deny signal)
(allow signal (target same-sandbox))
(deny file-write*)
(allow file-write* (subpath ${JSON.stringify(folder)}) (literal "/dev/null") (literal "/dev/dtracehelper") (regex #"^/dev/tty"))
; Nothing of the owner's is read. A list of what is private would miss the next one.
(deny file-read* (subpath ${JSON.stringify(HOME)}))
(allow file-read-metadata (subpath ${JSON.stringify(HOME)}))
(allow file-read* (subpath ${JSON.stringify(folder)}) (literal ${JSON.stringify(program)}))
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.coreservices.launchservicesd") (global-name-regex #"^com\\.apple\\.lsd\\."))
(deny appleevent-send)
`;
/** Writes the profile and gives the start of a command that runs `program` in it. */
const sandboxed = (folder: string, port: number, program: string): [string, ...string[]] => {
  const profile = NodePath.join(folder, "profile.sb");
  NodeFS.writeFileSync(profile, profileOf(folder, port, program));
  return ["/usr/bin/sandbox-exec", "-f", profile, program];
};

/** The owner's private places, for the self-test to open; those that are not there prove nothing. */
const SECRETS = [
  ".t3/userdata",
  ".t3/fork-install",
  ".claude",
  ".claude.json",
  ".codex",
  ".ssh",
  ".config/gh",
  ".secrets.env",
  "Library/Keychains",
];
/** What the sandbox does otherwise than it must; none: it holds. */
const selfTest = (folder: string, port: number): string[] => {
  const live: { port: number; pid: number } = JSON.parse(
    NodeFS.readFileSync(NodePath.join(USERDATA, "server-runtime.json"), "utf8"),
  );
  // Copied in, as the sandbox may read nothing of the clone's.
  const probe = NodePath.join(folder, "trial-probe.ts");
  NodeFS.copyFileSync(new URL("./trial-probe.ts", import.meta.url), probe);
  const secrets = SECRETS.map((path) => NodePath.join(HOME, path)).filter(NodeFS.existsSync);
  const args = [probe, folder, port, live.port, live.pid, ...secrets].map(String);
  const run = (...[command, ...first]: [string, ...string[]]): Record<string, string> => {
    const { stdout, stderr } = NodeChildProcess.spawnSync(command, [...first, ...args], {
      cwd: folder,
      encoding: "utf8",
      env: { NODE_NO_WARNINGS: "1" },
      timeout: 60_000,
    });
    try {
      return JSON.parse(stdout);
    } catch {
      throw new Error(`the self-test did not run: ${stderr.trim()}`);
    }
  };
  const outside = run(process.execPath);
  const inside = run(...sandboxed(folder, port, process.execPath));
  return Object.entries(outside).flatMap(([what, result]) => {
    if (result !== "works") return [`${what} does not work outside it either (${result})`];
    const got = inside[what] ?? "not tried";
    if (what.startsWith("its own ")) return got === "works" ? [] : [`${what} is refused (${got})`];
    return /^(?:EPERM|ENOTFOUND)$/.test(got) ? [] : [`${what} is not refused (${got})`];
  });
};

interface Thread {
  readonly id: string;
  readonly project: string;
}
/** The threads a list shows, as isListedThreadLineage has it (packages/contracts/src/orchestrationV2.ts). */
const LISTED = `FROM orchestration_v2_projection_threads
  WHERE deleted_at IS NULL AND archived_at IS NULL
    AND json_extract(payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
    AND json_extract(payload_json, '$.lineage.sideChat') IS NOT 1
    AND json_extract(payload_json, '$.lineage.workflowStep') IS NOT 1`;
/** Copies the running T3's database, and gives the threads that its own list shows, newest first. */
const copyDatabase = (to: string): Thread[] => {
  const from = NodePath.join(USERDATA, "statev2.sqlite");
  const live = new NodeSqlite.DatabaseSync(from, { readOnly: true, timeout: 5000 });
  // Clones, in no time and no room. Inside one read the two stay a pair: official.sh's `check` says why,
  // and looks through the whole database before an install. That is minutes of reading, not done here too.
  live.exec("BEGIN; SELECT count(*) FROM sqlite_master");
  for (const end of ["", "-wal"])
    NodeChildProcess.execFileSync("/bin/cp", ["-c", `${from}${end}`, `${to}${end}`]);
  // Still in that read. One made while the two were cloned differs too, and then a second try is right.
  const expected = Number(live.prepare(`SELECT count(*) AS n ${LISTED}`).get()?.["n"]);
  live.close();
  const copy = new NodeSqlite.DatabaseSync(to);
  const threads = copy
    .prepare(`SELECT thread_id AS id, project_id AS project ${LISTED} ORDER BY updated_at DESC`)
    .all()
    .map(({ id, project }) => ({ id: String(id), project: String(project) }));
  copy.close();
  if (threads.length !== expected)
    throw new Error(`the copy lists ${threads.length} threads and the database ${expected}`);
  if (threads.length === 0) throw new Error("the database lists no thread, so none can be missed");
  return threads;
};

const freePort = async (): Promise<number> => {
  const server = NodeNet.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === "string") throw new Error("no free port");
  return address.port;
};
/** Notes the process before it becomes the server, so that a killed trial never leaves an unknown one. */
const START = `echo "$$ $(LC_ALL=C TZ=UTC /bin/ps -o lstart= -p $$)" >"$0" && exec "$@"`;
/** How long the first answer may take: the migrations come before it. */
const ANSWER_MS = 600_000;
/** How long a list and one thread may take; 2 to 7 s and 1 to 3 s here under a load of 30. */
const LIST_MS = 120_000;
const SHOW_MS = 30_000;

const versionAt = async (port: number): Promise<string | undefined> => {
  try {
    const url = `http://127.0.0.1:${port}/.well-known/t3/environment`;
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const { serverVersion }: { serverVersion?: string } = await response.json();
    return serverVersion;
  } catch {
    return undefined;
  }
};

/** What is wrong with the build in `archive`; null: nothing. */
const trial = async (archive: string, version: string, folder: string): Promise<string | null> => {
  NodeFS.mkdirSync(folder);
  // Node looks for this file upwards, and fails at one it may not read: a stray one in the home.
  NodeFS.writeFileSync(NodePath.join(folder, "package.json"), "{}");
  const port = await freePort();
  const broken = selfTest(folder, port);
  if (broken.length > 0) throw new Error(`the sandbox does not hold: ${broken.join("; ")}`);

  const [home, runtime] = [NodePath.join(folder, "home"), NodePath.join(folder, "runtime")];
  const [tmp, t3Home] = [NodePath.join(folder, "tmp"), NodePath.join(folder, "t3")];
  const userdata = NodePath.join(t3Home, "userdata");
  for (const path of [home, runtime, tmp, userdata]) NodeFS.mkdirSync(path, { recursive: true });
  const unpack = ["-xzf", archive, "-C", runtime, "--strip-components=1"];
  NodeChildProcess.execFileSync("/usr/bin/tar", unpack);
  const threads = copyDatabase(NodePath.join(userdata, "statev2.sqlite"));
  // Else it goes on with the runs that it finds open, and those are the owner's.
  const settings = { continueThreadsAfterServerUpdate: false };
  NodeFS.writeFileSync(NodePath.join(userdata, "settings.json"), JSON.stringify(settings));

  const [sandbox, ...t3] = sandboxed(folder, port, NodePath.join(runtime, "t3"));
  const options = {
    cwd: home,
    env: {
      HOME: home,
      TMPDIR: tmp,
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      T3CODE_HOME: t3Home,
      T3CODE_PORT: String(port),
      T3CODE_NO_BROWSER: "1",
    },
  };
  const log = NodeFS.openSync(NodePath.join(NodePath.dirname(folder), "trial.log"), "w");
  const serve = ["serve", "--host", "127.0.0.1", "--port", String(port)];
  const server = NodeChildProcess.spawn(
    "/bin/sh",
    ["-c", START, NodePath.join(folder, "pid"), sandbox, ...t3, ...serve],
    { ...options, stdio: ["ignore", log, log] },
  );
  // Should it ever outlive its end, this script must still say so.
  server.unref();
  const began = performance.now();
  const ended = (): boolean => server.exitCode !== null || server.signalCode !== null;
  let answer: string | undefined;
  while (answer === undefined && !ended() && performance.now() - began < ANSWER_MS) {
    await NodeTimersPromises.setTimeout(500);
    answer = await versionAt(port);
  }
  const seconds = Math.round((performance.now() - began) / 1000);
  if (answer === undefined) return `it ${ended() ? "ended" : "did not answer"} in ${seconds} s`;
  if (answer !== version) return `it answers as ${answer}`;

  const ask = (timeout: number, ...args: string[]) =>
    NodeChildProcess.spawnSync(sandbox, [...t3, "thread", ...args, "--json"], {
      ...options,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      timeout,
    });
  const ids = threads.map(({ id }) => id);
  const listed = new Set<string>();
  for (const project of new Set(threads.map((thread) => thread.project))) {
    const { error, status, stdout, stderr } = ask(LIST_MS, "list", "--project", project);
    if (error !== undefined || status !== 0)
      return `it does not list the project ${project}: ${error?.message ?? stderr.trim()}`;
    const rows: ReadonlyArray<{ threadId: string }> = JSON.parse(stdout);
    for (const { threadId } of rows) listed.add(threadId);
  }
  const missing = ids.filter((id) => !listed.has(id));
  if (missing.length > 0)
    return `it does not list ${missing.length} of ${ids.length} threads: ${missing.slice(0, 5).join(", ")}`;
  // After a run that failed, `show` reads all of a thread for the reason, minutes for a long one. Here
  // each run that is queued or was open fails, as it cannot start, so such a thread is passed over.
  const newest = ids.slice(0, 10);
  let [opened, slow] = [0, 0];
  for (const id of newest) {
    const { error, status, stderr } = ask(SHOW_MS, "show", id, "--messages", "1");
    if (error !== undefined && "code" in error && error.code === "ETIMEDOUT") {
      slow += 1;
      continue;
    }
    if (error !== undefined || status !== 0)
      return `it does not open the thread ${id}: ${error?.message ?? stderr.trim()}`;
    opened += 1;
    if (opened === 5) break;
  }
  if (opened < Math.min(5, newest.length))
    return `it opens only ${opened} of the newest ${newest.length} threads in time`;
  const passed = slow === 0 ? "" : `; ${slow} passed over, not open in ${SHOW_MS / 1000} s`;
  console.log(
    `${version} answered after ${seconds} s on a copy of the database, lists all ${ids.length} threads and opened ${opened} of the newest${passed}.`,
  );
  return null;
};

const main = async (): Promise<void> => {
  // A copy of the owner's data, for nobody else.
  process.umask(0o077);
  const [archive = "", night] = process.argv.slice(2);
  const version = /^t3-(.+)-darwin-arm64\.tar\.gz$/.exec(NodePath.basename(archive))?.[1];
  if (version === undefined || night === undefined)
    return fail("usage: trial.ts <t3-<version>-darwin-arm64.tar.gz> <a night's folder>");
  try {
    const folder = folderIn(night);
    await clear(folder);
    try {
      const problem = await trial(archive, version, folder);
      if (problem !== null) {
        console.error(`${version} failed its trial: ${problem}`);
        process.exitCode = 1;
      }
    } finally {
      await clear(folder);
    }
  } catch (error) {
    console.error(`no trial: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
};

if (import.meta.main) await main();
