// oxlint-disable effecttsgo/node-builtin-import -- The script is run on a made-up home, as the workflow runs it.
// Fork-only. overnight.ts step by step, at the hour a case names: a clone with its GitHub, whose refs a
// case reads after each push, and stand-ins for T3's command, GitHub's, the lease and the build.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const [BASE, TARGET] = ["v0.1.19-nightly.20270104.7000", "v0.1.19-nightly.20270105.7026"];
/** Each night runs a copy of it. */
const SCRIPT = NodePath.basename(NodeURL.fileURLToPath(new URL("./overnight.ts", import.meta.url)));
const RUN = "run-1";
const BUILD = "0.1.19-fork.20270105.7026.20270106020000";
const CLAIM = "refs/fork/upgrade-claim";
const secondsAt = (time: string) => Date.parse(`2027-01-${time}:00Z`) / 1000;
const put = (file: string, text: string, mode = 0o644) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, text, { mode });
};
const gitIn =
  (cwd: string) =>
  (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

const RUNS = "0.1.19-fork.20270104.7000.20270104010000";
const T3 = `#!/bin/sh
case "$1 $2" in
  "workflow show") cat "$HOME/runs/$3" ;;
  "thread show") cat "$HOME/threads/$3" ;;
  *) { echo "$*"; [ "$1" = workflow ] || cat; } >>"$HOME/said"; [ ! -e "$HOME/t3-refuses" ] ;;
esac
`;
const GH = `#!/bin/sh
echo "$*" >>"$HOME/gh"
if [ "$1" = auth ]; then exit 0; fi
[ "$(grep -c releases "$HOME/gh")" -gt "$(cat "$HOME/gh-fails" 2>/dev/null || echo 0)" ] || { echo "no network" >&2; exit 1; }
cat "$HOME/releases.json"
`;
const release = (tag: string, name = `T3-Code-${tag.slice(1)}-arm64.zip`) => ({
  tag_name: tag,
  assets: [{ name: `t3-${tag.slice(1)}-win32-arm64.zip` }, { name }],
});

let root = "";
/** Fork/main as the night finds it, and the night's merge of TARGET into it with a fix after it. */
const commits = { start: "", merged: "", commit: "" };
beforeAll(() => {
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-overnight-")));
  const home = NodePath.join(root, "home");
  const clone = NodePath.join(home, "repos/t3code-night");
  NodeFS.mkdirSync(clone, { recursive: true });
  const git = gitIn(clone);
  const commit = (message: string, files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) put(NodePath.join(clone, path), text);
    git("add", "-A");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  for (const [key, value] of [
    ["user.name", "t"],
    ["user.email", "t@t"],
    ["core.hooksPath", ".vite-hooks"],
    ["commit.gpgsign", "false"],
    // As someone's own settings may have it.
    ["push.followTags", "true"],
  ] as const)
    git("config", key, value);
  commit("upstream one", { "a.ts": "one\n", ".gitignore": "node_modules/\n.env\nrelease/\n" });
  git("tag", BASE);
  git("switch", "-qc", "fork/main");
  commits.start = commit("(fork) its edit", { "fork.ts": "fork\n" });
  git("clone", "-q", "--bare", "-b", "fork/main", ".", "../../origin.git");
  git("remote", "add", "origin", NodePath.join(home, "origin.git"));
  git("switch", "-q", "main");
  commit("upstream two", { "a.ts": "two\n" });
  git("tag", TARGET);
  git("switch", "-q", "fork/main");
  git("merge", "-q", "--no-ff", "-m", `(fork) merge upstream ${TARGET}`, TARGET);
  commits.merged = git("rev-parse", "HEAD");
  commits.commit = commit("(fork) a fix after the merge", { "fork.ts": "fork, mended\n" });
  git("tag", "-a", "-m", "a tag of its own", "mine", commits.commit);
  git("branch", "-q", "night", commits.commit);
  git("reset", "-q", "--hard", commits.start);
  git("update-ref", "refs/remotes/origin/fork/main", commits.start);
  put(NodePath.join(clone, ".env"), "KEY=pk_live_1\n");
  put(NodePath.join(clone, ".git/fork-builds"), `${RUNS} ${commits.start}\n`);
  const t3 = NodePath.join(home, ".t3");
  put(NodePath.join(t3, "fork-night/on"), "nights: tue wed\nland: yes\n");
  put(NodePath.join(t3, "fork-night/tick"), String(secondsAt("05T21:50")));
  put(NodePath.join(t3, "workflows/upstream-upgrade.role"), "upgrader\n");
  put(NodePath.join(t3, "workflows/desktop-app.mode"), "official\n");
  put(NodePath.join(t3, "fork-install/job-proved"), "");
  put(NodePath.join(t3, "runtime/service-state.json"), JSON.stringify({ activeVersion: RUNS }));
  put(
    NodePath.join(t3, "userdata/settings.json"),
    JSON.stringify({ defaultRuntimeMode: "approval-required" }),
  );
  put(NodePath.join(t3, "bin/t3"), T3, 0o755);
  put(NodePath.join(home, "bin/gh"), GH, 0o755);
  for (const name of ["mise", "jq", "cargo", "mergiraf"])
    put(NodePath.join(home, "bin", name), "#!/bin/sh\n", 0o755);
  put(NodePath.join(home, "releases.json"), JSON.stringify([release(BASE), release(TARGET)]));
  const bin = NodePath.join(home, ".t3/fork-night/2027-01-05/bin/scripts/fork");
  NodeFS.cpSync(import.meta.dirname, bin, {
    recursive: true,
    filter: (path) => !path.endsWith(".test.ts"),
  });
});
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

/** The night of Tuesday, 5 January, on a Mac of its own; `made` is what its steps noted so far. */
const nightOf = (made: Record<string, unknown> = {}) => {
  const home = NodeFS.mkdtempSync(NodePath.join(root, "home-"));
  NodeFS.cpSync(NodePath.join(root, "home"), home, { recursive: true });
  const clone = NodePath.join(home, "repos/t3code-night");
  const nights = NodePath.join(home, ".t3/fork-night");
  const night = NodePath.join(nights, "2027-01-05");
  const git = gitIn(clone);
  git("remote", "set-url", "origin", NodePath.join(home, "origin.git"));
  git("remote", "add", "upstream", NodePath.join(home, "origin.git"));
  const db = new NodeSqlite.DatabaseSync(NodePath.join(home, ".t3/userdata/statev2.sqlite"));
  db.exec("CREATE TABLE projection_projects (project_id, workspace_root, deleted_at)");
  db.prepare("INSERT INTO projection_projects VALUES ('p1', ?, NULL)").run(clone);
  db.close();
  const origin = gitIn(NodePath.join(home, "origin.git"));
  const json = (path: string, value: unknown) =>
    put(NodePath.join(nights, path), JSON.stringify(value));
  json("2027-01-05/night.json", { base: BASE, target: TARGET, start: commits.start, ...made });
  const step = (name: string, time = "06T02:00") => {
    const script = NodePath.join(night, "bin/scripts/fork", SCRIPT);
    const { status, stdout, stderr } = NodeChildProcess.spawnSync(
      process.execPath,
      [script, name, RUN],
      {
        encoding: "utf8",
        env: {
          PATH: `${home}/bin:${process.env["PATH"]}`,
          HOME: home,
          TZ: "UTC",
          T3_FORK_NOW: String(secondsAt(time)),
          NODE_NO_WARNINGS: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
        },
      },
    );
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
    const told: Record<string, unknown> = JSON.parse(stdout);
    if (told["state"] !== "off")
      expect(JSON.parse(NodeFS.readFileSync(NodePath.join(night, "night.json"), "utf8"))).toEqual(
        told,
      );
    return told;
  };
  return {
    home,
    clone,
    nights,
    night,
    git,
    json,
    step,
    put: (path: string, text: string) => put(NodePath.join(home, path), text),
    read: (path: string) => {
      const file = NodePath.join(home, path);
      return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8") : "";
    },
    /** Everything that GitHub has, by name. */
    refs: () =>
      Object.fromEntries(
        origin("for-each-ref", "--format=%(refname) %(objectname)")
          .split("\n")
          .map((line) => line.split(" ")),
      ),
    /** The claim's lines on GitHub; null without one. */
    claim: () => {
      const text = origin("for-each-ref", "--format=%(contents)", CLAIM);
      return text === "" ? null : text.split("\n").slice(2);
    },
    /** A claim as another run left it, `hours` ago. */
    claimed: (lines: ReadonlyArray<string>, hours = 1, now = "06T02:00") => {
      const date = `${secondsAt(now) - hours * 3600} +0000`;
      const sha = NodeChildProcess.execFileSync(
        "git",
        ["commit-tree", `${commits.start}^{tree}`, "-m", `upgrade-claim\n\n${lines.join("\n")}`],
        {
          cwd: clone,
          encoding: "utf8",
          env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date },
        },
      ).trim();
      git("push", "-q", "--no-verify", "--no-follow-tags", "-f", "origin", `${sha}:${CLAIM}`);
    },
    /** Runs `script` instead of a git whose words hold `words`; `$git` in it is git. */
    instead: (words: string, script: string) => {
      const real = NodeChildProcess.execFileSync("which", ["git"], { encoding: "utf8" }).trim();
      const text = `#!/bin/sh\ngit=${real}\ncase "$*" in *'${words}'*) ${script} ;; esac\nexec $git "$@"\n`;
      put(NodePath.join(home, "bin/git"), text, 0o755);
    },
    /** Someone else's commit on fork/main, which the clone has not seen. */
    someone: () => {
      const other = NodePath.join(home, "other");
      gitIn(home)("clone", "-q", NodePath.join(home, "origin.git"), other);
      const at = gitIn(other);
      at("-c", "user.name=o", "-c", "user.email=o@o", "commit", "-q", "--allow-empty", "-m", "o");
      at("push", "-q", "origin", "HEAD:refs/heads/fork/main");
      return at("rev-parse", "HEAD");
    },
  };
};
const LINES = [
  `base: ${BASE}`,
  "fork-main: START",
  `target: ${TARGET}`,
  "role: upgrader",
  `run: ${RUN}`,
];
const linesOf = (...more: string[]) => [
  ...LINES.map((line) => line.replace("START", commits.start)),
  ...more,
];
/** A night whose every step before `land` passed, its claim taken. */
const passed = (change: Record<string, unknown> = {}) => {
  const one = nightOf({
    commit: commits.commit,
    gated: commits.commit,
    reviewed: commits.commit,
    built: { commit: commits.commit, version: BUILD, sha256: "" },
    tried: BUILD,
    ...change,
  });
  expect(one.step("claim")["state"]).toBe("running");
  return one;
};
const HEAD = "refs/heads/fork/main";

