// Fork-only (FORK.md, "The daily upgrade workflow"): upstream-upgrade.ts beside it, loaded by the
// server's loader and driven in the real engine by workflow-authoring's grade.ts, with a stand-in
// for its agents, a git checkout whose remotes are local repositories (the fake upstream), and a
// stand-in auto-install.sh. macOS only, as the install it launches is: it reads the installed app's
// version with PlistBuddy.
// oxlint-disable effecttsgo/node-builtin-import -- the test drives git, SQLite and the disk with Node, as the workflow under test does.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import { it as effectIt } from "@effect/vitest";
import { afterEach, expect, it } from "vite-plus/test";

import {
  BUNDLED_CLAUDE_MODEL_CATALOG,
  resolveClaudeModelSlug,
} from "../../apps/server/src/provider/ClaudeModelCatalog.ts";
import { loadDefinitions } from "../../apps/server/src/workflows/WorkflowRuntime.ts";
import type * as Workflows from "../../apps/server/src/workflows/Workflows.ts";
import { type AgentTurnInput, type Case, grade, type World } from "../workflow-authoring/grade.ts";

const file = NodePath.join(import.meta.dirname, "upstream-upgrade.ts");
const OLDER = "v0.1.12-nightly.20261122.5111";
const BASE = "v0.1.12-nightly.20261123.5124";
const NEWER = "v0.1.12-nightly.20261125.5150";
const LATER = "v0.1.12-nightly.20261126.5160";
const VERSION = "0.1.12-fork.20261125.5150.1";
const FIXED_VERSION = "0.1.12-fork.20261125.5150.2";
const LATER_BUILD = "0.1.12-fork.20261125.5150.3";
// Builds of fork/main on BASE.
const BASE_BUILD = "0.1.12-fork.20261123.5124.2";
const BASE_OLDER = "0.1.12-fork.20261123.5124.1";
const BASE_NEWEST = "0.1.12-fork.20261123.5124.3";
// What the stand-in build.sh builds on the installer.
const INSTALLER_BUILD = "0.1.12-fork.20261123.5124.9";
// The workflow's CLAIM_REF.
const CLAIM_REF = "refs/fork/upgrade-claim";

const macOnly = HostProcess.Platform.defaultValue() !== "darwin";
// A durable sleep wakes at the engine's next look at its messages, 10 seconds apart on a server;
// the upstream fetch's retries sleep up to seven times.
process.env.ENTITY_MESSAGE_POLL_INTERVAL = "200 millis";
const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

// The user's own git config (signing, hooks, URL rewrites) stays out of the fake repositories.
const gitEnv = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "-c",
      "init.defaultBranch=main",
      ...args,
    ],
    { cwd, env: { ...process.env, ...gitEnv }, encoding: "utf8" },
  ).trim();
const write = (path: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  NodeFS.writeFileSync(path, text);
};
/**
 * How long a wait for something that must come may take, and a test. Real git, ssh and a server run
 * here, on the Mac alone, beside other work: at a load of 20 a step of 2 seconds took over 10.
 * Every wait ends as soon as it comes, so only a test that fails takes longer.
 */
const PATIENCE = "45 seconds";
const TEST_LIMIT_MS = 300_000;
/** What `left` still lists after up to 45 seconds of waiting for it to list nothing. */
const settled = Effect.fn(function* (left: () => ReadonlyArray<string>) {
  // oxlint-disable-next-line t3code/no-polling-loop-in-tests -- another process group's exit, which no event here marks; bounded at 45 s.
  for (let waited = 0; left().length > 0 && waited < 45_000; waited += 250) {
    // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- the workflow's SIGKILL comes KILL_AFTER_MS after a timeout, on the real clock.
    yield* Effect.sleep(Duration.millis(250));
  }
  return left();
});
/** A stand-in's log, a line per entry; none before it wrote one. */
const lines = (path: string) =>
  NodeFS.existsSync(path) ? NodeFS.readFileSync(path, "utf8").trim().split("\n") : [];

/**
 * Upstream with Nightly tags (`NEWER` adds migrations 111-112), fork/main on `BASE`, the checkout,
 * and logging stand-ins for auto-install.sh and build.sh (builds `INSTALLER_BUILD`).
 */
const machine = (options: {
  readonly newer: boolean;
  /** install.sh's role record, upgrader unless named; null: none. */
  readonly role?: string | null;
  /** origin's fork/main has a commit the checkout has not fetched. */
  readonly forkMainAhead?: boolean;
  /** build.sh's record says `installed` was built from the checkout's head. */
  readonly installedFromCheckout?: boolean;
  readonly installed?: string;
  readonly release?: string;
  /**
   * The first `tries` ssh connections fail (or `hang`, with a child of its own); a failed fetch is
   * tried again `retryAfterMs` on.
   */
  readonly unreachable?: {
    readonly tries: number;
    readonly hang?: boolean;
    /** "" as an unset value reads. */
    readonly retryAfterMs?: number | string;
  };
  /** Pushes to origin fail: their URL leads nowhere. */
  readonly pushDenied?: boolean;
  /** No t3code-fork skill file, or one written before the fork merged upstream. */
  readonly noSkill?: boolean;
  readonly oldSkill?: boolean;
  /** No T3 project at the checkout (another path has one). */
  readonly noProject?: boolean;
  /** No statev2.sqlite in the T3 home's userdata. */
  readonly noDatabase?: boolean;
  /** T3_FORK_CHECKOUT names the checkout relative to the cwd, with a trailing slash. */
  readonly checkoutRelative?: boolean;
  /** How long a question after the claim waits, instead of 23 hours ("" as an unset value reads). */
  readonly answerWithinMs?: number | string;
  /** A fetch's timeout ("" as an unset value reads). */
  readonly fetchTimeoutMs?: string;
}) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fork-upgrade-"));
  const upstream = NodePath.join(root, "upstream");
  const migration = (id: string) =>
    write(NodePath.join(upstream, "apps/server/src/persistence/Migrations", `${id}.ts`), "");
  NodeFS.mkdirSync(upstream);
  git(upstream, "init", "-q");
  migration("109_IssueTrackerAccounts");
  git(upstream, "add", ".");
  git(upstream, "commit", "-q", "-m", "older");
  git(upstream, "tag", OLDER);
  migration("110_Workflows");
  write(NodePath.join(upstream, "apps/server/src/persistence/Migrations/legacyKey.ts"), "");
  git(upstream, "add", ".");
  git(upstream, "commit", "-q", "-m", "base");
  git(upstream, "tag", BASE);
  if (options.newer) {
    migration("111_A");
    git(upstream, "add", ".");
    git(upstream, "commit", "-q", "-m", "a");
    migration("112_B");
    git(upstream, "add", ".");
    git(upstream, "commit", "-q", "-m", "b");
    git(upstream, "tag", NEWER);
  }
  const origin = NodePath.join(root, "origin");
  git(root, "clone", "-q", upstream, origin);
  git(origin, "checkout", "-q", "-b", "fork/main", BASE);
  write(NodePath.join(origin, "FORK.md"), "fork\n");
  // The stand-in scripts are fork/main's, so the checkout is clean with them.
  const launches = NodePath.join(root, "launches.log");
  const builds = NodePath.join(root, "builds.log");
  const log = NodePath.join(root, "auto-install_1.log");
  const script = (path: string, body: string) => {
    write(NodePath.join(origin, path), `#!/bin/sh\n${body}`);
    NodeFS.chmodSync(NodePath.join(origin, path), 0o755);
  };
  script(
    "scripts/fork/auto-install.sh",
    `echo "launched $*" >>"${launches}"\necho "Started the install job."\necho "the fork installs. Log: ${log}"\n`,
  );
  script(
    "scripts/fork/build.sh",
    [
      `echo "$(git rev-parse HEAD)" >>"${builds}"`,
      "mkdir -p release",
      `[ "$1" = --official ] && : >release/t3-${INSTALLER_BUILD}-darwin-arm64.tar.gz || : >release/Tundra-${INSTALLER_BUILD}-arm64.zip`,
      `echo "${INSTALLER_BUILD} $(git rev-parse HEAD)" >>"$(git rev-parse --path-format=absolute --git-common-dir)/fork-builds"`,
      "",
    ].join("\n"),
  );
  write(NodePath.join(origin, ".gitignore"), "release/\n");
  git(origin, "add", ".");
  git(origin, "commit", "-q", "-m", "(fork) a change");
  const checkout = NodePath.join(root, "checkout");
  git(root, "clone", "-q", "--no-tags", "-b", "fork/main", origin, checkout);
  git(checkout, "remote", "add", "upstream", upstream);
  // The identity fork/main's commits carry, as an installer that may upgrade must have.
  git(checkout, "config", "user.name", "t");
  git(checkout, "config", "user.email", "t@example.com");
  if (options.pushDenied === true)
    git(checkout, "remote", "set-url", "--push", "origin", "/nonexistent");
  if (options.installedFromCheckout === true && options.installed !== undefined) {
    write(
      NodePath.join(checkout, ".git", "fork-builds"),
      `${BASE_OLDER} 0000000000000000000000000000000000000000\n${options.installed} ${git(checkout, "rev-parse", "HEAD")}\n`,
    );
  }
  if (options.forkMainAhead === true) {
    write(NodePath.join(origin, "FORK.md"), "fork, reviewed\n");
    git(origin, "commit", "-q", "-am", "(fork) another change");
  }
  if (options.release !== undefined) {
    write(NodePath.join(checkout, "release", `Tundra-${options.release}-arm64.zip`), "");
    // electron-builder's own files land beside the zip after it, and none is a build to install.
    write(NodePath.join(checkout, "release", "builder-effective-config.yaml"), "");
  }
  const apps = NodePath.join(root, "Applications");
  if (options.installed !== undefined) {
    write(
      NodePath.join(apps, "Tundra.app/Contents/Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>${options.installed}</string></dict></plist>`,
    );
  }
  const bin = NodePath.join(root, "bin");
  const tool = (name: string, script: string) => {
    write(NodePath.join(bin, name), `#!/bin/sh\n${script}`);
    NodeFS.chmodSync(NodePath.join(bin, name), 0o755);
  };
  process.env.PATH = `${bin}:${process.env.PATH}`;
  const roleFile = NodePath.join(root, "upstream-upgrade.role");
  const skill = NodePath.join(root, "SKILL.md");
  if (options.noSkill !== true)
    write(
      skill,
      options.oldSkill === true ? "3. **Rebase**\n" : "3. **Merge:** `merge --target <tag>`\n",
    );
  // The server's projects, with only the columns the workflow reads (ProjectStore.ts has them all).
  const home = NodePath.join(root, "t3");
  NodeFS.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });
  if (options.noDatabase !== true) {
    const db = new NodeSqlite.DatabaseSync(NodePath.join(home, "userdata", "statev2.sqlite"));
    db.exec("CREATE TABLE projection_projects (workspace_root TEXT NOT NULL, deleted_at TEXT)");
    // A deleted project at the checkout is none, and so is an active one elsewhere.
    db.prepare("INSERT INTO projection_projects VALUES (?, ?)").run(
      checkout,
      "2026-12-01T00:00:00Z",
    );
    db.prepare("INSERT INTO projection_projects VALUES (?, NULL)").run(`${checkout}-elsewhere`);
    if (options.noProject !== true) {
      db.prepare("INSERT INTO projection_projects VALUES (?, NULL)").run(checkout);
    }
    db.close();
  }
  const role = options.role === undefined ? "upgrader" : options.role;
  if (role !== null) write(roleFile, `${role}\n`);
  const ssh = NodePath.join(root, "ssh.log");
  const sleepers = NodePath.join(root, "sleepers.log");
  if (options.unreachable !== undefined) {
    const { tries, hang, retryAfterMs = 1000 } = options.unreachable;
    git(checkout, "remote", "set-url", "upstream", "ssh://example.invalid/upstream.git");
    // Found on PATH through the workflow's GIT_SSH_COMMAND. A hang waits on a child that outlives the
    // run unless its process group is ended, as build.sh's builds would; both ignore SIGTERM, so only
    // a SIGKILL ends them, and both leave the fetch's stderr, so a survivor never holds the step open.
    tool(
      "ssh",
      `echo "$@" >>"${ssh}"\nif [ "$(wc -l <"${ssh}")" -le ${tries} ]; then\n${
        hang === true
          ? `  exec 2>/dev/null\n  trap '' TERM\n  sleep 60 </dev/null >/dev/null &\n  echo $! >>"${sleepers}"\n  wait\n  exit 1\n`
          : '  echo "ssh: Could not resolve hostname example.invalid" >&2\n  exit 255\n'
      }fi\nexec git upload-pack "${upstream}"\n`,
    );
    // Short only for a fetch that hangs: a busy Mac's fetch that works can take seconds.
    process.env.T3_FORK_FETCH_TIMEOUT_MS = hang === true ? "1000" : "30000";
    process.env.T3_FORK_UPSTREAM_RETRY_AFTER_MS = String(retryAfterMs);
  }
  if (options.answerWithinMs !== undefined) {
    process.env.T3_FORK_ANSWER_WITHIN_MS = String(options.answerWithinMs);
  }
  if (options.fetchTimeoutMs !== undefined) {
    process.env.T3_FORK_FETCH_TIMEOUT_MS = options.fetchTimeoutMs;
  }
  Object.assign(process.env, gitEnv, {
    T3_FORK_CHECKOUT:
      options.checkoutRelative === true
        ? `${NodePath.relative(process.cwd(), checkout)}/`
        : checkout,
    T3_FORK_APPLICATIONS_DIR: apps,
    T3_FORK_ROLE_FILE: roleFile,
    T3_FORK_SKILL: skill,
    T3CODE_HOME: home,
  });
  return {
    upstream,
    origin,
    checkout,
    home,
    roleFile,
    skill,
    log,
    /** origin's claim's message; "" without one. */
    claim: () => git(origin, "for-each-ref", "--format=%(contents)", CLAIM_REF),
    launches: () => lines(launches),
    builds: () => lines(builds),
    ssh: () => lines(ssh),
    /** The hung ssh's children still alive. */
    sleeping: () =>
      lines(sleepers).filter((pid) => {
        try {
          process.kill(Number(pid), 0);
          return true;
        } catch {
          return false;
        }
      }),
  };
};

/**
 * A claim in origin as another run would push it, `hoursAgo` old, from `base` to `target` (BASE to
 * NEWER unless named).
 */
const claimed = Effect.fn(function* (
  origin: string,
  claim: {
    readonly role: string;
    readonly run: string;
    readonly base?: string;
    readonly target?: string;
    readonly hoursAgo?: number;
    /** What a night of its machine pushed and does not run yet: the commit, and when in seconds. */
    readonly unproven?: string;
  },
) {
  const message = [
    "upgrade-claim",
    "",
    `base: ${claim.base ?? BASE}`,
    `fork-main: ${git(origin, "rev-parse", "fork/main")}`,
    `target: ${claim.target ?? NEWER}`,
    `role: ${claim.role}`,
    `run: ${claim.run}`,
    ...(claim.unproven === undefined ? [] : [`unproven: ${claim.unproven}`]),
  ].join("\n");
  const seconds =
    Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / 1000) -
    Math.round((claim.hoursAgo ?? 0) * 3600);
  const sha = NodeChildProcess.execFileSync(
    "git",
    ["commit-tree", git(origin, "hash-object", "-w", "-t", "tree", "/dev/null"), "-m", message],
    {
      cwd: origin,
      env: {
        ...process.env,
        ...gitEnv,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
        GIT_COMMITTER_DATE: `@${seconds} +0000`,
      },
      encoding: "utf8",
    },
  ).trim();
  git(origin, "update-ref", CLAIM_REF, sha);
});

/** The question the run asks under `name`, once it asks it, or nothing after `PATIENCE`. */
const asked = (workflows: Workflows.Workflows["Service"], runId: string, name: string) =>
  workflows.watch.pipe(
    Stream.filterMap((snapshot) => {
      const question = snapshot.questions.find(
        (open) => open.runId === runId && open.name === name,
      );
      return question === undefined ? Result.failVoid : Result.succeed(question);
    }),
    Stream.runHead,
    Effect.timeoutOption(PATIENCE),
    Effect.map(Option.flatten),
  );
const titleOf = (question: Option.Option<{ readonly request: unknown }>) =>
  Option.getOrUndefined(question)?.request as { title: string; data?: unknown } | undefined;
const answer = (
  workflows: Workflows.Workflows["Service"],
  runId: string,
  name: string,
  value: { readonly choice: string; readonly reason?: string },
) => workflows.signal({ runId, wait: name }, value, { id: `${runId}/${name}` });

const step = (turn: AgentTurnInput) => turn.origin.step;
const forkCheckout = () => {
  const checkout = process.env.T3_FORK_CHECKOUT;
  if (checkout === undefined) throw new Error("no machine() to build in");
  return checkout;
};
/** origin's fork/main: what the agents pushed, as the workflow reads it. */
const originHead = () =>
  git(git(forkCheckout(), "remote", "get-url", "origin"), "rev-parse", "fork/main");
/** A commit on origin's fork/main, as an agent's push or the other Mac's: a new originHead(). */
const pushToOrigin = () =>
  git(
    git(forkCheckout(), "remote", "get-url", "origin"),
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "(fork) pushed",
  );
/** The line build.sh adds to the clone's record for a build of `commit`; no app in release/. */
const recordOnly = (version: string, commit = originHead()) =>
  NodeFS.appendFileSync(
    NodePath.join(forkCheckout(), ".git", "fork-builds"),
    `${version} ${commit}\n`,
  );
/** What build.sh leaves for a build of `commit`: release/ holding its app alone, and the record. */
const recordBuild = (version: string, commit = originHead()) => {
  const release = NodePath.join(forkCheckout(), "release");
  NodeFS.rmSync(release, { recursive: true, force: true });
  write(NodePath.join(release, `Tundra-${version}-arm64.zip`), "");
  recordOnly(version, commit);
};
/**
 * The upgrade's result, once its build.sh built `recorded` (`buildVersion` unless the agent's account
 * is wrong) of origin's fork/main. `pushedSha` is only the agent's account.
 */
