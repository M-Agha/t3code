// Fork-only (FORK.md, "The overnight run"): the first half of a night, as a T3 workflow. It is a thin list:
// each step runs scripts/fork/overnight.ts, which decides, and between them the agents merge, mend and
// review. The installers copy this file into ~/.t3/workflows.
//
// A workflow file may not import effect (the workflow skill, rule 4), nor from the repository, which its
// copy has not around it. Once a run is unfinished, a changed body is a new `version` (rule 3 there).
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-error-in-effect-catch, effecttsgo/global-error-in-effect-failure -- Node is its only way to run a process or to read the environment and the disk (above).
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const { workflow, step, agent, skip, stop, title, daily, Tick } = T3;

const NIGHTS = NodePath.join(NodeOS.homedir(), ".t3/fork-night");
/** The nights' own clone; no other session works in it. */
const CLONE = NodePath.join(NodeOS.homedir(), "repos/t3code-night");
const LEASE = "~/.dotfiles-bin/lease run machine --shared --wait --label overnight-agent --";

/**
 * How long a script may run, less in a test. None starts after 10:00, so each has ended when the next night
 * begins. Without it one that hangs would hold the clone: T3 cancels an agent, but no step that is at work.
 */
const LIMIT = Duration.millis(Number(process.env.T3_FORK_STEP_LIMIT_MS) || 12 * 3600_000);
/** What a command prints. It leads a process group of its own, which ends with it. */
const exec = (command: string, ...args: ReadonlyArray<string>) =>
  Effect.tryPromise({
    try: (abort) =>
      new Promise<string>((resolve, reject) => {
        const child = NodeChildProcess.spawn(command, args, {
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
        });
        const said = { stdout: "", stderr: "" };
        for (const from of ["stdout", "stderr"] as const)
          child[from].setEncoding("utf8").on("data", (text: string) => (said[from] += text));
        abort.addEventListener("abort", () => {
          const signal = (name: NodeJS.Signals) => {
            try {
              if (child.pid !== undefined) process.kill(-child.pid, name);
            } catch {
              // The group is gone.
            }
          };
          signal("SIGTERM");
          // oxlint-disable-next-line effecttsgo/global-timers -- the fiber is interrupted by now; this outlives it.
          setTimeout(() => signal("SIGKILL"), 5_000);
        });
        child.on("error", reject);
        child.on("close", (code, name) =>
          code === 0
            ? resolve(said.stdout.trim())
            : reject(new Error(`exited ${code ?? name}: ${said.stderr.trim().slice(-2000)}`)),
        );
      }),
    catch: (error) => new Error(`${command}: ${error instanceof Error ? error.message : error}`),
  }).pipe(
    Effect.timeoutOrElse({
      duration: LIMIT,
      orElse: () =>
        Effect.fail(new Error(`${command}: it did not end in ${Duration.format(LIMIT)}`)),
    }),
  );

/** The folder of the night that is due then, which has its evening's name: a night ends at 10:00. */
const nightAt = (due: string) => {
  // oxlint-disable-next-line effecttsgo/global-date -- a workflow file is handed no DateTime (api.ts).
  const evening = new Date(Date.parse(due) - 10 * 3600_000);
  const two = (value: number) => String(value).padStart(2, "0");
  const name = `${evening.getFullYear()}-${two(evening.getMonth() + 1)}-${two(evening.getDate())}`;
  return NodePath.join(NIGHTS, name);
};
const nodeOf = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ engines: Schema.Struct({ node: Schema.String }) })),
);
/** Gives the night a copy of fork/main's scripts, so that no merge or install changes them under it. */
const open = Effect.fn("open")(function* (night: string) {
  if (!NodeFS.existsSync(NodePath.join(NIGHTS, "on"))) return null;
  if (NodeFS.existsSync(NodePath.join(night, "night.json")))
    return yield* Effect.fail(new Error(`${night} holds a night that began before`));
  const git = (...args: ReadonlyArray<string>) => exec("git", "-C", CLONE, ...args);
  // Of last night's, a script could be older than the merge's, whose words it reads. `pick` asks GitHub
  // again, for hours, so no answer here ends no night.
  yield* git("fetch", "--quiet", "origin", "+fork/main:refs/remotes/origin/fork/main").pipe(
    Effect.timeout("2 minutes"),
    Effect.ignore,
  );
  const commit = yield* git("rev-parse", "refs/remotes/origin/fork/main");
  const { engines } = yield* nodeOf(yield* git("show", `${commit}:package.json`));
  const bin = NodePath.join(night, "bin");
  NodeFS.mkdirSync(bin, { recursive: true, mode: 0o700 });
  yield* git("archive", "-o", `${bin}.tar`, commit, "--", "scripts/fork");
  yield* exec("tar", "-xf", `${bin}.tar`, "-C", bin);
  NodeFS.rmSync(`${bin}.tar`);
  return engines.node;
});

