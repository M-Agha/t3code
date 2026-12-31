// oxlint-disable effecttsgo/node-builtin-import -- The script is run on a made-up home, as launchd runs it.
// Fork-only. morning.ts tick by tick, at the hour a case names: a clone with its GitHub, a build that a
// night left, and stand-ins for T3's command and for the installer, whose results a case writes itself.
// The last case runs the real installer from a candidate's folder.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { NEW, OLD, template } from "./officialSandbox.ts";

const RUNS = "0.1.19-fork.20270104.7000.20270104010000";
const BUILD = "0.1.19-fork.20270105.7026.20270106020000";
const T3 = `#!/bin/sh
case "$1 $2" in
  "workflow show") printf '{"run":{"status":"%s"}}' "$(cat "$HOME/run-status")" ;;
  "thread show") cat "$HOME/show.json" ;;
  *)
    [ ! -e "$HOME/t3-refuses" ] || { echo "T3 does not answer" >&2; exit 1; }
    { echo "$*"; cat; } >"$HOME/posts/$(ls "$HOME/posts" | wc -l | tr -d ' ')"
    echo '{"threadId":"th1"}' ;;
esac
`;
const INSTALLER = `#!/bin/sh
[ ! -e "$HOME/installer-refuses" ] || { echo "another one runs" >&2; exit 1; }
echo "$*" >>"$HOME/installs"
`;
const sha256 = (text: NodeCrypto.BinaryLike) =>
  NodeCrypto.createHash("sha256").update(text).digest("hex");
const secondsAt = (time: string) => Date.parse(`${time}:00Z`) / 1000;
const put = (file: string, text: string, mode = 0o644) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, text, { mode });
};
const tick = (
  home: string,
  time: string,
  env: Record<string, string> = {},
  script = NodeURL.fileURLToPath(new URL("./morning.ts", import.meta.url)),
) => {
  const { status, stderr } = NodeChildProcess.spawnSync(process.execPath, [script], {
    encoding: "utf8",
    env: {
      PATH: process.env["PATH"],
      HOME: home,
      TZ: "UTC",
      T3_FORK_NOW: String(secondsAt(time)),
      NODE_NO_WARNINGS: "1",
      ...env,
    },
  });
  return { status, stderr };
};