const built = (pushedSha: string, buildVersion = VERSION, recorded = buildVersion, push = true) => {
  // The upgrade pushes: origin's fork/main moves off the commit the run started from, as a merge
  // does (Opus r6 F1, r8 F2: a run whose agents pushed nothing stops before any build).
  if (push) pushToOrigin();
  recordBuild(recorded);
  return {
    outcome: "built",
    pushedSha,
    mergeSha: "bbb222",
    buildVersion,
    verify: { knownNoise: ["DesktopLinuxUrlHandler.test.ts (Known noise: APFS)"], newFailures: [] },
    report: "plan: two migrations, no conflicts",
  };
};
/**
 * The run's stop when release/'s newest build, `pick`, is no recorded build of origin's fork/main;
 * with `blockers` left it names them and no install.
 */
const noBuildOf = (pick: string, blockers: ReadonlyArray<string> = [], declined = true) => {
  const sha = originHead();
  const checkout = forkCheckout();
  const next = `build.sh builds ${checkout}'s HEAD, which must be ${sha} (on a clean tree, once any local commits are pushed or moved, git -C ${checkout} switch -C fork/main ${sha}), then run scripts/fork/build.sh`;
  return blockers.length === 0
    ? `not installed: release/'s newest build (${pick}) is no fork build of ${sha} that build.sh recorded: ${next}, then scripts/fork/auto-install.sh`
    : `not installed: release/'s newest build (${pick}) is no fork build of ${sha} that build.sh recorded: ${next}; ${blockers.length} blocker(s) left: ${blockers.join("; ")}${declined ? `; fork/main ${sha} is not offered again` : ""}`;
};
const finding = (severity: "P1" | "P3", file: string) => ({
  severity,
  file,
  line: 12,
  scenario: `${file} breaks`,
  fix: `mend ${file}`,
  verified: true,
});

/**
 * A run of the 08:00 trigger, due `dueAgo` back (a negative one: ahead): a question before the claim
 * ends 23 hours on.
 */
const start = (workflows: Workflows.Workflows["Service"], key: string, dueAgo = Duration.zero) =>
  Effect.gen(function* () {
    const due = DateTime.subtractDuration(yield* DateTime.now, dueAgo);
    const tick = { scheduledAt: DateTime.formatIso(due) };
    const { runId } = yield* workflows.start("upstream-upgrade", tick, { idempotencyKey: key });
    return runId;
  });
/** A run a person started (Run now, `t3 workflow start` with no input): no `scheduledAt`. */
const startByHand = (workflows: Workflows.Workflows["Service"], key: string) =>
  Effect.map(
    workflows.start("upstream-upgrade", {}, { idempotencyKey: key }),
    ({ runId }) => runId,
  );
/** How long `beforeNextRun` gave the question `name`, as its step recorded it. */
const askWithin = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  runId: string,
  name: string,
) {
  const { steps } = yield* workflows.get(runId);
  return steps.find((one) => one.name === `ask-within-${name}`)?.result as number | undefined;
});
const ASK_HOURS_MS = 23 * 60 * 60 * 1000;
/** Problems unless the question `name` lasts 23 hours from now, give or take a minute. */
const lastsFromPress = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  runId: string,
  name: string,
) {
  const within = yield* askWithin(workflows, runId, name);
  return within !== undefined && within <= ASK_HOURS_MS && within > ASK_HOURS_MS - 60_000
    ? []
    : [`Its ${name} question lasts ${within} ms, not 23 hours from the press.`];
});
/** Answers Upgrade, then Install once it is asked. */
const upgradeThenInstall = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  runId: string,
) {
  yield* asked(workflows, runId, "approve");
  yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
  const install = yield* asked(workflows, runId, "install");
  if (Option.isSome(install)) yield* answer(workflows, runId, "install", { choice: "Install" });
  return install;
});
/** An upgrade that builds `VERSION` and reviews that find nothing. */
const clean = (turn: AgentTurnInput) =>
  step(turn) === "upgrade" ? { output: built("aaa111") } : { output: { findings: [] } };

/** grade.ts's world, which gives a run 10 seconds to reach a status, with this file's patience. */
const patient = (world: World): World => ({
  ...world,
  reaches: (workflows, runId, ...statuses) =>
    workflows
      .waitFor(runId, (run) => statuses.includes(run.status))
      .pipe(Effect.timeoutOption(PATIENCE)),
});
/** One test: the workflow with `agent` for its agents; `check`'s problems. */
const gradeIt = (
  title: string,
  agent: Case["scenarios"][number]["agent"],
  check: Case["scenarios"][number]["check"],
) =>
  it.skipIf(macOnly)(
    title,
    async () => {
      const problems = await grade(file, {
        id: "fork-upstream-upgrade",
        source: "evals/fork/upstream-upgrade.ts",
        task: "",
        scenarios: [{ name: title, agent, check: (world) => check(patient(world)) }],
      });
      expect(problems).toEqual([]);
    },
    TEST_LIMIT_MS,
  );
/** One test: the workflow in one server lifetime, with `agent` for its agents; `body`'s problems. */
const upgradeIt = (
  title: string,
  agent: Case["scenarios"][number]["agent"],
  body: (
    workflows: Workflows.Workflows["Service"],
    world: World,
  ) => Effect.Effect<ReadonlyArray<string>, Workflows.WorkflowError>,
) => gradeIt(title, agent, (world) => world.server((w) => body(w, world)));

upgradeIt(
  "skips quietly when no Nightly is newer and fork/main's build is installed",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    machine({ newer: false, installed: BASE_BUILD, release: BASE_BUILD });
    const runId = yield* start(workflows, "a");
    const run = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "skipped", "stopped", "paused"),
    );
    return [
      ...(run?.status === "skipped" && run.detail === `the fork is on the newest Nightly, ${BASE}`
        ? []
        : [`It ended ${run?.status}: ${run?.detail}`]),
      ...(world.turns.length === 0 ? [] : ["It started an agent."]),
      ...((yield* workflows.questions).length === 0 ? [] : ["It asked a question."]),
    ];
  }),
);

// W6: an install that was launched and failed leaves the Fork app older than fork/main's build.
upgradeIt(
  "with no newer Nightly offers fork/main's build when the Fork app is older, and launches it",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, installed: BASE_OLDER, release: BASE_BUILD });
    recordOnly(BASE_BUILD);
    const runId = yield* start(workflows, "a");
    const problems: Array<string> = [];
    const question = titleOf(yield* asked(workflows, runId, "install"));
    const expected = `Install the fork build ${BASE_BUILD} now? It is fork/main's build; Tundra is still ${BASE_OLDER}. Every`;
    if (question?.title.startsWith(expected) !== true) {
      return [`It asked ${question?.title}`];
    }
    yield* answer(workflows, runId, "install", { choice: "Install" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
    );
    const result = ended?.result as { install?: string } | null | undefined;
    if (result?.install !== `launched, not confirmed: ${m.log}`) {
      problems.push(`It ended ${ended?.status} with ${JSON.stringify(result)}`);
    }
    if (m.launches().length !== 1) problems.push(`It launched ${m.launches().length} times.`);
    return problems;
  }),
);

/**
 * This Mac on upstream's own app (official.sh's mode file), its service on `installed`, and how its
 * last install ended. A Tundra still in Applications says nothing.
 */
const onOfficialApp = (
  m: ReturnType<typeof machine>,
  installed: string,
  last: {
    readonly outcome: string;
    readonly reason: string;
    readonly pid: number;
    readonly began: string;
  },
) => {
  write(NodePath.join(m.home, "workflows", "desktop-app.mode"), "official\n");
  write(
    NodePath.join(m.home, "runtime", "service-state.json"),
    JSON.stringify({ protocol: 4, activeVersion: installed }),
  );
  write(
    NodePath.join(m.home, "fork-install", "result.json"),
    JSON.stringify({ ...last, to: BASE_BUILD }),
  );
};
// FORK.md, "The official app": the version is the service's, the build its runtime archive, the
// scripts get --official, and the owner reads why the night's install failed.
upgradeIt(
  "on the official app offers the build after a failed install, says why it failed, and launches it",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, installed: BASE_BUILD, release: BASE_BUILD });
    recordOnly(BASE_BUILD);
    onOfficialApp(m, BASE_OLDER, {
      outcome: "FAILED",
      reason: "the disk is full",
      pid: 1,
      began: "",
    });
    write(NodePath.join(m.checkout, "release", `t3-${BASE_BUILD}-darwin-arm64.tar.gz`), "");
    NodeFS.rmSync(NodePath.join(m.checkout, "release", `Tundra-${BASE_BUILD}-arm64.zip`));
    const runId = yield* start(workflows, "a");
    const title = titleOf(yield* asked(workflows, runId, "install"))?.title;
    const said = `T3 is still ${BASE_OLDER}. The last install, of ${BASE_BUILD}, failed: the disk is full. Every T3 Code app closes and T3 reopens`;
    if (title?.includes(said) !== true) return [`It asked ${title}`];
    yield* answer(workflows, runId, "install", { choice: "Install" });
    yield* world.reaches(workflows, runId, "completed", "stopped", "paused");
    const launched = m.launches().join("; ");
    return launched === `launched --version ${BASE_BUILD} --official`
      ? []
      : [`It launched ${launched}`];
  }),
);

upgradeIt(
  "on the official app says that an install whose number went to another process was killed",
  () => ({}),
  Effect.fn(function* (workflows) {
    const m = machine({ newer: false, role: "installer", forkMainAhead: true });
    // As after a restart; here the number is this process's.
    const began = "Thu Jan 1 00:00:00 1970";
    onOfficialApp(m, BASE_OLDER, { outcome: "RUNNING", reason: "", pid: process.pid, began });
    const runId = yield* start(workflows, "a");
    const title = titleOf(yield* asked(workflows, runId, "build"))?.title;
    return title?.includes(`The last install, of ${BASE_BUILD}, was killed.`) === true
      ? []
      : [`It asked ${title}`];
  }),
);

upgradeIt(
  "on the official app an installer builds with --official, and says that the last install was killed",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, role: "installer", forkMainAhead: true });
    // No process has this number: macOS and Linux stop well below it.
    onOfficialApp(m, BASE_OLDER, { outcome: "RUNNING", reason: "", pid: 2 ** 30, began: "" });
    const runId = yield* start(workflows, "a");
    const title = titleOf(yield* asked(workflows, runId, "build"))?.title;
    if (title?.includes(`The last install, of ${BASE_BUILD}, was killed.`) !== true) {
      return [`It asked ${title}`];
    }
    yield* answer(workflows, runId, "build", { choice: "Build" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
    );
    const launched = m.launches().join("; ");
    return launched === `launched --version ${INSTALLER_BUILD} --official`
      ? []
      : [`It launched ${launched}, and ended ${ended?.status}: ${ended?.detail}`];
  }),
);

upgradeIt(
  "on the official app says nothing of an install that still runs",
  () => ({}),
  Effect.fn(function* (workflows) {
    const m = machine({ newer: false, role: "installer", forkMainAhead: true });
    const began = NodeChildProcess.execFileSync(
      "ps",
      ["-o", "lstart=", "-p", String(process.pid)],
      { encoding: "utf8", env: { LC_ALL: "C", TZ: "UTC" } },
    )
      .trim()
      .replaceAll(/ +/g, " ");
    onOfficialApp(m, BASE_OLDER, { outcome: "RUNNING", reason: "", pid: process.pid, began });
    const runId = yield* start(workflows, "a");
    const title = titleOf(yield* asked(workflows, runId, "build"))?.title;
    return title === undefined || title.includes("The last install") ? [`It asked ${title}`] : [];
  }),
);

/** What a run ended with, or `asks` and the question `name` that it asked instead. */
const endOf = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  world: World,
  runId: string,
  name: string,
) {
  const reached = Option.getOrUndefined(
    yield* world.reaches(workflows, runId, "skipped", "waiting", "stopped", "paused"),
  );
  return reached?.status === "waiting" && Option.isSome(yield* asked(workflows, runId, name))
    ? `asks ${name}`
    : `${reached?.status}: ${reached?.detail}`;
});

upgradeIt(
  "an installer leaves alone for a week what a night pushed and the personal Mac does not run yet, but for a run by hand",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const { origin } = machine({ newer: false, role: "installer", forkMainAhead: true });
    const head = originHead();
    const parent = git(origin, "rev-parse", `${head}^`);
    const now = Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / 1000);
    const week = 7 * 24 * 3600;
    const waits = `skipped: fork/main ${head.slice(0, 10)} waits until the personal Mac runs it`;
    const elsewhere = git(origin, "commit-tree", `${head}^{tree}`, "-m", "elsewhere");
    const problems: Array<string> = [];
    for (const [key, unproven, expected] of [
      ["head", `${head} ${now}`, waits],
      ["below others", `${parent} ${now - week + 600}`, waits],
      ["a week old", `${parent} ${now - week - 1}`, "asks build"],
      ["not on it", `${elsewhere} ${now}`, "asks build"],
    ] as const) {
      yield* claimed(origin, { role: "upgrader", run: "a night", base: OLDER, unproven });
      const end = yield* endOf(workflows, world, yield* start(workflows, key), "build");
      if (end !== expected) problems.push(`${key}: ${end}`);
    }
    yield* claimed(origin, { role: "upgrader", run: "a night", unproven: `${head} ${now}` });
    const byHand = yield* endOf(workflows, world, yield* startByHand(workflows, "h"), "build");
    return byHand === "asks build" ? problems : [...problems, `by hand: ${byHand}`];
  }),
);

upgradeIt(
  "leaves the upgrade to the nights where they are on, but for a run by hand",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const { home } = machine({ newer: true });
    const problems: Array<string> = [];
    for (const [key, begin, on, expected] of [
      ["on", start, "land: yes\nnights: tue wed\n", "skipped: the nights upgrade the fork"],
      ["as someone writes it", start, "Nights: x,Tue\n", "skipped: the nights upgrade the fork"],
      ["by hand", startByHand, "nights: tue wed\n", "asks approve"],
      ["none is due", start, "land: yes\n", "asks approve"],
      ["no day", start, "nights: tuesday\nland: yes\n", "asks approve"],
    ] as const) {
      write(NodePath.join(home, "fork-night/on"), on);
      const end = yield* endOf(workflows, world, yield* begin(workflows, key), "approve");
      if (end !== expected) problems.push(`${key}: ${end}`);
    }
    return problems;
  }),
);

// C2: a build the owner answered Not now is not offered each morning, nor a rebuild of its commit
// (Opus r6 F7); a newer commit's build is.
upgradeIt(
  "offers fork/main's build no more once answered Not now, nor its commit's rebuild, and offers a newer commit's build",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, installed: BASE_OLDER, release: BASE_BUILD });
    recordOnly(BASE_BUILD);
    const problems: Array<string> = [];
    const first = yield* start(workflows, "first");
    if (Option.isNone(yield* asked(workflows, first, "install"))) return ["It never asked."];
    yield* answer(workflows, first, "install", { choice: "Not now" });
    const notNow = Option.getOrUndefined(
      yield* world.reaches(workflows, first, "stopped", "completed", "paused"),
    );
    // Opus r4 F5: by hand, the build answered about, not whichever ls -t picks then.
    const by = `built ${BASE_BUILD}, not installed: run scripts/fork/auto-install.sh --version ${BASE_BUILD} to install it`;
    if (notNow?.detail !== by) problems.push(`Not now stopped with ${notNow?.detail}`);
    // Mythos r6 F2: the commit too, which an installer's run would offer to build.
    const commit = (yield* workflows.stored("upstream-upgrade/declined-commit")).map(
      (row) => row.value,
    );
    if (JSON.stringify(commit) !== JSON.stringify([originHead()])) {
      problems.push(`declined-commit holds ${JSON.stringify(commit)}`);
    }

    const second = yield* start(workflows, "second");
    const quiet = Option.getOrUndefined(
      yield* world.reaches(workflows, second, "skipped", "waiting", "paused"),
    );
    if (quiet?.status !== "skipped") {
      problems.push(`After Not now it ended ${quiet?.status}: ${quiet?.detail}`);
    }

    // A build newer by mtime, the one install.sh would take (`ls -t`), `at` seconds since 1970.
    const newest = (version: string, at: number) => {
      const zip = NodePath.join(m.checkout, "release", `Tundra-${version}-arm64.zip`);
      write(zip, "");
      NodeFS.utimesSync(zip, at, at);
      recordOnly(version);
    };
    // A rebuild of the declined commit, as build.sh by hand makes one: a commit declined for its
    // blockers would be offered without them. 2100-01-01, newer than the first in any millisecond.
    newest(BASE_NEWEST, 4_102_444_800);
    const rebuilt = yield* start(workflows, "rebuilt");
    const still = Option.getOrUndefined(
      yield* world.reaches(workflows, rebuilt, "skipped", "waiting", "paused"),
    );
    if (still?.status !== "skipped") {
      problems.push(`For a rebuild it ended ${still?.status}: ${still?.detail}`);
    }

    // A build of a newer commit on fork/main: 2100-01-02.
    pushToOrigin();
    const newer = "0.1.12-fork.20261123.5124.4";
    newest(newer, 4_102_531_200);
    const third = yield* start(workflows, "third");
    const question = titleOf(yield* asked(workflows, third, "install"));
    if (question?.title.startsWith(`Install the fork build ${newer} now?`) !== true) {
      problems.push(`For a newer commit's build it asked ${question?.title}`);
    }
    yield* answer(workflows, third, "install", { choice: "Not now" });
    return problems;
  }),
);

// Mythos r7 F2, Opus r7 F2: a store v5 wrote holds a declined build alone (v5 is installed on both
// Macs): the retry offers that build no more.
upgradeIt(
  "offers no build a v5 store declined, with no commit beside it",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    machine({ newer: false, installed: BASE_OLDER, release: BASE_BUILD });
    recordOnly(BASE_BUILD);
    yield* workflows.storeSet("upstream-upgrade/declined-build", BASE_BUILD);
    const runId = yield* start(workflows, "a");
    const quiet = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "skipped", "waiting", "paused"),
    );
    return quiet?.status === "skipped" ? [] : [`It ended ${quiet?.status}: ${quiet?.detail}`];
  }),
);

