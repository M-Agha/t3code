// Fork-only (FORK.md, "The daily upgrade workflow"). A T3 workflow, not a script: install.sh copies
// this file into ~/.t3/workflows, and the server runs it once Settings → Labs → Workflows is on.
//
// Each morning it looks for an upstream Nightly newer than the one the fork sits on, asks the
// owner whether to upgrade, and on yes runs `/t3code-fork upgrade <tag>` (agent-skills'
// t3code-fork skill) through push and build in the checkout, two read-only reviews (MAIN-85),
// one fix round, and then asks before launching scripts/fork/auto-install.sh. With no newer
// Nightly it offers fork/main's build when the installed Tundra app is older (an install that was
// launched and failed), and a fork/main on another base than the checkout's that this clone never
// built (upgraded on the other machine), unless the owner answered Not now to that build.
//
// That is the upgrader role. An installer builds fork/main, and offers the upgrade itself only
// once an earlier day's run saw fork/main behind; a claim on origin (`CLAIM_REF`) lets one machine
// upgrade at a time. The roles, and why there are two, are FORK.md's "Roles".
//
// The server loads this with type stripping and does not type-check it; evals' typecheck does, and
// upstream-upgrade.test.ts beside it drives it in the real engine. Rule 3 of the workflow skill
// holds: once a run is unfinished, a changed body is a new `version` (the note at `version:` below).
//
// T3_FORK_CHECKOUT (the fork checkout, ~/repos/t3code by default), T3_FORK_APPLICATIONS_DIR
// (install.sh's), T3_FORK_ROLE_FILE, T3_FORK_SKILL, T3_FORK_FETCH_TIMEOUT_MS,
// T3_FORK_UPSTREAM_RETRY_AFTER_MS and T3_FORK_ANSWER_WITHIN_MS are for that test and a live check;
// it sets the server's own T3CODE_HOME too, for the projects it reads (`projectAt`).
//
// A workflow file may not import effect (the workflow skill, rule 4), so Node is its only way to
// run a process or read the environment and the disk.
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/process-env-in-effect, effecttsgo/global-error-in-effect-catch, effecttsgo/global-error-in-effect-failure -- Node is its only way to run a process or read the environment and the disk (above).
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

const { workflow, step, agent, ask, sleep, skip, stop, title, runs, store, daily } = T3;

const NAME = "upstream-upgrade";
const NIGHTLY = "v*-nightly.*";
const MIGRATIONS = "apps/server/src/persistence/Migrations/";
// The run that owns the checkout, while it is unfinished: set by `claim` once `approve` is answered
// Upgrade. One stored owner, set in a transaction, so of two runs answered Upgrade one goes on,
// whichever was answered first.
const OWNER = store.entry(`${NAME}/checkout`, Schema.String);
// The build declined (`decline`: a Not now to its install, a blockers question answered Stop or not
// answered, or fork/main unreadable after the fix round with blockers left): never offered again. A
// store from before DECLINED_COMMIT holds it alone.
const DECLINED = store.entry(`${NAME}/declined-build`, Schema.String);
// The fork/main commit declined: with its build (`decline`), alone when blockers are left with no
// build (`declineCommit`, fork/main unreadable after the fix round included), or an installer's Not
// now to building it. Neither role offers a build of it again.
const DECLINED_COMMIT = store.entry(`${NAME}/declined-commit`, Schema.String);
// The installer's: the base origin's fork/main was first seen behind the newest Nightly on, and the
// local day of that run. The upgrade is offered once that day is past (FORK.md, "Roles").
const BEHIND_SINCE = store.entry(
  `${NAME}/behind-since`,
  Schema.Struct({ base: Schema.String, day: Schema.String }),
);
// The claim between machines, on origin: the store above is each machine's own. One ref, moved only
// by a leased push, so of two machines claiming at once one wins.
const CLAIM_REF = "refs/fork/upgrade-claim";
// A claim this old may be taken over, only through the owner's question (a run can wait 23 hours on
// each, so age cannot tell crashed from waiting). Claims come after an 08:00 question: 20 hours lets
// the other machine's next 08:00 run ask about one made before noon.
const CLAIM_LIVE_MS = 20 * 60 * 60 * 1000;
// How long a build that the nights could not prove is held back on the other Mac (claim.ts).
const UNPROVEN_MS = 7 * 24 * 60 * 60 * 1000;
const Role = Schema.Literals(["upgrader", "installer"]);
type Role = typeof Role.Type;
// install.sh's record of this machine's role (FORK.md, "Roles"). The server loads only .ts files
// from this folder.
const roleFile = () =>
  process.env.T3_FORK_ROLE_FILE ??
  NodePath.join(NodeOS.homedir(), ".t3", "workflows", `${NAME}.role`);
// The t3code-fork skill, where Claude Code finds it on every machine (a link into its repo).
const skillFile = () =>
  process.env.T3_FORK_SKILL ??
  NodePath.join(NodeOS.homedir(), ".claude", "skills", "t3code-fork", "SKILL.md");
// The newest Opus, by its alias in the server's model catalog: a pinned id went stale when the next
// Opus came out (MAIN-277, which asks for Opus only: Fable stays pinned). MAIN-85 asks for Opus
// reviews, and the upgrade is the same model.
const OPUS = {
  instanceId: "claudeAgent",
  model: "opus",
  options: [{ id: "effort", value: "high" }],
};
const FABLE = { ...OPUS, model: "claude-fable-5-2" };
// MAIN-85's two reviews, by role: Sol has no credits on the work Mac (Q547), so Fable checks
// correctness there.
const REVIEWERS = {
  upgrader: { correctness: OPUS, simplicity: OPUS, names: "two Opus" },
  installer: { correctness: FABLE, simplicity: OPUS, names: "Fable and Opus" },
};
// A test's milliseconds from the environment, or `fallback` unless it is a positive finite number:
// "" reads as 0 (every question timed out at once), a non-number as NaN and "Infinity" as no
// deadline. Gap: no test pins the Infinity case; nothing a test can read shows a wait's deadline.
const msFromEnv = (name: string, fallback: number) => {
  const ms = Number(process.env[name]);
  return Number.isFinite(ms) && ms > 0 ? ms : fallback;
};
// How each machine is named to the owner, by its role (FORK.md, "Roles").
const macOf = (role: string) => (role === "installer" ? "work Mac" : "personal Mac");
// How long a question after the claim waits. The stored owner already makes the next morning's run
// skip, so this only ends a run nobody answers.
const answerWithin = () => Duration.millis(msFromEnv("T3_FORK_ANSWER_WITHIN_MS", 23 * 60 * 60_000));
// A question before the claim ends this long after the run was due: an hour before the next
// morning's run, however late the upstream fetch's tries let it be asked, so that run never finds
// the same question still open.
const ASK_BEFORE_NEXT_RUN_MS = 23 * 60 * 60 * 1000;
// Questions the upgrade agent may put to the owner before the run gives up on it.
const OWNER_ROUNDS = 5;
// A fetch over ssh that stops answering is cut off, so the run waits and tries again instead of
// holding the checkout (and, while its step runs, every install: auto-install.sh's idle check).
const FETCH_ENV = {
  GIT_SSH_COMMAND:
    "ssh -o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4",
};
// The 08:00 run can start in a dark wake (v1's only run, 2026-11-24, stopped on a fetch that hung),
// so a failed fetch sleeps an hour and tries again, through a morning of sleep. Not step.try's
// `retry:`: its wait is in memory with the step `running`, which auto-install.sh counts as busy,
// and a restart starts it over. A `sleep` holds no step running.
const UPSTREAM_TRIES = 8;
const upstreamRetryAfter = () =>
  Duration.millis(msFromEnv("T3_FORK_UPSTREAM_RETRY_AFTER_MS", 60 * 60_000));
// build.sh's version: the upstream tag's with "nightly" swapped for "fork", plus a build number.
const FORK_VERSION = /^(\d+)\.(\d+)\.(\d+)-fork\.(\d+)\.(\d+)\.(\d+)$/;

// How long a process group asked to end (SIGTERM) has before it is killed (SIGKILL).
const KILL_AFTER_MS = 5_000;
// The lines of stderr a failure quotes.
const STDERR_LINES = 20;

