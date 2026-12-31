// oxlint-disable effecttsgo/node-builtin-import -- The script is run on a made-up home, as the workflow runs it.
// Fork-only. What of an agent's work a night takes in (overnight.ts's `join`), and what it must pass before
// anyone reviews it (gate.ts). What the checks print is put together from the words that they print.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  ceiling,
  CLAIM,
  commits,
  gitIn,
  GREEN,
  HEAD,
  linesOf,
  nightOf,
  put,
  said,
  secondsAt,
  TARGET,
} from "./overnight.testing.ts";
import { todo } from "./verdict.ts";
import { SAYS } from "./losses.ts";

const BRANCH = "upgrade/7026-2027-01-05";
const MERGED = { outcome: "merged", why: "", thread: "up" };
const BY_HAND = "its agent merged by hand what others landed, which no check compares";
type Night = ReturnType<typeof nightOf>;
/** A night whose agent left its work in the clone. */
const worked = (made: Record<string, unknown> = {}): Night => {
  const one = nightOf({ branch: BRANCH, ...made });
  one.git("reset", "-q", "--hard", "night");
  expect(one.step("claim")["state"]).toBe("running");
  return one;
};
/** Changes what the night's steps have noted so far. */
const noted = (one: Night, change: Record<string, unknown>): void =>
  one.json("2027-01-05/night.json", {
    ...JSON.parse(one.read(".t3/fork-night/2027-01-05/night.json")),
    ...change,
  });
const commit = (one: Night, files: Record<string, string>, message = "more"): string => {
  for (const [path, text] of Object.entries(files)) put(NodePath.join(one.clone, path), text);
  one.git("add", "-A");
  one.git("commit", "-q", "--no-verify", "-m", message);
  return one.git("rev-parse", "HEAD");
};
/** Someone else's commit on fork/main, with files in it. */
const someone = (one: Night, files: Record<string, string>): string => {
  one.someone();
  const other = NodePath.join(one.home, "other");
  for (const [path, text] of Object.entries(files)) put(NodePath.join(other, path), text);
  const git = gitIn(other);
  git("add", "-A");
  git("-c", "user.name=o", "-c", "user.email=o@o", "commit", "-q", "-m", "o");
  git("push", "-q", "origin", `HEAD:${HEAD}`);
  return git("rev-parse", "HEAD");
};
const join = (one: Night, given: Record<string, unknown> = {}) =>
  one.step("join", "06T02:00", { ...MERGED, ...given });