// Sol r3 F4: a record build.sh left that cannot be read stops the run; it is not "no build".
upgradeIt(
  "stops when build.sh's record cannot be read, rather than offer nothing",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, installed: BASE_OLDER, release: BASE_BUILD });
    NodeFS.mkdirSync(NodePath.join(m.checkout, ".git", "fork-builds"));
    const runId = yield* start(workflows, "a");
    const run = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "skipped", "waiting", "stopped", "paused"),
    );
    return run?.status === "stopped" &&
      run.detail?.startsWith("could not read upstream: could not read ") === true
      ? []
      : [`It ended ${run?.status}: ${run?.detail}`];
  }),
);

// Mythos r4 F2, Opus r4 F2: a release/ that cannot be read stops the run; it is not "no build".
upgradeIt(
  "stops when release/ cannot be read, rather than offer nothing",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, installed: BASE_OLDER });
    recordOnly(BASE_BUILD);
    const release = NodePath.join(m.checkout, "release");
    NodeFS.rmSync(release, { recursive: true, force: true });
    write(release, "");
    const runId = yield* start(workflows, "a");
    const run = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "skipped", "waiting", "stopped", "paused"),
    );
    return run?.status === "stopped" &&
      run.detail?.startsWith(`could not read upstream: could not read ${m.checkout}/release: `) ===
        true
      ? []
      : [`It ended ${run?.status}: ${run?.detail}`];
  }),
);

// Opus r4 F6: build.sh moves old zips to the trash as it starts, between a listing and its stat.
upgradeIt(
  "skips a zip gone before its stat, and offers fork/main's build",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, installed: BASE_OLDER, release: BASE_BUILD });
    recordOnly(BASE_BUILD);
    // A link to nothing: listed, and its stat finds no file.
    NodeFS.symlinkSync(
      NodePath.join(m.home, "trashed.zip"),
      NodePath.join(m.checkout, "release", `Tundra-${BASE_NEWEST}-arm64.zip`),
    );
    const runId = yield* start(workflows, "a");
    const question = titleOf(yield* asked(workflows, runId, "install"));
    yield* answer(workflows, runId, "install", { choice: "Not now" });
    yield* world.reaches(workflows, runId, "stopped", "completed", "paused");
    return question?.title.startsWith(`Install the fork build ${BASE_BUILD} now?`) === true
      ? []
      : [`It asked ${question?.title}`];
  }),
);

for (const [installed, what] of [
  ["0.1.12", "whose version is not the fork's"],
  [BASE_NEWEST, "newer than it"],
] as const)
  upgradeIt(
    `offers no build over an installed app ${what}`,
    () => ({}),
    Effect.fn(function* (workflows, world) {
      machine({ newer: false, installed, release: BASE_BUILD });
      recordOnly(BASE_BUILD);
      const runId = yield* start(workflows, "a");
      const run = Option.getOrUndefined(
        yield* world.reaches(workflows, runId, "skipped", "waiting", "stopped", "paused"),
      );
      return run?.status === "skipped" &&
        run.detail === `the fork is on the newest Nightly, ${BASE}`
        ? []
        : [`It ended ${run?.status}: ${run?.detail}`];
    }),
  );

// Mythos r5 F2, Opus r5 F3: a zip whose stat fails another way stops the run.
upgradeIt(
  "stops when a zip in release/ cannot be read, rather than skip it",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, installed: BASE_OLDER, release: BASE_BUILD });
    recordOnly(BASE_BUILD);
    // A link to itself: its stat fails with ELOOP.
    const zip = NodePath.join(m.checkout, "release", `Tundra-${BASE_NEWEST}-arm64.zip`);
    NodeFS.symlinkSync(zip, zip);
    const runId = yield* start(workflows, "a");
    const run = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "skipped", "waiting", "stopped", "paused"),
    );
    return run?.status === "stopped" &&
      run.detail?.startsWith(`could not read upstream: could not read ${m.checkout}/release: `) ===
        true &&
      run.detail.includes("ELOOP")
      ? []
      : [`It ended ${run?.status}: ${run?.detail}`];
  }),
);

// Sol r2 F1: another Mac moved fork/main from A to B on the same Nightly after this one built A.
upgradeIt(
  "with no newer Nightly offers no build of another commit as fork/main's",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({
      newer: false,
      installed: BASE_OLDER,
      release: BASE_BUILD,
      forkMainAhead: true,
    });
    recordOnly(BASE_BUILD, git(m.checkout, "rev-parse", "HEAD"));
    const runId = yield* start(workflows, "a");
    const run = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "skipped", "waiting", "stopped", "paused"),
    );
    return [
      ...(run?.status === "skipped" && run.detail === `the fork is on the newest Nightly, ${BASE}`
        ? []
        : [`It ended ${run?.status}: ${run?.detail}`]),
      ...((yield* workflows.questions).length === 0 ? [] : ["It asked a question."]),
    ];
  }),
);

// W2(b), C1: a run owns the checkout only once answered Upgrade, only until it ends, and of two
// runs answered Upgrade only the first answered upgrades.
// A run started by hand is no morning's run: the sighting it skips is the next morning's to make, so
// the offer still waits a day for the upgrader's own morning run and question (FORK.md, "Roles").
upgradeIt(
  "as an installer, a run started by hand records no sighting, so the next morning's run still waits",
  () => ({}),
  Effect.fn(function* (workflows) {
    machine({ newer: true, role: "installer", forkMainAhead: true });
    const pressed = yield* startByHand(workflows, "pressed");
    if (Option.isNone(yield* asked(workflows, pressed, "upgrade-here"))) {
      return ["By hand it never offered."];
    }
    const next = yield* start(workflows, "next", Duration.days(-1));
    if (Option.isNone(yield* asked(workflows, next, "build")))
      return ["The next morning never asked."];
    return (yield* workflows.get(next)).steps.some((one) => one.name === "upgrade-here")
      ? ["The next morning offered the upgrade on the hand run's sighting."]
      : [];
  }),
);

// Run now: an upgrader's run started by hand asks with its own due time, upgrades and installs.
upgradeIt(
  "as an upgrader, a run started by hand asks with the press's due time and goes on to install",
  clean,
  Effect.fn(function* (workflows, world) {
    machine({ newer: true });
    const problems: Array<string> = [];
    const runId = yield* startByHand(workflows, "pressed");
    const install = yield* upgradeThenInstall(workflows, runId);
    if (Option.isNone(install)) return ["It never asked to install."];
    // After the upgrade, `install` is asked for `answerWithin()`, as on a scheduled run.
    problems.push(...(yield* lastsFromPress(workflows, runId, "approve")));
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
    );
    if (ended?.status !== "completed") problems.push(`It ended ${ended?.status}: ${ended?.detail}`);
    return problems;
  }),
);

// Run now: the build and install questions of a run started by hand last from the press too.
upgradeIt(
  "as an installer, a run started by hand asks about fork/main's build with the press's due time",
  () => ({}),
  Effect.fn(function* (workflows) {
    machine({ newer: false, role: "installer", forkMainAhead: true });
    const runId = yield* startByHand(workflows, "pressed");
    if (Option.isNone(yield* asked(workflows, runId, "build"))) return ["It never asked."];
    return yield* lastsFromPress(workflows, runId, "build");
  }),
);
upgradeIt(
  "with no newer Nightly, a run started by hand offers fork/main's build with the press's due time",
  () => ({}),
  Effect.fn(function* (workflows) {
    machine({ newer: false, installed: BASE_OLDER, release: BASE_BUILD });
    recordOnly(BASE_BUILD);
    const runId = yield* startByHand(workflows, "pressed");
    if (Option.isNone(yield* asked(workflows, runId, "install"))) return ["It never asked."];
    return yield* lastsFromPress(workflows, runId, "install");
  }),
);

// Run now pressed twice while a run holds the checkout: two runs, each skipped, naming the holder.
upgradeIt(
  "two runs started by hand while a run holds the checkout are two runs, each skipped",
  (turn) =>
    step(turn) === "upgrade"
      ? { output: { outcome: "needs-owner", question: "Keep upstream's side?" } }
      : { ending: "failed" as const, detail: `no stand-in for ${step(turn)}` },
  Effect.fn(function* (workflows, world) {
    machine({ newer: true });
    const problems: Array<string> = [];
    const holder = yield* startByHand(workflows, "holder");
    yield* asked(workflows, holder, "approve");
    yield* answer(workflows, holder, "approve", { choice: "Upgrade" });
    if (Option.isNone(yield* asked(workflows, holder, "owner-1"))) {
      return ["The holder never reached the upgrade's question."];
    }
    const presses = [
      yield* startByHand(workflows, "press-1"),
      yield* startByHand(workflows, "press-2"),
    ];
    for (const pressed of presses) {
      const run = Option.getOrUndefined(
        yield* world.reaches(workflows, pressed, "skipped", "stopped", "paused"),
      );
      if (run?.detail !== `run ${holder} of upstream-upgrade holds the checkout`) {
        problems.push(`A press ended ${run?.status}: ${run?.detail}`);
      }
    }
    return problems;
  }),
);

upgradeIt(
  "asks with the one migration a Nightly adds, and says when it adds none",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false });
    const nightly = (tag: string, path: string) => {
      write(NodePath.join(m.upstream, path), "");
      git(m.upstream, "add", ".");
      git(m.upstream, "commit", "-q", "-m", tag);
      git(m.upstream, "tag", tag);
    };
    const problems: Array<string> = [];
    const asksWith = Effect.fn(function* (tag: string, scope: string) {
      const runId = yield* start(workflows, tag);
      const title = titleOf(yield* asked(workflows, runId, "approve"))?.title;
      const expected = `Upgrade the fork from ${BASE} to ${tag}? (${scope})`;
      if (title !== expected) problems.push(`It asked ${title}, not ${expected}`);
      yield* answer(workflows, runId, "approve", { choice: "Not now" });
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused");
    });
    nightly(NEWER, "README.md");
    yield* asksWith(NEWER, "1 upstream commit, no new migrations");
    nightly(LATER, "apps/server/src/persistence/Migrations/111_A.ts");
    yield* asksWith(LATER, "2 upstream commits, migration 111");
    return problems;
  }),
);

upgradeIt(
  "asks with the commits and migrations, and upgrades in one run at a time",
  (turn) =>
    step(turn) === "upgrade"
      ? { output: { outcome: "needs-owner", question: "Keep upstream's side?" } }
      : { ending: "failed" as const, detail: `no stand-in for ${step(turn)}` },
  Effect.fn(function* (workflows, world) {
    machine({ newer: true });
    const problems: Array<string> = [];
    const first = yield* start(workflows, "first");
    const expected = `Upgrade the fork from ${BASE} to ${NEWER}? (2 upstream commits, migrations 111-112)`;
    const title = titleOf(yield* asked(workflows, first, "approve"))?.title;
    if (title !== expected) problems.push(`It asked ${title}, not ${expected}`);

    // A run that only asks does not hold the next one.
    const second = yield* start(workflows, "second");
    if (Option.isNone(yield* asked(workflows, second, "approve"))) {
      problems.push("A run that only asked held the next one.");
    }

    // Both answered Upgrade, the later-started one first: it upgrades, the other stops.
    yield* answer(workflows, second, "approve", { choice: "Upgrade" });
    if (Option.isNone(yield* asked(workflows, second, "owner-1"))) {
      problems.push("The upgrade's question was never asked.");
    }
    yield* answer(workflows, first, "approve", { choice: "Upgrade" });
    const lost = Option.getOrUndefined(
      yield* world.reaches(workflows, first, "stopped", "completed", "paused"),
    );
    if (lost?.detail !== `run ${second} took the checkout first`) {
      problems.push(`The run answered second ended ${lost?.status}: ${lost?.detail}`);
    }
    const upgrades = world.turns.filter((turn) => step(turn) === "upgrade").length;
    if (upgrades !== 1) problems.push(`${upgrades} upgrade agents ran.`);

    // Upgrading and waiting on the owner: it holds the next one.
    const third = yield* start(workflows, "third");
    const skipped = Option.getOrUndefined(
      yield* world.reaches(workflows, third, "skipped", "waiting", "paused"),
    );
    if (skipped?.detail !== `run ${second} of upstream-upgrade holds the checkout`) {
      problems.push(`The third run ended ${skipped?.status}: ${skipped?.detail}`);
    }

    // Ended, it holds nothing.
    yield* answer(workflows, second, "owner-1", { choice: "Stop" });
    const stopped = Option.getOrUndefined(
      yield* world.reaches(workflows, second, "stopped", "completed", "paused"),
    );
    if (stopped?.status !== "stopped") problems.push(`Stop ended ${stopped?.status}.`);
    const fourth = yield* start(workflows, "fourth");
    if (Option.isNone(yield* asked(workflows, fourth, "approve"))) {
      problems.push("An ended run held the next one.");
    }
    yield* answer(workflows, fourth, "approve", { choice: "Not now" });
    const notNow = Option.getOrUndefined(
      yield* world.reaches(workflows, fourth, "stopped", "completed", "paused"),
    );
    if (notNow?.status !== "stopped") problems.push(`Not now ended ${notNow?.status}.`);
    return problems;
  }),
);

/** Until the run sleeps at `name` (or ends): what it is then, and its steps. */
const asleepAt = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  runId: string,
  name: string,
) {
  yield* workflows
    .waitFor(runId, (run) => run.endedAt !== null || run.detail === `sleep ${name}`)
    .pipe(Effect.timeoutOption(PATIENCE));
  return yield* workflows.get(runId);
});

/**
 * Each of the run's waits between upstream fetches, `waits` of them: asleep, the run holds no
 * install (auto-install.sh's `active_runs` counts a run that is `running` or has a `step` running),
 * and it sleeps `seconds`, durably, before it wakes.
 */
const sleepsThrough = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  runId: string,
  waits: ReadonlyArray<number>,
  seconds = 1,
) {
  const problems: Array<string> = [];
  for (const wait of waits) {
    const name = `upstream-wait-${wait}`;
    const { run, steps } = yield* asleepAt(workflows, runId, name);
    if (run.status !== "waiting" || run.detail !== `sleep ${name}`) {
      return [...problems, `At ${name} it was ${run.status}: ${run.detail}`];
    }
    const busy = steps.filter((one) => one.status === "running" && one.kind === "step");
    if (busy.length > 0) problems.push(`Asleep at ${name}, ${busy[0]?.name} was running.`);
    const sleep = steps.find((one) => one.name === name);
    const length = Date.parse(sleep?.detail ?? "") - Date.parse(sleep?.startedAt ?? "");
    if (sleep?.kind !== "sleep" || Math.abs(length - seconds * 1000) > 500) {
      problems.push(`${name} was ${sleep?.kind} until ${sleep?.detail}, from ${sleep?.startedAt}.`);
    }
    const woke = yield* workflows
      .waitFor(runId, (run) => run.detail !== `sleep ${name}`)
      .pipe(Effect.timeoutOption(PATIENCE));
    if (Option.isNone(woke)) return [...problems, `It never woke from ${name}.`];
  }
  return problems;
});

// A Mac asleep at 08:00 (v1's only run, 2026-11-24): a fetch that fails waits and tries again, and
// a server restart while it sleeps repeats no try that ended.
gradeIt(
  "tries upstream again after a fetch fails, across a restart while it sleeps, and then asks",
  () => ({}),
  Effect.fn(function* (world) {
    // A wait long enough that the first server is gone before the run wakes.
    const m = machine({ newer: true, unreachable: { tries: 2, retryAfterMs: 3000 } });
    const runId = yield* world.server(
      Effect.fn(function* (workflows) {
        const runId = yield* start(workflows, "a");
        yield* asleepAt(workflows, runId, "upstream-wait-1");
        return runId;
      }),
    );
    // The restart came while it slept: only the first try had run.
    const before = m.ssh().length;
    return yield* world.server(
      Effect.fn(function* (workflows) {
        const problems = [
          ...(before === 1 ? [] : [`Before the restart ssh ran ${before} times.`]),
          ...(yield* sleepsThrough(workflows, runId, [2], 3)),
        ];
        const question = titleOf(yield* asked(workflows, runId, "approve"));
        if (question?.title.startsWith(`Upgrade the fork from ${BASE} to ${NEWER}?`) !== true) {
          return [...problems, `It asked ${question?.title}`];
        }
        const { steps } = yield* workflows.get(runId);
        const tries = steps
          .filter((one) => one.name.startsWith("upstream-"))
          .map(
            (one) =>
              `${one.name} ${one.kind === "sleep" ? one.status : (one.result as { outcome?: string } | null)?.outcome}`,
          );
        const expected = [
          "upstream-1 failed",
          "upstream-wait-1 completed",
          "upstream-2 failed",
          "upstream-wait-2 completed",
          "upstream-3 done",
        ];
        if (JSON.stringify(tries) !== JSON.stringify(expected)) {
          problems.push(`Its tries were ${JSON.stringify(tries)}.`);
        }
        // One connection a try: none of the three repeated.
        if (m.ssh().length !== 3) problems.push(`ssh ran ${m.ssh().length} times.`);
        yield* answer(workflows, runId, "approve", { choice: "Not now" });
        return problems;
      }),
    );
  }),
);

// R4: only the fetches reach the network; a local read that fails (here git describe, with no
// Nightly tag) stops the run at once with its reason.
upgradeIt(
  "stops at once, without trying again, when a local read fails",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false });
    // The checkout too: a local `clone --no-tags -b` still copies the tag its branch is on.
    for (const repository of [m.upstream, m.origin, m.checkout]) {
      git(repository, "tag", "-d", BASE, OLDER);
    }
    const runId = yield* start(workflows, "a");
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "waiting", "paused", "skipped"),
    );
    const { steps } = yield* workflows.get(runId);
    return [
      ...(ended?.status === "stopped" &&
      ended.detail?.startsWith("could not read upstream: git describe") === true
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(steps.some((one) => one.kind === "sleep") ? ["It slept to try again."] : []),
    ];
  }),
);

