// oxlint-disable effecttsgo/node-builtin-import -- The tests run real git merges in throwaway repos, as the scripts under test do.
// What the tests beside this share: a throwaway fork of an upstream, with the scripts copied into it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { FORMAT, type Written } from "./report.ts";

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
  let dated: Readonly<Record<string, string>> = {};
  const git = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
      env: { ...process.env, ...dated },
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
    // `git describe` walks by date, and of tags from one second may name the older as the nearest.
    dated = { GIT_COMMITTER_DATE: "2026-12-27T12:00:00Z" };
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
    dated = { GIT_COMMITTER_DATE: "2026-12-28T12:00:00Z" };
    commit("upstream two", more.next);
    dated = {};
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
 * `hold-list` the listing of the tests, `adds-list` makes that add a file, and `no-install` fails every install.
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
  if (hold("adds-list")) fs.writeFileSync(path.join(root, "added.ts"), "");
  if (hold("no-list")) { console.error("a config threw"); process.exit(1); }
  // No Vitest project includes a file under this folder.
  const files = tests(root).filter((file) => !file.includes("unlisted")).map((file) => ({ file }));
  const list = args.find((arg) => arg.startsWith("--json=")).slice(7);
  fs.mkdirSync(path.dirname(list), { recursive: true });
  fs.writeFileSync(list, JSON.stringify(files));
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
    // unmended fails unless the checkout's file \`mend\` says yes, as a test does whose fix stands elsewhere.
    const mend = path.join(root, "mend");
    const mended = fs.existsSync(mend) && fs.readFileSync(mend, "utf8") === "yes";
    // Test files elsewhere that a package's own run takes in too.
    const also = path.join(root, "pkgs", pkg ?? "", "also");
    const shared = fs.existsSync(also) ? fs.readFileSync(also, "utf8").trim().split("\\n").map((file) => path.join(root, file)) : [];
    const homeless = [];
    const files = (given.length > 0 ? named : [...tests(path.join(root, "pkgs", pkg)), ...shared]).map((file) => {
      const run = { file, passed: [], skipped: [], unrun: [], failed: [], errors: [] };
      // A file that starts with a throw ends before its first test; \`throw crowded\`, only among others,
      // \`throw unmended\` unless mended, and \`throw why\` with the words of why.txt.
      const text = fs.readFileSync(file, "utf8");
      const thrown = /^throw( crowded| unmended| why)?/.exec(text);
      const why = () => fs.readFileSync(path.join(root, "why.txt"), "utf8").trim();
      if (thrown !== null && !(thrown[1] === " crowded" && named.length > 0) && !(thrown[1] === " unmended" && mended)) {
        run.errors.push("Error: " + (thrown[1] === " why" ? why() : "it does not load"));
        return run;
      }
      const group = [];
      const said = [...text.matchAll(/describe\\("([^"]+)"|it(?:\\.effect)?\\("([^"]+)", "(\\w+)"\\)/gi)].flatMap(([, open, title, how]) =>
        // A table makes one test a row: of rows.txt beside the file, or of its own \`// row\` lines.
        how !== "rows" && how !== "table" ? [[open, title, how]] : (how === "rows" ? fs.readFileSync(path.join(path.dirname(file), "rows.txt"), "utf8").trim().split("\\n") : [...text.matchAll(/^\\/\\/ (.+)$/gm)].map(([, row]) => row)).map((row) => [open, title.replace("%s", row), "pass"]),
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
        // Each passes, beside an error of its \`describe\`'s hook, or one that no test caught.
        if (how === "hook") run.errors.push('in "group": Error: ' + title);
        // The target's worktree cannot be removed after.
        if (how === "locks" && at === " at the target") require("node:child_process").execFileSync("git", ["worktree", "lock", root]);
        // Nor can a folder in it that nothing may be deleted from.
        if (how === "sticks" && at === " at the target") {
          const stuck = path.join(root, "node_modules/stuck");
          fs.mkdirSync(path.join(stuck, "in"), { recursive: true });
          fs.chmodSync(stuck, 0o555);
        }
        // Someone commits in the checkout while its tests run.
        if (how === "commits") require("node:child_process").execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "meanwhile"]);
        // Or edits a tracked file there, puts all back, or adds a file, and commits nothing.
        if (how === "undoes") {
          // Once the edit of the other package's run was seen: what was saved is gone then.
          const saved = path.join(root, ".git/upstream-sync/verify-6952.json");
          for (let n = 0; n < 600 && fs.existsSync(saved); n++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
          require("node:child_process").execFileSync("git", ["checkout", "HEAD", "--", "."]);
        }
        if (how === "adds") fs.writeFileSync(path.join(root, "added.ts"), "");
        if (how === "edits") fs.appendFileSync(file, "// meanwhile\\n");
        if (how === "outside") run.errors.push("outside every test: Error: " + title);
        // Alone it passes, with an error that names no file.
        if (how === "strays" && alone) homeless.push("Error: loose");
        // The same, but only where another file is named beside it.
        if (how === "litters" && named.length > 1) homeless.push("Error: loose");
        // And in every run.
        if (how === "leaves") homeless.push("Error: loose");
        const test = [...group, title].join(" > ");
        // A layer above it breaks and keeps it from running.
        if (how === "under") { run.errors.push('in "layer": Error: it dies'); run.unrun.push(test); continue; }
        // gated is skipped where the checkout holds a file \`gate\`.
        if (fails) run.failed.push({ test, message: "Error: " + (how === "why" ? why() : title) });
        else run[how === "skip" || (how === "gated" && fs.existsSync(path.join(root, "gate"))) ? "skipped" : "passed"].push(test);
      }
      return run;
    });
    if (!args.includes(${JSON.stringify(`--reporter=${NodePath.join(dir, "scripts/fork/report.ts")}`)})) throw new Error("no reporter: " + args);
    fs.writeFileSync(process.env.FORK_REPORT, JSON.stringify({ format: ${JSON.stringify(FORMAT)}, files, homeless }));
    const failed = homeless.length > 0 || files.some((run) => run.failed.length + run.errors.length > 0);
    if (failed) console.log("Vitest's own words");
    // It exits 1 this once, with nothing in its report that says why.
    const odd = pkg === "b" && named.length === 0 && hold("odd-once");
    if (odd) fs.rmSync(path.join(${JSON.stringify(parent)}, "odd-once"));
    process.exitCode = failed || odd ? 1 : 0;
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
   * message as `failed: <message>`, and `error: <message>` for an error beside the tests; a text in place
   * of the tests is what the file broke with before its first one; null uploads no report.
   */
  readonly files: Readonly<Record<string, Readonly<Record<string, string>> | string>> | null;
  /** The same of a second package of the job; null: that one wrote no report. */
  readonly again?: FakeJob["files"];
  /**
   * The exit code of the last package: by default 1 when it failed or wrote no report, else 0; null: its
   * file is empty, as the job was stopped before the package ended.
   */
  readonly exit?: number | null;
  /** An error of the last package that names no file. */
  readonly homeless?: string;
  /** Its reports are Vitest's own, as before the fork had a reporter, or another version's of ours. */
  readonly writes?: "Vitest's" | "fork 0";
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
  /** A step that has no conclusion, as GitHub lost the job's runner in it. */
  readonly openStep?: string;
}
/**
 * A `gh` that answers for one GitHub run of the fork's tests on `ref`, `run`, and the PATH that finds
 * it; a second call with another ref, or a `run` with a `databaseId` of its own, adds that one's: the
 * highest is the newest. Unless told, it lists 20 runs, and the jobs of a run's last attempt, as gh does.
 * The repo's origin then names GitHub.
 */