describe("land", () => {
  it("pushes the merge that passed every step, plain and alone, and names it unproven first", () => {
    const one = passed();
    const before = one.refs();
    expect(one.step("land")).toMatchObject({ state: "running", step: "land" });
    expect(one.refs()).toEqual({
      ...before,
      [HEAD]: commits.commit,
      [CLAIM]: expect.any(String),
    });
    expect(one.claim()).toEqual(linesOf(`unproven: ${commits.commit} ${secondsAt("06T02:00")}`));
  });

  it.each([
    ["the gate", { gated: commits.merged }, "is not what passed the gate"],
    ["the gate at all", { gated: undefined }, "is not what passed the gate"],
    ["the reviews", { reviewed: "0".repeat(40) }, "is not what passed the reviews"],
    ["the build", { built: { commit: "0", version: BUILD } }, "is not what passed the build"],
    ["a trial", { tried: "0.1.19-fork.20270105.7026.1" }, "has passed no trial"],
  ])("pushes nothing that did not pass %s", (_, change, why) => {
    const one = passed(change);
    const before = one.refs();
    expect(one.step("land")).toMatchObject({ state: "held", why: expect.stringContaining(why) });
    expect(one.refs()).toEqual(before);
  });

  it("stops before the push where the switch file does not say that it may", () => {
    for (const lines of ["nights: tue\n", "nights: tue\nland: yes, once\n"]) {
      const one = passed();
      put(NodePath.join(one.nights, "on"), lines);
      const before = one.refs();
      expect(one.step("land")).toMatchObject({ state: "running", step: "land" });
      expect(one.refs()).toEqual(before);
    }
  });

  it("does nothing once the nights are turned off, or their nights taken out", () => {
    for (const lines of [null, "", "land: yes\n", "nights: mon wed\nland: yes\n"]) {
      const one = passed();
      if (lines === null) NodeFS.rmSync(NodePath.join(one.nights, "on"));
      else put(NodePath.join(one.nights, "on"), lines);
      const before = one.refs();
      expect(one.step("land")).toEqual({ state: "off" });
      expect(one.refs()).toEqual(before);
    }
  });

  it("begins no step from 10:00 on, whatever the day it is", () => {
    for (const time of ["06T10:00", "06T23:00", "09T02:00"]) {
      const one = passed();
      const before = one.refs();
      const why = "it was not ready by 10:00";
      expect(one.step("land", time)).toMatchObject({ state: "held", step: "land", why });
      expect(one.refs()).toEqual(before);
    }
  });

  it("pushes nothing over what others landed since the tests", () => {
    const one = passed();
    const theirs = one.someone();
    const claim = one.claim();
    expect(one.step("land")).toMatchObject({
      state: "held",
      why: `fork/main moved to ${theirs.slice(0, 11)} while the night tested its merge with ${commits.start.slice(0, 11)}`,
    });
    expect([one.refs()[HEAD], one.claim()]).toEqual([theirs, claim]);
  });

  it("is refused by GitHub when others land in the very second, and does not try again", () => {
    const one = passed();
    one.instead(
      `${commits.commit}:${HEAD}`,
      `echo push >>"$HOME/pushes"; $git -C "$HOME/other" push -q origin HEAD:${HEAD}`,
    );
    // Made here and pushed only then.
    const theirs = one.someone();
    gitIn(NodePath.join(one.home, "origin.git"))("update-ref", HEAD, commits.start);
    expect(one.step("land")).toMatchObject({
      state: "held",
      why: expect.stringMatching(/^GitHub did not take the push of fork\/main: [^]*rejected/),
    });
    expect(one.refs()[HEAD]).toBe(theirs);
    expect(NodeFS.readFileSync(NodePath.join(one.home, "pushes"), "utf8")).toBe("push\n");
  });

  it("takes a push whose answer was lost for one that landed", () => {
    const one = passed();
    one.instead(`${commits.commit}:${HEAD}`, '$git "$@"; echo "gone" >&2; exit 128');
    expect(one.step("land")).toMatchObject({ state: "running" });
    expect(one.refs()[HEAD]).toBe(commits.commit);
  });

  it("goes on when it is run again after its push, and pushes nothing more", () => {
    const one = passed();
    one.step("land");
    const after = one.refs();
    expect(one.step("land")).toMatchObject({ state: "running" });
    expect(one.refs()).toEqual(after);
  });

  it("stops when a part of the merge is on fork/main already, and names it unproven", () => {
    for (const commit of [commits.merged, commits.commit]) {
      const one = passed();
      one.git("push", "-q", "--no-follow-tags", "origin", `${commit}:${HEAD}`);
      expect(one.step("land")).toMatchObject({
        state: "held",
        why: expect.stringMatching(
          /^fork\/main on GitHub already has a part of this night's merge/,
        ),
      });
      expect(one.refs()[HEAD]).toBe(commit);
      expect(one.claim()).toEqual(linesOf(`unproven: ${commit} ${secondsAt("06T02:00")}`));
    }
  });

  it("pushes nothing once another run holds the claim, or none does", () => {
    const one = passed();
    one.claimed([`base: ${BASE}`, "role: installer", "run: theirs"]);
    const before = one.refs();
    const why = "another run took the upgrade's claim, so nothing was pushed";
    expect(one.step("land")).toMatchObject({ state: "held", why });
    expect(one.refs()).toEqual(before);
    one.git("push", "-q", "origin", `:${CLAIM}`);
    expect(one.step("land")).toMatchObject({ state: "held", why });
    expect(one.refs()[HEAD]).toBe(commits.start);
  });

  it("has nothing to push where the night merged nothing", () => {
    const one = nightOf({ target: undefined, commit: commits.start });
    const before = one.refs();
    expect(one.step("land")).toMatchObject({ state: "running" });
    expect(one.refs()).toEqual(before);
  });
});

