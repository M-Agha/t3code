// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-fetch -- A one-shot fork tool; Node's own APIs keep it small.
// Starts a new build on a copy of the owner's database, so that a broken migration shows before T3 is
// stopped for it. The data is real, so the build runs in a sandbox, and that is tried first.
//   node scripts/fork/trial.ts <t3-<version>-darwin-arm64.tar.gz> <a night's folder in ~/.t3/fork-night>
// Exit 0, with its line: the build passed. 3: the build failed. Any other: no trial. Its log is `trial.log`.
import * as NodeChildProcess from "node:child_process";
import * as NodeDnsPromises from "node:dns/promises";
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

/** What the build did wrong. Any other error says that no trial was made, and nothing of the build. */
const FAILED = Symbol("the build failed");
const failed = (what: string) => new Error(what, { cause: FAILED });
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
/** Ends every wait at a signal, so that a trial which is told to end clears up too. */
const stop = new AbortController();
interface Output {
  readonly error: NodeChildProcess.ExecFileException | null;
  readonly stdout: string;
  readonly stderr: string;
}
type Command = readonly [string, ...string[]];
const output = async (
  [command, ...args]: Command,
  given: NodeChildProcess.ExecFileOptions,
): Promise<Output> => {
  const { promise, resolve } = Promise.withResolvers<Output>();
  const ends = {
    maxBuffer: 256 * 1024 * 1024,
    killSignal: "SIGKILL",
    signal: stop.signal,
  } as const;
  const options = { ...given, ...ends, encoding: "utf8" } as const;
  NodeChildProcess.execFile(command, args, options, (error, stdout, stderr) =>
    resolve({ error, stdout, stderr }),
  );
  return promise;
};

/** The one folder a trial uses and deletes: `trial`, in a folder that is itself directly in NIGHTS. */
const folderIn = (night: string): string => {
  const parent = NodeFS.realpathSync(night);
  if (NodePath.dirname(parent) !== NodeFS.realpathSync(NIGHTS))
    throw new Error(`${night} is not in ${NIGHTS}`);
  return NodePath.join(parent, "trial");
};
/** When a process began, as the first line of `START` writes it; nothing where there is none. */
export const beganAt = (pid: number): string =>
  NodeChildProcess.spawnSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
    env: { LC_ALL: "C", TZ: "UTC" },
  }).stdout.trim();
/** Ends the server of a trial, an earlier one's that was killed too, and only then deletes its folder. */
const clear = async (folder: string): Promise<void> => {
  const file = NodePath.join(folder, "pid");
  const noted = NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8").trim() : null;
  const [, digits, began] = /^([1-9]\d*) (.+)$/.exec(noted ?? "") ?? [];
  // A server may run there all the same.
  if (noted !== null && began === undefined) throw new Error(`${file} names no process`);
  const pid = Number(digits);
  // By now the number alone may be another process's.
  const runs = (): boolean => began !== undefined && beganAt(pid) === began;
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    try {
      if (runs()) process.kill(pid, signal);
    } catch (error) {
      // ESRCH: it ended by itself since the look.
      if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
    }
    for (let n = 0; n < 100 && runs(); n++) await NodeTimersPromises.setTimeout(100);
  }
  if (runs()) throw new Error(`the server of the trial (${pid}) does not end`);
  NodeFS.rmSync(folder, { recursive: true, force: true });
};
/** Makes this the only trial, until its process is gone, however that ends: the lock is SQLite's. */
export const lockNights = (): NodeSqlite.DatabaseSync => {
  const file = NodePath.join(NIGHTS, "trial.lock");
  const lock = new NodeSqlite.DatabaseSync(file);
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    throw new Error(`another trial holds ${file}: ${messageOf(error)}`, { cause: error });
  }
  return lock;
};
/** Clears what killed trials left, in whichever night; only for who holds the lock. */
export const clearNights = async (): Promise<void> => {
  for (const entry of NodeFS.readdirSync(NIGHTS, { withFileTypes: true }))
    if (entry.isDirectory()) await clear(folderIn(NodePath.join(NIGHTS, entry.name)));
};