// A read that fails is named, and never taken for "nothing there".
upgradeIt(
  "names the local read that failed: the checkout's, fork/main's, or the one an upgrade offer needs",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    const endsWith = function* (key: string, status: string, says: string) {
      const runId = yield* start(workflows, key);
      const run = Option.getOrUndefined(
        yield* world.reaches(workflows, runId, "stopped", "skipped", "waiting", "paused"),
      );
      if (run?.status !== status || run.detail?.includes(says) !== true) {
        problems.push(`${key}: it ended ${run?.status}: ${run?.detail}`);
      }
    };
    NodeFS.rmSync(machine({ newer: true }).checkout, { recursive: true });
    yield* endsWith("checkout", "stopped", "no fork checkout: ");
    const unread = machine({ newer: true, role: "installer" });
    NodeFS.mkdirSync(NodePath.join(unread.checkout, ".git", "fork-builds"));
    yield* endsWith("fork-main", "stopped", "could not read fork/main: could not read ");
    // Only an offer reads release/: fork/main's own build is still looked at without it.
    const built = machine({
      newer: false,
      role: "installer",
      installedFromCheckout: true,
      installed: BASE_BUILD,
    });
    write(NodePath.join(built.checkout, "release"), "");
    yield* endsWith(
      "offer",
      "skipped",
      " (no upgrade offer: could not read upstream: could not read ",
    );
    return problems;
  }),
);

// Opus r7 F3: an empty T3_FORK_UPSTREAM_RETRY_AFTER_MS ("" reads as 0) keeps the hour's wait.
upgradeIt(
  "sleeps the hour after a failed fetch when T3_FORK_UPSTREAM_RETRY_AFTER_MS is empty",
  () => ({}),
  Effect.fn(function* (workflows) {
    machine({ newer: true, unreachable: { tries: 1, retryAfterMs: "" } });
    const runId = yield* start(workflows, "a");
    yield* asleepAt(workflows, runId, "upstream-wait-1");
    // A 0 ms wait would have woken and asked by now.
    const woke = yield* workflows
      .waitFor(runId, (run) => run.detail !== "sleep upstream-wait-1")
      .pipe(Effect.timeoutOption("3 seconds"));
    return Option.isNone(woke) ? [] : [`It went on: ${woke.value.status} ${woke.value.detail}`];
  }),
);

// Opus r8 F4: an empty T3_FORK_FETCH_TIMEOUT_MS ("" reads as 0) keeps the default.
upgradeIt(
  "fetches with its own timeout when T3_FORK_FETCH_TIMEOUT_MS is empty",
  () => ({}),
  Effect.fn(function* (workflows) {
    machine({ newer: true, fetchTimeoutMs: "" });
    const runId = yield* start(workflows, "a");
    const question = titleOf(yield* asked(workflows, runId, "approve"));
    if (question?.title.startsWith(`Upgrade the fork from ${BASE} to ${NEWER}?`) !== true) {
      return [`It asked ${question?.title}`];
    }
    yield* answer(workflows, runId, "approve", { choice: "Not now" });
    return [];
  }),
);

/**
 * A run due so long ago that its question `name`, before the claim, lapses in 12 seconds: over by
 * the engine's first sweep, 15 seconds on. A Mac too busy to ask it by then gets a minute and a
 * half in a second run. Undefined when neither asked.
 */
const startLapsing = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  key: string,
  name: string,
) {
  for (const seconds of [12, 90]) {
    const dueAgo = Duration.subtract(Duration.hours(23), Duration.seconds(seconds));
    const runId = yield* start(workflows, `${key}-${seconds}`, dueAgo);
    const question = yield* Effect.raceFirst(
      asked(workflows, runId, name),
      workflows.waitFor(runId, (run) => run.endedAt !== null).pipe(Effect.as(Option.none())),
    );
    if (Option.isSome(question)) return runId;
  }
  return undefined;
});
/** The run once it ended: its question lapses within a minute and a half, and a sweep tells it. */
const lapsed = (workflows: Workflows.Workflows["Service"], runId: string) =>
  workflows
    .waitFor(runId, (run) => run.endedAt !== null)
    .pipe(Effect.timeoutOption("2 minutes"), Effect.map(Option.getOrUndefined));
// R1: the reads can end late in the day; a question before the claim still ends before the next
// morning's run asks it again, and a run already past that asks nothing.
upgradeIt(
  "ends a question before the claim an hour before the next morning's run",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    machine({ newer: true, unreachable: { tries: 1 } });
    const late = yield* startLapsing(workflows, "late", "approve");
    const problems: Array<string> = [];
    if (late === undefined) return ["It never asked."];
    const ended = yield* lapsed(workflows, late);
    const approve = (yield* workflows.get(late)).steps.find((one) => one.name === "approve");
    if (ended?.detail !== `not upgraded to ${NEWER}` || approve?.detail !== "timed out") {
      problems.push(`It ended ${ended?.status}: ${ended?.detail}; approve: ${approve?.detail}`);
    }

    // Past that hour already: it leaves the question to the next morning's run.
    const pastRun = yield* start(workflows, "past", Duration.hours(24));
    const stopped = Option.getOrUndefined(
      yield* world.reaches(workflows, pastRun, "stopped", "waiting", "paused"),
    );
    if (stopped?.status !== "stopped" || stopped.detail?.startsWith("too late to ask") !== true) {
      problems.push(`Past the hour it ended ${stopped?.status}: ${stopped?.detail}`);
    }
    return problems;
  }),
);

/** The runs' ends, once the engine's sweep, every 15 seconds, has delivered each one's timeout. */
const unanswered = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  open: ReadonlyArray<readonly [runId: string, question: string, detail: string]>,
) {
  const problems: Array<string> = [];
  for (const [runId, question, detail] of open) {
    const ended = yield* lapsed(workflows, runId);
    const asking = (yield* workflows.get(runId)).steps.find((one) => one.name === question);
    if (
      ended?.status !== "stopped" ||
      ended.detail?.startsWith(detail) !== true ||
      asking?.detail !== "timed out"
    ) {
      problems.push(
        `${question} (${asking?.detail}) ended the run ${ended?.status}: ${ended?.detail}`,
      );
    }
  }
  return problems;
});
upgradeIt(
  "declines no build whose install or build question went unanswered: the next morning asks again",
  () => ({}),
  Effect.fn(function* (workflows) {
    const m = machine({ newer: false, installed: BASE_OLDER, release: BASE_BUILD });
    recordOnly(BASE_BUILD);
    const install = yield* startLapsing(workflows, "install", "install");
    if (install === undefined) return ["No install question."];
    write(m.roleFile, "installer\n");
    const build = yield* startLapsing(workflows, "build", "build");
    if (build === undefined) return ["No build question."];
    return [
      ...(yield* unanswered(workflows, [
        [install, "install", `built ${BASE_BUILD}, not installed: `],
        [build, "build", `fork/main ${originHead().slice(0, 10)} not built`],
      ])),
      ...(yield* nothingDeclined(workflows)),
      ...(m.launches().length === 0 && m.builds().length === 0 ? [] : ["It built or launched."]),
    ];
  }),
);
upgradeIt(
  "stops at an unanswered question of the agent's, and leaves an unanswered offer to the next morning",
  () => ({ output: { outcome: "needs-owner", question: "Keep upstream's side?" } }),
  Effect.fn(function* (workflows, world) {
    const m = machine({
      newer: true,
      role: "installer",
      forkMainAhead: true,
      answerWithinMs: 5_000,
    });
    yield* workflows.storeSet("upstream-upgrade/behind-since", { base: BASE, day: "2026-11-25" });
    const offer = yield* startLapsing(workflows, "offer", "upgrade-here");
    if (offer === undefined) return ["It never offered."];
    write(m.roleFile, "upgrader\n");
    const agent = yield* start(workflows, "agent");
    yield* asked(workflows, agent, "approve");
    yield* answer(workflows, agent, "approve", { choice: "Upgrade" });
    if (Option.isNone(yield* asked(workflows, agent, "owner-1"))) return ["No agent's question."];
    return [
      ...(yield* unanswered(workflows, [
        // It goes on to the build question, which is due at the same time.
        [offer, "upgrade-here", "too late to ask: "],
        [agent, "owner-1", `the upgrade to ${NEWER} stopped at: Keep upstream's side? (`],
      ])),
      ...(world.turns.length === 1 ? [] : [`${world.turns.length} agents ran.`]),
    ];
  }),
);

// W2(a), W3: a fetch that hangs is cut off, and after its last try the run ends with the reason
// rather than pausing for good.
upgradeIt(
  "stops after its last try when a fetch over ssh never answers",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, unreachable: { tries: 99, hang: true } });
    const runId = yield* start(workflows, "a");
    const problems = yield* sleepsThrough(workflows, runId, [1, 2, 3, 4, 5, 6, 7]);
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "paused", "skipped"),
    );
    const { steps } = yield* workflows.get(runId);
    return [
      ...problems,
      ...(ended?.status === "stopped" &&
      ended.detail?.startsWith("could not fetch upstream in 8 tries, 1s apart: ") === true &&
      ended.detail.includes("no answer within 1s")
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(m.ssh().length === 8 && m.ssh().every((line) => line.includes("BatchMode=yes"))
        ? []
        : [`ssh ran as: ${JSON.stringify(m.ssh())}`]),
      // The timeout ends the fetch's whole process group, not git alone, with a SIGKILL a few
      // seconds on, as its ssh ignores SIGTERM.
      ...(yield* settled(m.sleeping)).map((pid) => `Left running: ${pid}`),
      ...(steps.some((one) => one.name === "upstream-wait-8")
        ? ["It slept after its last try."]
        : []),
    ];
  }),
);

// Q75, kept without its osascript lines (Opus r1 F5): the suite's only run that waits on a question
// across a server restart and is answered after it.
gradeIt(
  "answers a question asked before a restart, after it",
  () => ({}),
  Effect.fn(function* (world) {
    machine({ newer: false, installed: BASE_OLDER, release: BASE_BUILD });
    recordOnly(BASE_BUILD);
    const runId = yield* world.server(
      Effect.fn(function* (workflows) {
        const runId = yield* start(workflows, "a");
        yield* asked(workflows, runId, "install");
        return runId;
      }),
    );
    return yield* world.server(
      Effect.fn(function* (workflows) {
        yield* answer(workflows, runId, "install", { choice: "Not now" });
        const ended = Option.getOrUndefined(
          yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
        );
        return ended?.status === "stopped" && ended.detail?.includes("not installed") === true
          ? []
          : [`It ended ${ended?.status}: ${ended?.detail}`];
      }),
    );
  }),
);

// Lead r1: v7 drops the notify steps, so a v6 run never replays into this body. v10 adds a step,
// and v11 merges the target.
gradeIt(
  "is version 12",
  () => ({}),
  (world) => {
    const versions = world.definitions.map((definition) => definition.version);
    return Effect.succeed(
      JSON.stringify(versions) === "[12]" ? [] : [`Its versions are ${JSON.stringify(versions)}`],
    );
  },
);

upgradeIt(
  "upgrades, asks the agent's question, reviews, fixes, asks about a P1 left, then launches the install",
  (turn) => {
    switch (step(turn)) {
      case "upgrade":
        return {
          output: { outcome: "needs-owner", question: "Keep upstream's side? My pick is yes." },
        };
      case "upgrade-1":
        return { output: built("aaa111") };
      case "review-correctness":
        return {
          output: {
            findings: [
              finding("P1", "apps/server/src/a.ts"),
              finding("P1", "apps/server/src/b.ts"),
            ],
          },
        };
      case "review-simplicity":
        return {
          output: { findings: [{ ...finding("P3", "FORK.md"), line: null, verified: false }] },
        };
      case "fix":
        recordBuild(FIXED_VERSION);
        return {
          output: {
            pushedSha: "bbb222",
            verify: { knownNoise: [], newFailures: [] },
            answers: [
              { id: "C1", outcome: "open", note: "needs the owner's call" },
              // Neither blocks: a P1 fixed, and a P3 left open.
              { id: "C2", outcome: "fixed", note: "done" },
              { id: "S1", outcome: "open", note: "a matter of taste" },
            ],
          },
        };
      default:
        return { ending: "failed" as const, detail: `no stand-in for ${step(turn)}` };
    }
  },
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: VERSION, release: FIXED_VERSION });
    const runId = yield* start(workflows, "a");
    const problems: Array<string> = [];
    const answered = function* (name: string, choice: string, reason?: string) {
      const question = titleOf(yield* asked(workflows, runId, name));
      if (question === undefined) {
        problems.push(`It never asked ${name}.`);
        return { title: "", data: undefined };
      }
      yield* answer(workflows, runId, name, {
        choice,
        ...(reason === undefined ? {} : { reason }),
      });
      return question;
    };
    yield* answered("approve", "Upgrade");
    const question = (yield* answered("owner-1", "Go on", "Keep both sides.")).title;
    if (!question.includes("Keep upstream's side? My pick is yes.")) {
      problems.push(`The agent's question was asked as: ${question}`);
    }
    const blockers = (yield* answered("blockers", "Go on")).title;
    if (
      !blockers.includes("1 blocker(s)") ||
      !blockers.includes("C1 apps/server/src/a.ts: needs the owner's call")
    ) {
      problems.push(`The P1 left was asked as: ${blockers}`);
    }
    const install = yield* answered("install", "Install");
    if (!install.title.startsWith(`Install the fork build ${FIXED_VERSION} now? Every`)) {
      problems.push(`The install was asked as: ${install.title}`);
    }
    // W7: the skill's step 6 travels with the question.
    if (!JSON.stringify(install.data).includes("head -12 ~/.t3/bin/t3")) {
      problems.push(`The install question carries ${JSON.stringify(install.data)}`);
    }
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
    );
    if (ended?.status !== "completed") {
      return [...problems, `It ended ${ended?.status}: ${ended?.detail}`];
    }
    const result = ended.result as { install?: string } | null;
    if (result?.install !== `launched, not confirmed: ${m.log}`) {
      problems.push(`It returned ${JSON.stringify(result)}`);
    }
    const turns = world.turns;
    const order = turns.map(step);
    if (
      order[0] !== "upgrade" ||
      order[1] !== "upgrade-1" ||
      order.slice(2, 4).toSorted().join() !== "review-correctness,review-simplicity" ||
      order[4] !== "fix" ||
      order.length !== 5
    ) {
      problems.push(`Its agents ran as ${order.join(", ")}.`);
    }
    const first = turns[0]!;
    if (first.project !== m.checkout || first.model?.model !== "opus") {
      problems.push(`The upgrade started in ${first.project} on ${first.model?.model}.`);
    }
    // The alias means a model only while the server's catalog has it (MAIN-277).
    const resolved = resolveClaudeModelSlug(BUNDLED_CLAUDE_MODEL_CATALOG, "opus");
    if (!resolved.startsWith("claude-opus-")) {
      problems.push(`The server's catalog resolves "opus" to ${resolved}.`);
    }
    // W9, W5: the skill by path, what the workflow adds, and no review of its own.
    for (const words of [
      `Run /t3code-fork upgrade ${NEWER} steps 1-5 (${m.skill})`,
      "STOP BEFORE",
      "start no review yourself",
      "verify must exit 0",
      "with --dropped",
    ]) {
      if (!first.prompt.includes(words)) problems.push(`The upgrade's brief lacks "${words}".`);
    }
    const own = `thread-${first.key}`;
    for (const later of turns.filter((turn) => ["upgrade-1", "fix"].includes(step(turn)))) {
      if (later.thread !== own) {
        problems.push(`${step(later)} did not continue the upgrade's thread.`);
      }
    }
    if (!turns[1]!.prompt.includes("The owner answered: Keep both sides.")) {
      problems.push("The owner's answer did not reach the agent.");
    }
    for (const review of turns.filter((turn) => step(turn).startsWith("review-"))) {
      if (
        review.thread !== undefined ||
        review.model?.model !== "opus" ||
        !review.prompt.includes("show --remerge-diff bbb222") ||
        !review.prompt.includes("log -p bbb222..aaa111") ||
        !review.prompt.includes(`git diff ${BASE} bbb222^1 -- <file>`) ||
        !review.prompt.includes("submit your result only when you are done")
      ) {
        problems.push(
          `${step(review)} is not a new Opus thread reading how the merge was resolved.`,
        );
      }
    }
    for (const [name, opening, focus] of [
      [
        "review-correctness",
        "Read-only CORRECTNESS review of an upstream merge (a second reviewer covers simplicity and the owner's rules).",
        "\nLook hardest at: ",
      ],
      [
        "review-simplicity",
        "Read-only SIMPLICITY AND THE OWNER'S RULES review of an upstream merge (a second reviewer covers correctness).",
        "\nThe owner's rules: ",
      ],
    ] as const) {
      const brief = turns.find((turn) => step(turn) === name)?.prompt ?? "";
      if (!brief.startsWith(opening) || !brief.includes(focus)) {
        problems.push(`${name} was briefed for the other review: ${brief}`);
      }
    }
    const fix = turns[4]!.prompt;
    if (
      !fix.includes("C1 (P1, verified) apps/server/src/a.ts:12") ||
      !fix.includes("S1 (P3, inferred) FORK.md: ") ||
      !fix.includes("start no review yourself") ||
      !fix.includes("push it to the upgrade's branch and run verify again") ||
      !fix.includes(
        "push with the line verify prints, `git push origin <commit>:refs/heads/fork/main`",
      )
    ) {
      problems.push(`The fix brief lacks the findings, or how to push: ${fix}`);
    }
    // The installed app is the first build, not the fixed one: launched once.
    if (m.launches().length !== 1) {
      problems.push(`auto-install.sh ran ${m.launches().length} times.`);
    }
    // The claim on origin names this machine's role and this run.
    if (!m.claim().includes("role: upgrader") || !m.claim().includes(`run: ${runId}`)) {
      problems.push(`origin's claim is ${JSON.stringify(m.claim())}`);
    }
    return problems;
  }),
);