describe("claim", () => {
  it("claims the upgrade in the daily workflow's words, once", () => {
    const one = nightOf();
    const before = one.refs();
    expect(one.step("claim")).toMatchObject({ state: "running", step: "claim" });
    expect(one.claim()).toEqual(linesOf());
    expect(one.refs()).toEqual({ ...before, [CLAIM]: expect.any(String) });
    const sha = one.refs()[CLAIM];
    one.step("claim");
    expect(one.refs()[CLAIM]).toBe(sha);
  });

  it.each([
    ["installer", "the other Mac"],
    ["upgrader", "a run by hand on this Mac"],
  ])("stops for a claim that a run of the %s holds", (role, who) => {
    const one = nightOf();
    one.claimed([`base: ${BASE}`, "target: v2", `role: ${role}`, "run: theirs"], 19.9);
    const before = one.refs();
    const why = `${who} is upgrading to v2 (run theirs)`;
    expect(one.step("claim")).toMatchObject({ state: "held", why });
    expect(one.refs()).toEqual(before);
  });

  it("stops for the claim of an upgrade that is done and may push once more", () => {
    const one = nightOf();
    one.claimed(["base: v0", `target: ${BASE}`, "role: installer", "run: theirs"]);
    expect(one.step("claim")["state"]).toBe("held");
  });

  it.each([
    ["20 hours old", [`base: ${BASE}`, "role: installer", "run: theirs"], 20],
    ["of another Nightly", ["base: v0", "target: v1", "role: installer", "run: theirs"], 1],
    ["of an earlier night of this Mac", [`base: ${BASE}`, "role: upgrader", "run: run-0"], 1],
  ])("takes a claim over that is %s, and keeps what it calls unproven", (_, lines, hours) => {
    const one = nightOf();
    one.json("2027-01-04/night.json", { state: "held", step: "gate", run: "run-0" });
    one.claimed([...lines, "unproven: abc 1"], hours);
    expect(one.step("claim")["state"]).toBe("running");
    expect(one.claim()).toEqual(linesOf("unproven: abc 1"));
  });

  it("loses to a claim that comes in the very second", () => {
    const one = nightOf();
    one.claimed([`base: ${BASE}`, "role: installer", "run: theirs"]);
    const theirs = one.refs()[CLAIM];
    one.git("push", "-q", "origin", `:${CLAIM}`);
    one.instead(
      "--force-with-lease",
      `$git push -q --no-verify --no-follow-tags origin ${theirs}:${CLAIM}`,
    );
    expect(one.step("claim")).toMatchObject({
      state: "held",
      why: expect.stringMatching(/rejected/),
    });
    expect(one.refs()[CLAIM]).toBe(theirs);
  });
});

