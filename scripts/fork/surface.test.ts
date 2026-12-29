import { describe, expect, it } from "vite-plus/test";

import { editedFiles, kindOf, surfaceProblems, surfaceReport } from "./surface.ts";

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
  it("fails on each count above its ceiling, and only then", () => {
    expect(surfaceProblems(files, { code: 2, test: 1, hunks: 5 })).toEqual([]);
    expect(surfaceProblems(files, { code: 1, test: 0, hunks: 4 })).toEqual([
      expect.stringContaining("2 upstream code files edited, 1 allowed"),
      expect.stringContaining("1 upstream test files edited, 0 allowed"),
      expect.stringContaining("5 hunks in upstream's files, 4 allowed"),
    ]);
  });
  it("ranks files by hunks times upstream's commits, and says when a ceiling can come down", () => {
    const report = surfaceReport(files, "v1", { code: 3, test: 1, hunks: 5 });
    expect(report).toContain("    10  2 hunks × 5 commits  apps/web/src/App.tsx");
    expect(report).toContain("The 1 costliest");
    expect(report).toMatch(/^all +5 +5 {2}\+6 −2$/m);
    expect(report).toContain("Below the ceiling: code 2 of 3.");
    expect(surfaceReport(files, "v1", { code: 2, test: 1, hunks: 5 })).not.toContain("Below");
  });
});
