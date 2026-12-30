// oxlint-disable effecttsgo/node-builtin-import -- It runs the real Vitest on a throwaway project, as the script under test is run.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import type { TestModule } from "vite-plus/test/node";

import ForkReporter from "./report.ts";
import { nodeEnv, readReport, REPORTERS, sameWords } from "./suite.ts";

const REPO = NodePath.join(import.meta.dirname, "../..");
/** What the reporter wrote of a real run of these test files, and the exit code. */
const report = (files: Readonly<Record<string, string>>) => {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fork-report-")),
  );
  try {
    NodeFS.mkdirSync(NodePath.join(root, "node_modules"));
    for (const name of ["vite-plus", "effect", "@effect"])
      NodeFS.symlinkSync(
        NodePath.join(REPO, "scripts/node_modules", name),
        NodePath.join(root, "node_modules", name),
      );
    for (const [name, text] of Object.entries({
      "package.json": '{"type":"module"}',
      "vite.config.ts": "export default {};",
      ...files,
    }))
      NodeFS.writeFileSync(NodePath.join(root, name), text);
    const written = NodePath.join(root, "report.json");
    const { status } = NodeChildProcess.spawnSync(
      NodePath.join(REPO, "node_modules/.bin/vp"),
      ["test", "run", ...REPORTERS],
      {
        cwd: root,
        env: { ...nodeEnv(REPO), FORCE_COLOR: "1", FORK_REPORT: written },
        // Vitest prints 50 MB of an error that causes itself.
        stdio: "ignore",
      },
    );
    return { status, ...readReport(written, root) };
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};

const IMPORTS = 'import { beforeAll, describe, expect, it } from "vite-plus/test";';
const LATER = "await new Promise((resolve) => setTimeout(resolve, 100));";

const ITSELF = "made((e) => { e.cause = e; })";
const RED = 'new Tagged({ text: "\\u001b[31mred" })';
/**
 * What a test can throw, by its code: any two of these are two failures. Those of a line differ in one
 * part, and all are thrown at one line of the test file, so nothing but that part tells them apart.
 */
const SHAPES = [
  ['new Error("a")', 'new Error("b")', 'new TypeError("a")', 'new Own("a")', 'new Error("")'],
  ['"a"', '"b"', "undefined", "null", "1", "{}"],
  ["{ code: 1 }", "{ code: 2 }", '{ code: "1" }', "{ code: 1n }", "{ kode: 1 }"],
  ["{ code: 1, at: undefined }", '{ "code: 1, at": undefined }', '{ code: "1, at: undefined" }'],
  ["{ a: { b: { c: [1, 2] } } }", "{ a: { b: { c: [1, 3] } } }", "{ a: { b: { c: [[1], 2] } } }"],
  ["{ a: ONE, b: ONE }", "{ a: ONE, b: { n: 1 } }"],
  ['new Tagged({ reason: "a" })', 'new Tagged({ reason: "b" })', 'new Tagged({ why: "a" })'],
  // Fields that Vitest's own output leaves out.
  ['new Tagged({ expected: "a" })', 'new Tagged({ expected: "b" })'],
  ["new Tagged({ line: 1 })", "new Tagged({ line: 2 })"],
  ['new Tagged({ type: "a" })', 'new Tagged({ type: "b" })'],
  ["{ at: { stacks: 1 } }", "{ at: { stacks: 2 } }"],
  ['new Tagged({ text: "a".repeat(2e4) + "b" })', 'new Tagged({ text: "a".repeat(2e4) + "c" })'],
  [RED, "made((e) => { e.name = 5; })", "made((e) => { e.name = 6; })"],
  ["made((e) => { e.stack = 5; })", "made((e) => { e.stack = 6; })"],
  ["null", "undefined", '"a"', '"b"', "{ code: 1 }", "{ code: 2 }", '{ name: "a" }'].map(
    (cause) => `new Error("a", { cause: ${cause} })`,
  ),
  ['Error("a")', 'Error("b")', 'TypeError("a")', 'Own("a")', "Tagged({ code: 1 })"].map(
    (cause) => `new Error("a", { cause: new ${cause} })`,
  ),
  ['"a"', '"b"', 'new Error("a")'].map(
    (cause) => `new Error("a", { cause: new Error("a", { cause: ${cause} }) })`,
  ),
  ['[new Error("a"), "b"], "all"', '[new Error("a"), "c"], "all"', '[new Error("a")], "all"'].map(
    (parts) => `new Error("a", { cause: new AggregateError(${parts}) })`,
  ),
  ['new Error("a", { cause: new AggregateError([new Error("a"), "b"], "some") })'],
  ['new Tagged({ inner: new Error("a") })', 'new Tagged({ inner: new Error("b") })'],
  // The error itself: in its cause, in its cause's cause and in a field.
  [ITSELF, 'made((e) => { e.cause = new Error("made", { cause: e }); })'],
  ["made((e) => { e.at = { up: e }; })"],
  // A getter that throws.
  ['"a"', '"b"'].map(
    (what) =>
      `made((e) => Object.defineProperty(e, "bad", { get: () => { throw new Error(${what}); } }))`,
  ),
  // Their messages are cut alike.
  ["2", "3"].map((n) => `of(() => expect({ ...LONG, n: 1 }).toEqual({ ...LONG, n: ${n} }))`),
  // Of these the diff says only that nothing shows.
  ["1", "2"].map((n) => `of(() => expect({ ...LONG, n: ${n} }).toBe({ ...LONG, n: ${n} }))`),
  ['of(() => assert.equal(1, 2, "a"))', 'of(() => assert.strictEqual(1, 2, "a"))'],
].flat();
const SHAPES_FILE = `import assert from "node:assert";
import { expect } from "vite-plus/test";
class Own extends Error {}
class Tagged extends Error {
  _tag = "Tagged";
  constructor(fields) { super(""); Object.assign(this, fields); }
}
const ONE = { n: 1 };
const LONG = { a: "a".repeat(50), b: [1, 2, 3] };
const made = (change) => { const error = new Error("made"); change(error); return error; };
const of = (run) => { try { run(); } catch (error) { return error; } };
export const shapes = {
${SHAPES.map((code) => `  ${JSON.stringify(code)}: () => (${code}),`).join("\n")}
};`;

