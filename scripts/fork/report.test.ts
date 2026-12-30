// oxlint-disable effecttsgo/node-builtin-import -- It runs the real Vitest on a throwaway project, as the script under test is run.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { nodeEnv, readReport } from "./suite.ts";

const REPO = NodePath.join(import.meta.dirname, "../..");
/** What the reporter wrote of a real run of these test files, and the exit code. */
const report = (files: Readonly<Record<string, string>>) => {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fork-report-")),
  );
  try {
    NodeFS.mkdirSync(NodePath.join(root, "node_modules"));
    NodeFS.symlinkSync(
      NodePath.join(REPO, "node_modules/vite-plus"),
      NodePath.join(root, "node_modules/vite-plus"),
    );
    for (const [name, text] of Object.entries({
      "package.json": '{"type":"module"}',
      "vite.config.ts": "export default {};",
      ...files,
    }))
      NodeFS.writeFileSync(NodePath.join(root, name), text);
    const written = NodePath.join(root, "report.json");
    const { status, stdout, stderr } = NodeChildProcess.spawnSync(
      NodePath.join(REPO, "node_modules/.bin/vp"),
      [
        "test",
        "run",
        "--reporter=default",
        `--reporter=${NodePath.join(import.meta.dirname, "report.ts")}`,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: { ...nodeEnv(REPO), FORCE_COLOR: "1", FORK_REPORT: written },
      },
    );
    return { status, output: stdout + stderr, ...readReport(written, root) };
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};

const IMPORTS = 'import { beforeAll, describe, expect, it } from "vite-plus/test";';
const LATER = "await new Promise((resolve) => setTimeout(resolve, 100));";

describe("the fork's reporter in a real Vitest", () => {
  it("gives every error of a file by itself, whole, and names each test by its end", () => {
    const { status, files, homeless } = report({
      "helper.ts": 'export const check = () => {\n  throw new Error("of a helper");\n};',
      "all.test.ts": `${IMPORTS}
describe("group", () => {
  beforeAll(() => { throw new Error("its hook"); });
  it("waits", () => {});
});
it("passes", () => {});
it.skip("is skipped", () => {});
it.todo("is todo");
it("checks twice", () => {
  expect.soft([1]).toEqual([2]);
  expect.soft("a").toBe("b");
});
it("fails in a helper", async () => {
  (await import("./helper.ts")).check();
});
it("has a cause", () => {
  throw new Error("in " + import.meta.filename + "\\nand below", { cause: new Error("why") });
});
it("leaves two behind", async () => {
  setTimeout(() => { throw new Error("loose"); });
  setTimeout(() => { throw new Error("loose"); });
  ${LATER}
});`,
      "broken.test.ts": 'throw new Error("it does not load");',
      "hook.test.ts": `${IMPORTS}
beforeAll(() => { throw new Error("the file's hook"); });
it("waits", () => {});`,
      "stray.test.ts": `${IMPORTS}
it("passes", async () => {
  void Promise.reject("just text");
  ${LATER}
});`,
    });
    const none = { passed: [], skipped: [], failed: [], errors: [] };
    expect(files).toEqual({
      "all.test.ts": {
        passed: ["passes", "leaves two behind"],
        skipped: ["group > waits", "is skipped", "is todo"],
        failed: [
          {
            test: "checks twice",
            message: [
              "AssertionError: expected [ 1 ] to deeply equal [ 2 ] (line 10)",
              "- Expected\n+ Received\n\n  [\n-   2,\n+   1,\n  ]",
              "AssertionError: expected 'a' to be 'b' // Object.is equality (line 11)",
              'Expected: "b"\nReceived: "a"',
            ].join("\n"),
          },
          // The line in this file, not the helper's own.
          { test: "fails in a helper", message: "Error: of a helper (line 14)" },
          {
            test: "has a cause",
            message: "Error: in all.test.ts\nand below (line 17)\nCaused by: Error: why (line 17)",
          },
        ],
        errors: [
          'in "group": Error: its hook (line 3)',
          "outside every test: Error: loose (line 20)",
          "outside every test: Error: loose (line 21)",
        ],
      },
      "broken.test.ts": { ...none, errors: ["Error: it does not load (line 1)"] },
      "hook.test.ts": {
        ...none,
        skipped: ["waits"],
        errors: ["Error: the file's hook (line 2)"],
      },
      "stray.test.ts": { ...none, passed: ["passes"] },
    });
    // Vitest names no file for a rejected text.
    expect(homeless).toEqual(["just text"]);
    expect(status).toBe(1);
  });
  it("keeps an error that names a file the run does not have", () => {
    const { status, files, homeless } = report({
      "vite.config.ts": 'export default { test: { globalSetup: "setup.ts" } };',
      "setup.ts": `export default ({ vitest }) => {
  const lost = { name: "Error", message: "lost", VITEST_TEST_PATH: "/gone.test.ts" };
  vitest.state.catchError(lost, "Unhandled Error");
};`,
      "a.test.ts": `${IMPORTS}
it("passes", () => {});`,
    });
    expect(files).toEqual({
      "a.test.ts": { passed: ["passes"], skipped: [], failed: [], errors: [] },
    });
    expect(homeless).toEqual(["Error: lost"]);
    expect(status).toBe(1);
  });
  it("says of a file whose process was killed that it did not end", () => {
    const { status, files, homeless } = report({
      "killed.test.ts": `${IMPORTS}
it("never ends", async () => {
  process.kill(process.pid, "SIGKILL");
  ${LATER}
});`,
    });
    expect(status).toBe(1);
    expect(files).toEqual({
      "killed.test.ts": {
        passed: [],
        skipped: ["never ends"],
        failed: [],
        errors: ["nothing says why the file is pending"],
      },
    });
    expect(homeless).toEqual([
      expect.stringContaining(
        "SIGKILL during started state while running test file killed.test.ts",
      ),
    ]);
  });
});