let root = "";
/** The commits of what runs, of the build that a night left, and of one that lacks what runs has. */
const commits = { runs: "", build: "", other: "", feature: "" };
beforeAll(() => {
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-morning-")));
  const dir = NodePath.join(root, "clone");
  NodeFS.mkdirSync(dir);
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  const commit = (message: string, path: string) => {
    put(NodePath.join(dir, path), message);
    git("add", "-A");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  for (const [key, value] of [
    ["user.name", "t"],
    ["user.email", "t@t"],
    ["core.hooksPath", "/dev/null"],
    ["commit.gpgsign", "false"],
  ] as const)
    git("config", key, value);
  commit("upstream one", "a.ts");
  git("tag", "v0.1.19-nightly.20270104.7000");
  git("switch", "-qc", "fork/main");
  commits.runs = commit("(fork) pins: a jump", "apps/web/src/pins.ts");
  git("switch", "-q", "main");
  commits.feature = commit("feat(web): voice input (#11)", "apps/web/src/voice.ts");
  git("tag", "v0.1.19-nightly.20270105.7026");
  git("switch", "-qc", "other");
  commits.other = commit("(fork) something else", "b.ts");
  git("switch", "-q", "fork/main");
  git("merge", "-q", "-m", "(fork) merge upstream v0.1.19-nightly.20270105.7026", "main");
  commits.build = git("rev-parse", "HEAD");
  git("branch", "-q", "before", commits.runs);
  git("clone", "-q", "--bare", ".", "../origin.git");
});
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

/** A Mac on RUNS with BUILD left by the night of Tuesday, 5 January, and fork/main pushed. */
const mac = () => {
  const home = NodeFS.mkdtempSync(NodePath.join(root, "home-"));
  const t3 = NodePath.join(home, ".t3");
  const nights = NodePath.join(t3, "fork-night");
  const night = NodePath.join(nights, "2027-01-05");
  const work = NodePath.join(t3, "fork-install");
  const json = (path: string, value: unknown) =>
    put(NodePath.join(t3, path), JSON.stringify(value));
  const origin = NodePath.join(home, "origin.git");
  NodeFS.cpSync(NodePath.join(root, "origin.git"), origin, { recursive: true });
  const clone = NodePath.join(home, "repos/t3code-night");
  NodeFS.cpSync(NodePath.join(root, "clone"), clone, { recursive: true });
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, { cwd: clone, encoding: "utf8", stdio: "pipe" });
  git("remote", "add", "origin", origin);
  put(NodePath.join(home, "repos/t3code/.git/fork-builds"), `${RUNS} ${commits.runs}\n`);

  put(NodePath.join(nights, "on"), "nights: tue wed\nland: yes\n");
  put(NodePath.join(t3, "bin/t3"), T3, 0o755);
  NodeFS.mkdirSync(NodePath.join(home, "posts"));
  put(NodePath.join(t3, "workflows/overnight.ts"), "");
  put(NodePath.join(t3, "userdata/secrets/peer-link-1.bin"), "");
  json("runtime/service-state.json", { activeVersion: RUNS });
  json("userdata/settings.json", {
    workflowsEnabled: true,
    projectSettingsOverrides: { p1: { defaultRuntimeMode: "approval-required" } },
  });
  const database = NodePath.join(t3, "userdata/statev2.sqlite");
  const db = new NodeSqlite.DatabaseSync(database);
  // As T3 keeps it: an open that may look for its log leaves two files beside it.
  db.exec("PRAGMA journal_mode = WAL");
  db.exec(`CREATE TABLE auth_sessions (session_id, client_label, client_device_type, revoked_at, expires_at);
    INSERT INTO auth_sessions VALUES ('s1', 'Phone', 'mobile', NULL, '9999'), ('s2', 'Agent', 'bot', NULL, '9999'),
      ('s3', 'Old phone', 'mobile', NULL, '2020'), ('s4', 'Lost phone', 'mobile', '2026', '9999');
    CREATE TABLE projection_projects (project_id, workspace_root, deleted_at);`);
  db.prepare("INSERT INTO projection_projects VALUES ('p1', ?, NULL)").run(clone);
  db.close();

  const candidate = (commit: string, version: string, archive = "the build") => {
    const folder = NodePath.join(nights, "candidates", commit);
    put(
      NodePath.join(folder, "candidate.json"),
      JSON.stringify({ version, sha256: sha256("the build") }),
    );
    put(NodePath.join(folder, `release/t3-${version}-darwin-arm64.tar.gz`), archive);
    put(NodePath.join(folder, "scripts/fork/auto-install.sh"), INSTALLER, 0o755);
  };
  candidate(commits.build, BUILD);
  json("fork-night/2027-01-05/night.json", { state: "candidate", step: "candidate", run: "r1" });
  const read = (path: string) => {
    const file = NodePath.join(home, path);
    return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8") : "";
  };
  return {
    home,
    t3,
    nights,
    night,
    work,
    clone,
    database,
    git,
    json,
    candidate,
    read,
    waits: () =>
      NodeFS.existsSync(NodePath.join(nights, "candidates", commits.build, "candidate.json")),
    at: (time: string) => {
      const { status, stderr } = tick(home, `2027-01-${time}`);
      expect(stderr).toBe("");
      expect(status).toBe(0);
    },
    installs: () => read("installs").split("\n").filter(Boolean),
    posts: () =>
      NodeFS.readdirSync(NodePath.join(home, "posts"))
        .toSorted((one, other) => Number(one) - Number(other))
        .map((name) => {
          const [command = "", ...text] = read(`posts/${name}`).split("\n");
          return { command, text: text.join("\n") };
        }),
    /** What an install leaves that ended at `time`. */
    ends: (time: string, outcome: string, reason: string, touched = true, to = BUILD) => {
      if (outcome === "SUCCESS") {
        json("runtime/service-state.json", { activeVersion: BUILD });
        put(NodePath.join(work, "previous/backup"), "b1.sqlite\n");
        NodeFS.mkdirSync(NodePath.join(work, "backups"), { recursive: true });
        NodeFS.copyFileSync(database, NodePath.join(work, "backups/b1.sqlite"));
      }
      const result = { outcome, reason, from: RUNS, to, at: secondsAt(`2027-01-${time}`) };
      json("fork-install/result.json", { ...result, touched, notes: [] });
    },
    /** What the report's agent said last. */
    says: (text: string, activeRunId: string | null = null, role = "assistant") =>
      put(
        NodePath.join(home, "show.json"),
        JSON.stringify({ thread: { activeRunId }, messages: [{ role, text }] }),
      ),
  };
};
type Mac = ReturnType<typeof mac>;
const UNTIL_TEN = String(secondsAt("2027-01-06T10:00"));
const NIGHTS_LINE =
  "Nights: tue wed; fork/main is pushed. To turn them off: rm ~/.t3/fork-night/on";
const FOR_AGENT = "answer only that it is noted. Run nothing and change nothing.";
/** The build went in at 07:01, and the report of it is out. */
const installed = (one: Mac) => {
  one.at("06T06:40");
  one.ends("06T07:01", "SUCCESS", `installed ${BUILD}; our screens show`);
  one.at("06T07:10");
};

it("does nothing and tells nothing without the switch", () => {
  const one = mac();
  NodeFS.rmSync(NodePath.join(one.nights, "on"));
  const before = NodeFS.readdirSync(one.nights);
  one.at("06T06:40");
  one.at("06T10:00");
  expect([one.installs(), one.posts(), NodeFS.readdirSync(one.nights)]).toEqual([[], [], before]);
});

