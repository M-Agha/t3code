// oxlint-disable effecttsgo/node-builtin-import -- Vitest loads this file in checkouts that lack it, so it imports nothing but Node.
// The fork's own Vitest reporter: what a run did, as data for verify. Vitest's JSON report keeps one
// error of a file and none of a `describe`'s hook, and leaves an error no test caught to the text output.
// It is given by its path (`REPORTER` in suite.ts, ci-tests.sh) and writes the file FORK_REPORT names.
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";
import type { Reporter, TestCase, TestModule, TestSuite } from "vite-plus/test/node";

/** One test file's run: its tests by name (`describe > test`). */
export interface FileRun {
  readonly passed: ReadonlyArray<string>;
  /** Skipped by their author: a skip, a todo, a gate, or an `only` beside them. */
  readonly skipped: ReadonlyArray<string>;
  /** Meant to run and never started: a hook or a layer above them broke, or the process ended first. */
  readonly unrun: ReadonlyArray<string>;
  /** A test that failed with several errors has them all in its message. */
  readonly failed: ReadonlyArray<{ readonly test: string; readonly message: string }>;
  /** Each error outside every test: the file's own, a `describe`'s, and one that nothing caught. */
  readonly errors: ReadonlyArray<string>;
  /** Only of several runs joined (`joinRuns`): each test that ran, as often as in the run with most of it. */
  readonly ran?: ReadonlyArray<string>;
}
/** What it writes. A file that two projects of one config run is in it twice. */
export interface Written {
  readonly format: typeof FORMAT;
  readonly files: ReadonlyArray<FileRun & { readonly file: string }>;
  /** Errors that nothing caught and that name no file of the run. */
  readonly homeless: ReadonlyArray<string>;
}
/** Raise it when the same failure reads otherwise than before: two versions' words do not compare. */
export const FORMAT = "fork 5";

/** What Vitest leaves on an error it hands over: they say where it was, or change with the order of things. */
const MARKS = ["stacks", "VITEST_TEST_NAME", "VITEST_TEST_PATH"];
/** All that a diff says of two values which only their identity tells apart. */
const NO_DIFF = "Compared values have no visual difference.";
type LinesOf = (stack: string) => ReadonlyArray<number | string>;

const textOf = (one: object, key: string): string | undefined => {
  const text: unknown = Reflect.get(one, key);
  return typeof text === "string" ? NodeUtil.stripVTControlCharacters(text) : undefined;
};
/**
 * What was thrown, whole: two that differ in any part read differently, and one reads the same in every
 * run. An error is its name, its message, the lines of the test file it came through (two checks of a test
 * can fail in the same words), what it compared, and each field it has, a cause and the parts of an
 * `AggregateError` among them. `seen` numbers each object as it is met: a cause can be the error itself.
 */
const told = (thrown: unknown, linesOf: LinesOf, seen = new Map<object, number>()): string => {
  if (typeof thrown === "string")
    return NodeUtil.inspect(NodeUtil.stripVTControlCharacters(thrown), { maxStringLength: null });
  if (typeof thrown !== "object" || thrown === null) return NodeUtil.inspect(thrown);
  const met = seen.get(thrown);
  if (met !== undefined) return `<object ${met} again>`;
  seen.set(thrown, seen.size + 1);
  const marks = seen.size === 1 ? MARKS : [];
  const tell = (one: unknown) => told(one, linesOf, seen);
  if (Array.isArray(thrown)) return `[${thrown.map((one) => tell(one)).join(", ")}]`;

  const [stack, name, message, diff] = ["stack", "name", "message", "diff"].map((key) =>
    textOf(thrown, key),
  );
  const isError = stack !== undefined;
  const isSaid = (key: string, field: unknown): boolean =>
    marks.includes(key) ||
    (isError &&
      ((["stack", "name", "message", "diff"].includes(key) && textOf(thrown, key) !== undefined) ||
        (["actual", "expected", "showDiff"].includes(key) &&
          diff !== undefined &&
          diff !== NO_DIFF) ||
        // What every error has from its class; a class with a name of its own is worth a word.
        (key === "toString" && field === "Function<toString>") ||
        (key === "constructor" && field === `Function<${name}>`)));
  // By descriptor, so that no getter runs: one can throw.
  const fields = Object.entries(Object.getOwnPropertyDescriptors(thrown))
    .filter(([key, { value }]) => !isSaid(key, value))
    .map(
      ([key, { get, value }]) => `${/^\w+$/.test(key) ? key : tell(key)}: ${tell(get ?? value)}`,
    );
  if (!isError) return `{ ${fields.join(", ")} }`;
  const lines = linesOf(stack);
  return [
    `${[name, message].filter((text) => text !== undefined).join(": ")}${lines.length === 0 ? "" : ` (line ${lines.join(", ")})`}`,
    ...(diff === undefined ? [] : [diff]),
    ...fields.map((field) => `  ${field.replaceAll("\n", "\n  ")}`),
  ].join("\n");
};

