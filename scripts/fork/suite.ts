// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// The full test suite as verify runs it: each package's own `test` script once, side by side; then
// each file that failed once more alone, and only what fails again at the target too, which says
// whose failure it is. Every result is saved as it ends, so a run cut short goes on from there.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { fail, git, ROOT_DIR } from "./git.ts";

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
/** A signal (a `kill`, a closed terminal) stops every child's group, then ends this process by that signal. */
export const stopChildrenOnSignal = (): void => {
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
      process.kill(process.pid, signal);
    });
};
export interface Ended {
  /** Null when a signal ended it, or it never started. */
  readonly exit: number | null;
  readonly output: string;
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
    const take = (chunk: Buffer) => {
      output.push(chunk);
      if (options.show === true) process.stdout.write(chunk);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    // A child that never started emits `error` and may not emit `close`; the first one counts.
    const end = (exit: number | null, note = "") => {
      children.delete(child);
      resolve({ exit, output: Buffer.concat(output).toString() + note });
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
  const files: Record<string, FileRun> = {};
  for (const file of json.testResults) {
    const named = file.assertionResults.map((test) => ({
      name: [...test.ancestorTitles, test.title].join(" > "),
      status: test.status,
      message: line(test.failureMessages?.[0] ?? ""),
    }));
    const failed = named.filter((test) => test.status === "failed");
    const path = NodePath.relative(root, file.name);
    // Two Vitest projects can each run one file (web's unit and browser): one entry holds both.
    const had = files[path];
    files[path] = {
      passed: [
        ...(had?.passed ?? []),
        ...named.filter((test) => test.status === "passed").map((test) => test.name),
      ],
      skipped: [
        ...(had?.skipped ?? []),
        ...named
          .filter((test) => test.status !== "passed" && test.status !== "failed")
          .map((test) => test.name),
      ],
      failed: [
        ...(had?.failed ?? []),
        ...failed.map(({ name, message }) => ({ test: name, message })),
      ],
      error:
        file.status === "failed" && failed.length === 0
          ? line(file.message) || "failed with no failed test"
          : (had?.error ?? null),
    };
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
/**
 * The suite's runs, longest first. The server's package runs one file at a time (its vite.config.ts:
 * parallel files make load-sensitive flakes) and took 49 of a suite's 55 minutes, so it is split
 * into shards by upstream's own sequencer, as CI splits it. A shard is one process, and one slot.
 */
export const suiteUnits = (packages: ReadonlyArray<string>): Unit[] => {
  const longest = [SERVER, WEB, "@t3tools/evals"];
  const rank = (name: string) => (longest.includes(name) ? longest.indexOf(name) : longest.length);
  return packages
    .toSorted((a, b) => rank(a) - rank(b))
    .flatMap((pkg): Unit[] =>
      pkg === SERVER
        ? Array.from({ length: SERVER_SHARDS }, (_, at) => ({
            id: `${pkg} ${at + 1}/${SERVER_SHARDS}`,
            pkg,
            args: [`--shard=${at + 1}/${SERVER_SHARDS}`],
            slots: 1,
          }))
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
  readonly format: 1;
  readonly commit: string;
  readonly target: string;
  /** Whether check:changed passed; null until it ran. */
  checked: boolean | null;
  readonly units: Record<string, UnitRun>;
  /** Each failed file's second run, alone at HEAD, and its run at the target; null: no report. */
  readonly alone: Record<string, FileRun | null>;
  readonly atTarget: Record<string, FileRun | null>;
}
export const freshProgress = (commit: string, target: string): Progress => ({
  format: 1,
  commit,
  target,
  checked: null,
  units: {},
  alone: {},
  atTarget: {},
});
/** The saved run at `path` when it is one of this commit onto this target, or why it cannot go on. */
export const savedProgress = (path: string, commit: string, target: string): Progress | string => {
  if (!NodeFS.existsSync(path)) return "no run is saved";
  try {
    const saved: Progress = JSON.parse(NodeFS.readFileSync(path, "utf8"));
    if (saved.format !== 1) return "the saved run is another version's";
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

export interface Sorted {
  readonly pkg: string | null;
  readonly file: string;
  /** Null for a failure outside every test. */
  readonly test: string | null;
  readonly message: string;
}
/**
 * Whose each failure is, by evidence alone: unsteady only when that very test ran and passed by
 * itself, upstream's own only when it fails at the target too; everything else is new.
 */
export const sortFailures = (
  failing: ReadonlyArray<{
    readonly pkg: string | null;
    readonly file: string;
    readonly run: FileRun;
  }>,
  alone: Readonly<Record<string, FileRun | null>>,
  atTarget: Readonly<Record<string, FileRun | null>>,
): { readonly fresh: Sorted[]; readonly upstream: Sorted[]; readonly unsteady: Sorted[] } => {
  const sorted: Record<"fresh" | "upstream" | "unsteady", Sorted[]> = {
    fresh: [],
    upstream: [],
    unsteady: [],
  };
  for (const { pkg, file, run } of failing) {
    const again = alone[file] ?? null;
    const there = atTarget[file] ?? null;
    // One that fails only alone is no steadier for having passed among the others: it is sorted too.
    const failures = new Map<string | null, string>();
    for (const one of [run, again]) {
      for (const { test, message } of one?.failed ?? []) failures.set(test, message);
      if (one !== null && one.error !== null) failures.set(null, one.error);
    }
    for (const [test, message] of failures) {
      const steady =
        test === null
          ? again !== null && again.error === null && again.passed.length > 0
          : again !== null && passesIn(again, test);
      const theirs =
        test === null
          ? there !== null && there.error !== null && there.error === message
          : there !== null && there.failed.some((failure) => failure.test === test);
      sorted[steady ? "unsteady" : theirs ? "upstream" : "fresh"].push({
        pkg,
        file,
        test,
        message,
      });
    }
  }
  return sorted;
};
/** A failed file's tests that did not pass when it ran alone: only these ask the target. */
const stillFails = (run: FileRun, again: FileRun | null): boolean =>
  again === null ||
  isFailing(again) ||
  run.failed.some(({ test }) => !passesIn(again, test)) ||
  (run.error !== null && again.passed.length === 0);

/** Every file the units reported, with the package that ran it. A file two units ran keeps its worse run. */
const filesOf = (
  units: ReadonlyArray<Unit>,
  runs: Readonly<Record<string, UnitRun>>,
): Map<string, { readonly pkg: string | null; readonly run: FileRun }> => {
  const files = new Map<string, { readonly pkg: string | null; readonly run: FileRun }>();
  for (const { id, pkg } of units)
    for (const [file, run] of Object.entries(runs[id]?.files ?? {})) {
      const had = files.get(file);
      if (had === undefined || (isFailing(run) && !isFailing(had.run)))
        files.set(file, { pkg, run });
    }
  return files;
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
  // A file no package runs is left over below, as in a suite run here.
  const byPackage = new Map<string, string[]>();
  for (const file of left) {
    const pkg = packageOf(file);
    if (pkg !== null) byPackage.set(pkg, [...(byPackage.get(pkg) ?? []), file]);
  }
  return [...byPackage].map(([pkg, files]) => ({
    id: `${pkg}, what GitHub skipped or left out`,
    pkg,
    args: [
      ...(pkg === WEB ? [`--maxWorkers=${WEB_PAGES}`] : []),
      ...files.map((file) => NodePath.join(root, file)),
    ],
    slots: pkg === SERVER ? 1 : SLOTS_PER_SCRIPT,
  }));
};
/** A file GitHub ran and this machine ran too: here answers for the tests skipped there, and clears no failure. */
export const fill = (there: FileRun, here: FileRun): FileRun => ({
  passed: [...new Set([...there.passed, ...here.passed])],
  skipped: there.skipped.filter(
    (test) => !here.passed.includes(test) && !here.failed.some((failure) => failure.test === test),
  ),
  failed: [...there.failed, ...here.failed],
  error: there.error ?? here.error,
});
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

export interface SuiteResult {
  readonly sorted: ReturnType<typeof sortFailures>;
  /** Failed on GitHub and passed alone here: its machine's or its system's, which only GitHub can tell. */
  readonly onlyGitHub: ReadonlyArray<Sorted>;
  readonly files: ReadonlyMap<string, FileRun>;
  readonly unread: ReadonlyArray<string>;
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
  readonly targetSha: string;
  /** Where the target is checked out while it is asked, beside this checkout. */
  readonly targetDir: string;
  readonly progress: Progress;
  readonly save: () => void;
}): Promise<SuiteResult> => {
  const { progress, save, targetSha, targetDir } = options;
  const vp = requireVp(ROOT_DIR);
  const runUnits = (units: ReadonlyArray<Unit>) =>
    inSlots(
      units.filter(({ id }) => (progress.units[id]?.files ?? null) === null),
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
  const github: Report = Object.fromEntries(
    jobs.flatMap(([, run]) => Object.entries(run.files ?? {})),
  );
  const units =
    options.github === null
      ? suiteUnits(options.packages)
      : macUnits(github, options.expected, packageOf, ROOT_DIR);
  await runUnits(units);
  const ran = filesOf(units, progress.units);
  const leftOver = options.expected.filter(
    (file) => !ran.has(file) && (github[file] === undefined || github[file].skipped.length > 0),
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
  const files = filesOf(all, progress.units);
  for (const [file, run] of Object.entries(github)) {
    const here = files.get(file);
    files.set(file, {
      pkg: here?.pkg ?? packageOf(file),
      run: here === undefined ? run : fill(run, here.run),
    });
  }
  const failing = [...files]
    .filter(([, { run }]) => isFailing(run))
    .map(([file, { pkg, run }]) => ({ pkg, file, run }));

  // One at a time, nothing beside it: that is what tells a failure from a crowded machine's.
  const alone = async (
    root: string,
    its: { readonly pkg: string | null; readonly file: string },
    where: string,
  ): Promise<FileRun | null> => {
    const {
      files: report,
      output,
      exit,
    } = await runTests(root, requireVp(root), {
      pkg: its.pkg,
      args: [NodePath.join(root, its.file)],
    });
    const run = report?.[its.file] ?? null;
    console.log(
      `== ${its.file} alone ${where}: ${run === null ? `no report (exit ${exit})` : isFailing(run) ? "fails" : "passes"}`,
    );
    if (run === null || isFailing(run)) process.stdout.write(output);
    return run;
  };
  for (const its of failing) {
    if ((progress.alone[its.file] ?? null) !== null) continue;
    progress.alone[its.file] = await alone(ROOT_DIR, its, "at HEAD");
    save();
  }
  const ask = failing.filter(
    ({ file, run }) =>
      stillFails(run, progress.alone[file] ?? null) && (progress.atTarget[file] ?? null) === null,
  );
  const there = ask.filter(
    ({ file }) => git("ls-tree", "--name-only", targetSha, "--", file) !== "",
  );
  if (there.length > 0)
    await atTarget(targetSha, targetDir, async () => {
      for (const its of there) {
        progress.atTarget[its.file] = await alone(targetDir, its, "at the target");
        save();
      }
    });
  const { unsteady, ...sorted } = sortFailures(failing, progress.alone, progress.atTarget);
  const byGitHub = ({ file, test }: Sorted) =>
    test === null
      ? (github[file]?.error ?? null) !== null
      : (github[file]?.failed.some((failure) => failure.test === test) ?? false);
  return {
    sorted: { ...sorted, unsteady: unsteady.filter((one) => !byGitHub(one)) },
    onlyGitHub: unsteady.filter(byGitHub),
    files: new Map([...files].map(([file, { run }]) => [file, run])),
    unread: [
      ...unreadRuns(all, progress.units),
      ...unreadRuns(
        jobs.map(([id]) => ({ id })),
        options.github ?? {},
      ),
    ],
    neverRan: options.expected.filter((file) => !files.has(file)),
  };
};

/** Runs `body` with the target checked out and installed at `dir`, a worktree removed afterwards. */
const atTarget = async (sha: string, dir: string, body: () => Promise<void>): Promise<void> => {
  // One a killed run left behind serves again; anything else there is not this tool's to touch.
  const left = NodeFS.existsSync(dir);
  if (left && !git("worktree", "list", "--porcelain").includes(`worktree ${dir}\nHEAD ${sha}\n`))
    fail(
      `${dir} is in the way of the target's worktree: look at it, move it, then verify --resume`,
    );
  if (!left) git("worktree", "add", "--quiet", "--detach", dir, sha);
  console.log(`== installing the target in ${dir}`);
  const install = await runChild(
    NodePath.join(ROOT_DIR, "node_modules/.bin/vp"),
    ["i", "--frozen-lockfile"],
    {
      cwd: dir,
      env: nodeEnv(dir),
    },
  );
  if (install.exit !== 0) {
    process.stdout.write(install.output);
    fail(`could not install the target in ${dir}: fix it there, then verify --resume`);
  }
  await body();
  git("worktree", "remove", "--force", dir);
};