// `command`'s stdout, run in a process group of its own (spawn's `detached`; execFile ignores it).
// A timeout or interrupt SIGTERMs the whole group (build.sh's builds, git's ssh), and SIGKILLs it
// KILL_AFTER_MS later if still there: `close` is no sign, as what ignores SIGTERM may have left our
// pipes. Ceiling: a group id reused within those seconds is killed too (unlikely; inferred).
const exec = (
  command: string,
  args: ReadonlyArray<string>,
  options: {
    readonly cwd: string;
    readonly timeoutMs?: number;
    readonly env?: Readonly<Record<string, string>>;
  },
) => {
  const timeout = options.timeoutMs ?? 60_000;
  const failed = (why: string) => new Error(`${command} ${args.join(" ")}: ${why}`);
  return Effect.tryPromise({
    try: (abort) =>
      new Promise<string>((resolve, reject) => {
        const child = NodeChildProcess.spawn(command, [...args], {
          cwd: options.cwd,
          env: { ...process.env, ...options.env },
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        });
        let stdout = "";
        // Its last STDERR_LINES lines only: execFile's 16 MiB cap went with execFile, and a build's
        // stderr has no other bound. Ceiling: one line that never ends is kept whole.
        let stderr = "";
        child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
          stdout += chunk;
        });
        child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
          stderr = (stderr + chunk).split("\n").slice(-STDERR_LINES).join("\n");
        });
        abort.addEventListener("abort", () => {
          const group = child.pid;
          if (group === undefined) return;
          const signal = (name: NodeJS.Signals) => {
            try {
              process.kill(-group, name);
            } catch {
              // The group is already gone.
            }
          };
          signal("SIGTERM");
          // oxlint-disable-next-line effecttsgo/global-timers -- the fiber is interrupted by now; this outlives it.
          setTimeout(() => signal("SIGKILL"), KILL_AFTER_MS);
        });
        child.on("error", reject);
        child.on("close", (code, signal) =>
          code === 0
            ? resolve(stdout.trim())
            : reject(new Error(`exited ${code ?? signal}: ${stderr.trim()}`)),
        );
      }),
    catch: (error) => failed(error instanceof Error ? error.message : String(error)),
  }).pipe(
    Effect.timeoutOrElse({
      duration: Duration.millis(timeout),
      orElse: () => Effect.fail(failed(`no answer within ${timeout / 1000}s`)),
    }),
  );
};
// Each network git command's limit, pushes too: a normal fetch took 3m09s on 2026-12-24, after two
// minutes had cut off all 8 tries, and a step of three stays under the hour auto-install.sh waits.
// A dead ssh ends sooner (FETCH_ENV). Gap: no test pins the length; one that did would take minutes.
const FETCH_TIMEOUT_MS = 10 * 60_000;
const network = (checkout: string, ...args: ReadonlyArray<string>) =>
  exec("git", args, {
    cwd: checkout,
    timeoutMs: msFromEnv("T3_FORK_FETCH_TIMEOUT_MS", FETCH_TIMEOUT_MS),
    env: FETCH_ENV,
  });
const gitFetch = (checkout: string, ...args: ReadonlyArray<string>) =>
  network(checkout, "fetch", "--quiet", ...args);

// Whether a failed read found nothing there, rather than something it could not read.
const isMissing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";
// The file's text, or "" without one; a file it cannot read fails.
const readOrEmpty = (path: string) =>
  Effect.tryPromise({
    try: () =>
      NodeFSP.readFile(path, "utf8").catch((error) =>
        isMissing(error) ? "" : Promise.reject(error),
      ),
    catch: (error) => new Error(`could not read ${path}: ${String(error)}`),
  });
// build.sh's record of each build in the checkout's clone, `<version> <commit>` a line (build.sh
// says why it is there), as [version, commit] pairs.
const forkBuilds = (checkout: string) =>
  Effect.flatMap(
    exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: checkout }),
    (dir) =>
      Effect.map(readOrEmpty(NodePath.join(dir, "fork-builds")), (text) =>
        text.split("\n").map((line) => line.split(" ")),
      ),
  );

// origin's fork/main as it is now, after a fetch: what the agents pushed, whatever they report.
const originForkMain = (checkout: string) =>
  Effect.andThen(
    gitFetch(checkout, "origin", "fork/main"),
    exec("git", ["rev-parse", "origin/fork/main"], { cwd: checkout }),
  );

// Whether T3 has a project at `checkout`, which `agent`'s `project` needs: the server's table read as
// ProjectStore.ts's findActiveByWorkspaceRoot reads it, on findCheckout's resolved path (the API has
// no lookup).
// Ceiling: the home is T3CODE_HOME or ~/.t3; a server on --base-dir or a dev URL keeps another.
const projectAt = Effect.fn("projectAt")(function* (checkout: string) {
  const found = yield* Effect.try({
    try: () => {
      const db = new NodeSqlite.DatabaseSync(t3File("userdata", "statev2.sqlite"), {
        readOnly: true,
        timeout: 5_000,
      });
      try {
        return db
          .prepare(
            "SELECT 1 FROM projection_projects WHERE workspace_root = ? AND deleted_at IS NULL",
          )
          .get(checkout);
      } finally {
        db.close();
      }
    },
    catch: (error) => new Error(`could not read T3's projects: ${String(error)}`),
  });
  if (found === undefined) {
    return yield* Effect.fail(
      new Error(
        `no T3 project is registered at ${checkout}: add it in T3 Code, or \`t3 project add ${checkout}\``,
      ),
    );
  }
  return null;
});

// The highest numbered migration at `ref`: upstream's own head, as FORK.md's step 1 reads it.
const migrationHead = (checkout: string, ref: string) =>
  Effect.map(exec("git", ["ls-tree", "--name-only", ref, MIGRATIONS], { cwd: checkout }), (out) =>
    Math.max(
      0,
      ...out.split("\n").flatMap((path) => {
        const id = /\/(\d+)_[^/]*$/.exec(path)?.[1];
        return id === undefined ? [] : [Number(id)];
      }),
    ),
  );

/** Whether fork version `a` is older than `b`; false when either is not one. */
const olderThan = (a: string, b: string) => {
  const [x, y] = [FORK_VERSION.exec(a), FORK_VERSION.exec(b)];
  if (x === null || y === null) return false;
  for (let at = 1; at < x.length; at++) {
    if (Number(x[at]) !== Number(y[at])) return Number(x[at]) < Number(y[at]);
  }
  return false;
};

const t3File = (...path: ReadonlyArray<string>) =>
  NodePath.join(process.env.T3CODE_HOME ?? NodePath.join(NodeOS.homedir(), ".t3"), ...path);
const t3Text = (...path: ReadonlyArray<string>) =>
  Effect.tryPromise({
    try: () => NodeFSP.readFile(t3File(...path), "utf8"),
    catch: (error) => new Error(`could not read ${t3File(...path)}: ${String(error)}`),
  });
// Whether this Mac runs upstream's own app with the fork's screens (FORK.md, "The official app"):
// scripts/fork/official.sh writes the file. Then the version installed is the background service's,
// a build is its runtime archive, and both scripts take --official.
const official = t3Text("workflows", "desktop-app.mode").pipe(
  Effect.map((mode) => mode.trim() === "official"),
  Effect.orElseSucceed(() => false),
);
const officialFlag = Effect.map(official, (on) => (on ? ["--official"] : []));

// How the owner reads the app in a question, and why its last install failed (auto-install.sh's
// result.json, official app only), or null. RUNNING was killed unless its `pid` runs and began when it
// says: after a restart another process may have the number.
const DesktopApp = Schema.Struct({
  official: Schema.Boolean,
  failed: Schema.NullOr(Schema.String),
});
type DesktopApp = typeof DesktopApp.Type;
const nameOf = (app: DesktopApp) => (app.official ? "T3" : "Tundra");
const InstallResult = Schema.fromJsonString(
  Schema.Struct({
    outcome: Schema.String,
    reason: Schema.String,
    to: Schema.String,
    pid: Schema.Number,
    began: Schema.String,
  }),
);
const desktopApp = Effect.gen(function* () {
  if (!(yield* official)) return { official: false, failed: null };
  const last = yield* t3Text("fork-install", "result.json").pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(InstallResult)),
    Effect.orElseSucceed(() => null),
  );
  // As install-common.sh's `began` reads it; ps fails for a pid that is gone.
  const runs =
    last?.outcome === "RUNNING" &&
    (yield* exec("ps", ["-o", "lstart=", "-p", String(last.pid)], {
      cwd: NodeOS.homedir(),
      env: { LC_ALL: "C", TZ: "UTC" },
    }).pipe(
      Effect.map((began) => began.trim().replaceAll(/ +/g, " ") === last.began),
      Effect.orElseSucceed(() => false),
    ));
  const failed =
    last === null || last.outcome === "SUCCESS" || runs
      ? null
      : `The last install, of ${last.to}, ${last.outcome === "RUNNING" ? "was killed" : `failed: ${last.reason}`}.`;
  return { official: true, failed };
});

// The installed Tundra app's version (official: the service's), or null without one.
const installedVersion = Effect.flatMap(official, (on) =>
  on ? serviceVersion : tundraVersion,
).pipe(Effect.orElseSucceed(() => null));
const serviceVersion = t3Text("runtime", "service-state.json").pipe(
  Effect.flatMap(
    Schema.decodeUnknownEffect(
      Schema.fromJsonString(Schema.Struct({ activeVersion: Schema.String })),
    ),
  ),
  Effect.map((state) => state.activeVersion),
);
const tundraVersion = Effect.suspend(() =>
  exec(
    "/usr/libexec/PlistBuddy",
    [
      "-c",
      "Print CFBundleShortVersionString",
      NodePath.join(
        process.env.T3_FORK_APPLICATIONS_DIR ?? "/Applications",
        "Tundra.app",
        "Contents",
        "Info.plist",
      ),
    ],
    { cwd: NodeOS.homedir() },
  ),
);

