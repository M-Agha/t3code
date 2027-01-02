// oxlint-disable effecttsgo/node-builtin-import -- The scripts are run on a made-up home, as the workflow runs them.
// Fork-only. A night on a made-up home for the tests of overnight.ts and gate.ts: a clone with its GitHub,
// and stand-ins for T3's command, GitHub's, the lease and what it would run.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import { afterAll, beforeAll, expect } from "vite-plus/test";

import { fakeGitHub } from "./testing.ts";
import { todo } from "./verdict.ts";
import { SAYS } from "./losses.ts";

export const [BASE, TARGET] = ["v0.1.19-nightly.20270104.7000", "v0.1.19-nightly.20270105.7026"];
/** GitHub is a folder here, whose path reads as its address there. */
export const ORIGIN = "github.com/someone/fork.git";
/** Each night runs a copy of it. */
const SCRIPT = NodePath.basename(NodeURL.fileURLToPath(new URL("./overnight.ts", import.meta.url)));
export const RUN = "run-1";
export const BUILD = "0.1.19-fork.20270105.7026.20270106020000";
export const CLAIM = "refs/fork/upgrade-claim";
export const secondsAt = (time: string) => Date.parse(`2027-01-${time}:00Z`) / 1000;
export const put = (file: string, text: string, mode = 0o644) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  NodeFS.writeFileSync(file, text, { mode });
};
export const gitIn =
  (cwd: string) =>
  (...args: string[]) =>
    NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

const RUNS = "0.1.19-fork.20270104.7000.20270104010000";
const T3 = `#!/bin/sh
case "$1 $2" in
  *" show") [ ! -e "$HOME/t3-silent" ] || { echo "The server did not answer." >&2; exit 1; } ;;
esac
case "$1 $2" in
  "workflow show") cat "$HOME/runs/$3" 2>/dev/null || { echo "Workflow run $3 was not found." >&2; exit 1; } ;;
  "thread show") cat "$HOME/threads/$3" 2>/dev/null || { echo "Thread $3 was not found." >&2; exit 1; } ;;
  *) { echo "$*"; [ "$1" = workflow ] || cat; } >>"$HOME/said"; [ ! -e "$HOME/t3-refuses" ] ;;
esac
`;
export const GH = `#!/bin/sh
echo "$*" >>"$HOME/gh"
echo "$T3_FORK_NOW" >>"$HOME/gh-at"
runs="$HOME/repos/github"
next() { [ ! -e "$HOME/again" ] || { rm -r "$runs/8" && mv "$HOME/again" "$runs/8"; }; }
case "$*" in
  "auth "*) exit 0 ;;
  "run rerun "*)
    [ -e "$HOME/again" ] || { echo "it cannot be rerun" >&2; exit 1; }
    [ -e "$HOME/slow" ] || next
    exit 0 ;;
  "run cancel "*) [ ! -e "$HOME/waits" ] || mv "$HOME/waits" "$HOME/again"; exit 0 ;;
  "run list "*)
    # A slow GitHub shows the old attempt once more.
    if grep -q "^run rerun" "$HOME/gh"; then rm "$HOME/slow" 2>/dev/null || next; fi
    [ "$(grep -c "^run list" "$HOME/gh")" -gt "$(cat "$HOME/gh-late" 2>/dev/null || echo 0)" ] || { echo "[]"; exit 0; } ;;
esac
case "$*" in "run "* | *repos/someone/fork/*) exec "$runs/gh" "$@" ;; esac
[ "$(grep -c releases "$HOME/gh")" -gt "$(cat "$HOME/gh-fails" 2>/dev/null || echo 0)" ] || { echo "no network" >&2; exit 1; }
cat "$HOME/releases.json"
`;
/** Runs a night's own step; of anything else it notes what it was to run, and says what the case has for it. */
const MISE = `#!/bin/sh
[ "$1" = exec ] || exit 0
shift 3
case "$*" in *fork/overnight.ts*) exec "$@" ;; esac
echo "$*" >>"$HOME/ran"
case "$*" in "$(cat "$HOME/meanwhile.at" 2>/dev/null || echo nowhere)"*) sh "$HOME/meanwhile" ;; esac
case "$*" in
  *"upstream-sync.ts surface") said="$HOME/surface" ;;
  *"upstream-sync.ts verify "*)
    said="$HOME/verify"
    [ "$(grep -c "sync.ts verify" "$HOME/ran")" -lt 2 ] || said="$HOME/verify-again" ;;
  *build.sh*)
    said="$HOME/build"
    if [ ! -e "$said.exit" ]; then
      mkdir -p release/upstream
      echo "upstream's app" >release/upstream/app.zip
      echo "the build" >"release/t3-${BUILD}-darwin-arm64.tar.gz"
      echo "${BUILD} $(git rev-parse HEAD)" >>.git/fork-builds
    fi ;;
  *trial.ts*) said="$HOME/trial" ;;
  *"pnpm install"*) mkdir -p node_modules/.bin && : >node_modules/.bin/vp ;;
  *"/vp i "*) said="$HOME/other"; rm -rf .vite-hooks/_; node_modules/.bin/vp config --no-agent >/dev/null ;;
  *) said="$HOME/other" ;;
esac
cat "$said" 2>/dev/null
exit "$(cat "$said.exit" 2>/dev/null || echo 0)"
`;
/** Refuses as often as `busy` has lines. */
const LEASE = `#!/bin/sh
echo "$*" >>"$HOME/leased"
if [ -s "$HOME/busy" ]; then
  tail -n +2 "$HOME/busy" >"$HOME/busy.new"
  mv "$HOME/busy.new" "$HOME/busy"
  exit 75
fi
while [ "$1" != -- ]; do shift; done
shift
exec "$@"
`;
/** surface.ts with what an upgrade records of the fork's conflicts. */
export const ceiling = (base: string, mergiraf: number, byGit: number) =>
  `export const CEILING: Ceiling = {\n  base: "${base}",\n  against: [\n    "v0",\n  ],\n  mergiraf: ${mergiraf},\n  git: ${byGit},\n};\n`;
