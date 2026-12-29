// oxlint-disable effecttsgo/node-builtin-import -- The tests run real git merges in throwaway repos, as the scripts under test do.
// What the tests beside this share: a throwaway fork of an upstream, with the scripts copied into it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const OLD = "v0.1.19-nightly.20261227.6872";
export const NEW = "v0.1.19-nightly.20261228.6952";

type Files = Readonly<Record<string, string>>;
/**
 * A fork of an upstream whose next Nightly changes `a.ts` where the fork did, and `clean.ts` away
 * from the fork's line; the scripts, copied in, run there as they do in the real checkout. `more`
 * adds files to upstream's first commit, to the fork's, and to upstream's next, which can also move
 * and delete some.
 */
export const forkRepo = (
  body: (repo: ForkRepo) => void,
  more: {
    readonly upstream?: Files;
    readonly fork?: Files;
    readonly next?: Files;
    readonly nextMoves?: Files;
    readonly nextDrops?: ReadonlyArray<string>;
  } = {},
) => {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "upstream-sync-fork-")),
  );
  const dir = NodePath.join(root, "work");
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  const write = (path: string, text: string) => {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(dir, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(dir, path), text);
  };
  const commit = (message: string, files: Files = {}) => {
    for (const [path, text] of Object.entries(files)) write(path, text);
    git("add", "-A");
    git("commit", "-qm", message);
  };
  try {
    NodeFS.mkdirSync(dir);
    git("init", "-q", "--bare", "../origin.git");
    git("init", "-q", "-b", "main");
    // The user's own config must not decide what these merges do.
    for (const [key, value] of [
      ["user.name", "t"],
      ["user.email", "t@t"],
      ["core.hooksPath", "/dev/null"],
      ["rerere.enabled", "false"],
      ["rerere.autoupdate", "true"],
      ["commit.gpgsign", "false"],
    ] as const)
      git("config", key, value);
    git("remote", "add", "origin", "../origin.git");
    write("package.json", JSON.stringify({ engines: { node: process.version.slice(1) } }));
    write("a.ts", "export const a = 1;\n");
    write("clean.ts", "export const one = 1;\n\n\n\n\nexport const two = 2;\n");
    write("apps/server/src/persistence/Migrations/9_Nine.ts", "");
    commit("upstream one", more.upstream);
    git("tag", OLD);
    git("switch", "-qc", "fork/main");
    for (const file of NodeFS.readdirSync(import.meta.dirname))
      if (file.endsWith(".ts") && !file.endsWith(".test.ts"))
        write(
          `scripts/fork/${file}`,
          NodeFS.readFileSync(NodePath.join(import.meta.dirname, file), "utf8"),
        );
    write(
      "FORK.md",
      `the fork\nits seam: \`a.ts\`\nToday that is\n\`${OLD}\`, whose last upstream migration is 9.\n`,
    );
    write("a.ts", "export const a = 'fork';\n");
    write("clean.ts", "export const one = 'fork';\n\n\n\n\nexport const two = 2;\n");
    commit("(fork) its edits", more.fork);
    git("push", "-q", "origin", "fork/main");
    git("switch", "-q", "main");
    write("a.ts", "export const a = 2;\n");
    write("clean.ts", "export const one = 1;\n\n\n\n\nexport const two = 3;\n");
    for (const [from, to] of Object.entries(more.nextMoves ?? {})) git("mv", from, to);
    for (const file of more.nextDrops ?? []) git("rm", "-q", file);
    commit("upstream two", more.next);
    git("tag", NEW);
    git("update-ref", "refs/remotes/upstream/main", "main");
    git("switch", "-q", "fork/main");
    body({
      dir,
      git,
      write,
      commit,
      sync: (args, env = {}) => {
        const run = NodeChildProcess.spawnSync(
          process.execPath,
          [NodePath.join(dir, "scripts/fork/upstream-sync.ts"), ...args],
          {
            cwd: dir,
            encoding: "utf8",
            env: { ...process.env, MERGIRAF: NodePath.join(root, "absent"), ...env },
          },
        );
        return { status: run.status, stdout: run.stdout, out: `${run.stdout}${run.stderr}` };
      },
    });
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
};
export interface ForkRepo {
  readonly dir: string;
  readonly git: (...args: string[]) => string;
  readonly write: (path: string, text: string) => void;
  readonly commit: (message: string, files?: Files) => void;
  readonly sync: (
    args: ReadonlyArray<string>,
    env?: Readonly<Record<string, string>>,
  ) => { readonly status: number | null; readonly stdout: string; readonly out: string };
}
/**
 * A stand-in for mergiraf: a merge driver that takes the fork's side whole, leaves a file of `leaves`
 * in conflict, crashes on one of `fails`, and knows the answers to `KNOWN_CONFLICT`. It keeps each
 * attempt under XDG_DATA_HOME, and its folder's name holds what a shell would trip on.
 */