it("does its work under a Node that does not say which file it was started with", () => {
  const one = mac();
  const folder = NodePath.join(one.home, "scripts");
  NodeFS.cpSync(import.meta.dirname, folder, { recursive: true });
  const script = NodePath.join(folder, "morning.ts");
  const source = NodeFS.readFileSync(script, "utf8");
  NodeFS.writeFileSync(script, source.replace("import.meta.main", "undefined"));
  expect(tick(one.home, "2027-01-06T06:40", {}, script)).toEqual({ status: 0, stderr: "" });
  expect(one.installs()).toHaveLength(1);
});

it("puts a night's build in from 06:40 on, once, and tells what came in with every change", () => {
  const one = mac();
  one.json("fork-night/2027-01-05/night.json", {
    state: "candidate",
    step: "candidate",
    run: "r1",
    notes: ["The second review found nothing."],
    question: "Upstream has pins of its own now. Which ones stay?",
  });
  for (const time of ["06T03:30", "06T06:00", "06T06:30"]) one.at(time);
  expect(one.installs()).toEqual([]);
  one.at("06T06:40");
  expect(one.installs()).toEqual([`--official --version ${BUILD} --until ${UNTIL_TEN}`]);
  expect(one.read(".t3/fork-night/tick")).toBe(`${secondsAt("2027-01-06T06:40")}\n`);
  // Its installer waits for an idle T3, as this process here.
  const began = NodeChildProcess.execFileSync(
    "/bin/ps",
    ["-o", "lstart=", "-p", `${process.pid}`],
    {
      encoding: "utf8",
      env: { LC_ALL: "C", TZ: "UTC" },
    },
  );
  const lock = NodePath.join(one.home, "Library/Logs/T3 Code (Fork)/auto-install.lock");
  NodeFS.mkdirSync(NodePath.dirname(lock), { recursive: true });
  NodeFS.symlinkSync(`${process.pid} ${began.trim().replace(/ +/g, " ")}`, lock);
  one.at("06T06:50");
  NodeFS.rmSync(lock);
  one.ends("06T07:01", "SUCCESS", `installed ${BUILD}; our screens show`);
  expect(one.posts()).toEqual([]);
  one.at("06T07:10");
  expect(one.installs()).toHaveLength(1);
  const page = NodePath.join(one.night, "changes.html");
  const feature = `[${commits.feature.slice(0, 7)}](https://github.com/M-Agha/t3code/commit/${commits.feature})`;
  const [post, ...more] = one.posts();
  expect(more).toEqual([]);
  expect(post?.command).toBe(
    `thread start --json --local --provider claudeAgent --model opus ${one.clone} -`,
  );
  const [told = "", agent = ""] = post?.text.split("\n\n---\n\n") ?? [];
  expect(told.split("\n")).toEqual([
    "Build 7026 is in since 07:01.",
    "",
    "The second review found nothing.",
    "",
    "T3 Code build 7026 (before: 7000): 1 change from T3, 1 change of our own",
    "",
    "**New**",
    `- Voice input (${feature})`,
    "",
    "**The rest, counted**",
    "- Under the hood: 1",
    "",
    `Every change: ${page}`,
    "",
    "**For you to decide:** Upstream has pins of its own now. Which ones stay?",
    "",
    NIGHTS_LINE,
  ]);
  expect(agent).toContain(
    "first ask the owner what is to decide, with t3_question. Then answer with the short version of the list above and nothing else.",
  );
  expect(NodeFS.readFileSync(page, "utf8")).toContain(commits.build);
  expect(one.read(".t3/fork-night/told")).toBe(`${commits.build}\n`);
  expect(one.read(".t3/fork-night/last")).toBe(`${BUILD}\n`);
  expect(one.waits()).toBe(false);
  expect(NodeFS.readdirSync(NodePath.join(one.work, "backups"))).toEqual(["b1.sqlite"]);
  // Both hold what the owner did, and are no one else's to read.
  for (const file of [NodePath.join(one.night, "morning.json"), page])
    expect(NodeFS.statSync(file).mode & 0o777).toBe(0o600);
  // Its short version holds: nothing more is said, then or later.
  one.says(`You can talk to it now. (${commits.feature.slice(0, 11)})`);
  one.at("06T07:20");
  one.says("Something else");
  for (const time of ["06T07:30", "06T10:00", "06T21:50"]) one.at(time);
  expect(one.posts()).toHaveLength(1);
  expect(one.installs()).toHaveLength(1);
});

