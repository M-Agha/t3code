// oxlint-disable effecttsgo/node-builtin-import -- The script is run on a made-up home, as a night runs it.
// Fork-only. trial.ts end to end: a real sandbox around a stand-in for the server, one program as the
// real one is, whose faults the database names. Needs the internet, which the sandbox must refuse.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const VERSION = "0.1.19-fork.1";
const STAND_IN = `
const { DatabaseSync } = require("node:sqlite");
const http = require("node:http");
const { env, argv } = process;
const [command, verb, id] = argv.slice(2);
const at = "http://127.0.0.1:" + env.T3CODE_PORT;
if (command === "serve") {
  const db = new DatabaseSync(env.T3CODE_HOME + "/userdata/statev2.sqlite");
  const { fault } = db.prepare("SELECT fault FROM faults").get();
  // As the real one looks for its own code: node reads the nearest package.json for it.
  try { require("node:module").createRequire(process.execPath).resolve("t3"); }
  catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; }
  const settings = require("node:fs").readFileSync(env.T3CODE_HOME + "/userdata/settings.json", "utf8");
  console.log(JSON.stringify({ pid: process.pid, args: argv.slice(3), env, settings: JSON.parse(settings) }));
  db.exec("CREATE TABLE migrated (x)");
  if (fault === "loses") db.exec("DELETE FROM orchestration_v2_projection_threads WHERE thread_id = 'old'");
  if (fault === "stays") process.on("SIGTERM", () => {});
  if (fault === "ends") process.exit(1);
  if (fault === "mute") setInterval(() => {}, 1000);
  else http.createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, at);
    const [project, id] = [searchParams.get("project"), searchParams.get("id")];
    if (pathname === "/show" && (id === "slow" || fault === "slow")) return;
    if (fault === "hides" && project === "p1") response.statusCode = 500;
    response.end(JSON.stringify(pathname === "/list"
      ? db.prepare("SELECT thread_id AS threadId FROM orchestration_v2_projection_threads WHERE project_id = ?").all(project)
      : pathname === "/show" ? { opens: fault !== "shut" || id !== "new", text: "x".repeat(fault === "floods" ? 5000 : 0) }
      : { serverVersion: "${VERSION}" }));
  }).listen(env.T3CODE_PORT, "127.0.0.1");
} else {
  const query = verb === "list" ? "/list?project=" + argv[5] : "/show?id=" + id;
  fetch(at + query).then((response) => {
    if (!response.ok) throw new Error("no such list");
    return response.json();
  }).then((body) => {
    if (body.opens === false) throw new Error("no such thread");
    console.log(JSON.stringify(body));
  }).catch((error) => { console.error(error.message); process.exit(1); });
}`;

const TABLES = `
PRAGMA journal_mode = wal;
CREATE TABLE faults (fault);
CREATE TABLE orchestration_v2_projection_threads (thread_id, project_id, updated_at, deleted_at, archived_at, payload_json);
`;
type Fault = "none" | "loses" | "stays" | "ends" | "mute" | "hides" | "shut" | "slow" | "floods";