export const fakeMergiraf = (
  dir: string,
  leaves: ReadonlyArray<string> = [],
  fails: ReadonlyArray<string> = [],
): string => {
  const path = NodePath.join(dir, "..", "it's a folder", "mergiraf");
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(
    path,
    `#!/bin/sh
[ "$1" = merge ] || exit 0
shift
while [ $# -gt 0 ]; do
  case "$1" in
    -t | -l) shift 2 ;;
    -s) base_name="$2"; shift 2 ;;
    -x) our_name="$2"; shift 2 ;;
    -y) their_name="$2"; shift 2 ;;
    -p) file="$2"; shift 2 ;;
    --git) base="$2"; ours="$3"; theirs="$4"; shift 4 ;;
    *) echo "unexpected argument '$1' found" >&2; exit 2 ;;
  esac
done
case " ${fails.join(" ")} " in *" $file "*) echo "panicked on $file" >&2; exit 101 ;; esac
[ -z "$XDG_DATA_HOME" ] || { mkdir -p "$XDG_DATA_HOME/mergiraf" && echo "$file" >> "$XDG_DATA_HOME/mergiraf/attempts"; }
case " known-left.ts ${leaves.join(" ")} " in
  *" $file "*) git merge-file -L "$our_name" -L "$base_name" -L "$their_name" "$ours" "$base" "$theirs"; exit 1 ;;
esac
[ "$file" != known-solved.ts ] || echo 'import { a, b, c } from "m";' > "$ours"
`,
    { mode: 0o755 },
  );
  return path;
};

/**
 * Upstream files for a repo verify can run in: packages `a` and `b`, a check:changed with an i18n
 * and a test step, and a must-run test. A test file here says how each test ends, `it("name", "pass")`:
 * `fakeVp` has the words.
 */
export const verifiable: Files = {
  "pnpm-workspace.yaml": "packages:\n  - pkgs/*\n",
  ".gitignore": "node_modules/\n",
  "pkgs/a/package.json": JSON.stringify({ name: "a", scripts: { test: "vp test run" } }),
  "pkgs/b/package.json": JSON.stringify({ name: "b", scripts: { test: "vp test run" } }),
  "pkgs/a/a.test.ts": 'it("adds", "pass");\n',
  "pkgs/b/b.test.ts": 'it("builds", "pass");\n',
  "apps/web/src/routes/index.tsx": "",
  "apps/web/src/routeTree.gen.ts": "index.tsx\n",
  "scripts/check-changed.ts": `import { spawnSync } from "node:child_process";
const summary = [];
for (const [name, ...args] of [["check", "check"], ["i18n", "i18n"], ["test (1 files)", "test", "run", "x"]]) {
  const { status, stdout } = spawnSync("vp", args, { encoding: "utf8" });
  const outcome = status === 0 ? "pass" : "FAIL";
  if (status !== 0) console.log("\\n> vp " + name + "  FAIL  0.1s\\n" + stdout);
  summary.push("  " + outcome + "  " + name + "  0.1s");
}
console.log("\\ncheck:changed summary\\n" + summary.join("\\n"));
process.exitCode = summary.some((line) => line.includes("FAIL")) ? 1 : 0;
`,
};
/** The fork files that go with it: the ceiling and the must-run list, set to what this repo holds. */
export const verifiableFork = (): Files => {
  const read = (file: string) =>
    NodeFS.readFileSync(NodePath.join(import.meta.dirname, file), "utf8");
  return {
    "scripts/fork/surface.ts": read("surface.ts").replace(
      /(CEILING: Ceiling = )\{[^]*?\n\};/,
      `$1{ base: "${NEW}", against: ["${OLD}"], mergiraf: 9, git: 9 };`,
    ),
    "scripts/fork/verify.ts": read("verify.ts").replace(
      /(MUST_RUN: ReadonlyArray<MustRun> = )\[[^]*?\n\];/,
      '$1[{ file: "pkgs/a/must.test.ts", within: "guard", guards: "a silent break" }];',
    ),
    "pkgs/a/must.test.ts": 'describe("guard", () => {\n  it("holds", "pass");\n});\n',
  };
};
/**
 * A vp that starts no Vitest: it reports each test file as its text says. Every run is a line of the
 * log it returns. In the repo's parent folder, `hold` makes package b hang, in a child of its own,
 * and `no-install` fails every install.
 */