describe("join", () => {
  it("takes in the merge and what its agent gave up, the second agent's too", () => {
    const one = worked();
    const before = one.refs();
    expect(join(one, { dropped: [{ name: "a.ts", why: "gone\nupstream" }] })).toMatchObject({
      state: "running",
      start: commits.start,
      merged: commits.merged,
      commit: commits.commit,
      dropped: { "a.ts": "gone\nupstream" },
    });
    expect(one.told("join")).toEqual(["The merge's agent was set to claude-opus-5-6."]);
    const mended = commit(one, { "a.ts": "mended\n" });
    expect(join(one, { dropped: [{ name: "b.ts", why: "b" }] })).toMatchObject({
      commit: mended,
      merged: commits.merged,
      dropped: { "a.ts": "gone\nupstream", "b.ts": "b" },
    });
    expect(one.refs()).toEqual(before);
  });

  it("ends the night with the agent's reason, and asks what only the owner can decide", () => {
    const one = worked();
    const why = `it  took\n\n---\n${"x".repeat(500)}`;
    const failed = join(one, { outcome: "failed", why, question: "shall it?" });
    expect(failed).toMatchObject({ state: "held", why: `it took --- ${"x".repeat(387)}…` });
    expect(failed["question"]).toBeUndefined();
    expect(
      join(one, { outcome: "owner", why: "upstream has its own list", question: "whose?" }),
    ).toMatchObject({ state: "held", why: "upstream has its own list", question: "whose?" });
  });

  it.each<[string, (one: Night) => void, string]>([
    [
      "a file in no commit",
      (one) => put(NodePath.join(one.clone, "new.ts"), ""),
      "its agent left work that is in no commit",
    ],
    [
      "a merge that is not committed, and changes nothing",
      (one) => {
        one.git("reset", "-q", "--hard", commits.start);
        one.git("merge", "-q", "-s", "ours", "--no-commit", TARGET);
      },
      "its agent left work that is in no commit",
    ],
    [
      "no merge",
      (one) => one.git("reset", "-q", "--hard", commits.start),
      `its agent left no merge of ${TARGET}`,
    ],
    [
      "a commit before the merge",
      (one) => {
        one.git("reset", "-q", "--hard", commits.start);
        commit(one, { "fork.ts": "no more\n" });
        one.git("merge", "-q", "--no-ff", "-m", "merge", TARGET);
      },
      "its agent changed fork/main before the merge",
    ],
    [
      "what others landed left out by a second merge",
      (one) => {
        someone(one, { "b.test.ts": "theirs\n" });
        one.git("fetch", "-q", "origin");
        one.git("merge", "-q", "-s", "ours", "-m", "theirs too", "origin/fork/main");
      },
      BY_HAND,
    ],
    [
      "a conflict with what others landed settled by hand, and more landed since",
      (one) => {
        someone(one, { "fork.ts": "theirs\n" });
        one.git("fetch", "-q", "origin");
        one.git("merge", "-q", "-X", "ours", "-m", "theirs too", "origin/fork/main");
        commit(one, { "a.ts": "a fix\n" });
        someone(one, { "c.ts": "theirs\n" });
      },
      BY_HAND,
    ],
    [
      "such a merge, brought in by one that git made",
      (one) => {
        const theirs = someone(one, { "b.test.ts": "theirs\n" });
        one.git("fetch", "-q", "origin");
        one.git("checkout", "-q", "--detach");
        one.git("merge", "-q", "-s", "ours", "-m", "theirs too", theirs);
        const byHand = one.git("rev-parse", "HEAD");
        one.git("checkout", "-q", "-");
        one.git("merge", "-q", "--no-ff", "-m", "both", byHand);
      },
      BY_HAND,
    ],
    [
      "the commits that were reviewed made anew",
      (one) => {
        noted(one, { gated: commits.commit });
        one.git("commit", "-q", "--amend", "-m", "another fix");
      },
      "its agent changed the commits that the reviews read",
    ],
    [
      "nothing new after a review",
      (one) => noted(one, { gated: commits.commit }),
      "its agent mended nothing of what the reviews found",
    ],
  ])("takes in no work with %s", (_, leave, why) => {
    const one = worked();
    leave(one);
    const said = join(one);
    expect(said).toMatchObject({ state: "held", why });
    expect(said["commit"]).toBeUndefined();
  });

  it("merges what others landed since, whether or not the agent did so itself", () => {
    for (const isDone of [false, true]) {
      const one = worked();
      someone(one, { "theirs.ts": "theirs\n" });
      // How others merged what they landed is theirs to say.
      const other = gitIn(NodePath.join(one.home, "other"));
      other("checkout", "-q", "-b", "side", "HEAD~1");
      const as = ["-c", "user.name=o", "-c", "user.email=o@o"];
      other(...as, "commit", "-q", "--allow-empty", "-m", "side");
      other(...as, "merge", "-q", "-s", "ours", "-m", "by hand", "-");
      other("push", "-q", "origin", `HEAD:${HEAD}`);
      const theirs = other("rev-parse", "HEAD");
      if (isDone) {
        one.git("fetch", "-q", "origin");
        one.git("merge", "-q", "--no-ff", "-m", "theirs too", theirs);
      }
      const said = join(one);
      expect(said).toMatchObject({ state: "running", start: theirs, merged: commits.merged });
      expect(one.git("log", "-1", "--format=%H %P")).toBe(
        `${String(said["commit"])} ${commits.commit} ${theirs}`,
      );
    }
  });

  it("makes its own merge anew where a kill left half of it", () => {
    const one = worked();
    const theirs = someone(one, { "theirs.ts": "theirs\n" });
    one.git("fetch", "-q", "origin");
    one.git("merge", "-q", "--no-ff", "--no-commit", "origin/fork/main");
    expect(join(one)).toMatchObject({ state: "running", start: theirs });
    expect(one.git("log", "-1", "--format=%P")).toBe(`${commits.commit} ${theirs}`);
  });

  it("takes in an agent's merge that was made on what others landed", () => {
    const one = worked();
    const theirs = someone(one, { "theirs.ts": "theirs\n" });
    one.git("fetch", "-q", "origin");
    one.git("reset", "-q", "--hard", theirs);
    one.git("merge", "-q", "--no-ff", "-m", "merge", TARGET);
    const merged = one.git("rev-parse", "HEAD");
    expect(join(one)).toMatchObject({ state: "running", start: theirs, merged, commit: merged });
  });

  it("ends the night where others landed what conflicts, and leaves no half of a merge", () => {
    const one = worked();
    const theirs = someone(one, { "fork.ts": "theirs\n" });
    expect(join(one)).toMatchObject({
      state: "held",
      why: `fork/main moved to ${theirs.slice(0, 11)} during the night, and that conflicts with the merge`,
    });
    expect(one.git("status", "--porcelain")).toBe("");
    expect(one.git("rev-parse", "HEAD")).toBe(commits.commit);
  });

  it("ends the night where fork/main has the Nightly already, and calls its own merge there unproven", () => {
    const others = worked();
    const tree = `${TARGET}^{tree}`;
    const parents = ["-p", commits.start, "-p", TARGET];
    const theirs = others.git("commit-tree", tree, ...parents, "-m", "theirs");
    others.git("push", "-q", "--no-follow-tags", "origin", `${theirs}:${HEAD}`);
    const claim = others.claim();
    expect(join(others)).toMatchObject({
      state: "held",
      why: `someone else merged ${TARGET} into fork/main meanwhile`,
    });
    expect(others.claim()).toEqual(claim);

    const early = worked();
    early.git("push", "-q", "--no-follow-tags", "origin", `${commits.merged}:${HEAD}`);
    expect(join(early)).toMatchObject({
      state: "held",
      why: expect.stringMatching(/^fork\/main on GitHub already has this night's merge/),
    });
    expect(early.claim()).toEqual(linesOf(`unproven: ${commits.merged} ${secondsAt("06T02:00")}`));
    expect(early.refs()[CLAIM]).toBeDefined();
  });
});

const INSTALL = "env CI=true node_modules/.bin/vp i --frozen-lockfile";
const VERIFY = `node scripts/fork/upstream-sync.ts verify --target ${TARGET}`;
/** A night whose work was taken in, with every check green. */
const joined = (made: Record<string, unknown> = {}): Night => {
  const one = nightOf({ branch: BRANCH, merged: commits.merged, commit: commits.commit, ...made });
  one.git("reset", "-q", "--hard", String(made["commit"] ?? "night"));
  one.put("surface", "total                              11         8\n");
  one.put("verify", said());
  one.onGitHub(GREEN);
  return one;
};
/** A night whose agent did this besides. */
const working = (files: Record<string, string | null>, sha = "night"): Night => {
  const one = joined();
  one.git("reset", "-q", "--hard", sha);
  for (const [path, text] of Object.entries(files))
    if (text === null) NodeFS.rmSync(NodePath.join(one.clone, path));
    else put(NodePath.join(one.clone, path), text);
  one.git("add", "-A");
  one.git("commit", "-q", "--no-verify", "--allow-empty", "-m", "more");
  const head = one.git("rev-parse", "HEAD");
  noted(one, { commit: head });
  return one;
};
const gate = (one: Night, time?: string) => one.step("gate", time);
const ran = (one: Night) => one.read("ran").split("\n").slice(0, -1);
const HELD = { state: "held", step: "gate" };
const notIt = () => `the clone is not on ${commits.commit.slice(0, 11)}, or has changes in it`;

describe("the gate", () => {
  it("puts the commit on its branch, and runs the checks one by one through the lease", () => {
    const one = joined({ dropped: { "a.ts::adds (%s)": "why" } });
    const item = `a.ts::adds (2): ${SAYS.title}`;
    one.put("verify", said([item]));
    const before = one.refs();
    expect(gate(one)).toMatchObject({
      state: "running",
      gated: commits.commit,
      losses: [{ item, why: "why" }],
      notes: [
        "Tests: no new failure; 2 of upstream's own.",
        "The fork's conflicts with upstream rose from 7 to 8.",
      ],
    });
    expect(one.refs()).toEqual({ ...before, [`refs/heads/${BRANCH}`]: commits.commit });
    expect(ran(one)).toEqual([
      INSTALL,
      "node scripts/fork/upstream-sync.ts surface",
      `${VERIFY} --dropped a.ts::adds (%s)`,
    ]);
    expect(one.read("leased").split("\n")[2]).toBe(
      `run machine --shared --label overnight -- mise exec node@26.0.0 -- ${ran(one)[2]}`,
    );
    expect(one.read(".t3/fork-night/2027-01-05/verify.txt")).toBe(said([item]));
  });

  it("checks only the commit that was taken in", () => {
    const one = joined({ gated: "earlier" });
    one.git("reset", "-q", "--hard", commits.merged);
    expect(gate(one)).toMatchObject({
      ...HELD,
      why: notIt(),
      gated: "earlier",
    });
    expect(ran(one)).toEqual([]);
    const edited = working({}, "night");
    put(NodePath.join(edited.clone, "fork.ts"), "edited\n");
    expect(gate(edited)).toMatchObject({
      ...HELD,
      why: expect.stringMatching(/has changes in it$/),
    });
    expect(ran(edited)).toEqual([]);
  });

  it.each([
    ["another commit is checked out", "git commit -q --allow-empty -m another"],
    ["a file is edited", "echo edited >fork.ts"],
    ["a file is added", "echo new >new.test.ts"],
  ])("passes nothing where %s while verify runs", (_, script) => {
    const one = joined();
    one.put("meanwhile.at", VERIFY);
    one.put("meanwhile", script);
    const said = gate(one);
    expect(said).toMatchObject({ ...HELD, why: notIt() });
    expect(said["gated"]).toBeUndefined();
  });

  it("clears the clone of what git does not show, and proves the hook again once it has installed", () => {
    const one = joined();
    put(NodePath.join(one.clone, ".env"), "KEY=another\n");
    put(NodePath.join(one.clone, ".env.local"), "KEY=another\n");
    one.put("meanwhile.at", INSTALL);
    one.put("meanwhile", 'cat .env* >"$HOME/seen"');
    expect(gate(one)["state"]).toBe("running");
    expect(one.read("seen")).toBe("KEY=pk_live_1\n");
    expect(() =>
      one.git("push", "-q", "--no-follow-tags", "origin", `${commits.commit}:${HEAD}`),
    ).toThrow("the nights push nothing else from this clone");

    const other = joined();
    other.put("meanwhile.at", INSTALL);
    other.put("meanwhile", "echo '#!/bin/sh' >node_modules/.bin/vp");
    const why = "the clone would let any step push fork/main: its pre-push hook does not run";
    expect(gate(other)).toMatchObject({ ...HELD, why });
    expect(ran(other)).toEqual([INSTALL]);
  });

  it("ends the night at a conflict's marks that neither side has", () => {
    const one = working({ "docs/a.md": "one\n>>>>>>> theirs\n" });
    const before = one.refs();
    expect(gate(one)).toMatchObject({
      ...HELD,
      why: "the merge left a conflict's marks in docs/a.md",
    });
    expect([one.refs(), ran(one)]).toEqual([before, []]);
  });

  it.each<[string, Record<string, string | null>, string]>([
    ["a tool's text", { "scripts/fork/ci.ts": "return true\n" }, "scripts/fork/ci.ts"],
    ["a tool taken away", { "scripts/fork/ci.ts": null }, "scripts/fork/ci.ts"],
    ["a new tool", { "scripts/fork/new.ts": "" }, "scripts/fork/new.ts"],
    ["GitHub's own", { ".github/workflows/x.yml": "" }, ".github/workflows/x.yml"],
    ["the lint", { "vite.config.ts": "" }, "vite.config.ts"],
    ["the lint's rules", { "oxlint-plugin-t3code/a.ts": "" }, "oxlint-plugin-t3code/a.ts"],
    ["check:changed", { "scripts/check-changed.ts": "" }, "scripts/check-changed.ts"],
    ...[
      "scripts/check-changed-command.ts",
      "scripts/test-cached.ts",
      "scripts/lib/cached-tests.ts",
      "scripts/lib/cli-test-files.ts",
      "apps/web/vite.config.ts",
      "apps/web/vite.unit.config.ts",
      "vite.package.config.ts",
      "apps/web/test/browserSetup.ts",
      "packages/shared/src/testing/workerLimit.ts",
      "scripts/fork/verdicts/v1.json",
      "scripts/lib/sharded-tests.ts",
      "apps/web/scripts/verify-eager-chunks.ts",
      // Vitest reads this one before a `vite.config.ts` beside it.
      "apps/web/vitest.config.mts",
      "apps/web/vite.config.js",
      "apps/server/src/testUtils/weightedShardSequencer.ts",
    ].map((path): [string, Record<string, string>, string] => [path, { [path]: "" }, path]),
    [
      "what the replay is held against",
      { "scripts/fork/surface.ts": ceiling(TARGET, 8, 11).replace('"v0"', '"v1"') },
      "scripts/fork/surface.ts",
    ],
    [
      "a number that is none",
      { "scripts/fork/surface.ts": ceiling(TARGET, 8, 11).replace("git: 11", "git: 11 + 9") },
      "scripts/fork/surface.ts",
    ],
  ])("ends the night where its agent changed %s", (_, files, path) => {
    const one = working(files);
    const before = one.refs();
    expect(gate(one)).toMatchObject({
      ...HELD,
      why: `the merge changed what checks it: ${path}. An upgrade by day can land that`,
    });
    expect([one.refs(), ran(one)]).toEqual([before, []]);
  });

  it("watches whatever a Vitest config of this repository runs before its tests", () => {
    const repo = NodePath.join(import.meta.dirname, "../..");
    const setups = gitIn(repo)("ls-files", ":!.repos")
      .split("\n")
      .filter((path) => /(?:^|\/)vi(?:te|test)[^/]*\.config\.\w+$/.test(path))
      .flatMap((path) => {
        const text = NodeFS.readFileSync(NodePath.join(repo, path), "utf8");
        return [...text.matchAll(/\b(?:setupFiles|globalSetup)\b:?\s*(\[[^\]]*\]|\w*)/g)].map(
          ([said, value = ""]) => {
            const list = value.startsWith("[")
              ? value
              : new RegExp(`const ${value} = (\\[[^\\]]*\\])`).exec(text)?.[1];
            const files = [...(list ?? "").matchAll(/"([^"]+)"/g)].map(([, file = ""]) =>
              NodePath.join(NodePath.dirname(path), file),
            );
            // Else a way of writing it that this case cannot read would pass.
            expect(files, `${path}: ${said}`).not.toEqual([]);
            return files;
          },
        );
      })
      .flat();
    const files = [...new Set(setups)].toSorted();
    expect(files).not.toEqual([]);
    const held = gate(working(Object.fromEntries(files.map((file) => [file, ""]))));
    const named = /^the merge changed what checks it: (.*)\. An upgrade/.exec(String(held["why"]));
    expect(named?.[1]?.split(", ").toSorted()).toEqual(files);
  });

  it("lets its agent write a test, settle what only builds the app, and take either side", () => {
    for (const files of [
      {
        "scripts/fork/a.test.ts": "",
        "scripts/scenarios/a.e2e.ts": "",
        "scripts/build-desktop-artifact.ts": "",
        "scripts/lib/brand-assets.ts": "",
        "scripts/lib/fork-icon-catalog.ts": "",
      },
      { "vite.config.ts": "upstream's\n\n\n\nits last\nthe fork's\n" },
      { "vite.config.ts": "upstream's new\n\n\n\nits last\n" },
    ]) {
      const one = working(files);
      one.onGitHub(GREEN, { headSha: one.git("rev-parse", "HEAD") });
      put(NodePath.join(one.home, "repos/github/8/sha"), one.git("rev-parse", "HEAD"));
      expect(gate(one)).toMatchObject({ state: "running", step: "gate" });
    }
  });

  it("holds the recorded conflicts to those that it counts", () => {
    const one = joined();
    for (const [surface, why] of [
      [
        "total    11   7\n",
        "scripts/fork/surface.ts records 8 and 11 conflicts with upstream, and 7 and 11 were counted",
      ],
      [
        "total    12   8\n",
        "scripts/fork/surface.ts records 8 and 11 conflicts with upstream, and 8 and 12 were counted",
      ],
      [
        "total    11\n",
        `the fork's conflicts with upstream could not be counted (${one.night}/surface.txt)`,
      ],
    ] as const) {
      one.put("surface", surface);
      expect(gate(one)).toMatchObject({ ...HELD, why });
    }
    expect(ran(one).filter((line) => line.includes("verify"))).toEqual([]);
  });

  it("names what others landed as what may have moved the count, once `join` took it in", () => {
    const one = worked();
    one.put("surface", "total    12   8\n");
    someone(one, { "theirs.ts": "theirs\n" });
    expect(join(one)["state"]).toBe("running");
    const why =
      "scripts/fork/surface.ts records 8 and 11 conflicts with upstream, and 8 and 12 were counted. Others landed on fork/main during the night, which may have moved the count";
    expect(gate(one)).toMatchObject({ ...HELD, why });
  });

  it("passes nothing where git cannot look for a conflict's marks", () => {
    const one = joined();
    one.instead(">>>>>>>) ", "echo no memory >&2; exit 128");
    expect(gate(one)).toMatchObject({
      ...HELD,
      why: `git could not look for a conflict's marks in ${commits.start.slice(0, 11)}: no memory`,
    });
  });

  it("ends the night where GitHub takes no branch, or the dependencies do not install", () => {
    const one = joined();
    one.git(
      "push",
      "-q",
      "--no-follow-tags",
      "origin",
      `${one.git("commit-tree", "HEAD^{tree}", "-m", "x")}:refs/heads/${BRANCH}`,
    );
    expect(gate(one)).toMatchObject({
      ...HELD,
      why: expect.stringMatching(/^GitHub did not take the night's branch: [^]*rejected/),
    });
    expect(ran(one)).toEqual([]);
    const other = joined();
    other.put("other.exit", "1");
    expect(gate(other)).toMatchObject({
      ...HELD,
      why: `the merge's dependencies did not install (${other.night}/dependencies.txt)`,
    });
    expect(ran(other)).toHaveLength(1);
  });
});