// The newest zip in release/, by mtime as install.sh's `ls -t` picks one, or null without one; a
// release/ it cannot read fails. The install is handed this version (launchInstall), so a tie that
// `ls -t` breaks otherwise never installs another build than the one asked about. A zip gone before
// its stat is skipped: build.sh moves the old ones to the trash as it starts.
const releaseVersion = Effect.fn("releaseVersion")(function* (checkout: string) {
  const build = (yield* official) ? /^t3-(.+)-darwin-arm64\.tar\.gz$/ : /^Tundra-(.+)-arm64\.zip$/;
  return yield* Effect.tryPromise({
    try: async () => {
      const release = NodePath.join(checkout, "release");
      const names = await NodeFSP.readdir(release).catch((error) =>
        isMissing(error) ? [] : Promise.reject(error),
      );
      const builds: Array<{ readonly version: string; readonly at: number }> = [];
      for (const name of names) {
        const version = build.exec(name)?.[1];
        if (version === undefined) continue;
        const stats = await NodeFSP.stat(NodePath.join(release, name)).catch((error) =>
          isMissing(error) ? null : Promise.reject(error),
        );
        if (stats === null) continue;
        builds.push({ version, at: stats.mtimeMs });
      }
      return builds.toSorted((a, b) => b.at - a.at)[0]?.version ?? null;
    },
    catch: (error) => new Error(`could not read ${checkout}/release: ${String(error)}`),
  });
});

// release/'s newest build when build.sh recorded it as a build of `sha`, else null (and the pick, for
// a message). A git or read error fails, so it is never taken for "no build".
const recordedBuild = Effect.fn("recordedBuild")(function* (checkout: string, sha: string) {
  const pick = yield* releaseVersion(checkout);
  // Checked here for buildCheckout's reason: a bad `returns` value pauses the run.
  const build =
    pick !== null &&
    FORK_VERSION.test(pick) &&
    (yield* forkBuilds(checkout)).some(([version, commit]) => version === pick && commit === sha)
      ? pick
      : null;
  return { pick, build };
});

// recordedBuild's build, or a stop naming the way to one (FORK.md, "The build an upgrade installs"):
// never the agents' account (run d3941d57), a sibling worktree's build, nor another commit's.
// `install`: whether the stop may name auto-install.sh as a next step (no blockers are left).
const builtFrom = Effect.fn("builtFrom")(function* (
  checkout: string,
  sha: string,
  install: boolean,
) {
  const { pick, build } = yield* recordedBuild(checkout, sha);
  if (build !== null) return build;
  const flag = (yield* official) ? " --official" : "";
  return yield* Effect.fail(
    new Error(
      `release/'s newest build (${pick ?? "none"}) is no fork build of ${sha} that build.sh recorded: build.sh builds ${checkout}'s HEAD, which must be ${sha} (on a clean tree, once any local commits are pushed or moved, git -C ${checkout} switch -C fork/main ${sha}), then run scripts/fork/build.sh${flag}${install ? `, then scripts/fork/auto-install.sh${flag}` : ""}`,
    ),
  );
});

const BuildVersion = Schema.String.check(Schema.isPattern(FORK_VERSION));
// What `CLAIM_REF` says: a commit of the empty tree whose message holds the fields below, one
// `name: value` a line. A field it lacks is "", so a ref that is no claim is moot and overwritten.
const Claim = Schema.Struct({
  sha: Schema.String,
  /** The Nightly fork/main sat on when it was claimed. */
  base: Schema.String,
  target: Schema.String,
  /** The claiming machine's role. */
  role: Schema.String,
  run: Schema.String,
  /** Its committer date, in milliseconds. */
  at: Schema.Number,
  /** What a night pushed to fork/main and that Mac does not run yet: the commit, and when in seconds. */
  unproven: Schema.String,
});
const Upstream = Schema.Struct({
  checkout: Schema.String,
  /** The Nightly the fork sits on. */
  base: Schema.String,
  /** origin's fork/main. */
  forkMain: Schema.String,
  /**
   * With no target: `forkMain` sits on another base than the checkout's head and this clone never
   * built it, as once fork/main was upgraded on the other machine.
   */
  upgradedElsewhere: Schema.Boolean,
  /** origin's claim, as the fetch found it. */
  claim: Schema.NullOr(Claim),
  /** The newest Nightly, when it is newer than `base`. */
  target: Schema.NullOr(Schema.String),
  commits: Schema.Number,
  /** The migrations the target adds, when it adds any. */
  migrations: Schema.NullOr(Schema.Struct({ from: Schema.Number, to: Schema.Number })),
  /**
   * With no target: fork/main's build in release/, when the installed Tundra app is older (a
   * launched install that failed).
   */
  uninstalled: Schema.NullOr(Schema.Struct({ build: BuildVersion, installed: Schema.String })),
});
type Upstream = typeof Upstream.Type;

// The checkout, once git finds it: a local failure, so the run stops at once rather than retry.
const findCheckout = Effect.suspend(() => {
  // Resolved once here, so every step, the project lookup and the agents get the same absolute path.
  const checkout = NodePath.resolve(
    process.env.T3_FORK_CHECKOUT ?? NodePath.join(NodeOS.homedir(), "repos", "t3code"),
  );
  return Effect.as(exec("git", ["rev-parse", "--git-dir"], { cwd: checkout }), checkout);
});
// origin's claim into the checkout's copy of `CLAIM_REF`, pruned when origin has none, so a stale
// copy is never read. A glob, as an exact refspec fails (exit 128) when origin has no claim.
const fetchClaim = (checkout: string) => {
  const refs = `${NodePath.posix.dirname(CLAIM_REF)}/*`;
  return gitFetch(checkout, "--prune", "origin", `+${refs}:${refs}`);
};
// The only part that reaches the network, and so the only part tried again. Fetches move only tags
// and remote refs, never the checkout's branches or files.
const fetchUpstream = (checkout: string) =>
  Effect.as(
    Effect.all([
      gitFetch(checkout, "upstream", "--tags"),
      gitFetch(checkout, "origin", "fork/main"),
      fetchClaim(checkout),
    ]),
    null,
  );
// The checkout's copy of the claim, or null without one.
const readClaim = Effect.fn("readClaim")(function* (checkout: string) {
  const out = yield* exec(
    "git",
    [
      "for-each-ref",
      "--format=sha: %(objectname)%0aat: %(committerdate:unix)%0a%(contents)",
      CLAIM_REF,
    ],
    { cwd: checkout },
  );
  if (out === "") return null;
  // The first match: the two lines the format puts first, then the message's.
  const field = (name: string) => new RegExp(`^${name}: (.*)$`, "m").exec(out)?.[1] ?? "";
  return {
    sha: field("sha"),
    base: field("base"),
    target: field("target"),
    role: field("role"),
    run: field("run"),
    at: Number(field("at")) * 1000,
    unproven: field("unproven"),
  } satisfies typeof Claim.Type;
});

// The Nightly origin's fork/main sits on.
const forkBase = (checkout: string, ref = "origin/fork/main") =>
  exec("git", ["describe", "--tags", "--abbrev=0", "--match", NIGHTLY, ref], { cwd: checkout });

// Whether commit `older` is in `newer`'s history (git exits 1 when it is not).
const contains = (checkout: string, newer: string, older: string) =>
  exec("git", ["merge-base", "--is-ancestor", older, newer], { cwd: checkout }).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

// Local and read-only: what the fetches brought.
const readUpstream = Effect.fn("readUpstream")(function* (checkout: string) {
  const git = (...args: ReadonlyArray<string>) => exec("git", args, { cwd: checkout });
  const base = yield* forkBase(checkout);
  const forkMain = yield* git("rev-parse", "origin/fork/main");
  const claim = yield* readClaim(checkout);
  const newest = (yield* git("tag", "-l", NIGHTLY, "--sort=-version:refname")).split("\n")[0];
  if (newest === undefined || newest === "" || newest === base) {
    // Only build.sh's own build of fork/main: a build of another commit on the same Nightly is not.
    const { build } = yield* recordedBuild(checkout, forkMain);
    const installed = yield* installedVersion;
    const declined = Option.getOrNull(yield* DECLINED.get);
    // A declined commit's build too: one made by hand after a decline would not name its blockers.
    const declinedCommit = Option.getOrNull(yield* DECLINED_COMMIT.get);
    const uninstalled =
      build !== null &&
      installed !== null &&
      olderThan(installed, build) &&
      declined !== build &&
      declinedCommit !== forkMain
        ? { build, installed }
        : null;
    // The same base is fork/main pushed from a worktree while the checkout lags, as v4 skipped.
    const upgradedElsewhere =
      (yield* forkBase(checkout, "HEAD")) !== base &&
      !(yield* forkBuilds(checkout)).some(([, commit]) => commit === forkMain);
    return {
      checkout,
      base,
      forkMain,
      upgradedElsewhere,
      claim,
      target: null,
      commits: 0,
      migrations: null,
      uninstalled,
    } satisfies Upstream;
  }
  const commits = Number(yield* git("rev-list", "--count", `${base}..${newest}`));
  const from = (yield* migrationHead(checkout, base)) + 1;
  const to = yield* migrationHead(checkout, newest);
  return {
    checkout,
    base,
    forkMain,
    upgradedElsewhere: false,
    claim,
    target: newest,
    commits,
    migrations: to >= from ? { from, to } : null,
    uninstalled: null,
  } satisfies Upstream;
});

// The recorded role. None, or anything else, stops the run: a guess is wrong on one of the machines,
// and a wrong upgrader races the other to push fork/main.
const readRole = Effect.tryPromise({
  try: () => NodeFSP.readFile(roleFile(), "utf8"),
  catch: (error) =>
    new Error(
      error instanceof Error && "code" in error && error.code === "ENOENT"
        ? `none is recorded in ${roleFile()}: install with --role upgrader (the one machine that upgrades) or --role installer (every other), e.g. scripts/fork/auto-install.sh --role installer`
        : String(error),
    ),
}).pipe(
  Effect.map((text) => text.trim()),
  Effect.filterOrFail(
    Schema.is(Role),
    (text) => new Error(`${roleFile()} holds "${text}", not upgrader or installer`),
  ),
);

