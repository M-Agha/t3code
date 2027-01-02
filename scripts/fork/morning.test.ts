// oxlint-disable effecttsgo/node-builtin-import -- The script is run on a made-up home, as launchd runs it.
// Fork-only. morning.ts tick by tick, at the hour a case names: a clone with its GitHub, a build that a
// night left, and stand-ins for T3's command and for the installer, whose results a case writes itself.
// The last case runs the real installer from a candidate's folder, on a Mac.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import type {
  OrchestratorMcpThreadDetail,
  OrchestratorMcpThreadListItem,
} from "@t3tools/contracts/orchestratorMcp";
import type { WorkflowRunStatus } from "@t3tools/contracts/workflow";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { NEW, OLD, template } from "./officialSandbox.ts";

const RUNS = "0.1.19-fork.20270104.7000.20270104010000";
const BUILD = "0.1.19-fork.20270105.7026.20270106020000";
const T3 = `#!/bin/sh
[ ! -e "$HOME/t3-refuses" ] && [ ! -e "$HOME/refuses-$1-$2" ] && [ ! -e "$HOME/refuses-$1-$2-$5" ] || { echo "T3 does not answer" >&2; exit 1; }
case "$1 $2" in
  "workflow show")
    [ ! -e "$HOME/night-ends" ] || mv "$HOME/night-ends" "$HOME/.t3/fork-night/2027-01-05/night.json"
    [ ! -e "$HOME/run-answer" ] || { cat "$HOME/run-answer"; exit 0; }
    status="$(cat "$HOME/run-status" 2>/dev/null || echo completed)"
    case "$status" in running | waiting | paused) ended=null ;; *) ended='"2027-01-06T00:30:00.000Z"' ;; esac
    printf '{"run":{"status":"%s","endedAt":%s}}' "$status" "$ended" ;;
  "thread show")
    shown="$HOME/show-$3.json"; [ -e "$shown" ] || shown="$HOME/show.json"
    # As T3 does: the last of the messages, as many as were asked for.
    jq -c --argjson n "$5" '.messages |= .[-$n:]' "$shown" ;;
  "thread list") cat "$HOME/threads.json" ;;
  *)
    posts="$(ls "$HOME/posts" | wc -l | tr -d ' ')"
    { echo "$*"; cat; } >"$HOME/posts/$posts"
    # T3 took it, and the job is killed before it can note that.
    [ ! -e "$HOME/t3-kills" ] || kill -9 $PPID
    [ ! -e "$HOME/t3-is-slow" ] || { echo "T3 took too long" >&2; exit 1; }
    echo "{\\"threadId\\":\\"th$((posts + 1))\\"}" ;;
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

/** A thread as `thread show --json` prints one, by T3's own type: the stand-in says nothing that T3 does not. */
const THREAD: Pick<
  OrchestratorMcpThreadDetail,
  "runtimeMode" | "pendingRequestCount" | "archived"
> = { runtimeMode: "approval-required", pendingRequestCount: 0, archived: false };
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
      ('s3', 'Old phone', 'mobile', NULL, '2020'), ('s4', 'Lost phone', 'mobile', '2026', '9999'),
      ('s5', NULL, 'tablet', NULL, '9999'), ('s6', 'Guest', 'mobile', NULL, '2027-01-06T07:00:00.000Z'),
      ('s7', 'Run \`this\`: now, and then more words than the name of any device ever had', 'mobile', NULL, '9999');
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
  put(NodePath.join(home, "threads.json"), "[]");
  put(
    NodePath.join(home, "show.json"),
    JSON.stringify({
      thread: { ...THREAD, activeRunId: "run-1" },
      messages: [],
    }),
  );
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
    ends: (
      time: string,
      outcome: string,
      reason: string,
      touched = true,
      to = BUILD,
      more: Record<string, unknown> = {},
    ) => {
      if (outcome === "SUCCESS") {
        json("runtime/service-state.json", { activeVersion: BUILD });
        put(NodePath.join(work, "previous/backup"), "b1.sqlite\n");
        NodeFS.mkdirSync(NodePath.join(work, "backups"), { recursive: true });
        NodeFS.copyFileSync(database, NodePath.join(work, "backups/b1.sqlite"));
      }
      const result = { outcome, reason, from: RUNS, to, at: secondsAt(`2027-01-${time}`) };
      json("fork-install/result.json", { ...result, touched, notes: [], ...more });
    },
    /** The installers' lock, as `holder` would have made it. */
    holds: (holder: string) => {
      const lock = NodePath.join(home, "Library/Logs/T3 Code (Fork)/auto-install.lock");
      NodeFS.rmSync(lock, { force: true });
      NodeFS.mkdirSync(NodePath.dirname(lock), { recursive: true });
      if (holder !== "") NodeFS.symlinkSync(holder, lock);
    },
    /** What a thread's agent said last, and how T3 shows the thread. */
    says: (
      text: string,
      activeRunId: string | null = null,
      role = "assistant",
      thread: Partial<typeof THREAD> = {},
    ) =>
      put(
        NodePath.join(home, "show.json"),
        JSON.stringify({
          thread: { ...THREAD, activeRunId, ...thread },
          messages: [{ role, text }],
        }),
      ),
  };
};
type Mac = ReturnType<typeof mac>;
/** What `thread list --json` prints: the fields that the script reads, by their names in T3's own type. */
const lists = (
  one: Mac,
  rows: ReadonlyArray<
    Record<keyof Pick<OrchestratorMcpThreadListItem, "threadId" | "title">, string>
  >,
) => put(NodePath.join(one.home, "threads.json"), JSON.stringify(rows));
/** What `thread show` prints of the thread `id`: the messages that T3 took from this script, and how it stands. */
const shows = (
  one: Mac,
  id: string,
  texts: ReadonlyArray<string>,
  thread: Partial<typeof THREAD> = {},
  role = "user",
) =>
  put(
    NodePath.join(one.home, `show-${id}.json`),
    JSON.stringify({
      thread: { ...THREAD, activeRunId: null, ...thread },
      messages: texts.map((text) => ({ role, text })),
    }),
  );
/** The name that a letter's new thread was started with. */
const nameOf = (one: Mac, post: { command: string } | undefined): string =>
  post?.command.split(" --title ")[1]?.replace(` ${one.clone} -`, "") ?? "";
/** How `workflow show` says the night's run stands, in one of T3's own words for it; without, it completed. */
const runIs = (one: Mac, status: WorkflowRunStatus) =>
  put(NodePath.join(one.home, "run-status"), status);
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
  one.holds(`${process.pid} ${began.trim().replace(/ +/g, " ")}`);
  one.at("06T06:50");
  one.holds("");
  one.ends("06T07:01", "SUCCESS", `installed ${BUILD}; our screens show`);
  expect(one.posts()).toEqual([]);
  one.at("06T07:10");
  expect(one.installs()).toHaveLength(1);
  const page = NodePath.join(one.night, "changes.html");
  const feature = `[${commits.feature.slice(0, 7)}](https://github.com/M-Agha/t3code/commit/${commits.feature})`;
  const [post, ...more] = one.posts();
  expect(more).toEqual([]);
  expect(post?.command).toBe(
    `thread start --json --local --provider claudeAgent --model opus --title 2027-01-05: Build 7026 is in since 07:01 ${one.clone} -`,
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

/** The last word on a short version, in the night's thread. */
const missing = (why: string) => ({
  command: "thread send th1 -",
  text: `There is no short version: ${why} The list in the first message stands.\n\nFor the agent: answer only that it is noted.`,
});
const second = missing("the agent's did not hold against the list at the second look.");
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
  expect(one.posts().slice(2)).toEqual([second]);
  one.at("06T07:40");
  expect(one.posts()).toHaveLength(3);

  // What the owner wrote last is no answer of the agent's.
  const owner = mac();
  installed(owner);
  owner.says("- All is better", null, "user");
  owner.at("06T07:20");
  expect(owner.posts()).toHaveLength(1);
  const mute = mac();
  installed(mute);
  mute.says("", "run-1", "user");
  mute.at("06T07:20");
  expect(mute.posts()).toHaveLength(1);
  mute.at("06T07:30");
  mute.at("06T07:40");
  expect(mute.posts().slice(1)).toEqual([missing("the agent did not answer in 20 minutes.")]);

  // An archived thread takes no message: its answer will not come, and no tick asks for it again.
  const archived = mac();
  installed(archived);
  const asked = () => JSON.parse(stateOf(archived, "2027-01-05/morning.json")).asked;
  expect(asked()).toMatchObject({ thread: "th1", times: 1 });
  // Not even where it waits for the owner, which holds an answer back and ends no asking.
  archived.says("- All is better", null, "assistant", { archived: true, pendingRequestCount: 1 });
  archived.at("06T07:20");
  expect(asked()).toBeUndefined();
  archived.says("- All is better");
  archived.at("06T07:30");
  expect(archived.posts()).toHaveLength(1);

  // A look at the answer that a signal ended said nothing of it: it counts, and the second ends the asking.
  const git = NodeChildProcess.execFileSync("/usr/bin/which", ["git"], { encoding: "utf8" }).trim();
  const looks = (...signals: boolean[]) => {
    const cut = mac();
    installed(cut);
    cut.says("- All is better");
    const bin = NodePath.join(cut.home, "bin");
    put(
      NodePath.join(bin, "git"),
      `#!/bin/sh\ncase "$(ps -o args= -p $PPID)" in *changes.ts*--summary*) kill -9 $PPID ;; esac\nexec ${git} "$@"\n`,
      0o755,
    );
    const asked = () => JSON.parse(stateOf(cut, "2027-01-05/morning.json")).asked;
    const { at } = asked();
    signals.forEach((signal, n) => {
      const env = signal ? { PATH: `${bin}:${process.env["PATH"]}` } : {};
      expect(tick(cut.home, `2027-01-06T07:${n + 2}0`, env)).toEqual({ status: 0, stderr: "" });
    });
    return { posts: cut.posts().slice(1), asked: asked(), at };
  };
  const once = looks(true);
  expect(once).toMatchObject({ posts: [], asked: { thread: "th1", times: 2, at: once.at } });
  expect(looks(true, true)).toMatchObject({
    posts: [missing("the second look at the agent's gave no answer.")],
    asked: undefined,
  });
  // One that held nothing against the list and one that said nothing are two looks, whichever came first.
  expect(looks(true, false)).toMatchObject({ posts: [second], asked: undefined });
  expect(looks(false, true).posts.map(({ text }) => text.slice(0, 40))).toEqual([
    "This does not hold against the list:\n\nno",
    "There is no short version: the second lo",
  ]);
});

/** What `thread show` prints of the night's thread: its messages, each by its role. */
const thread = (of: Mac, ...messages: ReadonlyArray<readonly [role: string, text: string]>) =>
  put(
    NodePath.join(of.home, "show-th1.json"),
    JSON.stringify({
      thread: { ...THREAD, activeRunId: null },
      messages: messages.map(([role, text]) => ({ role, text })),
    }),
  );
it("notes a message on the short version that T3 took without an answer in time, and sends it no second time", () => {
  const slow = mac();
  installed(slow);
  slow.says("- All is better");
  put(NodePath.join(slow.home, "t3-is-slow"), "");
  slow.at("06T07:20");
  NodeFS.rmSync(NodePath.join(slow.home, "t3-is-slow"));
  const [letter = "", refusal = ""] = slow.posts().map(({ text }) => text);
  expect(refusal.slice(0, 36)).toBe("This does not hold against the list:");
  const answer = ["assistant", "- All is better"] as const;
  // The agent answered it with the same words: that is the second look.
  thread(slow, ["user", letter], answer, ["user", refusal], answer);
  slow.at("06T07:30");
  expect(slow.posts()).toHaveLength(2);
  expect(JSON.parse(stateOf(slow, "2027-01-05/morning.json")).asked).toMatchObject({ times: 2 });
  slow.at("06T07:40");
  expect(slow.posts().slice(2)).toEqual([second]);
  // The same words from before the letter that asked are no message of this asking.
  const before = mac();
  installed(before);
  thread(before, ["user", refusal], ["user", before.posts()[0]?.text ?? ""], answer);
  before.at("06T07:20");
  expect(before.posts().slice(1)).toEqual([{ command: "thread send th1 -", text: refusal }]);
  // So for the last word, after 20 minutes without an answer.
  const silent = mac();
  installed(silent);
  silent.says("", "run-1", "user");
  put(NodePath.join(silent.home, "t3-is-slow"), "");
  silent.at("06T07:30");
  NodeFS.rmSync(NodePath.join(silent.home, "t3-is-slow"));
  const last = missing("the agent did not answer in 20 minutes.");
  expect(silent.posts().slice(1)).toEqual([last]);
  thread(silent, ["user", silent.posts()[0]?.text ?? ""], ["user", last.text]);
  silent.at("06T07:40");
  expect(silent.posts()).toHaveLength(2);
  expect(JSON.parse(stateOf(silent, "2027-01-05/morning.json")).asked).toBeUndefined();
});

it("looks for a message on the short version after the letter that asked, and gives a late refusal 20 minutes of its own", () => {
  const answer = ["assistant", "- All is better"] as const;
  const last = missing("the agent did not answer in 20 minutes.");
  // Two lists in one thread on one morning, and the first asking's last word between them: the second
  // asking's own is sent all the same.
  const twice = mac();
  twice.git("push", "-qf", "origin", "before:fork/main");
  twice.git("update-ref", "refs/remotes/origin/fork/main", "fork/main");
  put(NodePath.join(twice.nights, "on"), "");
  twice.says("", "run-1", "user");
  for (const time of ["04:00", "04:20"]) twice.at(`06T${time}`);
  expect(twice.posts().slice(1)).toEqual([last]);
  twice.git("push", "-qf", "origin", "fork/main");
  twice.at("06T06:40");
  twice.ends("06T07:01", "SUCCESS", IN);
  twice.at("06T07:10");
  const lists = twice.posts().map(({ text }) => text);
  expect(lists.map((text) => text.slice(0, 19))).toEqual([
    "Build 7026 is ready",
    "There is no short v",
    "Build 7026 is in si",
  ]);
  thread(twice, ...lists.map((text) => ["user", text] as const));
  twice.at("06T07:30");
  expect(twice.posts().slice(3)).toEqual([last]);

  // A refusal that T3 took late, and a letter of another kind noted in the thread after it: the refusal
  // is found after the letter that asked, and goes out no second time.
  const other = mac();
  installed(other);
  other.says("- All is better");
  put(NodePath.join(other.home, "t3-is-slow"), "");
  other.at("06T07:12");
  NodeFS.rmSync(NodePath.join(other.home, "t3-is-slow"));
  put(NodePath.join(other.work, "stopped"), "");
  const shown = () => other.posts().map(({ text }) => ["user", text] as const);
  put(
    NodePath.join(other.home, "show-th1.json"),
    JSON.stringify({
      thread: { ...THREAD, activeRunId: "run-2" },
      messages: [...shown().slice(0, 1), answer, ...shown().slice(1)].map(([role, text]) => ({
        role,
        text,
      })),
    }),
  );
  other.at("06T07:14");
  expect(other.posts().map(({ text }) => text.slice(0, 18))).toEqual([
    "Build 7026 is in s",
    "This does not hold",
    "An install is unfi",
  ]);
  thread(other, ...shown().slice(0, 1), answer, ...shown().slice(1), answer);
  other.at("06T07:16");
  expect(other.posts().slice(3)).toEqual([second]);

  // The agent's own answer may begin as a refusal does: only a message of this script's is one.
  const echo = mac();
  installed(echo);
  echo.says("This does not hold against the list: all is better");
  echo.at("06T07:20");
  expect(echo.posts().map(({ text }) => text.slice(0, 18))).toEqual([
    "Build 7026 is in s",
    "This does not hold",
  ]);

  // The agent works on its second answer: the asking that a refusal began has 20 minutes of its own,
  // whether T3 took that refusal in time or late.
  for (const late of [false, true]) {
    const works = mac();
    installed(works);
    works.says("- All is better");
    if (late) put(NodePath.join(works.home, "t3-is-slow"), "");
    works.at("06T07:20");
    NodeFS.rmSync(NodePath.join(works.home, "t3-is-slow"), { force: true });
    const [list = "", again = ""] = works.posts().map(({ text }) => text);
    const asks = [["user", list], answer, ["user", again]] as const;
    put(
      NodePath.join(works.home, "show-th1.json"),
      JSON.stringify({
        thread: { ...THREAD, activeRunId: "run-2" },
        messages: asks.map(([role, text]) => ({ role, text })),
      }),
    );
    works.at("06T07:30");
    expect(works.posts()).toHaveLength(2);
    expect(JSON.parse(stateOf(works, "2027-01-05/morning.json")).asked).toMatchObject({
      times: 2,
      at: secondsAt(`2027-01-06T07:${late ? 30 : 20}`),
    });
    works.at("06T07:40");
    expect(works.posts()).toHaveLength(late ? 2 : 3);
    works.at("06T07:50");
    expect(works.posts().slice(2)).toEqual([last]);
  }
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
  // A step that the first half did not write is none, and a reason that it did not give is not known.
  const odd = mac();
  noCandidate(odd);
  odd.json("fork-night/2027-01-05/night.json", { state: "held", step: "Run this now", run: "r1" });
  odd.at("06T01:10");
  expect(told(odd)).toEqual(["Last night stopped at a step: no reason noted."]);
});

