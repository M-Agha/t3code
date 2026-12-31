// oxlint-disable effecttsgo/node-builtin-import -- The script is run on a made-up home, as the workflow runs it.
// Fork-only. overnight.ts step by step, at the hour a case names: a clone with its GitHub, whose refs a
// case reads after each push, and stand-ins for T3's command, GitHub's, the lease and the build.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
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
  put(NodePath.join(home, ".t3/fork-night/on"), "nights: tue wed\nland: yes\n");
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
  const origin = gitIn(NodePath.join(home, "origin.git"));
  const json = (path: string, value: unknown) =>
    put(NodePath.join(nights, path), JSON.stringify(value));
  json("2027-01-05/night.json", { base: BASE, target: TARGET, start: commits.start, ...made });
  const step = (name: string, time = "06T02:00", env: Record<string, string> = {}) => {
    const script = NodePath.join(night, "bin/scripts/fork", SCRIPT);
    const { status, stdout, stderr } = NodeChildProcess.spawnSync(
      process.execPath,
      [script, name, RUN],
      {
        encoding: "utf8",
        env: {
          PATH: process.env["PATH"],
          HOME: home,
          TZ: "UTC",
          T3_FORK_NOW: String(secondsAt(time)),
          NODE_NO_WARNINGS: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          ...env,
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
    instead: (words: string, script: string): Record<string, string> => {
      const real = NodeChildProcess.execFileSync("which", ["git"], { encoding: "utf8" }).trim();
      const text = `#!/bin/sh\ngit=${real}\ncase "$*" in *'${words}'*) ${script} ;; esac\nexec $git "$@"\n`;
      put(NodePath.join(home, "bin/git"), text, 0o755);
      return { PATH: `${home}/bin:${process.env["PATH"]}` };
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
    for (const lines of ["nights: tue\n", "nights: tue\nland: yes, once\n", ""]) {
      const one = passed();
      put(NodePath.join(one.nights, "on"), lines);
      const before = one.refs();
      expect(one.step("land")).toMatchObject({ state: "running", step: "land" });
      expect(one.refs()).toEqual(before);
    }
  });

  it("does nothing once the nights are turned off", () => {
    const one = passed();
    NodeFS.rmSync(NodePath.join(one.nights, "on"));
    const before = one.refs();
    expect(one.step("land")).toEqual({ state: "off" });
    expect(one.refs()).toEqual(before);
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
    const env = one.instead(
      `${commits.commit}:${HEAD}`,
      `echo push >>"$HOME/pushes"; $git -C "$HOME/other" push -q origin HEAD:${HEAD}`,
    );
    // Made here and pushed only then.
    const theirs = one.someone();
    gitIn(NodePath.join(one.home, "origin.git"))("update-ref", HEAD, commits.start);
    expect(one.step("land", undefined, env)).toMatchObject({
      state: "held",
      why: expect.stringMatching(/^GitHub did not take the push of fork\/main: [^]*rejected/),
    });
    expect(one.refs()[HEAD]).toBe(theirs);
    expect(NodeFS.readFileSync(NodePath.join(one.home, "pushes"), "utf8")).toBe("push\n");
  });

  it("takes a push whose answer was lost for one that landed", () => {
    const one = passed();
    const env = one.instead(`${commits.commit}:${HEAD}`, '$git "$@"; echo "gone" >&2; exit 128');
    expect(one.step("land", undefined, env)).toMatchObject({ state: "running" });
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
    const env = one.instead(
      "--force-with-lease",
      `$git push -q --no-verify --no-follow-tags origin ${theirs}:${CLAIM}`,
    );
    expect(one.step("claim", undefined, env)).toMatchObject({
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