it("sends the agent's short version back once, and says at last that there is none", () => {
  const one = mac();
  // What it said before the list is no answer to it.
  one.says("- An old answer");
  installed(one);
  expect(one.posts()).toHaveLength(1);
  one.says("- Half of an ans", "run-1");
  one.at("06T07:20");
  expect(one.posts()).toHaveLength(1);
  one.says("- All is better");
  one.at("06T07:20");
  expect(one.posts()[1]).toEqual({
    command: "thread send th1 -",
    text: expect.stringMatching(
      /^This does not hold against the list:\n\nno commit at the end of: - All is better\n\nSend the short version again/,
    ),
  });
  one.at("06T07:30");
  const missing = (why: string) => ({
    command: "thread send th1 -",
    text: `There is no short version: ${why} The list in the first message stands.\n\nFor the agent: answer only that it is noted.`,
  });
  const twice = missing("the agent's did not hold against the list twice.");
  expect(one.posts().slice(2)).toEqual([twice]);
  one.at("06T07:40");
  expect(one.posts()).toHaveLength(3);

  const mute = mac();
  installed(mute);
  mute.says("", "run-1", "user");
  mute.at("06T07:20");
  expect(mute.posts()).toHaveLength(1);
  mute.at("06T07:30");
  mute.at("06T07:40");
  expect(mute.posts().slice(1)).toEqual([missing("the agent did not answer in 20 minutes.")]);
});

/** The report's first lines, before the line of the settings. */
const told = (one: Mac): string[] =>
  one.posts().map(({ text }) => text.split("\n\nNights: ")[0] ?? "");
const noCandidate = (one: Mac) => {
  NodeFS.rmSync(NodePath.join(one.nights, "candidates"), { recursive: true });
};

it("tells of a night that was held back at the next tick, once", () => {
  const one = mac();
  noCandidate(one);
  one.json("fork-night/2027-01-05/night.json", {
    state: "held",
    step: "gate",
    run: "r1",
    why: "two tests are red",
  });
  one.at("06T01:10");
  expect(told(one)).toEqual(["Last night stopped at gate: two tests are red."]);
  expect(one.posts()[0]?.text).toContain(FOR_AGENT);
  one.at("06T10:00");
  expect(one.posts()).toHaveLength(1);
});

it("tells of a night that began nothing only where one was due", () => {
  const nothing = mac();
  noCandidate(nothing);
  nothing.json("fork-night/2027-01-05/night.json", { state: "nothing", step: "pick", run: "r1" });
  nothing.at("06T10:00");
  expect(nothing.posts()).toEqual([]);
  const killed = mac();
  noCandidate(killed);
  NodeFS.rmSync(killed.night, { recursive: true });
  killed.at("06T09:50");
  expect(killed.posts()).toEqual([]);
  killed.at("06T10:00");
  expect(told(killed)).toEqual([
    "Last night did not start: workflows are on and its file is there, so its list of runs may say why.",
  ]);
  const off = mac();
  noCandidate(off);
  NodeFS.rmSync(off.night, { recursive: true });
  NodeFS.rmSync(NodePath.join(off.t3, "workflows/overnight.ts"));
  off.json("userdata/settings.json", { workflowsEnabled: false });
  // The night of Thursday is none.
  off.at("08T10:00");
  expect(off.posts()).toEqual([]);
  // Nor is any where the switch file names none.
  put(NodePath.join(off.nights, "on"), "land: yes\n");
  off.at("06T10:00");
  expect(off.posts()).toEqual([]);
  put(NodePath.join(off.nights, "on"), "nights: tue wed\nland: yes\n");
  off.at("07T10:00");
  expect(told(off)).toEqual([
    "Last night did not start: workflows are off in T3's settings, ~/.t3/workflows/overnight.ts is not there.",
  ]);
});

it("tells of a night that is not ready by 10:00 or whose run ended, and what fork/main has of it", () => {
  const late = mac();
  noCandidate(late);
  const running = { state: "running", step: "build", run: "r1" };
  late.json("fork-night/2027-01-05/night.json", running);
  put(NodePath.join(late.home, "run-status"), "running");
  late.at("06T09:50");
  expect(late.posts()).toEqual([]);
  late.at("06T10:00");
  expect(told(late)).toEqual(["Last night was not ready by 10:00, at build."]);
  const ended = mac();
  noCandidate(ended);
  const land = { ...running, step: "land", commit: commits.build };
  ended.json("fork-night/2027-01-05/night.json", land);
  put(NodePath.join(ended.home, "run-status"), "interrupted");
  ended.at("06T02:00");
  expect(told(ended)).toEqual([
    "Last night stopped at land: its run is interrupted. fork/main has it all the same, and the next night builds it.",
  ]);
  const refused = mac();
  noCandidate(refused);
  refused.git("push", "-qf", "origin", "before:fork/main");
  refused.json("fork-night/2027-01-05/night.json", {
    ...land,
    state: "held",
    why: "the push was refused",
  });
  refused.at("06T02:00");
  expect(told(refused)).toEqual(["Last night stopped at land: the push was refused."]);
});