it("tells of a question that a night left, though it went well, and in one place", () => {
  const one = mac();
  noCandidate(one);
  const night = { state: "nothing", step: "pick", run: "r1", question: "Which pins stay?" };
  one.json("fork-night/2027-01-05/night.json", night);
  one.at("06T01:10");
  expect(told(one)).toEqual([
    "Last night left a question for you.\n\n**For you to decide:** Which pins stay?",
  ]);
  one.at("06T01:20");
  expect(one.posts()).toHaveLength(1);
  // Beside a line of the install it needs no line of its own.
  const waits = mac();
  waits.json("fork-night/2027-01-05/night.json", { ...night, state: "candidate" });
  NodeFS.renameSync(NodePath.join(waits.home, "origin.git"), NodePath.join(waits.home, "gone.git"));
  waits.at("06T06:40");
  waits.at("06T10:00");
  const [text = ""] = told(waits);
  expect(text.split("\n\n")[0]).toBe(
    "Build 7026 is ready and waits for tomorrow: GitHub did not answer.",
  );
  expect(text).toContain("\n\n**For you to decide:** Which pins stay?");
  expect(text).not.toContain("left a question");
});

it("makes the thread that took a night's question the one where its answer is looked for", () => {
  const one = mac();
  noCandidate(one);
  put(NodePath.join(one.work, "stopped"), "");
  one.at("06T02:00");
  expect(JSON.parse(stateOf(one, "2027-01-05/morning.json")).thread).toBe("th1");
  // The first thread takes no message any more, so the question goes to a second: the answer comes there.
  one.says("", null, "assistant", { archived: true });
  one.json("fork-night/2027-01-05/night.json", {
    state: "held",
    step: "gate",
    run: "r1",
    why: "two tests are red",
    question: "Which pins stay?",
  });
  one.at("06T02:10");
  expect(one.posts()[1]?.text).toContain("**For you to decide:** Which pins stay?");
  expect(JSON.parse(stateOf(one, "2027-01-05/morning.json")).thread).toBe("th2");
  // A letter without a question leaves the night's thread as it is.
  const plain = mac();
  noCandidate(plain);
  put(NodePath.join(plain.work, "stopped"), "");
  plain.at("06T02:00");
  plain.says("", null, "assistant", { archived: true });
  plain.json("fork-night/2027-01-05/night.json", { state: "held", step: "gate", run: "r1" });
  plain.at("06T02:10");
  expect([
    plain.posts().length,
    JSON.parse(stateOf(plain, "2027-01-05/morning.json")).thread,
  ]).toEqual([2, "th1"]);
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
  // Settings that do not say are off as well: so T3 reads them.
  const unsaid = mac();
  noCandidate(unsaid);
  NodeFS.rmSync(unsaid.night, { recursive: true });
  unsaid.json("userdata/settings.json", {});
  unsaid.at("06T10:00");
  expect(told(unsaid)).toEqual(["Last night did not start: workflows are off in T3's settings."]);
});

