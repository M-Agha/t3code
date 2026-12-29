// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// The full test suite as verify runs it: each package's own `test` script once, side by side; then
// each file that failed once more alone, and only what fails again at the target too, which says
// whose failure it is. Every result is saved as it ends, so a run cut short goes on from there.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { escapeRegExp, fail, git, lines, ROOT_DIR } from "./git.ts";
import { ran, union } from "./losses.ts";

const WEB = "@t3tools/web";
const SERVER = "t3";
/**
 * Browser pages a web test run opens at once, about 1 GB each: ten ran an 18 GB Mac out of memory.
 * Whether fewer pages mean fewer failures is unmeasured (FORK.md, "Known noise").
 */
export const WEB_PAGES = 4;

// Children find this validated Node first, then the checkout's vp (mise's shim has no version set);
// the run of upstream-sync's own test makes its 4864 proof fail rather than skip without its refs.
// The T3 service's T3CODE_PORT and T3CODE_HOST hang AppRoot browser tests (FORK.md, "Known noise"),
// and its T3CODE_HOME names a live data folder.
export const nodeEnv = (root: string = ROOT_DIR): NodeJS.ProcessEnv => {
  const { T3CODE_PORT: _port, T3CODE_HOST: _host, T3CODE_HOME: _home, ...env } = process.env;
  return {
    ...env,
    PATH: [
      NodePath.dirname(process.execPath),
      NodePath.join(root, "node_modules", ".bin"),
      env.PATH ?? "",
    ].join(NodePath.delimiter),
    UPSTREAM_SYNC_PROOF: "required",
  };
};
/** The checkout's vp, once it starts under this Node; a missing or broken one refuses before any step. */
export const requireVp = (root: string): string => {
  const vp = NodePath.join(root, "node_modules", ".bin", "vp");
  const probe = NodeChildProcess.spawnSync(vp, ["--version"], {
    cwd: root,
    encoding: "utf8",
    env: nodeEnv(root),
  });
  return probe.status === 0
    ? vp
    : fail(
        `${vp} does not start (${probe.error?.message ?? (probe.stderr.trim() || `exit ${probe.status}`)}); run vp i in ${root} first`,
      );
};

/** The running children. Each leads a process group of its own: `vp` alone does not pass a signal on to Vitest. */
const children = new Set<NodeChildProcess.ChildProcess>();
/** What to put back when this process ends before the step that changed it has. */
const undos = new Set<() => void>();
const undoAll = (): void => {
  for (const undo of undos) undo();
  undos.clear();
};
/** Has `undo` run should `fail` or a signal end this process; the function it returns calls that off. */
export const undoneOnExit = (undo: () => void): (() => void) => {
  undos.add(undo);
  return () => undos.delete(undo);
};
/**
 * A signal (a `kill`, a closed terminal) stops every child's group, puts back what `undoneOnExit`
 * holds, then ends this process by that signal.
 */
export const cleanUpOnExit = (): void => {
  process.once("exit", undoAll);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    // `once` has removed the listener when it runs, so the signal's default action ends the process.
    process.once(signal, () => {
      for (const { pid } of children) {
        if (pid === undefined) continue;
        try {
          process.kill(-pid, signal);
        } catch {
          // The group has ended.
        }
      }
      undoAll();
      process.kill(process.pid, signal);
    });
};
export interface Ended {
  /** Null when a signal ended it, or it never started. */
  readonly exit: number | null;
  /** Both streams as they came; `stdout` is the first alone. */
  readonly output: string;
  readonly stdout: string;
}
/** Runs a command to its end, its output held, or shown as it comes with `show`. */
export const runChild = (
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv; readonly show?: boolean },
): Promise<Ended> =>
  new Promise((resolve) => {
    const child = NodeChildProcess.spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    children.add(child);
    const output: Buffer[] = [];
    const stdout: Buffer[] = [];
    const take = (chunk: Buffer) => {
      output.push(chunk);
      if (options.show === true) process.stdout.write(chunk);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      stdout.push(chunk);
      take(chunk);
    });
    child.stderr.on("data", take);
    // A child that never started emits `error` and may not emit `close`; the first one counts.
    const end = (exit: number | null, note = "") => {
      children.delete(child);
      resolve({
        exit,
        output: Buffer.concat(output).toString() + note,
        stdout: Buffer.concat(stdout).toString(),
      });
    };
    child.on("error", (error) => end(null, error.message));
    child.on("close", (exit) => end(exit));
  });