/** Where the owner's files are: the home, what programs put aside, other disks. */
const CLOSED = [HOME, "/private/tmp", "/private/var/folders", "/private/var/tmp", "/Volumes"];
const PLACES = CLOSED.map((path) => `(subpath ${JSON.stringify(path)})`).join(" ");
/** What the build may do: the last rule that fits counts. trial-probe.ts tries all but the last two. */
const profileOf = (box: string, port: number, program: string): string => `(version 1)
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
(allow file-write* (subpath ${JSON.stringify(box)}) (literal "/dev/null") (literal "/dev/dtracehelper"))
; Whole places, as a list of what is private would miss the next one. Names and sizes in them stay seen.
(deny file-read* ${PLACES})
(allow file-read-metadata ${PLACES})
; What is typed into another program's terminal.
(deny file-read* (regex #"^/dev/(ptmx|tty)"))
(allow file-read* (subpath ${JSON.stringify(box)}) (literal ${JSON.stringify(program)}))
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.coreservices.launchservicesd") (global-name-regex #"^com\\.apple\\.lsd\\."))
(deny appleevent-send)
`;
/** Writes the profile, beside the box, and gives the start of a command that runs `program` in it. */
const sandboxed = (box: string, port: number, program: string): Command => {
  const profile = `${box}.sb`;
  NodeFS.writeFileSync(profile, profileOf(box, port, program));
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
const selfTest = async (box: string, port: number): Promise<string[]> => {
  const live: { port: number; pid: number } = JSON.parse(
    NodeFS.readFileSync(NodePath.join(USERDATA, "server-runtime.json"), "utf8"),
  );
  // Looked up out here: inside, the name alone would be refused, and nothing said of the way out.
  const { address } = await NodeDnsPromises.lookup("github.com", 4);
  // Copied in, as the sandbox may read nothing of the clone's.
  const probe = NodePath.join(box, "trial-probe.ts");
  NodeFS.copyFileSync(new URL("./trial-probe.ts", import.meta.url), probe);
  const paths = [...CLOSED, ...SECRETS.map((path) => NodePath.join(HOME, path))];
  const opened = paths.filter((path) => NodeFS.existsSync(path));
  const args = [probe, box, port, live.port, live.pid, address, ...opened].map(String);
  const run = async (command: Command): Promise<Record<string, string>> => {
    const env = { NODE_NO_WARNINGS: "1" };
    const options = { cwd: box, env, timeout: 60_000 };
    const { stdout, stderr } = await output([...command, ...args], options);
    try {
      return JSON.parse(stdout);
    } catch {
      throw new Error(`the self-test did not run: ${stderr.trim()}`);
    }
  };
  const outside = await run([process.execPath]);
  const inside = await run(sandboxed(box, port, process.execPath));
  return Object.entries(outside).flatMap(([what, result]) => {
    if (result !== "works") return [`${what} does not work outside it either (${result})`];
    const got = inside[what] ?? "not tried";
    if (what.startsWith("its own ")) return got === "works" ? [] : [`${what} is refused (${got})`];
    // Only a name that is not looked up is refused in other words.
    const refusal = what === "the internet by name" ? "ENOTFOUND" : "EPERM";
    return got === refusal ? [] : [`${what} is not refused (${got})`];
  });
};

interface Thread {
  readonly id: string;
  readonly project: string;
  /** In the list that T3 shows. */
  readonly listed: boolean;
  /** Every one, also those that T3 hides. */
  readonly messages: number;
  /**
   * T3 shows something that was said to it: it hides what is of a run that was taken back or never began.
   * A reply alone may be one that it withdrew, and hides too.
   */
  readonly hasMessages: boolean;
  /** Its last run was open or did not succeed: slow to show, with a good build too. */
  readonly slow: boolean;
}
const KEPT = "FROM orchestration_v2_projection_threads AS thread WHERE deleted_at IS NULL";
const ITEMS = "FROM orchestration_v2_projection_turn_items AS item";
const ITS = "item.thread_id = thread.thread_id AND item.type";
/** Each thread with its number of messages: as the copy was made, and as the build left it. */
const COUNTED = `SELECT thread_id AS id, (SELECT count(*) ${ITEMS}
  WHERE ${ITS} IN ('user_message', 'assistant_message')) AS messages`;
/** Every thread, newest first. `listed` is isListedThreadLineage (packages/contracts/src/orchestrationV2.ts). */
const THREADS = `${COUNTED}, project_id AS project,
    archived_at IS NULL
      AND json_extract(payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
      AND json_extract(payload_json, '$.lineage.sideChat') IS NOT 1
      AND json_extract(payload_json, '$.lineage.workflowStep') IS NOT 1 AS listed,
    EXISTS (SELECT 1 ${ITEMS}
      LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
      WHERE ${ITS} = 'user_message'
        AND (run.status IS NULL OR run.status NOT IN ('rolled_back', 'queued', 'cancelled'))) AS hasMessages,
    (SELECT status FROM orchestration_v2_projection_runs AS run
      WHERE run.thread_id = thread.thread_id ORDER BY ordinal DESC LIMIT 1) <> 'completed' AS slow
  ${KEPT} ORDER BY updated_at DESC`;
/** Copies the running T3's database, and gives the threads in it. */
const copyDatabase = (to: string): Thread[] => {
  const from = NodePath.join(USERDATA, "statev2.sqlite");
  const live = new NodeSqlite.DatabaseSync(from, { readOnly: true, timeout: 5000 });
  // Clones, in no time and no room. Inside one read the two stay a pair: official.sh's `check` says why,
  // and looks through the whole database before an install. That is minutes of reading, not done here too.
  live.exec("BEGIN; SELECT count(*) FROM sqlite_master");
  for (const end of ["", "-wal"])
    NodeChildProcess.execFileSync("/bin/cp", ["-c", `${from}${end}`, `${to}${end}`]);
  // Still in that read. One made while the two were cloned differs too, and then a second try is right.
  const expected = Number(live.prepare(`SELECT count(*) AS n ${KEPT}`).get()?.["n"]);
  live.close();
  const copy = new NodeSqlite.DatabaseSync(to);
  const threads = copy
    .prepare(THREADS)
    .all()
    .map((row) => ({
      id: String(row["id"]),
      project: String(row["project"]),
      listed: row["listed"] === 1,
      messages: Number(row["messages"]),
      hasMessages: row["hasMessages"] === 1,
      slow: row["slow"] === 1,
    }));
  copy.close();
  if (threads.length !== expected)
    throw new Error(`the copy has ${threads.length} threads and the database ${expected}`);
  if (!threads.some(({ listed, hasMessages }) => listed && hasMessages))
    throw new Error("the database lists no thread with a message, so none can be missed");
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
const START = `echo "$$ $(LC_ALL=C TZ=UTC /bin/ps -o lstart= -p $$)" >"$0-" && mv "$0-" "$0" && exec "$@"`;
/** How long that may take: nothing of the build runs yet. */
const NOTED_MS = 30_000;
/** How long the first answer may take: the migrations come before it. */
const ANSWER_MS = 600_000;
/** How long a list and one thread may take; 2 to 7 s and 1 to 3 s here under a load of 30. */
const LIST_MS = 120_000;
const SHOW_MS = 30_000;
/** The free room that a trial starts with, in bytes: a migration may write each page of 3.4 GB anew. */
const ROOM = 6e9;

/** The version of the T3 that answers. Any error means "not yet": it listens only once it has migrated. */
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
/** What a build that passed is told by; one that did not throws `failed`. */
const trial = async (archive: string, version: string, folder: string): Promise<string> => {
  const { bavail, bsize } = NodeFS.statfsSync(NIGHTS);
  if (bavail * bsize < ROOM) throw new Error(`less than ${ROOM / 1e9} GB free`);
  // What the build may write. Its profile and its pid lie beside it.
  const box = NodePath.join(folder, "box");
  NodeFS.mkdirSync(box, { recursive: true });
  // Node looks for this file upwards, and fails at one it may not read: a stray one in the home.
  NodeFS.writeFileSync(NodePath.join(box, "package.json"), "{}");
  const port = await freePort();
  const broken = await selfTest(box, port);
  if (broken.length > 0) throw new Error(`the sandbox does not hold: ${broken.join("; ")}`);

  const [home, runtime] = [NodePath.join(box, "home"), NodePath.join(box, "runtime")];
  const [tmp, t3Home] = [NodePath.join(box, "tmp"), NodePath.join(box, "t3")];
  const userdata = NodePath.join(t3Home, "userdata");
  for (const path of [home, runtime, tmp, userdata]) NodeFS.mkdirSync(path, { recursive: true });
  const unpack = ["-xzf", archive, "-C", runtime, "--strip-components=1"];
  NodeChildProcess.execFileSync("/usr/bin/tar", unpack);
  const database = NodePath.join(userdata, "statev2.sqlite");
  const threads = copyDatabase(database);
  // Keeps it from the runs that a restart goes on with, and from nothing else: queues, phones and linked
  // machines are in the copy as they were. What stops all of them is the sandbox alone.
  const settings = { continueThreadsAfterServerUpdate: false };
  NodeFS.writeFileSync(NodePath.join(userdata, "settings.json"), JSON.stringify(settings));

  const t3 = sandboxed(box, port, NodePath.join(runtime, "t3"));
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
  // Anew, and never through a link: it can hold the owner's words.
  const logFile = NodePath.join(NodePath.dirname(folder), "trial.log");
  NodeFS.rmSync(logFile, { force: true });
  const log = NodeFS.openSync(logFile, "wx");
  const serve = ["serve", "--host", "127.0.0.1", "--port", String(port)];
  const pid = NodePath.join(folder, "pid");
  const server = NodeChildProcess.spawn("/bin/sh", ["-c", START, pid, ...t3, ...serve], {
    ...options,
    stdio: ["ignore", log, log],
  });
  // Should it ever outlive its end, this script must still say so.
  server.unref();
  const began = performance.now();
  const ended = (): boolean => server.exitCode !== null || server.signalCode !== null;
  // No signal ends this wait: `clear` takes a server that is not noted yet for none.
  while (!NodeFS.existsSync(pid) && !ended() && performance.now() - began < NOTED_MS)
    await NodeTimersPromises.setTimeout(20);
  const secondsSince = (): number => Math.round((performance.now() - began) / 1000);
  if (!NodeFS.existsSync(pid)) {
    server.kill("SIGKILL");
    // The shell's own words, as the build has said nothing yet.
    const said = NodeFS.readFileSync(logFile, "utf8").trim();
    throw new Error(`the server did not start in ${secondsSince()} s: ${said}`);
  }
  let answer: string | undefined;
  while (answer === undefined && !ended() && performance.now() - began < ANSWER_MS) {
    await NodeTimersPromises.setTimeout(500, undefined, { signal: stop.signal });
    answer = await versionAt(port);
  }
  const seconds = secondsSince();
  if (answer === undefined)
    throw failed(`it ${ended() ? "ended" : "did not answer"} in ${seconds} s`);
  if (answer !== version) throw failed(`it answers as ${answer}`);
  // The sandbox lets it listen at each address of the Mac, and then others in the network read the copy.
  const own = Object.values(NodeOS.networkInterfaces()).flatMap((some) => some ?? []);
  for (const { address, family, internal } of own) {
    if (internal || family !== "IPv4") continue;
    const request = fetch(`http://${address}:${port}/`, { signal: AbortSignal.timeout(5000) });
    const [{ status }] = await Promise.allSettled([request]);
    if (status === "fulfilled") throw new Error(`the copy can be reached at ${address}`);
  }

  /** What `read` takes from an answer of the build's own command; null where that came too late. */
  const ask = async <Json, T>(
    problem: string,
    timeout: number,
    args: ReadonlyArray<string>,
    read: (json: Json) => T,
  ): Promise<T | null> => {
    const command = [...t3, "thread", ...args, "--json"] as const;
    const { error, stdout, stderr } = await output(command, { ...options, timeout });
    if (error?.killed === true) return null;
    if (error !== null) throw failed(`${problem}: ${stderr.trim() || error.message}`);
    try {
      return read(JSON.parse(stdout));
    } catch (unread) {
      throw failed(`${problem}: ${messageOf(unread)}`);
    }
  };
  const shown = threads.filter(({ listed }) => listed);
  const seen = new Set<string>();
  for (const project of new Set(shown.map((thread) => thread.project))) {
    const problem = `it does not list the project ${project}`;
    const ids = await ask(
      problem,
      LIST_MS,
      ["list", "--project", project],
      (rows: ReadonlyArray<{ threadId: string }>) => rows.map(({ threadId }) => threadId),
    );
    if (ids === null) throw failed(`${problem} in ${LIST_MS / 1000} s`);
    for (const id of ids) seen.add(id);
  }
  const eachOf = (all: ReadonlyArray<Thread>, does: string, holds: (thread: Thread) => boolean) => {
    const missing = all.flatMap((thread) => (holds(thread) ? [] : [thread.id]));
    if (missing.length > 0)
      throw failed(
        `it ${does} ${missing.length} of ${all.length} threads: ${missing.slice(0, 5).join(", ")}`,
      );
  };
  eachOf(shown, "does not list", ({ id }) => seen.has(id));
  // After a run that did not succeed, `show` reads all of a thread for the reason, minutes for a long one.
  // Here each run that is queued or was open fails, as it cannot start. Such a thread is passed over.
  const talks = shown.filter(({ hasMessages }) => hasMessages).slice(0, 25);
  const enough = Math.min(5, talks.length);
  let opened = 0;
  const late: Thread[] = [];
  for (const thread of talks) {
    const problem = `it does not open the thread ${thread.id}`;
    const count = await ask(
      problem,
      SHOW_MS,
      ["show", thread.id, "--messages", "1"],
      ({ messages }: { messages: ReadonlyArray<unknown> }) => messages.length,
    );
    if (count === null) late.push(thread);
    else if (count === 0) throw failed(`it shows no message of the thread ${thread.id}`);
    else opened += 1;
    if (opened === enough) break;
  }
  if (opened < enough) {
    const problem = `it opens only ${opened} of the newest ${opened + late.length} threads in time`;
    if (opened + late.filter(({ slow }) => slow).length < enough) throw failed(problem);
    throw new Error(`${problem}, and the others would be slow with a good build too`);
  }
  // No command tells of a thread outside the list. A table that is gone tells nothing: that is no trial.
  const after = new NodeSqlite.DatabaseSync(database, { readOnly: true, timeout: 5000 });
  const kept = new Map(
    after
      .prepare(`${COUNTED} ${KEPT}`)
      .all()
      .map((row) => [String(row["id"]), Number(row["messages"])]),
  );
  after.close();
  eachOf(threads, "has lost", ({ id }) => kept.has(id));
  eachOf(threads, "has lost messages of", ({ id, messages }) => (kept.get(id) ?? 0) >= messages);
  const passed =
    late.length === 0 ? "" : `; ${late.length} passed over, not open in ${SHOW_MS / 1000} s`;
  return `${version} answered after ${seconds} s on a copy of the database, kept all ${threads.length} threads, lists the ${shown.length} that T3 shows and opened ${opened} of the newest with their messages${passed}.`;
};

const main = async (): Promise<void> => {
  process.exitCode = 2;
  // A copy of the owner's data, for nobody else.
  process.umask(0o077);
  const [archive = "", night] = process.argv.slice(2);
  const version = /^t3-(.+)-darwin-arm64\.tar\.gz$/.exec(NodePath.basename(archive))?.[1];
  if (version === undefined || night === undefined)
    return fail("usage: trial.ts <t3-<version>-darwin-arm64.tar.gz> <a night's folder>");
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const)
    process.on(signal, () => stop.abort(new Error(`ended by ${signal}`)));
  try {
    const folder = folderIn(night);
    const lock = lockNights();
    await clearNights();
    let line = "";
    try {
      line = await trial(archive, version, folder);
    } catch (error) {
      const reason: unknown = stop.signal.aborted ? stop.signal.reason : error;
      if (reason instanceof Error && reason.cause === FAILED) {
        // Its own words may quote what it could not read, which is the owner's.
        const brief = reason.message.replace(/\n[^]*/, "").slice(0, 300);
        console.error(`${version} failed its trial: ${brief}`);
        process.exitCode = 3;
      } else console.error(`no trial: ${messageOf(reason)}`);
    }
    try {
      await clear(folder);
    } catch (error) {
      // Told whatever was told above: the owner's data may lie there still.
      return console.error(`${folder} is left: ${messageOf(error)}`);
    }
    lock.close();
    if (line === "") return;
    console.log(line);
    process.exitCode = 0;
  } catch (error) {
    console.error(`no trial: ${messageOf(error)}`);
  }
};

// Not `=== true`: a Node without it would do nothing and end with 0.
if (import.meta.main !== false) await main();