it("keeps a build that found no idle T3 until 10:00, and puts it in the next morning", () => {
  const one = mac();
  one.at("06T06:40");
  one.ends("06T10:00", "FAILED", "T3 was in use until 10:00", false);
  one.at("06T10:00");
  const [first = ""] = told(one);
  expect(first).toContain("Build 7026 is ready and waits for tomorrow: T3 was in use until 10:00.");
  expect(first).toContain("**What it brings**\n\nT3 Code build 7026 (before: 7000): ");
  expect(one.read(".t3/fork-night/told")).toBe("");
  expect(one.waits()).toBe(true);
  one.at("07T06:40");
  expect(one.installs()).toHaveLength(2);
  // Killed before it wrote a word: what lies there is still the morning's before.
  one.json("fork-night/2027-01-06/night.json", { state: "nothing", step: "pick", run: "r2" });
  one.at("07T10:00");
  expect(told(one).slice(1)).toEqual([
    expect.stringMatching(
      /^Build 7026 is ready and waits for tomorrow: its installer ended before it began\.\n/,
    ),
  ]);
});

it("tells of a night that was held back beside an older build that waits, once and with it", () => {
  const one = mac();
  const why = "two tests are red";
  const held = { state: "held", step: "gate", run: "r1", why };
  one.json("fork-night/2027-01-05/night.json", held);
  for (const time of ["06T01:10", "06T06:40"]) one.at(time);
  one.ends("06T10:00", "FAILED", "T3 was in use until 10:00", false);
  expect(one.posts()).toEqual([]);
  for (const time of ["06T10:00", "06T10:10", "06T10:20"]) one.at(time);
  expect(told(one).map((text) => text.split("\n\n").slice(0, 2))).toEqual([
    [
      "Build 7026 is ready and waits for tomorrow: T3 was in use until 10:00.",
      `Last night stopped at gate: ${why}.`,
    ],
  ]);
});

it("tells that this Mac slept through the morning, and that its installer never began", () => {
  const asleep = mac();
  asleep.at("06T12:00");
  expect(told(asleep)[0]).toContain(
    "waits for tomorrow: this Mac was off or asleep from 06:40 to 10:00.",
  );
  const one = mac();
  put(NodePath.join(one.home, "installer-refuses"), "");
  one.at("06T09:50");
  one.at("06T10:00");
  expect(told(one)[0]).toContain("waits for tomorrow: another one runs.");
  const killed = mac();
  killed.at("06T06:40");
  // Its lock names a process that is another one by now.
  const lock = NodePath.join(killed.home, "Library/Logs/T3 Code (Fork)/auto-install.lock");
  NodeFS.mkdirSync(NodePath.dirname(lock), { recursive: true });
  NodeFS.symlinkSync(`${process.pid} Mon Jan 1 00:00:00 2024`, lock);
  killed.at("06T06:50");
  expect(killed.installs()).toHaveLength(2);
  killed.at("06T10:00");
  expect(told(killed)[0]).toContain("waits for tomorrow: its installer ended before it began.");
});

it("starts an install again that was cut off, at any hour but the quiet ones, and tells of it", () => {
  const one = mac();
  one.at("06T09:50");
  put(NodePath.join(one.work, "run/to"), `${BUILD}\n`);
  one.at("06T10:00");
  const again = (time: string) =>
    `--official --version ${BUILD} --until ${secondsAt(`2027-01-${time}`)}`;
  expect(one.installs().slice(1)).toEqual([again("06T13:00")]);
  expect(told(one)[0]).toBe(
    "Build 7026 was cut off on its way in; that is put right as soon as no agent works.\n\n" +
      (told(one)[0]?.split("\n\n").slice(1).join("\n\n") ?? ""),
  );
  one.at("07T03:30");
  expect(one.installs()).toHaveLength(2);
  one.at("07T03:40");
  expect(one.installs().slice(2)).toEqual([again("07T06:40")]);
  one.at("07T06:30");
  expect(one.installs()).toHaveLength(3);
  // The same thread hears how it ended, if it is still that night.
  const same = mac();
  same.at("06T09:50");
  put(NodePath.join(same.work, "run/to"), `${BUILD}\n`);
  same.at("06T10:00");
  NodeFS.rmSync(NodePath.join(same.work, "run"), { recursive: true });
  same.ends("06T10:20", "SUCCESS", `installed ${BUILD}; our screens show`);
  same.at("06T10:30");
  const [, second] = same.posts();
  expect(second?.command).toBe("thread send th1 -");
  expect(second?.text).toMatch(
    /^Build 7026 is in since 10:20\.\n\nT3 Code build 7026 \(before: 7000\): /,
  );
});