const ForkMain = Schema.Struct({
  checkout: Schema.String,
  /** origin/fork/main's commit, which a Build builds. */
  sha: Schema.String,
  /** The Nightly it sits on. */
  base: Schema.String,
  /** The Tundra app's version, or null without one. */
  installed: Schema.NullOr(Schema.String),
  /** The commit that version was built from (build.sh's record), or null when none is recorded. */
  installedCommit: Schema.NullOr(Schema.String),
  /** Whether `sha` was declined (DECLINED_COMMIT). */
  declined: Schema.Boolean,
  /** Whether the checkout's fork/main has local commits on top of `sha`, which a build refuses. */
  ahead: Schema.Boolean,
  /** Whether it holds what a night of the other Mac's pushed this week and has not run yet. */
  unproven: Schema.Boolean,
});
type ForkMain = typeof ForkMain.Type;

// Local and read-only: fork/main as the fetches left it, and what the Tundra app was built from. The
// app's own version is the key into build.sh's record, so an install by hand or a release/ build.sh
// cleared still answers.
const readForkMain = Effect.fn("readForkMain")(function* (checkout: string) {
  const sha = yield* exec("git", ["rev-parse", "origin/fork/main"], { cwd: checkout });
  const base = yield* forkBase(checkout);
  const installed = yield* installedVersion;
  const builds = yield* forkBuilds(checkout);
  const installedCommit =
    installed === null
      ? null
      : (builds.findLast(([version]) => version === installed)?.[1] ?? null);
  const declined = Option.getOrNull(yield* DECLINED_COMMIT.get) === sha;
  const head = yield* exec("git", ["rev-parse", "HEAD"], { cwd: checkout });
  const ahead = head !== sha && (yield* contains(checkout, "HEAD", sha));
  const [commit = "", at] = (yield* readClaim(checkout))?.unproven.split(" ") ?? [];
  const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
  const unproven =
    now - Number(at) * 1000 < UNPROVEN_MS && (yield* contains(checkout, sha, commit));
  return {
    checkout,
    sha,
    base,
    installed,
    installedCommit,
    declined,
    ahead,
    unproven,
  } satisfies ForkMain;
});

// The checkout, on a clean fork/main, moved to `sha` without a checkout of anything else: a reset,
// which a fast-forward is one case of (the usual one, since upgrades merge). A head that holds
// `sha` already stays, local commits and all; a reset never drops a commit origin's fork/main never
// held, and anything else stops the run rather than lose work. Its head afterwards.
const moveCheckout = Effect.fn("moveCheckout")(function* (checkout: string, sha: string) {
  const git = (...args: ReadonlyArray<string>) => exec("git", args, { cwd: checkout });
  const branch = yield* git("symbolic-ref", "--quiet", "--short", "HEAD").pipe(
    Effect.orElseSucceed(() => "(detached HEAD)"),
  );
  if (branch !== "fork/main") {
    return yield* Effect.fail(new Error(`${checkout} is on ${branch}, not fork/main`));
  }
  const dirty = yield* git("status", "--porcelain");
  if (dirty !== "") {
    return yield* Effect.fail(
      new Error(`${checkout} has changes: ${dirty.split("\n").slice(0, 5).join("; ")}`),
    );
  }
  // Commits on top of origin's fork/main stay below the merge upstream-sync.ts makes.
  if (yield* contains(checkout, "HEAD", sha)) return yield* git("rev-parse", "HEAD");
  // What origin's fork/main held, per its reflog (old and new values; zeros: none). Without one
  // (reftable, or entries gc expired, after 30 days for commits it no longer holds) only `sha`
  // counts, so a head origin held but no longer contains is refused too.
  const reflog = yield* readOrEmpty(
    yield* git(
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "logs/refs/remotes/origin/fork/main",
    ),
  );
  const held = reflog
    .split("\n")
    .flatMap((line) => line.split(" ").slice(0, 2))
    .filter((commit) => /^[0-9a-f]+$/.test(commit) && !/^0+$/.test(commit));
  const unheld = (yield* git("rev-list", "--reverse", "HEAD", "--not", ...new Set(held), sha))
    .split("\n")
    .filter((commit) => commit !== "");
  if (unheld.length > 0) {
    return yield* Effect.fail(
      new Error(
        `${checkout}'s fork/main has ${unheld.length} commit(s) origin never held, the first ${unheld[0]?.slice(0, 10)}: push or move them first, or origin's reflog no longer holds these (expired after 30 days); if they are an old fork/main, \`git -C ${checkout} reset --hard origin/fork/main\` is safe`,
      ),
    );
  }
  yield* git("reset", "--hard", "--quiet", sha);
  return sha;
});

// build.sh in the checkout (its `vp i` included); the version it left in release/.
const buildCheckout = Effect.fn("buildCheckout")(function* (checkout: string) {
  // Two minutes as a rule; once (2026-11-23) it hung after signing, so a cut-off ends the run.
  yield* exec(NodePath.join(checkout, "scripts", "fork", "build.sh"), yield* officialFlag, {
    cwd: checkout,
    timeoutMs: 45 * 60_000,
  });
  const built = yield* releaseVersion(checkout);
  // Checked here, not left to the step's `returns`: a value that fails it pauses the run for a
  // person (workflow.ts, `unstorable`) instead of coming back as failed, and the run stops.
  if (built === null || !FORK_VERSION.test(built)) {
    return yield* Effect.fail(new Error(`build.sh left ${built ?? "no build"} in release/`));
  }
  return built;
});

const Verify = Schema.Struct({
  /** Each failure verify sorted as upstream's own or unsteady, with FORK.md's Known noise entry where one covers it. */
  knownNoise: Schema.Array(Schema.String),
  /** Every failure verify calls new, and whatever else fails it. */
  newFailures: Schema.Array(Schema.String),
});
const NeedsOwner = Schema.Struct({
  outcome: Schema.Literal("needs-owner"),
  /** The question in plain words, with the agent's pick. */
  question: Schema.String,
});
const Built = Schema.Struct({
  outcome: Schema.Literal("built"),
  pushedSha: Schema.String,
  /** The commit that merged the target into fork/main, conflict resolutions and nothing else. */
  mergeSha: Schema.String,
  // Only the reviewers' brief reads it now (the install takes build.sh's record); a value that is not
  // a fork version still pauses the run. For v7: make it optional or drop it.
  buildVersion: BuildVersion,
  verify: Verify,
  /** The upgrade's account, for the reviewers. */
  report: Schema.String,
});
const Finding = Schema.Struct({
  severity: Schema.Literals(["P1", "P2", "P3"]),
  file: Schema.String,
  line: Schema.NullOr(Schema.Number),
  scenario: Schema.String,
  fix: Schema.String,
  verified: Schema.Boolean,
});
type Finding = typeof Finding.Type;
const Review = Schema.Struct({ findings: Schema.Array(Finding) });
const Fixed = Schema.Struct({
  pushedSha: Schema.String,
  verify: Verify,
  answers: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      outcome: Schema.Literals(["fixed", "wrong", "open"]),
      note: Schema.String,
    }),
  ),
});

// "5 upstream commits, migrations 106-110", as the owner reads it in a question.
const scope = ({ commits, migrations }: Upstream) =>
  `${commits} upstream commit${commits === 1 ? "" : "s"}, ${
    migrations === null
      ? "no new migrations"
      : migrations.from === migrations.to
        ? `migration ${migrations.from}`
        : `migrations ${migrations.from}-${migrations.to}`
  }`;
const upgradeQuestion = (upstream: Upstream, target: string) =>
  `Upgrade the fork from ${upstream.base} to ${target}? (${scope(upstream)})`;

const noReview = (role: Role) =>
  `The workflow runs MAIN-85's ${REVIEWERS[role].names} reviews after your push; start no review yourself.`;
const BUILD =
  'Where ~/.t3/workflows/desktop-app.mode says official, every scripts/fork/build.sh takes --official (FORK.md, "The official app").';
const WHEN_DONE =
  "You may end a turn while a background task runs; submit your result only when you are done.";

const upgradeBrief = (role: Role, upstream: Upstream, target: string) =>
  [
    `The owner answered Upgrade to "${upgradeQuestion(upstream, target)}". Run /t3code-fork upgrade ${target} steps 1-5 (${skillFile()}) in ${upstream.checkout}.`,
    "",
    "What this workflow adds to the skill:",
    `- The target is fixed at ${target}: do not chase a newer Nightly.`,
    "- STOP BEFORE step 6, Install: the workflow asks the owner and installs. Hand over no install steps.",
    "- verify must exit 0: it passes over upstream's own failures and unsteady ones by itself, and every new failure is fixed before the push, in a commit after the merge. It fails on whatever the merge lost, too: put it back, or name what is meant to go with --dropped, each with its reason in your report.",
    `- ${noReview(role)}`,
    `- ${BUILD}`,
    `- ${WHEN_DONE}`,
    "",
    "Your result (t3_submit_output):",
    "- Done: outcome \"built\", the pushed fork/main's full SHA, the merge commit's SHA, the build version, verify's failures split into upstream's own or unsteady (each with FORK.md's Known noise entry where one covers it) and new ones, and `report`: what plan listed and how each item was settled, each conflict and how it was resolved (FORK.md seams file by file), verify's sorted lists quoted, what --dropped accepted and why, what you read of each file it listed, the live check, and where the plan, verify and build logs are.",
    '- At every point the skill or FORK.md says to ask the owner: outcome "needs-owner" with the question in plain words and your pick. The owner\'s answer comes back in this thread.',
  ].join("\n");