/**
 * The places in Node's own stack text, whose lines are the source's already. A module that Node loaded
 * itself is there by its URL.
 */
const placesIn = (stack: string): ReadonlyArray<{ readonly file: string; readonly line: number }> =>
  [...stack.matchAll(/^\s*at (?:.* \(|async )?(?:file:\/\/)?(\/.+):(\d+):\d+\)?$/gm)].map(
    ([, file, line]) => ({
      file: String(file),
      line: Number(line),
    }),
  );

/**
 * Vitest calls a test under a broken hook "skipped" too, but its mode is still what it was collected with. So
 * is that of one that skips itself as it runs, which has no error above it.
 */
const isUnrun = (test: TestCase): boolean => {
  const { state } = test.result();
  const isBelowError = (one: TestSuite | TestModule): boolean =>
    one.errors().length > 0 || (one.type === "suite" && isBelowError(one.parent));
  return (
    (state === "pending" || (state === "skipped" && isBelowError(test.parent))) &&
    !["skip", "todo"].includes(test.options.mode)
  );
};

export default class implements Reporter {
  onTestRunEnd: NonNullable<Reporter["onTestRunEnd"]> = (modules, uncaught) => {
    const homes = new Set(modules.map(({ moduleId }) => moduleId));
    const files = modules.map((module) => {
      const file = module.moduleId;
      // A browser's stack names what it was served; only its own server knows the source's lines.
      const { browser } = module.project;
      const say = (error: unknown) =>
        told(error, (stack) =>
          (browser?.parseErrorStacktrace({ message: "", stack }) ?? placesIn(stack))
            .filter((place) => place.file === file)
            .map(({ line }) => line),
        );
      const tests = [...module.children.allTests()].map((test) => ({
        name: test.fullName,
        ...test.result(),
        isUnrun: isUnrun(test),
      }));
      const failed = tests
        .filter(({ state }) => state === "failed")
        .map(({ name, errors = [] }) => ({
          test: name,
          message: errors.map(say).join("\n"),
        }));
      const errors = [
        ...module.errors().map(say),
        ...[...module.children.allSuites()].flatMap((suite) =>
          suite.errors().map((error) => `in "${suite.fullName}": ${say(error)}`),
        ),
        ...uncaught
          .filter((error) => error.VITEST_TEST_PATH === file)
          .map((error) => `outside every test: ${say(error)}`),
      ];
      // The process that ran it can be killed: Vitest then says so of no file, and lists its tests as pending.
      const isMute =
        failed.length + errors.length === 0 && !["passed", "skipped"].includes(module.state());
      return {
        file,
        passed: tests.filter(({ state }) => state === "passed").map(({ name }) => name),
        skipped: tests
          .filter(({ state, isUnrun }) => !isUnrun && state !== "passed" && state !== "failed")
          .map(({ name }) => name),
        unrun: tests.filter(({ isUnrun }) => isUnrun).map(({ name }) => name),
        failed,
        errors: isMute ? [`nothing says why the file is ${module.state()}`] : errors,
      };
    });
    const homeless = uncaught
      .filter(({ VITEST_TEST_PATH: file }) => typeof file !== "string" || !homes.has(file))
      .map((error) =>
        // With no test file to name a line of, every place of ours it came through: a package's folder
        // carries its version.
        told(error, (stack) =>
          placesIn(stack)
            .filter(({ file }) => !file.includes("/node_modules/"))
            .map(({ file, line }) => `${line} of ${file}`),
        ),
      );
    const written: Written = { format: FORMAT, files, homeless };
    NodeFS.writeFileSync(process.env.FORK_REPORT ?? "", JSON.stringify(written));
  };
}