export const fakeVp = (dir: string): string => {
  const parent = NodePath.dirname(dir);
  const log = NodePath.join(parent, "vp.log");
  NodeFS.writeFileSync(log, "");
  const bin = NodePath.join(dir, "node_modules/.bin/vp");
  NodeFS.mkdirSync(NodePath.dirname(bin), { recursive: true });
  NodeFS.writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const root = process.cwd();
const log = (line) => fs.appendFileSync(${JSON.stringify(log)}, line + "\\n");
const tests = (dir) =>
  fs.readdirSync(dir, { recursive: true }).filter((file) => /\\.(test|story)\\.tsx?$/.test(file) && !file.includes("node_modules")).map((file) => path.join(dir, file));
if (args[0] === "--version") process.exit(0);
if (args[0] === "i") {
  if (fs.existsSync(${JSON.stringify(NodePath.join(parent, "no-install"))})) { console.log("no registry"); process.exit(1); }
  fs.mkdirSync(path.join(root, "node_modules/.bin"), { recursive: true });
  fs.copyFileSync(__filename, path.join(root, "node_modules/.bin/vp"));
  log("install");
} else if (args[0] === "check") {
  log("check");
  process.exitCode = fs.existsSync(path.join(root, "bad-types.ts")) ? 1 : 0;
} else if (args[0] === "i18n") {
  process.exitCode = fs.existsSync(path.join(root, "apps/web/src/i18n")) ? 1 : 0;
} else if (args[1] === "list") {
  // As the web app's router plugin does while its config loads; it prints an error, and stops nothing.
  const web = path.join(root, "apps/web/src");
  const routes = fs.readdirSync(path.join(web, "routes"));
  if (routes.includes("broken.tsx")) console.error("conflicting routes");
  else fs.writeFileSync(path.join(web, "routeTree.gen.ts"), routes.join("\\n") + "\\n");
  for (const file of tests(root))
    // No Vitest project includes a file under this folder.
    if (!file.includes("unlisted")) console.log("[root] " + path.relative(root, file));
} else {
  const pkg = args.includes("--filter") ? args[args.indexOf("--filter") + 1] : null;
  const given = args.filter((arg) => path.isAbsolute(arg));
  // No run reports a file under this folder.
  const named = given.filter((file) => !file.includes("/unreported/"));
  const at = root === ${JSON.stringify(dir)} ? "" : " at the target";
  log("run " + (pkg ?? "root") + (named.length > 0 ? " " + named.map((file) => path.relative(root, file)).join(" ") : "") + at);
  if (pkg === "b" && named.length === 0 && fs.existsSync(${JSON.stringify(NodePath.join(parent, "hold"))})) {
    const held = require("node:child_process").spawn("sleep", ["60"], { stdio: "inherit" });
    fs.writeFileSync(${JSON.stringify(NodePath.join(parent, "held"))}, String(held.pid));
  } else {
    let failed = false;
    const outside = [];
    // Test files elsewhere that a package's own run takes in too.
    const also = path.join(root, "pkgs", pkg ?? "", "also");
    const shared = fs.existsSync(also) ? fs.readFileSync(also, "utf8").trim().split("\\n").map((file) => path.join(root, file)) : [];
    const testResults = (given.length > 0 ? named : [...tests(path.join(root, "pkgs", pkg)), ...shared]).map((name) => {
      const group = [];
      const assertionResults = [];
      for (const [, open, title, how] of fs.readFileSync(name, "utf8").matchAll(/describe\\("([^"]+)"|it\\("([^"]+)", "(\\w+)"\\)/g)) {
        if (open !== undefined) { group.push(open); continue; }
        // The run ends before it writes a report: always, or when the file runs alone.
        if (how === "dies" || (how === "vanishes" && named.length > 0)) { console.log("Killed: 9"); process.exit(137); }
        const alone = named.length > 0;
        // lonely fails when its file runs alone, crowded when not; a package's name passes there only.
        const fails = ["fail", "vanishes"].includes(how) || how === (alone ? "lonely" : "crowded") || (/^[ab]$/.test(how) && how !== pkg);
        const status = fails ? "failed" : how === "skip" ? "skipped" : "passed";
        // It passes, with an error no test caught.
        if (how === "outside") outside.push(path.relative(pkg === null ? root : path.join(root, "pkgs", pkg), name));
        failed ||= status === "failed";
        assertionResults.push({ ancestorTitles: group, title, status, failureMessages: status === "failed" ? ["Error: " + title + "\\n    at x"] : [] });
      }
      return { name, status: assertionResults.some((test) => test.status === "failed") ? "failed" : "passed", message: "", assertionResults };
    });
    if (outside.length > 0) {
      console.log("Vitest caught " + outside.length + " unhandled error" + (outside.length > 1 ? "s" : "") + " during the test run.");
      for (const file of outside) console.log('\\n⎯⎯ Uncaught Exception ⎯⎯\\nError: loose\\n\\nThis error originated in "' + file + '" test file. It');
    }
    const report = args.find((arg) => arg.startsWith("--outputFile.json=")).slice("--outputFile.json=".length);
    fs.writeFileSync(report, JSON.stringify({ testResults }));
    process.exitCode = failed || outside.length > 0 ? 1 : 0;
  }
}
`,
    { mode: 0o755 },
  );
  return log;
};

export interface FakeJob {
  readonly name: string;
  /** Test files and how each test ended: `{ "pkgs/a/a.test.ts": { adds: "passed" } }`; null uploads no report. */
  readonly files: Readonly<Record<string, Readonly<Record<string, string>>>> | null;
  /** Default: `failure` when a test failed, else `success`. */
  readonly conclusion?: string;
  readonly failedStep?: string;
  readonly log?: string;
}
/**
 * A `gh` that answers for one GitHub run of the fork's tests, `run`, and the PATH that finds it. The
 * repo's origin then names GitHub; each call is a line of `gh.log` in the repo's parent folder.
 */
export const fakeGitHub = (
  { dir, git }: ForkRepo,
  jobs: ReadonlyArray<FakeJob>,
  run: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, string>> => {
  const at = NodePath.join(dir, "..", "github");
  NodeFS.rmSync(at, { recursive: true, force: true });
  NodeFS.mkdirSync(at);
  git("config", "remote.origin.url", "https://github.com/someone/fork.git");
  const put = (name: string, value: unknown) =>
    NodeFS.writeFileSync(
      NodePath.join(at, name),
      typeof value === "string" ? value : JSON.stringify(value),
    );
  const failed = ({ files }: FakeJob) =>
    Object.values(files ?? {}).some((tests) => Object.values(tests).includes("failed"));
  const conclusion = (job: FakeJob) => job.conclusion ?? (failed(job) ? "failure" : "success");
  put("runs", [
    {
      databaseId: 7,
      attempt: 1,
      url: "https://github.com/someone/fork/actions/runs/7",
      headSha: git("rev-parse", "HEAD"),
      status: "completed",
      conclusion: jobs.some((job) => conclusion(job) !== "success") ? "failure" : "success",
      ...run,
    },
  ]);
  put("jobs", {
    total_count: jobs.length,
    jobs: jobs.map((job, id) => ({
      id,
      name: job.name,
      conclusion: conclusion(job),
      started_at: "2026-12-29T02:50:00Z",
      completed_at: "2026-12-29T02:59:00Z",
      steps: [
        { name: job.failedStep ?? "Checkout", conclusion: job.failedStep ? "failure" : "success" },
        { name: "Test", conclusion: conclusion(job) },
      ],
    })),
  });
  const uploaded = jobs.flatMap((job, id) => (job.files === null ? [] : [{ ...job, id }]));
  put("artifacts", {
    total_count: uploaded.length,
    artifacts: uploaded.map(({ name, id }) => ({
      id,
      name: `reports-${name.toLowerCase().replace(" ", "-")}${/\d$/.test(name) ? "" : "-all"}`,
      expired: false,
      created_at: "2026-12-29T02:58:00Z",
    })),
  });
  for (const { id, files, log = "" } of uploaded) {
    const report = NodePath.join(at, `pkgs_${id}.json`);
    const testResults = Object.entries(files ?? {}).map(([file, tests]) => ({
      name: `/home/runner/work/fork/fork/${file}`,
      status: Object.values(tests).includes("failed") ? "failed" : "passed",
      message: "",
      assertionResults: Object.entries(tests).map(([name, status]) => ({
        ancestorTitles: name.split(" > ").slice(0, -1),
        title: name.split(" > ").at(-1),
        status,
        failureMessages: status === "failed" ? [`Error: ${name} on Linux`] : [],
      })),
    }));
    NodeFS.writeFileSync(report, JSON.stringify({ testResults }));
    NodeChildProcess.execFileSync("zip", ["-qj", NodePath.join(at, `zip-${id}`), report]);
    // As `gh run view --log` prints it: the job, the step and the time before each line.
    put(
      `log-${id}`,
      log
        .split("\n")
        .map((line) => `job\tTest\t2026-12-29T02:51:00.0000000Z ${line}\n`)
        .join(""),
    );
  }
  NodeFS.writeFileSync(
    NodePath.join(at, "gh"),
    `#!/bin/sh
at=${JSON.stringify(at)}
echo "$*" >> "$at/../gh.log"
case "$*" in
  "run list "*) cat "$at/runs" ;;
  "run view --job "*) cat "$at/log-$4" ;;
  *"/zip") id=\${2%/zip}; cat "$at/zip-\${id##*/}.zip" ;;
  *"/jobs?"*) cat "$at/jobs" ;;
  *"/artifacts?"*) cat "$at/artifacts" ;;
  *) echo "no such call: $*" >&2; exit 1 ;;
esac
`,
    { mode: 0o755 },
  );
  return { PATH: `${at}${NodePath.delimiter}${process.env.PATH ?? ""}` };
};