const reviewBrief = (
  focus: "correctness" | "simplicity",
  upstream: Upstream,
  target: string,
  built: typeof Built.Type,
) =>
  [
    `Read-only ${focus === "correctness" ? "CORRECTNESS" : "SIMPLICITY AND THE OWNER'S RULES"} review of an upstream merge (a second reviewer covers ${focus === "correctness" ? "simplicity and the owner's rules" : "correctness"}).`,
    "",
    `Under review: the merge of upstream ${target} into the owner's T3 Code fork (M-Agha/t3code, checkout ${upstream.checkout}), which was on ${upstream.base} (${scope(upstream)}). fork/main = ${built.pushedSha}, pushed; the merge is ${built.mergeSha}, and the old head its first parent. Built as ${built.buildVersion}, not yet installed: the install waits on this review.`,
    "Read only: do not switch branches, fetch, push or change files; start no app; ~/.t3 read-only (sqlite3 -readonly). Run focused tests with `cd <checkout> && env -u T3CODE_PORT -u T3CODE_HOST mise exec node@<engines.node> -- node_modules/.bin/vp test run <paths>`.",
    `How each conflict was resolved: \`git -C ${upstream.checkout} show --remerge-diff ${built.mergeSha}\`. The fixes after it: \`git -C ${upstream.checkout} log -p ${built.mergeSha}..${built.pushedSha}\`. What changed in one file's fork patch, conflict or not: \`git diff ${upstream.base} ${built.mergeSha}^1 -- <file>\` against \`git diff ${target} ${built.pushedSha} -- <file>\`. Runbook and the owner's rulings: FORK.md at ${built.pushedSha}.`,
    "",
    "The upgrade agent's account:",
    built.report,
    "",
    `Verify: upstream's own or unsteady ${JSON.stringify(built.verify.knownNoise)}; new failures ${JSON.stringify(built.verify.newFailures)}.`,
    "",
    focus === "correctness"
      ? "Look hardest at: each conflict resolution (lost or misplaced entries in lists that grew on both sides), every file mergiraf merged alone (the account names them), every fix made after the merge (right, complete, tested), the migrations the target adds against the fork's reads and scripts/fork/auto-install.sh's SQL, and upstream changes to the seams FORK.md lists."
      : `The owner's rules: ${NodePath.join(NodeOS.homedir(), ".claude", "rules", "minimal.md")} and engineering-standards.md beside it. Look for: resolutions that grew a seam more than needed, duplicated code from keep-both merges, FORK.md accuracy (base line, seams by full path, Known noise tags), and a merge commit that holds conflict resolutions only, each fix in a commit of its own after it.`,
    "",
    WHEN_DONE,
    "Your result (t3_submit_output): every finding, most severe first, with severity P1 (blocks the install), P2 or P3, file and line (line null when none applies), a concrete failure scenario, the fix, and whether you verified it or inferred it. No findings is an empty list.",
  ].join("\n");

const fixBrief = (role: Role, findings: ReadonlyArray<{ readonly id: string } & Finding>) =>
  [
    "Two read-only reviews of your upgrade found the following. Fix each finding or answer it with the reason it is wrong.",
    "",
    ...findings.map(
      (finding) =>
        `${finding.id} (${finding.severity}, ${finding.verified ? "verified" : "inferred"}) ${finding.file}${finding.line === null ? "" : `:${finding.line}`}: ${finding.scenario} Fix: ${finding.fix}`,
    ),
    "",
    "Make each fix a commit of its own on fork/main (nothing pushed is amended, rebased or force-pushed), push it to the upgrade's branch and run verify again as the skill's step 4 says, rebuild with scripts/fork/build.sh, and push with the line verify prints, `git push origin <commit>:refs/heads/fork/main`. Stop before Install, as before.",
    noReview(role),
    BUILD,
    WHEN_DONE,
    "",
    'Your result (t3_submit_output): the pushed fork/main\'s full SHA (the same one when nothing changed), verify\'s failures as before, and one answer per finding id: "fixed", "wrong" (the note says why), or "open" (the note says what the owner must decide).',
  ].join("\n");

// The skill's step 6, for the owner once the install is launched.
const AFTER_OFFICIAL_INSTALL = [
  "Use nothing under Check for Updates in the app's menu and no `t3 update`: every fork install brings the app of its own Nightly.",
];
const AFTER_INSTALL = [
  "Update the fallback T3 Code (Nightly) with its in-app updater only after this install, and only to a version no newer than the fork's base (FORK.md rule 3).",
  "Then quit Nightly, and quit and relaunch Tundra: opening Nightly rewrites ~/.t3/bin/t3, and only Tundra's start writes it back.",
  "Run no `t3 service …` or `t3 update` until `head -12 ~/.t3/bin/t3` names Tundra.app.",
  "In Nightly, ignore any update-server banner and never use Update track or Update everything.",
];

// Another unfinished run than `self` that owns the checkout, or null.
const otherOwner = Effect.fn("otherOwner")(function* (self: string) {
  const owner = Option.getOrNull(yield* OWNER.get);
  if (owner === null || owner === self) return null;
  const all = yield* runs({ workflow: NAME });
  return all.some((other) => other.id === owner && other.endedAt === null) ? owner : null;
});
// Two runs can both have asked (a run started by hand beside the morning's): one goes on.
const claim = (self: string) =>
  step(
    "claim",
    { returns: Schema.NullOr(Schema.String) },
    store.transaction(
      Effect.tap(otherOwner(self), (owner) => (owner === null ? OWNER.set(self) : Effect.void)),
    ),
  );

const Held = Schema.Struct({ ...Claim.fields, age: Schema.Number });
type Held = typeof Held.Type;
// The claim another machine holds on fork/main's base, with its age; null when there is none, it is
// moot, or a run here made it, which the store's claim covers. One to this base (its upgrade pushed,
// and its fix round may push again) holds only while live: past that, the upgrade is done.
const heldClaim = (upstream: Upstream) =>
  step(
    "held",
    { returns: Schema.NullOr(Held) },
    Effect.gen(function* () {
      const claim = upstream.claim;
      if (claim === null || (claim.base !== upstream.base && claim.target !== upstream.base)) {
        return null;
      }
      const here = yield* runs({ workflow: NAME });
      if (here.some((run) => run.id === claim.run)) return null;
      const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
      const age = now - claim.at;
      if (claim.base !== upstream.base && age >= CLAIM_LIVE_MS) return null;
      return { ...claim, age };
    }),
  );
const ago = (held: Held) =>
  Duration.format(Duration.minutes(Math.max(1, Math.round(held.age / 60_000))));
const upgrading = (held: Held) =>
  `the ${macOf(held.role)} is upgrading from ${held.base} to ${held.target} (claimed ${ago(held)} ago, run ${held.run})`;
const takesOver = (held: Held, choice: string) =>
  `The ${macOf(held.role)} claimed this upgrade ${ago(held)} ago (run ${held.run}) and fork/main has not moved; ${choice} takes the claim over.`;

// The claim on origin, after the store's: a commit naming this run, pushed with a lease on the
// claim the fetch read (none: the ref must not exist), so of two machines at once one wins.
const claimOrigin = Effect.fn("claimOrigin")(function* (
  self: string,
  role: Role,
  upstream: Upstream,
  target: string,
  forkMain: string,
) {
  const git = (...args: ReadonlyArray<string>) => exec("git", args, { cwd: upstream.checkout });
  const message = [
    "upgrade-claim",
    "",
    `base: ${upstream.base}`,
    `fork-main: ${forkMain}`,
    `target: ${target}`,
    `role: ${role}`,
    `run: ${self}`,
  ].join("\n");
  const commit = yield* step(
    "claim-commit",
    { returns: Schema.String },
    Effect.flatMap(git("hash-object", "-w", "-t", "tree", "/dev/null"), (tree) =>
      git("commit-tree", tree, "-m", message),
    ),
  );
  const expected = upstream.claim?.sha ?? "";
  const pushed = yield* step.try(
    "claim-origin",
    { returns: Schema.NullOr(Claim) },
    network(
      upstream.checkout,
      "push",
      "--porcelain",
      `--force-with-lease=${CLAIM_REF}:${expected}`,
      "origin",
      `${commit}:${CLAIM_REF}`,
    ).pipe(
      Effect.as(null),
      // Refused: ours when the ref names this run (a replay of a push that landed), another's when
      // it moved. Unmoved, the push failed for its own reason (the network, access).
      Effect.catch((pushError) =>
        Effect.gen(function* () {
          yield* fetchClaim(upstream.checkout);
          const now = yield* readClaim(upstream.checkout);
          if (now?.run === self) return null;
          if (now === null || now.sha === expected) return yield* Effect.fail(pushError);
          return now;
        }),
      ),
    ),
  );
  if (pushed.outcome === "failed") {
    return yield* stop(`could not claim the upgrade on origin: ${pushed.reason}`);
  }
  if (pushed.value !== null) {
    return yield* stop(
      `the ${macOf(pushed.value.role)} took the upgrade from ${upstream.base} first (run ${pushed.value.run})`,
    );
  }
});