describe("the gate and GitHub", () => {
  it("waits for its tests, an hour at most, and never runs them here instead", () => {
    const one = joined();
    one.put("gh-late", "3");
    expect(gate(one)).toMatchObject({ state: "running" });
    expect(one.read("gh").match(/^run list/gm)).toHaveLength(4);
    const none = joined();
    none.put("gh-late", "999");
    expect(gate(none)).toMatchObject({
      ...HELD,
      why: expect.stringMatching(
        /^GitHub's tests of \w{11} did not end in an hour: GitHub has no /,
      ),
    });
    expect(none.read("gh").match(/^run list/gm)).toHaveLength(61);
    expect(ran(none).filter((line) => line.includes("verify"))).toEqual([]);
  });

  const ONLY = "1 failures only GitHub saw, green there before or new";
  it("runs its failed jobs once more where only GitHub saw a failure, and then asks verify again", () => {
    for (const [waits, isSlow] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      const one = joined();
      if (isSlow) one.put("slow", "");
      one.onGitHub([{ ...GREEN[0]!, attempt: 2 }], {}, waits ? "waits" : "again");
      one.onGitHub([{ name: "Server 1", files: { "a.test.ts": { adds: "failed" } } }]);
      one.put("verify", said([], [ONLY]));
      one.put("verify.exit", "1");
      one.put("verify-again", said());
      expect(gate(one)).toMatchObject({ state: "running", gated: commits.commit });
      expect(ran(one).filter((line) => line === VERIFY)).toHaveLength(2);
      expect(one.read("gh").match(/^run list/gm)).toHaveLength(isSlow ? 3 : 2);
      expect(
        one
          .read("gh")
          .split("\n")
          .filter((line) => /^run (rerun|cancel)/.test(line)),
      ).toEqual([
        "run rerun 8 -R someone/fork --failed",
        ...(waits ? ["run cancel 8 -R someone/fork", "run rerun 8 -R someone/fork --failed"] : []),
      ]);
    }
  });

  it("ends the night where GitHub fails again, or does not run them again", () => {
    const one = joined();
    one.onGitHub([{ ...GREEN[0]!, attempt: 2 }], {}, "again");
    one.onGitHub(GREEN);
    for (const name of ["verify", "verify-again"]) {
      one.put(name, said([], [ONLY]));
      one.put(`${name}.exit`, "1");
    }
    const why = `verify did not pass: ${ONLY} (${one.night}/verify.txt)`;
    expect(gate(one)).toMatchObject({ ...HELD, why });
    expect(one.read("gh").match(/^run rerun/gm)).toHaveLength(1);
    const stuck = joined();
    stuck.put("verify", said([], [ONLY]));
    stuck.put("verify.exit", "1");
    expect(gate(stuck)).toMatchObject({
      ...HELD,
      why: "GitHub did not run its failed jobs again: it cannot be rerun",
    });
    expect(stuck.read("gh").match(/^run rerun/gm)).toHaveLength(11);
    expect(ran(stuck).filter((line) => line === VERIFY)).toHaveLength(1);
  });
});