/** One test file's run: its tests by name (`describe > test`). */
export interface FileRun {
  readonly passed: ReadonlyArray<string>;
  /** Skipped, todo and never-run tests. */
  readonly skipped: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<{ readonly test: string; readonly message: string }>;
  /** What failed outside every test: the file threw on import, or an error reached no test; else null. */
  readonly error: string | null;
}
/** Test files by their path from the repo root. */
export type Report = Readonly<Record<string, FileRun>>;
/**
 * Two runs of one file as one, which has every failure of either. A test one of them skipped and the
 * other ran did run: so this Mac answers for what GitHub skipped.
 */
export const joinRuns = (one: FileRun | undefined, other: FileRun): FileRun => {
  if (one === undefined) return other;
  const failed = [
    ...one.failed,
    ...other.failed.filter(
      ({ test, message }) =>
        !one.failed.some((had) => had.test === test && had.message === message),
    ),
  ];
  const passed = union(one.passed, other.passed);
  const ran = new Set([...passed, ...failed.map(({ test }) => test)]);
  const errors = new Set([one.error, other.error].filter((error) => error !== null));
  return {
    passed,
    skipped: union(one.skipped, other.skipped).filter((test) => !ran.has(test)),
    failed,
    error: errors.size === 0 ? null : [...errors].join("; "),
  };
};
/** Several reports as one: a file in more than one of them has all its runs joined. */
export const joinReports = (reports: Iterable<Report>): Record<string, FileRun> => {
  const files: Record<string, FileRun> = {};
  for (const report of reports)
    for (const [file, run] of Object.entries(report)) files[file] = joinRuns(files[file], run);
  return files;
};

interface VitestReport {
  readonly testResults?: ReadonlyArray<{
    readonly name: string;
    readonly status: string;
    readonly message: string;
    readonly assertionResults: ReadonlyArray<{
      readonly ancestorTitles: ReadonlyArray<string>;
      readonly title: string;
      readonly status: string;
      readonly failureMessages?: ReadonlyArray<string>;
    }>;
  }>;
}
const ANSI = new RegExp(String.raw`${String.fromCharCode(27)}\[[0-9;]*m`, "g");
/**
 * The errors no test caught, which Vitest's JSON report leaves out and its text output lists: how
 * many it says it caught, each under a heading of its own, most naming the file that was running.
 */
const unhandledErrors = (
  output: string,
): Array<{ readonly message: string; readonly origin: string | null }> => {
  const text = output.replace(ANSI, "");
  const caught = /^Vitest caught (\d+) unhandled errors? during the test run/m.exec(text);
  const blocks = text
    .slice(caught?.index ?? text.length)
    .split(/^⎯+ [^⎯\n]+ ⎯+$/m)
    .slice(1);
  return Array.from({ length: Number(caught?.[1] ?? 0) }, (_, at) => ({
    message: (blocks[at] ?? "").trim().split("\n")[0] ?? "",
    origin: /^This error originated in "([^"]+)" test file/m.exec(blocks[at] ?? "")?.[1] ?? null,
  }));
};
/**
 * A Vitest JSON report (`--reporter=json`) with the errors its text `output` alone names, or null
 * when `text` is no such report; `homeless` errors name no file it ran. Messages lose `root`, so one
 * worktree's compare with another's.
 */
export const readReport = (
  text: string,
  output: string,
  root: string,
): { readonly files: Report; readonly homeless: string[] } | null => {
  let json: VitestReport | null;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (json?.testResults === undefined) return null;
  const line = (message: string) =>
    (message.replace(ANSI, "").trim().split("\n")[0] ?? "").replaceAll(`${root}/`, "");
  /**
   * A failed check: its message's first line and last, and the lines of the test file it came through,
   * as two checks of a test can fail in the same words.
   */
  const check = (message: string, path: string): string => {
    const [said = "", ...stack] = message.split(/\n\s+at /);
    const last = said.trimEnd().split("\n").slice(1).at(-1);
    const place = new RegExp(`${escapeRegExp(NodePath.basename(path))}[^\\s():]*:(\\d+):\\d+`);
    const at = stack.flatMap((frame) => place.exec(frame)?.[1] ?? []);
    return `${line(said)}${last === undefined ? "" : ` … ${line(last)}`}${at.length === 0 ? "" : ` (line ${at.join(", ")})`}`;
  };
  const files: Record<string, FileRun> = {};
  for (const file of json.testResults) {
    const named = file.assertionResults.map((test) => ({
      name: [...test.ancestorTitles, test.title].join(" > "),
      status: test.status,
      message: (test.failureMessages ?? []).map((message) => check(message, file.name)).join("; "),
    }));
    const failed = named.filter((test) => test.status === "failed");
    const path = NodePath.relative(root, file.name);
    // Two Vitest projects of one config could each run a file; none do today (web's unit and browser
    // projects have no file in common).
    files[path] = joinRuns(files[path], {
      passed: named.filter((test) => test.status === "passed").map((test) => test.name),
      skipped: named
        .filter((test) => test.status !== "passed" && test.status !== "failed")
        .map((test) => test.name),
      failed: failed.map(({ name, message }) => ({ test: name, message })),
      // The report has a hook's error only where it is the file's own, not a `describe`'s.
      error:
        line(file.message) ||
        (file.status === "failed" && failed.length === 0 ? "failed with no failed test" : null),
    });
  }
  const homeless: string[] = [];
  for (const { message, origin } of unhandledErrors(output)) {
    // It names the file from the package's folder, or from the root: the shortest path that ends so.
    const path =
      origin === null
        ? undefined
        : Object.keys(files)
            .filter((name) => name === origin || name.endsWith(`/${origin}`))
            .toSorted((a, b) => a.length - b.length)[0];
    const file = path === undefined ? undefined : files[path];
    if (path === undefined || file === undefined) homeless.push(line(message));
    else files[path] = { ...file, error: file.error ?? `outside every test: ${line(message)}` };
  }
  return { files, homeless };
};
/** Two tests of one name in a file count as one, which passed only if both did. */
const passesIn = (file: FileRun, test: string): boolean =>
  file.passed.includes(test) && !file.failed.some((failure) => failure.test === test);
