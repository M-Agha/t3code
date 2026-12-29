// oxlint-disable effecttsgo/node-builtin-import -- The test reads source files listed by git grep.
// Since 6145 a chat and its panels can draw in a window of their own, where the global `document` and
// its `Element` are another page's: the fork's focus moves read them, and did nothing there.
// Its limits: it reads the web files whose opening comment names the fork, line by line.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");

const FORK_HEADER = /\bFork \(|FORK\.md|the fork's/i;
const MAIN_WINDOW_ONLY =
  /(?<![.\w-])document[.;,)]|\b(?:window|globalThis)\.document\b|\binstanceof \w*(?:Element|Node)\b/;

/** Files that only ever run in the app's main window, each with why. */
const RUNS_THERE: Record<string, string> = {
  "apps/web/src/components/ui/swipe-sheet.tsx": "A phone's sheet; no window of its own there.",
  "apps/web/src/components/workflows/WorkflowNotificationCoordinator.tsx":
    "Mounted once, by the app.",
  "apps/web/src/pushAlerts/phoneAlerts.logic.ts": "A phone's browser; no window of its own there.",
  "apps/web/src/pushAlerts/phoneAlerts.ts": "Started once, by the app.",
};

it("the fork's web files read the document of the window they are drawn in", () => {
  const forkFiles = NodeChildProcess.execFileSync(
    "git",
    ["grep", "--untracked", "-l", "-i", "-E", "fork \\(|FORK\\.md|the fork's", "--"].concat(
      ":(glob)apps/web/src/**/*.ts",
      ":(glob)apps/web/src/**/*.tsx",
      ":(exclude,glob)**/*.test.*",
      ":(exclude,glob)**/*.story.*",
    ),
    { cwd: REPO_ROOT, encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .flatMap((path) => {
      const lines = NodeFS.readFileSync(NodePath.join(REPO_ROOT, path), "utf8").split("\n");
      return FORK_HEADER.test(lines.slice(0, 12).join("\n")) ? [{ path, lines }] : [];
    });
  // Far fewer means the header is written another way now, and this scan reads nothing.
  expect(forkFiles.length).toBeGreaterThan(15);

  const found = forkFiles.flatMap(({ path, lines }) =>
    path in RUNS_THERE
      ? []
      : lines.flatMap((line, index) =>
          !/^\s*(?:\/\/|\/?\*)/.test(line) && MAIN_WINDOW_ONLY.test(line)
            ? [`${path}:${index + 1}: ${line.trim()}`]
            : [],
        ),
  );
  expect(
    found,
    "These read the main window's page, though a chat or panel can be drawn in another window. Take " +
      "`document` from the element's `ownerDocument` or from the view it is drawn in, as " +
      "ThreadParked.tsx does. A file that only runs in the main window goes in RUNS_THERE with why.",
  ).toEqual([]);
});