describe("the gate and verify", () => {
  it("ends the night at anything else that verify finds, and names it", () => {
    const one = joined();
    one.put("verify", said([], ["1 new failures: fix each in a commit", "check:changed failed"]));
    one.put("verify.exit", "1");
    const more = `(${one.night}/verify.txt)`;
    expect(gate(one)).toMatchObject({
      ...HELD,
      why: `verify did not pass: 1 new failures: fix each in a commit And 1 more. ${more}`,
    });
    expect(one.read("gh")).not.toContain("run rerun");
    one.put("verify-again", "upstream-sync: the merge is not committed\n");
    one.put("verify-again.exit", "2");
    expect(gate(one)).toMatchObject({
      ...HELD,
      why: `verify did not pass: upstream-sync: the merge is not committed ${more}`,
    });
  });

  it("stops where verify passed, and what it gives up is not to be found whole in what it said", () => {
    const one = joined({ dropped: { "a.ts": "why", "b.ts": "why" } });
    const gone = `a.ts: ${SAYS.file}`;
    const idle = `\n${SAYS.idle}: `;
    const gateOn = (text: string) => {
      one.put("verify", text);
      // Else the stand-in takes it for a second verify of one gate.
      NodeFS.rmSync(NodePath.join(one.home, "ran"), { force: true });
      return gate(one);
    };
    const unknown = "verify passed, but does not say in words known here what the merge gives up";
    for (const [text, by] of [
      [said([gone, `b.ts: ${SAYS.file}`]).replace(SAYS.sorted, "== The tests, sorted"), ""],
      [
        said([gone, `b.ts: ${SAYS.file}`]).replace(SAYS.accepted, "== Meant to go"),
        " by the name a.ts, b.ts",
      ],
      [said([gone]), " by the name b.ts"],
      // As many as were named, of another file.
      [said([gone, `b.tsx: ${SAYS.file}`]), " by the name b.ts"],
      // Another name than the one that is missing, and one that a test printed.
      [`${idle}'b.ts'.\n${said([gone])}${idle}'c.ts'.`, " by the name b.ts"],
    ] as const)
      expect(gateOn(text)).toMatchObject({
        ...HELD,
        why: `${unknown}${by} (${one.night}/verify.txt)`,
      });
    // Nothing was named, and the clone's own words are still not known.
    noted(one, { dropped: {} });
    expect(gateOn(said().replace(SAYS.accepted, "== Meant to go"))).toMatchObject(HELD);
    noted(one, { dropped: { "a.ts": "why", "b.ts": "why" } });
    // A mend put it back, and its name is still passed on.
    const passes = `${said([gone])}${idle}'b.ts'. A name is taken as its line prints it.\n`;
    expect(gateOn(passes)).toMatchObject({
      state: "running",
      losses: [{ item: gone, why: "why" }],
    });
    // The first agent named all of a `describe`, and the one that mended it a test that is still gone.
    const [test, all] = ["a.ts::sums > adds\n2", "a.ts::sums"];
    noted(one, { dropped: { [all]: "first", [test]: "second" } });
    const item = `${test}: ${SAYS.title}`;
    expect(gateOn(said([item]))).toMatchObject({
      question: expect.stringMatching(/ \(first second\)$/),
    });
    noted(one, { dropped: { [all]: "first", "a.ts::says": "second" } });
    expect(gateOn(said([item]))).toMatchObject({
      ...HELD,
      why: `${unknown} by the name a.ts::says (${one.night}/verify.txt)`,
    });
  });

  it.each([
    ["a file of the fork's", `fork.ts: ${SAYS.file}`],
    ["a test in it", `fork.ts::sums > adds 2: ${SAYS.title}`],
    ["one that runs no more", `fork.ts::sums > adds 2: ${SAYS.stopped}`],
    ["one that fails", `fork.ts::sums > adds 2: ${SAYS.otherwise}`],
    ["one that fails on GitHub", `fork.ts: ${SAYS.onGitHub}`],
    ["an upstream file with the fork's edit in it", `vite.config.ts: ${SAYS.file}`],
    ["one that upstream moved", `moved.ts: ${SAYS.file}`],
    ["the fork's edit", `a.ts: ${SAYS.edit}`],
    ["a failure that may be the fork's fix gone", "a.ts::adds: it passed before the merge"],
    ["a step that may be", "@t3tools/web#lint: the step fails as at the target"],
    ["a file that neither side has", `gone.ts: ${SAYS.stopped}`],
    ["words that are not known here", "a.ts: it is gone"],
    ["a test that is named as a job", `a.ts::says: ${SAYS.job} failed: no`],
    ["a test with a name of its own for it", `a.ts::says: ${SAYS.change}`],
    ["an error in words that are known here", `b: an error that names no file: ${SAYS.change}`],
    ["one of two lines, the first of them such", `a.ts: ${SAYS.change}\nand more`],
    [
      "a test whose name has such a line",
      `a.ts::says: ${SAYS.title}\n2: it passed before the merge`,
    ],
  ])("asks the owner before anything goes that may be the fork's: %s", (_, raw) => {
    const at = raw.includes("::") ? raw.lastIndexOf(": ") : raw.indexOf(": ");
    const one = joined({ dropped: { "a.ts": "its  own", [raw.slice(0, at)]: "its  own" } });
    one.put("verify", said([`a.ts: ${SAYS.file}`, raw]));
    const item = raw.replaceAll("\n", " ");
    const held = gate(one);
    expect(held).toMatchObject({
      ...HELD,
      why: `the merge gives up what may be the fork's: ${item}`,
      question: `the merge of ${TARGET} gives up what may be the fork's. Shall it go? ${item} (its own)`,
    });
    expect(held["gated"]).toBeUndefined();
  });

  it("asks for a file of the fork's too that lies where upstream moved another", () => {
    const one = joined();
    one.git("checkout", "-q", "--detach", commits.start);
    const start = commit(one, { "old.ts": "1\n2\n3\n4\n5\n", "moved.ts": "the fork's\n" });
    one.git("checkout", "-q", "-");
    noted(one, { start, dropped: { "moved.ts": "why" } });
    one.put("verify", said([`moved.ts: ${SAYS.file}`]));
    const why = `the merge gives up what may be the fork's: moved.ts: ${SAYS.file}`;
    expect(gate(one)).toMatchObject({ ...HELD, why });
  });

  it("leaves what is upstream's alone to both reviewers, and tells of what was not taken", () => {
    const one = joined({
      dropped: {
        "a.ts": "upstream moved it",
        "a.ts::sums": "upstream moved it",
        "vite.config.ts": "ours",
        "Server 1": "no runner",
      },
    });
    const theirs = [
      `a.ts: ${SAYS.file}`,
      `a.ts::sums > adds 2: ${SAYS.title}`,
      `a.ts::sums > adds 2: ${SAYS.stopped}`,
      `a.ts::sums > adds 2: ${SAYS.otherwise}`,
      `a.ts::sums > adds 2: ${SAYS.onGitHub}`,
    ];
    const job = `Server 1: ${SAYS.job} was cancelled`;
    const lines = said([...theirs, `vite.config.ts: ${SAYS.change}`, job]);
    // What a test prints is not what verify says.
    one.put("verify", `\n${SAYS.accepted}${todo([`fork.ts: ${SAYS.file}`])}\n${lines}`);
    expect(gate(one)).toMatchObject({
      state: "running",
      gated: commits.commit,
      losses: [
        ...theirs.map((item) => ({ item, why: "upstream moved it" })),
        { item: job, why: "no runner" },
      ],
      notes: [
        "Tests: no new failure; 2 of upstream's own.",
        "The fork's conflicts with upstream rose from 7 to 8.",
        `Whole files where upstream's change was not taken: vite.config.ts: ${SAYS.change} (ours).`,
      ],
    });
  });
});