const isFailing = (file: FileRun): boolean => file.failed.length > 0 || file.error !== null;

export interface Unit {
  readonly id: string;
  /** The package whose `test` script runs; null runs Vitest from the repo root. */
  readonly pkg: string | null;
  readonly args: ReadonlyArray<string>;
  /** Slots it takes of `SLOTS_PER_SCRIPT` for each script that may run at once. */
  readonly slots: number;
}
const SLOTS_PER_SCRIPT = 4;
const SERVER_SHARDS = 4;
/**
 * How many whole test scripts run side by side. Ceiling: one per four CPUs, as each Vitest spreads
 * over every CPU (one per CPU timed out four tests a lone run passes, 2026-11-21). To raise it,
 * lower the divisor and compare the failures.
 */
export const suiteWidth = (cpus: number): number => Math.max(1, Math.floor(cpus / 4));
/** One run as `count` shards. A shard is one process that runs one file at a time, so it takes one slot. */
const shardsOf = (run: Pick<Unit, "id" | "pkg" | "args">, count: number): Unit[] =>
  Array.from({ length: count }, (_, at) => ({
    ...run,
    id: `${run.id} ${at + 1}/${count}`,
    args: [`--shard=${at + 1}/${count}`, ...run.args],
    slots: 1,
  }));
/**
 * The suite's runs, longest first. The server's package runs one file at a time (its vite.config.ts:
 * parallel files make load-sensitive flakes) and took 49 of a suite's 55 minutes, so it is split
 * into shards by upstream's own sequencer, as CI splits it.
 */
export const suiteUnits = (packages: ReadonlyArray<string>): Unit[] => {
  const longest = [SERVER, WEB, "@t3tools/evals"];
  const rank = (name: string) => (longest.includes(name) ? longest.indexOf(name) : longest.length);
  return packages
    .toSorted((a, b) => rank(a) - rank(b))
    .flatMap((pkg): Unit[] =>
      pkg === SERVER
        ? shardsOf({ id: pkg, pkg, args: [] }, SERVER_SHARDS)
        : [
            {
              id: pkg,
              pkg,
              args: pkg === WEB ? [`--maxWorkers=${WEB_PAGES}`] : [],
              slots: SLOTS_PER_SCRIPT,
            },
          ],
    );
};
/** Runs every item, no more at once than their slots fit in `slots`; in order, each waiting for room. */
export const inSlots = async <A extends { readonly slots: number }>(
  items: ReadonlyArray<A>,
  slots: number,
  run: (item: A) => Promise<void>,
): Promise<void> => {
  const running = new Set<Promise<void>>();
  let free = slots;
  for (const item of items) {
    const cost = Math.min(item.slots, slots);
    while (free < cost) await Promise.race(running);
    free -= cost;
    const ended: Promise<void> = run(item).finally(() => {
      free += cost;
      running.delete(ended);
    });
    running.add(ended);
  }
  await Promise.all(running);
};

