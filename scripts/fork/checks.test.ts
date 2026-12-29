import { describe, expect, it } from "vite-plus/test";

import { catalogDriftProblem, checkSteps } from "./checks.ts";

describe("check:changed's steps", () => {
  it("reads which it kept, which it left to the suite, and which failed or timed out", () => {
    // As check:changed prints them: a failing step's block, then the summary.
    const output = [
      "",
      "> vp i18n  FAIL  13.5s",
      "Translations drifted",
      "",
      "> vp test (105 files)  FAIL  0.1s",
      "upstream-sync: deferred to the full suite",
      "",
      "> vp react compiler (2 files)  FAIL  0.1s",
      "upstream-sync: deferred to the full suite",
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
    expect(checkSteps(output)).toEqual({
      kept: ["format", "i18n", "knip"],
      deferred: ["test (105 files)", "react compiler (2 files)"],
      failed: ["i18n", "knip"],
    });
    // A test step that ran, and failed, is a failure like any other.
    expect(
      checkSteps("> vp test (1 files)  FAIL  9.0s\nboom\n  FAIL  test (1 files)  9.0s"),
    ).toEqual({
      kept: ["test (1 files)"],
      deferred: [],
      failed: ["test (1 files)"],
    });
    expect(checkSteps("it broke before any step")).toEqual({ kept: [], deferred: [], failed: [] });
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