describe("what is heavy", () => {
  it("waits for the lease, and starts nothing in a quiet window", () => {
    const one = joined();
    one.put("busy", "\n".repeat(20));
    // From 06:20 on: five times before the window, and fifteen after it.
    expect(gate(one, "06T06:20")).toMatchObject({ state: "running" });
    expect(one.read("leased").match(/^run/gm)).toHaveLength(23);
    const late = joined();
    late.put("busy", "\n".repeat(999));
    expect(gate(late, "06T06:20")).toMatchObject({ ...HELD, why: "it was not ready by 10:00" });
    // 220 minutes, without the twelve of the window.
    expect(late.read("leased").match(/^run/gm)).toHaveLength(208);
    expect(ran(late)).toEqual([]);
  });

  it("sends no reviewer after a verify that ended past 10:00", () => {
    const one = joined();
    const clock = (time: string) => String(secondsAt(time) * 1000);
    const file = NodePath.join(one.home, "clock");
    one.put("clock", clock("06T09:55"));
    one.put(
      "clock.mjs",
      `import { readFileSync } from "node:fs";\nDate.now = () => Number(readFileSync("${file}", "utf8"));\n`,
    );
    one.put("meanwhile.at", VERIFY);
    one.put("meanwhile", `echo ${clock("06T10:55")} >'${file}'`);
    const env = { T3_FORK_NOW: undefined, NODE_OPTIONS: `--import ${one.home}/clock.mjs` };
    expect(one.step("gate", undefined, {}, env)).toMatchObject({
      ...HELD,
      why: "it was not ready by 10:00",
      gated: commits.commit,
    });
  });
});