it("never builds on an install that is not its own", () => {
  const one = mac();
  put(NodePath.join(one.work, "stopped"), "");
  one.json("fork-install/result.json", {
    outcome: "RUNNING",
    reason: "",
    from: RUNS,
    to: "0.1.19-fork.20270104.7001.1",
    at: 1,
    touched: true,
    notes: [],
  });
  one.at("06T06:40");
  expect(one.installs()).toEqual([]);
  expect(told(one)[0]).toContain(
    "An install of 0.1.19-fork.20270104.7001.1 is unfinished, and no night puts that right. When no agent works, run: ~/repos/t3code/scripts/fork/official.sh repair",
  );
});

it("drops a build that went back, and tells why", () => {
  const one = mac();
  one.at("06T06:40");
  one.ends("06T07:01", "FAILED", "the server did not answer; all is as before");
  one.at("06T07:10");
  expect(told(one)).toEqual([
    "Build 7026 did not go in: the server did not answer; all is as before. Build 7000 runs as before.",
  ]);
  expect(one.read(".t3/fork-night/undone")).toBe(`${commits.build}\n`);
  expect(one.waits()).toBe(false);
  one.at("06T07:20");
  expect(one.installs()).toHaveLength(1);
});

it("puts no older build in on the morning that one went back", () => {
  const one = mac();
  const newer = one
    .git("commit-tree", `${commits.build}^{tree}`, "-p", commits.build, "-m", "newer")
    .trim();
  one.git("push", "-q", "origin", `${newer}:fork/main`);
  const version = BUILD.replace("7026", "7030");
  one.candidate(newer, version);
  one.at("06T06:40");
  one.ends("06T07:01", "FAILED", "the server did not answer", true, version);
  for (const time of ["06T07:10", "06T07:20", "06T09:50"]) one.at(time);
  const started = one.installs().map((line) => line.split(" ")[2]);
  expect([started, one.waits()]).toEqual([[version], true]);
  one.at("07T06:40");
  expect(one.installs()[1]).toContain(BUILD);
});

it("tells at once of an install that could not put T3 right, and starts it no second time", () => {
  const one = mac();
  one.at("06T06:40");
  put(NodePath.join(one.work, "run/to"), `${BUILD}\n`);
  one.json("runtime/service-state.json", { activeVersion: BUILD });
  one.ends("06T07:01", "FAILED", "T3 needs you: its new version does not answer");
  put(NodePath.join(one.home, "t3-refuses"), "");
  one.at("06T07:10");
  expect(one.read(".t3/fork-night/t3-down")).toBe(
    "Build 7026 is half in, and an agent must put that right now: T3 needs you: its new version does not answer\nT3 does not answer\n",
  );
  one.at("06T07:20");
  expect(one.installs()).toHaveLength(1);
  NodeFS.rmSync(NodePath.join(one.home, "t3-refuses"));
  // The next morning too, for as long as it is so.
  one.at("07T06:40");
  one.at("07T10:00");
  expect(one.installs()).toHaveLength(1);
  expect(told(one)[0]).toContain(
    `An install of ${BUILD} is unfinished, and no night puts that right.`,
  );
});

it("leaves what it could not tell for the Board, and tells it at the next tick", () => {
  const one = mac();
  put(NodePath.join(one.home, "t3-refuses"), "");
  installed(one);
  expect(one.read(".t3/fork-night/t3-down")).toBe(
    "Build 7026 is in since 07:01.\nT3 does not answer\n",
  );
  NodeFS.rmSync(NodePath.join(one.home, "t3-refuses"));
  one.at("06T07:20");
  expect(told(one)).toHaveLength(1);
  expect(NodeFS.existsSync(NodePath.join(one.nights, "t3-down"))).toBe(false);
});

it("leaves no tick when it broke, and says so for the Board", () => {
  const one = mac();
  put(NodePath.join(one.night, "morning.json"), "{");
  const { status } = tick(one.home, "2027-01-06T07:00");
  expect(status).toBe(1);
  expect(one.read(".t3/fork-night/tick")).toBe("");
  expect(one.read(".t3/fork-night/t3-down")).toContain("The job that reports the nights broke: ");
});

