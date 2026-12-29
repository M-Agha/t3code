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
 * adds files to upstream's first commit, to the fork's, which can delete some, and to upstream's next,
 * which can also move some.
 */
export const forkRepo = (
  body: (repo: ForkRepo) => void,
  more: {
    readonly upstream?: Files;
    readonly fork?: Files;
    readonly next?: Files;
    readonly nextMoves?: Files;
    readonly nextDrops?: ReadonlyArray<string>;
    readonly forkDrops?: ReadonlyArray<string>;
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
    for (const file of more.forkDrops ?? []) git("rm", "-q", file);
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
 * A stand-in for mergiraf: a merge driver that merges as git does and keeps both sides of a conflict,
 * leaves a file of `leaves` in conflict, crashes on one of `fails`, takes the fork's side of one of
 * `drops` whole, as a wrong merge does, and knows the answers to `KNOWN_CONFLICT`. It keeps each
 * attempt under XDG_DATA_HOME, and its folder's name holds what a shell would trip on.
 */
export const fakeMergiraf = (
  dir: string,
  leaves: ReadonlyArray<string> = [],
  fails: ReadonlyArray<string> = [],
  drops: ReadonlyArray<string> = [],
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
[ -z "$XDG_DATA_HOME" ] || { mkdir -p "$XDG_DATA_HOME/mergiraf" && echo "$file" >> "$XDG_DATA_HOME/mergiraf/attempts"; } || exit 101
case " known-left.ts ${leaves.join(" ")} " in
  *" $file "*) git merge-file -L "$our_name" -L "$base_name" -L "$their_name" "$ours" "$base" "$theirs"; exit 1 ;;
esac
[ "$file" != known-solved.ts ] || { echo 'import { a, b, c } from "m";' > "$ours"; exit 0; }
case " ${drops.join(" ")} " in *" $file "*) exit 0 ;; esac
git merge-file --union "$ours" "$base" "$theirs"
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
 * `hold-list` the listing of the tests, and `no-install` fails every install.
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
const at = root === ${JSON.stringify(dir)} ? "" : root.endsWith("-before") ? " before the merge" : root.endsWith("-base") ? " at the base" : " at the target";
const log = (line) => fs.appendFileSync(${JSON.stringify(log)}, line + at + "\\n");
const hold = (name) => fs.existsSync(path.join(${JSON.stringify(parent)}, name));
const tests = (dir) =>
  fs.readdirSync(dir, { recursive: true }).filter((file) => /\\.(test|story)\\.tsx?$/.test(file) && !file.includes("node_modules")).map((file) => path.join(dir, file));
if (args[0] === "--version") process.exit(0);
if (args[0] === "i") {
  if (hold("no-install")) { console.log("no registry"); process.exit(1); }
  fs.mkdirSync(path.join(root, "node_modules/.bin"), { recursive: true });
  fs.copyFileSync(__filename, path.join(root, "node_modules/.bin/vp"));
  log("install");
} else if (args[0] === "check") {
  log("check");
  // Each line of this file is an error the check prints; \`none\` is that there is none.
  const bad = path.join(root, "bad-types.ts");
  const errors = fs.existsSync(bad) ? fs.readFileSync(bad, "utf8") : "none";
  if (errors !== "none") { console.log("checking " + root + "/pkgs\\n" + errors); process.exitCode = 1; }
} else if (args[0] === "i18n") {
  process.exitCode = fs.existsSync(path.join(root, "apps/web/src/i18n")) ? 1 : 0;
} else if (args[1] === "list") {
  // As the web app's router plugin does while its config loads; it prints an error, and stops nothing.
  const web = path.join(root, "apps/web/src");
  const routes = fs.readdirSync(path.join(web, "routes"));
  if (routes.includes("broken.tsx")) console.error("conflicting routes");
  else fs.writeFileSync(path.join(web, "routeTree.gen.ts"), routes.join("\\n") + "\\n");
  if (hold("hold-list")) { fs.writeFileSync(path.join(${JSON.stringify(parent)}, "held"), ""); setTimeout(() => {}, 60_000); }
  if (hold("no-list")) { console.error("a config threw"); process.exit(1); }
  for (const file of tests(root))
    // No Vitest project includes a file under this folder.
    if (!file.includes("unlisted")) console.log("[root] " + path.relative(root, file));
} else {
  const pkg = args.includes("--filter") ? args[args.indexOf("--filter") + 1] : null;
  const given = args.filter((arg) => path.isAbsolute(arg));
  // No run reports a file under this folder.
  const named = given.filter((file) => !file.includes("/unreported/"));
  log("run " + (pkg ?? "root") + (named.length > 0 ? " " + named.map((file) => path.relative(root, file)).join(" ") : ""));
  if (pkg === "b" && named.length === 0 && hold("hold")) {
    const held = require("node:child_process").spawn("sleep", ["60"], { stdio: "inherit" });
    fs.writeFileSync(${JSON.stringify(NodePath.join(parent, "held"))}, String(held.pid));
  } else {
    let failed = false;
    const outside = [];
    // unmended fails unless the checkout's file \`mend\` says yes, as a test does whose fix stands elsewhere.
    const mend = path.join(root, "mend");
    const mended = fs.existsSync(mend) && fs.readFileSync(mend, "utf8") === "yes";
    // Test files elsewhere that a package's own run takes in too.
    const also = path.join(root, "pkgs", pkg ?? "", "also");
    const shared = fs.existsSync(also) ? fs.readFileSync(also, "utf8").trim().split("\\n").map((file) => path.join(root, file)) : [];
    const testResults = (given.length > 0 ? named : [...tests(path.join(root, "pkgs", pkg)), ...shared]).map((name) => {
      // A file that starts with a throw ends before its first test; \`throw crowded\`, only among others,
      // \`throw unmended\` unless mended, and \`throw why\` with the words of why.txt.
      const thrown = /^throw( crowded| unmended| why)?/.exec(fs.readFileSync(name, "utf8"));
      if (thrown !== null && !(thrown[1] === " crowded" && named.length > 0) && !(thrown[1] === " unmended" && mended)) {
        failed = true;
        const message = thrown[1] === " why" ? fs.readFileSync(path.join(root, "why.txt"), "utf8").trim() : "it does not load";
        return { name, status: "failed", message: "Error: " + message, assertionResults: [] };
      }
      const group = [];
      const assertionResults = [];
      const said = [...fs.readFileSync(name, "utf8").matchAll(/describe\\("([^"]+)"|it(?:\\.effect)?\\("([^"]+)", "(\\w+)"\\)/gi)].flatMap(([, open, title, how]) =>
        // A table makes one test a row: of rows.txt beside the file, or of its own \`// row\` lines.
        how !== "rows" && how !== "table" ? [[open, title, how]] : (how === "rows" ? fs.readFileSync(path.join(path.dirname(name), "rows.txt"), "utf8").trim().split("\\n") : [...fs.readFileSync(name, "utf8").matchAll(/^\\/\\/ (.+)$/gm)].map(([, row]) => row)).map((row) => [open, title.replace("%s", row), "pass"]),
      );
      for (const [open, title, how] of said) {
        if (open !== undefined) { group.push(open); continue; }
        // hidden is not even reported where the checkout holds a file \`gate\`.
        if (how === "hidden" && fs.existsSync(path.join(root, "gate"))) continue;
        // The run ends before it writes a report: always, or when the file runs alone.
        if (how === "dies" || (how === "vanishes" && named.length > 0)) { console.log("Killed: 9"); process.exit(137); }
        const alone = named.length > 0;
        // lonely fails when its file runs alone, crowded when not; a package's name passes there only.
        const fails = ["fail", "vanishes", "why"].includes(how) || how === (alone ? "lonely" : "crowded") || (how === "strays" && !alone) || (how === "unmended" && !mended) || (/^[ab]$/.test(how) && how !== pkg);
        // gated is skipped where the checkout holds a file \`gate\`.
        const status = fails ? "failed" : how === "skip" || (how === "gated" && fs.existsSync(path.join(root, "gate"))) ? "skipped" : "passed";
        const why = how === "why" ? fs.readFileSync(path.join(root, "why.txt"), "utf8").trim() : title;
        // It passes, with an error no test caught.
        if (how === "outside") outside.push(path.relative(pkg === null ? root : path.join(root, "pkgs", pkg), name));
        // Alone it passes, with an error that names no file.
        if (how === "strays" && alone) outside.push(null);
        // The same, but only where another file is named beside it.
        if (how === "litters" && named.length > 1) outside.push(null);
        failed ||= status === "failed";
        assertionResults.push({ ancestorTitles: [...group], title, status, failureMessages: status === "failed" ? ["Error: " + why + "\\n    at x"] : [] });
      }
      return { name, status: assertionResults.some((test) => test.status === "failed") ? "failed" : "passed", message: "", assertionResults };
    });
    if (outside.length > 0) {
      console.log("Vitest caught " + outside.length + " unhandled error" + (outside.length > 1 ? "s" : "") + " during the test run.");
      for (const file of outside) console.log('\\n⎯⎯ Uncaught Exception ⎯⎯\\nError: loose\\n' + (file === null ? "" : '\\nThis error originated in "' + file + '" test file. It'));
    }
    const report = args.find((arg) => arg.startsWith("--outputFile.json=")).slice("--outputFile.json=".length);
    fs.writeFileSync(report, JSON.stringify({ testResults }));
    // It exits 1 this once, with nothing in its report that says why.
    const odd = pkg === "b" && named.length === 0 && hold("odd-once");
    if (odd) fs.rmSync(path.join(${JSON.stringify(parent)}, "odd-once"));
    process.exitCode = failed || odd || outside.length > 0 ? 1 : 0;
  }
}
`,
    { mode: 0o755 },
  );
  return log;
};

export interface FakeJob {
  readonly name: string;
  /**
   * Test files and how each test ended: `{ "pkgs/a/a.test.ts": { adds: "passed" } }`, a failure's own
   * message as `failed: <message>`; a text in place of the tests is what the file broke with before its
   * first one; null uploads no report.
   */
  readonly files: Readonly<Record<string, Readonly<Record<string, string>> | string>> | null;
  /** The same, in a second report of the job. */
  readonly again?: FakeJob["files"];
  /** Default: `failure` when a test failed, else `success`; null: it has not ended. */
  readonly conclusion?: string | null;
  /** The runner it asks for; Linux's by default. One that `waits` for it has no step yet. */
  readonly runner?: string;
  readonly waits?: true;
  /** The attempt of the run that ran it: 1 by default. Each starts an hour after the one before. */
  readonly attempt?: number;
  /** GitHub lists its report and does not give it. */
  readonly withheld?: true;
  readonly failedStep?: string;
  readonly log?: string;
}
/**
 * A `gh` that answers for one GitHub run of the fork's tests on `ref`, `run`, and the PATH that finds
 * it; a second call with another ref, or a `run` with a `databaseId` of its own (9), adds that one's.
 * The repo's origin then names GitHub; each call is a line of `gh.log` in the repo's parent folder.
 */
export const fakeGitHub = (
  { dir, git }: ForkRepo,
  jobs: ReadonlyArray<FakeJob>,
  run: Readonly<Record<string, unknown>> & { readonly databaseId?: number } = {},
  ref = "HEAD",
): Readonly<Record<string, string>> => {
  const github = NodePath.join(dir, "..", "github");
  const sha = git("rev-parse", ref);
  const runId = run.databaseId ?? (ref === "HEAD" ? 7 : 8);
  /** The hour an attempt of the run began. */
  const hourOf = ({ attempt = 1 }: FakeJob) =>
    `2026-12-29T${String(runId + attempt).padStart(2, "0")}`;
  const at = NodePath.join(github, String(runId));
  NodeFS.rmSync(at, { recursive: true, force: true });
  NodeFS.mkdirSync(at, { recursive: true });
  git("config", "remote.origin.url", "https://github.com/someone/fork.git");
  const put = (name: string, value: unknown) =>
    NodeFS.writeFileSync(
      NodePath.join(at, name),
      typeof value === "string" ? value : JSON.stringify(value),
    );
  const isRed = (status: string) => status.startsWith("failed");
  const failed = ({ files }: FakeJob) =>
    Object.values(files ?? {}).some(
      (tests) => typeof tests === "string" || Object.values(tests).some(isRed),
    );
  const conclusion = (job: FakeJob) =>
    job.conclusion === undefined ? (failed(job) ? "failure" : "success") : job.conclusion;
  put("run", {
    databaseId: runId,
    attempt: Math.max(1, ...jobs.map(({ attempt = 1 }) => attempt)),
    url: `https://github.com/someone/fork/actions/runs/${runId}`,
    headSha: sha,
    status: "completed",
    conclusion: jobs.some((job) => conclusion(job) !== "success") ? "failure" : "success",
    ...run,
  });
  put("jobs", {
    total_count: jobs.length,
    jobs: jobs.map((job, index) => ({
      id: runId * 100 + index,
      name: job.name,
      html_url: `https://github.com/someone/fork/actions/runs/${runId}/job/${runId * 100 + index}`,
      run_attempt: job.attempt ?? 1,
      conclusion: conclusion(job),
      started_at: `${hourOf(job)}:50:00Z`,
      completed_at: `${hourOf(job)}:59:00Z`,
      labels: [job.runner ?? "ubuntu-24.04"],
      steps: job.waits
        ? []
        : [
            {
              name: job.failedStep ?? "Checkout",
              conclusion: job.failedStep ? "failure" : "success",
            },
            { name: "Test", conclusion: conclusion(job) },
          ],
    })),
  });
  const uploaded = jobs.flatMap((job, index) =>
    job.files === null ? [] : [{ ...job, id: runId * 100 + index }],
  );
  put("sha", sha);
  put("artifacts", {
    total_count: uploaded.length,
    artifacts: uploaded.map((job) => ({
      id: job.id,
      name: `reports-${job.name.toLowerCase().replace(" ", "-")}${/\d$/.test(job.name) ? "" : "-all"}`,
      expired: false,
      created_at: `${hourOf(job)}:58:00Z`,
    })),
  });
  for (const { id, files, again, log = "", withheld } of uploaded) {
    const reports = [files, ...(again === undefined ? [] : [again])].map((of, nth) => {
      const report = NodePath.join(at, `pkgs_${id}_${nth}.json`);
      const testResults = Object.entries(of ?? {}).map(([file, tests]) => ({
        name: `/home/runner/work/fork/fork/${file}`,
        status: typeof tests === "string" || Object.values(tests).some(isRed) ? "failed" : "passed",
        message: typeof tests === "string" ? tests : "",
        assertionResults: Object.entries(typeof tests === "string" ? {} : tests).map(
          ([name, status]) => ({
            ancestorTitles: name.split(" > ").slice(0, -1),
            title: name.split(" > ").at(-1),
            status: isRed(status) ? "failed" : status,
            failureMessages: isRed(status)
              ? [`Error: ${status.slice("failed: ".length) || `${name} on Linux`}`]
              : [],
          }),
        ),
      }));
      NodeFS.writeFileSync(report, JSON.stringify({ testResults }));
      return report;
    });
    if (withheld !== true)
      NodeChildProcess.execFileSync("zip", ["-qj", NodePath.join(at, `zip-${id}`), ...reports]);
    // As `gh run view --log` prints it (2.107.0, 2026-12-29): no step's name, the time before each line,
    // and `^[` for the escape a colour starts with.
    put(
      `log-${id}`,
      log
        .replaceAll("\u001b", "^[")
        .split("\n")
        .map((line) => `job\tUNKNOWN STEP\t2026-12-29T02:51:00.0000000Z ${line}\n`)
        .join(""),
    );
  }
  NodeFS.writeFileSync(
    NodePath.join(github, "gh"),
    `#!/bin/sh
at=${JSON.stringify(github)}
runs=
echo "$*" >> "$at/../gh.log"
case "$*" in
  "run list "*) for run in "$at"/9 "$at"/8 "$at"/7; do [ -d "$run" ] || continue; case "$*" in *"$(cat "$run/sha")"*) runs="$runs\${runs:+,}$(cat "$run/run")" ;; esac; done; echo "[$runs]" ;;
  "run view --job "*) cat "$at"/[789]/log-$4 ;;
  *"/zip") id=\${2%/zip}; cat "$at"/[789]/zip-\${id##*/}.zip ;;
  *"/jobs?"*) run=\${2%/jobs*}; echo "["; cat "$at/\${run##*/}/jobs" || exit 1; echo "]" ;;
  *"/artifacts?"*) run=\${2%/artifacts*}; cat "$at/\${run##*/}/artifacts" ;;
  *) echo "no such call: $*" >&2; exit 1 ;;
esac
`,
    { mode: 0o755 },
  );
  return { PATH: `${github}${NodePath.delimiter}${process.env.PATH ?? ""}` };
};