describe("the fork's reporter in a real Vitest", () => {
  it("gives every error of a file by itself, whole, and names each test by its end", () => {
    const { status, files, homeless } = report({
      "helper.ts": `export const check = () => {
  throw new Error("of a helper");
};
export const wait = async () => {
  await null;
  check();
};`,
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
it("fails after a wait", async () => { await (await import("./helper.ts")).wait(); });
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
      "skipped.test.ts": `${IMPORTS}
it.skip("waits", () => {});`,
      "stray.test.ts": `${IMPORTS}
it("passes", async () => {
  void Promise.reject("just text");
  ${LATER}
});`,
    });
    const none = { passed: [], skipped: [], unrun: [], failed: [], errors: [] };
    expect(files).toEqual({
      "all.test.ts": {
        passed: ["passes", "leaves two behind"],
        skipped: ["is skipped", "is todo"],
        unrun: ["group > waits"],
        failed: [
          {
            test: "checks twice",
            message: [
              "AssertionError: expected [ 1 ] to deeply equal [ 2 ] (line 10)",
              "- Expected\n+ Received\n\n  [\n-   2,\n+   1,\n  ]",
              "  operator: 'deepStrictEqual'\n  ok: false",
              "AssertionError: expected 'a' to be 'b' // Object.is equality (line 11)",
              'Expected: "b"\nReceived: "a"',
              "  operator: 'strictEqual'\n  ok: false",
            ].join("\n"),
          },
          // The line in this file, not the helper's own.
          { test: "fails in a helper", message: "Error: of a helper (line 14)" },
          { test: "fails after a wait", message: "Error: of a helper (line 16)" },
          {
            test: "has a cause",
            message: "Error: in all.test.ts\nand below (line 18)\n  cause: Error: why (line 18)",
          },
        ],
        errors: [
          'in "group": Error: its hook (line 3)',
          "outside every test: Error: loose (line 21)\n  type: 'Uncaught Exception'",
          "outside every test: Error: loose (line 22)\n  type: 'Uncaught Exception'",
        ],
      },
      "broken.test.ts": { ...none, errors: ["Error: it does not load (line 1)"] },
      "hook.test.ts": {
        ...none,
        unrun: ["waits"],
        errors: ["Error: the file's hook (line 2)"],
      },
      "skipped.test.ts": { ...none, skipped: ["waits"] },
      "stray.test.ts": { ...none, passed: ["passes"] },
    });
    // Vitest names no file for a rejected text.
    expect(homeless).toEqual(["{ type: 'Unhandled Rejection', message: 'just text' }"]);
    expect(status).toBe(1);
  });
  it("tells a test that a broken hook or layer kept from running from one its author skipped", () => {
    const imports = `import { aroundAll, beforeAll, describe, it } from "vite-plus/test";
const breaks = () => { throw new Error("breaks"); };`;
    // Vitest calls each of them skipped.
    const skips = `it.skip("skipped", () => {});
it.todo("todo");
it.skipIf(true)("gated", () => {});
describe.skip("none", () => { it("of it", () => {}); });`;
    const { files } = report({
      // Vitest refuses an `only` where CI is set.
      "vite.config.ts": "export default { test: { allowOnly: true } };",
      "file.test.ts": `${imports}\nbeforeAll(breaks);\nit("meant", () => {});\n${skips}`,
      "around.test.ts": `${imports}\naroundAll(breaks);\nit("meant", () => {});\n${skips}`,
      "group.test.ts": `${imports}
it("beside", () => {});
it("itself", (test) => test.skip());
describe("group", () => { beforeAll(breaks); describe("deep", () => { it("meant", () => {}); }); ${skips} });`,
      "layer.test.ts": `import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
it("beside", () => {});
it.layer(Layer.effectDiscard(Effect.die("breaks")))("layer", (it) => {
  it.effect("meant", () => Effect.void);
  it.effect.skip("skipped", () => Effect.void);
});`,
      "only.test.ts": `${imports}\nit.only("meant", () => {});\nit("beside", () => {});`,
    });
    const told = Object.entries(files ?? {}).map(
      ([file, { passed, skipped, unrun, failed, errors }]) =>
        [file, { passed, skipped, unrun, broken: failed.length + errors.length }] as const,
    );
    const skipped = ["skipped", "todo", "gated", "none > of it"];
    expect(Object.fromEntries(told)).toEqual({
      "file.test.ts": { passed: [], skipped, unrun: ["meant"], broken: 1 },
      "around.test.ts": { passed: [], skipped, unrun: ["meant"], broken: 1 },
      "group.test.ts": {
        passed: ["beside"],
        skipped: ["itself", ...skipped.map((test) => `group > ${test}`)],
        unrun: ["group > deep > meant"],
        broken: 1,
      },
      "layer.test.ts": {
        passed: ["beside"],
        skipped: ["layer > skipped"],
        unrun: ["layer > meant"],
        broken: 1,
      },
      "only.test.ts": { passed: ["meant"], skipped: ["beside"], unrun: [], broken: 0 },
    });
  });
  it("tells a test that skipped itself from one that never started, where a hook above it breaks after it", () => {
    const imports = `import { afterAll, aroundAll, beforeEach, describe, it } from "vite-plus/test";
const breaks = () => { throw new Error("breaks"); };`;
    const skips = `it("itself", (test) => test.skip());\nit("ran", () => {});`;
    const { files } = report({
      "file.test.ts": `${imports}\nafterAll(breaks);\n${skips}`,
      "group.test.ts": `${imports}
describe("group", () => { afterAll(breaks); ${skips}\ndescribe("deep", () => { ${skips} }); });`,
      "around.test.ts": `${imports}
aroundAll(async (runSuite) => { await runSuite(); breaks(); });\n${skips}`,
      "each.test.ts": `${imports}
afterAll(breaks);
describe("each", () => { beforeEach((test) => test.skip()); it("itself", () => {}); });
it("ran", () => {});`,
      "layer.test.ts": `import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
it.layer(Layer.effectDiscard(Effect.addFinalizer(() => Effect.die("breaks"))))("layer", (it) => {
  it.effect("itself", (test) => Effect.sync(() => test.skip()));
  it.effect("ran", () => Effect.void);
});`,
    });
    const told = Object.entries(files ?? {}).map(
      ([file, { passed, skipped, unrun, errors }]) =>
        [file, { passed, skipped, unrun, broken: errors.length }] as const,
    );
    const both = (of: (test: string) => string[]) => ({
      passed: of("ran"),
      skipped: of("itself"),
      unrun: [],
      broken: 1,
    });
    expect(Object.fromEntries(told)).toEqual({
      "file.test.ts": both((test) => [test]),
      "group.test.ts": both((test) => [`group > ${test}`, `group > deep > ${test}`]),
      "around.test.ts": both((test) => [test]),
      "each.test.ts": { ...both((test) => [test]), skipped: ["each > itself"] },
      "layer.test.ts": both((test) => [`layer > ${test}`]),
    });
  });
  it("tells any two failures apart, and says one the same wherever it is thrown", () => {
    const imports = `import { beforeEach, describe, it } from "vite-plus/test";
import { shapes } from "./shapes.js";`;
    const { files, homeless } = report({
      "vite.config.ts": "export default { test: { isolate: false } };",
      "shapes.js": SHAPES_FILE,
      // On one line, so that every error of these files names the same one.
      "all.test.ts": `${imports}
for (const [name, make] of Object.entries(shapes)) { const fail = () => { throw make(); }; it(name, fail); describe(name, () => { beforeEach(fail); it("first", () => {}); it("second", () => {}); }); }`,
      "loose.test.ts": `${imports}
it("leaves them behind", async () => { for (const make of Object.values(shapes)) void Promise.reject(make()); ${LATER} });`,
      ...Object.fromEntries(
        SHAPES.map((code, at) => [
          `alone-${at}.test.ts`,
          `${imports}\nit("alone", () => { throw shapes[${JSON.stringify(code)}](); });`,
        ]),
      ),
    });
    const said = (file: string, test: string) =>
      files?.[file]?.failed.find((one) => one.test === test)?.message ?? "nothing";
    const alone = SHAPES.map((_, at) => said(`alone-${at}.test.ts`, "alone"));
    const twice = (all: ReadonlyArray<string>) => all.filter((one, at) => all.indexOf(one) !== at);
    expect(twice(alone)).toEqual([]);
    for (const [at, code] of SHAPES.entries())
      expect(
        [code, `${code} > first`, `${code} > second`].map((test) => said("all.test.ts", test)),
        code,
      ).toEqual([alone[at], alone[at], alone[at]]);

    // Whether a run has colours is not the failure's.
    expect(alone[SHAPES.indexOf(RED)]).toContain("\n  text: 'red'\n");
    expect(alone[SHAPES.indexOf(ITSELF)]).toBe(
      "Error: made (line 3)\n  cause: Error: made (line 3)\n    cause: <object 2 again>",
    );

    // Of one that nothing caught Vitest says how it ended up so, in a `type` of its own: it writes that
    // over the error's, so two that differ there alone are the one pair nobody can tell apart.
    const loose = files?.["loose.test.ts"]?.errors ?? [];
    const kind = "type: 'Unhandled Rejection'";
    expect(twice([...loose, ...(homeless ?? [])])).toEqual([
      `outside every test: Error:  (line 3)\n  _tag: 'Tagged'\n  ${kind}\n  constructor: 'Function<Tagged>'`,
    ]);
    // Each has its line, as in a test. A thrown text, and what else is no object, gets no file.
    const errors = loose.filter((one) => !one.startsWith("outside every test: { "));
    expect(errors.filter((one) => !one.includes(" (line 3)"))).toEqual([]);
    expect(errors.length).toBe(alone.filter((one) => !one.startsWith("{ ")).length);
    expect(loose).toContain(
      `outside every test: Error: a (line 3)\n  cause: Error: a (line 3)\n    cause: 'a'\n  ${kind}`,
    );
    expect(loose.length + (homeless ?? []).length).toBe(SHAPES.length);
  });
  it("says of a refused connection and a failed command what the next run says too", async () => {
    // Both are held before one is let go, so each run has a port of its own.
    const held = [NodeNet.createServer(), NodeNet.createServer()];
    for (const server of held) await new Promise<void>((resolve) => server.listen(0, resolve));
    const ports = held.flatMap((server) => {
      const address = server.address();
      return address === null || typeof address === "string" ? [] : [address.port];
    });
    for (const server of held) await new Promise((resolve) => server.close(resolve));
    const [one = [], other = []] = ports.map(
      (port) =>
        report({
          "port.ts": `export const port = ${port};`,
          "a.test.ts": `${IMPORTS}
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { connect } from "node:net";
import { port } from "./port.ts";
it("connects by address", () => once(connect(port, "127.0.0.1"), "connect"));
it("connects by name", () => once(connect(port, "localhost"), "connect"));
it("fetches", () => fetch("http://localhost:" + port));
it("runs a command", () => { execFileSync("false"); });`,
        }).files?.["a.test.ts"]?.failed,
    );
    expect(one.map(({ test }) => test)).toHaveLength(4);
    for (const [at, { test, message }] of one.entries()) {
      const next = other[at]?.message ?? "nothing";
      expect(next, test).not.toBe(message);
      expect(sameWords(message, next), `${message}\n${next}`).toBe(true);
    }
  });
  it("keeps an error that names a file the run does not have", () => {
    const { status, files, homeless } = report({
      "vite.config.ts": 'export default { test: { globalSetup: "setup.ts" } };',
      // One of Vitest's own process comes as it was thrown, its getters with it.
      "setup.ts": `export default ({ vitest }) => {
  const lost = Object.assign(new TypeError("lost"), { VITEST_TEST_PATH: "/gone.test.ts" });
  Object.defineProperty(lost, "bad", { get: () => { throw new Error("no"); } });
  vitest.state.catchError(lost, "Unhandled Error");
};`,
      "a.test.ts": `${IMPORTS}
it("passes", () => {});`,
    });
    expect(files).toEqual({
      "a.test.ts": { passed: ["passes"], skipped: [], unrun: [], failed: [], errors: [] },
    });
    // Vitest called the file, and its own places are left out: they are another version's elsewhere.
    expect(homeless).toEqual([
      "TypeError: lost (line 2 of setup.ts)\n  bad: [Function: get]\n  type: 'Unhandled Error'",
    ]);
    expect(status).toBe(1);
  });
  it("names the places of an error in a module that Node loads itself, whose frames are file URLs", () => {
    const { homeless } = report({
      "vite.config.ts": 'export default { test: { globalSetup: "setup.ts" } };',
      "native.mjs": `export const one = () => new Error("same words");

export const two = () => new Error("same words");`,
      "setup.ts": `import { createRequire } from "node:module";
const { one, two } = createRequire(import.meta.url)("./native.mjs");
export default ({ vitest }) => {
  for (const make of [one, two]) {
    vitest.state.catchError(make(), "Unhandled Error");
  }
};`,
      "a.test.ts": `${IMPORTS}
it("passes", () => {});`,
    });
    expect(homeless).toEqual(
      [1, 3].map(
        (line) =>
          `Error: same words (line ${line} of native.mjs, 5 of setup.ts)\n  type: 'Unhandled Error'`,
      ),
    );
  });
  it("says of a file whose process was killed that it did not end", () => {
    const { status, files, homeless } = report({
      "killed.test.ts": `${IMPORTS}
it("never ends", async () => {
  process.kill(process.pid, "SIGKILL");
  ${LATER}
});
it.skip("is skipped", () => {});`,
    });
    expect(status).toBe(1);
    expect(files).toEqual({
      "killed.test.ts": {
        passed: [],
        skipped: ["is skipped"],
        unrun: ["never ends"],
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

// GitHub's job for this file has no browser, so a stand-in for the browser project's server.
it("takes the lines of a browser's test from the server that knows its source", () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fork-report-"));
  onTestFinished(() => NodeFS.rmSync(root, { recursive: true, force: true }));
  const written = NodePath.join(root, "report.json");
  vi.stubEnv("FORK_REPORT", written);
  onTestFinished(() => void vi.unstubAllEnvs());
  const moduleId = NodePath.join(root, "a.browser.test.ts");
  const stack = "Error: a\n    at http://localhost:5173/a.browser.test.ts?import:90:7";
  const errors = [{ name: "Error", message: "a", stack }];
  const parseErrorStacktrace = (error: { readonly stack?: string }) =>
    error.stack === stack
      ? [
          { file: NodePath.join(root, "helper.ts"), line: 3 },
          { file: moduleId, line: 12 },
        ]
      : [];
  const module = {
    moduleId,
    project: { browser: { parseErrorStacktrace } },
    children: {
      allTests: () => [{ fullName: "fails", result: () => ({ state: "failed", errors }) }],
      allSuites: () => [],
    },
    errors: () => [],
    state: () => "failed",
  } as unknown as TestModule;

  new ForkReporter().onTestRunEnd([module], [], "failed");

  expect(readReport(written, root)?.files?.["a.browser.test.ts"]?.failed).toEqual([
    { test: "fails", message: "Error: a (line 12)" },
  ]);
});