const Finding = Schema.Struct({
  level: Schema.Literals(["P1", "P2", "P3"]),
  text: Schema.String,
});
/** Of `night.json`, what the agents are told and what the order hangs on. */
const Night = Schema.Struct({
  state: Schema.Literals(["off", "nothing", "running", "held", "candidate"]),
  why: Schema.optionalKey(Schema.String),
  base: Schema.optionalKey(Schema.String),
  target: Schema.optionalKey(Schema.String),
  branch: Schema.optionalKey(Schema.String),
  second: Schema.optionalKey(Schema.String),
  start: Schema.optionalKey(Schema.String),
  merged: Schema.optionalKey(Schema.String),
  commit: Schema.optionalKey(Schema.String),
  losses: Schema.optionalKey(
    Schema.Array(Schema.Struct({ item: Schema.String, why: Schema.String })),
  ),
  blockers: Schema.optionalKey(Schema.Array(Schema.String)),
  findings: Schema.optionalKey(
    Schema.Array(Schema.Struct({ ...Finding.fields, reviewer: Schema.String })),
  ),
});
type Night = typeof Night.Type;
const nightOf = Schema.decodeEffect(Schema.fromJsonString(Night));
/** One step of a night's own scripts, under the Node that they ask for. */
const scripts = (node: string, night: string, step: string, run: string, input: object) => {
  const script = NodePath.join(night, "bin/scripts/fork/overnight.ts");
  const under = ["exec", `node@${node}`, "--", "node"];
  return exec("mise", ...under, script, step, run, JSON.stringify(input));
};

const Merged = Schema.Struct({
  outcome: Schema.Literals(["merged", "owner", "failed"]),
  why: Schema.String,
  question: Schema.optionalKey(Schema.String),
  dropped: Schema.Array(Schema.Struct({ name: Schema.String, why: Schema.String })),
});
const Review = Schema.Struct({ findings: Schema.Array(Finding), agrees: Schema.Boolean });

/** A new thread in the nights' clone. */
const fresh = (model: string, title: string, brief: string) =>
  ({
    project: CLONE,
    model: { instanceId: "claudeAgent", model, options: [{ id: "effort", value: "high" }] },
    runtimeMode: "full-access",
    title,
    brief,
  }) as const;
/** How an agent is set to work: in a new thread, or once more in its own. */
type How = Pick<
  Parameters<typeof agent>[1],
  "brief" | "thread" | "project" | "model" | "runtimeMode" | "title"
>;
const WHEN_DONE =
  "A turn may end while your background task runs; submit the result (t3_submit_output) once, at the end.";

const RESULT = [
  "Your result:",
  '- `outcome` "merged": the merge and its fixes are committed, the last commit is pushed to the night\'s branch, `verify` exits 0 on it, and the tree is clean.',
  '- `outcome` "owner": something only the owner can decide stands in the way, such as upstream\'s own version of a fork feature, or a fork feature that would go. `question` asks it in plain words, with your pick. The night ends there, and a session by day carries the answer out.',
  '- `outcome` "failed": you cannot get there.',
  "- `why`: two or three plain sentences. Merged: what you settled by hand, and how; the reviewers read it. Otherwise what stands in the way; the owner reads it on a phone.",
  "- `dropped`: each name that you gave to `--dropped`, as `verify` printed it, with the reason in words for the owner. The night ends at one in a file that the fork has changed, as the owner decides on that: put back what you can.",
  WHEN_DONE,
].join("\n");

/** `CHECKS` of gate.ts, in words. */
const CHECKS =
  "`.github/`, `oxlint-plugin-t3code/`, `packages/shared/src/testing/`, `apps/server/src/testUtils/`, every `vite*` and `vitest*` config with the files that it names as `setupFiles` or `globalSetup`, and the `scripts/` folder of the root and of each app and package, without `scripts/scenarios/` and what only builds the app (`build-*`, `lib/brand-assets.ts`, `lib/fork-*`)";

