// oxlint-disable effecttsgo/node-builtin-import -- Vitest loads this file in checkouts that lack it, so it imports nothing but Node.
// The fork's own Vitest reporter: what a run did, as data for verify. Vitest's JSON report keeps one
// error of a file and none of a `describe`'s hook, and leaves an error no test caught to the text output.
// It is given by its path (`REPORTER` in suite.ts, ci-tests.sh) and writes the file FORK_REPORT names.
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";
import type { Reporter, SerializedError } from "vite-plus/test/node";

/** One test file's run: its tests by name (`describe > test`). */
export interface FileRun {
  readonly passed: ReadonlyArray<string>;
  /** Skipped, todo and never-run tests. */
  readonly skipped: ReadonlyArray<string>;
  /** A test that failed with several errors has them all in its message. */
  readonly failed: ReadonlyArray<{ readonly test: string; readonly message: string }>;
  /** Each error outside every test: the file's own, a `describe`'s, and one that nothing caught. */
  readonly errors: ReadonlyArray<string>;
}
/** What it writes. A file that two projects of one config run is in it twice. */
export interface Written {
  readonly format: typeof FORMAT;
  readonly files: ReadonlyArray<FileRun & { readonly file: string }>;
  /** Errors that nothing caught and that name no file of the run. */
  readonly homeless: ReadonlyArray<string>;
}
export const FORMAT = "fork 1";

/**
 * An error whole: what it says, the values it compared, what caused it, and the lines of the test file it
 * came through, as two checks of a test can fail in the same words.
 */
const told = (error: SerializedError, file: string): string => {
  // Vitest's own reporter comes first: it reads the stack of one that no test caught as it prints it, and
  // puts "Caused by: " before a cause's name.
  const { name, message, diff, cause, stacks = [] } = error;
  const lines = stacks.filter((frame) => frame.file === file).map(({ line }) => line);
  const said = [
    `${name === undefined ? "" : `${name}: `}${message}${lines.length === 0 ? "" : ` (line ${lines.join(", ")})`}`,
    ...(typeof diff === "string" ? [diff] : []),
    ...(cause?.message === undefined ? [] : [told(cause, file)]),
  ];
  return NodeUtil.stripVTControlCharacters(said.join("\n"));
};

export default class implements Reporter {
  onTestRunEnd: NonNullable<Reporter["onTestRunEnd"]> = (modules, uncaught) => {
    const homes = new Set(modules.map(({ moduleId }) => moduleId));
    const files = modules.map((module) => {
      const file = module.moduleId;
      const tests = [...module.children.allTests()].map((test) => ({
        name: test.fullName,
        ...test.result(),
      }));
      const failed = tests
        .filter(({ state }) => state === "failed")
        .map(({ name, errors = [] }) => ({
          test: name,
          message: errors.map((error) => told(error, file)).join("\n"),
        }));
      const errors = [
        ...module.errors().map((error) => told(error, file)),
        ...[...module.children.allSuites()].flatMap((suite) =>
          suite.errors().map((error) => `in "${suite.fullName}": ${told(error, file)}`),
        ),
        ...uncaught
          .filter((error) => error.VITEST_TEST_PATH === file)
          .map((error) => `outside every test: ${told(error, file)}`),
      ];
      // The process that ran it can be killed: Vitest then says so of no file, and lists its tests as pending.
      const isMute =
        failed.length + errors.length === 0 && !["passed", "skipped"].includes(module.state());
      return {
        file,
        passed: tests.filter(({ state }) => state === "passed").map(({ name }) => name),
        skipped: tests
          .filter(({ state }) => state !== "passed" && state !== "failed")
          .map(({ name }) => name),
        failed,
        errors: isMute ? [`nothing says why the file is ${module.state()}`] : errors,
      };
    });
    const homeless = uncaught
      .filter(({ VITEST_TEST_PATH: file }) => typeof file !== "string" || !homes.has(file))
      .map((error) => told(error, ""));
    const written: Written = { format: FORMAT, files, homeless };
    NodeFS.writeFileSync(process.env.FORK_REPORT ?? "", JSON.stringify(written));
  };
}