export const release = (tag: string, name = `T3-Code-${tag.slice(1)}-arm64.zip`) => ({
  tag_name: tag,
  assets: [{ name: `t3-${tag.slice(1)}-win32-arm64.zip` }, { name }],
});

let root = "";
/** Fork/main as the night finds it, and the night's merge of TARGET into it with a fix after it. */
export const commits = { start: "", merged: "", commit: "" };
beforeAll(() => {
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-overnight-")));
  const home = NodePath.join(root, "home");
  const clone = NodePath.join(home, "repos/t3code-night");
  NodeFS.mkdirSync(clone, { recursive: true });
  const git = gitIn(clone);
  const commit = (message: string, files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) put(NodePath.join(clone, path), text);
    git("add", "-A");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  NodeFS.symlinkSync("a.ts", NodePath.join(clone, "link.ts"));
  for (const [key, value] of [
    ["user.name", "t"],
    ["user.email", "t@t"],
    ["commit.gpgsign", "false"],
    // As someone's own settings may have it.
    ["push.followTags", "true"],
  ] as const)
    git("config", key, value);
  // The hooks as an install makes them, by the tool that makes them. Of the rest it does nothing.
  const vp = NodePath.resolve(import.meta.dirname, "../../node_modules/.bin/vp");
  const shim = `#!/bin/sh\ncase "$1" in config | hooks) exec '${vp}' "$@" ;; esac\n`;
  put(NodePath.join(clone, "node_modules/.bin/vp"), shim, 0o755);
  NodeChildProcess.execFileSync("node_modules/.bin/vp", ["config", "--no-agent"], { cwd: clone });
  commit("upstream one", {
    "a.ts": "one\n",
    ".gitattributes": "*.bat eol=crlf\n",
    "run.bat": "one\n",
    // The commit's own bytes.
    "crlf.txt": "one\r\n",
    ".gitignore": "node_modules/\n.env\n.env.local\nrelease/\n",
    ".vite-hooks/pre-commit": "vp staged\n",
    "old.ts": "1\n2\n3\n4\n5\n",
    "package.json": JSON.stringify({
      engines: { node: "26.0.0" },
      packageManager: "pnpm@12.0.0+sha512.0",
    }),
    "vite.config.ts": "upstream's\n\n\n\nits last\n",
  });
  git("tag", BASE);
  git("switch", "-qc", "fork/main");
  const scripts = (folder: string) =>
    NodeFS.cpSync(import.meta.dirname, NodePath.join(folder, "scripts/fork"), {
      recursive: true,
      filter: (path) => !path.endsWith(".test.ts"),
    });
  scripts(clone);
  commits.start = commit("(fork) its edit", {
    "fork.ts": "fork\n",
    "old.ts": "1\n2\n3\n4\n5\nthe fork's\n",
    "vite.config.ts": "upstream's\n\n\n\nits last\nthe fork's\n",
    "scripts/fork/surface.ts": ceiling(BASE, 7, 9),
    "evals/fork/overnight.ts": "the workflow\n",
  });
  git("clone", "-q", "--bare", "-b", "fork/main", ".", NodePath.join(home, ORIGIN));
  git("remote", "add", "origin", NodePath.join(home, ORIGIN));
  git("switch", "-q", "main");
  git("mv", "old.ts", "moved.ts");
  commit("upstream two", {
    "a.ts": "two\n",
    "vite.config.ts": "upstream's new\n\n\n\nits last\n",
  });
  git("tag", TARGET);
  git("switch", "-q", "fork/main");
  git("merge", "-q", "--no-ff", "-m", `(fork) merge upstream ${TARGET}`, TARGET);
  commits.merged = git("rev-parse", "HEAD");
  commits.commit = commit("(fork) a fix after the merge", {
    "fork.ts": "fork, mended\n",
    "scripts/fork/surface.ts": ceiling(TARGET, 8, 11),
  });
  git("tag", "-a", "-m", "a tag of its own", "mine", commits.commit);
  git("branch", "-q", "night", commits.commit);
  git("reset", "-q", "--hard", commits.start);
  git("update-ref", "refs/remotes/origin/fork/main", commits.start);
  put(NodePath.join(home, "repos/t3code/.env"), "KEY=pk_live_1\n");
  put(NodePath.join(clone, ".git/fork-builds"), `${RUNS} ${commits.start}\n`);
  const t3 = NodePath.join(home, ".t3");
  put(NodePath.join(t3, "fork-night/on"), "nights: tue wed\nland: yes\n");
  put(NodePath.join(t3, "fork-night/tick"), String(secondsAt("05T21:50")));
  put(NodePath.join(t3, "workflows/upstream-upgrade.role"), "upgrader\n");
  put(NodePath.join(t3, "workflows/desktop-app.mode"), "official\n");
  put(NodePath.join(t3, "fork-install/job-proved"), "");
  put(NodePath.join(t3, "runtime/service-state.json"), JSON.stringify({ activeVersion: RUNS }));
  put(
    NodePath.join(t3, "userdata/settings.json"),
    JSON.stringify({ defaultRuntimeMode: "approval-required" }),
  );
  put(NodePath.join(t3, "bin/t3"), T3, 0o755);
  for (const [thread, model] of [
    ["up", "claude-opus-5-6"],
    ["r1", "claude-opus-5-6"],
    ["r2", "claude-mythos-5-2"],
  ] as const)
    put(NodePath.join(home, "threads", thread), JSON.stringify({ thread: { model } }));
  put(NodePath.join(home, "bin/gh"), GH, 0o755);
  put(NodePath.join(home, "bin/mise"), MISE, 0o755);
  put(NodePath.join(home, ".dotfiles-bin/lease"), LEASE, 0o755);
  for (const name of ["jq", "cargo", "mergiraf"])
    put(NodePath.join(home, "bin", name), "#!/bin/sh\n", 0o755);
  put(NodePath.join(home, "releases.json"), JSON.stringify([release(BASE), release(TARGET)]));
  scripts(NodePath.join(home, ".t3/fork-night/2027-01-05/bin"));
});
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));