describe("the reviews", () => {
  const gated = (made: Record<string, unknown> = {}) =>
    nightOf({ commit: commits.commit, gated: commits.commit, losses: [], ...made });
  const review = (one: Night, ...reviews: ReadonlyArray<Record<string, unknown>>) =>
    one.step("review", "06T02:00", { reviews });
  const [P1, P2] = [
    { level: "P1", text: "it loses\na message" },
    { level: "P2", text: "a name" },
  ];
  const first = { reviewer: "first", thread: "r1", findings: [], agrees: true };
  const second = { reviewer: "second", thread: "r2", findings: [], agrees: true };

  it("let a commit through that nothing stops, and count what waits for a day", () => {
    const one = gated({ losses: [{ item: "a.ts: gone", why: "moved" }] });
    const file = `${one.night}/reviews.md`;
    expect(review(one, first, { ...second, findings: [P2, P2] })).toMatchObject({
      state: "running",
      blockers: [],
      reviewed: commits.commit,
      notes: [
        `Reviewed by agents set to claude-opus-5-6 and claude-mythos-5-2: 2 smaller findings that wait for a day (${file}).`,
      ],
    });
    expect(NodeFS.readFileSync(file, "utf8").split("\n")[0]).toBe(
      `- P2, second review of ${commits.commit.slice(0, 11)}: a name`,
    );
  });

  it("stop the night without both of them", () => {
    const failed = { reviewer: "second", failed: "no quota" };
    const why = "the second review gave no answer: no quota";
    expect(review(gated(), first, failed)).toMatchObject({ state: "held", why });
    const none = review(gated(), second);
    expect(none).toMatchObject({ state: "held", why: "the first review was not made" });
    expect(none["reviewed"]).toBeUndefined();
  });

  it("ask for a mend at a blocker, once, and only who raised it looks again", () => {
    const one = gated();
    const blocked = review(one, { ...first, findings: [P1, P2] }, second);
    expect(blocked).toMatchObject({ state: "running", blockers: ["it loses\na message"] });
    expect(blocked["reviewed"]).toBeUndefined();
    // T3 ended before it noted the step's end, so the same step runs again.
    expect(review(one, { ...first, findings: [P1, P2] }, second)).toEqual(blocked);
    const later = { ...blocked, commit: "new", gated: "new" };
    one.json("2027-01-05/night.json", later);
    expect(review(one, second)).toMatchObject({
      state: "held",
      why: "the first review was not made",
    });
    one.json("2027-01-05/night.json", later);
    expect(review(one, first)).toMatchObject({
      state: "running",
      reviewed: "new",
      blockers: [],
      notes: [
        `Reviewed by agents set to claude-opus-5-6 and claude-mythos-5-2: 1 mended, 1 smaller findings that wait for a day (${one.night}/reviews.md).`,
      ],
    });
    one.json("2027-01-05/night.json", later);
    const again = review(one, { ...first, findings: [P1] });
    expect(again).toMatchObject({
      state: "held",
      why: `the reviews found what one mend did not settle: it loses a message (${one.night}/reviews.md)`,
    });
    expect(again["reviewed"]).toBeUndefined();
  });

  it("take what the merge gives up only where both agree, and both have seen it", () => {
    const [gone, other] = ["a.ts: gone", "b.ts: gone"];
    const one = gated({ losses: [{ item: gone, why: "moved" }] });
    const { agrees: _, ...silent } = second;
    const blocked = review(one, first, silent);
    expect(blocked).toMatchObject({
      state: "running",
      blockers: ["It does not agree with what the merge gives up: a.ts: gone (moved)"],
    });
    // The mend gave another reason for the same.
    const losses = [{ item: gone, why: "moved, and here is where" }];
    const later = { ...blocked, commit: "new", gated: "new", losses };
    one.json("2027-01-05/night.json", later);
    expect(review(one, second)).toMatchObject({ state: "running", reviewed: "new" });
    one.json("2027-01-05/night.json", { ...later, losses: [...losses, { item: other, why: "" }] });
    const unseen = review(one, second);
    expect(unseen).toMatchObject({
      state: "held",
      why: "the mend gives up what only one review has seen: b.ts: gone ()",
    });
    expect(unseen["reviewed"]).toBeUndefined();
  });
});
