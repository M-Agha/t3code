import { describe, expect, it } from "vite-plus/test";

import type { Replayed } from "./merge.ts";
import {
  editedFiles,
  editsReport,
  kindOf,
  replayProblem,
  replayReport,
  type Ceiling,
} from "./surface.ts";

// What `git diff -U0` prints for a code file edited in two places, a test, a manifest and a doc.
const diff = [
  "diff --git a/apps/web/src/App.tsx b/apps/web/src/App.tsx",
  "index 1111111..2222222 100644",
  "--- a/apps/web/src/App.tsx",
  "+++ b/apps/web/src/App.tsx",
  "@@ -3,0 +4 @@ import { a } from './a'",
  "+import { fork } from './fork'",
  "@@ -40 +41,2 @@ export const App = () => {",
  "-  const a = 1;",
  "+  const a = fork(1);",
  "+  const b = 2;",
  "diff --git a/apps/web/src/App.test.tsx b/apps/web/src/App.test.tsx",
  "--- a/apps/web/src/App.test.tsx",
  "+++ b/apps/web/src/App.test.tsx",
  "@@ -9 +9 @@",
  "-old",
  "+new",
  "diff --git a/knip.jsonc b/knip.jsonc",
  "--- a/knip.jsonc",
  "+++ b/knip.jsonc",
  "@@ -1,0 +2 @@",
  '+  "x",',
  "diff --git a/AGENTS.md b/AGENTS.md",
  "--- a/AGENTS.md",
  "+++ b/AGENTS.md",
  "@@ -1,0 +2 @@",
  "+text",
  "diff --git a/apps/web/logo.png b/apps/web/logo.png",
  "Binary files a/apps/web/logo.png and b/apps/web/logo.png differ",
  "",
].join("\n");
const files = editedFiles(diff, new Map([["apps/web/src/App.tsx", 5]]));

describe("the fork's surface", () => {
  it("counts each upstream file's hunks and lines, by kind", () => {
    expect(
      files.map(({ path, kind, plus, minus, hunks, churn }) => [
        path,
        kind,
        plus,
        minus,
        hunks,
        churn,
      ]),
    ).toEqual([
      ["apps/web/src/App.tsx", "code", 3, 1, 2, 5],
      ["apps/web/src/App.test.tsx", "test", 1, 1, 1, 0],
      ["knip.jsonc", "config", 1, 0, 1, 0],
      ["AGENTS.md", "doc", 1, 0, 1, 0],
      ["apps/web/logo.png", "code", 0, 0, 0, 0],
    ]);
    expect(kindOf("apps/server/stories/a.story.ts")).toBe("test");
    expect(kindOf("apps/server/src/orchestration-v2/testkit/World.ts")).toBe("test");
    expect(kindOf("apps/web/src/latest.ts")).toBe("code");
  });
  it("ranks files by hunks times upstream's commits", () => {
    const report = editsReport(files, "v1");
    expect(report).toContain("    10  2 hunks × 5 commits  apps/web/src/App.tsx");
    expect(report).toContain("The 1 costliest");
    expect(report).toMatch(/^code +2 +2 {2}\+3 −1$/m);
    expect(report).toMatch(/^all +5 +5 {2}\+6 −2$/m);

    const busy = new Map([
      ["apps/web/src/App.tsx", 5],
      ["knip.jsonc", 20],
      ["AGENTS.md", 20],
    ]);
    expect(editsReport(editedFiles(diff, busy), "v1")).toMatch(
      /The 3 costliest[^]*AGENTS\.md\n.*knip\.jsonc\n.*App\.tsx$/,
    );
  });
});

describe("the replayed conflicts", () => {
  const ceiling: Ceiling = { base: "v2", against: ["v0", "v1"], mergiraf: 3, git: 5 };
  const runs = (mergiraf: boolean, more: ReadonlyArray<string> = []): Replayed[] => [
    {
      against: "v0",
      byGit: ["a", "b", "c", ...more],
      byMergiraf: mergiraf ? ["a", "b", ...more] : null,
    },
    { against: "v1", byGit: ["a", "c"], byMergiraf: mergiraf ? ["a"] : null },
  ];
  it("fails when one more file conflicts than the ceiling allows, by mergiraf's count or else git's", () => {
    expect(replayProblem(runs(true), "v2", ceiling)).toBeNull();
    expect(replayProblem(runs(true, ["d"]), "v2", ceiling)).toContain(
      "4 replayed conflicts with mergiraf, 3 allowed",
    );
    expect(replayProblem(runs(false), "v2", ceiling)).toBeNull();
    expect(replayProblem(runs(false, ["d"]), "v2", ceiling)).toContain(
      "6 replayed conflicts with git alone, 5 allowed",
    );
  });
  it("fails on a base the ceiling was not measured on, and says what to record", () => {
    expect(replayProblem(runs(true), "v3", ceiling)).toContain(
      "record base v3, mergiraf 3, git 5 (it was 3 and 5)",
    );
    expect(replayProblem(runs(false), "v3", ceiling)).toContain("install mergiraf");
  });
  it("prints each Nightly's count, the files that conflict most, and a ceiling that can come down", () => {
    const report = replayReport(runs(true), "v2", ceiling);
    expect(report).toMatch(/^v0 +3 +2$/m);
    expect(report).toMatch(/^total +5 +3$/m);
    expect(report).toContain("   2  a\n   1  b");
    expect(report).not.toContain("Below the ceiling");
    expect(report).not.toContain("git's count is checked");
    const looser = { ...ceiling, mergiraf: 9, git: 9 };
    expect(replayReport(runs(true), "v2", looser)).toContain(
      "Below the ceiling (9): record mergiraf 3, git 5",
    );
    expect(replayReport(runs(true), "v3", looser)).not.toContain("Below the ceiling");
  });
  it("prints git's count alone when mergiraf does not start", () => {
    const report = replayReport(runs(false), "v2", ceiling);
    expect(report).toContain("git's count is checked");
    expect(report).toMatch(/^total +5$/m);
    expect(report).not.toContain("Below the ceiling");
    expect(replayReport(runs(false), "v2", { ...ceiling, git: 9 })).toContain(
      "Below the ceiling (9): record mergiraf <run with mergiraf>, git 5",
    );
  });
  it("lists the files that conflict most first, whatever order git named them in", () => {
    const named = [
      { against: "v0", byGit: ["c", "b", "a"], byMergiraf: null },
      { against: "v1", byGit: ["a"], byMergiraf: null },
    ];
    expect(replayReport(named, "v2", ceiling)).toContain("   2  a\n   1  b\n   1  c");
  });
});