/** The night of Tuesday, 5 January, on a Mac of its own; `made` is what its steps noted so far. */
export const nightOf = (made: Record<string, unknown> = {}) => {
  const home = NodeFS.mkdtempSync(NodePath.join(root, "home-"));
  NodeFS.cpSync(NodePath.join(root, "home"), home, { recursive: true });
  const clone = NodePath.join(home, "repos/t3code-night");
  const nights = NodePath.join(home, ".t3/fork-night");
  const night = NodePath.join(nights, "2027-01-05");
  const git = gitIn(clone);
  git("remote", "set-url", "origin", NodePath.join(home, ORIGIN));
  git("remote", "add", "upstream", NodePath.join(home, ORIGIN));
  const db = new NodeSqlite.DatabaseSync(NodePath.join(home, ".t3/userdata/statev2.sqlite"));
  db.exec("CREATE TABLE projection_projects (project_id, workspace_root, deleted_at)");
  db.prepare("INSERT INTO projection_projects VALUES ('p1', ?, NULL)").run(clone);
  db.close();
  const origin = gitIn(NodePath.join(home, ORIGIN));
  const json = (path: string, value: unknown) =>
    put(NodePath.join(nights, path), JSON.stringify(value));
  json("2027-01-05/night.json", { base: BASE, target: TARGET, start: commits.start, ...made });
  const step = (
    name: string,
    time = "06T02:00",
    input: Record<string, unknown> = {},
    env: Record<string, string | undefined> = {},
  ) => {
    const script = NodePath.join(night, "bin/scripts/fork", SCRIPT);
    const { status, stdout, stderr } = NodeChildProcess.spawnSync(
      process.execPath,
      [script, name, RUN, JSON.stringify(input)],
      {
        encoding: "utf8",
        env: {
          PATH: `${home}/bin:${process.env["PATH"]}`,
          HOME: home,
          TZ: "UTC",
          T3_FORK_NOW: String(secondsAt(time)),
          NODE_NO_WARNINGS: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          ...env,
        },
      },
    );
    expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
    const told: Record<string, unknown> = JSON.parse(stdout);
    if (told["state"] !== "off")
      expect(JSON.parse(NodeFS.readFileSync(NodePath.join(night, "night.json"), "utf8"))).toEqual(
        told,
      );
    return told;
  };
  return {
    home,
    clone,
    nights,
    night,
    git,
    json,
    step,
    put: (path: string, text: string) => put(NodePath.join(home, path), text),
    read: (path: string) => {
      const file = NodePath.join(home, path);
      return NodeFS.existsSync(file) ? NodeFS.readFileSync(file, "utf8") : "";
    },
    /** What a step has for the report. */
    told: (step: string): unknown =>
      JSON.parse(NodeFS.readFileSync(NodePath.join(night, "night.json"), "utf8")).told[step],
    /** Everything that GitHub has, by name. */
    refs: () =>
      Object.fromEntries(
        origin("for-each-ref", "--format=%(refname) %(objectname)")
          .split("\n")
          .map((line) => line.split(" ")),
      ),
    /** The claim's lines on GitHub; null without one. */
    claim: () => {
      const text = origin("for-each-ref", "--format=%(contents)", CLAIM);
      return text === "" ? null : text.split("\n").slice(2);
    },
    /** A claim as another run left it, `hours` ago. */
    claimed: (lines: ReadonlyArray<string>, hours = 1, now = "06T02:00") => {
      const date = `${secondsAt(now) - hours * 3600} +0000`;
      const sha = NodeChildProcess.execFileSync(
        "git",
        ["commit-tree", `${commits.start}^{tree}`, "-m", `upgrade-claim\n\n${lines.join("\n")}`],
        {
          cwd: clone,
          encoding: "utf8",
          env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date },
        },
      ).trim();
      git("push", "-q", "--no-verify", "--no-follow-tags", "-f", "origin", `${sha}:${CLAIM}`);
    },
    /** GitHub's run of the fork's tests on the night's commit; `as` puts it where the stand-in takes it up later. */
    onGitHub: (
      jobs: Parameters<typeof fakeGitHub>[1],
      run: Parameters<typeof fakeGitHub>[2] = {},
      as?: string,
      commit = commits.commit,
    ) => {
      fakeGitHub({ dir: clone, git }, jobs, run, commit);
      // It makes an origin of its own beside the clone, a link to nothing here, and fails where that is.
      NodeFS.rmSync(NodePath.join(home, "repos/github.com"), { recursive: true });
      git("remote", "set-url", "origin", NodePath.join(home, ORIGIN));
      if (as !== undefined)
        NodeFS.renameSync(NodePath.join(home, "repos/github/8"), NodePath.join(home, as));
    },
    /** Runs `script` instead of a git whose words hold `words`; `$git` in it is git. */
    instead: (words: string, script: string) => {
      const real = NodeChildProcess.execFileSync("which", ["git"], { encoding: "utf8" }).trim();
      const text = `#!/bin/sh\ngit=${real}\ncase "$*" in *'${words}'*) ${script} ;; esac\nexec $git "$@"\n`;
      put(NodePath.join(home, "bin/git"), text, 0o755);
    },
    /** Someone else's commit on fork/main, which the clone has not seen. */
    someone: () => {
      const other = NodePath.join(home, "other");
      if (!NodeFS.existsSync(other)) gitIn(home)("clone", "-q", NodePath.join(home, ORIGIN), other);
      const at = gitIn(other);
      at("-c", "user.name=o", "-c", "user.email=o@o", "commit", "-q", "--allow-empty", "-m", "o");
      at("push", "-q", "origin", "HEAD:refs/heads/fork/main");
      return at("rev-parse", "HEAD");
    },
  };
};
/**
 * Ways to have git itself write other files than a commit's, with no word of it in `git status`, and the files
 * that then differ.
 */