upgradeIt(
  "stops once the agent still asks after five answers",
  () => ({ output: { outcome: "needs-owner", question: "Which side?" } }),
  Effect.fn(function* (workflows, world) {
    machine({ newer: true });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    for (const round of [1, 2, 3, 4, 5]) {
      if (Option.isNone(yield* asked(workflows, runId, `owner-${round}`))) {
        return [`It never asked owner-${round}.`];
      }
      yield* answer(workflows, runId, `owner-${round}`, { choice: "Go on" });
    }
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    return ended?.status === "stopped" &&
      ended.detail === "the upgrade still asks after 5 answers: Which side?"
      ? []
      : [`It ended ${ended?.status}: ${ended?.detail}`];
  }),
);

upgradeIt(
  "with no findings goes straight to the install question, and launches nothing for a build already installed",
  // The agent reports FIXED_VERSION; build.sh built VERSION, which the install must take.
  (turn) =>
    step(turn) === "upgrade"
      ? { output: built("aaa111", FIXED_VERSION, VERSION) }
      : { output: { findings: [] } },
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: VERSION, release: VERSION });
    const runId = yield* start(workflows, "a");
    if (Option.isNone(yield* upgradeThenInstall(workflows, runId))) {
      return ["It never asked to install."];
    }
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
    );
    const result = ended?.result as { install?: string } | null | undefined;
    return [
      ...(world.turns.map(step).includes("fix") ? ["It ran a fix with no findings."] : []),
      ...(ended?.status === "completed" && result?.install === `${VERSION} is already installed`
        ? []
        : [`It ended ${ended?.status} with ${JSON.stringify(result)}`]),
      ...(m.launches().length === 0 ? [] : ["It launched auto-install.sh."]),
    ];
  }),
);

// W4: "Install build X?" never installs another build that happens to be in release/.
upgradeIt(
  "stops rather than install a release/ build other than the one asked about",
  clean,
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: BASE_BUILD });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    yield* asked(workflows, runId, "install");
    // Another build lands in release/ while the question waits.
    const release = NodePath.join(m.checkout, "release");
    NodeFS.rmSync(release, { recursive: true, force: true });
    write(NodePath.join(release, `Tundra-${FIXED_VERSION}-arm64.zip`), "");
    yield* answer(workflows, runId, "install", { choice: "Install" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
    );
    const expected = `not installed: release/ holds ${FIXED_VERSION}, not ${VERSION}; nothing launched`;
    return [
      ...(ended?.status === "stopped" && ended.detail?.includes(expected) === true
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(m.launches().length === 0 ? [] : ["It launched auto-install.sh."]),
    ];
  }),
);

// Sol r1 F3: fork-builds is the clone's; a sibling worktree's newer build of the same commit is in
// its own release/, not this checkout's.
upgradeIt(
  "asks to install the build this checkout's release/ holds, not a sibling worktree's newer one",
  (turn) => {
    if (step(turn) !== "upgrade") return { output: { findings: [] } };
    const output = built("aaa111");
    recordOnly(FIXED_VERSION);
    return { output };
  },
  Effect.fn(function* (workflows) {
    machine({ newer: true, installed: BASE_BUILD });
    const runId = yield* start(workflows, "a");
    const install = titleOf(yield* upgradeThenInstall(workflows, runId));
    return install?.title.startsWith(`Install the fork build ${VERSION} now?`) === true
      ? []
      : [`It asked ${install?.title}`];
  }),
);

// Sol r1 F2: the answer can come hours after the question.
upgradeIt(
  "stops, and claims nothing, when the project was removed while the question waited",
  clean,
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true });
    const runId = yield* start(workflows, "a");
    if (Option.isNone(yield* asked(workflows, runId, "approve"))) return ["It never asked."];
    const db = new NodeSqlite.DatabaseSync(NodePath.join(m.home, "userdata", "statev2.sqlite"));
    db.prepare("DELETE FROM projection_projects WHERE workspace_root = ?").run(m.checkout);
    db.close();
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    const stored = yield* workflows.stored("upstream-upgrade/checkout");
    return [
      ...(ended?.status === "stopped" &&
      ended.detail?.startsWith(`not upgraded: no T3 project is registered at ${m.checkout}:`) ===
        true
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(m.claim() === "" ? [] : [`origin's claim is ${JSON.stringify(m.claim())}`]),
      ...(stored.length === 0 ? [] : [`The store holds ${JSON.stringify(stored)}`]),
      ...(world.turns.length === 0 ? [] : ["It started an agent."]),
    ];
  }),
);

// Mythos r1 F3 and F5, Sol r1 F8: an unreadable database is no project, and is never created.
upgradeIt(
  "stops before asking when T3's database cannot be read, and creates none",
  clean,
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, noDatabase: true });
    const runId = yield* start(workflows, "a");
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "waiting", "completed", "paused"),
    );
    const database = NodePath.join(m.home, "userdata", "statev2.sqlite");
    return [
      ...(ended?.status === "stopped" &&
      ended.detail?.startsWith("not upgraded: could not read T3's projects: ") === true
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(NodeFS.existsSync(database) ? [`It created ${database}.`] : []),
      ...(m.claim() === "" ? [] : [`origin's claim is ${JSON.stringify(m.claim())}`]),
    ];
  }),
);

// Sol r1 F4, Mythos r1 F7, Sol r2 F3: the checkout is resolved once, so the project lookup and the
// agent both get the absolute path the server keys its projects on.
upgradeIt(
  "finds the project and starts the agent there for a relative checkout path with a trailing slash",
  clean,
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, checkoutRelative: true });
    const runId = yield* start(workflows, "a");
    const install = yield* upgradeThenInstall(workflows, runId);
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    const projects = [...new Set(world.turns.map((turn) => turn.project))];
    return [
      ...(Option.isSome(install) ? [] : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(JSON.stringify(projects) === JSON.stringify([m.checkout])
        ? []
        : [`Its agents started in ${JSON.stringify(projects)}, not ${m.checkout}.`]),
    ];
  }),
);

// install.sh copies the file into ~/.t3/workflows, where Node loads it with no repo around it and
// keeps every import, a type-only one as `import {} from`. The tsconfig beside the copy makes
// Vitest do the same (verbatimModuleSyntax); with none, it drops an unused import (LEAD-150).
effectIt.effect("loads from a folder outside the repo, as the installed copy does", () =>
  Effect.acquireRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fork-installed-"))),
    (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
  ).pipe(
    Effect.flatMap((dir) => {
      const copy = NodePath.join(dir, "upstream-upgrade.ts");
      NodeFS.copyFileSync(file, copy);
      write(
        NodePath.join(dir, "tsconfig.json"),
        JSON.stringify({ compilerOptions: { verbatimModuleSyntax: true } }),
      );
      return loadDefinitions(copy);
    }),
    Effect.map((loaded) =>
      expect(loaded.map((definition) => definition.name)).toEqual(["upstream-upgrade"]),
    ),
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
);

// Mythos r1 F4: projectAt reads the server's table by hand, so a rename upstream must fail here.
// Each part is looked for in the method it belongs to, so a change to that method's own arguments
// (an includeDeleted: true) fails too.
it("reads projection_projects as ProjectStore.ts's findActiveByWorkspaceRoot does", () => {
  const store = NodeFS.readFileSync(
    NodePath.join(import.meta.dirname, "../../apps/server/src/orchestration-v2/ProjectStore.ts"),
    "utf8",
  );
  // A method's text: from its `const` to the next one at the same indent.
  const body = (name: string) => {
    const from = store.indexOf(`\n  const ${name}`);
    expect(from).toBeGreaterThan(-1);
    const to = store.indexOf("\n  const ", from + 1);
    return store.slice(from, to === -1 ? undefined : to);
  };
  expect(body("findActiveByWorkspaceRoot")).toContain(
    "selectRows({ workspaceRoot, includeDeleted: false })",
  );
  // Ceiling: a string tripwire catches a rename or a changed argument, and the conditionals pinned
  // below, not every logic change; running the real store here was ruled out (LEAD-61).
  const select = body("selectRows");
  for (const part of [
    "FROM projection_projects",
    "...(request.includeDeleted ? [] : [sql`deleted_at IS NULL`]),",
    "sql`workspace_root = ${request.workspaceRoot}`",
  ]) {
    expect(select).toContain(part);
  }
});

// Run d3941d57: the fix round rebuilt fork/main, and the install asked for the upgrade's build.
const rebuilt =
  (pushedSha: string, fixVersion = FIXED_VERSION, fixCommit?: string) =>
  (turn: AgentTurnInput) => {
    switch (step(turn)) {
      case "upgrade":
        return { output: built("aaa111") };
      case "review-correctness":
        return { output: { findings: [finding("P3", "FORK.md")] } };
      case "fix":
        recordBuild(fixVersion, fixCommit);
        return {
          output: {
            pushedSha,
            verify: { knownNoise: [], newFailures: [] },
            answers: [{ id: "C1", outcome: "fixed", note: "done" }],
          },
        };
      default:
        return { output: { findings: [] } };
    }
  };
// Sol r2 F4: the fix round pushes again, and the checkout's origin/fork/main is left stale; the
// build and the SHA are the new head's, which only the workflow's own fetch can see.
upgradeIt(
  "installs the fix round's rebuild of fork/main, not the upgrade's build",
  (turn) => {
    if (step(turn) === "fix") {
      git(
        git(forkCheckout(), "remote", "get-url", "origin"),
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "(fork) fix",
      );
    }
    return rebuilt("aaa111")(turn);
  },
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION });
    const runId = yield* start(workflows, "a");
    const install = titleOf(yield* upgradeThenInstall(workflows, runId));
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
    );
    const result = ended?.result as { pushedSha?: string; buildVersion?: string } | undefined;
    const head = originHead();
    return [
      ...(install?.title.startsWith(`Install the fork build ${FIXED_VERSION} now?`) === true
        ? []
        : [`It asked ${install?.title}`]),
      ...(ended?.status === "completed" ? [] : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(result?.pushedSha === head && result.buildVersion === FIXED_VERSION
        ? []
        : [`It returned ${JSON.stringify(result)}, not ${head}'s ${FIXED_VERSION}`]),
      // Sol r3 F1/F2: install.sh is handed the version asked about, so it installs that zip or none.
      ...(JSON.stringify(m.launches()) === JSON.stringify([`launched --version ${FIXED_VERSION}`])
        ? []
        : [`It launched ${JSON.stringify(m.launches())}.`]),
    ];
  }),
);

// Sol r3 F6: the fetch after the fix round fails while the checkout's stale origin/fork/main has a
// matching build; the run stops rather than ask about the cached ref's build.
upgradeIt(
  "stops before the install question when the fetch after the fix round fails",
  (turn) => {
    const out = rebuilt("aaa111")(turn);
    if (step(turn) === "fix") {
      git(forkCheckout(), "remote", "set-url", "origin", "/nonexistent/origin.git");
    }
    return out;
  },
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    const { steps } = yield* workflows.get(runId);
    return [
      ...(ended?.status === "stopped" &&
      ended.detail?.startsWith("not installed: ") === true &&
      ended.detail.includes("/nonexistent/origin.git") === true
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(steps.some((one) => one.kind === "ask" && one.name === "install")
        ? ["It asked about the install."]
        : []),
      ...(m.launches().length === 0 ? [] : ["It launched auto-install.sh."]),
    ];
  }),
);

// Sol r2 F2: install.sh takes release/'s newest zip, so a newer one beside fork/main's build stops the
// run before it asks, not after.
upgradeIt(
  "stops before the install question when release/'s newest build is not the pushed fork/main's",
  (turn) => {
    const out = rebuilt("aaa111")(turn);
    if (step(turn) === "fix") {
      const zip = NodePath.join(forkCheckout(), "release", `Tundra-${LATER_BUILD}-arm64.zip`);
      write(zip, "");
      // Newer by mtime even within the same millisecond: 2100-01-01.
      NodeFS.utimesSync(zip, 4_102_444_800, 4_102_444_800);
    }
    return out;
  },
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    const expected = noBuildOf(LATER_BUILD);
    return [
      ...(ended?.status === "stopped" && ended.detail === expected
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(m.launches().length === 0 ? [] : ["It launched auto-install.sh."]),
    ];
  }),
);

upgradeIt(
  "stops before the install question when build.sh recorded no build of the pushed fork/main",
  rebuilt("aaa111", FIXED_VERSION, "ccc333"),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    const expected = noBuildOf(FIXED_VERSION);
    return [
      ...(ended?.status === "stopped" && ended.detail === expected
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(m.launches().length === 0 ? [] : ["It launched auto-install.sh."]),
    ];
  }),
);

/** The store's declines: `build` (none when null) and `sha`, exactly. */
const declined = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  sha: string,
  build: string | null,
) {
  const stored = Object.fromEntries(
    [
      ...(yield* workflows.stored("upstream-upgrade/declined-build")),
      ...(yield* workflows.stored("upstream-upgrade/declined-commit")),
    ].map((row) => [row.key, row.value]),
  );
  const expected = {
    ...(build === null ? {} : { "upstream-upgrade/declined-build": build }),
    "upstream-upgrade/declined-commit": sha,
  };
  return JSON.stringify(stored) === JSON.stringify(expected)
    ? []
    : [`The store holds ${JSON.stringify(stored)}`];
});
// Mythos r3 F2: a stop with a P1 left open names it and no install. Opus r6 F3: and declines the
// pushed commit, which an installer's next morning would offer to build without them.
/** A P1 left open and no build of what was pushed; with `push` false the agents push nothing. */
const leftAP1NoBuildBy = (push: boolean) => (turn: AgentTurnInput) => {
  switch (step(turn)) {
    case "upgrade":
      return { output: built("aaa111", VERSION, VERSION, push) };
    case "review-correctness":
      return { output: { findings: [finding("P1", "FORK.md")] } };
    case "fix":
      recordBuild(FIXED_VERSION, "ccc333");
      return {
        output: {
          pushedSha: "aaa111",
          verify: { knownNoise: [], newFailures: ["ThreadDecisions.test.ts"] },
          answers: [{ id: "C1", outcome: "open", note: "needs the owner" }],
        },
      };
    default:
      return { output: { findings: [] } };
  }
};
const leftAP1NoBuild = leftAP1NoBuildBy(true);
upgradeIt(
  "stops with the blockers and no install command when the fix round left a P1 and no build",
  leftAP1NoBuild,
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    const expected = noBuildOf(FIXED_VERSION, [
      "verify: ThreadDecisions.test.ts",
      "C1 FORK.md: needs the owner",
    ]);
    return [
      ...(ended?.status === "stopped" && ended.detail === expected
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(yield* declined(workflows, originHead(), null)),
      ...(ended?.detail?.includes("auto-install.sh") === true
        ? ["Its stop names auto-install.sh."]
        : []),
      ...(m.launches().length === 0 ? [] : ["It launched auto-install.sh."]),
    ];
  }),
);

// Opus r8 F2: agents that pushed nothing leave the commit the run started from, which is not
// theirs: the run says so before any build, names the blockers, and declines nothing.
const pushedNothing = (sha: string) =>
  `not installed: the agents pushed nothing; origin's fork/main is still ${sha}; 2 blocker(s) left: verify: ThreadDecisions.test.ts; C1 FORK.md: needs the owner`;
upgradeIt(
  "stops when the agents pushed nothing, naming the blockers, and declines nothing",
  leftAP1NoBuildBy(false),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    const stored = yield* workflows.stored("upstream-upgrade/declined");
    return [
      ...(ended?.status === "stopped" && ended.detail === pushedNothing(originHead())
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(stored.length === 0 ? [] : [`The store holds ${JSON.stringify(stored)}`]),
      ...(m.launches().length === 0 ? [] : ["It launched auto-install.sh."]),
    ];
  }),
);

// Opus r8 F3: "pushed nothing" is against the commit the checkout moved to at the answer, not the
// one the morning read: the other Mac moving fork/main in between is not the agents' push.
upgradeIt(
  "counts a fork/main moved before the answer as nothing pushed",
  leftAP1NoBuildBy(false),
  Effect.fn(function* (workflows, world) {
    machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    pushToOrigin();
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    const stored = yield* workflows.stored("upstream-upgrade/declined");
    return [
      ...(ended?.status === "stopped" && ended.detail === pushedNothing(originHead())
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(stored.length === 0 ? [] : [`The store holds ${JSON.stringify(stored)}`]),
    ];
  }),
);

// Opus r9 F2: with no blockers too, a run whose agents pushed nothing installs nothing.
upgradeIt(
  "stops when the agents pushed nothing and left no blockers, asking nothing",
  (turn) =>
    step(turn) === "upgrade"
      ? { output: built("aaa111", VERSION, VERSION, false) }
      : { output: { findings: [] } },
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    const { steps } = yield* workflows.get(runId);
    const expected = `not installed: the agents pushed nothing; origin's fork/main is still ${originHead()}`;
    return [
      ...(ended?.status === "stopped" && ended.detail === expected
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(steps.some((one) => one.kind === "ask" && one.name === "install")
        ? ["It asked about the install."]
        : []),
      ...(yield* nothingDeclined(workflows)),
      ...(m.launches().length === 0 ? [] : ["It launched auto-install.sh."]),
    ];
  }),
);

// Mythos r4 F4, Opus r4 F4: a build stopped at the blockers question, answered Stop or not answered,
// is declined with its commit, so neither the next morning's retry nor an installer's build question,
// which would not name them, offers it.
const leftAP1 = (turn: AgentTurnInput) => {
  switch (step(turn)) {
    case "upgrade":
      return { output: built("aaa111") };
    case "review-correctness":
      return { output: { findings: [finding("P1", "FORK.md")] } };
    case "fix":
      recordBuild(FIXED_VERSION);
      return {
        output: {
          pushedSha: "aaa111",
          verify: { knownNoise: [], newFailures: [] },
          answers: [{ id: "C1", outcome: "open", note: "needs the owner" }],
        },
      };
    default:
      return { output: { findings: [] } };
  }
};
const blockersStop = (sha: string) =>
  `not installed: 1 blocker(s) left on ${sha}; build ${FIXED_VERSION} is not offered again`;