// What an installer needs to finish an upgrade, checked before it offers one rather than found
// hours in (FORK.md, "Installing").
const canUpgrade = Effect.fn("canUpgrade")(function* (checkout: string) {
  yield* projectAt(checkout);
  // origin's own commit, so "up to date": it still reaches receive-pack, which needs write access.
  yield* network(
    checkout,
    "push",
    "--dry-run",
    "--porcelain",
    "origin",
    "refs/remotes/origin/fork/main:refs/heads/fork/main",
  ).pipe(Effect.mapError((error) => new Error(`no push access to origin: ${error.message}`)));
  const skill = yield* Effect.tryPromise({
    try: () => NodeFSP.readFile(skillFile(), "utf8"),
    catch: () => new Error(`no t3code-fork skill at ${skillFile()}`),
  });
  // One written for the rebase sends the agent after commands that are gone.
  if (!/\bmerge --target\b/.test(skill)) {
    return yield* Effect.fail(
      new Error(
        `the t3code-fork skill at ${skillFile()} does not name \`merge --target\`, so it is older than the fork's tools: update the agent-skills checkout it links to`,
      ),
    );
  }
  // The merge and its fixes are committed as this identity, into a public repository. git var
  // resolves it as a commit would: user.email, author/committer.email and the environment.
  const email = (ident: string) =>
    Effect.map(exec("git", ["var", ident], { cwd: checkout }), (line) =>
      line.replace(/^.*<(.*)>.*$/, "$1"),
    );
  const forkMain = yield* exec("git", ["log", "-1", "--format=%ce", "origin/fork/main"], {
    cwd: checkout,
  });
  for (const mine of [yield* email("GIT_AUTHOR_IDENT"), yield* email("GIT_COMMITTER_IDENT")]) {
    if (mine !== forkMain) {
      return yield* Effect.fail(
        new Error(`the checkout commits as ${mine}, fork/main's commits as ${forkMain}`),
      );
    }
  }
  return null;
});

// A build answered Not now, or left with blockers (a blockers question answered Stop or not answered,
// or fork/main unreadable after the fix round), and its commit: never offered again on this Mac, by
// an installer (installForkMain) or the retry. A newer commit's build is offered. Limit: the store
// is this Mac's, so the other Mac can still offer the commit.
const decline = (build: string, commit: string) =>
  step(
    "declined",
    { returns: Schema.String },
    Effect.as(
      store.transaction(Effect.andThen(DECLINED.set(build), DECLINED_COMMIT.set(commit))),
      build,
    ),
  );
// A commit declined with no build of it: blockers left and no build to ask about.
const declineCommit = (commit: string) =>
  step(
    "declined-commit",
    { returns: Schema.String },
    Effect.as(DECLINED_COMMIT.set(commit), commit),
  );

// Q74 (pending): the install question and the launch, the run's last steps. Without it the run
// ends with the build, and scripts/fork/auto-install.sh installs it by hand.
// `commit`: fork/main's commit `build` is of, declined with it.
const install = Effect.fn("install")(function* (
  checkout: string,
  build: string,
  commit: string,
  within: Parameters<typeof Duration.toMillis>[0],
  app: DesktopApp,
  why?: string,
) {
  const answer = yield* ask("install", {
    title: [
      `Install the fork build ${build} now?`,
      ...(why === undefined ? [] : [why]),
      ...(app.failed === null ? [] : [app.failed]),
      `Every T3 Code app closes and ${nameOf(app)} reopens once no run is active.`,
    ].join(" "),
    choices: ["Install", "Not now"],
    data: { afterInstall: app.official ? AFTER_OFFICIAL_INSTALL : AFTER_INSTALL },
    timeout: within,
  });
  if (Option.isNone(answer) || answer.value.choice !== "Install") {
    // An unanswered question is asked again the next morning; a Not now is not.
    if (Option.isSome(answer)) yield* decline(build, commit);
    return yield* stop(
      `built ${build}, not installed: run scripts/fork/auto-install.sh ${app.official ? "--official " : ""}--version ${build} to install it`,
    );
  }
  return yield* launchInstall(checkout, build);
});

// The installer's run once fork/main is not the commit the Tundra app was built from: asks, then
// moves the checkout to it, builds and launches the install. It never merges, reviews or pushes.
const buildForkMain = Effect.fn("buildForkMain")(function* (
  self: string,
  forkMain: ForkMain,
  within: Parameters<typeof Duration.toMillis>[0],
  app: DesktopApp,
) {
  const short = forkMain.sha.slice(0, 10);
  const question = `Build and install fork/main ${short} (upstream ${forkMain.base})?`;
  yield* title(question);
  const built =
    forkMain.installedCommit === null
      ? "no recorded commit"
      : forkMain.installedCommit.slice(0, 10);
  const build = yield* ask("build", {
    title: [
      question,
      forkMain.installed === null
        ? `${nameOf(app)} is not installed.`
        : `${nameOf(app)} is ${forkMain.installed}, built from ${built}.`,
      ...(app.failed === null ? [] : [app.failed]),
      `Every T3 Code app closes and ${nameOf(app)} reopens once the build is done and no run is active.`,
    ].join(" "),
    choices: ["Build", "Not now"],
    data: {
      ...forkMain,
      afterInstall: app.official ? AFTER_OFFICIAL_INSTALL : AFTER_INSTALL,
    },
    timeout: within,
  });
  if (Option.isNone(build) || build.value.choice !== "Build") {
    // As the upgrader's install question: unanswered is asked again, Not now is not.
    if (Option.isSome(build)) {
      yield* step(
        "declined",
        { returns: Schema.String },
        Effect.as(DECLINED_COMMIT.set(forkMain.sha), forkMain.sha),
      );
    }
    return yield* stop(`fork/main ${short} not built`);
  }
  yield* title(`Building fork/main ${short}`);
  const taken = yield* claim(self);
  if (taken !== null) return yield* stop(`run ${taken} took the checkout first`);
  const moved = yield* step.try(
    "move-checkout",
    { returns: Schema.String },
    moveCheckout(forkMain.checkout, forkMain.sha),
  );
  if (moved.outcome === "failed") return yield* stop(`not built: ${moved.reason}`);
  // Local commits made while the question waited (installForkMain skips ones already there): a
  // build would install them as fork/main's, and be asked about again each morning.
  if (moved.value !== forkMain.sha) {
    return yield* stop(
      `not built: ${forkMain.checkout}'s fork/main has local commits on top of ${short}`,
    );
  }
  const made = yield* step.try(
    "make-build",
    { returns: BuildVersion },
    buildCheckout(forkMain.checkout),
  );
  if (made.outcome === "failed") return yield* stop(`not built: ${made.reason}`);
  return {
    forkMain: forkMain.sha,
    buildVersion: made.value,
    install: yield* launchInstall(forkMain.checkout, made.value),
  };
});

// auto-install.sh waits for this run to end (it counts a workflow run while a step runs), so its
// quit never lands mid-step. A second launch while the first waits is refused by its lock.
const launchInstall = Effect.fn("launchInstall")(function* (checkout: string, build: string) {
  const launched = yield* step.try(
    "launch-install",
    { returns: Schema.String },
    Effect.gen(function* () {
      const installed = yield* installedVersion;
      if (installed === build) return `${installed} is already installed`;
      const release = yield* releaseVersion(checkout);
      if (release !== build) {
        return yield* Effect.fail(
          new Error(`release/ holds ${release ?? "no build"}, not ${build}; nothing launched`),
        );
      }
      // The version asked about: install.sh installs exactly its zip, or nothing.
      const out = yield* exec(
        NodePath.join(checkout, "scripts", "fork", "auto-install.sh"),
        ["--version", build, ...(yield* officialFlag)],
        { cwd: checkout },
      );
      return `launched, not confirmed: ${/Log: (.+)$/m.exec(out)?.[1] ?? out}`;
    }),
  );
  if (launched.outcome === "failed") return yield* stop(`not installed: ${launched.reason}`);
  return launched.value;
});

// origin's fork/main as it is now, not as the morning's read found it, with the checkout moved
// there; its commit. Another base means an upgrade landed since, which this run does not repeat.
const moveToOrigin = Effect.fn("moveToOrigin")(function* (checkout: string, base: string) {
  // The tags too, or a base tagged since the morning's fetch reads as the one before it.
  yield* gitFetch(checkout, "upstream", "--tags");
  yield* gitFetch(checkout, "origin", "fork/main");
  const now = yield* forkBase(checkout);
  if (now !== base) {
    return yield* Effect.fail(
      new Error(`origin's fork/main moved from ${base} to ${now} since this run read it`),
    );
  }
  const sha = yield* exec("git", ["rev-parse", "origin/fork/main"], { cwd: checkout });
  yield* moveCheckout(checkout, sha);
  return sha;
});