// macOS only, as the sandbox is.
describe.skipIf(HostProcess.Platform.defaultValue() !== "darwin")("the trial of a build", () => {
  let root = "";
  let archive = "";
  const live = NodeNet.createServer((socket) => socket.end());
  beforeAll(async () => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-trial-")));
    const build = NodePath.join(root, `t3-${VERSION}-darwin-arm64`);
    NodeFS.mkdirSync(build);
    NodeFS.writeFileSync(NodePath.join(root, "t3.js"), STAND_IN);
    const output = NodePath.join(build, "t3");
    const config = { main: "t3.js", output, disableExperimentalSEAWarning: true };
    NodeFS.writeFileSync(NodePath.join(root, "sea.json"), JSON.stringify(config));
    const run = (command: string, ...args: string[]) =>
      NodeChildProcess.execFileSync(command, args, { cwd: root, stdio: "pipe" });
    run(process.execPath, "--build-sea", "sea.json");
    run("codesign", "--force", "--sign", "-", output);
    archive = `${build}.tar.gz`;
    // Not compressed, which tar finds out by itself: half a minute less for all the cases.
    run("tar", "-cf", archive, NodePath.basename(build));
    await new Promise<void>((resolve) => live.listen(0, "127.0.0.1", resolve));
  });
  afterAll(() => {
    live.close();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  /** A home with a T3 that runs and two threads in its list, the newer one in the log alone. */
  const homeWith = (fault: Fault) => {
    const home = NodeFS.mkdtempSync(NodePath.join(root, "home-"));
    const night = NodePath.join(home, ".t3/fork-night/2026-12-31");
    const userdata = NodePath.join(home, ".t3/userdata");
    for (const path of [night, userdata]) NodeFS.mkdirSync(path, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(home, ".secrets.env"), "KEY=1");
    NodeFS.writeFileSync(NodePath.join(home, "package.json"), "{}");
    const runtime = NodePath.join(userdata, "server-runtime.json");
    const address = live.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    NodeFS.writeFileSync(runtime, JSON.stringify({ port: address.port, pid: process.pid }));
    const file = NodePath.join(userdata, "statev2.sqlite");
    const db = new NodeSqlite.DatabaseSync(file);
    db.exec(TABLES);
    const thread = db.prepare(
      "INSERT INTO orchestration_v2_projection_threads VALUES (?, ?, ?, ?, ?, ?)",
    );
    const add = (id: string, at: string, lineage = {}, gone: "deleted" | "archived" | "" = "") =>
      thread.run(
        id,
        id === "old" ? "p1" : "p2",
        at,
        gone === "deleted" ? at : null,
        gone === "archived" ? at : null,
        JSON.stringify({ lineage }),
      );
    db.prepare("INSERT INTO faults VALUES (?)").run(fault);
    add("old", "2026-12-01");
    db.exec("PRAGMA wal_checkpoint(truncate)");
    add("new", "2026-12-02");
    return { home, night, runtime, file, db, add };
  };
  type Home = ReturnType<typeof homeWith>;

  /** The script, or a copy of it with one thing changed. */
  const scriptWith = (good = "", bad = ""): string => {
    const here = NodeURL.fileURLToPath(new URL("./trial.ts", import.meta.url));
    if (good === "") return here;
    const source = NodeFS.readFileSync(here, "utf8");
    expect(source.split(good)).toHaveLength(2);
    const folder = NodeFS.mkdtempSync(NodePath.join(root, "script-"));
    for (const name of ["trial-probe.ts", "git.ts"])
      NodeFS.copyFileSync(NodePath.join(import.meta.dirname, name), NodePath.join(folder, name));
    NodeFS.writeFileSync(
      NodePath.join(folder, "trial.ts"),
      source.replace(good, () => bad),
    );
    return NodePath.join(folder, "trial.ts");
  };
  const start = ({ home, night }: Home, script = scriptWith(), build = archive, folder = night) =>
    NodeChildProcess.spawn(process.execPath, [script, build, folder], {
      env: { PATH: process.env["PATH"], HOME: home, NODE_NO_WARNINGS: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
  // Never waited for in one breath: the live T3 answers from this very process.
  const outcome = async (child: ReturnType<typeof start>) => {
    let [out, err] = ["", ""];
    child.stdout.on("data", (data) => (out += String(data)));
    child.stderr.on("data", (data) => (err += String(data)));
    const status = await new Promise((resolve) => child.once("close", resolve));
    return { status, out, err };
  };
  const run = (...args: Parameters<typeof start>) => outcome(start(...args));
  const logOf = ({ night }: Home) => {
    const text = NodeFS.readFileSync(NodePath.join(night, "trial.log"), "utf8");
    const log: { pid: number; args: string[]; env: Record<string, string>; settings: unknown } =
      JSON.parse(text.split("\n")[0] ?? "");
    return log;
  };
  const alive = (pid: number): boolean => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };

  it("passes a build that lists and opens every thread, and leaves nothing but its log", async () => {
    const home = homeWith("none");
    home.add("child", "2026-12-03", { relationshipToParent: "subagent" });
    home.add("aside", "2026-12-03", { sideChat: true });
    home.add("step", "2026-12-03", { workflowStep: true });
    home.add("deleted", "2026-12-03", {}, "deleted");
    home.add("archived", "2026-12-03", {}, "archived");
    const { status, out, err } = await run(home);
    expect(err).toBe("");
    expect(out).toMatch(
      /^0\.1\.19-fork\.1 answered after \d+ s on a copy of the database, lists all 2 threads and opened 2 of the newest\.\n$/,
    );
    expect(status).toBe(0);
    expect(NodeFS.readdirSync(home.night)).toEqual(["trial.log"]);
    const { pid, args, env, settings } = logOf(home);
    expect(alive(pid)).toBe(false);
    const folder = NodePath.join(home.night, "trial");
    expect(env).toMatchObject({
      HOME: `${folder}/home`,
      TMPDIR: `${folder}/tmp`,
      T3CODE_HOME: `${folder}/t3`,
      T3CODE_PORT: args[3],
    });
    expect(settings).toEqual({ continueThreadsAfterServerUpdate: false });
    expect(home.db.prepare("SELECT name FROM sqlite_master WHERE name = 'migrated'").all()).toEqual(
      [],
    );
  });

  it.each([
    ["ends", /^0\.1\.19-fork\.1 failed its trial: it ended in \d s\n$/],
    ["loses", /failed its trial: it does not list 1 of 2 threads: old\n$/],
    ["hides", /failed its trial: it does not list the project p1: no such list\n$/],
    ["shut", /failed its trial: it does not open the thread new: no such thread\n$/],
  ] as const)("refuses a build that %s", async (fault, problem) => {
    const home = homeWith(fault);
    // So that one which waits for a server that ended is seen by its seconds.
    const hasty = scriptWith("ANSWER_MS = 600_000", "ANSWER_MS = 15_000");
    const { status, out, err } = await run(home, hasty);
    expect(err).toMatch(problem);
    expect([status, out]).toEqual([1, ""]);
    expect(NodeFS.readdirSync(home.night)).toEqual(["trial.log"]);
    expect(alive(logOf(home).pid)).toBe(false);
  });

  it("passes over a thread that takes too long to open, but not over all of them", async () => {
    const hasty = scriptWith("SHOW_MS = 30_000", "SHOW_MS = 5000");
    const one = homeWith("none");
    one.add("slow", "2026-12-09");
    for (const id of ["a", "b", "c", "d"]) one.add(id, "2026-12-03");
    const { out, err } = await run(one, hasty);
    expect(err).toBe("");
    expect(out).toContain(
      " lists all 7 threads and opened 5 of the newest; 1 passed over, not open in 5 s.",
    );
    expect(await run(homeWith("slow"), hasty)).toMatchObject({
      status: 1,
      err: expect.stringContaining("it opens only 0 of the newest 2 threads in time\n"),
    });
  });

  it("takes no other failure to open a thread for a slow one", async () => {
    const small = scriptWith("maxBuffer: 256 * 1024 * 1024", "maxBuffer: 1000");
    expect(await run(homeWith("floods"), small)).toEqual({
      status: 1,
      out: "",
      err: `${VERSION} failed its trial: it does not open the thread new: spawnSync /usr/bin/sandbox-exec ENOBUFS\n`,
    });
  });

  it("refuses a build that never answers or is another one", async () => {
    const mute = homeWith("mute");
    const hasty = scriptWith("ANSWER_MS = 600_000", "ANSWER_MS = 1000");
    expect(await run(mute, hasty)).toMatchObject({
      status: 1,
      err: expect.stringMatching(/ failed its trial: it did not answer in \d s\n$/),
    });
    expect(NodeFS.readdirSync(mute.night)).toEqual(["trial.log"]);
    const renamed = NodePath.join(root, "t3-0.1.19-fork.2-darwin-arm64.tar.gz");
    NodeFS.linkSync(archive, renamed);
    expect(await run(homeWith("none"), scriptWith(), renamed)).toEqual({
      status: 1,
      out: "",
      err: `0.1.19-fork.2 failed its trial: it answers as ${VERSION}\n`,
    });
  });

  it.each([
    ["(deny process-exec*)", "starting /bin/sh is not refused (works)"],
    ["(deny network*)", "the internet is not refused (works)"],
    ["(deny signal)", "a signal to the running T3 is not refused (works)"],
    ["(deny file-write*)", "writing beside its folder is not refused (works)"],
    ["(deny file-read* (subpath ${JSON.stringify(HOME)}))", ".secrets.env is not refused (works)"],
    ['(allow network-bind network-inbound (local ip "localhost:${port}"))', "its own port is"],
  ])("makes no trial in a sandbox without %s", async (rule, problem) => {
    const home = homeWith("none");
    const { status, err } = await run(home, scriptWith(rule));
    expect(err).toContain("no trial: the sandbox does not hold: ");
    expect(err).toContain(problem);
    expect(status).toBe(2);
    expect(NodeFS.readdirSync(home.night)).toEqual([]);
  });

  it("makes no trial where it could prove nothing", async () => {
    const quiet = homeWith("none");
    NodeFS.writeFileSync(quiet.runtime, JSON.stringify({ port: 1, pid: process.pid }));
    expect((await run(quiet)).err).toBe(
      "no trial: the sandbox does not hold: the running T3 does not work outside it either (ECONNREFUSED)\n",
    );
    const short = homeWith("none");
    expect(await run(short, scriptWith('["", "-wal"]', '[""]'))).toEqual({
      status: 2,
      out: "",
      err: "no trial: the copy lists 1 threads and the database 2\n",
    });
    expect(NodeFS.readdirSync(short.night)).toEqual([]);
    const empty = homeWith("none");
    empty.db.exec("UPDATE orchestration_v2_projection_threads SET deleted_at = 1");
    expect((await run(empty)).err).toBe(
      "no trial: the database lists no thread, so none can be missed\n",
    );
    const damaged = homeWith("none");
    damaged.db.exec("PRAGMA wal_checkpoint(truncate)");
    // The last of its pages, which holds the threads.
    const { size } = NodeFS.statSync(damaged.file);
    const file = NodeFS.openSync(damaged.file, "r+");
    NodeFS.writeSync(file, Buffer.alloc(4096, 0xff), 0, 4096, size - 4096);
    NodeFS.closeSync(file);
    expect(await run(damaged)).toMatchObject({
      status: 2,
      err: "no trial: database disk image is malformed\n",
    });
    expect(NodeFS.readdirSync(damaged.night)).toEqual([]);
  });

  it("ends the server that a killed trial left, also one that stays", async () => {
    const home = homeWith("stays");
    home.db.exec("UPDATE faults SET fault = 'mute'");
    const log = NodePath.join(home.night, "trial.log");
    const killed = start(home);
    // Asked for, not watched: macOS tells of no write to a file that stays open.
    const logged = () => (NodeFS.existsSync(log) ? NodeFS.readFileSync(log, "utf8") : "");
    await expect.poll(logged, { timeout: 30_000 }).toContain("\n");
    killed.kill("SIGKILL");
    const { pid } = logOf(home);
    expect(alive(pid)).toBe(true);
    home.db.exec("UPDATE faults SET fault = 'stays'");
    expect(await run(home)).toMatchObject({ status: 0, err: "" });
    expect(alive(pid)).toBe(false);
    expect(alive(logOf(home).pid)).toBe(false);
  });

  it("leaves another process of a server's number alone", async () => {
    const home = homeWith("none");
    const folder = NodePath.join(home.night, "trial");
    const other = NodeChildProcess.spawn("/bin/sleep", ["600"]);
    NodeFS.mkdirSync(folder);
    NodeFS.writeFileSync(NodePath.join(folder, "pid"), `${other.pid} Mon Jan  1 00:00:00 2024\n`);
    expect(await run(home, scriptWith("(deny signal)"))).toMatchObject({ status: 2 });
    expect(other.signalCode).toBe(null);
    other.kill();
    expect(NodeFS.existsSync(folder)).toBe(false);
  });

  it("deletes only the folder of a night, and a link in its place as a link", async () => {
    const home = homeWith("none");
    const other = NodePath.join(home.home, "other");
    NodeFS.mkdirSync(NodePath.join(other, "trial"), { recursive: true });
    const out = await run(home, scriptWith(), archive, other);
    expect(out).toEqual({
      status: 2,
      out: "",
      err: `no trial: ${other} is not in ${home.home}/.t3/fork-night\n`,
    });
    expect((await run(home, scriptWith(), archive, NodePath.join(home.night, ".."))).status).toBe(
      2,
    );
    expect(NodeFS.existsSync(NodePath.join(other, "trial"))).toBe(true);
    NodeFS.symlinkSync(other, NodePath.join(home.night, "trial"));
    expect((await run(home, scriptWith("(deny signal)"))).status).toBe(2);
    expect(NodeFS.readdirSync(home.night)).toEqual([]);
    expect(NodeFS.readdirSync(other)).toEqual(["trial"]);
    expect((await run(home, scriptWith(), "t3.tar.gz")).err).toMatch(/^trial: usage: /);
  });
});