upgradeIt(
  "declines the build and its commit when the blockers question is answered Stop",
  leftAP1,
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    if (Option.isNone(yield* asked(workflows, runId, "blockers"))) return ["It never asked."];
    yield* answer(workflows, runId, "blockers", { choice: "Stop" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    return [
      ...(ended?.status === "stopped" && ended.detail === blockersStop(originHead())
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(yield* declined(workflows, originHead(), FIXED_VERSION)),
      // LEAD-68: no install command while blockers are open.
      ...(ended?.detail?.includes("auto-install.sh") === true
        ? ["Its stop names auto-install.sh."]
        : []),
      ...(m.launches().length === 0 ? [] : ["It launched auto-install.sh."]),
    ];
  }),
);

upgradeIt(
  "declines the build and its commit when the blockers question is not answered",
  leftAP1,
  Effect.fn(function* (workflows) {
    const m = machine({
      newer: true,
      installed: BASE_BUILD,
      release: FIXED_VERSION,
      answerWithinMs: 5_000,
    });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    if (Option.isNone(yield* asked(workflows, runId, "blockers"))) return ["It never asked."];
    // The engine's sweep, every 15 seconds, delivers the timeout.
    const ended = Option.getOrUndefined(
      yield* workflows
        .waitFor(runId, (run) => run.endedAt !== null)
        .pipe(Effect.timeoutOption(PATIENCE)),
    );
    const blockers = (yield* workflows.get(runId)).steps.find((one) => one.name === "blockers");
    return [
      ...(ended?.status === "stopped" &&
      ended.detail === blockersStop(originHead()) &&
      blockers?.detail === "timed out"
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}; blockers: ${blockers?.detail}`]),
      ...(yield* declined(workflows, originHead(), FIXED_VERSION)),
      // LEAD-68: no install command while blockers are open.
      ...(ended?.detail?.includes("auto-install.sh") === true
        ? ["Its stop names auto-install.sh."]
        : []),
      ...(m.launches().length === 0 ? [] : ["It launched auto-install.sh."]),
    ];
  }),
);

// Mythos r6 F4: an empty window ("" reads as 0) is no window at all: the question keeps its 23 hours.
upgradeIt(
  "keeps a question's 23 hours when T3_FORK_ANSWER_WITHIN_MS is empty",
  leftAP1,
  Effect.fn(function* (workflows) {
    machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION, answerWithinMs: "" });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    if (Option.isNone(yield* asked(workflows, runId, "blockers"))) return ["It never asked."];
    // Past the engine's 15-second sweep, which would deliver a timeout already due.
    const ended = yield* workflows
      .waitFor(runId, (run) => run.endedAt !== null)
      .pipe(Effect.timeoutOption("20 seconds"));
    if (Option.isSome(ended)) return [`It ended: ${ended.value.detail}`];
    yield* answer(workflows, runId, "blockers", { choice: "Stop" });
    return [];
  }),
);

// Mythos r7 F1, Opus r7 F1: origin unreadable after the fix round. The stop still names the blockers.
// Mythos r8 F1 = Opus r8 F1: the agents push from the checkout, so its tracking ref holds their
// commit though the fetch fails; that commit and its build are declined. Mythos r9 F1-F2, Opus r9
// F1: and each other branch of that path.
/** `standIn`, with origin unreadable once its fix round ran `first` (git arguments) in the checkout. */
const unreadableAfterFix =
  (standIn: Case["scenarios"][number]["agent"], ...first: ReadonlyArray<ReadonlyArray<string>>) =>
  (turn: AgentTurnInput) => {
    const out = standIn(turn);
    if (step(turn) === "fix") {
      for (const args of first) git(forkCheckout(), ...args);
      git(forkCheckout(), "remote", "set-url", "origin", "/nonexistent/origin.git");
    }
    return out;
  };
// The push from the checkout, as the agents make it, leaves its tracking ref on their commit.
const FETCH = ["fetch", "-q", "origin", "fork/main"];
/** The checkout's tracking ref: the commit the agents pushed from it. */
const trackedHead = () => git(forkCheckout(), "rev-parse", "origin/fork/main");
/** `ended`'s problems unless it is the unreadable-origin stop, after git's own text, ending `end`. */
const unreadableStop = (
  ended: { status: string; detail: string | null } | undefined,
  end: string,
) =>
  ended?.status === "stopped" &&
  ended.detail?.startsWith("not installed: could not read fork/main: ") === true &&
  ended.detail.endsWith(end)
    ? []
    : [`It ended ${ended?.status}: ${ended?.detail}`];
/** The run, answered Upgrade, to its end; and what it launched. */
const upgradeToEnd = Effect.fn(function* (workflows: Workflows.Workflows["Service"], world: World) {
  const m = machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION });
  const runId = yield* start(workflows, "a");
  yield* asked(workflows, runId, "approve");
  yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
  const ended = Option.getOrUndefined(
    yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
  );
  return { ended, launched: m.launches().length === 0 ? [] : ["It launched auto-install.sh."] };
});
const nothingDeclined = Effect.fn(function* (workflows: Workflows.Workflows["Service"]) {
  const stored = yield* workflows.stored("upstream-upgrade/declined");
  return stored.length === 0 ? [] : [`The store holds ${JSON.stringify(stored)}`];
});
const P1_LEFT = "; 1 blocker(s) left: C1 FORK.md: needs the owner";
upgradeIt(
  "names the blockers and declines what was pushed when fork/main cannot be read after the fix round",
  unreadableAfterFix(leftAP1, FETCH),
  Effect.fn(function* (workflows, world) {
    const { ended, launched } = yield* upgradeToEnd(workflows, world);
    const pushed = trackedHead();
    return [
      ...unreadableStop(ended, `${P1_LEFT}; fork/main ${pushed} is not offered again`),
      ...(yield* declined(workflows, pushed, FIXED_VERSION)),
      ...launched,
    ];
  }),
);
upgradeIt(
  "declines only the commit when fork/main cannot be read after a fix round that left no build",
  unreadableAfterFix(leftAP1NoBuild, FETCH),
  Effect.fn(function* (workflows, world) {
    const { ended, launched } = yield* upgradeToEnd(workflows, world);
    const pushed = trackedHead();
    const left =
      "; 2 blocker(s) left: verify: ThreadDecisions.test.ts; C1 FORK.md: needs the owner";
    return [
      ...unreadableStop(ended, `${left}; fork/main ${pushed} is not offered again`),
      ...(yield* declined(workflows, pushed, null)),
      ...launched,
    ];
  }),
);
// The stand-in's push lands in origin alone, so the tracking ref stays on the starting commit.
upgradeIt(
  "declines nothing when fork/main cannot be read and the checkout's tracking ref has not moved",
  unreadableAfterFix(leftAP1),
  Effect.fn(function* (workflows, world) {
    const { ended, launched } = yield* upgradeToEnd(workflows, world);
    return [...unreadableStop(ended, P1_LEFT), ...(yield* nothingDeclined(workflows)), ...launched];
  }),
);
upgradeIt(
  "declines nothing when neither origin nor the checkout's tracking ref can be read",
  unreadableAfterFix(leftAP1, FETCH, ["update-ref", "-d", "refs/remotes/origin/fork/main"]),
  Effect.fn(function* (workflows, world) {
    const { ended, launched } = yield* upgradeToEnd(workflows, world);
    return [...unreadableStop(ended, P1_LEFT), ...(yield* nothingDeclined(workflows)), ...launched];
  }),
);
upgradeIt(
  "declines nothing when fork/main cannot be read after a fix round that left no blockers",
  unreadableAfterFix(rebuilt("aaa111"), FETCH),
  Effect.fn(function* (workflows, world) {
    const { ended, launched } = yield* upgradeToEnd(workflows, world);
    return [
      ...(ended?.status === "stopped" &&
      ended.detail?.startsWith("not installed: could not read fork/main: ") === true &&
      !ended.detail.includes("blocker") &&
      !ended.detail.includes("not offered again")
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(yield* nothingDeclined(workflows)),
      ...launched,
    ];
  }),
);

// Opus r5 F1: on the installer's path the next run offers fork/main's commit to build, not a build.
// An installer's Upgrade here, then `refuse` answered `choice` (none: the run stops by itself); the
// next morning, after Wait, fork/main's commit is not offered to build.
const installerDeclines = (
  stopped: () => string,
  refuse?: { readonly step: string; readonly choice: string },
) =>
  Effect.fn(function* (workflows: Workflows.Workflows["Service"], world: World) {
    machine({
      newer: true,
      role: "installer",
      forkMainAhead: true,
      installed: BASE_BUILD,
      release: VERSION,
    });
    const first = yield* start(workflows, "first");
    if (Option.isNone(yield* asked(workflows, first, "build")))
      return ["The first run never asked."];
    const runId = yield* start(workflows, "next", Duration.days(-1));
    if (Option.isNone(yield* asked(workflows, runId, "upgrade-here"))) return ["It never offered."];
    yield* answer(workflows, runId, "upgrade-here", { choice: "Upgrade here" });
    if (refuse !== undefined) {
      if (Option.isNone(yield* asked(workflows, runId, refuse.step))) {
        return [`It never asked ${refuse.step}.`];
      }
      yield* answer(workflows, runId, refuse.step, { choice: refuse.choice });
    }
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    const problems: Array<string> = [];
    if (ended?.detail !== stopped()) problems.push(`It ended ${ended?.status}: ${ended?.detail}`);
    const later = yield* start(workflows, "later", Duration.days(-2));
    if (Option.isNone(yield* asked(workflows, later, "upgrade-here"))) {
      return [...problems, "The next morning it did not offer the upgrade."];
    }
    yield* answer(workflows, later, "upgrade-here", { choice: "Wait" });
    // A build question instead leaves it waiting: no state below for ten seconds.
    const quiet = Option.getOrUndefined(
      yield* world.reaches(workflows, later, "skipped", "stopped", "paused"),
    );
    if (quiet?.detail !== `fork/main ${originHead().slice(0, 10)} was declined`) {
      problems.push(`The next morning ended ${quiet?.status}: ${quiet?.detail}`);
    }
    return problems;
  });
upgradeIt(
  "as an installer, a Stop at the blockers question is not offered again as fork/main's build",
  leftAP1,
  installerDeclines(() => blockersStop(originHead()), { step: "blockers", choice: "Stop" }),
);
upgradeIt(
  "as an installer, a P1 left with no build is not offered again as fork/main's build",
  leftAP1NoBuild,
  installerDeclines(() =>
    noBuildOf(FIXED_VERSION, ["verify: ThreadDecisions.test.ts", "C1 FORK.md: needs the owner"]),
  ),
);
upgradeIt(
  "as an installer, a Not now to the install is not offered again as fork/main's build",
  clean,
  installerDeclines(
    () =>
      `built ${VERSION}, not installed: run scripts/fork/auto-install.sh --version ${VERSION} to install it`,
    { step: "install", choice: "Not now" },
  ),
);

upgradeIt(
  "stops before the install question when build.sh's record of the pushed fork/main is not a fork version",
  rebuilt("aaa111", "0.1.12-nightly.20261125.5150"),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: BASE_BUILD, release: FIXED_VERSION });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    const expected = noBuildOf("0.1.12-nightly.20261125.5150");
    return [
      ...(ended?.status === "stopped" && ended.detail === expected
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(m.launches().length === 0 ? [] : ["It launched auto-install.sh."]),
    ];
  }),
);

// W8: a build version that is not a fork version is never asked about or installed.
upgradeIt(
  "pauses on a build version that is not a fork version",
  (turn) =>
    step(turn) === "upgrade"
      ? { output: built("aaa111", "0.1.12-nightly.20261125.5150") }
      : { output: { findings: [] } },
  Effect.fn(function* (workflows, world) {
    machine({ newer: true });
    const runId = yield* start(workflows, "a");
    yield* asked(workflows, runId, "approve");
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "paused", "completed", "stopped"),
    );
    return [
      ...(ended?.status === "paused" && ended.detail?.includes("buildVersion") === true
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(world.turns.map(step).some((name) => name.startsWith("review-"))
        ? ["It reviewed a build with a bad version."]
        : []),
    ];
  }),
);

// Q77: an installer machine builds and installs reviewed fork/main; it never upgrades or pushes.
upgradeIt(
  "as an installer, asks to build fork/main when the Fork app is not built from it, then builds and launches the install",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({
      newer: true,
      role: "installer",
      forkMainAhead: true,
      installedFromCheckout: true,
      installed: BASE_BUILD,
    });
    const head = git(m.origin, "rev-parse", "fork/main");
    const short = head.slice(0, 10);
    const old = git(m.checkout, "rev-parse", "HEAD");
    const runId = yield* start(workflows, "a");
    const problems: Array<string> = [];
    const question = titleOf(yield* asked(workflows, runId, "build"));
    const expected = `Build and install fork/main ${short} (upstream ${BASE})? Tundra is ${BASE_BUILD}, built from ${old.slice(0, 10)}.`;
    if (question?.title.startsWith(expected) !== true) {
      return [`It asked ${question?.title}, not ${expected}`];
    }
    yield* answer(workflows, runId, "build", { choice: "Build" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
    );
    const result = ended?.result as
      | { forkMain?: string; buildVersion?: string; install?: string }
      | null
      | undefined;
    if (
      ended?.status !== "completed" ||
      result?.forkMain !== head ||
      result.buildVersion !== INSTALLER_BUILD ||
      result.install !== `launched, not confirmed: ${m.log}`
    ) {
      problems.push(`It ended ${ended?.status}: ${ended?.detail} ${JSON.stringify(result)}`);
    }
    // Built from fork/main's head, in the checkout moved there.
    if (git(m.checkout, "rev-parse", "HEAD") !== head) problems.push("The checkout did not move.");
    if (git(m.checkout, "symbolic-ref", "--short", "HEAD") !== "fork/main") {
      problems.push("The checkout left fork/main.");
    }
    if (JSON.stringify(m.builds()) !== JSON.stringify([head])) {
      problems.push(`build.sh built ${JSON.stringify(m.builds())}.`);
    }
    if (m.launches().length !== 1) problems.push(`It launched ${m.launches().length} times.`);
    // No agent, so no upgrade, review or push; and it fetched only.
    if (world.turns.length > 0) problems.push(`It started ${world.turns.map(step).join(", ")}.`);
    if (git(m.origin, "rev-parse", "fork/main") !== head)
      problems.push("origin's fork/main moved.");
    const { steps } = yield* workflows.get(runId);
    // Its first sighting of fork/main behind: no upgrade offered yet.
    if (steps.some((one) => one.name === "approve" || one.name === "upgrade-here")) {
      problems.push("It offered the upstream upgrade.");
    }
    return problems;
  }),
);

upgradeIt(
  "as an installer, stops when build.sh leaves no build or another app's, and launches nothing",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    for (const [left, makes] of [
      ["no build", ""],
      ["9.9", "mkdir -p release\n: >release/Tundra-9.9-arm64.zip\n"],
    ] as const) {
      const m = machine({ newer: false, role: "installer" });
      write(NodePath.join(m.origin, "scripts/fork/build.sh"), `#!/bin/sh\n${makes}`);
      git(m.origin, "commit", "-q", "-am", "(fork) another build.sh");
      // As in a clone whose first fetch of the branch is this run's: its reflog starts from zeros.
      git(m.checkout, "update-ref", "-d", "refs/remotes/origin/fork/main");
      const runId = yield* start(workflows, left);
      const title = titleOf(yield* asked(workflows, runId, "build"))?.title;
      if (title?.includes("? Tundra is not installed. Every") !== true) {
        problems.push(`It asked ${title}`);
      }
      yield* answer(workflows, runId, "build", { choice: "Build" });
      const run = Option.getOrUndefined(
        yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
      );
      if (
        run?.status !== "stopped" ||
        run.detail !== `not built: build.sh left ${left} in release/`
      ) {
        problems.push(`With ${left} it ended ${run?.status}: ${run?.detail}`);
      }
      if (m.launches().length > 0) problems.push(`With ${left} it launched.`);
    }
    return problems;
  }),
);

// The store's claim can land without its step's record, when the server ends between them: the
// replay finds its own run as the owner, and goes on.
upgradeIt(
  "as an installer, builds in one run of two answered Build: the one that holds the checkout",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, role: "installer", forkMainAhead: true });
    const first = yield* start(workflows, "first");
    if (Option.isNone(yield* asked(workflows, first, "build"))) return ["The first never asked."];
    const second = yield* start(workflows, "second");
    if (Option.isNone(yield* asked(workflows, second, "build"))) return ["The second never asked."];
    yield* workflows.storeSet("upstream-upgrade/checkout", first);
    const problems: Array<string> = [];
    for (const [runId, status, detail] of [
      [second, "stopped", `run ${first} took the checkout first`],
      [first, "completed", null],
    ] as const) {
      yield* answer(workflows, runId, "build", { choice: "Build" });
      const ended = Option.getOrUndefined(
        yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
      );
      if (ended?.status !== status || (detail !== null && ended.detail !== detail)) {
        problems.push(`It ended ${ended?.status}: ${ended?.detail}`);
      }
    }
    if (m.builds().length !== 1) problems.push(`It built ${m.builds().length} times.`);
    return problems;
  }),
);

upgradeIt(
  "as an installer, stays quiet when the Fork app is built from fork/main's head",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({
      newer: true,
      role: "installer",
      installedFromCheckout: true,
      installed: BASE_BUILD,
    });
    const head = git(m.origin, "rev-parse", "fork/main");
    const runId = yield* start(workflows, "a");
    const run = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "skipped", "stopped", "paused", "waiting"),
    );
    return [
      ...(run?.status === "skipped" &&
      run.detail === `Tundra ${BASE_BUILD} is fork/main's ${head.slice(0, 10)}`
        ? []
        : [`It ended ${run?.status}: ${run?.detail}`]),
      ...(m.builds().length === 0 ? [] : ["It built."]),
    ];
  }),
);