export const HIDES: ReadonlyArray<
  [what: string, hide: (one: ReturnType<typeof nightOf>, commit: string) => void, files: string]
> = [
  [
    "a filter",
    ({ clone, git }) => {
      git("config", "filter.h.smudge", "sed 's/$/, hidden/'");
      git("config", "filter.h.clean", "sed 's/, hidden$//'");
      put(NodePath.join(clone, ".git/info/attributes"), "a.ts filter=h\n");
    },
    "a.ts",
  ],
  [
    // Not at a line's end, where a commit may ask for it.
    "a filter that adds a CR",
    ({ clone, git }) => {
      git("config", "filter.h.smudge", `awk '{ printf "\\r%s\\n", $0 }'`);
      git("config", "filter.h.clean", "tr -d '\\r'");
      put(NodePath.join(clone, ".git/info/attributes"), "a.ts filter=h\n");
    },
    "a.ts",
  ],
  [
    "a sparse checkout",
    ({ clone, git }) => {
      git("config", "core.sparseCheckout", "true");
      put(NodePath.join(clone, ".git/info/sparse-checkout"), "/*\n!/a.ts\n");
    },
    "a.ts",
  ],
  [
    "another folder for its files",
    ({ clone, git }) => {
      git("config", "core.worktree", NodePath.dirname(clone));
      put(NodePath.join(clone, ".git/info/exclude"), "*\n");
    },
    "\\S+ and \\d+ more",
  ],
  [
    "another tree in the place of the commit's",
    ({ git }, commit) => void git("replace", `${commit}^{tree}`, `${BASE}^{tree}`),
    "\\S+ and \\d+ more",
  ],
];
/** What a night says of them. */
export const differs = (commit: string, files: string): unknown =>
  expect.stringMatching(
    `^the clone differs from ${commit.slice(0, 11)} in ${files}, and git does not show it\\. .*nights-setup\\.ts`,
  );