const mergeBrief = ({ target, branch }: Night, night: string) =>
  [
    `Merge upstream's ${target} into the owner's T3 Code fork, in ${CLONE}. The owner turned these nightly merges on (${NIGHTS}/on), which covers your pushes of the night's branch. Nobody answers you before the morning.`,
    "",
    `Do steps 2 to 5 of FORK.md's "Merging upstream". The clone is ready: on fork/main as GitHub has it, with ${target} fetched. If it holds a merge already, whole or half, or GitHub has the night's branch, an earlier attempt at this brief left them, and you go on from there. The night goes on where you end: a script checks your merge, two reviewers read it, and then it is built, tried and pushed to fork/main (FORK.md, "The overnight run").`,
    "",
    "In these points the night differs from FORK.md:",
    `- The branch of step 5 is \`${branch}\`: \`git push origin HEAD:refs/heads/${branch}\`. It is the only ref you push, by a plain push on top of what is there, and it stays: the push of fork/main that \`verify\` ends with, and the end of the branch in FORK.md, are the night's.`,
    "- Your first commit is the merge, and your fixes come after it as plain commits: the night takes no second merge. If fork/main moves on GitHub meanwhile, leave that alone and end there: the outcome is failed, and `why` is: something else landed in Tundra during the night; the next night starts from it.",
    `- What checks the merge stays as the two sides have it: ${CHECKS}. Yours to change in there are the \`.test.ts\` files, and the lines \`base\`, \`mergiraf\` and \`git\` of \`CEILING\` in \`scripts/fork/surface.ts\`, which at your last commit are exactly what \`surface\` counts. Where one of the others has to change, the outcome is failed.`,
    "- Steps 6 and 7, the build, the install and the reviews are the night's.",
    `- Heavy commands (vp i, surface, verify, a test run) go one at a time through \`${LEASE} <command>\`, and none starts from 03:25 to 03:36 or from 06:25 to 06:36.`,
    `- Notes of your own go to ${night}/merge/. All work is in this one checkout: a worktree that is left stops the next night.`,
    "",
    RESULT,
  ].join("\n");

const mendBrief = ({ blockers = [] }: Night) =>
  [
    "The reviewers of your merge found what must be mended before the night goes on:",
    ...blockers.map((text) => `- ${text}`),
    "",
    "Mend each at its cause, in a commit of its own on top of the last one. Then push the branch and bring `verify` to 0 again, as before; all that held for the merge holds here. The reviewer who found it looks at it again, and there is no third time.",
    'If one is wrong, show in `why` what proves it, and mend the others. If all are wrong, change nothing: the outcome is then "failed", with that proof as `why`.',
    "",
    RESULT,
  ].join("\n");

const lossesOf = ({ losses = [] }: Night) =>
  losses.length === 0
    ? ["The merge gives nothing up that you would have to agree with: `agrees` is true."]
    : [
        "The merge gives up the following, each with its agent's reason. `agrees` is true only if you have seen for each what clears it. For a file or a test that is gone or runs no more: in the two sides' history, that upstream took it away or replaced it. For a test or a job that fails: in verify.txt and on GitHub, that the merge did not make it fail, and that nothing of the fork's hangs on it.",
        ...losses.map(({ item, why }) => `- ${item} (${why})`),
      ];
const FOUND = [
  "Your result: `findings`, the worst first; none is an empty list. `text` names the file and line, what goes wrong and when, in one or two sentences.",
  "- P1: must not reach the app that the owner works in all day: data lost, a feature lost or broken, a check made weaker so that the merge passes. One P1 sends the merge back or ends the night, so it needs a proof: a failing case, or the lines that show it.",
  "- P2: a real fault that can wait for a day. P3: the rest.",
  WHEN_DONE,
];
const reviewBrief = (now: Night, night: string, why: string) =>
  [
    `Review the merge of upstream's ${now.target} into the owner's T3 Code fork. It was made this night by an agent, and unless a review stops it, it is installed in the morning with nobody watching. Another reviewer reads it apart from you.`,
    "",
    `In ${CLONE}: ${now.commit} is under review. ${now.merged} is the merge; its first parent is the fork as it was, on ${now.base}. You only read: the clone, GitHub and ~/.t3 stay as they are, and nothing is installed or run in the clone, which the other reviewer reads too and the build is made from. What you would want to see run goes into a finding.`,
    `- How each conflict was settled: \`git show --remerge-diff ${now.merged}\`. The fixes after it: \`git log -p ${now.merged}..${now.commit}\`.`,
    `- \`verify\` has passed; ${night}/verify.txt has what it says. Read every file that it lists under "What the merge of ${now.target} left to read", with the command it prints there: a hunk that was lost from a file no test reads passes every check.`,
    `- A script held what checks the merge to the two sides: ${CHECKS}.`,
    "- No script watches these, so you do: what the merge or a fix changed in tests, the scripts that only build the app, `package.json` files, `pnpm-workspace.yaml`, `.pnpmfile.cjs`, `patches/`, `knip.jsonc` and tsconfigs. Look for a test that asks less than before, and for a rule or a check that was turned off.",
    "- FORK.md says what each of the fork's features needs from upstream's code (step 3 of \"Merging upstream\").",
    "",
    `The merge's agent says of it: ${why}`,
    "",
    ...lossesOf(now),
    "",
    ...FOUND,
  ].join("\n");