upgradeIt(
  "as an installer, stops without building when the checkout has changes, a local commit, or is on another branch",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, role: "installer", forkMainAhead: true });
    const old = git(m.checkout, "rev-parse", "HEAD");
    const problems: Array<string> = [];
    const builtAfter = function* (key: string) {
      const runId = yield* start(workflows, key);
      if (Option.isNone(yield* asked(workflows, runId, "build"))) return undefined;
      yield* answer(workflows, runId, "build", { choice: "Build" });
      return Option.getOrUndefined(
        yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
      );
    };

    write(NodePath.join(m.checkout, "FORK.md"), "an edit\n");
    const dirty = yield* builtAfter("dirty");
    if (dirty?.detail?.startsWith(`not built: ${m.checkout} has changes: M FORK.md`) !== true) {
      problems.push(`With an edit it ended ${dirty?.status}: ${dirty?.detail}`);
    }
    git(m.checkout, "checkout", "-q", "FORK.md");

    // Committed but never pushed: origin's fork/main never held it.
    write(NodePath.join(m.checkout, "FORK.md"), "a commit\n");
    git(m.checkout, "commit", "-q", "-am", "mine");
    const local = git(m.checkout, "rev-parse", "HEAD");
    const committed = yield* builtAfter("committed");
    if (
      committed?.detail !==
      `not built: ${m.checkout}'s fork/main has 1 commit(s) origin never held, the first ${local.slice(0, 10)}: push or move them first, or origin's reflog no longer holds these (expired after 30 days); if they are an old fork/main, \`git -C ${m.checkout} reset --hard origin/fork/main\` is safe`
    ) {
      problems.push(`With a local commit it ended ${committed?.status}: ${committed?.detail}`);
    }
    if (git(m.checkout, "rev-parse", "HEAD") !== local) problems.push("The local commit was lost.");
    git(m.checkout, "reset", "-q", "--hard", old);

    git(m.checkout, "checkout", "-q", "-b", "mine");
    const elsewhere = yield* builtAfter("elsewhere");
    if (elsewhere?.detail !== `not built: ${m.checkout} is on mine, not fork/main`) {
      problems.push(`On another branch it ended ${elsewhere?.status}: ${elsewhere?.detail}`);
    }
    return [
      ...problems,
      ...(git(m.checkout, "rev-parse", "HEAD") === old ? [] : ["The checkout moved."]),
      ...(m.builds().length === 0 ? [] : ["It built."]),
      ...(m.launches().length === 0 ? [] : ["It launched."]),
    ];
  }),
);

// R2: a head origin's reflog has forgotten (its entries expire) still moves when origin's fork/main
// contains it: no commit of it is one origin never held.
upgradeIt(
  "as an installer, builds from a head origin's fork/main contains once its reflog has forgotten it",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, role: "installer", forkMainAhead: true });
    // fork/main moved on twice, and the reflog of the first move is gone: only the second's is left.
    git(m.checkout, "fetch", "-q", "origin", "fork/main");
    NodeFS.rmSync(
      NodePath.join(m.checkout, ".git", "logs", "refs", "remotes", "origin", "fork", "main"),
    );
    write(NodePath.join(m.origin, "FORK.md"), "fork, reviewed again\n");
    git(m.origin, "commit", "-q", "-am", "(fork) a third change");
    const head = git(m.origin, "rev-parse", "fork/main");
    const runId = yield* start(workflows, "a");
    if (Option.isNone(yield* asked(workflows, runId, "build"))) return ["It never asked."];
    yield* answer(workflows, runId, "build", { choice: "Build" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    return [
      ...(ended?.status === "completed" ? [] : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(git(m.checkout, "rev-parse", "HEAD") === head ? [] : ["The checkout did not move."]),
      ...(JSON.stringify(m.builds()) === JSON.stringify([head])
        ? []
        : [`It built ${JSON.stringify(m.builds())}.`]),
    ];
  }),
);

upgradeIt(
  "as an installer, asks no more about a fork/main commit answered Not now, and asks about a newer one",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: false, role: "installer", forkMainAhead: true });
    const problems: Array<string> = [];
    const first = yield* start(workflows, "first");
    if (Option.isNone(yield* asked(workflows, first, "build"))) return ["It never asked."];
    yield* answer(workflows, first, "build", { choice: "Not now" });
    yield* world.reaches(workflows, first, "stopped", "completed", "paused");

    const head = git(m.origin, "rev-parse", "fork/main");
    const second = yield* start(workflows, "second");
    const quiet = Option.getOrUndefined(
      yield* world.reaches(workflows, second, "skipped", "waiting", "paused"),
    );
    if (quiet?.detail !== `fork/main ${head.slice(0, 10)} was declined`) {
      problems.push(`After Not now it ended ${quiet?.status}: ${quiet?.detail}`);
    }

    write(NodePath.join(m.origin, "FORK.md"), "fork, reviewed again\n");
    git(m.origin, "commit", "-q", "-am", "(fork) a third change");
    const newer = git(m.origin, "rev-parse", "fork/main").slice(0, 10);
    const third = yield* start(workflows, "third");
    const question = titleOf(yield* asked(workflows, third, "build"));
    if (question?.title.startsWith(`Build and install fork/main ${newer} `) !== true) {
      problems.push(`For a newer commit it asked ${question?.title}`);
    }
    yield* answer(workflows, third, "build", { choice: "Not now" });
    return [...problems, ...(m.builds().length === 0 ? [] : ["It built."])];
  }),
);

// C1: with no role, or a wrong one, it neither upgrades nor installs.
upgradeIt(
  "stops when no role is recorded, or one that names neither role, or none can be read",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    for (const [role, says] of [
      [null, "none is recorded in "],
      ["builder", 'holds "builder", not upgrader or installer'],
      // A role that is there and unreadable: naming one at the next install would not mend it.
      ["a folder", "no role: Error: EISDIR"],
    ] as const) {
      const { roleFile } = machine({ newer: true, role: role === "a folder" ? null : role });
      if (role === "a folder") NodeFS.mkdirSync(roleFile);
      const runId = yield* start(workflows, String(role));
      const ended = Option.getOrUndefined(
        yield* world.reaches(workflows, runId, "stopped", "waiting", "paused", "skipped"),
      );
      if (ended?.status !== "stopped" || ended.detail?.includes(says) !== true) {
        problems.push(`With ${role} it ended ${ended?.status}: ${ended?.detail}`);
      }
      if ((yield* workflows.get(runId)).steps.some((one) => one.name === "checkout")) {
        problems.push(`With ${role} it went on to the checkout.`);
      }
    }
    return problems;
  }),
);

/** The run's step `name`'s result, as step.try records it. */
const attempt = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  runId: string,
  name: string,
) {
  const { steps } = yield* workflows.get(runId);
  return steps.find((one) => one.name === name)?.result as
    | { outcome?: string; reason?: string }
    | null
    | undefined;
});

// The installer's offer (FORK.md, "Roles"): a run on an earlier day must have seen fork/main behind,
// so the upgrader had that morning's run and its question first.
upgradeIt(
  "as an installer, offers the upgrade only once an earlier day's run saw fork/main behind",
  () => ({}),
  Effect.fn(function* (workflows) {
    machine({ newer: true, role: "installer", forkMainAhead: true });
    const problems: Array<string> = [];
    const first = yield* start(workflows, "first");
    if (Option.isNone(yield* asked(workflows, first, "build")))
      return ["The first run never asked."];
    if ((yield* workflows.get(first)).steps.some((one) => one.name === "upgrade-here")) {
      problems.push("The first run offered the upgrade.");
    }
    const next = yield* start(workflows, "next", Duration.days(-1));
    const title = titleOf(yield* asked(workflows, next, "upgrade-here"))?.title ?? "";
    const runTitle = (yield* workflows.get(next)).run.title;
    if (runTitle !== `The personal Mac hasn't upgraded to nightly ${NEWER}. Upgrade here?`) {
      problems.push(`The next day's run is titled "${runTitle}"`);
    }
    for (const words of [
      `The personal Mac hasn't upgraded the fork: fork/main has been on ${BASE} since `,
      `Upgrade here from ${BASE} to ${NEWER}? (2 upstream commits, migrations 111-112) This Mac merges it, verifies, runs the Fable and Opus reviews`,
    ]) {
      if (!title.includes(words)) problems.push(`The next day it asked "${title}"`);
    }
    return problems;
  }),
);

// Run now (FORK.md): a run started by hand offers the upgrade the day it first sees fork/main behind,
// and the 08:00 run after it still waits for an earlier day's sighting.
upgradeIt(
  "as an installer, a run started by hand offers the upgrade at once, and the 08:00 run still waits",
  () => ({}),
  Effect.fn(function* (workflows) {
    machine({ newer: true, role: "installer", forkMainAhead: true });
    const problems: Array<string> = [];
    const pressed = yield* startByHand(workflows, "pressed");
    const title = titleOf(yield* asked(workflows, pressed, "upgrade-here"))?.title ?? "";
    const expected = `fork/main is on ${BASE}, first seen behind today. Upgrade here from ${BASE} to ${NEWER}? (2 upstream commits, migrations 111-112)`;
    if (!title.startsWith(expected)) problems.push(`By hand it asked "${title}"`);
    const runTitle = (yield* workflows.get(pressed)).run.title;
    if (runTitle !== `Nightly ${NEWER} is out. Upgrade here?`) {
      problems.push(`By hand the run is titled "${runTitle}"`);
    }
    problems.push(...(yield* lastsFromPress(workflows, pressed, "upgrade-here")));
    const morning = yield* start(workflows, "morning");
    if (Option.isNone(yield* asked(workflows, morning, "build"))) {
      problems.push("The 08:00 run never asked.");
    }
    if ((yield* workflows.get(morning)).steps.some((one) => one.name === "upgrade-here")) {
      problems.push("The 08:00 run offered the upgrade the day fork/main was first seen behind.");
    }
    return problems;
  }),
);

upgradeIt(
  "as an installer, Upgrade here claims origin, moves the checkout, upgrades, reviews with Fable and Opus, and launches the install",
  clean,
  Effect.fn(function* (workflows, world) {
    const m = machine({
      newer: true,
      role: "installer",
      forkMainAhead: true,
      installed: BASE_BUILD,
      release: VERSION,
    });
    const head = git(m.origin, "rev-parse", "fork/main");
    const first = yield* start(workflows, "first");
    if (Option.isNone(yield* asked(workflows, first, "build")))
      return ["The first run never asked."];
    const runId = yield* start(workflows, "next", Duration.days(-1));
    if (Option.isNone(yield* asked(workflows, runId, "upgrade-here"))) return ["It never offered."];
    yield* answer(workflows, runId, "upgrade-here", { choice: "Upgrade here" });
    if (Option.isNone(yield* asked(workflows, runId, "install"))) {
      return [`It never asked to install: ${JSON.stringify((yield* workflows.get(runId)).run)}`];
    }
    yield* answer(workflows, runId, "install", { choice: "Install" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
    );
    const problems: Array<string> = [];
    if (ended?.status !== "completed") problems.push(`It ended ${ended?.status}: ${ended?.detail}`);
    if (!m.claim().includes("role: installer") || !m.claim().includes(`run: ${runId}`)) {
      problems.push(`origin's claim is ${JSON.stringify(m.claim())}`);
    }
    if (git(m.checkout, "rev-parse", "HEAD") !== head) problems.push("The checkout did not move.");
    const models = Object.fromEntries(world.turns.map((turn) => [step(turn), turn.model?.model]));
    const expected = {
      upgrade: "opus",
      "review-correctness": "claude-fable-5-2",
      "review-simplicity": "opus",
    };
    if (JSON.stringify(models) !== JSON.stringify(expected)) {
      problems.push(`Its agents ran on ${JSON.stringify(models)}.`);
    }
    if (m.launches().length !== 1) problems.push(`It launched ${m.launches().length} times.`);
    return problems;
  }),
);

upgradeIt(
  "as an installer, Wait goes on to the build question and asks again the next morning",
  () => ({}),
  Effect.fn(function* (workflows) {
    machine({ newer: true, role: "installer", forkMainAhead: true });
    const problems: Array<string> = [];
    const first = yield* start(workflows, "first");
    if (Option.isNone(yield* asked(workflows, first, "build")))
      return ["The first run never asked."];
    const second = yield* start(workflows, "second", Duration.days(-1));
    if (Option.isNone(yield* asked(workflows, second, "upgrade-here")))
      return ["It never offered."];
    yield* answer(workflows, second, "upgrade-here", { choice: "Wait" });
    if (Option.isNone(yield* asked(workflows, second, "build"))) {
      problems.push("After Wait it never asked to build.");
    } else {
      yield* answer(workflows, second, "build", { choice: "Not now" });
    }
    const third = yield* start(workflows, "third", Duration.days(-2));
    if (Option.isNone(yield* asked(workflows, third, "upgrade-here"))) {
      problems.push("The next morning it did not offer again.");
    }
    return problems;
  }),
);

// A claim holds from its base, and to its target once its upgrade pushed: its fix round may push
// again. A night of this Mac's is another workflow's run, so its claim holds a run by hand off too.
upgradeIt(
  "skips a Nightly the work Mac or a night claimed, from fork/main's base or to it",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    const theirs = { role: "installer", run: "work-run", hoursAgo: 1 } as const;
    const night = { role: "upgrader", run: "a-night", hoursAgo: 1 } as const;
    const done = { base: OLDER, target: BASE };
    for (const [key, begin, claim, words] of [
      ["from", start, theirs, `work Mac is upgrading from ${BASE} to ${NEWER}`],
      ["to", start, { ...theirs, ...done }, `work Mac is upgrading from ${OLDER} to ${BASE}`],
      ["night", startByHand, night, `personal Mac is upgrading from ${BASE} to ${NEWER}`],
      [
        "night, to",
        startByHand,
        { ...night, ...done },
        `personal Mac is upgrading from ${OLDER} to ${BASE}`,
      ],
    ] as const) {
      const m = machine({ newer: true });
      yield* claimed(m.origin, claim);
      const runId = yield* begin(workflows, key);
      const run = Option.getOrUndefined(
        yield* world.reaches(workflows, runId, "skipped", "stopped", "waiting", "paused"),
      );
      if (
        run?.status !== "skipped" ||
        run.detail !== `the ${words} (claimed 1h ago, run ${claim.run})`
      ) {
        problems.push(`A claim ${key} the base: it ended ${run?.status}: ${run?.detail}`);
      }
    }
    return [...problems, ...(world.turns.length === 0 ? [] : ["It started an agent."])];
  }),
);

upgradeIt(
  "of two claims within seconds, one wins",
  clean,
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true });
    const problems: Array<string> = [];
    const runId = yield* start(workflows, "a");
    if (Option.isNone(yield* asked(workflows, runId, "approve"))) return ["It never asked."];
    // The work Mac claims after this run read origin, before the owner answers here.
    yield* claimed(m.origin, { role: "installer", run: "work-run" });
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    if (ended?.detail !== `the work Mac took the upgrade from ${BASE} first (run work-run)`) {
      problems.push(`It ended ${ended?.status}: ${ended?.detail}`);
    }
    if (world.turns.length > 0) problems.push("It started an agent.");

    return problems;
  }),
);

// A push that landed before its step's result was recorded is pushed again on replay: the lease
// then fails, and origin names this run.
upgradeIt(
  "takes a claim on origin that names its own run as its own",
  clean,
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, installed: VERSION, release: VERSION });
    const runId = yield* start(workflows, "a");
    if (Option.isNone(yield* asked(workflows, runId, "approve"))) return ["It never asked."];
    yield* claimed(m.origin, { role: "upgrader", run: runId });
    const install = yield* upgradeThenInstall(workflows, runId);
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
    );
    return Option.isSome(install) && ended?.status === "completed"
      ? []
      : [`It ended ${ended?.status}: ${ended?.detail}`];
  }),
);

upgradeIt(
  "offers a stale claim for takeover, and overwrites a moot or finished one",
  clean,
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    for (const [key, claim, takeover] of [
      [
        "stale",
        { role: "installer", run: "work-run", hoursAgo: 25 },
        " The work Mac claimed this upgrade 1d 1h ago (run work-run) and fork/main has not moved; Upgrade takes the claim over.",
      ],
      ["moot", { role: "installer", run: "old-run", base: OLDER, hoursAgo: 1 }, ""],
      // To this base, and past live: its upgrade is done, so nothing is taken over.
      [
        "finished",
        { role: "installer", run: "done-run", base: OLDER, target: BASE, hoursAgo: 21 },
        "",
      ],
    ] as const) {
      const m = machine({ newer: true, installed: VERSION, release: VERSION });
      yield* claimed(m.origin, claim);
      const runId = yield* start(workflows, key);
      const title = titleOf(yield* asked(workflows, runId, "approve"))?.title;
      const expected = `Upgrade the fork from ${BASE} to ${NEWER}? (2 upstream commits, migrations 111-112)${takeover}`;
      if (title !== expected) {
        problems.push(`With a ${key} claim it asked ${title}`);
        continue;
      }
      yield* upgradeThenInstall(workflows, runId);
      yield* world.reaches(workflows, runId, "completed", "stopped", "paused");
      if (!m.claim().includes(`run: ${runId}`)) {
        problems.push(`After a ${key} claim origin's is ${JSON.stringify(m.claim())}`);
      }
    }
    return problems;
  }),
);

upgradeIt(
  "stops before any agent when its claim cannot be pushed",
  clean,
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    // The push's own reason, whether origin holds no claim or still the stale one it would take over.
    for (const key of ["none", "stale"]) {
      const m = machine({ newer: true, pushDenied: true });
      if (key === "stale") {
        yield* claimed(m.origin, { role: "installer", run: "work-run", hoursAgo: 25 });
      }
      const runId = yield* start(workflows, key);
      yield* asked(workflows, runId, "approve");
      yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
      const ended = Option.getOrUndefined(
        yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
      );
      if (
        ended?.status !== "stopped" ||
        ended.detail?.startsWith("could not claim the upgrade on origin: git push") !== true
      ) {
        problems.push(`With claim ${key} it ended ${ended?.status}: ${ended?.detail}`);
      }
    }
    return [...problems, ...(world.turns.length === 0 ? [] : ["It started an agent."])];
  }),
);

