// oxlint-disable effecttsgo/node-builtin-import -- The script is run on a made-up home, as the workflow runs it.
// Fork-only. overnight.ts step by step, at the hour a case names; a case reads GitHub's refs after each push.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { describe, expect, it } from "vite-plus/test";

import {
  BASE,
  BUILD,
  CLAIM,
  commits,
  differs,
  GH,
  gitIn,
  HEAD,
  HIDES,
  linesOf,
  nightOf,
  ORIGIN,
  passed,
  put,
  release,
  RUN,
  secondsAt,
  TARGET,
} from "./overnight.testing.ts";

describe("land", () => {
  it("pushes the merge that passed every step, plain and alone, and names it unproven first", () => {
    const one = passed();
    const before = one.refs();
    // What is pushed is the commit that passed, not what the clone has by now.
    one.git("checkout", "-q", "--detach", commits.merged);
    put(NodePath.join(one.clone, "fork.ts"), "edited\n");
    expect(one.step("land")).toMatchObject({ state: "running", step: "land" });
    expect(one.refs()).toEqual({
      ...before,
      [HEAD]: commits.commit,
      [CLAIM]: expect.any(String),
    });
    expect(one.claim()).toEqual(linesOf(`unproven: ${commits.commit} ${secondsAt("06T02:00")}`));
    // What it writes may quote the owner's words.
    expect(NodeFS.statSync(NodePath.join(one.night, "night.json")).mode & 0o777).toBe(0o600);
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
    for (const lines of [
      "nights: tue\n",
      "nights: tue\nland: yes, once\n",
      "nights: no tue\nland: yes\n",
    ]) {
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
    gitIn(NodePath.join(one.home, ORIGIN))("update-ref", HEAD, commits.start);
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
    // Killed after its push, and then others landed on top of it.
    const theirs = one.someone();
    expect(one.step("land")).toMatchObject({ state: "running", cleared: commits.commit });
    expect(one.refs()).toEqual({ ...after, [HEAD]: theirs });
  });

  it("pushes when it was killed just before its push", () => {
    const one = passed();
    one.json("2027-01-05/night.json", {
      ...JSON.parse(NodeFS.readFileSync(NodePath.join(one.night, "night.json"), "utf8")),
      pushing: commits.commit,
    });
    expect(one.step("land")).toMatchObject({ state: "running", cleared: commits.commit });
    expect(one.refs()[HEAD]).toBe(commits.commit);
  });

  it("stops when a part of the merge is on fork/main already, and names it unproven", () => {
    for (const commit of [commits.merged, commits.commit]) {
      const one = passed();
      one.git("push", "-q", "--no-follow-tags", "origin", `${commit}:${HEAD}`);
      expect(one.step("land")).toMatchObject({
        state: "held",
        why: expect.stringMatching(/^fork\/main on GitHub already has this night's merge/),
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

  it("has nothing to push where the night merged nothing, and still wants a build that was tried", () => {
    const built = { commit: commits.start, version: BUILD };
    const one = nightOf({ target: undefined, commit: commits.start, built, tried: BUILD });
    const before = one.refs();
    expect(one.step("land")).toMatchObject({ state: "running", cleared: commits.start });
    expect(one.refs()).toEqual(before);
    const untried = nightOf({ target: undefined, commit: commits.start, built });
    const held = untried.step("land");
    expect(held).toMatchObject({ state: "held" });
    expect(held["cleared"]).toBeUndefined();
  });
});

it("waits for a step that T3's end left at work, and goes on from what that one wrote", () => {
  const one = passed();
  const file = NodePath.join(one.night, "night.json");
  const text = NodeFS.readFileSync(file, "utf8");
  one.json("2027-01-05/night.json", { ...JSON.parse(text), gated: undefined });
  const mark = NodePath.join(one.home, "holds");
  const holder = `const fs = require("node:fs");
    const db = new (require("node:sqlite").DatabaseSync)(${JSON.stringify(NodePath.join(one.nights, "make.lock"))});
    db.exec("BEGIN EXCLUSIVE");
    fs.writeFileSync(${JSON.stringify(mark)}, "");
    setTimeout(() => { fs.writeFileSync(${JSON.stringify(file)}, ${JSON.stringify(text)}); db.close(); }, 1500);`;
  NodeChildProcess.spawn(process.execPath, ["-e", holder], { stdio: "ignore" });
  NodeChildProcess.execFileSync("sh", ["-c", `until [ -e '${mark}' ]; do sleep 0.05; done`]);
  expect(one.step("land")).toMatchObject({ state: "running", cleared: commits.commit });
});

describe("claim", () => {
  it("claims the upgrade in the daily workflow's words, and again in a second run of the step", () => {
    const one = nightOf();
    const before = one.refs();
    expect(one.step("claim")).toMatchObject({ state: "running", step: "claim" });
    expect(one.claim()).toEqual(linesOf());
    expect(one.refs()).toEqual({ ...before, [CLAIM]: expect.any(String) });
    // As it is an hour later.
    one.claimed(linesOf());
    expect(one.step("claim")["state"]).toBe("running");
    expect(one.claim()).toEqual(linesOf());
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
    // An agent's way around the hooks, and what a build would read over the owner's settings.
    one.git("config", "core.hooksPath", "/dev/null");
    put(NodePath.join(one.clone, ".env.local"), "KEY=another\n");
    one.git("config", "vp.hooks.disabled", "true");
    one.git("config", "vp.hooks.dir", "other");
    one.git("config", "vp.hooks.prefix", "pkgs/");
    expect(one.step("ready")).toMatchObject({ state: "running", start: theirs });
    expect(one.git("rev-parse", "HEAD", "--abbrev-ref", "HEAD").split("\n")).toEqual([
      theirs,
      "fork/main",
    ]);
    expect(one.git("status", "--porcelain", "--ignored").split("\n")).toEqual([
      "!! .env",
      "!! .vite-hooks/_/",
      "!! .vite-hooks/pre-push",
      "!! node_modules/",
      "!! pkgs/",
    ]);
    expect(one.read("repos/t3code-night/.env")).toBe("KEY=pk_live_1\n");
    expect(NodeFS.existsSync(NodePath.join(one.clone, ".git/MERGE_HEAD"))).toBe(false);
    expect(one.refs()[HEAD]).toBe(theirs);
  });

  it("takes back an edit that git was told not to show", () => {
    const one = nightOf();
    one.git("reset", "-q", "--hard", commits.commit);
    for (const [flag, path] of [
      ["--skip-worktree", "a.ts"],
      ["--assume-unchanged", "fork.ts"],
    ] as const) {
      one.git("update-index", flag, path);
      put(NodePath.join(one.clone, path), "hidden\n");
    }
    expect(one.git("status", "--porcelain")).toBe("");
    expect(one.step("ready")["state"]).toBe("running");
    for (const path of ["a.ts", "fork.ts"])
      expect(one.read(`repos/t3code-night/${path}`)).toBe(`${one.git("show", `HEAD:${path}`)}\n`);
    // Nor is the next one hidden.
    expect(one.git("ls-files", "-v")).not.toMatch(/^[^H]/m);
  });

  it.each(HIDES)("ends the night where %s makes git write other files", (_, hide, files) => {
    const one = nightOf();
    hide(one, commits.start);
    expect(one.step("ready")).toMatchObject({
      state: "held",
      why: differs(commits.start, files),
    });
    expect(one.git("status", "--porcelain")).toBe("");
  });

  it("takes a link, and the line ends that the commit has or asks for, as they are", () => {
    const one = nightOf();
    expect(one.step("ready")["state"]).toBe("running");
    expect(one.read("repos/t3code-night/run.bat")).toBe("one\r\n");
    expect(one.read("repos/t3code-night/crlf.txt")).toBe("one\r\n");
    expect(NodeFS.readlinkSync(NodePath.join(one.clone, "link.ts"))).toBe("a.ts");
  });

  it("removes what a killed verify left beside the clone, and no worktree of anyone else's", () => {
    const one = nightOf();
    const beside = (name: string) => `${one.clone}-verify-${name}`;
    const add = (path: string) => one.git("worktree", "add", "-q", "--detach", path, BASE);
    for (const name of ["7026", "7026-before", "7026-base", "7025", "7024"]) add(beside(name));
    put(NodePath.join(beside("7026"), "changed.txt"), "");
    // Half removed, cut off while it was made, and off git's list already.
    NodeFS.rmSync(NodePath.join(beside("7025"), ".git"));
    one.git("worktree", "lock", beside("7026-base"));
    NodeFS.rmSync(beside("7026-base"), { recursive: true });
    NodeFS.rmSync(NodePath.join(one.clone, ".git/worktrees/t3code-night-verify-7024"), {
      recursive: true,
    });
    expect(one.step("ready")["state"]).toBe("running");
    expect(NodeFS.readdirSync(NodePath.dirname(one.clone)).toSorted()).toEqual([
      "t3code",
      "t3code-night",
    ]);
    expect(one.git("worktree", "list").split("\n")).toHaveLength(1);

    const theirs = [NodePath.join(one.home, ".t3/worktrees/theirs"), beside("7026-mine")];
    for (const path of theirs) {
      add(path);
      put(NodePath.join(path, "unsaved.txt"), "work\n");
    }
    expect(one.step("ready")).toMatchObject({
      state: "held",
      why: `${one.clone} has a worktree that no night made: ${theirs.join(", ")}. Once it is removed, the nights go on`,
    });
    for (const path of theirs)
      expect(NodeFS.readFileSync(NodePath.join(path, "unsaved.txt"), "utf8")).toBe("work\n");
  });

  it("has fork/main itself to build where there is nothing to merge", () => {
    expect(nightOf().step("ready")["commit"]).toBeUndefined();
    const quiet = nightOf({ target: undefined });
    expect(quiet.step("ready")["commit"]).toBe(commits.start);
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
    const vp = NodePath.join(one.clone, "node_modules/.bin/vp");
    const real = NodeFS.readFileSync(vp, "utf8");
    // Another version of it, say.
    NodeFS.writeFileSync(vp, "#!/bin/sh\n");
    const open = "the clone would let any step push fork/main: its pre-push hook does not run";
    expect(one.step("ready")).toMatchObject({ state: "held", why: open });
    NodeFS.writeFileSync(vp, real);
    one.git("remote", "set-url", "--push", "origin", "/nowhere");
    expect(one.step("ready")).toMatchObject({
      state: "held",
      why: expect.stringMatching(/^this Mac cannot push to GitHub: /),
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

  it("has the second review made by the newest Mythos that T3 knows", () => {
    const one = evening();
    const slugs = ["mythos-5-2", "mythos-5-10", "mythos-next", "opus-9"].map((name) => ({
      slug: `claude-${name}`,
    }));
    const settings = {
      defaultRuntimeMode: "approval-required",
      providerInstances: { claudeAgent: { config: { customModels: slugs } } },
    };
    one.put(".t3/userdata/settings.json", JSON.stringify(settings));
    expect(pick(one)).toMatchObject({ state: "running", second: "claude-mythos-5-10" });
  });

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
      began: secondsAt("05T22:00"),
      told: { pick: [] },
      notes: [],
      start,
      base: BASE,
      target: newer,
      branch: "upgrade/7026-2027-01-05",
      second: "fable",
    });
    // The morning's job goes on with the scripts of this night.
    expect(NodeFS.readdirSync(one.nights)).toContain("bin");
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
    // Upstream took back its newest ones.
    const back = evening();
    back.someone();
    back.put("releases.json", JSON.stringify([release("v0.1.19-nightly.20270103.6980")]));
    expect(pick(back)).not.toHaveProperty("target");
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
    // Once an hour, the last time at 05:00.
    const hours = Array.from({ length: 8 }, (_, hour) => secondsAt("05T22:00") + hour * 3600);
    expect(gone.read("gh-at").trim().split("\n").map(Number)).toEqual(hours);
  });

  it("says itself that the morning's job does not run, and spends no agent on a night nobody would tell of", () => {
    const one = evening();
    one.put(".t3/fork-night/tick", String(secondsAt("05T21:14")));
    const why = "the job that reports the nights has not run for 30 minutes";
    expect(pick(one)).toMatchObject({ state: "held", why });
    expect(one.read("said")).toMatch(
      `thread start --json --local --provider claudeAgent --model opus ${one.clone} -\nTonight nothing runs: ${why}.`,
    );
  });

  it("waits for the morning's job, as after a sleep both begin at once", () => {
    const one = evening();
    const tick = NodePath.join(one.nights, "tick");
    // It is old when it is first read, and new a minute later.
    NodeFS.rmSync(tick);
    NodeChildProcess.execFileSync("mkfifo", [tick]);
    const script = 'echo "$2" >"$1"; sleep 0.3; echo "$3" >"$1"';
    const times = ["05T10:00", "05T22:00"].map((time) => String(secondsAt(time)));
    const job = NodeChildProcess.spawn("sh", ["-c", script, "sh", tick, ...times]);
    try {
      expect(pick(one)).toMatchObject({ state: "running", began: secondsAt("05T22:00") });
    } finally {
      job.kill();
    }
    expect(one.read("said")).toBe("");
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
    // One whose run T3 no longer has cannot work, and one that T3 says nothing of can.
    const gone = evening();
    gone.json("2027-01-04/night.json", { state: "running", step: "gate", run: "run-3" });
    gone.put("t3-silent", "");
    const silent = "T3 did not say how run-3 stands: The server did not answer.";
    expect(pick(gone)).toMatchObject({ state: "held", why: silent });
    expect(gone.read(".t3/fork-night/2027-01-04/night.json")).toContain('"state":"running"');
    NodeFS.rmSync(NodePath.join(gone.home, "t3-silent"));
    expect(pick(gone)).toMatchObject({ state: "running", notes: [] });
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
    one.put("t3-silent", "");
    const why = "T3 did not say how th4 stands: The server did not answer.";
    expect(pick(one)).toMatchObject({ state: "held", why });
    NodeFS.rmSync(NodePath.join(one.home, "t3-silent"));
    // A thread that the owner deleted asks nothing.
    NodeFS.rmSync(NodePath.join(one.home, "threads/th4"));
    expect(pick(one)).toMatchObject({ state: "running" });
    expect(pick(one)).not.toHaveProperty("question");
    // No report brought it to them, so this night's does.
    one.json("2027-01-04/morning.json", {});
    expect(pick(one)).toMatchObject({
      state: "held",
      why: "the question of 2027-01-04 did not reach you",
      question: "Pins?",
    });
  });

  it("reads the days as someone may write them, and holds the nights at a word that is none", () => {
    for (const lines of ["nights: Mon, TUE\n", "nights: mon,tue\n", "Nights:tue  wed\n"]) {
      const one = evening();
      one.put(".t3/fork-night/on", lines);
      expect(pick(one)).toMatchObject({ state: "running", target: TARGET });
    }
    for (const lines of ["nights: tuesday\n", "nights: tue, tuesday\n", "nights: wed tuesday\n"]) {
      const one = evening();
      one.put(".t3/fork-night/on", lines);
      const why = `this Mac lacks a day of the week for "tuesday" in ${one.nights}/on`;
      expect(pick(one)).toMatchObject({ state: "held", why });
    }
  });

  it("names everything that this Mac lacks for a night or its install, before any agent works", () => {
    const one = evening();
    one.put(".t3/workflows/upstream-upgrade.role", "installer\n");
    one.put(".t3/workflows/desktop-app.mode", "tundra\n");
    NodeFS.rmSync(NodePath.join(one.home, ".t3/fork-install/job-proved"));
    one.put(".t3/userdata/settings.json", JSON.stringify({ defaultRuntimeMode: "full-access" }));
    one.put("repos/t3code/.env", "KEY=\n");
    one.git("config", "user.email", "me@home");
    one.put("bin/mergiraf", "#!/bin/sh\nexit 1\n");
    one.put("bin/gh", GH.replace("exit 0", "exit 1"));
    expect(pick(one)).toMatchObject({
      state: "held",
      why: `this Mac lacks the role upgrader, upstream's own app, a first install by the job with the owner there, a T3 project of ${one.clone} on Supervised, ${one.home}/repos/t3code/.env with its key, the address that fork/main's commits have, mergiraf, a login of gh`,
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
    for (const key of ["author.email", "committer.email"]) {
      const other = evening();
      other.git("config", key, "me@home");
      expect(pick(other)["why"]).toBe("this Mac lacks the address that fork/main's commits have");
    }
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