// The upgrade, once the owner answered yes: the claims, the checkout moved to origin's fork/main (the
// other machine may have pushed since the morning), the agent and its questions, both reviews, one
// fix round, and the install question.
const upgradeAndInstall = Effect.fn("upgradeAndInstall")(function* (
  self: string,
  role: Role,
  upstream: Upstream,
  target: string,
  app: DesktopApp,
) {
  yield* title(`Upgrading the fork ${upstream.base} → ${target}`);
  // The answer can come hours after the question, so the project is checked again before any claim.
  const project = yield* step.try(
    "project-at-answer",
    { returns: Schema.Null },
    projectAt(upstream.checkout),
  );
  if (project.outcome === "failed") return yield* stop(`not upgraded: ${project.reason}`);
  const taken = yield* claim(self);
  if (taken !== null) return yield* stop(`run ${taken} took the checkout first`);
  // Before the claim on origin, so a checkout that cannot move leaves no claim to hold the other
  // machine back.
  const moved = yield* step.try(
    "move-checkout",
    { returns: Schema.String },
    moveToOrigin(upstream.checkout, upstream.base),
  );
  if (moved.outcome === "failed") return yield* stop(`not upgraded: ${moved.reason}`);
  yield* claimOrigin(self, role, upstream, target, moved.value);

  const working = {
    returns: Schema.Union([Built, NeedsOwner]),
    timeout: "8 hours",
    quiet: "45 minutes",
  } as const;
  let upgrade = yield* agent("upgrade", {
    ...working,
    project: upstream.checkout,
    model: OPUS,
    runtimeMode: "full-access",
    title: `Fork upgrade to ${target}`,
    brief: upgradeBrief(role, upstream, target),
  });
  for (let round = 1; upgrade.value.outcome === "needs-owner"; round++) {
    if (round > OWNER_ROUNDS) {
      return yield* stop(
        `the upgrade still asks after ${OWNER_ROUNDS} answers: ${upgrade.value.question}`,
      );
    }
    const answer = yield* ask(`owner-${round}`, {
      title: `The upgrade to ${target} asks: ${upgrade.value.question} (Go on takes its pick; a reason is your answer.)`,
      choices: ["Go on", "Stop"],
      timeout: answerWithin(),
    });
    if (Option.isNone(answer) || answer.value.choice !== "Go on") {
      return yield* stop(
        `the upgrade to ${target} stopped at: ${upgrade.value.question} (the checkout is as thread ${upgrade.thread.threadId} left it)`,
      );
    }
    upgrade = yield* agent(`upgrade-${round}`, {
      ...working,
      thread: upgrade.thread,
      brief: `The owner answered: ${answer.value.reason ?? "go with your pick"}. Carry on with the upgrade, under the same brief and result.`,
    });
  }
  const built = upgrade.value;

  const reviewing = {
    project: upstream.checkout,
    runtimeMode: "full-access",
    returns: Review,
    timeout: "3 hours",
    quiet: "45 minutes",
  } as const;
  const [correctness, simplicity] = yield* Effect.all(
    [
      agent("review-correctness", {
        ...reviewing,
        model: REVIEWERS[role].correctness,
        title: `Fork upgrade to ${target}: correctness review`,
        brief: reviewBrief("correctness", upstream, target, built),
      }),
      agent("review-simplicity", {
        ...reviewing,
        model: REVIEWERS[role].simplicity,
        title: `Fork upgrade to ${target}: simplicity review`,
        brief: reviewBrief("simplicity", upstream, target, built),
      }),
    ],
    { concurrency: 2 },
  );
  const findings = [
    ...correctness.value.findings.map((finding, at) => ({ ...finding, id: `C${at + 1}` })),
    ...simplicity.value.findings.map((finding, at) => ({ ...finding, id: `S${at + 1}` })),
  ];

  // One fix round. A P1 not fixed (still open, or argued wrong) goes to the owner.
  const shipped: typeof Fixed.Type =
    findings.length === 0
      ? { ...built, answers: [] }
      : (yield* agent("fix", {
          thread: upgrade.thread,
          returns: Fixed,
          timeout: "4 hours",
          quiet: "45 minutes",
          brief: fixBrief(role, findings),
        })).value;
  const answered = new Map(shipped.answers.map((answer) => [answer.id, answer]));
  const blockers = [
    ...shipped.verify.newFailures.map((failure) => `verify: ${failure}`),
    ...findings
      .filter(
        (finding) => finding.severity === "P1" && answered.get(finding.id)?.outcome !== "fixed",
      )
      .map(
        (finding) =>
          `${finding.id} ${finding.file}: ${answered.get(finding.id)?.note ?? "not answered"}`,
      ),
  ];
  // Its own step, so a run with no build still knows the commit its blockers are on.
  const pushed = yield* step.try(
    "pushed",
    { returns: Schema.String },
    originForkMain(upstream.checkout),
  );
  const left =
    blockers.length === 0 ? "" : `; ${blockers.length} blocker(s) left: ${blockers.join("; ")}`;
  if (pushed.outcome === "failed") {
    const failed = `not installed: could not read fork/main: ${pushed.reason}${left}`;
    if (blockers.length === 0) return yield* stop(failed);
    // The agents push from the checkout, so its tracking ref holds what they pushed though this
    // fetch failed: that commit, and its build, are declined, or the next morning's retry would
    // offer them without the blockers (Mythos r8 F1).
    const local = yield* step.try(
      "pushed-local",
      { returns: Schema.Struct({ sha: Schema.String, build: Schema.NullOr(BuildVersion) }) },
      Effect.gen(function* () {
        const sha = yield* exec("git", ["rev-parse", "origin/fork/main"], {
          cwd: upstream.checkout,
        });
        return { sha, build: (yield* recordedBuild(upstream.checkout, sha)).build };
      }),
    );
    if (local.outcome === "failed" || local.value.sha === moved.value) return yield* stop(failed);
    const { sha, build } = local.value;
    yield* build === null ? declineCommit(sha) : decline(build, sha);
    return yield* stop(`${failed}; fork/main ${sha} is not offered again`);
  }
  const pushedSha = pushed.value;
  // Nothing to install or decline: the commit the run started from is not the agents' (Opus r8 F2).
  if (pushedSha === moved.value) {
    return yield* stop(
      `not installed: the agents pushed nothing; origin's fork/main is still ${pushedSha}${left}`,
    );
  }
  const recorded = yield* step.try(
    "build-version",
    { returns: BuildVersion },
    builtFrom(upstream.checkout, pushedSha, blockers.length === 0),
  );
  // With blockers left, the stop names them and no install, and the commit the agents pushed is
  // declined: an installer's next morning would otherwise offer to build it without them (Opus r6
  // F3).
  if (recorded.outcome === "failed") {
    if (blockers.length === 0) return yield* stop(`not installed: ${recorded.reason}`);
    yield* declineCommit(pushedSha);
    return yield* stop(
      `not installed: ${recorded.reason}${left}; fork/main ${pushedSha} is not offered again`,
    );
  }
  const buildVersion = recorded.value;
  if (blockers.length > 0) {
    const goOn = yield* ask("blockers", {
      title: `The fork on ${target} (build ${buildVersion}) still has ${blockers.length} blocker(s) after the fix round: ${blockers.join("; ")}. Go on anyway?`,
      choices: ["Go on", "Stop"],
      data: { blockers },
      timeout: answerWithin(),
    });
    if (Option.isNone(goOn) || goOn.value.choice !== "Go on") {
      // Stopped or unanswered, the build is declined as a Not now to the install is: the next
      // morning's run would offer it without the blockers.
      yield* decline(buildVersion, pushedSha);
      return yield* stop(
        `not installed: ${blockers.length} blocker(s) left on ${pushedSha}; build ${buildVersion} is not offered again`,
      );
    }
  }

  const { verify } = shipped;
  return {
    target,
    pushedSha,
    buildVersion,
    verify,
    install: yield* install(upstream.checkout, buildVersion, pushedSha, answerWithin(), app),
  };
});

/** The local day of an ISO time, as YYYY-MM-DD, which sorts as it counts. */
const localDay = (iso: string) => {
  // oxlint-disable-next-line effecttsgo/global-date -- a workflow file is handed no DateTime (api.ts).
  const at = new Date(iso);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
};

/** The 08:00 trigger's `Tick`, or a run a person started (Run now, `t3 workflow start`): no time. */
const HandOrTick = Schema.Struct({ scheduledAt: Schema.optionalKey(Schema.String) });
// `workflow()` wants payload ⊆ trigger value; here every Tick is a HandOrTick, the sound direction.
// `TriggerOf` is upstream's `Trigger<F>` rebuilt from `daily`'s type, so the cast changes only the
// phantom `fires`. Not imported: the installed copy in ~/.t3/workflows has no repo path to import
// from ("loads from a folder outside the repo" in the test fails on such an import).
type TriggerOf<F> =
  ReturnType<typeof daily> extends infer T
    ? T extends unknown
      ? Omit<T, "fires"> & { readonly fires?: (value: F) => void }
      : never
    : never;
const EIGHT_O_CLOCK = daily("08:00") as TriggerOf<typeof HandOrTick.Type>;

