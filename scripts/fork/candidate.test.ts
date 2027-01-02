// oxlint-disable effecttsgo/node-builtin-import -- The script is run on a made-up home, as the workflow runs it.
// Fork-only. From a night's commit to the build that waits for the morning (candidate.ts), step by step.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  BUILD,
  commits,
  differs,
  HEAD,
  HIDES,
  nightOf,
  passed,
  put,
  secondsAt,
} from "./overnight.testing.ts";
import { beganAt } from "./trial.ts";

const BRANCH = "upgrade/7026-2027-01-05";
const ARCHIVE = `release/t3-${BUILD}-darwin-arm64.tar.gz`;
const sha256Of = (file: string) =>
  NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(file)).digest("hex");
type Night = ReturnType<typeof nightOf>;
/** A night that has its commit, checked out in the clone. */
const committed = (made: Record<string, unknown> = {}): Night => {
  const one = nightOf({ commit: commits.commit, ...made });
  one.git("reset", "-q", "--hard", commits.commit);
  return one;
};
const candidates = (one: Night): string[] =>
  NodeFS.readdirSync(NodePath.join(one.nights, "candidates")).toSorted();

describe("build", () => {
  it("builds the commit through the lease, and notes which build that was", () => {
    const one = committed();
    put(NodePath.join(one.clone, ".git/fork-builds"), `0.1.19-fork.1.1.1 ${commits.commit}\n`);
    const { built } = one.step("build");
    expect(built).toEqual({
      commit: commits.commit,
      version: BUILD,
      sha256: sha256Of(NodePath.join(one.clone, ARCHIVE)),
    });
    expect(one.read("ran")).toBe("bash scripts/fork/build.sh --official\n");
    expect(one.read("leased")).toMatch(/^run machine --shared /);
  });

  it("builds nothing but that commit, and says why a build failed", () => {
    const other = committed();
    other.git("reset", "-q", "--hard", commits.merged);
    const changed = committed();
    put(NodePath.join(changed.clone, "a.ts"), "changed\n");
    const why = `the clone is not on ${commits.commit.slice(0, 11)}, or has changes in it`;
    for (const one of [other, changed]) {
      expect(one.step("build")).toMatchObject({ state: "held", why });
      expect(one.read("ran")).toBe("");
    }
    // What git does not show would go into the build.
    const hidden = committed();
    put(NodePath.join(hidden.clone, ".env.local"), "KEY=another\n");
    hidden.put("meanwhile.at", "bash scripts/fork/build.sh");
    hidden.put("meanwhile", 'cat .env* a.ts fork.ts >"$HOME/seen"');
    const its = `${hidden.git("show", "HEAD:a.ts")}\n${hidden.git("show", "HEAD:fork.ts")}\n`;
    for (const [flag, path] of [
      ["--skip-worktree", "a.ts"],
      ["--assume-unchanged", "fork.ts"],
    ] as const) {
      hidden.git("update-index", flag, path);
      put(NodePath.join(hidden.clone, path), "hidden\n");
    }
    expect(hidden.step("build")["state"]).toBe("running");
    expect(hidden.read("seen")).toBe(`KEY=pk_live_1\n${its}`);
    // While it built.
    const late = committed();
    late.put("meanwhile.at", "bash scripts/fork/build.sh");
    late.put("meanwhile", "echo changed >a.ts\n");
    expect(late.step("build")).toMatchObject({ state: "held", why });
    const unseen = committed();
    unseen.put("meanwhile.at", "bash scripts/fork/build.sh");
    unseen.put("meanwhile", "git update-index --skip-worktree a.ts && echo changed >a.ts\n");
    expect(unseen.step("build")).toMatchObject({
      state: "held",
      why: differs(commits.commit, "a.ts"),
    });
    const failed = committed();
    failed.put("build", "one\nbuild: no Mac app of upstream's\n");
    failed.put("build.exit", "1");
    const held = failed.step("build");
    expect(held).toMatchObject({
      state: "held",
      why: `the build failed: build: no Mac app of upstream's (${failed.night}/build.txt)`,
    });
    expect(held["built"]).toBeUndefined();
  });

  it.each(HIDES)("builds nothing where %s makes git write other files", (_, hide, files) => {
    const one = committed();
    hide(one, commits.commit);
    one.git("reset", "-q", "--hard");
    expect(one.step("build")).toMatchObject({
      state: "held",
      why: differs(commits.commit, files),
    });
    expect(one.read("ran")).toBe("");
  });
});

describe("trial", () => {
  const built = { commit: commits.commit, version: BUILD, sha256: "" };
  it("tries the archive with this night's own copy of the trial, and tells its line", () => {
    const one = committed({ built });
    one.put("trial", `(node:1) a warning\n${BUILD} answered after 9 s.\n`);
    expect(one.step("trial")).toMatchObject({
      state: "running",
      tried: BUILD,
      notes: [`${BUILD} answered after 9 s.`],
    });
    expect(one.read("ran")).toBe(
      `node ${one.night}/bin/scripts/fork/trial.ts ${one.clone}/${ARCHIVE} ${one.night}\n`,
    );
  });

  it.each([
    [3, `${BUILD} failed its trial: it has lost a thread`],
    [2, "no trial: another trial holds the lock"],
    [1, "it broke"],
  ])("counts nothing as tried at exit %i", (exit, line) => {
    const one = committed({ built });
    one.put("trial", `${line}\n${exit === 1 ? "" : "/trial is left: busy\n"}`);
    one.put("trial.exit", String(exit));
    const held = one.step("trial");
    expect(held).toMatchObject({ state: "held", why: line });
    expect(held["tried"]).toBeUndefined();
  });
});