export interface UnitRun {
  readonly exit: number | null;
  readonly seconds: number;
  /** Null when it wrote no report: what it ran is unknown. */
  readonly files: Report | null;
  /** Errors outside every test that name no file: they fail the run, and nothing can sort them. */
  readonly homeless: ReadonlyArray<string>;
}
/** One Vitest run in the checkout at `root`, with its report read. */
const runTests = async (
  root: string,
  vp: string,
  { pkg, args }: Pick<Unit, "pkg" | "args">,
): Promise<UnitRun & { readonly output: string }> => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-report-"));
  const report = NodePath.join(dir, "report.json");
  const began = performance.now();
  try {
    const { exit, output } = await runChild(
      vp,
      [
        // A cached task runs under Vite+'s file tracer, a dylib that breaks Apple's own binaries on macOS.
        ...(pkg === null ? ["test", "run"] : ["run", "--no-cache", "--filter", pkg, "test"]),
        "--reporter=default",
        "--reporter=json",
        `--outputFile.json=${report}`,
        ...args,
      ],
      { cwd: root, env: nodeEnv(root) },
    );
    const text = NodeFS.existsSync(report) ? NodeFS.readFileSync(report, "utf8") : "";
    const read = readReport(text, output, root);
    return {
      exit,
      seconds: Math.round((performance.now() - began) / 1000),
      files: read?.files ?? null,
      homeless: read?.homeless ?? [],
      output,
    };
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
};

/** What a run has so far, saved as each part ends. */
export interface Progress {
  readonly format: 2;
  readonly commit: string;
  readonly target: string;
  /** Whether check:changed passed; null until it ran. */
  checked: boolean | null;
  /** Its steps that passed for upstream's own, and those that `Checked` leaves in doubt. */
  excused: ReadonlyArray<string>;
  doubted: ReadonlyArray<string>;
  readonly units: Record<string, UnitRun>;
  /** Each failed file's second run, alone at HEAD, by `keyOf`; null: no report. */
  readonly alone: Record<string, FileRun | null>;
  /** The same for each file another commit was asked about, by that commit. */
  readonly asked: Record<string, Record<string, FileRun | null>>;
}
export const freshProgress = (commit: string, target: string): Progress => ({
  format: 2,
  commit,
  target,
  checked: null,
  excused: [],
  doubted: [],
  units: {},
  alone: {},
  asked: {},
});
/** The saved run at `path` when it is one of this commit onto this target, or why it cannot go on. */
export const savedProgress = (path: string, commit: string, target: string): Progress | string => {
  if (!NodeFS.existsSync(path)) return "no run is saved";
  try {
    const saved: Progress = JSON.parse(NodeFS.readFileSync(path, "utf8"));
    if (saved.format !== 2) return "the saved run is another version's";
    return saved.commit === commit && saved.target === target
      ? saved
      : `the saved run is of ${saved.commit.slice(0, 11)}, not of ${commit.slice(0, 11)}`;
  } catch {
    return "the saved run cannot be read";
  }
};
/** Written whole, then renamed into place: a run killed here leaves the last whole one. */
export const saveProgress = (path: string, progress: Progress): void => {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  const writing = `${path}.${process.pid}`;
  NodeFS.writeFileSync(writing, JSON.stringify(progress));
  NodeFS.renameSync(writing, path);
};