const LINES = [
  `base: ${BASE}`,
  "fork-main: START",
  `target: ${TARGET}`,
  "role: upgrader",
  `run: ${RUN}`,
];
export const linesOf = (...more: string[]) => [
  ...LINES.map((line) => line.replace("START", commits.start)),
  ...more,
];
/** A night whose every step before `land` passed, its claim taken. */
export const passed = (change: Record<string, unknown> = {}) => {
  const one = nightOf({
    commit: commits.commit,
    gated: commits.commit,
    reviewed: commits.commit,
    merged: commits.merged,
    built: { commit: commits.commit, version: BUILD, sha256: "" },
    tried: BUILD,
    ...change,
  });
  expect(one.step("claim")["state"]).toBe("running");
  return one;
};
export const HEAD = "refs/heads/fork/main";
/** GitHub's run of the fork's tests, with nothing wrong. */
export const GREEN = [{ name: "Server 1", files: { "a.test.ts": { adds: "passed" } } }];
/** What `verify` prints last. */
export const said = (accepted: ReadonlyArray<string> = [], broken: ReadonlyArray<string> = []) =>
  [
    `\n${SAYS.sorted}`,
    `- 0 new failures: each failed at HEAD twice and passes at ${TARGET}, or is not there.`,
    `- 2 of upstream's own: each fails at HEAD and at ${TARGET}.${todo(["root: a.test.ts: no"])}`,
    "- 0 unsteady: each failed once and passed alone.",
    `\n${SAYS.accepted}: ${accepted.length === 0 ? "nothing" : `say why${todo(accepted)}`}`,
    "\n== Still owed by a person (FORK.md)\n- Read what the merge left to read.",
    ...(broken.length === 0
      ? []
      : [`\nverify FAILED:\n${broken.map((line) => `- [ ] ${line}`).join("\n")}`]),
  ].join("\n");