describe("candidate", () => {
  const OLDER = "0123456789".repeat(4);
  /** A night that built its commit and may lay it down. */
  const cleared = (made: Record<string, unknown> = {}): Night => {
    const one = committed({ branch: BRANCH, merged: commits.merged, began: secondsAt("05T22:00") });
    one.step("build");
    one.json("2027-01-05/night.json", {
      ...JSON.parse(one.read(".t3/fork-night/2027-01-05/night.json")),
      cleared: commits.commit,
      ...made,
    });
    put(NodePath.join(one.nights, "candidates", OLDER, "candidate.json"), "{}");
    put(NodePath.join(one.nights, "candidates/notes.txt"), "");
    return one;
  };

  it("lays the build down with the scripts of its commit, and takes the older one's place", () => {
    const one = cleared();
    one.git("push", "-q", "--no-follow-tags", "origin", `${commits.commit}:refs/heads/${BRANCH}`);
    one.git("push", "-q", "--no-verify", "--no-follow-tags", "origin", `${commits.commit}:${HEAD}`);
    // What the clone has by now is not what goes with the build.
    put(NodePath.join(one.clone, "scripts/fork/surface.ts"), "changed\n");
    const folder = NodePath.join(one.nights, "candidates", commits.commit);
    put(NodePath.join(folder, "left.txt"), "of a run that was cut off");
    expect(one.step("candidate", "06T02:41")).toMatchObject({
      state: "candidate",
      notes: ["Ready after 4 h 41 min."],
    });
    expect(candidates(one)).toEqual([commits.commit, "notes.txt"].toSorted());
    const has = (path: string) => NodeFS.readFileSync(NodePath.join(folder, path), "utf8");
    expect(JSON.parse(has("candidate.json"))).toEqual({
      version: BUILD,
      sha256: sha256Of(NodePath.join(folder, ARCHIVE)),
    });
    expect(NodeFS.readdirSync(folder).toSorted()).toEqual([
      "candidate.json",
      "evals",
      "package.json",
      "release",
      "scripts",
    ]);
    expect(NodeFS.readdirSync(NodePath.join(folder, "release"))).toContain("upstream");
    expect(has("release/upstream/app.zip")).toBe("upstream's app\n");
    expect(has("scripts/fork/surface.ts")).toBe(
      `${one.git("show", `${commits.commit}:scripts/fork/surface.ts`)}\n`,
    );
    expect(one.refs()[`refs/heads/${BRANCH}`]).toBeUndefined();
    expect(one.refs()[HEAD]).toBe(commits.commit);
  });

  it("stays as it is when the step runs again, unless something of it is not as it was", () => {
    const one = cleared();
    one.step("candidate");
    const folder = NodePath.join(one.nights, "candidates", commits.commit);
    const open = NodePath.join(folder, "open.txt");
    const archive = NodePath.join(folder, ARCHIVE);
    for (const [spoil, stays] of [
      [() => {}, true],
      [() => put(archive, "another"), false],
      [() => NodeFS.rmSync(archive), false],
      [() => NodeFS.rmSync(NodePath.join(folder, "candidate.json")), false],
    ] as const) {
      put(open, "an install reads here");
      spoil();
      expect(one.step("candidate")).toMatchObject({ state: "candidate" });
      expect(NodeFS.existsSync(open)).toBe(stays);
      const { sha256 } = JSON.parse(
        NodeFS.readFileSync(NodePath.join(folder, "candidate.json"), "utf8"),
      );
      expect(sha256Of(archive)).toBe(sha256);
    }
  });

  it("keeps the night's branch on GitHub until fork/main has it", () => {
    const one = cleared();
    one.git("push", "-q", "--no-follow-tags", "origin", `${commits.commit}:refs/heads/${BRANCH}`);
    expect(one.step("candidate")).toMatchObject({ state: "candidate" });
    expect(one.refs()[`refs/heads/${BRANCH}`]).toBe(commits.commit);
  });

  it("leaves the older one while an install may read from it", () => {
    const cut = cleared();
    put(NodePath.join(cut.home, ".t3/fork-install/run/to"), "");
    const waits = cleared();
    const logs = NodePath.join(waits.home, "Library/Logs/T3 Code (Fork)");
    NodeFS.mkdirSync(logs, { recursive: true });
    const holder = `${process.pid} ${beganAt(process.pid).replace(/ +/g, " ")}`;
    NodeFS.symlinkSync(holder, NodePath.join(logs, "auto-install.lock"));
    for (const one of [cut, waits]) {
      expect(one.step("candidate")).toMatchObject({ state: "candidate" });
      expect(candidates(one)).toContain(OLDER);
    }
  });

  it("is none where a step was left out, or the archive changed since its trial", () => {
    for (const [made, why] of [
      [
        { cleared: commits.merged },
        `${commits.commit.slice(0, 11)} did not pass every step, so it goes nowhere`,
      ],
      [
        { built: { commit: commits.commit, version: BUILD, sha256: "another" } },
        `the archive of ${BUILD} is not the one that was tried`,
      ],
    ] as const) {
      const one = cleared(made);
      expect(one.step("candidate")).toMatchObject({ state: "held", why });
      expect(one.read(`.t3/fork-night/candidates/${commits.commit}/candidate.json`)).toBe("");
      expect(candidates(one)).toContain(OLDER);
    }
  });

  it("comes after `land`, which passes what it need not push", () => {
    const one = passed();
    put(NodePath.join(one.nights, "on"), "nights: tue\n");
    expect(one.step("land")).toMatchObject({ state: "running", cleared: commits.commit });
    const held = passed({ tried: "another" }).step("land");
    expect(held["cleared"]).toBeUndefined();
  });
});