describe("puts nothing in, and tells why,", () => {
  it.each([
    [
      "after a person went back",
      (one: Mac) =>
        put(NodePath.join(one.nights, "last"), "0.1.19-fork.20270104.7001.20270104020000"),
      "you went back to build 7000, so no night puts anything in until you install a newer one by hand",
    ],
    [
      "after a person went back to the first of two builds on one Nightly",
      (one: Mac) =>
        put(NodePath.join(one.nights, "last"), "0.1.19-fork.20270104.7000.20270104020000"),
      "you went back to build 7000, so no night puts anything in until you install a newer one by hand",
    ],
    [
      "where nobody noted the commit of what runs",
      (one: Mac) => put(NodePath.join(one.home, "repos/t3code/.git/fork-builds"), "another 123\n"),
      `no clone noted the commit that ${RUNS} was built from`,
    ],
    [
      "while GitHub does not answer",
      (one: Mac) =>
        NodeFS.renameSync(
          NodePath.join(one.home, "origin.git"),
          NodePath.join(one.home, "gone.git"),
        ),
      "GitHub did not answer",
    ],
    [
      "that fork/main does not have",
      (one: Mac) => one.git("push", "-qf", "origin", "before:fork/main"),
      "fork/main on GitHub does not have it",
    ],
    [
      "that lacks what runs",
      (one: Mac) => {
        noCandidate(one);
        one.candidate(commits.other, BUILD);
        one.git("push", "-qf", "origin", "other:fork/main");
      },
      "it lacks changes that build 7000 has",
    ],
    [
      "whose archive is another than was tried",
      (one: Mac) => one.candidate(commits.build, BUILD, "another build"),
      "its archive is not the one that was tried",
    ],
  ])("%s", (_, change, why) => {
    const one = mac();
    change(one);
    one.at("06T06:40");
    expect(one.posts()).toEqual([]);
    one.at("06T10:00");
    expect(one.installs()).toEqual([]);
    expect(told(one)[0]?.split("\n\n")[0]).toBe(
      `Build 7026 is ready and waits for tomorrow: ${why}.`,
    );
  });
});

it("asks for the word to go where the nights stop before the push", () => {
  const one = mac();
  one.git("push", "-qf", "origin", "before:fork/main");
  // What the clone last saw there is not what is there now.
  one.git("update-ref", "refs/remotes/origin/fork/main", "fork/main");
  put(NodePath.join(one.nights, "on"), "");
  one.at("06T04:00");
  expect(told(one)).toHaveLength(1);
  expect(told(one)[0]).toMatch(
    /^Build 7026 is ready, say go: fork\/main is not pushed yet\.\n\n\*\*What it brings\*\*\n\n/,
  );
  expect(one.posts()[0]?.text).toContain(
    "\n\nNights: none; they stop before the push. To turn them off: rm ~/.t3/fork-night/on\n",
  );
  one.git("push", "-qf", "origin", "fork/main");
  one.at("06T06:40");
  expect(one.installs()).toHaveLength(1);
});

it("names what is gone since the install first, and asks about it", () => {
  const one = mac();
  one.at("06T06:40");
  one.ends("06T07:01", "SUCCESS", `installed ${BUILD}; our screens do not show`);
  NodeFS.rmSync(NodePath.join(one.t3, "userdata/secrets/peer-link-1.bin"));
  one.json("userdata/settings.json", {
    projectSettingsOverrides: { p1: { defaultRuntimeMode: "approval-required" } },
  });
  const db = new NodeSqlite.DatabaseSync(one.database);
  db.exec("DELETE FROM auth_sessions");
  db.close();
  one.at("06T07:10");
  expect(told(one)[0]).toMatch(
    /^Gone since the install: the setting workflowsEnabled, the key peer-link-1\.bin, the sign-in of Phone s1\. Build 7026 is in since 07:01\. The installer says: installed \S+; our screens do not show\.\n/,
  );
  expect(told(one)[0]).toMatch(
    /\*\*For you to decide:\*\* Something is gone since the install\. Shall an agent look into it now\?$/,
  );
});

it("gives no list to an agent that may act unasked, and owes it to the next one", () => {
  const one = mac();
  one.json("userdata/settings.json", { workflowsEnabled: true });
  installed(one);
  expect(told(one)).toEqual([
    `Build 7026 is in since 07:01.\n\nNo list: the project of ${one.clone} is not on Supervised, and its agent must not read upstream's words otherwise.`,
  ]);
  expect(one.posts()[0]?.text).toContain(FOR_AGENT);
  expect(one.read(".t3/fork-night/told")).toBe("");
  const mode = (defaultRuntimeMode: string) => ({ defaultRuntimeMode });
  const list = (settings: Record<string, unknown>) => {
    const other = mac();
    other.json("userdata/settings.json", { workflowsEnabled: true, ...settings });
    installed(other);
    return !told(other)[0]?.includes("No list: ");
  };
  expect(list(mode("approval-required"))).toBe(true);
  const its = { projectSettingsOverrides: { p1: mode("full-access") } };
  expect(list({ ...mode("approval-required"), ...its })).toBe(false);
});

it("tells of a build that went in by hand, with its changes since the last list", () => {
  const one = mac();
  one.json("runtime/service-state.json", { activeVersion: BUILD });
  put(NodePath.join(one.nights, "told"), commits.runs);
  one.at("06T06:40");
  expect(one.installs()).toEqual([]);
  expect(told(one)).toHaveLength(1);
  expect(told(one)[0]).toMatch(
    /^Build 7026 went in by hand, before the morning did it\.\n\nT3 Code build 7026 \(before: 7000\): /,
  );
  expect(one.waits()).toBe(false);
});