export const fakeGitHub = (
  { dir, git }: Pick<ForkRepo, "dir" | "git">,
  jobs: ReadonlyArray<FakeJob>,
  run: Readonly<Record<string, unknown>> & { readonly databaseId?: number } = {},
  ref = "HEAD",
): Readonly<Record<string, string>> => {
  const github = NodePath.join(dir, "..", "github");
  const sha = git("rev-parse", ref);
  const runId = run.databaseId ?? (ref === "HEAD" ? 7 : 8);
  /** A minute of the hour in which an attempt of the run began. */
  const minuteOf = ({ attempt = 1 }: FakeJob, minute: number) => {
    const [day, hour] = [1 + Math.floor((runId + attempt) / 24), (runId + attempt) % 24];
    return `2026-12-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:${minute}:00Z`;
  };
  const at = NodePath.join(github, String(runId));
  NodeFS.rmSync(at, { recursive: true, force: true });
  NodeFS.mkdirSync(at, { recursive: true });
  // A path that reads as GitHub's and is the local origin, as verify fetches from it.
  const origin = NodePath.join(dir, "..", "github.com/someone/fork.git");
  if (!NodeFS.existsSync(origin)) {
    NodeFS.mkdirSync(NodePath.dirname(origin), { recursive: true });
    NodeFS.symlinkSync(NodePath.join(dir, "..", "origin.git"), origin);
  }
  git("config", "remote.origin.url", origin);
  const put = (name: string, value: unknown) =>
    NodeFS.writeFileSync(
      NodePath.join(at, name),
      typeof value === "string" ? value : JSON.stringify(value),
    );
  const isRed = (status: string) => /^(failed|error)/.test(status);
  /** What a job's packages uploaded: ci-tests.sh's exit code of each beside what the reporter wrote. */
  const packagesOf = ({ files, again, exit, homeless }: FakeJob) => {
    const all = [files, ...(again === undefined ? [] : [again])];
    return all.map((of, nth) => {
      const isLast = nth === all.length - 1;
      const loose = isLast && homeless !== undefined ? [homeless] : [];
      const isFailed = Object.values(of ?? {}).some(
        (tests) => typeof tests === "string" || Object.values(tests).some(isRed),
      );
      const usual = of === null || isFailed || loose.length > 0 ? 1 : 0;
      return { files: of, homeless: loose, exit: isLast && exit !== undefined ? exit : usual };
    });
  };
  const conclusion = (job: FakeJob) => {
    if (job.conclusion !== undefined) return job.conclusion;
    const isGreen = job.files === null || packagesOf(job).every(({ exit }) => exit === 0);
    return isGreen && job.failedStep === undefined && job.openStep === undefined
      ? "success"
      : "failure";
  };
  const attempt = Math.max(1, ...jobs.map((job) => job.attempt ?? 1));
  put("run", {
    databaseId: runId,
    attempt,
    url: `https://github.com/someone/fork/actions/runs/${runId}`,
    headSha: sha,
    status: "completed",
    conclusion: jobs.some((job) => conclusion(job) !== "success") ? "failure" : "success",
    ...run,
  });
  const listed = jobs.map((job, index) => ({
    id: runId * 100 + index,
    name: job.name,
    html_url: `https://github.com/someone/fork/actions/runs/${runId}/job/${runId * 100 + index}`,
    run_attempt: job.attempt ?? 1,
    conclusion: conclusion(job),
    started_at: minuteOf(job, 50),
    completed_at: minuteOf(job, 59),
    labels: [job.runner ?? "ubuntu-24.04"],
    steps: job.waits
      ? []
      : [
          {
            name: job.failedStep ?? "Checkout",
            conclusion: job.failedStep ? "failure" : "success",
          },
          { name: "Test", conclusion: conclusion(job) },
          { name: "Test on a schedule", conclusion: "skipped" },
          ...(job.openStep === undefined ? [] : [{ name: job.openStep, conclusion: null }]),
        ],
  }));
  const isLatest = (job: { readonly run_attempt: number }) => job.run_attempt === attempt;
  for (const [name, some] of [
    ["jobs", listed],
    ["jobs-latest", listed.filter(isLatest)],
  ] as const)
    put(name, { total_count: some.length, jobs: some });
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
      created_at: minuteOf(job, 58),
    })),
  });
  for (const { id, ...job } of uploaded) {
    const folder = NodePath.join(at, `reports-${id}`);
    NodeFS.mkdirSync(folder);
    packagesOf(job).forEach(({ files, homeless, exit }, nth) => {
      const label = NodePath.join(folder, `pkgs_${"ab"[nth]}`);
      if (job.writes !== "Vitest's") NodeFS.writeFileSync(`${label}.exit`, `${exit ?? ""}\n`);
      if (files === null) return;
      const runs = Object.entries(files).map(([file, tests]): Written["files"][number] => {
        const all = typeof tests === "string" ? [] : Object.entries(tests);
        const named = (status: string) =>
          all.filter(([, one]) => one === status).map(([name]) => name);
        const said = (kind: string) =>
          all.flatMap(([test, one]) =>
            one.startsWith(kind)
              ? [{ test, message: `Error: ${one.slice(`${kind}: `.length) || `${test} on Linux`}` }]
              : [],
          );
        return {
          file: `/home/runner/work/fork/fork/${file}`,
          passed: named("passed"),
          skipped: named("skipped"),
          unrun: named("unrun"),
          failed: said("failed"),
          errors:
            typeof tests === "string"
              ? [tests]
              : said("error").map(({ message }) => `outside every test: ${message}`),
        };
      });
      const written = { format: job.writes ?? FORMAT, files: runs, homeless };
      NodeFS.writeFileSync(
        `${label}.json`,
        JSON.stringify(job.writes === "Vitest's" ? { testResults: [] } : written),
      );
    });
    if (job.withheld !== true)
      NodeChildProcess.execFileSync("zip", ["-qjr", NodePath.join(at, `zip-${id}`), folder]);
  }
  NodeFS.writeFileSync(
    NodePath.join(github, "gh"),
    `#!/bin/sh
at=${JSON.stringify(github)}
all="$*"
runs=
limit=20
case "$all" in
  "run list "*)
    case "$all" in *" --limit "*) limit=\${all#* --limit }; limit=\${limit%% *} ;; esac
    for run in $(ls "$at" | grep '^[0-9]*$' | sort -rn); do
      case "$all" in *"$(cat "$at/$run/sha")"*) ;; *) continue ;; esac
      [ "$limit" -gt 0 ] || break
      limit=$((limit - 1))
      runs="$runs\${runs:+,}$(cat "$at/$run/run")"
    done
    echo "[$runs]" ;;
  *"/zip") id=\${2%/zip}; cat "$at"/*/zip-\${id##*/}.zip ;;
  *"/jobs?"*)
    run=\${2%/jobs*}
    case "$2" in *"filter=all"*) jobs=jobs ;; *) jobs=jobs-latest ;; esac
    echo "["; cat "$at/\${run##*/}/$jobs" || exit 1; echo "]" ;;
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