/**
 * The fork repo with verify's needs in place and the next Nightly merged in. With `leaves`, files a
 * merge stops on, `body` finds the merge stopped there; `drops` are the stand-in mergiraf's.
 */
export const mergedRepo = (
  body: (
    repo: ForkRepo & {
      readonly log: string;
      readonly verify: ForkRepo["sync"];
      /** A finished GitHub run of `ref` (HEAD), which verify then finds. */
      readonly onGitHub: (
        jobs: ReadonlyArray<FakeJob>,
        run?: Parameters<typeof fakeGitHub>[2],
        ref?: string,
      ) => void;
    },
  ) => void,
  {
    leaves = [],
    drops = [],
    ...more
  }: Parameters<typeof forkRepo>[1] & {
    readonly leaves?: ReadonlyArray<string>;
    readonly drops?: ReadonlyArray<string>;
  } = {},
) =>
  forkRepo(
    (repo) => {
      const log = fakeVp(repo.dir);
      let env: Readonly<Record<string, string>> = {
        MERGIRAF: fakeMergiraf(repo.dir, leaves, [], drops),
      };
      const merged = repo.sync(["merge", "--target", NEW], env);
      if (merged.status !== (leaves.length > 0 ? 1 : 0)) throw new Error(merged.out);
      body({
        ...repo,
        log,
        verify: (args) => repo.sync(["verify", "--target", NEW, ...args], env),
        onGitHub: (jobs, run, ref) => {
          env = { ...env, ...fakeGitHub(repo, jobs, run, ref) };
        },
      });
    },
    {
      ...more,
      upstream: { ...verifiable, ...more.upstream },
      fork: { ...verifiableFork(), ...more.fork },
    },
  );
/** The lines of a fake's log. */
export const logged = (log: string): string[] =>
  NodeFS.readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line !== "");
