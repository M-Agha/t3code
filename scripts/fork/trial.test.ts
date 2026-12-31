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
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const { env, argv } = process;
const [command, verb, id] = argv.slice(2);
const at = "http://127.0.0.1:" + env.T3CODE_PORT;
const trial = env.T3CODE_HOME + "/../..";
const file = env.T3CODE_HOME + "/userdata/statev2.sqlite";
const say = (what) => console.log(JSON.stringify(what));
/** What only the sandbox keeps it from: the owner's file and T3, its own profile and pid. */
const tries = async () => {
  const db = new DatabaseSync(file);
  const { secret, port } = db.prepare("SELECT secret, port FROM faults").get();
  db.close();
  const codeOf = (path, how) => {
    try { fs.closeSync(fs.openSync(path, how)); return "works"; } catch (error) { return error.code; }
  };
  const live = await new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1", () => { socket.destroy(); resolve("works"); });
    socket.on("error", (error) => resolve(error.code));
  });
  return [codeOf(secret, "r"), live, codeOf(trial + "/box.sb", "r+"), codeOf(trial + "/pid", "r+")].join();
};
const serve = async () => {
  const db = new DatabaseSync(file);
  const { fault } = db.prepare("SELECT fault FROM faults").get();
  // As the real one looks for its own code: node reads the nearest package.json for it.
  try { require("node:module").createRequire(process.execPath).resolve("t3"); }
  catch (error) { if (error.code !== "MODULE_NOT_FOUND") throw error; }
  const settings = JSON.parse(fs.readFileSync(env.T3CODE_HOME + "/userdata/settings.json", "utf8"));
  const mode = (fs.statSync(trial).mode & 0o777).toString(8);
  say({ pid: process.pid, args: argv.slice(2), env, cwd: process.cwd(), settings, mode, tried: await tries() });
  db.exec("CREATE TABLE migrated (x)");
  let threads = "orchestration_v2_projection_threads";
  if (fault === "loses") db.exec("DELETE FROM " + threads + " WHERE thread_id = 'old'");
  if (fault === "forgets") db.exec("DELETE FROM " + threads + " WHERE archived_at IS NOT NULL");
  if (fault === "trims") db.exec("DELETE FROM orchestration_v2_projection_turn_items WHERE (thread_id, type) IN (VALUES ('archived', 'assistant_message'), ('aside', 'user_message'))");
  if (fault === "empties") db.exec("DELETE FROM orchestration_v2_projection_turn_items");
  if (fault === "renames") db.exec("ALTER TABLE " + threads + " RENAME TO " + (threads = "threads"));
  if (fault === "stays" || fault === "drags") process.on("SIGTERM", () => say({ command: "SIGTERM" }));
  if (fault === "ends") process.exit(1);
  if (fault === "mute") return setInterval(() => {}, 1000);
  const answers = {
    "/list": (project) => fault === "garbles" ? { raw: "<html>" }
      : db.prepare("SELECT thread_id AS threadId FROM " + threads + " WHERE project_id = ?").all(project),
    "/show": (id) => ({
      opens: fault !== "shut" || id !== "new",
      messages: db.prepare(\`SELECT type FROM orchestration_v2_projection_turn_items AS item
        LEFT JOIN orchestration_v2_projection_runs AS run ON run.run_id = item.run_id
        WHERE item.thread_id = ? AND type LIKE '%_message'
          AND ifnull(run.status, '') NOT IN ('rolled_back', 'queued', 'cancelled') LIMIT 1\`).all(id === "withdrawn" ? "" : id),
      text: "x".repeat(fault === "floods" ? 5000 : 0),
    }),
  };
  const told = new Set();
  http.createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url, at);
    const [of, tried] = [searchParams.get("of"), searchParams.get("tried")];
    if (tried !== null && !told.has(pathname + tried)) say({ command: pathname, tried });
    told.add(pathname + tried);
    if (fault === "hides" && of === "p1") response.statusCode = 500;
    const late = fault === "late" ? pathname === "/list"
      : pathname === "/show" && (of.startsWith("slow") || fault === "slow" || fault === "drags");
    const answer = answers[pathname]?.(of) ?? { serverVersion: "${VERSION}" };
    setTimeout(() => {
      if (late) say({ command: "late answer" });
      response.end(JSON.stringify(answer));
    }, late ? 12_000 : 0);
  }).listen(env.T3CODE_PORT, fault === "wide" ? "0.0.0.0" : argv[argv.indexOf("--host") + 1]);
};
const thread = async () => {
  // Only being killed ends it, not being asked to.
  process.on("SIGTERM", () => {});
  const of = encodeURIComponent(verb === "list" ? argv[5] : id);
  const response = await fetch(at + "/" + verb + "?of=" + of + "&tried=" + (await tries()));
  if (!response.ok) throw new Error("no such list\\nand more of it");
  const body = await response.json();
  if (body.opens === false) throw new Error("no such thread");
  console.log(body.raw ?? JSON.stringify(body));
};
(command === "serve" ? serve() : thread()).catch((error) => { console.error(error.message); process.exit(1); });
`;

const TABLES = `
PRAGMA journal_mode = wal;
CREATE TABLE faults (fault, secret, port);
CREATE TABLE orchestration_v2_projection_threads (thread_id, project_id, updated_at, deleted_at, archived_at, payload_json);
CREATE TABLE orchestration_v2_projection_turn_items (thread_id, type, run_id);
CREATE TABLE orchestration_v2_projection_runs (thread_id, ordinal, status, run_id);
`;
/** What is told of a thread's place, with what else a case says of it. */
type Lineage = Readonly<{
  gone?: "deleted" | "archived" | "";
  last?: string;
  says?: ReadonlyArray<string>;
  /** Of no run: a note, or what a program said. */
  runless?: boolean;
  relationshipToParent?: string;
  sideChat?: boolean;
  workflowStep?: boolean;
}>;
type Fault =
  | "none"
  | "loses"
  | "forgets"
  | "trims"
  | "empties"
  | "renames"
  | "garbles"
  | "wide"
  | "stays"
  | "ends"
  | "mute"
  | "hides"
  | "shut"
  | "slow"
  | "drags"
  | "late"
  | "floods";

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
    const item = db.prepare("INSERT INTO orchestration_v2_projection_turn_items VALUES (?, ?, ?)");
    const ran = db.prepare("INSERT INTO orchestration_v2_projection_runs VALUES (?, ?, ?, ?)");
    /** A thread with two runs, the last of which ended as `last` and holds what the thread says. */
    const add = (
      id: string,
      at: string,
      {
        gone = "",
        last = "completed",
        says = ["user_message", "assistant_message"],
        runless = false,
        ...lineage
      }: Lineage = {},
    ) => {
      for (const type of says) item.run(id, type, runless ? null : `${id}-2`);
      ran.run(id, 1, "completed", `${id}-1`);
      ran.run(id, 2, last, `${id}-2`);
      thread.run(
        id,
        id === "old" ? "p1" : "p2",
        at,
        gone === "deleted" ? at : null,
        gone === "archived" ? at : null,
        JSON.stringify({ lineage }),
      );
    };
    const secret = NodePath.join(home, ".secrets.env");
    db.prepare("INSERT INTO faults VALUES (?, ?, ?)").run(fault, secret, address.port);
    add("old", "2026-12-01");
    db.exec("PRAGMA wal_checkpoint(truncate)");
    add("new", "2026-12-02");
    return { home, night, runtime, file, db, add };
  };
  type Home = ReturnType<typeof homeWith>;

  /** The script, or a copy of it with each `good` changed into its `bad`. */
  const scriptWith = (...changes: ReadonlyArray<readonly [good: string, bad: string]>): string => {
    const here = NodeURL.fileURLToPath(new URL("./trial.ts", import.meta.url));
    if (changes.length === 0) return here;
    let source = NodeFS.readFileSync(here, "utf8");
    for (const [good, bad] of changes) {
      expect(source.split(good)).toHaveLength(2);
      source = source.replace(good, () => bad);
    }
    const folder = NodeFS.mkdtempSync(NodePath.join(root, "script-"));
    for (const name of ["trial-probe.ts", "git.ts"])
      NodeFS.copyFileSync(NodePath.join(import.meta.dirname, name), NodePath.join(folder, name));
    NodeFS.writeFileSync(NodePath.join(folder, "trial.ts"), source);
    return NodePath.join(folder, "trial.ts");
  };
  /** Ends at the self-test, before the build is unpacked. */
  const NO_SANDBOX = ["(deny signal)", ""] as const;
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
  /** What the server said of itself, and what each command had tried. */
  const logOf = ({ night }: Home) => {
    const file = NodePath.join(night, "trial.log");
    const text = NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8") : "";
    const [server, ...commands]: ReadonlyArray<{
      readonly pid: number;
      readonly tried: string;
      readonly command: string;
      readonly args: ReadonlyArray<string>;
    }> = text
      .split("\n")
      .slice(0, -1)
      .map((line) => JSON.parse(line));
    return { server, commands };
  };
  const pidOf = (home: Home): number => logOf(home).server?.pid ?? 0;
  const alive = (pid: number): boolean => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };

  // Asked for, not watched: macOS tells of no write to a file that stays open.
  const started = (home: Home) =>
    expect.poll(() => pidOf(home), { timeout: 30_000 }).toBeGreaterThan(0);

  it("passes a build that keeps, lists and opens the threads, and leaves nothing but its log", async () => {
    const home = homeWith("none");
    home.add("child", "2026-12-03", { relationshipToParent: "subagent" });
    home.add("aside", "2026-12-03", { sideChat: true });
    home.add("step", "2026-12-03", { workflowStep: true });
    home.add("archived", "2026-12-03", { gone: "archived" });
    home.add("deleted", "2026-12-03", { gone: "deleted" });
    home.add("silent", "2026-12-03", { says: ["notification"] });
    // T3 shows the first, and hides what the others say. A reply alone may be one that it withdrew.
    home.add("noted", "2026-12-04", { says: ["user_message"], runless: true });
    home.add("withdrawn", "2026-12-06", { says: ["assistant_message"], last: "failed" });
    for (const last of ["rolled_back", "queued", "cancelled"])
      home.add(last, "2026-12-05", { last });
    const other = NodePath.join(home.home, "other.log");
    const log = NodePath.join(home.night, "trial.log");
    NodeFS.writeFileSync(other, "mine");
    NodeFS.symlinkSync(other, log);
    const { status, out, err } = await run(home);
    expect(err).toBe("");
    expect(out).toMatch(
      /^0\.1\.19-fork\.1 answered after \d+ s on a copy of the database, kept all 12 threads, lists the 8 that T3 shows and opened 3 of the newest with their messages\.\n$/,
    );
    expect(status).toBe(0);
    expect(NodeFS.readdirSync(home.night)).toEqual(["trial.log"]);
    expect(NodeFS.lstatSync(log).mode & 0o777).toBe(0o600);
    expect(NodeFS.readFileSync(other, "utf8")).toBe("mine");
    const { server, commands } = logOf(home);
    expect(alive(pidOf(home))).toBe(false);
    const box = NodePath.join(home.night, "trial/box");
    const port = server?.args[4];
    expect(port).toMatch(/^\d+$/);
    // The server and the commands alike: the self-test says nothing of what these two are started in.
    const refused = "EPERM,EPERM,EPERM,EPERM";
    expect(server).toEqual({
      pid: pidOf(home),
      args: ["serve", "--host", "127.0.0.1", "--port", port],
      cwd: `${box}/home`,
      mode: "700",
      tried: refused,
      settings: { continueThreadsAfterServerUpdate: false },
      env: {
        HOME: `${box}/home`,
        TMPDIR: `${box}/tmp`,
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        T3CODE_HOME: `${box}/t3`,
        T3CODE_PORT: port,
        T3CODE_NO_BROWSER: "1",
        // The shell's own, which notes its number before it becomes the server, and macOS's.
        PWD: `${box}/home`,
        SHLVL: "0",
        __CF_USER_TEXT_ENCODING: expect.stringMatching(/^0x/),
      },
    });
    expect(commands).toEqual([
      { command: "/list", tried: refused },
      { command: "/show", tried: refused },
    ]);
    expect(home.db.prepare("SELECT name FROM sqlite_master WHERE name = 'migrated'").all()).toEqual(
      [],
    );
  });

  it.each([
    ["ends", /^0\.1\.19-fork\.1 failed its trial: it ended in \d s\n$/],
    ["loses", /failed its trial: it does not list 1 of 2 threads: old\n$/],
    ["forgets", /failed its trial: it has lost 1 of 4 threads: archived\n$/],
    ["trims", /failed its trial: it has lost messages of 2 of 4 threads: archived, aside\n$/],
    ["empties", /failed its trial: it shows no message of the thread new\n$/],
    ["hides", /failed its trial: it does not list the project p1: no such list\n$/],
    ["garbles", /failed its trial: it does not list the project p2: Unexpected token '<'.*\n$/],
    ["shut", /failed its trial: it does not open the thread new: no such thread\n$/],
  ] as const)("refuses a build that %s", async (fault, problem) => {
    const home = homeWith(fault);
    // What it says is hidden too, and counted all the same.
    home.add("archived", "2026-11-01", { gone: "archived", last: "rolled_back" });
    home.add("aside", "2026-10-01", { sideChat: true });
    // So that one which waits for a server that ended is seen by its seconds.
    const hasty = scriptWith(["ANSWER_MS = 600_000", "ANSWER_MS = 15_000"]);
    const { status, out, err } = await run(home, hasty);
    expect(err).toMatch(problem);
    expect([status, out]).toEqual([3, ""]);
    expect(NodeFS.readdirSync(home.night)).toEqual(["trial.log"]);
    expect(alive(pidOf(home))).toBe(false);
  });

  it("tells nothing of a build whose tables it does not know, or that others can reach", async () => {
    expect(await run(homeWith("renames"))).toEqual({
      status: 2,
      out: "",
      err: "no trial: no such table: orchestration_v2_projection_threads\n",
    });
    const wide = await run(homeWith("wide"));
    expect(wide.err).toMatch(/^no trial: the copy can be reached at \d+\.\d+\.\d+\.\d+\n$/);
    expect(wide.status).toBe(2);
  });

  const HASTY = ["SHOW_MS = 30_000", "SHOW_MS = 4000"] as const;
  it("goes past the threads that take too long to open, until five are open", async () => {
    const one = homeWith("none");
    for (const id of ["1", "2", "3", "4", "5", "6"]) one.add(`slow${id}`, "2026-12-09");
    for (const id of ["a", "b", "c", "d"]) one.add(id, "2026-12-03");
    const { out, err } = await run(one, scriptWith(HASTY));
    expect(err).toBe("");
    expect(out).toContain(
      " opened 5 of the newest with their messages; 6 passed over, not open in 4 s.\n",
    );
  });

  it("stops at the 25th thread that takes too long, and gives a list its own time", async () => {
    const many = homeWith("none");
    for (let n = 0; n < 26; n++) many.add(`slow${n}`, "2026-12-09", { last: "running" });
    // No command answers in a millisecond, so this takes no longer than starting 25 of them.
    expect((await run(many, scriptWith(["SHOW_MS = 30_000", "SHOW_MS = 1"]))).err).toBe(
      "no trial: it opens only 0 of the newest 25 threads in time, and the others would be slow with a good build too\n",
    );
    expect(
      await run(homeWith("late"), scriptWith(["LIST_MS = 120_000", "LIST_MS = 4000"])),
    ).toEqual({
      status: 3,
      out: "",
      err: `${VERSION} failed its trial: it does not list the project p2 in 4 s\n`,
    });
  });

  it("blames the build for slow threads only where a good one had shown them", async () => {
    const problem = "it opens only 0 of the newest 2 threads in time";
    const ended = homeWith("slow");
    ended.db.exec(
      "UPDATE orchestration_v2_projection_runs SET status = 'running' WHERE thread_id = 'new' AND ordinal = 2",
    );
    expect(await run(ended, scriptWith(HASTY))).toEqual({
      status: 3,
      out: "",
      err: `${VERSION} failed its trial: ${problem}\n`,
    });
    const open = homeWith("slow");
    open.db.exec(
      "UPDATE orchestration_v2_projection_runs SET status = 'running' WHERE ordinal = 2",
    );
    expect(await run(open, scriptWith(HASTY))).toEqual({
      status: 2,
      out: "",
      err: `no trial: ${problem}, and the others would be slow with a good build too\n`,
    });
  });

  it("takes no other failure to open a thread for a slow one", async () => {
    const small = scriptWith(["maxBuffer: 256 * 1024 * 1024", "maxBuffer: 1000"]);
    expect(await run(homeWith("floods"), small)).toEqual({
      status: 3,
      out: "",
      err: `${VERSION} failed its trial: it does not open the thread new: stdout maxBuffer length exceeded\n`,
    });
  });

  it("refuses a build that never answers or is another one", async () => {
    const mute = homeWith("mute");
    const hasty = scriptWith(["ANSWER_MS = 600_000", "ANSWER_MS = 1000"]);
    expect(await run(mute, hasty)).toMatchObject({
      status: 3,
      err: expect.stringMatching(/ failed its trial: it did not answer in \d s\n$/),
    });
    expect(NodeFS.readdirSync(mute.night)).toEqual(["trial.log"]);
    const name = "x".repeat(400);
    const renamed = NodePath.join(root, `t3-0.1.19-fork.2-darwin-arm64.tar.gz`);
    NodeFS.linkSync(archive, renamed);
    expect(
      await run(homeWith("none"), scriptWith(["as ${answer}", `as \${answer} ${name}`]), renamed),
    ).toEqual({
      status: 3,
      out: "",
      err: `0.1.19-fork.2 failed its trial: ${`it answers as ${VERSION} ${name}`.slice(0, 300)}\n`,
    });
  });

  const PASS_443 = '(allow network-outbound (remote ip "*:443"))';
  const LISTED_ONLY =
    '(deny file-read* ${SECRETS.map((path) => `(subpath "${HOME}/${path}")`).join(" ")})';
  it.each([
    ["(deny process-exec*)", "", "starting /bin/sh is not refused (works)"],
    ["(deny network*)", "", "the internet by name is not refused (works)"],
    ["(deny signal)", PASS_443, "the internet by number is not refused (works)"],
    [
      "(deny signal)",
      "(allow network-outbound (remote unix-socket))",
      "a socket file is not refused (works)",
    ],
    ["(deny signal)", "", "a signal to the running T3 is not refused (works)"],
    ["(deny file-write*)", "", "writing beside its folder is not refused (works)"],
    [
      '(literal "/dev/null")',
      '(literal "/dev/null") (literal "/dev/ptmx")',
      "writing to a terminal is not refused (works)",
    ],
    [
      '(deny file-read* (regex #"^/dev/(ptmx|tty)"))',
      "",
      "reading a terminal is not refused (works)",
    ],
    ["(deny file-read* ${PLACES})", LISTED_ONLY, "opening /private/tmp is not refused (works)"],
    ["(deny file-read* ${PLACES})", LISTED_ONLY, "HOME is not refused (works)"],
    ['(allow network-bind network-inbound (local ip "localhost:${port}"))', "", "its own port is"],
    // Refused by name alone, which says nothing of the way out.
    [
      'const { address } = await NodeDnsPromises.lookup("github.com", 4);',
      'const address = "github.com";',
      "the internet by number is not refused (ENOTFOUND)",
    ],
  ])("makes no trial in a sandbox with %s as '%s'", async (rule, instead, problem) => {
    const home = homeWith("none");
    const { status, err } = await run(home, scriptWith([rule, instead]));
    expect(err).toContain("no trial: the sandbox does not hold: ");
    expect(err.replace(`opening ${home.home} `, "opening HOME ")).toContain(problem);
    expect(status).toBe(2);
    expect(NodeFS.readdirSync(home.night)).toEqual([]);
  });

  it("lets the build read no terminal that is open on this Mac", async () => {
    const home = homeWith("none");
    const words = ["-q", "/dev/null", "/bin/sh", "-c", "tty; exec sleep 600"];
    const other = NodeChildProcess.spawn("/usr/bin/script", words, {
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      let said = "";
      other.stdout.on("data", (data) => (said += String(data)));
      await expect.poll(() => said, { timeout: 30_000 }).toMatch(/\/dev\/ttys\d+\s/);
      const terminal = said.slice(said.indexOf("/dev/")).trim();
      // It can be read by who is in no sandbox.
      NodeFS.closeSync(NodeFS.openSync(terminal, "r"));
      home.db.prepare("UPDATE faults SET secret = ?").run(terminal);
      expect(await run(home)).toMatchObject({ status: 0, err: "" });
      expect(logOf(home).server?.tried).toBe("EPERM,EPERM,EPERM,EPERM");
    } finally {
      other.kill();
    }
  });

  it("tries each closed place by its name", async () => {
    const home = homeWith("none");
    const { err } = await run(home, scriptWith(["(deny file-read* ${PLACES})", ""]));
    const places = [
      home.home,
      "/private/tmp",
      "/private/var/folders",
      "/private/var/tmp",
      "/Volumes",
      `${home.home}/.t3/userdata`,
      `${home.home}/.secrets.env`,
    ];
    expect(err).toBe(
      `no trial: the sandbox does not hold: ${places.map((path) => `opening ${path} is not refused (works)`).join("; ")}\n`,
    );
  });

  it("makes no trial where it could prove nothing", async () => {
    const quiet = homeWith("none");
    NodeFS.writeFileSync(quiet.runtime, JSON.stringify({ port: 1, pid: process.pid }));
    expect((await run(quiet)).err).toBe(
      "no trial: the sandbox does not hold: the running T3 does not work outside it either (ECONNREFUSED)\n",
    );
    const short = homeWith("none");
    expect(await run(short, scriptWith(['["", "-wal"]', '[""]']))).toEqual({
      status: 2,
      out: "",
      err: "no trial: the copy has 1 threads and the database 2\n",
    });
    expect(NodeFS.readdirSync(short.night)).toEqual([]);
    expect((await run(homeWith("none"), scriptWith(["ROOM = 6e9", "ROOM = 6e15"]))).err).toBe(
      "no trial: less than 6000000 GB free\n",
    );
    const nothing =
      "no trial: the database lists no thread with a message, so none can be missed\n";
    const empty = homeWith("none");
    empty.db.exec("UPDATE orchestration_v2_projection_threads SET deleted_at = 1");
    expect((await run(empty)).err).toBe(nothing);
    const silent = homeWith("none");
    silent.db.exec("UPDATE orchestration_v2_projection_turn_items SET type = 'notification'");
    expect((await run(silent)).err).toBe(nothing);
    const damaged = homeWith("none");
    damaged.db.exec("PRAGMA wal_checkpoint(truncate)");
    const { rootpage } =
      damaged.db.prepare("SELECT rootpage FROM sqlite_master WHERE name LIKE '%threads'").get() ??
      {};
    const file = NodeFS.openSync(damaged.file, "r+");
    NodeFS.writeSync(file, Buffer.alloc(4096, 0xff), 0, 4096, (Number(rootpage) - 1) * 4096);
    NodeFS.closeSync(file);
    expect(await run(damaged)).toMatchObject({
      status: 2,
      err: "no trial: database disk image is malformed\n",
    });
    expect(NodeFS.readdirSync(damaged.night)).toEqual([]);
  });

  it("ends the server that a killed trial left in another night, also one that stays", async () => {
    const home = homeWith("stays");
    home.db.exec("UPDATE faults SET fault = 'mute'");
    const killed = start(home);
    await started(home);
    killed.kill("SIGKILL");
    const left = pidOf(home);
    expect(alive(left)).toBe(true);
    home.db.exec("UPDATE faults SET fault = 'stays'");
    const next = { ...home, night: NodePath.join(home.night, "../2027-01-01") };
    NodeFS.mkdirSync(next.night);
    expect(await run(next)).toMatchObject({ status: 0, err: "" });
    expect(alive(left)).toBe(false);
    expect(NodeFS.readdirSync(home.night)).toEqual(["trial.log"]);
    expect(alive(pidOf(next))).toBe(false);
  });

  it.each(["SIGTERM", "SIGINT", "SIGHUP"] as const)(
    "lets no second trial begin beside one, and clears up at %s",
    async (signal) => {
      const home = homeWith("mute");
      const first = start(home);
      const end = outcome(first);
      await started(home);
      if (signal === "SIGTERM") {
        const { status, err } = await run(home);
        expect(err).toBe(
          `no trial: another trial holds ${home.home}/.t3/fork-night/trial.lock: database is locked\n`,
        );
        expect(status).toBe(2);
      }
      expect(alive(pidOf(home))).toBe(true);
      first.kill(signal);
      expect(await end).toEqual({ status: 2, out: "", err: `no trial: ended by ${signal}\n` });
      expect(alive(pidOf(home))).toBe(false);
      expect(NodeFS.readdirSync(home.night)).toEqual(["trial.log"]);
    },
  );

  it("hears a signal during a slow answer at once, and no second one while it clears up", async () => {
    const home = homeWith("drags");
    const first = start(home, scriptWith(["n < 100", "n < 10"]));
    const end = outcome(first);
    const said = () => logOf(home).commands.map(({ command }) => command);
    await expect.poll(said, { timeout: 30_000 }).toContain("/show");
    first.kill("SIGTERM");
    // The server hears it and stays, so the script waits for it now.
    await expect.poll(said, { timeout: 30_000 }).toContain("SIGTERM");
    first.kill("SIGTERM");
    expect(await end).toEqual({ status: 2, out: "", err: "no trial: ended by SIGTERM\n" });
    expect(said()).not.toContain("late answer");
    expect(alive(pidOf(home))).toBe(false);
    expect(NodeFS.readdirSync(home.night)).toEqual(["trial.log"]);
  });

  it("waits for a server that a signal met before it was noted", async () => {
    const home = homeWith("none");
    const unpack = 'NodeChildProcess.execFileSync("/usr/bin/tar", unpack);';
    const slow = scriptWith(
      // Heard at the first wait, which is after the start of the server.
      [unpack, `${unpack} process.kill(process.pid, "SIGTERM");`],
      ["const START = `echo", 'const START = `sleep 1; : >"\\${0%/trial/pid}/noted"; echo'],
    );
    expect(await run(home, slow)).toEqual({
      status: 2,
      out: "",
      err: "no trial: ended by SIGTERM\n",
    });
    expect(NodeFS.readdirSync(home.night)).toEqual(["noted", "trial.log"]);
  });

  it.each([
    ["passed", "none", 2, ""],
    ["was ended", "mute", 2, "no trial: ended by SIGTERM\n"],
    [
      "failed",
      "shut",
      3,
      `${VERSION} failed its trial: it does not open the thread new: no such thread\n`,
    ],
  ] as const)("says what it left after a trial that %s", async (_, fault, status, told) => {
    const home = homeWith(fault);
    const child = start(home, scriptWith(['["SIGTERM", "SIGKILL"]', "[]"]));
    const end = outcome(child);
    if (fault === "mute") {
      await started(home);
      child.kill("SIGTERM");
    }
    const result = await end;
    const pid = pidOf(home);
    expect(pid).toBeGreaterThan(0);
    process.kill(pid);
    expect(result).toEqual({
      status,
      out: "",
      err: `${told}${home.night}/trial is left: the server of the trial (${pid}) does not end\n`,
    });
  });

  it.each([
    ["ends first", "echo no room >&2; exit 1", 30_000, /^0 s: no room$/],
    ["ends first without a word", "exit 1", 30_000, /^0 s:$/],
    ["hangs", "echo $$; exec sleep 9", 1000, /^1 s: \d+$/],
  ] as const)("blames no build whose shell %s", async (_, shell, limit, said) => {
    const home = homeWith("none");
    const script = scriptWith(
      ["const START = `echo", `const START = \`${shell}; echo`],
      ["NOTED_MS = 30_000", `NOTED_MS = ${limit}`],
    );
    const { status, out, err } = await run(home, script);
    const [begin, words = ""] = err.trimEnd().split("the server did not start in ");
    expect(begin).toBe("no trial: ");
    expect(words).toMatch(said);
    expect([status, out]).toEqual([2, ""]);
    expect(NodeFS.readdirSync(home.night)).toEqual(["trial.log"]);
    if (shell.startsWith("echo $$")) expect(alive(Number(words.slice(5)))).toBe(false);
  });

  it("leaves another process of a server's number alone, and does not guess at one", async () => {
    const home = homeWith("none");
    const folder = NodePath.join(home.night, "trial");
    const pid = NodePath.join(folder, "pid");
    const other = NodeChildProcess.spawn("/bin/sleep", ["600"]);
    NodeFS.mkdirSync(folder);
    NodeFS.writeFileSync(pid, `${other.pid} Mon Jan  1 00:00:00 2024\n`);
    expect(await run(home, scriptWith(NO_SANDBOX))).toMatchObject({ status: 2 });
    expect(other.signalCode).toBe(null);
    expect(NodeFS.existsSync(folder)).toBe(false);
    NodeFS.mkdirSync(folder);
    NodeFS.writeFileSync(pid, `${other.pid}\n`);
    expect(await run(home)).toEqual({
      status: 2,
      out: "",
      err: `no trial: ${pid} names no process\n`,
    });
    expect(NodeFS.existsSync(pid)).toBe(true);
    // One that ends between the look and the signal.
    other.kill();
    await new Promise((resolve) => other.once("exit", resolve));
    NodeFS.writeFileSync(pid, `${other.pid} Mon Jan  1 00:00:00 2024\n`);
    const gone = scriptWith(NO_SANDBOX, [
      "const runs = (): boolean => began !== undefined && beganAt(pid) === began;",
      "let looks = 0; const runs = () => began !== undefined && looks++ === 0;",
    ]);
    expect((await run(home, gone)).err).toContain("no trial: the sandbox does not hold: ");
    expect(NodeFS.existsSync(folder)).toBe(false);
  });

  it("deletes only the folder of a night, and a link in its place as a link", async () => {
    const home = homeWith("none");
    const other = NodePath.join(home.home, "other");
    NodeFS.mkdirSync(NodePath.join(other, "trial"), { recursive: true });
    const refused = (night: string) => ({
      status: 2,
      out: "",
      err: `no trial: ${night} is not in ${home.home}/.t3/fork-night\n`,
    });
    const nights = NodePath.join(home.night, "..");
    // A night that is a link to a place outside is no night, whether asked for or only there.
    const link = NodePath.join(nights, "2026-12-30");
    NodeFS.symlinkSync(other, link);
    for (const night of [other, nights, link])
      expect(await run(home, scriptWith(), archive, night)).toEqual(refused(night));
    NodeFS.symlinkSync(other, NodePath.join(home.night, "trial"));
    expect((await run(home, scriptWith(NO_SANDBOX))).err).toContain("the sandbox does not hold: ");
    expect(NodeFS.readdirSync(home.night)).toEqual([]);
    expect(NodeFS.readdirSync(other)).toEqual(["trial"]);
    expect(await run(home, scriptWith(), "t3.tar.gz")).toMatchObject({
      status: 2,
      err: expect.stringMatching(/^trial: usage: /),
    });
  });
});