const againBrief = (now: Night, before: Night, why: string) =>
  [
    `The merge's agent has answered your P1 findings. ${now.commit} is under review now: \`git log -p ${before.commit}..${now.commit}\`. ${why}`,
    "",
    "Look at each of your P1 findings again. One that still stands is a P1 again, and so is a new fault of that weight that the mend brought. No finding means that all of them are mended or were wrong.",
    "",
    ...lossesOf(now),
    "",
    ...FOUND,
  ].join("\n");

export default workflow(
  "overnight",
  // `open` looks for the night's file, and `pick` writes it: two starts at once would both go on.
  { version: 1, concurrency: 1, payload: Tick, triggers: [daily("22:00")] },
  Effect.fn(function* (tick, self) {
    const night = nightAt(tick.scheduledAt);
    const opened = yield* step.try("open", { returns: Schema.NullOr(Schema.String) }, open(night));
    if (opened.outcome === "failed") return yield* stop(`not begun: ${opened.reason}`);
    const node = opened.value;
    if (node === null) return yield* skip("the nights are off");

    /** One step of the night; where that ends the night, this ends the run. */
    const run = Effect.fn("run")(function* (name: string, round = 1, input: object = {}) {
      const done = yield* step.try(
        round === 1 ? name : `${name}-${round}`,
        { returns: Night },
        Effect.flatMap(scripts(node, night, name, self.id, input), nightOf),
      );
      if (done.outcome === "failed") return yield* stop(`${name} broke: ${done.reason}`);
      const { state, why } = done.value;
      if (state === "held") return yield* stop(`held at ${name}: ${why}`);
      if (state === "off") return yield* skip("the nights are off, or this one is not due");
      if (state === "nothing") return yield* skip("there is nothing to do");
      return done.value;
    });
    /** Has an agent merge or mend. The scripts take in what it left, and judge it. */
    const work = Effect.fn("work")(function* (name: string, round: number, how: How) {
      const done = yield* agent.try(name, {
        ...how,
        returns: Merged,
        timeout: "8 hours",
        quiet: "45 minutes",
      });
      const thread = done.thread?.threadId;
      if (done.outcome === "failed") {
        yield* run("join", round, { outcome: "failed", why: done.reason, thread });
        // That held the night, so the run has ended by now.
        return yield* stop(done.reason);
      }
      yield* run("join", round, { ...done.value, thread });
      return { now: yield* run("gate", round), why: done.value.why, thread: done.thread };
    });
    const read = Effect.fn("read")(function* (reviewer: string, round: number, how: How) {
      const done = yield* agent.try(round === 1 ? `${reviewer}-review` : `${reviewer}-review-2`, {
        ...how,
        returns: Review,
        timeout: "3 hours",
        quiet: "45 minutes",
      });
      const its = done.outcome === "done" ? done.value : { failed: done.reason };
      return { thread: done.thread, input: { reviewer, thread: done.thread?.threadId, ...its } };
    });
    const picked = yield* run("pick");
    const { target, second = "" } = picked;
    // Without a newer Nightly, fork/main itself is what the night builds.
    yield* title(target === undefined ? "Overnight: fork/main" : `Overnight: ${target}`);
    if (target !== undefined) yield* run("claim");
    yield* run("ready");
    if (target !== undefined) {
      const merged = yield* work(
        "merge",
        1,
        fresh("opus", `Overnight merge of ${target}`, mergeBrief(picked, night)),
      );
      const title = `Overnight review of ${target}`;
      const reviews = yield* Effect.forEach(
        [["first", "opus"] as const, ["second", second] as const],
        ([reviewer, model]) =>
          read(reviewer, 1, fresh(model, title, reviewBrief(merged.now, night, merged.why))),
        { concurrency: 2 },
      );
      const judged = yield* run("review", 1, { reviews: reviews.map(({ input }) => input) });
      if (judged.blockers !== undefined && judged.blockers.length > 0) {
        const mended = yield* work("mend", 2, { thread: merged.thread, brief: mendBrief(judged) });
        const brief = againBrief(mended.now, merged.now, mended.why);
        const asked = (judged.findings ?? []).filter(({ level }) => level === "P1");
        const again = yield* Effect.forEach(
          reviews.filter(({ input }) => asked.some((one) => one.reviewer === input.reviewer)),
          ({ input: { reviewer }, thread }) =>
            read(reviewer, 2, { ...(thread && { thread }), brief }),
          { concurrency: 2 },
        );
        yield* run("review", 2, { reviews: again.map(({ input }) => input) });
      }
    }
    for (const name of ["build", "trial", "land", "candidate"]) yield* run(name);
  }),
);