/** One test file as a package runs it; null: Vitest runs it from the repo root. */
export interface TestFile {
  readonly pkg: string | null;
  readonly file: string;
}
export const keyOf = ({ pkg, file }: TestFile): string => `${pkg ?? "root"}: ${file}`;
export interface Sorted extends TestFile {
  /** Null for a failure outside every test. */
  readonly test: string | null;
  readonly message: string;
}
/** A failure's message without what each run makes anew: temporary paths, ids, ports, times. */
const lasting = (message: string): string =>
  message
    .replace(/(?:\/private)?\/(?:var\/folders|tmp)\/[^\s"'`)]+/g, "<tmp>")
    .replace(/\b[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}\b/gi, "<id>")
    .replace(/:\d{4,5}\b/g, ":<port>")
    .replace(/\b\d+(?:\.\d+)? ?m?s\b/g, "<time>");
export const sameWords = (one: string, other: string): boolean => lasting(one) === lasting(other);
/** A failure's message without the lines of its test file, for one that was edited in between. */
export const withoutLines = (message: string): string => message.replace(/ \(line [\d, ]+\)/g, "");
/** What a run says of a test's failure, or of what failed outside every test (null). */
export const saidOf = (run: FileRun | null | undefined, test: string | null): string[] =>
  test === null
    ? [run?.error ?? null].filter((error) => error !== null)
    : (run?.failed ?? []).filter((one) => one.test === test).map(({ message }) => message);
/** How many tests of a file have the name. With two, no run says which of them did what. */
export const countOf = (run: FileRun | null | undefined, test: string): number =>
  [...ran(run), ...(run?.skipped ?? [])].filter((one) => one === test).length;
/** A failure the target has too, with the message it has there. */
export interface Otherwise extends Sorted {
  readonly there: string;
}
/**
 * Whose each failure is, by evidence alone and for each message a test failed with: unsteady only when
 * that very test ran and passed by itself, upstream's own only when it fails at the target too and
 * says the same; what has no such evidence is new. Whether the fork had mended one of upstream's own is
 * for `lostFixes` to say.
 */
export const sortFailures = (
  failing: ReadonlyArray<TestFile & { readonly run: FileRun }>,
  alone: Readonly<Record<string, FileRun | null>>,
  atTarget: Readonly<Record<string, FileRun | null>>,
  /** GitHub's run of HEAD, by file. */
  github: Report,
): {
  readonly fresh: Sorted[];
  readonly upstream: Sorted[];
  readonly unsteady: Sorted[];
  /** It says something else at the target, or two tests have its name: that may hide what the fork broke. */
  readonly otherwise: Otherwise[];
  /** GitHub said it, of a test that passes alone here or that neither HEAD nor the target runs here. */
  readonly onlyGitHub: Sorted[];
} => {
  const fresh: Sorted[] = [];
  const upstream: Sorted[] = [];
  const unsteady: Sorted[] = [];
  const otherwise: Otherwise[] = [];
  const onlyGitHub: Sorted[] = [];
  for (const { pkg, file, run } of failing) {
    const key = keyOf({ pkg, file });
    const again = alone[key] ?? null;
    const target = atTarget[key] ?? null;
    // One that fails only alone is no steadier for having passed among the others: it is sorted too.
    const tests = new Set([
      null,
      ...[run, again].flatMap((one) => one?.failed ?? []).map(({ test }) => test),
    ]);
    for (const test of tests) {
      const steady =
        test === null
          ? again !== null && again.error === null && again.passed.length > 0
          : again !== null && passesIn(again, test);
      const notHere =
        test !== null && again?.skipped.includes(test) === true && !ran(target).includes(test);
      const isShared = test !== null && [again, target].some((one) => countOf(one, test) > 1);
      const there = saidOf(target, test);
      const byGitHub = saidOf(github[file], test);
      const messages: string[] = [];
      for (const message of [...byGitHub, ...saidOf(run, test), ...saidOf(again, test)])
        if (!messages.some((had) => sameWords(had, message))) messages.push(message);
      for (const message of messages) {
        const failure = { pkg, file, test, message };
        if ((steady || notHere) && byGitHub.some((said) => sameWords(said, message)))
          onlyGitHub.push(failure);
        else if (steady) unsteady.push(failure);
        else if (there[0] === undefined) fresh.push(failure);
        else if (isShared)
          otherwise.push({ ...failure, there: `${there[0]}, by a name that two tests share` });
        else if (there.some((said) => sameWords(said, message))) upstream.push(failure);
        else otherwise.push({ ...failure, there: there[0] });
      }
    }
  }
  return { fresh, upstream, unsteady, otherwise, onlyGitHub };
};
/** A failed file's tests that did not pass when it ran alone: only these ask the target. */
const stillFails = (run: FileRun, again: FileRun | null): boolean =>
  again === null ||
  isFailing(again) ||
  run.failed.some(({ test }) => !passesIn(again, test)) ||
  (run.error !== null && again.passed.length === 0);

/** Each file's run in each package that ran it, by `keyOf`. */
const runsByPackage = (
  parts: Iterable<{ readonly pkg: (file: string) => string | null; readonly files: Report }>,
): Map<string, TestFile & { readonly run: FileRun }> => {
  const runs = new Map<string, TestFile & { readonly run: FileRun }>();
  for (const { pkg, files } of parts)
    for (const [file, run] of Object.entries(files)) {
      const its = { pkg: pkg(file), file };
      runs.set(keyOf(its), { ...its, run: joinRuns(runs.get(keyOf(its))?.run, run) });
    }
  return runs;
};

/** Runs no sorting can answer for: one without a report, or that failed for a reason no file carries. */
export const unreadRuns = (
  units: ReadonlyArray<Pick<Unit, "id">>,
  runs: Readonly<Record<string, UnitRun>>,
): string[] =>
  units.flatMap(({ id }) => {
    const run = runs[id];
    if (run === undefined || run.files === null) return [`${id} wrote no report`];
    if (run.homeless.length > 0)
      return [`${id}: errors outside every test that name no file: ${run.homeless.join("; ")}`];
    return run.exit !== 0 && !Object.values(run.files).some(isFailing)
      ? [`${id} exited ${run.exit ?? "on a signal"} and named no failure`]
      : [];
  });

/**
 * What a GitHub run leaves to this machine, one unit a package: each file of which it skipped a test
 * (macOS's own, by the test's word and no list kept here), and each it did not report.
 */
export const macUnits = (
  there: Report,
  expected: ReadonlyArray<string>,
  packageOf: (file: string) => string | null,
  root: string,
): Unit[] => {
  const left = [
    ...expected.filter((file) => there[file] === undefined),
    ...Object.keys(there).filter((file) => (there[file]?.skipped.length ?? 0) > 0),
  ].toSorted();
  return unitsOf(
    left.map((file) => ({ pkg: packageOf(file), file })),
    root,
    "what GitHub skipped or left out",
  );
};
/**
 * One unit a package, or the server's shards, for some of its files in the checkout at `root`. A file
 * no package runs is in none.
 */
const unitsOf = (some: ReadonlyArray<TestFile>, root: string, what: string): Unit[] => {
  const byPackage = new Map<string, string[]>();
  for (const { pkg, file } of some)
    if (pkg !== null) byPackage.set(pkg, [...(byPackage.get(pkg) ?? []), file]);
  return [...byPackage].flatMap(([pkg, files]): Unit[] => {
    const args = files.map((file) => NodePath.join(root, file));
    const id = `${pkg}, ${what}`;
    // Vitest refuses more shards than files.
    if (pkg === SERVER) return shardsOf({ id, pkg, args }, Math.min(SERVER_SHARDS, files.length));
    const pages = pkg === WEB ? [`--maxWorkers=${WEB_PAGES}`] : [];
    return [{ id, pkg, args: [...pages, ...args], slots: SLOTS_PER_SCRIPT }];
  });
};
/** The workspace package whose `test` script runs a file: the nearest one above it that has the script. */
const packageAbove = (packages: ReadonlyArray<string>) => {
  const nameAt = (dir: string): string | null => {
    const path = NodePath.join(ROOT_DIR, dir, "package.json");
    if (!NodeFS.existsSync(path)) return null;
    const { name }: { readonly name?: string } = JSON.parse(NodeFS.readFileSync(path, "utf8"));
    return name !== undefined && packages.includes(name) ? name : null;
  };
  return (file: string): string | null => {
    for (
      let dir = NodePath.dirname(file);
      dir !== NodePath.dirname(dir);
      dir = NodePath.dirname(dir)
    ) {
      const name = nameAt(dir);
      if (name !== null) return name;
    }
    return null;
  };
};

/** Another commit, checked out and installed beside this checkout while it is asked. */
export interface Elsewhere {
  readonly sha: string;
  /** As in "the target's worktree" and "alone at the target". */
  readonly name: string;
  readonly where: string;
  readonly dir: string;
}
export interface Worktrees {
  /** Checks it out and installs it, once. */
  readonly open: (at: Elsewhere) => Promise<void>;
  /** Removes those that were opened, and those a killed run left. */
  readonly close: () => void;
}
/**
 * Whether git has a worktree at exactly `dir`, a folder beside this checkout. One that only a link
 * leads to, or a folder git knows nothing of, is not this tool's to remove.
 */
const isBeside = (dir: string): boolean => {
  const name = NodePath.basename(dir);
  const parent = NodePath.dirname(NodeFS.realpathSync(ROOT_DIR));
  return (
    !["", ".", ".."].includes(name) &&
    NodePath.join(parent, name) === dir &&
    lines(git("worktree", "list", "--porcelain")).includes(`worktree ${dir}`)
  );
};
/**
 * Stops at a folder that is not as this tool leaves a worktree: at that commit, with nothing
 * uncommitted. Someone may work in it, and `close` removes what is in there.
 */
const refuseOthers = ({ sha, name, dir }: Elsewhere): void => {
  const isOurs =
    git("worktree", "list", "--porcelain").includes(`worktree ${dir}\nHEAD ${sha}\n`) &&
    git("-C", dir, "status", "--porcelain") === "";
  if (!isOurs)
    fail(
      `${dir} is in the way of ${name}'s worktree, at another commit or with changes: look at it, move it, then verify --resume`,
    );
};
/** A run that ends before `close` leaves its worktrees to `verify --resume`, which names all it can have left. */
export const worktrees = (all: ReadonlyArray<Elsewhere>): Worktrees => {
  const leftovers = all.filter(({ dir }) => isBeside(dir));
  leftovers.filter(({ dir }) => NodeFS.existsSync(dir)).forEach(refuseOthers);
  const opened = new Set<string>();
  return {
    open: async (at) => {
      const { sha, name, dir } = at;
      if (opened.has(dir)) return;
      const left = NodeFS.existsSync(dir);
      if (left) refuseOthers(at);
      // Forced: git still lists one whose folder someone deleted, and then refuses the place.
      if (!left) git("worktree", "add", "--force", "--quiet", "--detach", dir, sha);
      console.log(`== installing ${name} in ${dir}`);
      const install = await runChild(
        NodePath.join(ROOT_DIR, "node_modules/.bin/vp"),
        ["i", "--frozen-lockfile"],
        { cwd: dir, env: nodeEnv(dir) },
      );
      if (install.exit !== 0) {
        process.stdout.write(install.output);
        fail(
          `could not install ${name} in ${dir}: find out why there, then verify --resume, which goes on only where that worktree has no change`,
        );
      }
      opened.add(dir);
    },
    close: () => {
      for (const dir of new Set([...opened, ...leftovers.map(({ dir }) => dir)]))
        git("worktree", "remove", "--force", dir);
      opened.clear();
    },
  };
};
/** One file run by itself, nothing beside it: that is what tells a failure from a crowded machine's. */
const runAlone = async (root: string, its: TestFile, where: string): Promise<FileRun | null> => {
  const { output, ...ended } = await runTests(root, requireVp(root), {
    pkg: its.pkg,
    args: [NodePath.join(root, its.file)],
  });
  const { exit } = ended;
  const found = ended.files?.[its.file] ?? null;
  // Nothing ran beside it, so what fails the run and names no file is this one's.
  const id = "it ran alone";
  const [loose = null] = unreadRuns([{ id }], { [id]: ended });
  const none = { passed: [], skipped: [], failed: [] };
  const run = found === null || loose === null ? found : joinRuns(found, { ...none, error: loose });
  console.log(
    `== ${its.file} alone ${where}: ${run === null ? `no report (exit ${exit})` : isFailing(run) ? "fails" : "passes"}`,
  );
  if (run === null || isFailing(run)) process.stdout.write(output);
  return run;
};
/** Asks another commit for a file's run, once. Null when it gave no report, or has no such file. */
export type Ask = (at: Elsewhere, its: TestFile) => Promise<FileRun | null>;
export const asker =
  (progress: Progress, save: () => void, { open }: Worktrees): Ask =>
  async (at, its) => {
    const asked = (progress.asked[at.sha] ??= {});
    const had = asked[keyOf(its)] ?? null;
    if (had !== null || git("ls-tree", "--name-only", at.sha, "--", its.file) === "") return had;
    await open(at);
    const run = await runAlone(at.dir, its, at.where);
    asked[keyOf(its)] = run;
    save();
    return run;
  };

/** `Ask` for several files, their runs by path. */
export type AskAll = (
  at: Elsewhere,
  some: ReadonlyArray<TestFile>,
) => Promise<ReadonlyMap<string, FileRun | null>>;
/**
 * Has each package run its files together first, as an upgrade can have some hundred to ask about. An
 * answer from that crowd stands only where nothing failed, since a failure's evidence is a run alone.
 */
export const togetherAsker =
  (progress: Progress, save: () => void, { open }: Worktrees, ask: Ask): AskAll =>
  async (at, some) => {
    const asked = (progress.asked[at.sha] ??= {});
    const there = new Set(lines(git("ls-tree", "-r", "--name-only", at.sha)));
    const unasked = some.filter(
      (its) => (asked[keyOf(its)] ?? null) === null && there.has(its.file),
    );
    const crowds = unitsOf(unasked, at.dir, "files to compare").filter(
      ({ pkg }) => unasked.filter((its) => its.pkg === pkg).length > 1,
    );
    if (crowds.length > 0) await open(at);
    await inSlots(
      crowds,
      suiteWidth(NodeOS.availableParallelism()) * SLOTS_PER_SCRIPT,
      async (unit) => {
        console.log(`== ${unit.id} ${at.where} started`);
        const ended = await runTests(at.dir, requireVp(at.dir), unit);
        // Nor is there an answer where an error names no file: it may be any one's.
        const isRead = unreadRuns([unit], { [unit.id]: ended }).length === 0;
        const whole = Object.entries(isRead ? (ended.files ?? {}) : {}).filter(
          ([, run]) => !isFailing(run),
        );
        for (const [file, run] of whole) asked[keyOf({ pkg: unit.pkg, file })] = run;
        save();
        console.log(`== ${unit.id} ${at.where}: ${whole.length} answered after ${ended.seconds} s`);
      },
    );
    const runs = new Map<string, FileRun | null>();
    for (const its of some) runs.set(its.file, await ask(at, its));
    return runs;
  };

export interface SuiteResult {
  readonly sorted: ReturnType<typeof sortFailures>;
  readonly files: ReadonlyMap<string, FileRun>;
  /** The package that ran a file. */
  readonly packageOf: (file: string) => string | null;
  /** This Mac's runs that no sorting answers for, and GitHub's jobs. */
  readonly unread: ReadonlyArray<string>;
  readonly unreadThere: ReadonlyArray<string>;
  /** Test files of `expected` that no run reported. */
  readonly neverRan: ReadonlyArray<string>;
}
/**
 * Runs what `progress` lacks: each package's tests (or, with GitHub's run, what that left out), then
 * once from the root the test files no package ran, then each failed file alone, then at the target
 * those that failed again.
 */
export const runSuite = async (options: {
  readonly packages: ReadonlyArray<string>;
  /** GitHub's run of HEAD by job, in place of the packages' own runs; null runs those here. */
  readonly github: Readonly<Record<string, UnitRun>> | null;
  /** Every test file at HEAD that must run. */
  readonly expected: ReadonlyArray<string>;
  readonly target: Elsewhere;
  readonly ask: Ask;
  readonly progress: Progress;
  readonly save: () => void;
}): Promise<SuiteResult> => {
  const { progress, save, target, ask } = options;
  const vp = requireVp(ROOT_DIR);
  const runUnits = (units: ReadonlyArray<Unit>) =>
    inSlots(
      // One no sorting can answer for runs again too: a report alone does not settle it.
      units.filter((unit) => unreadRuns([unit], progress.units).length > 0),
      suiteWidth(NodeOS.availableParallelism()) * SLOTS_PER_SCRIPT,
      async (unit) => {
        // Its output waits for its end, so this line is what shows a run that hangs.
        console.log(`== ${unit.id} started`);
        const { output, ...run } = await runTests(ROOT_DIR, vp, unit);
        progress.units[unit.id] = run;
        save();
        const files = Object.values(run.files ?? {});
        const tests = files.reduce(
          (sum, { passed, failed }) => sum + passed.length + failed.length,
          0,
        );
        console.log(
          `== ${unit.id} exited ${run.exit ?? "on a signal"} after ${run.seconds} s: ${run.files === null ? "no report" : `${files.length} files, ${tests} tests, ${files.filter(isFailing).length} files failed`}`,
        );
        if (run.exit !== 0) process.stdout.write(output);
      },
    );
  const packageOf = packageAbove(options.packages);
  const jobs = Object.entries(options.github ?? {});
  const github: Report = joinReports(jobs.map(([, run]) => run.files ?? {}));
  const units =
    options.github === null
      ? suiteUnits(options.packages)
      : macUnits(github, options.expected, packageOf, ROOT_DIR);
  await runUnits(units);
  const reportsOf = (some: ReadonlyArray<Unit>) =>
    some.map(({ id, pkg }) => ({ pkg: () => pkg, files: progress.units[id]?.files ?? {} }));
  const ran = joinReports(reportsOf(units).map(({ files }) => files));
  const leftOver = options.expected.filter(
    (file) =>
      ran[file] === undefined && (github[file] === undefined || github[file].skipped.length > 0),
  );
  // A package that wrote no report has run nothing known: its files are its failure, not left over.
  const silent = units.some(({ id }) => (progress.units[id]?.files ?? null) === null);
  const root: Unit = {
    id: "files no package runs",
    pkg: null,
    args: [`--maxWorkers=${WEB_PAGES}`, ...leftOver.map((file) => NodePath.join(ROOT_DIR, file))],
    slots: SLOTS_PER_SCRIPT,
  };
  const all = leftOver.length > 0 && !silent ? [...units, root] : units;
  await runUnits(all.slice(units.length));
  const runs = [...runsByPackage([...reportsOf(all), { pkg: packageOf, files: github }]).values()];
  const failing = runs.filter(({ run }) => isFailing(run));
  for (const its of failing) {
    if ((progress.alone[keyOf(its)] ?? null) !== null) continue;
    progress.alone[keyOf(its)] = await runAlone(ROOT_DIR, its, "at HEAD");
    save();
  }
  for (const its of failing)
    if (stillFails(its.run, progress.alone[keyOf(its)] ?? null)) await ask(target, its);
  const files = new Map<string, FileRun>();
  for (const { run, ...its } of runs) {
    // One that broke outside its tests named none of them; the run alone does.
    const again = run.error === null ? null : (progress.alone[keyOf(its)] ?? null);
    files.set(its.file, joinRuns(files.get(its.file), again === null ? run : joinRuns(run, again)));
  }
  return {
    sorted: sortFailures(failing, progress.alone, progress.asked[target.sha] ?? {}, github),
    files,
    packageOf: (file) => runs.find((one) => one.file === file)?.pkg ?? null,
    unread: unreadRuns(all, progress.units),
    unreadThere: unreadRuns(
      jobs.map(([id]) => ({ id })),
      options.github ?? {},
    ),
    neverRan: options.expected.filter((file) => !files.has(file)),
  };
};