it("clears what killed trials left, but not under a night that runs, and nights of a month ago", () => {
  const one = mac();
  const left = [NodePath.join(one.nights, "2027-01-04/trial"), NodePath.join(one.night, "trial")];
  for (const folder of [
    ...left,
    NodePath.join(one.nights, "2026-12-07"),
    NodePath.join(one.nights, "2026-12-01"),
    NodePath.join(one.nights, "2026-12-01-mine"),
  ])
    NodeFS.mkdirSync(folder, { recursive: true });
  one.json("fork-night/2027-01-05/night.json", { state: "running", step: "trial", run: "r1" });
  put(NodePath.join(one.home, "run-status"), "running");
  one.at("06T02:00");
  expect(left.map((folder) => NodeFS.existsSync(folder))).toEqual([true, true]);
  one.at("06T10:00");
  expect(left.map((folder) => NodeFS.existsSync(folder))).toEqual([false, false]);
  expect(NodeFS.readdirSync(one.nights)).toContain("2026-12-07");
  expect(NodeFS.readdirSync(one.nights)).toContain("2026-12-01-mine");
  expect(NodeFS.readdirSync(one.nights)).not.toContain("2026-12-01");
  // A night that nothing followed keeps the script that launchd starts, through the link.
  const bin = NodePath.join(one.nights, "2026-12-02/bin");
  NodeFS.cpSync(import.meta.dirname, NodePath.join(bin, "scripts/fork"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(one.nights, "2026-12-03"));
  NodeFS.symlinkSync("2026-12-02/bin", NodePath.join(one.nights, "bin"));
  const script = NodePath.join(one.nights, "bin/scripts/fork/morning.ts");
  expect(tick(one.home, "2027-01-06T10:10", {}, script)).toEqual({ status: 0, stderr: "" });
  expect(NodeFS.existsSync(bin)).toBe(true);
  expect(NodeFS.readdirSync(one.nights)).not.toContain("2026-12-03");
});

it("installs with the real installer, from a candidate's folder laid out like a checkout", async () => {
  const made = template();
  try {
    const box = made.box();
    const folder = NodePath.join(box.t3, "fork-night/candidates", commits.build);
    NodeFS.cpSync(box.repo, folder, { recursive: true, verbatimSymlinks: true });
    const archive = NodePath.join(folder, `release/t3-${NEW.fork}-darwin-arm64.tar.gz`);
    const its = { version: NEW.fork, sha256: sha256(NodeFS.readFileSync(archive)) };
    put(NodePath.join(folder, "candidate.json"), JSON.stringify(its));
    put(NodePath.join(box.t3, "fork-night/on"), "land: yes\n");
    const clone = NodePath.join(box.home, "repos/t3code-night");
    NodeFS.cpSync(NodePath.join(root, "clone"), clone, { recursive: true });
    NodeChildProcess.execFileSync(
      "git",
      ["remote", "add", "origin", NodePath.join(root, "origin.git")],
      { cwd: clone },
    );
    put(NodePath.join(clone, ".git/fork-builds"), `${OLD.fork} ${commits.runs}\n`);
    NodeFS.mkdirSync(NodePath.join(box.t3, "userdata/secrets"));
    const env = {
      PATH: `${box.repo}/bin:${process.env["PATH"]}`,
      T3_FORK_TOOLS_DIR: `${box.repo}/bin`,
      T3_FORK_APPLICATIONS_DIR: `${box.root}/Applications`,
    };
    // Years ahead, as the installer goes by the true clock and must still have time.
    expect(tick(box.home, "2090-01-05T06:40", env)).toEqual({ status: 0, stderr: "" });
    // launchd's part: it runs what the job's file says.
    const logs = NodePath.dirname(box.lock);
    const plist = NodeFS.readdirSync(logs).find((name) => name.endsWith(".plist")) ?? "";
    const words =
      NodeFS.readFileSync(NodePath.join(logs, plist), "utf8").match(
        /(?<=<array>).*(?=<\/array>)/,
      )?.[0] ?? "";
    const [bash, script = "", ...args] = [...words.matchAll(/<string>([^<]*)<\/string>/g)].map(
      ([, word = ""]) => word,
    );
    expect([bash, script]).toEqual([
      "/bin/bash",
      NodePath.join(folder, "scripts/fork/auto-install.sh"),
    ]);
    NodeChildProcess.execFileSync("/usr/bin/sqlite3", [
      `${box.t3}/userdata/statev2.sqlite`,
      "select count(*) from sqlite_master",
    ]);
    box.repo = folder;
    const run = await box.run("auto-install.sh", args, { T3_FORK_AUTO_INSTALL_POLL: "0" });
    expect(run).toMatchObject({ code: 0 });
    expect(box.json("home/.t3/fork-install/result.json")).toMatchObject({
      outcome: "SUCCESS",
      to: NEW.fork,
      touched: true,
    });
    expect(box.state()).toMatchObject({ server: NEW.fork, unfinished: [] });
  } finally {
    made.remove();
  }
});