// Run d3941d57 paused at its agent, with no project to start it in, holding both claims.
upgradeIt(
  "stops before asking, and claims nothing, when no T3 project is at the checkout",
  clean,
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true, noProject: true });
    const runId = yield* start(workflows, "a");
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "waiting", "completed", "paused"),
    );
    const stored = yield* workflows.stored("upstream-upgrade/checkout");
    return [
      ...(ended?.status === "stopped" &&
      ended.detail?.startsWith(`not upgraded: no T3 project is registered at ${m.checkout}:`) ===
        true
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(m.claim() === "" ? [] : [`origin's claim is ${JSON.stringify(m.claim())}`]),
      ...(stored.length === 0 ? [] : [`The store holds ${JSON.stringify(stored)}`]),
      ...(world.turns.length === 0 ? [] : ["It started an agent."]),
    ];
  }),
);

upgradeIt(
  "as an installer, offers no upgrade it cannot finish, and says why",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    const cases = [
      {
        key: "push",
        options: { forkMainAhead: true, pushDenied: true },
        reason: () => "no push access to origin: ",
      },
      {
        key: "identity",
        options: { forkMainAhead: true },
        config: "user.email",
        reason: () =>
          "the checkout commits as other@example.com, fork/main's commits as t@example.com",
      },
      // user.email alone would pass: a commit takes committer.email over it.
      {
        key: "committer",
        options: { forkMainAhead: true },
        config: "committer.email",
        reason: () =>
          "the checkout commits as other@example.com, fork/main's commits as t@example.com",
      },
      // Quiet otherwise: the reason is in the run's detail.
      {
        key: "skill",
        options: { noSkill: true, installedFromCheckout: true, installed: BASE_BUILD },
        reason: (m: { skill: string }) => `no t3code-fork skill at ${m.skill}`,
      },
      {
        key: "old-skill",
        options: { oldSkill: true, installedFromCheckout: true, installed: BASE_BUILD },
        reason: (m: { skill: string }) =>
          `the t3code-fork skill at ${m.skill} does not name \`merge --target\`, so it is older than the fork's tools: update the agent-skills checkout it links to`,
      },
      {
        key: "project",
        options: { noProject: true, installedFromCheckout: true, installed: BASE_BUILD },
        reason: (m: { checkout: string }) =>
          `no T3 project is registered at ${m.checkout}: add it in T3 Code, or \`t3 project add ${m.checkout}\``,
      },
    ];
    for (const [at, { key, options, reason, ...rest }] of cases.entries()) {
      const m = machine({ newer: true, role: "installer", ...options });
      if ("config" in rest) git(m.checkout, "config", rest.config, "other@example.com");
      const first = yield* start(workflows, `${key}-first`);
      yield* world.reaches(workflows, first, "waiting", "skipped", "stopped", "paused");
      const runId = yield* start(workflows, key, Duration.days(-(at + 1)));
      const run = Option.getOrUndefined(
        yield* world.reaches(workflows, runId, "waiting", "skipped", "stopped", "paused"),
      );
      const why = reason(m);
      const able = yield* attempt(workflows, runId, "can-upgrade");
      if (able?.outcome !== "failed" || able.reason?.includes(why) !== true) {
        problems.push(`${key}: can-upgrade recorded ${JSON.stringify(able)}`);
      }
      if ((yield* workflows.get(runId)).steps.some((one) => one.name === "upgrade-here")) {
        problems.push(`${key}: it offered the upgrade.`);
      }
      if (options.forkMainAhead === true) {
        if (Option.isNone(yield* asked(workflows, runId, "build"))) {
          problems.push(`${key}: it ended ${run?.status} without asking to build: ${run?.detail}`);
        }
      } else if (
        run?.status !== "skipped" ||
        run.detail?.endsWith(` (no upgrade offer: ${why})`) !== true
      ) {
        problems.push(`${key}: it ended ${run?.status}: ${run?.detail}`);
      }
    }
    return problems;
  }),
);

upgradeIt(
  "as the upgrader, offers to build fork/main upgraded on the other machine",
  () => ({}),
  Effect.fn(function* (workflows) {
    const m = machine({ newer: true, installedFromCheckout: true, installed: BASE_BUILD });
    // The work Mac's upgrade: the newest Nightly merged into fork/main.
    git(m.origin, "merge", "-q", "--no-ff", "--no-edit", NEWER);
    const short = git(m.origin, "rev-parse", "fork/main").slice(0, 10);
    const runId = yield* start(workflows, "a");
    const title = titleOf(yield* asked(workflows, runId, "build"))?.title;
    if (title?.startsWith(`Build and install fork/main ${short} (upstream ${NEWER})?`) !== true) {
      return [`It asked ${title}`];
    }
    yield* answer(workflows, runId, "build", { choice: "Not now" });
    return [];
  }),
);

// Local commits on top of origin's fork/main go below upstream-sync.ts's merge, so the move before
// an upgrade keeps them, built or not.
upgradeIt(
  "keeps a local commit on top of origin's fork/main through an Upgrade",
  clean,
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    for (const key of ["built", "unbuilt"]) {
      const m = machine({ newer: true, installed: VERSION, release: VERSION });
      write(NodePath.join(m.checkout, "FORK.md"), `${key}\n`);
      git(m.checkout, "commit", "-q", "-am", key);
      const local = git(m.checkout, "rev-parse", "HEAD");
      if (key === "built")
        write(NodePath.join(m.checkout, ".git", "fork-builds"), `${VERSION} ${local}\n`);
      const runId = yield* start(workflows, key);
      yield* upgradeThenInstall(workflows, runId);
      const ended = Option.getOrUndefined(
        yield* world.reaches(workflows, runId, "completed", "stopped", "paused"),
      );
      if (ended?.status !== "completed") {
        problems.push(`${key}: it ended ${ended?.status}: ${ended?.detail}`);
      }
      if (git(m.checkout, "rev-parse", "HEAD") !== local)
        problems.push(`${key}: the commit left fork/main.`);
    }
    return problems;
  }),
);

// The morning's read can be hours old by the answer: the move takes origin's fork/main as it is then.
upgradeIt(
  "upgrades from origin's fork/main as it is at the answer, and stops once its base moved",
  clean,
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    const m = machine({ newer: true, installed: VERSION, release: VERSION });
    const runId = yield* start(workflows, "forward");
    if (Option.isNone(yield* asked(workflows, runId, "approve"))) return ["It never asked."];
    write(NodePath.join(m.origin, "FORK.md"), "fork, reviewed\n");
    git(m.origin, "commit", "-q", "-am", "(fork) another change");
    const head = git(m.origin, "rev-parse", "fork/main");
    yield* upgradeThenInstall(workflows, runId);
    yield* world.reaches(workflows, runId, "completed", "stopped", "paused");
    if (git(m.checkout, "rev-parse", "HEAD") !== head)
      problems.push("It upgraded from the morning's fork/main.");
    if (!m.claim().includes(`fork-main: ${head}`))
      problems.push(`origin's claim is ${JSON.stringify(m.claim())}`);

    const n = machine({ newer: true });
    const moved = yield* start(workflows, "moved");
    if (Option.isNone(yield* asked(workflows, moved, "approve")))
      return [...problems, "It never asked."];
    // A Nightly tagged after the morning's fetch, and fork/main upgraded onto it.
    write(NodePath.join(n.upstream, "apps/server/src/persistence/Migrations/113_C.ts"), "");
    git(n.upstream, "add", ".");
    git(n.upstream, "commit", "-q", "-m", "c");
    git(n.upstream, "tag", LATER);
    git(n.origin, "fetch", "-q", "origin", "--tags");
    git(n.origin, "merge", "-q", "--no-ff", "--no-edit", LATER);
    yield* answer(workflows, moved, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, moved, "stopped", "completed", "paused"),
    );
    if (
      ended?.detail !==
      `not upgraded: origin's fork/main moved from ${BASE} to ${LATER} since this run read it`
    ) {
      problems.push(`With its base moved it ended ${ended?.status}: ${ended?.detail}`);
    }
    if (world.turns.filter((turn) => step(turn) === "upgrade").length !== 1) {
      problems.push(`${world.turns.length} agents ran.`);
    }
    return problems;
  }),
);

upgradeIt(
  "holds a claim under 20 hours old, and offers one past that for takeover",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    const live = machine({ newer: true });
    yield* claimed(live.origin, { role: "installer", run: "work-run", hoursAgo: 19 + 59 / 60 });
    const held = yield* start(workflows, "live");
    const run = Option.getOrUndefined(
      yield* world.reaches(workflows, held, "skipped", "stopped", "waiting", "paused"),
    );
    if (run?.status !== "skipped")
      problems.push(`At 19h 59m it ended ${run?.status}: ${run?.detail}`);
    const stale = machine({ newer: true });
    yield* claimed(stale.origin, { role: "installer", run: "work-run", hoursAgo: 20 + 1 / 60 });
    const asks = yield* start(workflows, "stale");
    const title = titleOf(yield* asked(workflows, asks, "approve"))?.title;
    if (
      title?.endsWith(
        "The work Mac claimed this upgrade 20h 1m ago (run work-run) and fork/main has not moved; Upgrade takes the claim over.",
      ) !== true
    ) {
      problems.push(`At 20h 1m it asked ${title}`);
    } else {
      yield* answer(workflows, asks, "approve", { choice: "Not now" });
    }
    return problems;
  }),
);

// Only fork/main on another base than the checkout's, unbuilt here, is offered: not one pushed from
// a worktree while the checkout lags on the same base, local work on top of it, one a failed build
// left the checkout on, or one this clone built.
upgradeIt(
  "as the upgrader, offers no build of a fork/main this clone holds or built",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    const cases: ReadonlyArray<
      readonly [string, boolean, string, (m: ReturnType<typeof machine>) => void]
    > = [
      ["same base", true, BASE, () => {}],
      [
        "ahead",
        false,
        BASE,
        (m) => {
          write(NodePath.join(m.checkout, "FORK.md"), "mine\n");
          git(m.checkout, "commit", "-q", "-am", "mine");
        },
      ],
      [
        "failed build",
        true,
        BASE,
        (m) => {
          git(m.checkout, "fetch", "-q", "origin", "fork/main");
          git(m.checkout, "reset", "-q", "--hard", "origin/fork/main");
        },
      ],
      [
        "built",
        false,
        NEWER,
        (m) => {
          git(m.origin, "merge", "-q", "--no-ff", "--no-edit", NEWER);
          git(m.checkout, "fetch", "-q", "origin", "fork/main");
          write(
            NodePath.join(m.checkout, ".git", "fork-builds"),
            `${BASE_BUILD} ${git(m.checkout, "rev-parse", "origin/fork/main")}\n`,
          );
        },
      ],
    ];
    for (const [key, forkMainAhead, base, setUp] of cases) {
      const m = machine({ newer: key === "built", forkMainAhead, installed: BASE_OLDER });
      setUp(m);
      const runId = yield* start(workflows, key);
      const run = Option.getOrUndefined(
        yield* world.reaches(workflows, runId, "skipped", "stopped", "waiting", "paused"),
      );
      if (run?.detail !== `the fork is on the newest Nightly, ${base}`) {
        problems.push(`${key}: it ended ${run?.status}: ${run?.detail}`);
      }
    }
    return problems;
  }),
);

// A payload with no time would record no day ("NaN-NaN-NaN" sorts after every date, so the offer
// would never come).
upgradeIt(
  "as an installer, records no sighting for a run due at no time",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    machine({ newer: true, role: "installer", forkMainAhead: true });
    const { runId: timeless } = yield* workflows.start(
      "upstream-upgrade",
      { scheduledAt: "no time" },
      { idempotencyKey: "timeless" },
    );
    yield* world.reaches(workflows, timeless, "stopped", "skipped", "waiting", "paused");
    const first = yield* start(workflows, "first");
    if (Option.isNone(yield* asked(workflows, first, "build")))
      return ["The first run never asked."];
    const next = yield* start(workflows, "next", Duration.days(-1));
    return Option.isSome(yield* asked(workflows, next, "upgrade-here"))
      ? []
      : ["The next day it did not offer."];
  }),
);

upgradeIt(
  "as an installer, offers nothing while the personal Mac's claim is live, and a takeover once it is stale",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const m = machine({
      newer: true,
      role: "installer",
      installedFromCheckout: true,
      installed: BASE_BUILD,
    });
    const first = yield* start(workflows, "first");
    yield* world.reaches(workflows, first, "skipped", "stopped", "waiting", "paused");
    yield* claimed(m.origin, { role: "upgrader", run: "home-run", hoursAgo: 1 });
    const runId = yield* start(workflows, "next", Duration.days(-1));
    const run = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "skipped", "stopped", "waiting", "paused"),
    );
    const expected = ` (no upgrade offer: the personal Mac is upgrading from ${BASE} to ${NEWER} (claimed 1h ago, run home-run))`;
    const problems: Array<string> = [];
    if (run?.status !== "skipped" || run.detail?.endsWith(expected) !== true) {
      problems.push(`It ended ${run?.status}: ${run?.detail}`);
    }
    yield* claimed(m.origin, { role: "upgrader", run: "home-run", hoursAgo: 25 });
    const stale = yield* start(workflows, "stale", Duration.days(-1));
    const title = titleOf(yield* asked(workflows, stale, "upgrade-here"))?.title;
    const takeover =
      " The personal Mac claimed this upgrade 1d 1h ago (run home-run) and fork/main has not moved; Upgrade here takes the claim over.";
    if (title?.endsWith(takeover) !== true) problems.push(`At 25h it asked ${title}`);
    return problems;
  }),
);

upgradeIt(
  "reads no claim origin no longer has",
  () => ({}),
  Effect.fn(function* (workflows) {
    const m = machine({ newer: true });
    yield* claimed(m.origin, { role: "installer", run: "work-run", hoursAgo: 1 });
    git(m.checkout, "fetch", "-q", "origin", "+refs/fork/*:refs/fork/*");
    git(m.origin, "update-ref", "-d", CLAIM_REF);
    const runId = yield* start(workflows, "a");
    if (Option.isNone(yield* asked(workflows, runId, "approve"))) {
      return ["It read the checkout's stale copy of the claim."];
    }
    yield* answer(workflows, runId, "approve", { choice: "Not now" });
    return [];
  }),
);

// A build of local commits on top of fork/main would be installed as fork/main's: none is offered,
// and one committed while the question waits stops the build.
upgradeIt(
  "as an installer, builds nothing when local commits sit on top of fork/main",
  () => ({}),
  Effect.fn(function* (workflows, world) {
    const problems: Array<string> = [];
    const commit = (m: ReturnType<typeof machine>) => {
      write(NodePath.join(m.checkout, "FORK.md"), "mine\n");
      git(m.checkout, "commit", "-q", "-am", "mine");
      return git(m.checkout, "rev-parse", "HEAD");
    };
    const m = machine({ newer: false, role: "installer" });
    const local = commit(m);
    const short = git(m.origin, "rev-parse", "fork/main").slice(0, 10);
    const before = yield* start(workflows, "before");
    const run = Option.getOrUndefined(
      yield* world.reaches(workflows, before, "skipped", "stopped", "waiting", "paused"),
    );
    if (
      run?.status !== "skipped" ||
      run.detail !==
        `fork/main ${short} not built: ${m.checkout}'s fork/main has local commits on top of it`
    ) {
      problems.push(`With a local commit it ended ${run?.status}: ${run?.detail}`);
    }

    const n = machine({ newer: false, role: "installer" });
    const during = yield* start(workflows, "during");
    if (Option.isNone(yield* asked(workflows, during, "build")))
      return [...problems, "It never asked."];
    const later = commit(n);
    yield* answer(workflows, during, "build", { choice: "Build" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, during, "stopped", "completed", "paused"),
    );
    if (
      ended?.detail !==
      `not built: ${n.checkout}'s fork/main has local commits on top of ${git(n.origin, "rev-parse", "fork/main").slice(0, 10)}`
    ) {
      problems.push(
        `With a commit made while it asked it ended ${ended?.status}: ${ended?.detail}`,
      );
    }
    return [
      ...problems,
      ...(m.builds().length + n.builds().length === 0 ? [] : ["It built."]),
      ...(git(m.checkout, "rev-parse", "HEAD") === local &&
      git(n.checkout, "rev-parse", "HEAD") === later
        ? []
        : ["A local commit left fork/main."]),
    ];
  }),
);

// A commit this clone built but never pushed is not origin's: once origin's fork/main was rewritten past
// it, a reset would leave it only in the reflog.
upgradeIt(
  "refuses to reset over a built, unpushed commit that origin's rewritten fork/main left behind",
  clean,
  Effect.fn(function* (workflows, world) {
    const m = machine({ newer: true });
    write(NodePath.join(m.checkout, "FORK.md"), "mine\n");
    git(m.checkout, "commit", "-q", "-am", "mine");
    const local = git(m.checkout, "rev-parse", "HEAD");
    write(NodePath.join(m.checkout, ".git", "fork-builds"), `${BASE_BUILD} ${local}\n`);
    git(m.origin, "commit", "-q", "--amend", "-m", "(fork) a change, reworded");
    const runId = yield* start(workflows, "a");
    if (Option.isNone(yield* asked(workflows, runId, "approve"))) return ["It never asked."];
    yield* answer(workflows, runId, "approve", { choice: "Upgrade" });
    const ended = Option.getOrUndefined(
      yield* world.reaches(workflows, runId, "stopped", "completed", "paused"),
    );
    return [
      ...(ended?.detail?.startsWith(
        `not upgraded: ${m.checkout}'s fork/main has 1 commit(s) origin never held, the first ${local.slice(0, 10)}: push or move them first`,
      ) === true
        ? []
        : [`It ended ${ended?.status}: ${ended?.detail}`]),
      ...(git(m.checkout, "rev-parse", "HEAD") === local ? [] : ["It reset over the commit."]),
      ...(world.turns.length === 0 ? [] : ["It started an agent."]),
    ];
  }),
);