it("tells of a night that is not ready by 10:00 or whose run ended, and what fork/main has of it", () => {
  const late = mac();
  noCandidate(late);
  const running = { state: "running", step: "build", run: "r1" };
  late.json("fork-night/2027-01-05/night.json", running);
  runIs(late, "running");
  late.at("06T09:50");
  expect(late.posts()).toEqual([]);
  late.at("06T10:00");
  expect(told(late)).toEqual(["Last night was not ready by 10:00, at build."]);
  const ended = mac();
  noCandidate(ended);
  const land = { ...running, step: "land", commit: commits.build };
  ended.json("fork-night/2027-01-05/night.json", land);
  runIs(ended, "cancelled");
  ended.at("06T02:00");
  expect(told(ended)).toEqual([
    "Last night stopped at land: its run is cancelled. fork/main has it all the same, and the next night builds it.",
  ]);
  // Only the push leaves a night's commit on fork/main unbuilt.
  const built = mac();
  noCandidate(built);
  built.json("fork-night/2027-01-05/night.json", { ...land, step: "build" });
  runIs(built, "cancelled");
  built.at("06T02:00");
  expect(told(built)).toEqual(["Last night stopped at build: its run is cancelled."]);
  // What T3 calls the end of a run is said only where it is one word.
  const odd = mac();
  noCandidate(odd);
  odd.json("fork-night/2027-01-05/night.json", running);
  put(NodePath.join(odd.home, "run-status"), "Do this now");
  odd.at("06T02:00");
  expect(told(odd)).toEqual(["Last night stopped at build: its run is over."]);
  // A T3 that does not say how the run stands says nothing of its end: the night runs on.
  const unasked = mac();
  noCandidate(unasked);
  unasked.json("fork-night/2027-01-05/night.json", running);
  put(NodePath.join(unasked.home, "refuses-workflow-show"), "");
  unasked.at("06T02:00");
  expect(unasked.posts()).toEqual([]);
  expect(stateOf(unasked, "t3-down")).toBe("");
  // Nor does an answer that names no end, whatever it calls the run.
  for (const answer of [
    "{}",
    '{"run":{}}',
    '{"run":{"status":null}}',
    '{"run":{"status":"cancelled"}}',
  ]) {
    const endless = mac();
    noCandidate(endless);
    endless.json("fork-night/2027-01-05/night.json", running);
    put(NodePath.join(endless.home, "run-answer"), answer);
    endless.at("06T02:00");
    expect(endless.posts()).toEqual([]);
  }
  // One that ended and that T3 gives no word for is over, and no more is said of it.
  const unnamed = mac();
  noCandidate(unnamed);
  unnamed.json("fork-night/2027-01-05/night.json", running);
  const answer = { run: { status: null, endedAt: "2027-01-06T00:30:00.000Z" } };
  put(NodePath.join(unnamed.home, "run-answer"), JSON.stringify(answer));
  unnamed.at("06T02:00");
  expect(told(unnamed)).toEqual(["Last night stopped at build: its run is over."]);
  // A run that is paused has no end: T3 goes on with it by itself, up to three times, and how the night ends is told then.
  const paused = mac();
  noCandidate(paused);
  paused.json("fork-night/2027-01-05/night.json", running);
  runIs(paused, "paused");
  paused.at("06T02:00");
  expect(paused.posts()).toEqual([]);
  paused.json("fork-night/2027-01-05/night.json", {
    state: "held",
    step: "gate",
    run: "r1",
    why: "two tests are red",
  });
  paused.at("06T02:10");
  expect(told(paused)).toEqual(["Last night stopped at gate: two tests are red."]);
  // One that is still paused at 10:00 is not ready, as one that runs, and may wait for a person: it is said.
  const resting = mac();
  noCandidate(resting);
  resting.json("fork-night/2027-01-05/night.json", running);
  runIs(resting, "paused");
  resting.at("06T10:00");
  expect(told(resting)).toEqual([
    "Last night was not ready by 10:00, at build: its run is paused.",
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
  one.says(`You can talk to it now. (${commits.feature.slice(0, 11)})`);
  one.at("06T06:40");
  one.ends("06T10:00", "FAILED", "T3 was in use until 10:00", false);
  one.at("06T10:00");
  const [first = ""] = told(one);
  expect(first).toContain("Build 7026 is ready and waits for tomorrow: T3 was in use until 10:00.");
  expect(first).toContain("**What it brings**\n\nT3 Code build 7026 (before: 7000): ");
  // Its list is owed from what ran at the first start.
  expect(one.read(".t3/fork-night/told")).toBe(`${commits.runs}\n`);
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
  one.says(`You can talk to it now. (${commits.feature.slice(0, 11)})`);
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
  asleep.at("06T05:00");
  asleep.at("06T12:00");
  expect(told(asleep)[0]).toContain(
    "waits for tomorrow: this job did not run from 06:40 to 10:00, as this Mac was off or asleep, the nights were off, or it broke.",
  );
  const one = mac();
  put(NodePath.join(one.home, "installer-refuses"), "");
  one.at("06T09:50");
  one.at("06T10:00");
  expect(told(one)[0]).toContain("waits for tomorrow: another one runs.");
  const killed = mac();
  killed.at("06T06:40");
  // Its lock names a process that is another one by now.
  killed.holds(`${process.pid} Mon Jan 1 00:00:00 2024`);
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
  expect(one.installs().slice(1)).toEqual([again("06T13:00")]);
  expect(told(one)).toEqual([
    "Build 7026 was cut off on its way in; that is put right as soon as no agent works.",
  ]);
  one.at("07T03:30");
  expect(one.installs()).toHaveLength(2);
  one.at("07T03:40");
  expect(one.installs().slice(2)).toEqual([again("07T06:40")]);
  one.at("07T06:30");
  expect(one.installs()).toHaveLength(3);
  // With T3 half in it is told at once, whatever is known of the night.
  const early = mac();
  early.json("fork-night/2027-01-05/night.json", { state: "running", step: "build", run: "r1" });
  runIs(early, "running");
  early.at("06T06:40");
  put(NodePath.join(early.work, "run/to"), `${BUILD}\n`);
  early.at("06T06:50");
  expect(told(early)).toEqual([
    "Build 7026 was cut off on its way in; that is put right as soon as no agent works.",
  ]);
  // The same thread hears how it ended, if it is still that night.
  const same = mac();
  same.at("06T09:50");
  put(NodePath.join(same.work, "run/to"), `${BUILD}\n`);
  same.at("06T10:00");
  NodeFS.rmSync(NodePath.join(same.work, "run"), { recursive: true });
  // A job that finds its build in already names that build as what ran before.
  same.ends("06T10:20", "SUCCESS", `installed ${BUILD}; our screens show`, true, BUILD, {
    from: BUILD,
  });
  same.at("06T10:30");
  const [, second] = same.posts();
  expect(second?.command).toBe("thread send th1 -");
  expect(second?.text).toMatch(
    /^Build 7026 is in since 10:20\.\n\nT3 Code build 7026 \(before: 7000\): /,
  );
  // An archived thread takes no message, though T3 shows it: the end gets a thread of its own.
  const archived = mac();
  archived.at("06T09:50");
  put(NodePath.join(archived.work, "run/to"), `${BUILD}\n`);
  archived.at("06T10:00");
  NodeFS.rmSync(NodePath.join(archived.work, "run"), { recursive: true });
  archived.says("", null, "assistant", { archived: true });
  archived.ends("06T10:20", "SUCCESS", IN, true, BUILD, { from: BUILD });
  archived.at("06T10:30");
  expect(archived.posts()[1]?.command).toMatch(
    /^thread start .* --title 2027-01-05: Build 7026 is in since 10:20 /,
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
  // The result that lies there is the last job's, and names no install that a hand began since.
  expect(told(one)[0]).toBe(`An install is unfinished, and no night puts that right. ${REPAIR}`);
  const named = mac();
  put(NodePath.join(named.work, "run/to"), "0.1.19-fork.20270104.7001.1\n");
  named.at("06T06:40");
  expect(told(named)[0]).toBe(
    `An install of 0.1.19-fork.20270104.7001.1 is unfinished, and no night puts that right. ${REPAIR}`,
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
  // Nor is it said to wait: the morning's news is the build that went back.
  one.at("06T10:00");
  expect(one.posts()).toHaveLength(1);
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
  expect(down(one)).toBe(
    "Build 7026 is half in, and an agent must put that right now: T3 needs you: its new version does not answer.\nT3 does not answer\n",
  );
  one.at("06T07:20");
  expect(one.installs()).toHaveLength(1);
  NodeFS.rmSync(NodePath.join(one.home, "t3-refuses"));
  // The next morning too, for as long as it is so.
  one.at("07T06:40");
  one.at("07T10:00");
  expect(one.installs()).toHaveLength(1);
  // What T3 did not take is told a day late.
  expect(told(one)).toEqual([
    "Build 7026 is half in, and an agent must put that right now: T3 needs you: its new version does not answer.",
    "Last night did not start: workflows are on and its file is there, so its list of runs may say why.",
  ]);
  // The night after says it once more, for as long as it is so.
  one.at("07T22:00");
  expect(told(one)[2]).toBe(
    `An install of ${BUILD} is unfinished, and no night puts that right. When no agent works, run: ~/repos/t3code/scripts/fork/official.sh repair`,
  );
  expect(one.posts().map(({ command }) => command.split(" ").slice(0, 3))).toEqual([
    ["thread", "start", "--json"],
    ["thread", "send", "th1"],
    ["thread", "start", "--json"],
  ]);
  // Half in is said only of its own build: an install that was stopped before that names none.
  const stopped = mac();
  stopped.at("06T06:40");
  put(NodePath.join(stopped.work, "stopped"), "");
  stopped.ends("06T07:01", "FAILED", "an install was stopped half way");
  stopped.at("06T07:10");
  expect(told(stopped)).toEqual([
    "Build 7026 did not go in, and T3 is not as it was: an agent must put that right now: an install was stopped half way.",
  ]);
});

it("tells an end that T3 took no message of as it is by then: its build ran until the owner put in another", () => {
  const one = mac();
  one.at("06T06:40");
  put(NodePath.join(one.work, "run/to"), `${BUILD}\n`);
  one.json("runtime/service-state.json", { activeVersion: BUILD });
  one.ends("06T07:01", "FAILED", "T3 needs you: its new version does not answer");
  put(NodePath.join(one.home, "t3-refuses"), "");
  one.at("06T07:10");
  expect(JSON.parse(stateOf(one, "install.json"))).toMatchObject({ ended: { kind: "half" } });
  // A repair finished that install, and the owner put a newer build in by hand since.
  NodeFS.rmSync(NodePath.join(one.work, "run"), { recursive: true });
  one.json("runtime/service-state.json", {
    activeVersion: "0.1.19-fork.20270105.7030.20270106020000",
  });
  put(NodePath.join(one.work, "previous/from"), `${BUILD}\n`);
  NodeFS.rmSync(NodePath.join(one.home, "t3-refuses"));
  one.at("06T07:20");
  expect(told(one)[0]).toMatch(
    /^Build 7026 went in, though its installer did not finish it, and build 7030 runs now\. The installer says: T3 needs you: its new version does not answer\.\n/,
  );
});

const SAYS = "The installer says: T3 needs you: its new version does not answer.";
/** Its install ended half in, and T3 took no message of that. */
const endedHalf = () => {
  const one = mac();
  one.at("06T06:40");
  put(NodePath.join(one.work, "run/to"), `${BUILD}\n`);
  one.json("runtime/service-state.json", { activeVersion: BUILD });
  one.ends("06T07:01", "FAILED", "T3 needs you: its new version does not answer");
  put(NodePath.join(one.home, "t3-refuses"), "");
  one.at("06T07:10");
  expect(JSON.parse(stateOf(one, "install.json"))).toMatchObject({ ended: { kind: "half" } });
  NodeFS.rmSync(NodePath.join(one.home, "t3-refuses"));
  // A repair finished that install.
  NodeFS.rmSync(NodePath.join(one.work, "run"), { recursive: true });
  return one;
};
it("never says that a build did not go in where it ran, or where nobody here knows whether it did", () => {
  const newer = (build: number) => `0.1.19-fork.20270105.${build}.20270106020000`;
  // Another install was cut off before the next tick: the build runs, and the same letter says that an
  // install is unfinished, in place of the word to open the app.
  const RUNS_HALF = `Build 7026 runs, though its installer did not finish it. ${SAYS} An install is unfinished, and no night puts that right. ${REPAIR}`;
  const cut = endedHalf();
  put(NodePath.join(cut.work, "stopped"), "");
  // While T3 takes no message, the file says both for the Board.
  put(NodePath.join(cut.home, "t3-refuses"), "");
  cut.at("06T07:20");
  expect(down(cut)).toBe(`${RUNS_HALF}\nT3 does not answer\n`);
  NodeFS.rmSync(NodePath.join(cut.home, "t3-refuses"));
  cut.at("06T07:30");
  // Its changes are listed, as for every build that went in.
  expect(told(cut)[0]?.startsWith(`${RUNS_HALF}\n`)).toBe(true);
  cut.at("06T07:40");
  expect(told(cut)).toHaveLength(1);
  // While someone's installer works, nothing is unfinished yet: neither that line, nor the word to open
  // the app.
  const works = endedHalf();
  put(NodePath.join(works.work, "run/to"), `${newer(7030)}\n`);
  works.holds(`${process.pid} ${beganOf(process.pid)}`);
  works.at("06T07:20");
  expect(told(works)[0]?.split("\n")[0]).toBe(
    `Build 7026 runs, though its installer did not finish it. ${SAYS}`,
  );
  // So where the owner put in another build since, and an install after that was cut off.
  const moved = endedHalf();
  moved.json("runtime/service-state.json", { activeVersion: newer(7030) });
  put(NodePath.join(moved.work, "previous/from"), `${BUILD}\n`);
  put(NodePath.join(moved.work, "stopped"), "");
  moved.at("06T07:20");
  expect(told(moved)[0]).toMatch(
    /^Build 7026 went in, though its installer did not finish it, and build 7030 runs now\. The installer says: T3 needs you: its new version does not answer\. An install is unfinished, and no night puts that right\. [^\n]+ repair\n/,
  );
  // The owner put in two builds by hand since: `previous` names the first of them, and no more.
  const twice = endedHalf();
  twice.json("runtime/service-state.json", { activeVersion: newer(7032) });
  put(NodePath.join(twice.work, "previous/from"), `${newer(7030)}\n`);
  twice.at("06T07:20");
  expect(told(twice)).toEqual([
    `Build 7026: its installer did not finish it, and build 7032 runs now. ${SAYS}`,
  ]);
  // So with an install of one of them cut off: that is said with it.
  const both = endedHalf();
  both.json("runtime/service-state.json", { activeVersion: newer(7032) });
  put(NodePath.join(both.work, "previous/from"), `${newer(7030)}\n`);
  put(NodePath.join(both.work, "stopped"), "");
  both.at("06T07:20");
  both.at("06T07:30");
  expect(told(both)).toEqual([
    `Build 7026: its installer did not finish it, and build 7032 runs now. ${SAYS} T3 is not as it was, and an agent must put that right now. ${REPAIR}`,
  ]);
  // A job that was killed at its very end, and is not started again: the same two builds by hand since.
  for (const stopped of [false, true]) {
    const killed = mac();
    killed.at("06T09:50");
    killed.ends("06T09:55", "FAILED", "stopped before it finished", true, BUILD, {
      signal: "TERM",
    });
    NodeFS.rmSync(NodePath.join(killed.nights, "candidates", commits.build, "candidate.json"));
    put(NodePath.join(killed.home, "t3-refuses"), "");
    killed.at("06T10:00");
    const { kind, own } = JSON.parse(stateOf(killed, "install.json")).ended;
    expect([kind, typeof own]).toEqual(["kept", "string"]);
    NodeFS.rmSync(NodePath.join(killed.home, "t3-refuses"));
    killed.json("runtime/service-state.json", { activeVersion: newer(7032) });
    put(NodePath.join(killed.work, "previous/from"), `${newer(7030)}\n`);
    if (stopped) put(NodePath.join(killed.work, "stopped"), "");
    killed.at("06T10:10");
    const unknown = `Build 7026: its installer did not finish it and was not started again (${own}), and build 7032 runs now.`;
    expect(told(killed)).toEqual([
      stopped
        ? `${unknown} T3 is not as it was, and an agent must put that right now. ${REPAIR}`
        : unknown,
    ]);
  }
  // One that two more tries did not put in, and that a repair put in after that.
  const left = mac();
  left.at("06T09:50");
  put(NodePath.join(left.work, "run/to"), `${BUILD}\n`);
  put(NodePath.join(left.home, "installer-refuses"), "");
  for (const time of ["10:00", "10:10"]) left.at(`06T${time}`);
  put(NodePath.join(left.home, "t3-refuses"), "");
  left.at("06T10:20");
  expect(JSON.parse(stateOf(left, "install.json")).ended.kind).toBe("left");
  NodeFS.rmSync(NodePath.join(left.home, "t3-refuses"));
  NodeFS.rmSync(NodePath.join(left.work, "run"), { recursive: true });
  left.json("runtime/service-state.json", { activeVersion: BUILD });
  put(NodePath.join(left.work, "stopped"), "");
  left.at("06T10:30");
  expect(told(left).at(-1)).toMatch(
    /^Build 7026 runs, though its installer did not finish it\. (?:The installer says: [^\n]+?\. )?An install is unfinished, and no night puts that right\. /,
  );
  // What its note knew is said of an end that nobody knows: no night tries a build again that was left.
  const barred = mac();
  barred.at("06T09:50");
  put(NodePath.join(barred.work, "run/to"), `${BUILD}\n`);
  put(NodePath.join(barred.home, "installer-refuses"), "");
  for (const time of ["10:00", "10:10"]) barred.at(`06T${time}`);
  put(NodePath.join(barred.home, "t3-refuses"), "");
  barred.at("06T10:20");
  NodeFS.rmSync(NodePath.join(barred.home, "t3-refuses"));
  NodeFS.rmSync(NodePath.join(barred.work, "run"), { recursive: true });
  barred.json("runtime/service-state.json", { activeVersion: newer(7032) });
  put(NodePath.join(barred.work, "previous/from"), `${newer(7030)}\n`);
  barred.at("06T10:30");
  expect(told(barred).at(-1)).toBe(
    "Build 7026: its installer did not finish it, no night tries it again, and build 7032 runs now.",
  );
  // While what ran before it runs and `previous` is as at its first start, it did not go in, as noted.
  const back = endedHalf();
  back.json("runtime/service-state.json", { activeVersion: RUNS });
  back.at("06T07:20");
  expect(told(back)).toEqual([
    "Build 7026 did not go in: T3 needs you: its new version does not answer. Build 7000 runs as before.",
  ]);
  // `previous` names what ran before it: an installer writes that only once its new server answered, so
  // an install from that version went in since, this one or a later one, and a hand went back.
  const own = endedHalf();
  own.json("runtime/service-state.json", { activeVersion: RUNS });
  put(NodePath.join(own.work, "previous/from"), `${RUNS}\n`);
  own.at("06T07:20");
  expect(told(own)).toEqual([
    `Build 7026: its installer did not finish it, and build 7000 runs now. ${SAYS}`,
  ]);
  // The owner put in another build since and went back to what ran before: `previous` names that other
  // build, so something was put in since the first start, and nobody here knows whether this one ran.
  const round = endedHalf();
  round.json("runtime/service-state.json", { activeVersion: RUNS });
  put(NodePath.join(round.work, "previous/from"), `${newer(7030)}\n`);
  round.at("06T07:20");
  expect(told(round)).toEqual([
    `Build 7026: its installer did not finish it, and build 7000 runs now. ${SAYS}`,
  ]);
});

it("asks for no repair while an installer works, and tells then of an install that it leaves unfinished", () => {
  const other = BUILD.replace("7026", "7030");
  const busy = endedHalf();
  busy.json("runtime/service-state.json", { activeVersion: RUNS });
  put(NodePath.join(busy.work, "run/to"), `${other}\n`);
  busy.holds(`${process.pid} ${beganOf(process.pid)}`);
  busy.at("06T07:20");
  expect(told(busy)).toEqual([
    "Build 7026 did not go in, and T3 is not as it was: an installer is at work: T3 needs you: its new version does not answer.",
  ]);
  busy.holds("");
  busy.at("06T07:30");
  expect(told(busy).slice(1)).toEqual([
    `An install of ${other} is unfinished, and no night puts that right. ${REPAIR}`,
  ]);
  // So where that installer puts right this build's own install, which is half in.
  const mends = endedHalf();
  put(NodePath.join(mends.work, "run/to"), `${BUILD}\n`);
  mends.holds(`${process.pid} ${beganOf(process.pid)}`);
  mends.at("06T07:20");
  expect(told(mends)).toEqual([
    "Build 7026 is half in, and an installer is at work: T3 needs you: its new version does not answer.",
  ]);
  // So for an end that nobody knows, which says of T3 what one that went back or was left or kept does.
  const lost = endedHalf();
  lost.json("runtime/service-state.json", { activeVersion: BUILD.replace("7026", "7032") });
  put(NodePath.join(lost.work, "run/to"), `${other}\n`);
  lost.holds(`${process.pid} ${beganOf(process.pid)}`);
  lost.at("06T07:20");
  expect(told(lost)).toEqual([
    `Build 7026: its installer did not finish it, and build 7032 runs now. ${SAYS} T3 is not as it was, and an installer is at work.`,
  ]);
});

it("gives T3's own words for a letter that it refused unread, and the error's for a T3 that never ran", () => {
  const one = mac();
  // Longer than a pipe takes (64 KB): T3 ends before it read the whole, and the write to it fails (EPIPE).
  const night = {
    state: "candidate",
    step: "candidate",
    run: "r1",
    notes: ["long ".repeat(20_000)],
  };
  one.json("fork-night/2027-01-05/night.json", night);
  put(NodePath.join(one.home, "t3-refuses"), "");
  installed(one);
  expect(down(one)).toBe("Build 7026 is in since 07:01.\nT3 does not answer\n");
  const t3 = NodePath.join(one.home, ".t3/bin/t3");
  NodeFS.rmSync(t3);
  one.at("06T07:20");
  expect(down(one)).toBe(`Build 7026 is in since 07:01.\nspawnSync ${t3} ENOENT\n`);
});

it("leaves what it could not tell for the Board, and tells it at the next tick", () => {
  const one = mac();
  put(NodePath.join(one.home, "t3-refuses"), "");
  installed(one);
  expect(down(one)).toBe("Build 7026 is in since 07:01.\nT3 does not answer\n");
  NodeFS.rmSync(NodePath.join(one.home, "t3-refuses"));
  const open = one.read(".t3/fork-night/install.json");
  expect(JSON.parse(open)).toMatchObject({ ended: { kind: "in", gone: [] } });
  one.at("06T07:20");
  expect(told(one)).toHaveLength(1);
  expect(NodeFS.existsSync(NodePath.join(one.nights, "t3-down"))).toBe(false);
  // Killed between the note of the letter and the end of the file: the end is not told twice.
  put(NodePath.join(one.nights, "install.json"), open);
  one.at("06T07:30");
  expect(one.posts()).toHaveLength(1);
  expect(one.read(".t3/fork-night/install.json")).toBe("");
  // A message that T3 did not take into the thread there is, is sent again: a line of the install, and
  // the word that there is no short version.
  put(NodePath.join(one.work, "stopped"), "");
  put(NodePath.join(one.home, "t3-is-slow"), "");
  one.at("06T07:40");
  expect(one.read(".t3/fork-night/t3-down")).toContain("is unfinished");
  NodeFS.rmSync(NodePath.join(one.home, "t3-is-slow"));
  one.at("06T07:50");
  expect(
    one.posts().map(({ command, text }) => `${command.split(" ")[1]} ${text.slice(0, 13)}`),
  ).toEqual([
    "start Build 7026 is",
    "send An install is",
    "send There is no s",
    "send An install is",
    "send There is no s",
  ]);
});

it("leaves no tick when it broke, and says so for the Board", () => {
  const one = mac();
  put(NodePath.join(one.night, "morning.json"), "{");
  const { status } = tick(one.home, "2027-01-06T07:00");
  expect(status).toBe(1);
  expect(one.read(".t3/fork-night/tick")).toBe("");
  expect(one.read(".t3/fork-night/t3-down")).toMatch(
    new RegExp(`^${secondsAt("2027-01-06T07:00")}\nThe job that reports the nights broke: `),
  );
  // Beside what is owed, and once however often it breaks. A file of before the time gets that of now.
  put(NodePath.join(one.nights, "t3-down"), "Build 7026 is half in.\nT3 does not answer\n");
  for (const time of ["07:10", "07:20"]) tick(one.home, `2027-01-06T${time}`);
  expect(one.read(".t3/fork-night/t3-down")).toMatch(
    new RegExp(
      `^${secondsAt("2027-01-06T07:10")}\nBuild 7026 is half in\\.\nT3 does not answer\nThe job that reports the nights broke: [^\n]+\n$`,
    ),
  );
});

it("keeps in the first line of t3-down the time of the tick that first wrote it, for as long as it stands", () => {
  const one = mac();
  const since = () => stateOf(one, "t3-down").split("\n")[0];
  put(NodePath.join(one.home, "t3-refuses"), "");
  installed(one);
  one.at("06T07:20");
  expect([since(), down(one)]).toEqual([
    String(secondsAt("2027-01-06T07:10")),
    "Build 7026 is in since 07:01.\nT3 does not answer\n",
  ]);
  // A tick that breaks adds its error and leaves the time.
  const broken = NodePath.join(one.nights, "2027-01-04/morning.json");
  put(broken, "{");
  expect(tick(one.home, "2027-01-06T07:30").status).toBe(1);
  expect([since(), down(one)]).toEqual([
    String(secondsAt("2027-01-06T07:10")),
    expect.stringMatching(
      /^Build 7026 is in since 07:01\.\nT3 does not answer\nThe job that reports the nights broke: /,
    ),
  ]);
  NodeFS.rmSync(broken);
  NodeFS.rmSync(NodePath.join(one.home, "t3-refuses"));
  one.at("06T07:40");
  expect(stateOf(one, "t3-down")).toBe("");
  // It went, and comes back with the time of the tick that writes it anew.
  put(NodePath.join(one.work, "stopped"), "");
  put(NodePath.join(one.home, "t3-refuses"), "");
  one.at("06T07:50");
  expect(since()).toBe(String(secondsAt("2027-01-06T07:50")));
});

it("tells that T3 is half in, though nobody can read its database", () => {
  const one = mac();
  one.at("06T06:40");
  put(NodePath.join(one.work, "run/to"), `${BUILD}\n`);
  one.json("runtime/service-state.json", { activeVersion: BUILD });
  one.ends("06T07:01", "FAILED", "T3 needs you: its new version does not answer");
  NodeFS.writeFileSync(one.database, "no database");
  one.at("06T07:10");
  // No agent is known to ask before it acts, so the installer's words stay in their file.
  expect(told(one)).toEqual([
    "Build 7026 is half in, and an agent must put that right now: see ~/.t3/fork-install/result.json.",
  ]);
  // Where a list is owed, that is the reason given, and not that the project is off Supervised: it is on.
  const listed = mac();
  listed.at("06T06:40");
  listed.ends("06T07:01", "SUCCESS", IN);
  put(NodePath.join(listed.work, "stopped"), "");
  NodeFS.writeFileSync(listed.database, "no database");
  listed.at("06T07:10");
  expect(told(listed)[0]?.split("\n\n")[1]).toBe(
    `No list: T3's database could not be read, so nobody knows whether the project of ${listed.clone} is on Supervised, and its agent must not read upstream's words otherwise.`,
  );
});

it("reads a night's file once more where its run ended since the first look", () => {
  const one = mac();
  noCandidate(one);
  one.json("fork-night/2027-01-05/night.json", { state: "running", step: "pick", run: "r1" });
  runIs(one, "completed");
  // The run's last word, written between this job's look at the file and its question to T3.
  const ends = NodePath.join(one.home, "night-ends");
  put(ends, JSON.stringify({ state: "nothing", step: "pick", run: "r1" }));
  one.at("06T01:10");
  expect([one.posts(), NodeFS.existsSync(ends)]).toEqual([[], false]);
  // A run that is paused wrote no last word: its file is as the first look found it.
  const paused = mac();
  noCandidate(paused);
  paused.json("fork-night/2027-01-05/night.json", { state: "running", step: "pick", run: "r1" });
  runIs(paused, "paused");
  const held = { state: "held", step: "gate", run: "r1", why: "two tests are red" };
  put(NodePath.join(paused.home, "night-ends"), JSON.stringify(held));
  paused.at("06T01:10");
  expect(paused.posts()).toEqual([]);
  // An earlier night's run is over: T3 is not asked for it at every tick.
  const earlier = mac();
  noCandidate(earlier);
  earlier.json("fork-night/2027-01-05/night.json", { state: "running", step: "pick", run: "r1" });
  earlier.json("fork-night/2027-01-05/morning.json", { said: ["night"] });
  runIs(earlier, "completed");
  put(NodePath.join(earlier.home, "night-ends"), "{}");
  earlier.at("07T01:10");
  expect(NodeFS.existsSync(NodePath.join(earlier.home, "night-ends"))).toBe(true);
});

it("tries a build in the night after one whose install ended before 22:00, whenever that end was noted", () => {
  const one = mac();
  one.at("06T09:50");
  one.ends("06T09:58", "SUCCESS", IN);
  const builds = `${RUNS} ${commits.runs}\n${BUILD} ${commits.build}\n`;
  put(NodePath.join(one.home, "repos/t3code/.git/fork-builds"), builds);
  one.at("06T22:10");
  expect(told(one)[0]).toMatch(/^Build 7026 is in since 09:58\.\n/);
  const newer = one
    .git("commit-tree", `${commits.build}^{tree}`, "-p", commits.build, "-m", "newer")
    .trim();
  one.git("push", "-q", "origin", `${newer}:fork/main`);
  const version = BUILD.replace("7026", "7030");
  one.candidate(newer, version);
  one.at("07T06:40");
  expect(one.installs()).toHaveLength(2);
  expect(one.installs()[1]).toContain(version);
});

it("tells of an install that is half in each time it comes about, and not in the words of a build that went in", () => {
  const one = mac();
  // The night's notes go with its first message, and with no later one.
  const night = {
    state: "candidate",
    step: "candidate",
    run: "r1",
    notes: ["All reviews are in."],
  };
  one.json("fork-night/2027-01-05/night.json", night);
  one.at("06T06:40");
  one.ends("06T07:01", "SUCCESS", IN);
  // Someone's own install, cut off since.
  put(NodePath.join(one.work, "stopped"), "");
  one.at("06T07:10");
  const half = `An install is unfinished, and no night puts that right. ${REPAIR}`;
  // The end's own letter says it, and no second one.
  expect(told(one)[0]?.split("\n\n").slice(0, 2)).toEqual([
    `Build 7026 is in since 07:01. ${half}`,
    "All reviews are in.",
  ]);
  one.says(`You can talk to it now. (${commits.feature.slice(0, 11)})`);
  one.at("06T07:20");
  one.at("06T07:30");
  expect(told(one).slice(1)).toEqual([]);
  NodeFS.rmSync(NodePath.join(one.work, "stopped"));
  one.at("06T07:40");
  put(NodePath.join(one.work, "stopped"), "");
  one.at("06T07:50");
  expect(told(one).slice(1)).toEqual([half]);
});

it("holds nothing against a build whose first job changed nothing, though someone's install is half in by then", () => {
  const one = mac();
  one.at("06T06:40");
  one.ends("06T06:50", "FAILED", "T3 was in use", false);
  put(NodePath.join(one.work, "stopped"), "");
  one.at("06T07:00");
  expect(told(one)).toEqual([`An install is unfinished, and no night puts that right. ${REPAIR}`]);
  expect([stateOf(one, "undone"), one.waits(), stateOf(one, "install.json")]).toEqual([
    "",
    true,
    "",
  ]);
});

it("starts an install again that left nothing half in only from 06:40 to 22:00", () => {
  const cut = (one: Mac) => {
    one.at("06T09:50");
    one.ends("06T09:55", "FAILED", "stopped before it finished", true, BUILD, { signal: "TERM" });
  };
  const one = mac();
  cut(one);
  // A start waits up to three hours for the agents, and would reach a quiet window from these.
  for (const time of ["06T22:00", "07T03:40", "07T06:39"]) one.at(time);
  expect(one.installs()).toHaveLength(1);
  one.at("07T06:40");
  expect(one.installs().slice(1)).toEqual([again("07T09:40")]);
  const evening = mac();
  cut(evening);
  evening.at("06T21:50");
  expect(evening.installs().slice(1)).toEqual([again("07T00:50")]);
});

it("keeps an install open that GitHub gave no answer for, while the morning lasts", () => {
  const one = mac();
  one.at("06T06:40");
  one.ends("06T06:45", "FAILED", "stopped before it finished", true, BUILD, { signal: "TERM" });
  const [origin, gone] = ["origin.git", "gone.git"].map((name) => NodePath.join(one.home, name));
  NodeFS.renameSync(String(origin), String(gone));
  one.at("06T06:50");
  expect([one.installs().length, one.posts()]).toEqual([1, []]);
  expect(JSON.parse(stateOf(one, "install.json")).ended).toBeUndefined();
  NodeFS.renameSync(String(gone), String(origin));
  one.at("06T07:00");
  expect(one.installs().slice(1)).toEqual([again("06T10:00")]);
});

it("takes a short version for good where only the list has a problem of its own", () => {
  const one = mac();
  const folder = NodePath.join(one.home, "scripts");
  NodeFS.cpSync(import.meta.dirname, folder, { recursive: true });
  // A list that says of itself that it is incomplete: changes.ts ends with 1 then, whatever it was asked.
  const changes = NodePath.join(folder, "changes.ts");
  const source = NodeFS.readFileSync(changes, "utf8");
  expect(source).toContain("return missing + extra === 0");
  NodeFS.writeFileSync(changes, source.replace("return missing + extra === 0", "return false"));
  const at = (time: string) =>
    expect(tick(one.home, `2027-01-${time}`, {}, NodePath.join(folder, "morning.ts"))).toEqual({
      status: 0,
      stderr: "",
    });
  at("06T06:40");
  one.ends("06T07:01", "SUCCESS", IN);
  at("06T07:10");
  expect(told(one)[0]).toMatch(/^Build 7026 is in since 07:01\.\n\nThis list is incomplete: /);
  one.says(`You can talk to it now. (${commits.feature.slice(0, 11)})`);
  at("06T07:20");
  expect(one.posts()).toHaveLength(1);
  expect(JSON.parse(stateOf(one, "2027-01-05/morning.json")).asked).toBeUndefined();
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
      "whose archive is gone",
      (one: Mac) =>
        NodeFS.rmSync(
          NodePath.join(
            one.nights,
            "candidates",
            commits.build,
            `release/t3-${BUILD}-darwin-arm64.tar.gz`,
          ),
        ),
      "its archive is not there",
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
  // Not before the night is known: what only waits goes with how the night went, in one message.
  const early = mac();
  early.git("push", "-qf", "origin", "before:fork/main");
  early.git("update-ref", "refs/remotes/origin/fork/main", "fork/main");
  put(NodePath.join(early.nights, "on"), "");
  early.json("fork-night/2027-01-05/night.json", { state: "running", step: "build", run: "r1" });
  runIs(early, "running");
  early.at("06T04:00");
  expect(early.posts()).toEqual([]);
});

it("names what is gone since the install first, and asks about it", () => {
  const one = mac();
  // No key: its loss is none.
  put(NodePath.join(one.t3, "userdata/secrets/scratch.tmp"), "");
  one.at("06T06:40");
  one.ends("06T07:01", "SUCCESS", `installed ${BUILD}; our screens do not show`);
  NodeFS.rmSync(NodePath.join(one.t3, "userdata/secrets/scratch.tmp"));
  NodeFS.rmSync(NodePath.join(one.t3, "userdata/secrets/peer-link-1.bin"));
  one.json("userdata/settings.json", {
    projectSettingsOverrides: { p1: { defaultRuntimeMode: "approval-required" } },
  });
  const db = new NodeSqlite.DatabaseSync(one.database);
  db.exec("DELETE FROM auth_sessions");
  db.close();
  one.at("06T07:10");
  expect(told(one)[0]).toMatch(
    /^Gone since the install: the setting workflowsEnabled, the key peer-link-1\.bin, the sign-in of Phone s1, the sign-in of tablet s5, the sign-in of Run \?this\?\? now\? and then more words than the name of any de s7\. Build 7026 is in since 07:01\. The installer says: installed \S+; our screens do not show\.\n/,
  );
  expect(told(one)[0]).toMatch(
    /\*\*For you to decide:\*\* Something is gone since the install\. Shall an agent look into it now\?$/,
  );
  // The key that signs devices in and the one that alerts phones are named as a Mac's link is.
  for (const key of ["server-signing-key.bin", "fork-web-push-vapid.bin"]) {
    const keyed = mac();
    put(NodePath.join(keyed.t3, "userdata/secrets", key), "");
    keyed.at("06T06:40");
    keyed.ends("06T07:01", "SUCCESS", IN);
    NodeFS.rmSync(NodePath.join(keyed.t3, "userdata/secrets", key));
    keyed.at("06T07:10");
    expect(told(keyed)[0]).toMatch(
      new RegExp(
        `^Gone since the install: the key ${key.replace(".", "\\.")}\\. Build 7026 is in `,
      ),
    );
  }
});

it("gives no list to an agent that may act unasked, and owes it to the next one", () => {
  const one = mac();
  one.json("userdata/settings.json", { workflowsEnabled: true });
  installed(one);
  expect(told(one)).toEqual([
    `Build 7026 is in since 07:01.\n\nNo list: the project of ${one.clone} is not on Supervised, and its agent must not read upstream's words otherwise.`,
  ]);
  expect(one.posts()[0]?.text).toContain(FOR_AGENT);
  // The next list begins at what ran before this build.
  expect(one.read(".t3/fork-night/told")).toBe(`${commits.runs}\n`);
  const mode = (defaultRuntimeMode: string) => ({ defaultRuntimeMode });
  const list = (settings: Record<string, unknown>) => {
    const other = mac();
    other.json("userdata/settings.json", { workflowsEnabled: true, ...settings });
    installed(other);
    return !told(other)[0]?.includes("No list: ");
  };
  expect(list(mode("approval-required"))).toBe(true);
  // Any other mode lets its agent act unasked, and not only the widest.
  for (const other of ["full-access", "auto", "auto-accept-edits"]) {
    const its = { projectSettingsOverrides: { p1: mode(other) } };
    expect(list({ ...mode("approval-required"), ...its })).toBe(false);
    expect(list(mode(other))).toBe(false);
  }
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
  // A list that changes.ts refuses is none, and what it said is told.
  const lost = mac();
  put(NodePath.join(lost.nights, "told"), "0".repeat(40));
  installed(lost);
  expect(told(lost)[0]).toMatch(/^Build 7026 is in since 07:01\.\n\nNo list: .*0000000/);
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
  runIs(one, "running");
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

/** When a process began, as the installers' lock names it. */
const beganOf = (pid: number): string =>
  NodeChildProcess.execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
    env: { LC_ALL: "C", TZ: "UTC" },
  })
    .trim()
    .replace(/ +/g, " ");
const again = (time: string) =>
  `--official --version ${BUILD} --until ${secondsAt(`2027-01-${time}`)}`;
const IN = `installed ${BUILD}; our screens show`;
const REPAIR = "When no agent works, run: ~/repos/t3code/scripts/fork/official.sh repair";
const stateOf = (one: Mac, name: string) => one.read(`.t3/fork-night/${name}`);
/** `t3-down` after its first line, which is a time. */
const down = (one: Mac) => stateOf(one, "t3-down").replace(/^\d+\n/, "");

it("settles and tells after 22:00 what ended while this Mac slept", () => {
  const failed = mac();
  failed.at("06T09:50");
  failed.ends("06T09:58", "FAILED", "the server did not answer");
  failed.at("06T22:10");
  expect(told(failed)).toEqual([
    "Build 7026 did not go in: the server did not answer. Build 7000 runs as before.",
  ]);
  expect(stateOf(failed, "undone")).toBe(`${commits.build}\n`);
  expect(failed.waits()).toBe(false);
  expect(stateOf(failed, "install.json")).toBe("");
  failed.at("07T06:40");
  expect(failed.installs()).toHaveLength(1);

  const went = mac();
  went.at("06T09:50");
  expect(JSON.parse(stateOf(went, "install.json"))).toMatchObject({
    build: { commit: commits.build, version: BUILD },
    from: { version: RUNS, commit: commits.runs },
    tries: 1,
    old: null,
  });
  went.ends("06T09:58", "SUCCESS", IN);
  went.at("06T22:10");
  expect(told(went)[0]).toMatch(
    /^Build 7026 is in since 09:58\.\n\nT3 Code build 7026 \(before: 7000\): /,
  );
  expect(went.posts()[0]?.command).toContain("--title 2027-01-06: Build 7026 is in since 09:58 ");
  expect(stateOf(went, "last")).toBe(`${BUILD}\n`);
  expect(stateOf(went, "install.json")).toBe("");
});

it("names what an install lost, though it was started again in between and ended in another night", () => {
  const one = mac();
  one.at("06T09:50");
  put(NodePath.join(one.work, "run/to"), `${BUILD}\n`);
  NodeFS.rmSync(NodePath.join(one.t3, "userdata/secrets/peer-link-1.bin"));
  one.at("06T10:00");
  expect(one.installs()).toHaveLength(2);
  NodeFS.rmSync(NodePath.join(one.work, "run"), { recursive: true });
  one.ends("06T22:20", "SUCCESS", IN, true, BUILD, { pid: 7 });
  one.at("06T22:30");
  expect(told(one)[1]).toMatch(
    /^Gone since the install: the key peer-link-1\.bin\. Build 7026 is in since 22:20\.\n/,
  );
});

it("puts nothing in after the owner went back, though no tick saw the newer build run", () => {
  const one = mac();
  one.at("06T06:40");
  one.ends("06T07:01", "SUCCESS", IN);
  // Back on the old build before the next tick.
  one.json("runtime/service-state.json", { activeVersion: RUNS });
  one.at("06T07:10");
  expect(one.installs()).toHaveLength(1);
  expect(told(one)[0]).toMatch(/^Build 7026 went in at 07:01, and build 7000 runs now\.\n/);
  expect(stateOf(one, "last")).toBe(`${BUILD}\n`);
  expect(one.waits()).toBe(false);

  // A build of the owner's own ran, and they went back from it: the installer keeps its name.
  const hand = mac();
  put(NodePath.join(hand.work, "previous/from"), "0.1.19-fork.20270105.7030.20270106020000\n");
  hand.at("06T06:40");
  hand.at("06T10:00");
  expect(hand.installs()).toEqual([]);
  expect(told(hand)[0]).toContain(
    "waits for tomorrow: you went back to build 7000, so no night puts anything in until you install a newer one by hand.",
  );
});

it("tells how an install ended at once, whatever is known of the night", () => {
  const one = mac();
  one.json("fork-night/2027-01-05/night.json", {
    state: "running",
    step: "build",
    run: "r1",
    notes: ["A note of the night."],
  });
  runIs(one, "running");
  one.at("06T06:40");
  put(NodePath.join(one.work, "run/to"), `${BUILD}\n`);
  one.ends("06T07:01", "FAILED", "T3 needs you: its new version does not answer");
  one.at("06T07:10");
  expect(told(one)).toEqual([
    "Build 7026 is half in, and an agent must put that right now: T3 needs you: its new version does not answer.",
  ]);
  expect(NodeFS.existsSync(NodePath.join(one.nights, "t3-down"))).toBe(false);
  // The night's own line follows when it is known, in the same thread.
  one.at("06T07:20");
  one.at("06T10:00");
  expect(one.posts().slice(1)).toEqual([
    {
      command: "thread send th1 -",
      text: expect.stringMatching(
        /^Last night was not ready by 10:00, at build\.\n\nA note of the night\.\n\nNights: /,
      ),
    },
  ]);
});

it("tells of an install that was cut off and does not start again, and leaves it after two more tries", () => {
  const one = mac();
  one.at("06T09:50");
  put(NodePath.join(one.work, "run/to"), `${BUILD}\n`);
  put(NodePath.join(one.home, "installer-refuses"), "");
  one.at("06T10:00");
  expect(told(one)).toEqual([
    "Build 7026 was cut off on its way in, and its installer did not start again: another one runs.",
  ]);
  one.at("06T10:10");
  expect(one.posts()).toHaveLength(1);
  one.at("06T10:20");
  expect(told(one)[1]).toBe(
    `Build 7026 was cut off on its way in, and two more tries did not put it in: another one runs. No night tries it again. T3 is not as it was, and an agent must put that right now. ${REPAIR}`,
  );
  expect(stateOf(one, "undone")).toBe(`${commits.build}\n`);
  expect([one.installs().length, one.waits()]).toEqual([1, false]);
  one.at("06T10:30");
  expect(one.posts()).toHaveLength(2);
  // A start that comes about after all is no longer one that did not.
  const later = mac();
  later.at("06T09:50");
  put(NodePath.join(later.work, "run/to"), `${BUILD}\n`);
  put(NodePath.join(later.home, "installer-refuses"), "");
  later.at("06T10:00");
  NodeFS.rmSync(NodePath.join(later.home, "installer-refuses"));
  later.at("06T10:10");
  expect([later.installs().length, JSON.parse(stateOf(later, "install.json")).stuck]).toEqual([
    2,
    undefined,
  ]);
});

it("tells how a night went that was held back after a letter of an install that did not start again", () => {
  const one = mac();
  one.json("fork-night/2027-01-05/night.json", { state: "running", step: "review", run: "r1" });
  runIs(one, "running");
  one.at("06T06:40");
  put(NodePath.join(one.work, "run/to"), `${BUILD}\n`);
  put(NodePath.join(one.home, "installer-refuses"), "");
  one.at("06T06:50");
  // That letter said nothing of the night, which still ran.
  expect(told(one)).toEqual([
    "Build 7026 was cut off on its way in, and its installer did not start again: another one runs.",
  ]);
  const held = { state: "held", step: "gate", run: "r1", why: "two tests are red" };
  one.json("fork-night/2027-01-05/night.json", held);
  runIs(one, "completed");
  one.at("06T07:00");
  expect(told(one)[1]).toBe("Last night stopped at gate: two tests are red.");
  expect(JSON.parse(stateOf(one, "2027-01-05/morning.json")).said).toEqual(["stuck", "night"]);
});

it("starts again what a signal ended, twice at most, and holds nothing against the build until then", () => {
  const one = mac();
  one.at("06T06:40");
  const stopped = (time: string, pid: number) =>
    one.ends(time, "FAILED", "stopped before it finished; read the log", true, BUILD, {
      signal: "TERM",
      pid,
    });
  stopped("06T06:45", 11);
  one.at("06T06:50");
  expect(one.installs().slice(1)).toEqual([again("06T09:50")]);
  expect([stateOf(one, "undone"), one.posts(), one.waits()]).toEqual(["", [], true]);
  stopped("06T06:55", 12);
  one.at("06T07:00");
  expect(one.installs()).toHaveLength(3);
  stopped("06T07:05", 13);
  one.at("06T07:10");
  one.at("06T07:20");
  expect(one.installs()).toHaveLength(3);
  expect(told(one)).toEqual([
    "Build 7026 was cut off on its way in, and two more tries did not put it in. No night tries it again. Build 7000 runs as before.",
  ]);
  expect(stateOf(one, "undone")).toBe(`${commits.build}\n`);
  // A start after the first that left no word was killed too: it is no first one that never began.
  const silent = mac();
  silent.at("06T06:40");
  silent.ends("06T06:45", "FAILED", "stopped before it finished; read the log", true, BUILD, {
    signal: "TERM",
    pid: 11,
  });
  silent.at("06T06:50");
  silent.at("06T07:00");
  expect([silent.installs().length, silent.posts()]).toEqual([3, []]);
  silent.at("06T07:10");
  expect(told(silent)).toEqual([
    "Build 7026 was cut off on its way in, and two more tries did not put it in. No night tries it again. Build 7000 runs as before.",
  ]);
  expect(silent.installs()).toHaveLength(3);
});

it("takes a result for its own by its job and not by the clock, and no result of another build", () => {
  // The clock was set back: the result is older than the start, and of another job than lay there.
  const one = mac();
  one.ends("05T07:00", "FAILED", "an older try", true, BUILD, { pid: 5 });
  one.at("06T06:40");
  one.at("06T06:50");
  // What lay there at the start is not this start's.
  expect([stateOf(one, "undone"), one.installs().length]).toEqual(["", 2]);
  one.ends("06T06:30", "FAILED", "the server did not answer", true, BUILD, { pid: 99 });
  one.at("06T07:00");
  expect(told(one)).toEqual([
    "Build 7026 did not go in: the server did not answer. Build 7000 runs as before.",
  ]);
  const other = mac();
  other.at("06T06:40");
  other.ends("06T07:01", "FAILED", "the server did not answer", true, RUNS.replace("7000", "7001"));
  other.at("06T07:10");
  expect([stateOf(other, "undone"), other.waits(), other.posts()]).toEqual(["", true, []]);
  // Nor is what lay there the next start's, after a cut.
  const cut = mac();
  cut.at("06T06:40");
  cut.ends("06T06:50", "FAILED", "T3 was in use", false, BUILD, { pid: 5 });
  cut.at("06T07:00");
  put(NodePath.join(cut.work, "run/to"), `${BUILD}\n`);
  cut.at("06T07:10");
  cut.at("06T07:20");
  expect([cut.installs().length, told(cut)]).toEqual([
    4,
    ["Build 7026 was cut off on its way in; that is put right as soon as no agent works."],
  ]);
});

it("ends an install that was started again and could not put T3 right, and one whose folder is gone", () => {
  const one = mac();
  one.at("06T09:50");
  put(NodePath.join(one.work, "run/to"), `${BUILD}\n`);
  one.at("06T10:00");
  // The second job's repair failed: it touched nothing more, and T3 is still half in.
  one.ends("06T10:05", "FAILED", "T3 needs you: its new version does not answer", false, BUILD, {
    pid: 7,
  });
  one.at("06T10:10");
  one.at("06T10:20");
  expect(one.installs()).toHaveLength(2);
  expect(told(one)[1]).toBe(
    "Build 7026 is half in, and an agent must put that right now: T3 needs you: its new version does not answer.",
  );
  expect(stateOf(one, "undone")).toBe(`${commits.build}\n`);

  const gone = mac();
  gone.at("06T09:50");
  gone.ends("06T09:55", "FAILED", "stopped before it finished", true, BUILD, { signal: "TERM" });
  NodeFS.rmSync(NodePath.join(gone.nights, "candidates", commits.build, "candidate.json"));
  gone.at("06T10:00");
  expect(gone.installs()).toHaveLength(1);
  expect(told(gone)).toEqual([
    "Build 7026 was cut off on its way in and did not go in after that: the folder of the build is gone. Build 7000 runs as before.",
  ]);
});

/** A first job that a signal ended. */
const cutOff = (one: Mac) => {
  one.at("06T09:50");
  one.ends("06T09:55", "FAILED", "stopped before it finished", true, BUILD, { signal: "TERM" });
};
it("tells a build once that waited and that a hand put in before T3 took a message of its end", () => {
  // It is noted as in, and no tick tells of a hand.
  const byHand = mac();
  cutOff(byHand);
  byHand.at("06T10:00");
  byHand.ends("06T13:00", "FAILED", "T3 was in use until 13:00", false, BUILD, { pid: 8 });
  put(NodePath.join(byHand.home, "t3-refuses"), "");
  byHand.at("06T13:10");
  expect(JSON.parse(stateOf(byHand, "install.json")).ended.kind).toBe("kept");
  NodeFS.rmSync(NodePath.join(byHand.home, "t3-refuses"));
  const before = byHand.posts().length;
  byHand.json("runtime/service-state.json", { activeVersion: BUILD });
  for (const time of ["13:20", "13:30"]) byHand.at(`06T${time}`);
  expect(told(byHand).slice(before)).toEqual([
    expect.stringMatching(/^Build 7026 runs, though its installer did not finish it\. /),
  ]);
  expect([stateOf(byHand, "last"), byHand.waits()]).toEqual([`${BUILD}\n`, false]);
  // So with another install cut off by then: its folder goes as its end is told, and no hand is told of
  // once that install is put right.
  const handCut = mac();
  cutOff(handCut);
  handCut.at("06T10:00");
  handCut.ends("06T13:00", "FAILED", "T3 was in use until 13:00", false, BUILD, { pid: 8 });
  put(NodePath.join(handCut.home, "t3-refuses"), "");
  handCut.at("06T13:10");
  NodeFS.rmSync(NodePath.join(handCut.home, "t3-refuses"));
  const sent = handCut.posts().length;
  handCut.json("runtime/service-state.json", { activeVersion: BUILD });
  put(NodePath.join(handCut.work, "stopped"), "");
  handCut.at("06T13:20");
  expect(handCut.waits()).toBe(false);
  NodeFS.rmSync(NodePath.join(handCut.work, "stopped"));
  handCut.at("06T13:30");
  expect(told(handCut).slice(sent)).toEqual([
    expect.stringMatching(/^Build 7026 runs, though its installer did not finish it\. /),
  ]);
  // What a tick saw in stays noted as in: two builds by hand later, its end is still told so.
  const seen = mac();
  cutOff(seen);
  seen.at("06T10:00");
  seen.ends("06T13:00", "FAILED", "T3 was in use until 13:00", false, BUILD, { pid: 8 });
  put(NodePath.join(seen.home, "t3-refuses"), "");
  seen.at("06T13:10");
  seen.json("runtime/service-state.json", { activeVersion: BUILD });
  seen.at("06T13:20");
  NodeFS.rmSync(NodePath.join(seen.home, "t3-refuses"));
  seen.json("runtime/service-state.json", { activeVersion: BUILD.replace("7026", "7040") });
  put(NodePath.join(seen.work, "previous/from"), `${BUILD.replace("7026", "7032")}\n`);
  seen.at("06T13:30");
  expect(told(seen).at(-1)).toMatch(
    /^Build 7026 went in, though its installer did not finish it, and build 7040 runs now\./,
  );
});

it("ends an install that was cut off as it finds T3: another's unfinished, or its own build in after all", () => {
  const other = mac();
  cutOff(other);
  put(NodePath.join(other.work, "run/to"), `${RUNS.replace("7000", "7001")}\n`);
  other.at("06T10:00");
  expect(other.installs()).toHaveLength(1);
  expect(told(other)).toEqual([
    `Build 7026 was cut off on its way in and did not go in after that: an install of build 7001 is unfinished. T3 is not as it was, and an agent must put that right now. ${REPAIR}`,
  ]);
  expect([stateOf(other, "undone"), other.waits()]).toEqual(["", true]);
  // It ran, and the owner went on to another build: nothing is started over that.
  const moved = mac();
  cutOff(moved);
  put(NodePath.join(moved.work, "previous/from"), `${BUILD}\n`);
  moved.at("06T10:00");
  expect(moved.installs()).toHaveLength(1);
  expect(told(moved)[0]).toMatch(
    /^Build 7026 went in, though its installer did not finish it, and build 7000 runs now\.\n/,
  );
  expect([stateOf(moved, "last"), moved.waits()]).toEqual([`${BUILD}\n`, false]);
  // It runs: no job is started over a build that is in, which would stop T3 and put it in once more.
  const runs = mac();
  cutOff(runs);
  runs.json("runtime/service-state.json", { activeVersion: BUILD });
  runs.at("06T10:00");
  expect(runs.installs()).toHaveLength(1);
  expect(told(runs)).toHaveLength(1);
  expect(told(runs)[0]).toMatch(
    /^Build 7026 runs, though its installer did not finish it\. Open the app if it is closed\.\n/,
  );
  expect([stateOf(runs, "last"), stateOf(runs, "install.json")]).toEqual([`${BUILD}\n`, ""]);
  // So for a job that was killed as the app opened, and at once: in a quiet window too.
  const killed = mac();
  killed.at("06T09:50");
  killed.ends("06T09:55", "RUNNING", "preparing or waiting");
  killed.json("runtime/service-state.json", { activeVersion: BUILD });
  killed.at("07T03:30");
  expect([killed.installs().length, killed.posts().length]).toEqual([1, 1]);
  expect(told(killed)[0]).toMatch(/^Build 7026 runs, though its installer did not finish it\. /);
  // A job that says SUCCESS put it in, whatever signal came after that.
  const late = mac();
  late.at("06T09:50");
  late.ends("06T09:55", "SUCCESS", IN, true, BUILD, { signal: "TERM" });
  late.at("06T10:00");
  expect(late.installs()).toHaveLength(1);
  expect(told(late)[0]).toMatch(/^Build 7026 is in since 09:55\.\n/);
  // A first job that changed nothing left it to a hand.
  const hand = mac();
  hand.at("06T06:40");
  hand.ends("06T06:50", "FAILED", "T3 was in use", false);
  hand.json("runtime/service-state.json", { activeVersion: BUILD });
  hand.at("06T07:00");
  expect(told(hand)[0]).toMatch(/^Build 7026 went in by hand, before the morning did it\.\n/);
  // One whose job failed ran all the same, until the owner put in another: that is no build gone back.
  const failed = mac();
  failed.at("06T06:40");
  failed.ends("06T06:50", "FAILED", "the server did not answer", true);
  put(NodePath.join(failed.work, "previous/from"), `${BUILD}\n`);
  failed.at("06T07:00");
  expect(told(failed)[0]).toMatch(
    /^Build 7026 went in, though its installer did not finish it, and build 7000 runs now\. The installer says: the server did not answer\.\n/,
  );
  expect([stateOf(failed, "undone"), stateOf(failed, "last")]).toEqual(["", `${BUILD}\n`]);
  // A second job that changed nothing found it in: the job before it did that, and no hand.
  const second = mac();
  cutOff(second);
  second.at("06T10:00");
  second.ends("06T10:05", "FAILED", "T3 was in use", false, BUILD, { pid: 8 });
  second.json("runtime/service-state.json", { activeVersion: BUILD });
  second.at("06T10:10");
  expect(told(second).at(-1)).toMatch(
    /^Build 7026 runs, though its installer did not finish it\. Open the app if it is closed\. The installer says: T3 was in use\.\n/,
  );
  // An end that T3 took no message of is told as it is by then: the build kept waiting, and is in.
  const since = mac();
  cutOff(since);
  NodeFS.rmSync(NodePath.join(since.nights, "candidates", commits.build, "candidate.json"));
  put(NodePath.join(since.home, "t3-refuses"), "");
  since.at("06T10:00");
  expect(JSON.parse(stateOf(since, "install.json")).ended.kind).toBe("kept");
  NodeFS.rmSync(NodePath.join(since.home, "t3-refuses"));
  since.json("runtime/service-state.json", { activeVersion: BUILD });
  since.at("06T10:10");
  expect(told(since)).toHaveLength(1);
  expect(told(since)[0]).toMatch(/^Build 7026 runs, though its installer did not finish it\. /);
  // A second one that changed nothing leaves the build to wait.
  const idle = mac();
  cutOff(idle);
  idle.at("06T10:00");
  idle.ends("06T13:00", "FAILED", "T3 was in use until 13:00", false, BUILD, { pid: 8 });
  idle.at("06T13:10");
  expect(told(idle).at(-1)).toBe(
    "Build 7026 was cut off on its way in and did not go in after that: T3 was in use until 13:00. Build 7000 runs as before.",
  );
  expect([stateOf(idle, "undone"), idle.waits()]).toEqual(["", true]);
  // One that is not started again names what it lost all the same.
  const lost = mac();
  cutOff(lost);
  NodeFS.rmSync(NodePath.join(lost.t3, "userdata/secrets/peer-link-1.bin"));
  NodeFS.renameSync(NodePath.join(lost.home, "origin.git"), NodePath.join(lost.home, "gone.git"));
  lost.at("06T10:00");
  expect(lost.posts()).toHaveLength(1);
  expect(told(lost)[0]).toMatch(
    /^Gone since the install: the key peer-link-1\.bin\. Build 7026 was cut off on its way in and did not go in after that: GitHub did not answer\. Build 7000 runs as before\.\n/,
  );
});

it("drops no file outside the folder of the builds, whatever its own state names", () => {
  const one = mac();
  const install = {
    build: { commit: "../../userdata", version: BUILD, sha256: "" },
    from: { version: RUNS },
    kept: [],
    tries: 1,
    at: 1,
    old: null,
    ended: { kind: "back", at: 1, night: "2027-01-05", gone: [] },
  };
  put(NodePath.join(one.t3, "userdata/candidate.json"), "the owner's");
  put(NodePath.join(one.nights, "install.json"), JSON.stringify(install));
  one.at("06T07:00");
  expect(one.read(".t3/userdata/candidate.json")).toBe("the owner's");
});

it("notes a build that was found in as the newest that ran, though a kill came before that and T3 is half in by now", () => {
  const one = mac();
  // As a tick leaves it that was killed after its first write: the end is there, `last` is not.
  one.json("fork-night/install.json", {
    build: { commit: commits.build, version: BUILD, sha256: sha256("the build") },
    from: { version: RUNS },
    kept: [],
    tries: 2,
    at: secondsAt("2027-01-06T06:50"),
    old: null,
    ended: { kind: "found", at: secondsAt("2027-01-06T07:00"), gone: [] },
  });
  // Someone's install was cut since: what runs and what ran before it say nothing for sure.
  put(NodePath.join(one.work, "stopped"), "");
  one.at("06T07:10");
  expect(stateOf(one, "last")).toBe(`${BUILD}\n`);
});

it("names no build by a version that it cannot read, and keeps none as the newest that ran", () => {
  const one = mac();
  one.json("runtime/service-state.json", { activeVersion: "dev" });
  one.at("06T06:40");
  expect([one.installs(), stateOf(one, "last")]).toEqual([[], ""]);
  one.at("06T10:00");
  expect(told(one)).toEqual([
    "Build 7026 is ready and waits for tomorrow: no clone noted the commit that dev was built from.\n\nNo list: nobody noted what ran before.",
  ]);
  const other = mac();
  other.at("06T06:40");
  other.ends("06T07:01", "FAILED", "the server did not answer");
  other.json("runtime/service-state.json", { activeVersion: "dev" });
  other.at("06T07:10");
  // Neither it nor what ran before it runs: whether it went in, nobody here knows.
  expect(told(other)).toEqual([
    "Build 7026: its installer did not finish it, and a build that nothing names runs now. The installer says: the server did not answer.",
  ]);
});

it("starts no build again that went back, though its folder is there once more", () => {
  const one = mac();
  one.at("06T06:40");
  one.ends("06T07:01", "FAILED", "the server did not answer");
  one.at("06T07:10");
  // As a kill between the note of the end and the drop would leave it.
  one.candidate(commits.build, BUILD);
  one.at("07T06:40");
  // It goes without a word: that it went back was told then.
  expect(one.waits()).toBe(false);
  one.at("07T10:00");
  expect(one.installs()).toHaveLength(1);
  expect(told(one).slice(1)).toEqual([
    "Last night did not start: workflows are on and its file is there, so its list of runs may say why.",
  ]);
  // One that a hand put in all the same is told as any that went in by hand.
  const hand = mac();
  hand.at("06T06:40");
  hand.ends("06T07:01", "FAILED", "the server did not answer");
  hand.at("06T07:10");
  hand.candidate(commits.build, BUILD);
  hand.json("runtime/service-state.json", { activeVersion: BUILD });
  const builds = `${RUNS} ${commits.runs}\n${BUILD} ${commits.build}\n`;
  put(NodePath.join(hand.home, "repos/t3code/.git/fork-builds"), builds);
  // While an installer works, nothing is settled: its folder stays for the tick that tells of it.
  hand.holds(`${process.pid} ${beganOf(process.pid)}`);
  hand.at("06T07:20");
  expect(hand.posts()).toHaveLength(1);
  hand.holds("");
  hand.at("06T07:30");
  expect(hand.posts()).toHaveLength(2);
  expect(told(hand)[1]).toMatch(/^Build 7026 went in by hand, before the morning did it\.\n/);
  // Nor does it stand for the build that waits, whose reason is told.
  const older = mac();
  put(NodePath.join(older.nights, "undone"), `${"a".repeat(40)}\n`);
  NodeFS.renameSync(NodePath.join(older.home, "origin.git"), NodePath.join(older.home, "gone.git"));
  older.at("06T09:50");
  older.candidate("a".repeat(40), BUILD.replace("7026", "7030"));
  older.at("06T10:00");
  expect(older.posts()).toHaveLength(1);
  expect(told(older)[0]).toMatch(
    /^Build 7026 is ready and waits for tomorrow: GitHub did not answer\.\n/,
  );
});

it("says why a build waits only as far as a tick saw it", () => {
  const busy = mac();
  busy.holds(`${process.pid} ${beganOf(process.pid)}`);
  busy.at("06T06:40");
  busy.at("06T09:50");
  busy.holds("");
  busy.at("06T10:00");
  expect(told(busy)[0]).toContain("waits for tomorrow: another install was at work.");
  // A lock of an older checkout names the process alone.
  const bare = mac();
  bare.holds(`${process.pid}`);
  bare.at("06T06:40");
  expect(bare.installs()).toEqual([]);
  // One that nobody can read is no leave to start.
  const odd = mac();
  put(NodePath.join(odd.home, "Library/Logs/T3 Code (Fork)/auto-install.lock"), "");
  expect(tick(odd.home, "2027-01-06T06:40").status).toBe(1);
  expect([odd.installs(), stateOf(odd, "t3-down")]).toEqual([
    [],
    expect.stringContaining("The job that reports the nights broke: "),
  ]);
  const late = mac();
  noCandidate(late);
  late.at("06T09:50");
  late.candidate(commits.build, BUILD);
  late.at("06T10:10");
  expect(told(late)[0]).toContain(
    "waits for tomorrow: it was not started, and no reason was noted.",
  );
  const unnamed = mac();
  put(NodePath.join(unnamed.work, "stopped"), "");
  unnamed.at("06T06:40");
  expect(told(unnamed)[0]).toBe(
    `An install is unfinished, and no night puts that right. ${REPAIR}`,
  );
  // A reason ends with the start that it kept back.
  const freed = mac();
  NodeFS.renameSync(NodePath.join(freed.home, "origin.git"), NodePath.join(freed.home, "gone.git"));
  freed.at("06T06:40");
  NodeFS.renameSync(NodePath.join(freed.home, "gone.git"), NodePath.join(freed.home, "origin.git"));
  freed.at("06T06:50");
  expect([
    freed.installs().length,
    JSON.parse(stateOf(freed, "2027-01-05/morning.json")).why,
  ]).toEqual([1, undefined]);
  // While an installer works, what it left half done is its own to end.
  const working = mac();
  working.holds(`${process.pid} ${beganOf(process.pid)}`);
  put(NodePath.join(working.work, "run/to"), "0.1.19-fork.20270104.7001.1\n");
  working.at("06T06:40");
  expect([working.installs(), working.posts()]).toEqual([[], []]);
});

it("counts an install as running while a process of its dead holder's group lives", () => {
  const one = mac();
  const left = NodeChildProcess.spawnSync(
    "/usr/bin/perl",
    [
      "-e",
      'setpgrp(0, 0); my $kid = fork(); if ($kid) { print "$$ $kid"; exit 0 } close(STDOUT); sleep 60',
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  const [leader = "", kid = ""] = left.stdout.split(" ");
  one.holds(`${leader} Thu Jan 1 00:00:00 1970`);
  one.at("06T06:40");
  expect(one.installs()).toEqual([]);
  process.kill(Number(kid), "SIGKILL");
  NodeChildProcess.spawnSync("/bin/sh", [
    "-c",
    `while kill -0 ${Number(kid)} 2>/dev/null; do /bin/sleep 0.05; done`,
  ]);
  one.at("06T06:50");
  expect(one.installs()).toHaveLength(1);
});

it("drops in silence an older build that what runs has, and tells no hand of it", () => {
  const one = mac();
  const older = RUNS.replace(/\d+$/, "20270104005900");
  one.candidate(commits.runs, older);
  one.at("06T01:00");
  expect(
    NodeFS.existsSync(NodePath.join(one.nights, "candidates", commits.runs, "candidate.json")),
  ).toBe(false);
  expect([one.posts(), one.waits()]).toEqual([[], true]);
});

it("gives an agent that may act unasked none of the words that this script did not write", () => {
  const one = mac();
  one.json("userdata/settings.json", { workflowsEnabled: true });
  one.json("fork-night/2027-01-05/night.json", {
    state: "held",
    step: "gate",
    run: "r1",
    why: "two tests are red",
    notes: ["A note of the night."],
    question: "Which pins stay?",
  });
  one.at("06T06:40");
  one.ends("06T07:01", "FAILED", "the server did not answer", true, BUILD, {
    notes: ["A workflow was not copied."],
  });
  one.at("06T07:10");
  const file = "~/.t3/fork-night/2027-01-05/night.json";
  expect(told(one)[0]?.split("\n\n")).toEqual([
    "Build 7026 did not go in: see ~/.t3/fork-install/result.json. Build 7000 runs as before. It notes: see ~/.t3/fork-install/result.json.",
    `Last night stopped at gate: see ${file}.`,
    `The night left notes: see ${file}.`,
    `The night left a question for you: see ${file}.`,
  ]);
  expect(one.posts()[0]?.text).toContain(FOR_AGENT);
  expect(one.posts()[0]?.text).not.toMatch(
    /t3_question|two tests|A note|Which pins|did not answer|not copied/,
  );
  // On Supervised, all of them.
  const full = mac();
  full.json("fork-night/2027-01-05/night.json", {
    state: "held",
    step: "gate",
    run: "r1",
    why: "two tests are red",
    notes: ["A note of the night."],
    question: "Which pins stay?",
  });
  full.at("06T06:40");
  full.ends("06T07:01", "FAILED", "the server did not answer", true, BUILD, {
    notes: ["A workflow was not copied."],
  });
  full.at("06T07:10");
  expect(told(full)[0]?.split("\n\n")).toEqual([
    "Build 7026 did not go in: the server did not answer. Build 7000 runs as before. It notes: A workflow was not copied.",
    "Last night stopped at gate: two tests are red.",
    "A note of the night.",
    "**For you to decide:** Which pins stay?",
  ]);
  // A refused start's words too, and the file that holds them.
  const refused = mac();
  refused.json("userdata/settings.json", { workflowsEnabled: true });
  put(NodePath.join(refused.home, "installer-refuses"), "");
  refused.at("06T09:50");
  refused.at("06T10:00");
  expect(told(refused)[0]?.split("\n\n")[0]).toBe(
    "Build 7026 is ready and waits for tomorrow: see ~/.t3/fork-night/2027-01-05/morning.json.",
  );
  expect(JSON.parse(stateOf(refused, "2027-01-05/morning.json")).why.more).toBe("another one runs");
  // And what a first job said that did not begin: the installer's words, in its file.
  const unbegun = mac();
  unbegun.json("userdata/settings.json", { workflowsEnabled: true });
  unbegun.at("06T06:40");
  unbegun.ends("06T10:00", "FAILED", "T3 was in use until 10:00", false);
  unbegun.at("06T10:00");
  expect(told(unbegun)[0]?.split("\n\n")[0]).toBe(
    "Build 7026 is ready and waits for tomorrow: see ~/.t3/fork-install/result.json.",
  );
  // A project that T3 deleted asks for nothing.
  const deleted = mac();
  const db = new NodeSqlite.DatabaseSync(deleted.database);
  db.exec("UPDATE projection_projects SET deleted_at = '2026'");
  db.close();
  installed(deleted);
  expect(told(deleted)[0]).toContain("No list: the project of ");
});

it("makes a new thread for someone else's words where the night's was not made on Supervised, or waits for an answer", () => {
  const one = mac();
  one.json("userdata/settings.json", { workflowsEnabled: true });
  one.git("push", "-qf", "origin", "before:fork/main");
  put(NodePath.join(one.nights, "on"), "nights: tue wed\n");
  one.at("06T04:00");
  expect(told(one)).toEqual([
    `Build 7026 is ready, say go: fork/main is not pushed yet.\n\nNo list: the project of ${one.clone} is not on Supervised, and its agent must not read upstream's words otherwise.`,
  ]);
  // The owner puts the project on Supervised and pushes; the thread keeps the mode it was made with.
  one.json("userdata/settings.json", {
    workflowsEnabled: true,
    defaultRuntimeMode: "approval-required",
  });
  one.says("Noted.", null, "assistant", { runtimeMode: "full-access" });
  one.git("push", "-qf", "origin", "fork/main");
  one.at("06T06:40");
  one.ends("06T10:00", "FAILED", "T3 was in use until 10:00", false);
  one.at("06T10:00");
  const [, second, ...more] = one.posts();
  expect(more).toEqual([]);
  expect(second?.command).toContain("thread start ");
  // What changed since it was told is told once more, now with its reason and the list.
  expect(second?.text).toMatch(
    /^Build 7026 is ready and waits for tomorrow: T3 was in use until 10:00\.\n\n\*\*What it brings\*\*\n\nT3 Code build 7026 /,
  );
  // Make looks for the owner's answer in the first.
  expect(JSON.parse(stateOf(one, "2027-01-05/morning.json")).thread).toBe("th1");

  // One that was made on Supervised takes it.
  const same = mac();
  same.git("push", "-qf", "origin", "before:fork/main");
  put(NodePath.join(same.nights, "on"), "nights: tue wed\n");
  same.at("06T04:00");
  same.says(`You can talk to it now. (${commits.feature.slice(0, 11)})`);
  same.git("push", "-qf", "origin", "fork/main");
  same.at("06T06:40");
  same.ends("06T10:00", "FAILED", "T3 was in use until 10:00", false);
  same.at("06T10:00");
  expect(same.posts()[1]?.command).toBe("thread send th1 -");

  // A thread that was made otherwise heard of a cut; then the night ends with `more`.
  const commands = (one: Mac) => one.posts().map(({ command }) => command.split(" ")[1]);
  const then = (
    more: object,
    settings?: object,
    runtimeMode: (typeof THREAD)["runtimeMode"] = "full-access",
  ) => {
    const held = mac();
    if (settings !== undefined) held.json("userdata/settings.json", settings);
    const night = { state: "running", step: "build", run: "r1" };
    held.json("fork-night/2027-01-05/night.json", night);
    runIs(held, "running");
    held.at("06T06:40");
    put(NodePath.join(held.work, "run/to"), `${BUILD}\n`);
    held.at("06T06:50");
    held.says("Noted.", null, "assistant", { runtimeMode });
    held.json("fork-night/2027-01-05/night.json", { ...night, ...more });
    held.at("06T07:00");
    return commands(held);
  };
  // A reason alone is someone else's words, and so are a note and a question alone.
  for (const more of [
    { state: "held", why: "two tests are red" },
    { state: "held", notes: ["A note of the night."] },
    { state: "nothing", question: "Which pins stay?" },
  ])
    expect(then(more)).toEqual(["start", "start"]);
  // Any mode but Supervised lets the agent act unasked, and not only the widest.
  for (const mode of ["auto", "auto-accept-edits"] as const)
    expect(then({ state: "held", why: "two tests are red" }, undefined, mode)).toEqual([
      "start",
      "start",
    ]);
  // Where the project is not on Supervised either, a new thread would be no better.
  expect(then({ state: "held", why: "two tests are red" }, { workflowsEnabled: true })).toEqual([
    "start",
    "send",
  ]);
  // And so is a list alone.
  const listed = mac();
  noCandidate(listed);
  listed.git("push", "-qf", "origin", "before:fork/main");
  put(NodePath.join(listed.nights, "on"), "nights: tue wed\n");
  listed.json("fork-night/2027-01-05/night.json", { state: "running", step: "build", run: "r1" });
  runIs(listed, "cancelled");
  listed.at("06T04:00");
  listed.says("Noted.", null, "assistant", { runtimeMode: "full-access" });
  listed.candidate(commits.build, BUILD);
  listed.at("06T04:10");
  expect(commands(listed)).toEqual(["start", "start"]);
  expect(told(listed)[1]).toMatch(/^Build 7026 is ready, say go: .*\n\n\*\*What it brings\*\*\n/);

  const waiting = mac();
  installed(waiting);
  // Its agent asked with a question of its own, which a message would answer.
  waiting.says("", "run-1", "assistant", { pendingRequestCount: 1 });
  for (const time of ["06T07:20", "06T07:30", "06T07:40"]) waiting.at(time);
  expect(waiting.posts()).toHaveLength(1);
  put(NodePath.join(waiting.work, "stopped"), "");
  waiting.at("06T07:50");
  expect(waiting.posts()).toHaveLength(2);
  expect(waiting.posts()[1]?.command).toContain("thread start ");
  // A thread that T3 does not show any more gets none either.
  const shown = mac();
  installed(shown);
  NodeFS.rmSync(NodePath.join(shown.home, "show.json"));
  put(NodePath.join(shown.work, "stopped"), "");
  shown.at("06T07:20");
  expect(shown.posts()[1]?.command).toContain("thread start ");
});

it("holds the short version to the list in a thread of an earlier night, and quotes it only on Supervised", () => {
  const one = mac();
  one.at("06T09:50");
  one.ends("06T21:40", "SUCCESS", IN);
  one.at("06T21:50");
  one.says("- All is better");
  one.at("06T22:00");
  expect(one.posts()[1]).toEqual({
    command: "thread send th1 -",
    text: expect.stringMatching(/^This does not hold against the list:\n\nno commit at the end of/),
  });
  const open = mac();
  installed(open);
  open.says("- All is better", null, "assistant", { runtimeMode: "full-access" });
  open.at("06T07:20");
  expect(open.posts()[1]?.text).toBe(
    "There is no short version: the agent's did not hold against the list, and this thread is not on Supervised. The list in the first message stands.\n\nFor the agent: answer only that it is noted.",
  );
});

it("tells of a night that was held back, with its question, though this Mac slept until the next one", () => {
  const one = mac();
  one.json("fork-night/2027-01-05/night.json", {
    state: "held",
    step: "gate",
    run: "r1",
    why: "two tests are red",
    question: "Which pins stay?",
  });
  one.at("06T02:00");
  expect(one.posts()).toEqual([]);
  one.at("06T23:00");
  expect(told(one)).toEqual([
    "The night of 2027-01-05 stopped at gate: two tests are red.\n\n**For you to decide:** Which pins stay?",
  ]);
  expect(one.posts()[0]?.command).toContain(
    "--title 2027-01-05: The night of 2027-01-05 stopped at gate ",
  );
  // The first half looks there for the owner's answer.
  expect(JSON.parse(stateOf(one, "2027-01-05/morning.json")).thread).toBe("th1");
  one.at("06T23:10");
  expect(one.posts()).toHaveLength(1);
});

it("makes no second thread for a message that T3 took and did not answer in time", () => {
  /** The build went in, and T3 took the report of it at 07:10 without an answer: it is in `th9`. */
  const unanswered = (one: Mac) => {
    put(NodePath.join(one.home, "t3-is-slow"), "");
    installed(one);
    expect(down(one)).toBe("Build 7026 is in since 07:01.\nT3 took too long\n");
    NodeFS.rmSync(NodePath.join(one.home, "t3-is-slow"));
    const [letter] = one.posts();
    lists(one, [
      { threadId: "th8", title: "2027-01-05: Build 7026 went in by hand" },
      { threadId: "th9", title: nameOf(one, letter) },
    ]);
    // T3 trims a message at its ends; the agent's answer and more came after it. Another name is another letter.
    shows(one, "th9", [`${letter?.text}\n`, "Noted.", "A word of the owner's."]);
    shows(one, "th8", [letter?.text ?? ""]);
  };
  const one = mac();
  unanswered(one);
  expect(nameOf(one, one.posts()[0])).toBe("2027-01-05: Build 7026 is in since 07:01");
  one.at("06T07:20");
  expect(one.posts()).toHaveLength(1);
  expect(JSON.parse(stateOf(one, "2027-01-05/morning.json"))).toMatchObject({
    thread: "th9",
    asked: { thread: "th9", from: commits.runs, to: commits.build },
    // The note of the telling: what T3 holds, trimmed, by its hash.
    took: [{ thread: "th9", words: sha256(one.posts()[0]?.text.trim() ?? "") }],
  });
  expect([stateOf(one, "t3-down"), stateOf(one, "install.json")]).toEqual(["", ""]);

  // While T3 does not list the threads, or does not show one that may be the letter, none is started.
  for (const refused of ["refuses-thread-list", "refuses-thread-show"]) {
    const unseen = mac();
    unanswered(unseen);
    put(NodePath.join(unseen.home, refused), "");
    unseen.at("06T07:20");
    expect([unseen.posts().length, down(unseen)]).toEqual([
      1,
      "Build 7026 is in since 07:01.\nT3 does not answer\n",
    ]);
    NodeFS.rmSync(NodePath.join(unseen.home, refused));
    unseen.at("06T07:30");
    expect([unseen.posts().length, stateOf(unseen, "t3-down")]).toEqual([1, ""]);
  }
  // What the agent says is no letter of ours, whatever it repeats.
  const echoed = mac();
  unanswered(echoed);
  shows(echoed, "th9", [echoed.posts()[0]?.text ?? ""], {}, "assistant");
  echoed.at("06T07:20");
  expect(echoed.posts()).toHaveLength(2);
  // Where `t3-down` did not name the letter before this tick, T3 is not asked for its list.
  const first = mac();
  put(NodePath.join(first.home, "refuses-thread-list"), "");
  installed(first);
  expect([first.posts().length, stateOf(first, "t3-down")]).toEqual([1, ""]);

  // Another letter is another thread: the name holds each of its lines, and so does nobody lose the night's.
  const held = mac();
  unanswered(held);
  const night = { state: "held", step: "gate", run: "r1", why: "two tests are red" };
  held.json("fork-night/2027-01-05/night.json", night);
  held.at("06T07:20");
  expect(held.posts()).toHaveLength(2);
  expect(nameOf(held, held.posts()[1])).toMatch(
    /^2027-01-05: Build 7026 is in since 07:01\. Last night stopped at gate$/,
  );
  expect(told(held)[1]).toContain("Last night stopped at gate: two tests are red.");
});

it("takes a thread for a letter only where T3 holds its whole text there more often than its telling was noted", () => {
  /** T3 took the first letter into `th9` and gave no answer. */
  const unanswered = (one: Mac) => {
    NodeFS.rmSync(NodePath.join(one.home, "t3-is-slow"));
    const [letter] = one.posts();
    lists(one, [{ threadId: "th9", title: nameOf(one, letter) }]);
    shows(one, "th9", [letter?.text ?? ""]);
  };
  // The name leaves out a night's notes and its question: the night ended since, with both.
  const asked = mac();
  asked.json("fork-night/2027-01-05/night.json", { state: "running", step: "build", run: "r1" });
  runIs(asked, "running");
  put(NodePath.join(asked.home, "t3-is-slow"), "");
  installed(asked);
  unanswered(asked);
  asked.json("fork-night/2027-01-05/night.json", {
    state: "nothing",
    step: "pick",
    run: "r1",
    notes: ["A note of the night."],
    question: "Which pins stay?",
  });
  asked.at("06T07:20");
  expect(asked.posts().map((post) => nameOf(asked, post))).toEqual([
    "2027-01-05: Build 7026 is in since 07:01",
    "2027-01-05: Build 7026 is in since 07:01",
  ]);
  expect(asked.posts()[1]?.text).toMatch(
    /\n\nA note of the night\.\n\n(?:.*\n)*\*\*For you to decide:\*\* Which pins stay\?\n/,
  );
  expect(JSON.parse(stateOf(asked, "2027-01-05/morning.json"))).toMatchObject({
    thread: "th2",
    said: expect.arrayContaining(["night"]),
  });

  // And a line's tail: someone's install was cut since, and T3 is not as the first letter said.
  const half = mac();
  half.at("06T06:40");
  half.ends("06T07:01", "FAILED", "the server did not answer");
  put(NodePath.join(half.home, "t3-is-slow"), "");
  half.at("06T07:10");
  expect(told(half)).toEqual([
    "Build 7026 did not go in: the server did not answer. Build 7000 runs as before.",
  ]);
  unanswered(half);
  put(NodePath.join(half.work, "stopped"), "");
  half.at("06T07:20");
  expect(half.posts().map((post) => nameOf(half, post))).toEqual([
    "2027-01-05: Build 7026 did not go in",
    "2027-01-05: Build 7026 did not go in",
  ]);
  expect(told(half)[1]).toBe(
    `Build 7026 did not go in: the server did not answer. T3 is not as it was, and an agent must put that right now. ${REPAIR}`,
  );

  const unfinished = `An install is unfinished, and no night puts that right. ${REPAIR}`;
  for (const breaks of [false, true]) {
    /** A Mac with nothing to put in, whose job breaks at every tick after its own writes, or is well. */
    const broken = () => {
      const one = mac();
      noCandidate(one);
      if (breaks) put(NodePath.join(one.nights, "trial.lock"), "no database ".repeat(400));
      const at = (time: string) =>
        expect(tick(one.home, `2027-01-06T${time}`).status).toBe(breaks ? 1 : 0);
      /** An install is cut, or put right. */
      const cut = (is: boolean) =>
        is
          ? put(NodePath.join(one.work, "stopped"), "")
          : NodeFS.rmSync(NodePath.join(one.work, "stopped"));
      return { one, at, cut };
    };
    const broke = breaks ? /^The job that reports the nights broke: [^\n]+\n$/ : /^$/;

    // The same words were told and noted before, in the night's thread, which waits for an answer by now.
    const { one: own, at, cut } = broken();
    cut(true);
    at("02:00");
    expect(told(own)).toEqual([unfinished]);
    const name = nameOf(own, own.posts()[0]);
    lists(own, [{ threadId: "th1", title: name }]);
    shows(own, "th1", [own.posts()[0]?.text ?? ""], { pendingRequestCount: 1 });
    // Put right, and cut again: told anew. A job that breaks keeps `t3-down`, and names no letter in it.
    cut(false);
    at("02:10");
    expect(down(own)).toMatch(broke);
    cut(true);
    // T3 takes that one without an answer: it is found in its own thread, of the same name, by the note
    // that the first thread has and this one lacks.
    put(NodePath.join(own.home, "t3-is-slow"), "");
    at("02:20");
    NodeFS.rmSync(NodePath.join(own.home, "t3-is-slow"));
    expect(told(own)).toEqual([unfinished, unfinished]);
    expect(own.posts()[1]?.command).toContain("thread start ");
    lists(own, [
      { threadId: "th1", title: name },
      { threadId: "th7", title: name },
    ]);
    shows(own, "th7", [own.posts()[1]?.text ?? ""], { pendingRequestCount: 1 });
    at("02:30");
    expect(own.posts()).toHaveLength(2);
    const took = () =>
      (JSON.parse(stateOf(own, "2027-01-05/morning.json")).took ?? []).map(
        ({ thread }: { thread: string }) => thread,
      );
    expect(took()).toEqual(["th1", "th7"]);
    // And once more while T3 takes no message. It is owed then, and T3 is asked: both threads hold these
    // words once, and once each they were noted.
    cut(false);
    at("02:40");
    cut(true);
    put(NodePath.join(own.home, "t3-refuses"), "");
    at("02:50");
    expect(own.posts()).toHaveLength(2);
    expect(down(own).startsWith(`${unfinished}\nT3 does not answer\n`)).toBe(true);
    NodeFS.rmSync(NodePath.join(own.home, "t3-refuses"));
    at("03:00");
    expect(told(own)).toEqual([unfinished, unfinished, unfinished]);
    expect(took()).toEqual(["th1", "th7", "th3"]);

    // T3 took the words without an answer, and they were not due at the next tick: that thread stands
    // for no later telling, though it holds them and no note says so.
    const { one: late, at: then, cut: is } = broken();
    is(true);
    put(NodePath.join(late.home, "t3-is-slow"), "");
    then("02:00");
    NodeFS.rmSync(NodePath.join(late.home, "t3-is-slow"));
    expect(down(late).startsWith(`${unfinished}\nT3 took too long\n`)).toBe(true);
    lists(late, [{ threadId: "th1", title: nameOf(late, late.posts()[0]) }]);
    shows(late, "th1", [late.posts()[0]?.text ?? ""]);
    is(false);
    then("02:10");
    expect(down(late)).toMatch(broke);
    is(true);
    then("02:20");
    expect(told(late)).toEqual([unfinished, unfinished]);
  }
});

it("sends a letter into the night's own thread once, though T3 takes it there without an answer in time, or a kill follows", () => {
  const unfinished = `An install is unfinished, and no night puts that right. ${REPAIR}`;
  for (const flag of ["t3-is-slow", "t3-kills"]) {
    const one = mac();
    noCandidate(one);
    const night = { state: "held", step: "gate", run: "r1", why: "two tests are red" };
    one.json("fork-night/2027-01-05/night.json", night);
    one.at("06T02:00");
    const texts = () => one.posts().map(({ text }) => text);
    shows(one, "th1", texts());
    // Someone's install is cut: that goes into the night's thread, which T3 shows with all it took.
    put(NodePath.join(one.work, "stopped"), "");
    put(NodePath.join(one.home, flag), "");
    expect(tick(one.home, "2027-01-06T02:10").status).toBe(flag === "t3-kills" ? null : 0);
    expect(one.posts()[1]?.command).toBe("thread send th1 -");
    shows(one, "th1", texts());
    // What a kill leaves is step 1's own write; T3 goes on without an answer for three ticks more.
    if (flag === "t3-kills") {
      expect(down(one)).toBe(`${unfinished}\n`);
      NodeFS.rmSync(NodePath.join(one.home, flag));
    }
    for (const time of ["02:20", "02:30", "02:40"]) one.at(`06T${time}`);
    expect(told(one)).toEqual(["Last night stopped at gate: two tests are red.", unfinished]);
    const words = texts().map((text) => ({ thread: "th1", words: sha256(text.trim()) }));
    expect(JSON.parse(stateOf(one, "2027-01-05/morning.json"))).toMatchObject({
      thread: "th1",
      said: ["night", "unfinished"],
      took: words,
    });
    expect(stateOf(one, "t3-down")).toBe("");
    NodeFS.rmSync(NodePath.join(one.home, flag), { force: true });

    // Put right and cut again: the same words are told anew there, though the thread holds them.
    NodeFS.rmSync(NodePath.join(one.work, "stopped"));
    one.at("06T02:50");
    put(NodePath.join(one.work, "stopped"), "");
    one.at("06T03:00");
    expect(told(one).slice(2)).toEqual([unfinished]);
    shows(one, "th1", texts());
    // And once more while T3 takes no message: it is asked then, holds them twice, and twice they were noted.
    NodeFS.rmSync(NodePath.join(one.work, "stopped"));
    one.at("06T03:10");
    put(NodePath.join(one.work, "stopped"), "");
    put(NodePath.join(one.home, "t3-refuses"), "");
    one.at("06T03:20");
    NodeFS.rmSync(NodePath.join(one.home, "t3-refuses"));
    one.at("06T03:30");
    expect(told(one).slice(2)).toEqual([unfinished, unfinished]);
    expect(one.posts().map(({ command }) => command.split(" ")[1])).toEqual([
      "start",
      "send",
      "send",
      "send",
    ]);
    shows(one, "th1", texts());
    // While T3 does not show the thread's messages, it may hold the letter: nothing is sent over that.
    NodeFS.rmSync(NodePath.join(one.work, "stopped"));
    one.at("06T03:40");
    put(NodePath.join(one.work, "stopped"), "");
    put(NodePath.join(one.home, "t3-refuses"), "");
    one.at("06T03:50");
    NodeFS.rmSync(NodePath.join(one.home, "t3-refuses"));
    put(NodePath.join(one.home, "refuses-thread-show-100"), "");
    one.at("06T04:00");
    expect([one.posts().length, down(one)]).toEqual([4, `${unfinished}\nT3 does not answer\n`]);
    NodeFS.rmSync(NodePath.join(one.home, "refuses-thread-show-100"));
    one.at("06T04:10");
    expect(one.posts()).toHaveLength(5);
  }
});

it("takes a letter for told that the night's own thread took late, though that thread waits for an answer by then", () => {
  const one = mac();
  noCandidate(one);
  const night = { state: "held", step: "gate", run: "r1", why: "two tests are red" };
  one.json("fork-night/2027-01-05/night.json", night);
  one.at("06T02:00");
  const texts = () => one.posts().map(({ text }) => text);
  shows(one, "th1", texts());
  put(NodePath.join(one.work, "stopped"), "");
  put(NodePath.join(one.home, "t3-is-slow"), "");
  one.at("06T02:10");
  NodeFS.rmSync(NodePath.join(one.home, "t3-is-slow"));
  expect(one.posts()[1]?.command).toBe("thread send th1 -");
  // Its agent asked the owner something since: a letter would go to a new thread now.
  shows(one, "th1", texts(), { pendingRequestCount: 1 });
  one.at("06T02:20");
  expect(one.posts()).toHaveLength(2);
  expect(JSON.parse(stateOf(one, "2027-01-05/morning.json"))).toMatchObject({
    thread: "th1",
    said: ["night", "unfinished"],
    took: texts().map((text) => ({ thread: "th1", words: sha256(text.trim()) })),
  });
  expect(stateOf(one, "t3-down")).toBe("");
  // A night's thread that T3 does not show is not asked, as it would never answer: a new one is made.
  const gone = mac();
  noCandidate(gone);
  gone.json("fork-night/2027-01-05/night.json", night);
  gone.at("06T02:00");
  put(NodePath.join(gone.work, "stopped"), "");
  put(NodePath.join(gone.home, "t3-refuses"), "");
  gone.at("06T02:10");
  NodeFS.rmSync(NodePath.join(gone.home, "t3-refuses"));
  put(NodePath.join(gone.home, "refuses-thread-show"), "");
  gone.at("06T02:20");
  expect(gone.posts().map(({ command }) => command.split(" ")[1])).toEqual(["start", "start"]);
});

it("finds a letter again whose words hold half a character, as the file that names it holds none", () => {
  const one = mac();
  noCandidate(one);
  // The first half of an emoji, as a reason that was cut to a length ends.
  const why = "two tests are red \ud83d";
  one.json("fork-night/2027-01-05/night.json", { state: "held", step: "gate", run: "r1", why });
  put(NodePath.join(one.home, "t3-is-slow"), "");
  one.at("06T02:00");
  expect(down(one)).toBe(
    "Last night stopped at gate: two tests are red \ufffd.\nT3 took too long\n",
  );
  lists(one, [{ threadId: "th1", title: nameOf(one, one.posts()[0]) }]);
  shows(one, "th1", [one.posts()[0]?.text ?? ""]);
  for (const time of ["02:10", "02:20"]) one.at(`06T${time}`);
  expect(one.posts()).toHaveLength(1);
  expect(stateOf(one, "t3-down")).toBe("");
});

it("asks T3 for a letter by the words that t3-down names it with, whichever write left them there", () => {
  const LINES = [
    "Build 7026 is in since 07:01.\nLast night stopped at gate: two tests are red.",
    "The night of 2027-01-04 stopped at gate: no reason noted.",
  ];
  /** Two letters, one of two lines, are due at 07:10; `flag` is how T3 takes them, and `breaks` the job. */
  const owed = (flag: string, breaks = false) => {
    const one = mac();
    one.at("06T06:40");
    one.ends("06T07:01", "SUCCESS", IN);
    const night = { state: "held", step: "gate", run: "r1" };
    one.json("fork-night/2027-01-05/night.json", { ...night, why: "two tests are red" });
    one.json("fork-night/2027-01-04/night.json", { ...night, run: "r0" });
    if (breaks) put(NodePath.join(one.nights, "trial.lock"), "no database ".repeat(400));
    put(NodePath.join(one.home, flag), "");
    const { status } = tick(one.home, "2027-01-06T07:10");
    NodeFS.rmSync(NodePath.join(one.home, flag));
    // T3 shows what it took, each letter in a thread of its name.
    const posts = one.posts();
    lists(
      one,
      posts.map((post, n) => ({ threadId: `th${n + 8}`, title: nameOf(one, post) })),
    );
    posts.forEach(({ text }, n) => shows(one, `th${n + 8}`, [text]));
    return { one, status, posts: posts.length };
  };
  const took = (one: Mac, night: string) =>
    JSON.parse(stateOf(one, `${night}/morning.json`)).took?.map(
      ({ thread }: { thread: string }) => thread,
    );

  // Step 7: T3 took both and said so of neither.
  const slow = owed("t3-is-slow");
  expect([slow.status, slow.posts, down(slow.one)]).toEqual([
    0,
    2,
    `${LINES[0]}\nT3 took too long\n${LINES[1]}\nT3 took too long\n`,
  ]);
  slow.one.at("06T07:20");
  expect(slow.one.posts()).toHaveLength(2);
  expect([took(slow.one, "2027-01-05"), took(slow.one, "2027-01-04")]).toEqual([["th8"], ["th9"]]);
  expect(stateOf(slow.one, "t3-down")).toBe("");

  // Step 1: a kill after the first post. The second letter, which T3 never took, is sent.
  const killed = owed("t3-kills");
  expect([killed.status, killed.posts, down(killed.one)]).toEqual([
    null,
    1,
    `${LINES.join("\n")}\n`,
  ]);
  killed.one.at("06T07:20");
  expect(killed.one.posts().map((post) => nameOf(killed.one, post))).toEqual([
    "2027-01-05: Build 7026 is in since 07:01. Last night stopped at gate",
    "2027-01-04: The night of 2027-01-04 stopped at gate: no reason noted",
  ]);
  expect([took(killed.one, "2027-01-05"), took(killed.one, "2027-01-04")]).toEqual([
    ["th8"],
    ["th2"],
  ]);

  // The catch: the job broke after step 7, and breaks again.
  const broke = owed("t3-is-slow", true);
  expect([broke.status, broke.posts]).toEqual([1, 2]);
  expect(down(broke.one)).toMatch(
    new RegExp(
      `^${LINES[0]}\nT3 took too long\n${LINES[1]}\nT3 took too long\nThe job that reports the nights broke: [^\n]+\n$`,
    ),
  );
  expect(tick(broke.one.home, "2027-01-06T07:20").status).toBe(1);
  expect(broke.one.posts()).toHaveLength(2);
  expect([took(broke.one, "2027-01-05"), took(broke.one, "2027-01-04")]).toEqual([
    ["th8"],
    ["th9"],
  ]);

  // A line that is not the letter's own, as where a writer changed it, finds nothing: told once more.
  const parted = owed("t3-is-slow");
  put(
    NodePath.join(parted.one.nights, "t3-down"),
    stateOf(parted.one, "t3-down").replace("is in since", "went in at"),
  );
  parted.one.at("06T07:20");
  expect(parted.one.posts().map((post) => nameOf(parted.one, post))).toEqual([
    "2027-01-05: Build 7026 is in since 07:01. Last night stopped at gate",
    "2027-01-04: The night of 2027-01-04 stopped at gate: no reason noted",
    "2027-01-05: Build 7026 is in since 07:01. Last night stopped at gate",
  ]);
});

it("ends a fetch that GitHub does not answer, and goes on", () => {
  const one = mac();
  const bin = NodePath.join(one.home, "bin");
  put(NodePath.join(bin, "ssh"), `#!/bin/sh\n/bin/sleep 20\n: >"$HOME/ssh-ended"\n`, 0o755);
  one.git("remote", "set-url", "origin", "ssh://nowhere.invalid/fork.git");
  // No night's claim to ask GitHub for.
  NodeFS.rmSync(NodePath.join(one.night, "night.json"));
  // The limit that the fetch is started with: a test's own here, and two minutes without one.
  const env = { PATH: `${bin}:${process.env["PATH"]}`, T3_FORK_FETCH_LIMIT: "500" };
  expect(tick(one.home, "2027-01-06T06:40", env)).toEqual({ status: 0, stderr: "" });
  expect(NodeFS.existsSync(NodePath.join(one.home, "ssh-ended"))).toBe(false);
  const nights = new URL("./nights.ts", import.meta.url).href;
  const asked = `import { fetchLimit } from ${JSON.stringify(nights)}; console.log(fetchLimit())`;
  const limit = NodeChildProcess.execFileSync(
    process.execPath,
    ["--input-type=module", "-e", asked],
    {
      encoding: "utf8",
      env: { PATH: process.env["PATH"], HOME: one.home, NODE_NO_WARNINGS: "1" },
    },
  );
  expect(limit).toBe("120000\n");
  expect(one.installs()).toEqual([]);
  expect(JSON.parse(stateOf(one, "2027-01-05/morning.json")).why).toEqual({
    own: "GitHub did not answer",
    build: commits.build,
  });
});

it("clears nothing while a trial holds the nights, and breaks on a lock that nobody can take", () => {
  const one = mac();
  const folder = NodePath.join(one.night, "trial");
  NodeFS.mkdirSync(folder, { recursive: true });
  // A trial's server, which this must not end.
  const server = NodeChildProcess.spawn("/bin/sleep", ["60"], { stdio: "ignore" });
  const pid = server.pid ?? 0;
  try {
    put(NodePath.join(folder, "pid"), `${pid} ${beganOf(pid)}`);
    const lock = new NodeSqlite.DatabaseSync(NodePath.join(one.nights, "trial.lock"));
    lock.exec("BEGIN EXCLUSIVE");
    one.at("06T10:00");
    lock.close();
    expect(NodeFS.existsSync(folder)).toBe(true);
    expect(NodeChildProcess.spawnSync("/bin/kill", ["-0", String(pid)]).status).toBe(0);
  } finally {
    server.kill("SIGKILL");
  }
  // No trial holds a lock that is no database: SQLite says so with another code than busy.
  const broken = mac();
  put(NodePath.join(broken.nights, "trial.lock"), "no database ".repeat(400));
  expect(tick(broken.home, "2027-01-06T10:00").status).toBe(1);
  expect(stateOf(broken, "t3-down")).toContain("The job that reports the nights broke: ");
  expect(stateOf(broken, "tick")).toBe("");
  // The time of the first break stays while the job breaks, though each tick's own writes take the file away.
  const since = (one: Mac) => stateOf(one, "t3-down").split("\n")[0];
  const ten = String(secondsAt("2027-01-06T10:00"));
  expect(tick(broken.home, "2027-01-06T10:10").status).toBe(1);
  expect(since(broken)).toBe(ten);
  // A tick that is well ends it, and a break after that is a new one.
  NodeFS.rmSync(NodePath.join(broken.nights, "trial.lock"));
  broken.at("06T10:20");
  expect(stateOf(broken, "t3-down")).toBe("");
  put(NodePath.join(broken.nights, "trial.lock"), "no database ".repeat(400));
  expect(tick(broken.home, "2027-01-06T10:30").status).toBe(1);
  expect(since(broken)).toBe(String(secondsAt("2027-01-06T10:30")));
  // A letter that was owed and is taken in the tick that breaks does not pass its time on.
  const owed = mac();
  put(NodePath.join(owed.home, "t3-refuses"), "");
  owed.at("06T10:00");
  expect(since(owed)).toBe(ten);
  NodeFS.rmSync(NodePath.join(owed.home, "t3-refuses"));
  put(NodePath.join(owed.nights, "trial.lock"), "no database ".repeat(400));
  expect(tick(owed.home, "2027-01-06T10:10").status).toBe(1);
  expect([owed.posts().length, since(owed)]).toEqual([1, String(secondsAt("2027-01-06T10:10"))]);
});

describe("the claim between the Macs", () => {
  /** Puts a claim on the made-up GitHub, as a night or the other Mac would. */
  const claims = (one: Mac, ...lines: string[]) => {
    const tree = one.git("hash-object", "-w", "-t", "tree", "/dev/null").trim();
    const message = ["upgrade-claim", "", ...lines].join("\n");
    const commit = one.git("commit-tree", tree, "-m", message).trim();
    one.git("push", "-qf", "origin", `${commit}:refs/fork/upgrade-claim`);
  };
  const claimOf = (one: Mac): string => {
    const shown = NodeChildProcess.spawnSync(
      "git",
      ["log", "-1", "--format=%b", "refs/fork/upgrade-claim"],
      { cwd: NodePath.join(one.home, "origin.git"), encoding: "utf8" },
    );
    return shown.status === 0 ? shown.stdout.trim() : "none";
  };
  const upgrade = ["base: v1", "fork-main: abc", "target: v2", "role: upgrader"];

  it("ends with the night that took it, and names what is not proved until a build with it runs", () => {
    const one = mac();
    const unproven = `unproven: ${commits.build} ${secondsAt("2027-01-06T01:00")}`;
    one.json("fork-night/2027-01-05/night.json", { state: "running", step: "build", run: "r1" });
    runIs(one, "running");
    claims(one, ...upgrade, "run: r1", unproven);
    one.at("06T02:00");
    expect(claimOf(one)).toContain("target: v2");
    one.json("fork-night/2027-01-05/night.json", {
      state: "candidate",
      step: "candidate",
      run: "r1",
    });
    one.at("06T02:10");
    expect(claimOf(one)).toBe(`run: r1\n${unproven}`);
    expect(JSON.parse(stateOf(one, "2027-01-05/morning.json")).released).toBe(RUNS);
    // GitHub is asked once for a night and a version.
    claims(one, ...upgrade, "run: r1", unproven);
    one.at("06T02:20");
    expect(claimOf(one)).toContain("target: v2");
    // The build goes in, and what the night pushed is proved.
    put(
      NodePath.join(one.home, "repos/t3code/.git/fork-builds"),
      `${RUNS} ${commits.runs}\n${BUILD} ${commits.build}\n`,
    );
    one.at("06T06:40");
    expect(claimOf(one)).toContain("target: v2");
    one.ends("06T07:01", "SUCCESS", IN);
    one.at("06T07:10");
    expect(claimOf(one)).toBe("none");
    expect(JSON.parse(stateOf(one, "2027-01-05/morning.json")).released).toBe(BUILD);
    // A version whose commit no clone noted proves nothing: the claim goes, and what is unproven stays.
    const unnoted = mac();
    put(NodePath.join(unnoted.home, "repos/t3code/.git/fork-builds"), "");
    claims(unnoted, ...upgrade, "run: r1", unproven);
    unnoted.at("06T02:00");
    expect(claimOf(unnoted)).toBe(`run: r1\n${unproven}`);
  });

  it("is never another Mac's to end, nor a night's that still runs, and is asked for again where GitHub refused", () => {
    const other = mac();
    claims(other, ...upgrade, "run: r9");
    other.at("06T02:00");
    expect(claimOf(other)).toContain("run: r9");
    const runs = mac();
    runs.json("fork-night/2027-01-05/night.json", { state: "running", step: "build", run: "r1" });
    runIs(runs, "waiting");
    claims(runs, ...upgrade, "run: r1");
    runs.at("06T02:00");
    expect(claimOf(runs)).toContain("target: v2");
    // Nor one whose run is paused: T3 goes on with it.
    const paused = mac();
    paused.json("fork-night/2027-01-05/night.json", { state: "running", step: "build", run: "r1" });
    runIs(paused, "paused");
    claims(paused, ...upgrade, "run: r1");
    paused.at("06T02:00");
    expect(claimOf(paused)).toContain("target: v2");
    // By 10:00 it is over, whatever it says.
    runs.at("06T10:00");
    expect(claimOf(runs)).toBe("none");

    const refused = mac();
    claims(refused, ...upgrade, "run: r1");
    NodeFS.renameSync(
      NodePath.join(refused.home, "origin.git"),
      NodePath.join(refused.home, "gone.git"),
    );
    refused.at("06T02:00");
    expect(
      JSON.parse(stateOf(refused, "2027-01-05/morning.json") || "{}").released,
    ).toBeUndefined();
    expect(stateOf(refused, "tick")).not.toBe("");
    NodeFS.renameSync(
      NodePath.join(refused.home, "gone.git"),
      NodePath.join(refused.home, "origin.git"),
    );
    refused.at("06T02:10");
    expect(claimOf(refused)).toBe("none");
  });
});

// macOS only, as official.test.ts is: the installer is, down to ditto and stat's flags.
it.skipIf(HostProcess.Platform.defaultValue() !== "darwin")(
  "installs with the real installer, from a candidate's folder laid out like a checkout",
  async () => {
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
      NodeChildProcess.execFileSync("/usr/bin/sqlite3", [
        `${box.t3}/userdata/statev2.sqlite`,
        "CREATE TABLE auth_sessions (session_id, client_label, client_device_type, revoked_at, expires_at)",
      ]);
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
  },
);