// Version 12: where the nights (overnight.ts) are on, they upgrade. Version 11 made `Built` name the
// merge commit. No older one is kept: the server holds a file back while it drops a version with
// unfinished runs, and loads it once they end (WorkflowRuntime.ts, HELD_RETRY).
export default workflow(
  NAME,
  { version: 12, payload: HandOrTick, triggers: [EIGHT_O_CLOCK] },
  Effect.fn(function* (tick, self) {
    // Only the schedule says when a run was due; one started by hand (Run now, `t3 workflow start`)
    // is due when it starts, read in a step so a replay gets the same time.
    const byHand = tick.scheduledAt === undefined;
    const due =
      tick.scheduledAt ??
      (yield* step(
        "started-at",
        { returns: Schema.String },
        Effect.clockWith((clock) =>
          Effect.map(
            clock.currentTimeMillis,
            // oxlint-disable-next-line effecttsgo/global-date -- a workflow file is handed no DateTime (api.ts).
            (now) => new Date(now).toISOString(),
          ),
        ),
      ));
    const role = yield* step.try("role", { returns: Role }, readRole);
    if (role.outcome === "failed") return yield* stop(`no role: ${role.reason}`);
    // Their switch file names the nights that upgrade (FORK.md, "The overnight run"); without a day they do not.
    const nights = yield* step(
      "nights",
      { returns: Schema.Boolean },
      Effect.map(readOrEmpty(t3File("fork-night", "on")), (text) =>
        /^nights:.*\b(?:mon|tue|wed|thu|fri|sat|sun)\b/im.test(text),
      ),
    );
    if (nights && role.value === "upgrader" && !byHand) {
      return yield* skip("the nights upgrade the fork");
    }
    const earlier = yield* step(
      "earlier-run",
      { returns: Schema.NullOr(Schema.String) },
      otherOwner(self.id),
    );
    if (earlier !== null) return yield* skip(`run ${earlier} of ${NAME} holds the checkout`);
    const app = yield* step("desktop-app", { returns: DesktopApp }, desktopApp);

    const found = yield* step.try("checkout", { returns: Schema.String }, findCheckout);
    if (found.outcome === "failed") return yield* stop(`no fork checkout: ${found.reason}`);
    const fetchTry = (tried: number) =>
      step.try(`upstream-${tried}`, { returns: Schema.Null }, fetchUpstream(found.value));
    let fetched = yield* fetchTry(1);
    for (let tried = 1; fetched.outcome === "failed" && tried < UPSTREAM_TRIES; tried++) {
      yield* sleep(`upstream-wait-${tried}`, upstreamRetryAfter());
      fetched = yield* fetchTry(tried + 1);
    }
    if (fetched.outcome === "failed") {
      return yield* stop(
        `could not fetch upstream in ${UPSTREAM_TRIES} tries, ${Duration.format(upstreamRetryAfter())} apart: ${fetched.reason}`,
      );
    }
    // The timeout of `question`, asked before the claim, read off the clock in a step just before it
    // so a replay gets the same one. A run already past it (or whose payload's `scheduledAt` is no
    // time: NaN) leaves the question to the next morning's. A run started by hand has its own due.
    const beforeNextRun = Effect.fn("beforeNextRun")(function* (question: string) {
      const left = yield* step(
        `ask-within-${question}`,
        { returns: Schema.Number },
        Effect.clockWith((clock) =>
          Effect.map(
            clock.currentTimeMillis,
            (now) => Date.parse(due) + ASK_BEFORE_NEXT_RUN_MS - now,
          ),
        ),
      );
      if (!(left > 0)) {
        return yield* stop(`too late to ask: due at ${due}, so the next morning's run asks`);
      }
      return Duration.millis(left);
    });
    // An installer's run, and an upgrader's once fork/main was upgraded elsewhere: fork/main's build,
    // when the Tundra app was not built from it. `note` says why no upgrade is offered.
    const installForkMain = Effect.fn("installForkMain")(function* (note?: string) {
      const read = yield* step.try(
        "read-fork-main",
        { returns: ForkMain },
        readForkMain(found.value),
      );
      if (read.outcome === "failed") return yield* stop(`could not read fork/main: ${read.reason}`);
      const forkMain = read.value;
      const short = forkMain.sha.slice(0, 10);
      const why = note === undefined ? "" : ` (${note})`;
      if (forkMain.installedCommit === forkMain.sha) {
        return yield* skip(`${nameOf(app)} ${forkMain.installed} is fork/main's ${short}${why}`);
      }
      if (forkMain.declined) return yield* skip(`fork/main ${short} was declined${why}`);
      // A person who starts a run asks for the build all the same.
      if (forkMain.unproven && !byHand) {
        return yield* skip(`fork/main ${short} waits until the personal Mac runs it${why}`);
      }
      if (forkMain.ahead) {
        return yield* skip(
          `fork/main ${short} not built: ${forkMain.checkout}'s fork/main has local commits on top of it${why}`,
        );
      }
      return yield* buildForkMain(self.id, forkMain, yield* beforeNextRun("build"), app);
    });

    const read = yield* step.try("read", { returns: Upstream }, readUpstream(found.value));
    if (role.value === "installer") {
      if (read.outcome === "failed") {
        return yield* installForkMain(`no upgrade offer: could not read upstream: ${read.reason}`);
      }
      const upstream = read.value;
      const target = upstream.target;
      if (target === null) return yield* installForkMain();
      // A `scheduledAt` that is no time has no day to record, and its question ends before it is
      // asked. (A payload with none at all is a run started by hand: `due` is when it started.)
      if (Number.isNaN(Date.parse(due))) return yield* installForkMain();
      // Only a run on an earlier day that saw the same base behind means the upgrader had a morning
      // run, its tries and its question since: a tag carries no time it was published. A person who
      // starts a run asks for the offer now, so theirs does not wait, and records no sighting.
      const today = localDay(due);
      const since = yield* step(
        "behind",
        { returns: Schema.String },
        Effect.gen(function* () {
          const seen = Option.getOrNull(yield* BEHIND_SINCE.get);
          if (seen?.base === upstream.base) return seen.day;
          // A run started by hand is no morning's run: a first sighting it wrote would open the
          // next morning's offer before the upgrader's own morning run and question.
          if (!byHand) yield* BEHIND_SINCE.set({ base: upstream.base, day: today });
          return today;
        }),
      );
      if (!byHand && since >= today) return yield* installForkMain();
      const held = yield* heldClaim(upstream);
      if (held !== null && held.age < CLAIM_LIVE_MS) {
        return yield* installForkMain(`no upgrade offer: ${upgrading(held)}`);
      }
      const able = yield* step.try(
        "can-upgrade",
        { returns: Schema.Null },
        canUpgrade(upstream.checkout),
      );
      if (able.outcome === "failed") {
        return yield* installForkMain(`no upgrade offer: ${able.reason}`);
      }
      // Seen behind only today, by a run started by hand: the personal Mac may not have had its turn.
      const firstSeen = since >= today;
      const short = firstSeen
        ? `Nightly ${target} is out. Upgrade here?`
        : `The personal Mac hasn't upgraded to nightly ${target}. Upgrade here?`;
      yield* title(short);
      const here = yield* ask("upgrade-here", {
        title: [
          firstSeen
            ? `fork/main is on ${upstream.base}, first seen behind today.`
            : `The personal Mac hasn't upgraded the fork: fork/main has been on ${upstream.base} since ${since}'s run.`,
          `Upgrade here from ${upstream.base} to ${target}? (${scope(upstream)})`,
          `This Mac merges it, verifies, runs the ${REVIEWERS.installer.names} reviews and pushes fork/main, then asks before installing.`,
          ...(held === null ? [] : [takesOver(held, "Upgrade here")]),
        ].join(" "),
        choices: ["Upgrade here", "Wait"],
        data: upstream,
        timeout: yield* beforeNextRun("upgrade-here"),
      });
      // Wait, or no answer, goes on to the build and is asked again the next morning.
      if (Option.isNone(here) || here.value.choice !== "Upgrade here") {
        return yield* installForkMain();
      }
      return yield* upgradeAndInstall(self.id, "installer", upstream, target, app);
    }

    if (read.outcome === "failed") return yield* stop(`could not read upstream: ${read.reason}`);
    const upstream = read.value;
    const target = upstream.target;
    if (target === null) {
      if (upstream.uninstalled === null) {
        // fork/main upgraded on the other machine is offered as an installer's is. Not whenever the
        // Fork app differs: that re-asks a Not now.
        if (upstream.upgradedElsewhere) return yield* installForkMain();
        return yield* skip(`the fork is on the newest Nightly, ${upstream.base}`);
      }
      const { build, installed } = upstream.uninstalled;
      yield* title(`Install the fork build ${build}?`);
      return {
        buildVersion: build,
        install: yield* install(
          upstream.checkout,
          build,
          upstream.forkMain,
          yield* beforeNextRun("install"),
          app,
          `It is fork/main's build; ${nameOf(app)} is still ${installed}.`,
        ),
      };
    }
    const held = yield* heldClaim(upstream);
    if (held !== null && held.age < CLAIM_LIVE_MS) return yield* skip(upgrading(held));
    // Before the question, as the installer's can-upgrade: an upgrade with no project to start its
    // agent in would pause there holding both claims.
    const project = yield* step.try(
      "project",
      { returns: Schema.Null },
      projectAt(upstream.checkout),
    );
    if (project.outcome === "failed") return yield* stop(`not upgraded: ${project.reason}`);
    yield* title(`Upgrade the fork to ${target}?`);

    const approved = yield* ask("approve", {
      title: [
        upgradeQuestion(upstream, target),
        ...(held === null ? [] : [takesOver(held, "Upgrade")]),
        ...(app.failed === null ? [] : [app.failed]),
      ].join(" "),
      choices: ["Upgrade", "Not now"],
      data: upstream,
      timeout: yield* beforeNextRun("approve"),
    });
    if (Option.isNone(approved) || approved.value.choice !== "Upgrade") {
      return yield* stop(`not upgraded to ${target}`);
    }
    return yield* upgradeAndInstall(self.id, "upgrader", upstream, target, app);
  }),
);