describe("ready", () => {
  it("puts the clone on fork/main with nothing of an earlier night in it", () => {
    const one = nightOf();
    const theirs = one.someone();
    // A merge that stopped on a conflict, what a build and a killed verify leave, and someone's file.
    one.git("reset", "-q", "--hard", commits.start);
    one.git("switch", "-qc", "upgrade", BASE);
    put(NodePath.join(one.clone, "a.ts"), "another\n");
    one.git("commit", "-qam", "another");
    expect(() => one.git("merge", "-q", TARGET)).toThrow();
    for (const path of ["left.txt", "release/old.tar.gz", ".env", "pkgs/a/node_modules/x"])
      put(NodePath.join(one.clone, path), "");
    one.git("worktree", "add", "-q", "--detach", `${one.clone}-verify-7026`, BASE);
    put(NodePath.join(`${one.clone}-verify-7026`, "changed.txt"), "");
    expect(one.step("ready")).toMatchObject({ state: "running", start: theirs });
    expect(one.git("rev-parse", "HEAD", "--abbrev-ref", "HEAD").split("\n")).toEqual([
      theirs,
      "fork/main",
    ]);
    expect(one.git("status", "--porcelain", "--ignored").split("\n")).toEqual([
      "!! .env",
      "!! .vite-hooks/",
      "!! pkgs/",
    ]);
    expect(NodeFS.existsSync(NodePath.join(one.clone, ".git/MERGE_HEAD"))).toBe(false);
    expect(NodeFS.existsSync(`${one.clone}-verify-7026`)).toBe(false);
    expect(one.refs()[HEAD]).toBe(theirs);
  });

  it("leaves a hook that lets out an upgrade's branch and the claim, and fork/main only by land", () => {
    const one = passed();
    one.step("ready");
    const before = one.refs();
    const push =
      (...refs: string[]) =>
      () =>
        one.git("push", "-q", "--no-follow-tags", "origin", ...refs);
    const { commit } = commits;
    for (const refs of [
      [`${commit}:${HEAD}`],
      [`:${HEAD}`],
      [`${commit}:refs/heads/main`],
      [`${commit}:refs/heads/other`],
      ["mine"],
      // One that may go, and one that may not.
      [`${commit}:refs/heads/upgrade/7026`, `${commit}:${HEAD}`],
    ])
      expect(push(...refs)).toThrow("the nights push nothing else from this clone");
    expect(one.refs()).toEqual(before);
    push(`${commit}:refs/heads/upgrade/7026`)();
    expect(one.step("land")).toMatchObject({ state: "running" });
    expect(one.refs()).toMatchObject({ [HEAD]: commit, "refs/heads/upgrade/7026": commit });
    // Written each night, and named once among what git leaves out.
    one.step("ready");
    const excluded = NodeFS.readFileSync(NodePath.join(one.clone, ".git/info/exclude"), "utf8");
    expect(excluded.match(/pre-push/g)).toHaveLength(1);
  });

  it("holds the night back when the hook does not run, or GitHub takes no push from this Mac", () => {
    const one = nightOf();
    one.git("config", "core.hooksPath", "/dev/null");
    const open = "the clone would let any step push fork/main: its pre-push hook does not run";
    expect(one.step("ready")).toMatchObject({ state: "held", why: open });
    one.git("config", "core.hooksPath", ".vite-hooks");
    one.git("remote", "set-url", "--push", "origin", "/nowhere");
    expect(one.step("ready")).toMatchObject({
      state: "held",
      why: expect.stringMatching(/^the clone would let any|^this Mac cannot push to GitHub: /),
    });
  });

  it("cleans no repository that the clone's folder only lies in", () => {
    const one = nightOf();
    gitIn(one.home)("init", "-q");
    NodeFS.rmSync(NodePath.join(one.clone, ".git"), { recursive: true });
    put(NodePath.join(one.home, "mine.txt"), "");
    expect(one.step("ready")["state"]).toBe("held");
    expect(NodeFS.existsSync(NodePath.join(one.home, "mine.txt"))).toBe(true);
  });
});

