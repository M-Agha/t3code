import { describe, expect, it } from "vite-plus/test";

import { catalogDriftProblem, checkSteps, failedThereToo } from "./checks.ts";

describe("check:changed's steps", () => {
  it("reads which it kept, which it left to the suite, and which failed or timed out", () => {
    // As check:changed prints them: a failing step's block, then the summary.
    const output = [
      "",
      "> vp i18n  FAIL  13.5s",
      "Translations drifted",
      "",
      "> vp test (105 files)  FAIL  0.1s",
      "deferred, run 1",
      "",
      "> vp react compiler (2 files)  FAIL  0.1s",
      "deferred, run 1",
      "",
      "check:changed summary",
      "  pass  format  0.2s",
      "  FAIL  i18n  14.7s",
      "  TIMEOUT  knip  killed after 900s",
      "  FAIL  test (105 files)  0.1s",
      "  FAIL  react compiler (2 files)  0.1s",
      "  TIMEOUT: ran past 900s and was killed; this is not a check failure. Raise --timeout.",
      "  CI also runs: build",
    ].join("\n");
    expect(checkSteps(output, "deferred, run 1")).toEqual({
      kept: ["format", "i18n", "knip"],
      deferred: ["test (105 files)", "react compiler (2 files)"],
      failed: ["i18n", "knip"],
    });
    // A test step that ran, and failed, is a failure like any other.
    expect(
      checkSteps(
        "> vp test (1 files)  FAIL  9.0s\nboom\n\ncheck:changed summary\n  FAIL  test (1 files)  9.0s",
        "deferred, run 1",
      ),
    ).toEqual({
      kept: ["test (1 files)"],
      deferred: [],
      failed: ["test (1 files)"],
    });
    expect(checkSteps("it broke before any step", "x")).toEqual({
      kept: [],
      deferred: [],
      failed: [],
    });
    // Without its summary no step is known, so a deferral excuses nothing.
    const unsummed = output.replace("check:changed summary", "summary");
    expect(checkSteps(unsummed, "deferred, run 1")).toEqual({ kept: [], deferred: [], failed: [] });
    // A word upstream may add for a step that did not pass is no pass, whatever stands in its time's
    // place; and a table that a step prints is none of the summary's.
    expect(
      checkSteps(
        "  FAIL  a table  1.0s\n\ncheck:changed summary\n  pass  format  0.2s\n  NOT-RUN  knip  no config",
        "x",
      ),
    ).toEqual({ kept: ["format", "knip"], deferred: [], failed: ["knip"] });
    // Another run's marker, as a failing check that quotes this file would print, defers nothing.
    expect(checkSteps(output, "deferred, run 2").failed).toContain("test (105 files)");
  });
  it("lays a failed step on the target only when it prints there all that it prints here", () => {
    type Step = readonly [name: string, ...said: string[]];
    const failing = (...steps: Step[]) =>
      `${steps.map(([name, ...said]) => `\n> vp ${name}  FAIL  1.0s\n${said.join("\n")}\n`).join("")}\ncheck:changed summary\n  FAIL  x  1.0s\n`;
    const there = failing(
      ["unused patches", "a@1.2.0 is unused"],
      ["check", "e1 at a.ts:3:1", "Found 1"],
    );
    const asked = (...steps: Step[]) =>
      failedThereToo(
        steps.map(([name]) => name),
        failing(...steps),
        there,
      );
    expect(
      asked(["unused patches", "a@1.2.0 is unused"], ["check", "e1 at a.ts:9:2", "Found 1"]),
    ).toEqual(["unused patches", "check"]);
    expect(asked(["check", "e1 at a.ts:3:1", "e2 at b.ts:1:1", "Found 2"])).toEqual([]);
    expect(asked(["check", "e1 at a.ts:3:1", "e1 at a.ts:9:1", "Found 2"])).toEqual([]);
    // The step passes there, or timed out here and printed nothing.
    expect(asked(["knip", "unused file"])).toEqual([]);
    expect(failedThereToo(["check"], "  TIMEOUT  check  killed after 900s", there)).toEqual([]);
  });
  it("accepts only new entries whose words the fork's own lines add", () => {
    const committed = { a: "Settings", b: ["Sign in to ", ["product"], "."] };
    const forkAdded = "+  title: msg`Show parked items`,\n+  count: msg`Parked ${{ count }} items`";
    const plural = [
      ["count", "plural", { one: "Parked", other: ["Parked ", ["count"], " items"] }],
    ];
    expect(
      catalogDriftProblem(
        committed,
        { ...committed, c: "Show parked items", d: plural, e: [["title"], ", ", ["count"]] },
        forkAdded,
      ),
    ).toBeNull();
    expect(
      catalogDriftProblem(committed, { ...committed, c: "Open the inbox" }, forkAdded),
    ).toContain("no fork line adds");
    // A plural's branches are words too, and three letters are enough to trace one.
    const branch = [["count", "plural", { one: "Unread", other: ["Unread"] }]];
    for (const foreign of [branch, "Off"])
      expect(catalogDriftProblem(committed, { ...committed, c: foreign }, forkAdded)).toContain(
        "no fork line adds",
      );
    expect(catalogDriftProblem(committed, { ...committed, c: "of" }, forkAdded)).toBeNull();
    const wrapped = "+          Alerts also reach\n+          other devices.\n+        </T>";
    expect(
      catalogDriftProblem(
        committed,
        { ...committed, c: "Alerts also reach other devices." },
        wrapped,
      ),
    ).toBeNull();
    expect(catalogDriftProblem(committed, { a: "Settings" }, forkAdded)).toContain("no longer has");
    expect(catalogDriftProblem(committed, { ...committed, a: "Preferences" }, forkAdded)).toContain(
      "changed",
    );
  });
});
