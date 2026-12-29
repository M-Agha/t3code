// oxlint-disable effecttsgo/node-builtin-import -- the test reads the sources through git.
import * as NodeChildProcess from "node:child_process";

import { expect, it } from "vite-plus/test";

import { OFFERS_FRONTEND_CHOICE } from "./forkFrontendChoice";

/** `git grep` over the web app's sources, tests left out: `file:line's text` each. */
const grep = (pattern: string) =>
  NodeChildProcess.execFileSync(
    "git",
    [
      "grep",
      "-E",
      "-e",
      pattern,
      "--",
      ":/apps/web/src",
      ":(top,exclude,glob)apps/web/src/**/*.test.*",
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n");

it("no screen of ours offers to leave our screens for upstream's", () => {
  expect(OFFERS_FRONTEND_CHOICE).toBe(false);
  const offers = new Set(
    grep("desktopBridge\\??\\.(restoreBundledFrontend|chooseCustomFrontend)").map(
      (line) => line.split(":")[0],
    ),
  );
  // Upstream's two places, the command palette and the error page, each behind the constant once.
  const guards = grep("OFFERS_FRONTEND_CHOICE &&").map((line) => line.split(":")[0]);
  expect(offers.size).toBe(2);
  expect(guards.toSorted()).toEqual([...offers].toSorted());
});