describe("pick", () => {
  /** A night that has begun, and noted nothing yet. */
  const evening = () => {
    const one = nightOf();
    NodeFS.rmSync(NodePath.join(one.night, "night.json"));
    return one;
  };
  const pick = (one: ReturnType<typeof evening>, time = "05T22:00") => one.step("pick", time);
  const waits = (one: ReturnType<typeof evening>, commit: string, version = BUILD) =>
    one.json(`candidates/${commit}/candidate.json`, { version, sha256: "" });

  it("takes the newest Nightly that has an app for the Mac, on fork/main as GitHub has it", () => {
    const one = evening();
    const start = one.someone();
    const [early, newer] = ["v0.1.19-nightly.20270105.7039", "v0.1.20-nightly.20270105.7026"];
    one.put(
      "releases.json",
      JSON.stringify([
        release(early, "T3-Code-0.1.19-arm64.dmg"),
        release("v0.1.20"),
        release(BASE),
        release(newer),
        release("v0.1.19-nightly.20270104.7013"),
      ]),
    );
    expect(pick(one)).toEqual({
      state: "running",
      step: "pick",
      run: RUN,
      notes: [],
      start,
      base: BASE,
      target: newer,
    });
    // The morning's job goes on with the scripts of this night.
    expect(NodeFS.realpathSync(NodePath.join(one.nights, "bin"))).toBe(
      NodePath.join(one.night, "bin"),
    );
    expect(one.read("said")).toBe("");
  });

  it("builds fork/main without a merge where no newer Nightly has an app for the Mac", () => {
    const one = evening();
    const start = one.someone();
    one.put("releases.json", JSON.stringify([release(BASE), release(TARGET, "no.zip")]));
    const told = pick(one);
    expect(told).toMatchObject({ state: "running", start, base: BASE });
    expect(told).not.toHaveProperty("target");
    expect(one.step("ready")).toMatchObject({ state: "running", start, commit: start });
  });

  it("has nothing to do where that runs, waits or went back already", () => {
    const only = JSON.stringify([release(BASE)]);
    const runs = evening();
    runs.put("releases.json", only);
    expect(pick(runs)).toMatchObject({ state: "nothing", step: "pick" });
    const back = evening();
    back.put("releases.json", only);
    back.put(".t3/fork-night/undone", `${back.someone()}\n`);
    expect(pick(back)).toMatchObject({ state: "nothing" });
    const waiting = evening();
    waiting.put("releases.json", only);
    waits(waiting, waiting.someone(), "0.1.19-fork.20270104.7000.20270105010000");
    expect(pick(waiting)).toMatchObject({ state: "nothing" });
    // Tested, and not pushed until the owner says so.
    const unpushed = evening();
    waits(unpushed, commits.commit);
    expect(pick(unpushed)).toMatchObject({ state: "nothing" });
  });

  it("begins anew where what waits lacks what others landed, or is of an older Nightly", () => {
    const landed = evening();
    waits(landed, commits.commit);
    const start = landed.someone();
    expect(pick(landed)).toMatchObject({ state: "running", start, target: TARGET });
    const older = evening();
    waits(older, commits.commit, "0.1.19-fork.20270104.7013.20270105010000");
    expect(pick(older)).toMatchObject({ state: "running", target: TARGET });
  });

  it("does nothing and tells nothing on a night that is not due, nor where the switch file names none", () => {
    for (const lines of ["nights: mon wed\nland: yes\n", "land: yes\n", ""]) {
      const one = evening();
      one.put(".t3/fork-night/on", lines);
      const before = one.refs();
      expect(pick(one)).toEqual({ state: "off" });
      expect(one.refs()).toEqual(before);
      expect(NodeFS.readdirSync(one.night)).toEqual(["bin"]);
      expect(one.read("said") + one.read("gh")).toBe("");
    }
  });

  it("asks GitHub for eight hours, and then says that it did not answer", () => {
    const one = evening();
    one.put("gh-fails", "3");
    expect(pick(one)).toMatchObject({ state: "running", target: TARGET });
    const gone = evening();
    gone.put("gh-fails", "99");
    const why = "GitHub did not list upstream's releases: no network";
    expect(pick(gone)).toMatchObject({ state: "held", why });
    expect(gone.read("gh").match(/releases/g)).toHaveLength(8);
  });

  it("says itself that the morning's job does not run, and spends no agent on a night nobody would tell of", () => {
    const one = evening();
    one.put(".t3/fork-night/tick", String(secondsAt("05T21:14")));
    const why = "the job that reports the nights has not run for 30 minutes";
    expect(pick(one)).toMatchObject({ state: "held", why });
    expect(one.read("said")).toMatch(
      `thread start --json --local --provider claudeAgent --model opus ${one.clone} -\nTonight nothing runs: ${why}.`,
    );
    // After a sleep both come at once, so it waits some minutes; a tick of 21:45 is not old by then.
    const late = evening();
    late.put(".t3/fork-night/tick", String(secondsAt("05T21:45")));
    expect(pick(late)).toMatchObject({ state: "running" });
    expect(late.read("said")).toBe("");
  });

  it("ends an earlier night that still stands somewhere, and tells of it", () => {
    const one = evening();
    one.json("2027-01-03/night.json", { state: "running", step: "gate", run: "run-3" });
    one.json("2027-01-04/night.json", { state: "running", step: "build", run: "run-4" });
    one.put("runs/run-3", JSON.stringify({ run: { endedAt: null } }));
    one.put("runs/run-4", JSON.stringify({ run: { endedAt: "2027-01-05" } }));
    const notes = ["The night of 2027-01-03 still stood at gate, and was ended."];
    expect(pick(one)).toMatchObject({ state: "running", notes });
    expect(one.read("said")).toBe("workflow cancel run-3 --reason The next night begins\n");
    for (const day of ["03", "04"])
      expect(one.read(`.t3/fork-night/2027-01-${day}/night.json`)).toContain('"state":"held"');
    const stuck = evening();
    stuck.json("2027-01-04/night.json", { state: "running", step: "gate", run: "run-3" });
    stuck.put("runs/run-3", JSON.stringify({ run: { endedAt: null } }));
    stuck.put("t3-refuses", "");
    const why = "the night of 2027-01-04 still stands at gate, and T3 does not end it";
    expect(pick(stuck)).toMatchObject({ state: "held", why });
  });

  it("waits for the owner's answer to the last question, which only their own words are", () => {
    const one = evening();
    one.json("2027-01-03/night.json", { state: "held", step: "gate", run: "r", question: "Old?" });
    one.json("2027-01-04/night.json", { state: "held", step: "gate", run: "r", question: "Pins?" });
    one.json("2027-01-04/morning.json", { thread: "th4" });
    const messages = [
      { role: "user", createdBy: "agent", text: "The report" },
      { role: "assistant", createdBy: "agent", text: "Pins?" },
    ];
    one.put("threads/th4", JSON.stringify({ messages }));
    expect(pick(one)).toMatchObject({
      state: "held",
      why: "your answer in the report of 2027-01-04 is still open (Pins?). A word there, and the next night goes on",
    });
    messages.push({ role: "user", createdBy: "user", text: "Ours" });
    one.put("threads/th4", JSON.stringify({ messages }));
    expect(pick(one)).toMatchObject({ state: "running" });
    // A thread that the owner deleted asks nothing.
    NodeFS.rmSync(NodePath.join(one.home, "threads/th4"));
    expect(pick(one)).toMatchObject({ state: "running" });
  });

  it("names everything that this Mac lacks for a night or its install, before any agent works", () => {
    const one = evening();
    one.put(".t3/workflows/upstream-upgrade.role", "installer\n");
    one.put(".t3/workflows/desktop-app.mode", "tundra\n");
    NodeFS.rmSync(NodePath.join(one.home, ".t3/fork-install/job-proved"));
    one.put(".t3/userdata/settings.json", JSON.stringify({ defaultRuntimeMode: "full-access" }));
    one.put("repos/t3code-night/.env", "KEY=\n");
    one.git("config", "user.email", "me@home");
    one.put("bin/mergiraf", "#!/bin/sh\nexit 1\n");
    one.put("bin/gh", GH.replace("exit 0", "exit 1"));
    expect(pick(one)).toMatchObject({
      state: "held",
      why: `this Mac lacks the role upgrader, upstream's own app, a first install by the job with the owner there, a T3 project of ${one.clone} on Supervised, ${one.clone}/.env with its key, the address that fork/main's commits have, mergiraf, a login of gh`,
    });
    const elsewhere = evening();
    const db = new NodeSqlite.DatabaseSync(
      NodePath.join(elsewhere.home, ".t3/userdata/statev2.sqlite"),
    );
    db.exec("UPDATE projection_projects SET deleted_at = '2027'");
    db.close();
    expect(pick(elsewhere)["why"]).toBe(
      `this Mac lacks a T3 project of ${elsewhere.clone} on Supervised`,
    );
  });

  it("does not build on what no clone knows, nor back from what runs", () => {
    const unknown = evening();
    unknown.put(".t3/runtime/service-state.json", JSON.stringify({ activeVersion: BUILD }));
    expect(pick(unknown)).toMatchObject({
      state: "held",
      why: `no clone noted the commit that ${BUILD} was built from`,
    });
    const ahead = evening();
    ahead.put("repos/t3code/.git/fork-builds", `${BUILD} ${commits.commit}\n`);
    ahead.put(".t3/runtime/service-state.json", JSON.stringify({ activeVersion: BUILD }));
    expect(pick(ahead)).toMatchObject({
      state: "held",
      why: `fork/main lacks changes that ${BUILD} has`,
    });
  });
});
