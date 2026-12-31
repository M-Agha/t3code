// Fork-only: review-rounds.ts beside it, loaded by the server's loader and driven in the real engine
// by workflow-authoring's grade.ts, with a stand-in for its agents and a real git checkout. Most
// cases are a rule of agent-skills' `reviewing` skill, "When the rounds stop", or of the lead's.
// oxlint-disable effecttsgo/node-builtin-import -- the test drives git and the disk with Node, as the workflow under test does.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { afterAll, expect, it, vi } from "vite-plus/test";

import {
  BUNDLED_CLAUDE_MODEL_CATALOG,
  resolveClaudeModelSlug,
} from "../../apps/server/src/provider/ClaudeModelCatalog.ts";
import type { AgentResult } from "../../apps/server/src/workflows/WorkflowAgents.ts";
import type * as Workflows from "../../apps/server/src/workflows/Workflows.ts";
import { type AgentTurnInput, grade, type World } from "../workflow-authoring/grade.ts";

const file = NodePath.join(import.meta.dirname, "review-rounds.ts");
const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "review-rounds-"));
afterAll(() => NodeFS.rmSync(root, { recursive: true, force: true }));
// A restarted engine finds its open runs at its next look at its messages, 10 seconds apart on a server.
process.env.ENTITY_MESSAGE_POLL_INTERVAL = "200 millis";
// Two at once take no longer in all than the runner's five, and each case then ends in 2 s in place
// of 6, far from the runner's limit on a busy Mac. The one that changes the environment runs alone.
vi.setConfig({ maxConcurrency: 2 });
const test = it.concurrent;

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  NodeChildProcess.execFileSync(
    "/usr/bin/git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    {
      cwd,
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
      encoding: "utf8",
    },
  ).trim();
const commit = (repo: string, text: string) => {
  NodeFS.writeFileSync(NodePath.join(repo, "file"), text);
  git(repo, "add", "file");
  git(repo, "commit", "-q", "-m", text);
  return git(repo, "rev-parse", "HEAD");
};

const finding = (level: string, more: object = {}) => ({
  level,
  about: "behaviour",
  harm: false,
  place: "file:1",
  scenario: `a ${level} here.`,
  fix: "mend it.",
  ...more,
});
const REAL = finding("blocker");
const report = (more: object = {}) => ({
  kind: "ordinary",
  earlier: [],
  findings: [],
  other: [],
  verdict: "APPROVE",
  text: "the whole report",
  ...more,
});
const resolved = (...ids: ReadonlyArray<string>) =>
  ids.map((id) => ({ id, status: "resolved", why: "" }));
const opus = (step: string) => step.endsWith("Opus");

const LIMIT: Partial<AgentResult> = {
  ending: "failed",
  detail: "usage limit",
  usageLimited: true,
};
const DIED: Partial<AgentResult> = { ending: "failed", detail: "it crashed" };
type Answers = ReadonlyArray<{ id: string; outcome: string; note: string }>;
interface Scenario {
  /** Fields of the input over the defaults. */
  readonly input?: object;
  readonly brief?: string;
  /** What each review step returns; undefined: that reviewer meets its usage limit. */
  readonly review: (round: number, step: string) => object | undefined;
  /** The builder's answers, "fixed" for each unless given. */
  readonly answers?: (ids: ReadonlyArray<string>, round: number) => Answers;
  /** What the builder does to the checkout, and the head it gives: one commit unless given. */
  readonly build?: (repo: string, round: number) => string;
  /** How the builder's `nth` turn ends, when not with a result. */
  readonly fails?: (nth: number, repo: string) => Partial<AgentResult> | undefined;
  /** The lead's word before a re-review, over "go" at the head it was given. */
  readonly gate?: ((repo: string, round: number) => object | undefined) | undefined;
  /** How the lead's turn on the last message ends, when not well. */
  readonly told?: Partial<AgentResult>;
}
const BRIEF = "{{BASE}}...{{HEAD}} is {{KIND}}.\nEarlier rounds: {{ROUNDS}}";
const answered = (outcome: string) => (ids: ReadonlyArray<string>) =>
  ids.map((id) => ({ id, outcome, note: `${outcome} it` }));

/** One change with its checkout, and the stand-in for every agent its run asks. */
const change = (scenario: Scenario) => {
  const repo = NodeFS.mkdtempSync(NodePath.join(root, "repo-"));
  git(repo, "init", "-q", "-b", "main");
  const base = commit(repo, "base");
  const heads = [commit(repo, "change")];
  NodeFS.writeFileSync(`${repo}.brief.md`, scenario.brief ?? BRIEF);
  NodeFS.writeFileSync(`${repo}.task.md`, "Work in a clone of your own.");
  let builds = 0;
  const answer = (turn: AgentTurnInput): Partial<AgentResult> => {
    const [job, at] = turn.origin.step.split("-");
    const round = Number(at);
    const said = (output: object | undefined): Partial<AgentResult> =>
      // The schema of the workflow is what checks these plain objects.
      output === undefined ? LIMIT : { output: output as NonNullable<AgentResult["output"]> };
    if (job === "report") return scenario.told ?? { reply: "noted" };
    if (job === "review") return said(scenario.review(round, turn.origin.step));
    if (job === "gate") {
      const go = { decision: "go", head: git(repo, "rev-parse", "HEAD"), evidence: "my faults" };
      return said(scenario.gate === undefined ? go : scenario.gate(repo, round));
    }
    const failure = scenario.fails?.(++builds, repo);
    if (failure !== undefined) return failure;
    const ids = [...turn.prompt.matchAll(/^- ([MP]\d+) \[/gm)].map(([, id]) => id!);
    heads.push(scenario.build?.(repo, round) ?? commit(repo, `fix ${round}`));
    return said({
      head: heads.at(-1)!,
      answers: (scenario.answers ?? answered("fixed"))(ids, round),
    });
  };
  // A turn's result can be read more than once; its work is done once.
  const known = new Map<string, Partial<AgentResult>>();
  return {
    repo,
    base,
    heads,
    owns: (turn: AgentTurnInput) => turn.title.includes(repo) || turn.thread?.endsWith(repo),
    agent: (turn: AgentTurnInput) => {
      const result = known.get(turn.key) ?? answer(turn);
      known.set(turn.key, result);
      return result;
    },
    start: (workflows: Workflows.Workflows["Service"]) =>
      Effect.map(
        workflows.start(
          "review-rounds",
          {
            title: repo,
            repo,
            project: "/project",
            base,
            head: heads[0]!,
            kind: "ordinary",
            brief: `${repo}.brief.md`,
            task: `${repo}.task.md`,
            reports: `${repo}.reports`,
            builder: `builder-${repo}`,
            lead: `lead-${repo}`,
            ...scenario.input,
          },
          { idempotencyKey: repo },
        ),
        ({ runId }) => runId,
      ),
  };
};
type Change = ReturnType<typeof change>;

interface Seen {
  /** The steps that ran an agent, by round; a step tried twice is there twice. */
  readonly steps: ReadonlyArray<string>;
  readonly turn: (step: string) => AgentTurnInput;
  readonly tags: ReadonlyArray<string> | undefined;
  readonly result: { result: string; why: string; head: string; rounds: ReadonlyArray<string> };
}
/** The run's end, read once it has ended; the problem when it does not end by completing. */
const ending = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  world: World,
  runId: string,
  one: Change,
) {
  const run = Option.getOrUndefined(
    yield* (
      workflows
        .waitFor(runId, ({ status }) => ["completed", "stopped", "paused"].includes(status))
        // Before the runner's own 60 s, so a run that hangs is reported with the state it hangs in.
        .pipe(Effect.timeoutOption("45 seconds"))
    ),
  );
  if (run?.status !== "completed") return `it is ${run?.status}: ${run?.detail}`;
  const turns = world.turns.filter(one.owns);
  const { run: ended } = yield* workflows.get(runId);
  const seen: Seen = {
    steps: turns.map((turn) => turn.origin.step).toSorted(byRound),
    turn: (name) => turns.find((turn) => turn.origin.step === name)!,
    result: ended.result as Seen["result"],
    tags: ended.tags,
  };
  return seen;
});
const byRound = (left: string, right: string) => keyOf(left).localeCompare(keyOf(right));
const ORDER = { review: "a", fix: "b", gate: "c", report: "z" };
const keyOf = (step: string) => {
  const [job, round = "9", ...rest] = step.split("-");
  return `${round}${ORDER[job as keyof typeof ORDER]}${rest.join("-")}`;
};

/** Drives `changes` through `check`, whose problems must be none. */
const drive = async (
  changes: ReadonlyArray<Change>,
  check: (world: World) => Effect.Effect<ReadonlyArray<string>, Workflows.WorkflowError>,
  source = file,
) => {
  const problems = await grade(source, {
    id: "fork-review-rounds",
    source: "evals/fork/review-rounds.ts",
    task: "",
    scenarios: [
      { name: "run", agent: (turn) => changes.find((one) => one.owns(turn))!.agent(turn), check },
    ],
  });
  expect(problems).toEqual([]);
};
const play = async (scenario: Scenario) => {
  const one = change(scenario);
  let seen: Seen | undefined;
  await drive([one], (world) =>
    world.server((workflows) =>
      Effect.gen(function* () {
        const ended = yield* ending(workflows, world, yield* one.start(workflows), one);
        if (typeof ended === "string") return [ended];
        seen = ended;
        return [];
      }),
    ),
  );
  return { ...seen!, ...one };
};
const PASSED_AT_ONCE = ["review-1-Mythos", "review-1-Opus", "report"];

test("passes a change with no findings after one round, and tells the lead once", async () => {
  const { steps, turn, result, base, heads, repo, tags } = await play({ review: () => report() });
  expect(steps).toEqual(PASSED_AT_ONCE);
  expect(result).toMatchObject({ result: "passed", why: "passed in 1 round", head: heads[0] });
  expect(turn("review-1-Mythos").model?.model).toBe("claude-mythos-5-2");
  // By an alias, which the server's catalog resolves to its newest Opus.
  expect(
    resolveClaudeModelSlug(BUNDLED_CLAUDE_MODEL_CATALOG, turn("review-1-Opus").model!.model),
  ).toMatch(/^claude-opus-/);
  expect(turn("review-1-Opus").project).toBe("/project");
  expect(tags).toEqual(["review", "ordinary", "passed"]);
  const { prompt } = turn("review-1-Opus");
  expect(prompt).toContain(`${base}...${heads[0]} is ordinary.\nEarlier rounds: none\n`);
  expect(prompt).toContain("Work in a clone of your own.");
  expect(prompt).toContain("Your labels are P1, P2");
  expect(turn("report").thread).toBe(`lead-${repo}`);
  expect(turn("report").prompt).toContain(`Review of "${repo}": passed.`);
  expect(turn("report").prompt).toContain(
    `\nRound 1 read ${heads[0]}, where the checkout was when the run ended.\n`,
  );
});

test("fixes findings that are no real fault and starts no new round", async () => {
  const { steps, turn, result, heads, repo } = await play({
    review: (_, step) =>
      report({
        verdict: "CHANGES",
        findings: opus(step)
          ? [
              finding("nit"),
              finding("should", { about: "checks" }),
              finding("pre-existing", { harm: true }),
            ]
          : [finding("nit")],
      }),
    answers: (ids) =>
      ids.map((id) => ({
        id,
        outcome: { M1: "fixed", P1: "left", P2: "fixed", P3: "follow-up" }[id]!,
        note: "why",
      })),
  });
  expect(steps).toEqual(["review-1-Mythos", "review-1-Opus", "fix-1", "report"]);
  expect(turn("fix-1").thread).toBe(`builder-${repo}`);
  expect(result).toMatchObject({ result: "passed", head: heads[1] });
  expect(result.rounds).toEqual([
    "round 1, Mythos: M1 nit fixed",
    "round 1, Opus: P1 nit left: why, P2 should fixed, P3 pre-existing follow-up",
  ]);
  // What the lead still judges is whole; a fix is a line, and the message says nobody read it.
  const told = turn("report").prompt;
  expect(told).toContain(
    `no reviewer had seen what came after round 1: \`git diff ${heads[0]}..${heads[1]}\`.\n`,
  );
  expect(told).toMatch(
    /an old bug fixed:\n- P1 [^\n]*Outcome: left: why\n- P3 [^\n]*Outcome: follow-up: why\n\n/,
  );
  expect(told).toContain(
    [
      "Fixed and not read again, no real fault (whole in the files the notes name):",
      "- M1 [nit, about behaviour] file:1",
      "- P2 [should, about checks] file:1",
      "",
      "Fixed, and closed by a re-review (whole in the files the notes name):",
      "- none",
      "",
    ].join("\n"),
  );
});

test("sends an ordinary change's fixes back to one reviewer, with both reviewers' findings", async () => {
  const { steps, turn, result, heads } = await play({
    review: (round, step) =>
      round === 1
        ? report({ findings: [opus(step) ? REAL : finding("should")] })
        : report({ earlier: resolved("P1", "M1") }),
  });
  // Opus has the blocker, Mythos only a should.
  expect(steps).toEqual([
    "review-1-Mythos",
    "review-1-Opus",
    "fix-1",
    "gate-1",
    "review-2-Opus",
    "report",
  ]);
  const again = turn("review-2-Opus").prompt;
  expect(again).toContain(`round 2. The fix range is \`git diff ${heads[0]}..${heads[1]}\``);
  expect(again).toContain("Your highest label so far is P1.");
  expect(again).toContain("P1 [blocker] file:1: a blocker here. Fix: mend it. Outcome: fixed");
  expect(again).toMatch(/M1 \[should\].*\(Mythos's finding\)/);
  expect(result.why).toBe("passed in 2 rounds");
});

test.each([
  ["Opus with more of them", 1, 2, "review-2-Opus"],
  ["Mythos on a tie", 1, 1, "review-2-Mythos"],
])("sends real faults without a blocker back to %s", async (_, mythos, opuses, reader) => {
  const { steps } = await play({
    review: (round, step) =>
      round === 1
        ? report({ findings: Array(opus(step) ? opuses : mythos).fill(finding("should")) })
        : report({ earlier: resolved("M1", "P1", "P2") }),
  });
  expect(steps.filter((step) => step.startsWith("review-2"))).toEqual([reader]);
});

test("keeps round 2's reader for round 3, whoever wrote what is still open", async () => {
  const { steps, turn, result } = await play({
    // Opus has more real faults in round 1; only Mythos's is open after round 2.
    review: (round, step) => {
      if (round === 1) return report({ findings: opus(step) ? [REAL, REAL] : [REAL] });
      return round === 2
        ? report({
            verdict: "CHANGES",
            earlier: [...resolved("P1", "P2"), { id: "M1", status: "open", why: "half done" }],
          })
        : report({ earlier: resolved("M1") });
    },
  });
  expect(steps.filter((step) => step.startsWith("review-3"))).toEqual(["review-3-Opus"]);
  expect(turn("review-3-Opus").prompt).not.toContain("P1 [");
  // The finding is Mythos's; the line is the one reader's.
  expect(result.rounds[2]).toBe("round 2, Opus: M1 blocker fixed");
  // `CHANGES` for a finding still open is no gap.
  expect(result.why).toBe("passed in 3 rounds");
});

test("reads the commit a branch stood at, not where the fixes move it", async () => {
  const { turn, heads } = await play({ input: { head: "main" }, review: TWO_ROUNDS });
  expect(turn("review-2-Opus").prompt).toContain(`git diff ${heads[0]}..${heads[1]}`);
});

test("tells a reviewer that joins in round 2 what was found before it", async () => {
  const { turn, base, heads } = await play({
    input: { rereader: "Mythos" },
    review: (round, step) => (round === 1 && !opus(step) ? undefined : TWO_ROUNDS(round, step)),
  });
  const { prompt } = turn("review-2-Mythos");
  expect(prompt).toContain(`git diff ${base}..${heads[1]}`);
  expect(prompt).toContain("Your highest label so far is none.");
  expect(prompt).toContain("P1 [blocker]");
});

test("lets the input name who reads again", async () => {
  const { steps } = await play({
    input: { rereader: "Mythos" },
    review: (round, step) =>
      round === 1
        ? report({ findings: opus(step) ? [REAL] : [] })
        : report({ earlier: resolved("P1") }),
  });
  expect(steps).toContain("review-2-Mythos");
  expect(steps).not.toContain("review-2-Opus");
});

test("ends after round 1's fixes when the input says so, and does not call it passed", async () => {
  const { steps, result } = await play({
    input: { stopAfterFixes: true },
    review: (_, step) => report({ findings: opus(step) ? [REAL] : [] }),
  });
  expect(steps).toEqual(["review-1-Mythos", "review-1-Opus", "fix-1", "report"]);
  expect(result).toMatchObject({
    result: "fixed, not read again",
    why: "the input ends it after round 1's fixes; real faults: P1",
  });
});

const TWO_ROUNDS = (round: number, step: string) =>
  round === 1
    ? report({ findings: opus(step) ? [REAL] : [] })
    : report({ earlier: resolved("P1") });

test("hands the lead the fix range before a re-review, which reads the head the lead names", async () => {
  let added = "";
  const { turn, result, heads, repo } = await play({
    review: TWO_ROUNDS,
    gate: (at) => ({
      decision: "go",
      head: (added = commit(at, "the builder adds to it")),
      evidence: "8 faults caught",
    }),
  });
  expect(turn("gate-1").thread).toBe(`lead-${repo}`);
  expect(turn("gate-1").prompt).toContain(`git diff ${heads[0]}..${heads[1]}`);
  expect(turn("gate-1").prompt).toMatch(
    /settled:\n- none\n\nFixed \(each whole, with its answer, in [^\n]*-1-answers\.md\):\n- P1 \[blocker, about behaviour\] file:1\n/,
  );
  expect(turn("review-2-Opus").prompt).toContain(`git diff ${heads[0]}..${added}`);
  // brief.md: a reviewer is never told that a fix was verified.
  expect(turn("review-2-Opus").prompt).not.toContain("8 faults caught");
  expect(turn("report").prompt).toContain("go: 8 faults caught");
  expect(result).toMatchObject({ result: "passed", head: added });
});

test.each<[string, Scenario["gate"], string]>([
  ["says stop", () => ({ decision: "stop", head: "", evidence: "no" }), "the lead stopped it"],
  ["gives no word", () => undefined, "the lead gave no word before round 2"],
  [
    "names a commit the checkout is not at",
    (repo) => ({ decision: "go", head: git(repo, "rev-parse", "HEAD~1"), evidence: "" }),
    "the lead's head",
  ],
  [
    "names a head that dropped the fixes",
    (repo) => {
      git(repo, "reset", "-q", "--hard", "HEAD~1");
      return { decision: "go", head: git(repo, "rev-parse", "HEAD"), evidence: "" };
    },
    "the lead's head",
  ],
])("reads nothing again when the lead %s", async (_, gate, why) => {
  const { steps, result } = await play({ review: TWO_ROUNDS, gate });
  expect(steps).not.toContain("review-2-Opus");
  expect(steps).toContain("report");
  expect(result.result).toBe("stopped");
  expect(result.why).toContain(why);
});

test.each([
  ["a rare loss in a nit", finding("nit", { harm: true })],
  ["a should about behaviour", finding("should")],
])("starts another round for %s, even left", async (_, fault) => {
  const { steps } = await play({
    review: (round, step) =>
      !opus(step) && round === 1
        ? report({ findings: [fault] })
        : report({ earlier: resolved("M1") }),
    answers: answered("left"),
  });
  expect(steps).toContain("review-2-Mythos");
});

test("keeps a harmful nit the builder left open for the lead when the run ends early", async () => {
  const { turn } = await play({
    input: { stopAfterFixes: true },
    review: (_, step) =>
      report({ findings: opus(step) ? [finding("nit", { harm: true }), finding("nit")] : [] }),
    answers: answered("left"),
  });
  const told = turn("report").prompt;
  expect(told).toMatch(/for your ruling:\n- P1 .*OPEN: left it\n\n/);
  expect(told).toMatch(/nobody read again:\n- none\n\nLeft, [^\n]*:\n- P2 /);
  expect(told).toMatch(/\nFixed and not read again[^\n]*:\n- none\n/);
});

test("stops an ordinary change at round 3 with a real fault open, and sends no more fixes", async () => {
  const { steps, turn, result } = await play({
    review: (round, step) =>
      opus(step)
        ? report()
        : report({ earlier: round === 1 ? [] : resolved(`M${round - 1}`), findings: [REAL] }),
  });
  expect(steps.filter((step) => step.startsWith("review-"))).toHaveLength(4);
  expect(steps.filter((step) => step.startsWith("fix-"))).toEqual(["fix-1", "fix-2"]);
  expect(result).toMatchObject({
    result: "change the approach",
    why: "round 3 left a real fault: M3",
  });
  expect(turn("report").prompt).toMatch(/for your ruling:\n- M3 .*OPEN/);
});

test("reads a risky change with both reviewers every round, past round 3", async () => {
  const { steps, result } = await play({
    input: { kind: "risky" },
    review: (round, step) =>
      opus(step)
        ? report({ kind: "risky" })
        : report({
            kind: "risky",
            earlier: round === 1 ? [] : resolved(`M${round - 1}`),
            findings: round < 5 ? [REAL] : [],
          }),
  });
  expect(steps.filter((step) => step.startsWith("review-"))).toHaveLength(10);
  expect(result.why).toBe("passed in 5 rounds");
});

test("treats a change as risky once a reviewer calls it that", async () => {
  const { steps, turn, result, heads, base, tags } = await play({
    review: (round, step) =>
      round === 1 ? TWO_ROUNDS(round, step) : report({ kind: "risky", earlier: resolved("P1") }),
  });
  // Round 2, by Opus alone, found nothing; a risky change still needs a round of both.
  expect(steps).toEqual([
    "review-1-Mythos",
    "review-1-Opus",
    "fix-1",
    "gate-1",
    "review-2-Opus",
    "gate-2",
    "review-3-Mythos",
    "review-3-Opus",
    "report",
  ]);
  expect(turn("review-3-Mythos").prompt).toContain("is risky.");
  // From the head Mythos last read, in round 1, not from round 2's.
  expect(turn("review-3-Mythos").prompt).toContain(`git diff ${heads[0]}..${heads[1]}`);
  // Opus has read up to this head and was told of no fix since, so it reads the whole change.
  expect(turn("review-3-Opus").prompt).toContain(`git diff ${base}..${heads[1]}`);
  expect(turn("gate-2").prompt).toContain("called the change risky");
  expect(turn("gate-2").prompt).not.toContain("git diff");
  expect(turn("gate-2").prompt).toContain("\n\nFixed:\n- none\n");
  expect(result.result).toBe("passed");
  expect(tags).toEqual(["review", "risky", "passed"]);
});

test("does not call a real fault closed that was fixed and never read again", async () => {
  const early = await play({
    input: { stopAfterFixes: true },
    review: (_, step) => report({ findings: opus(step) ? [REAL, finding("nit")] : [] }),
  });
  expect(early.turn("report").prompt).toMatch(
    /nobody read again:\n- P1 [^\n]*Outcome: fixed[^\n]*\n\n/,
  );
  expect(early.turn("report").prompt).toMatch(/\nFixed and not read again[^\n]*:\n- P2 /);
  const read = await play({ review: TWO_ROUNDS });
  expect(read.turn("report").prompt).toMatch(/nobody read again:\n- none\n/);
  expect(read.turn("report").prompt).toMatch(/\nFixed and not read again[^\n]*:\n- none\n/);
  expect(read.turn("report").prompt).toMatch(/closed by a re-review[^\n]*:\n- P1 /);
  expect(read.turn("report").prompt).toContain(
    `\nRound 2 read ${read.heads[1]}, where the checkout was when the run ended.\n`,
  );
});

test("does not ask again about the other reviewer's finding once it is resolved", async () => {
  const { turn } = await play({
    review: (round, step) => {
      if (round === 1) return report({ findings: [REAL] });
      return round === 2
        ? report({ earlier: resolved("M1", "P1"), findings: [REAL] })
        : report({ earlier: resolved(opus(step) ? "P2" : "M2") });
    },
    input: { rereader: "Opus" },
  });
  expect(turn("review-2-Opus").prompt).toContain("M1 [blocker]");
  expect(turn("review-3-Opus").prompt).toContain("P2 [blocker]");
  expect(turn("review-3-Opus").prompt).not.toContain("M1 [");
});

test("takes the other reviewer's finding by the name the brief has it written with", async () => {
  const { steps, result } = await play({
    input: { rereader: "Opus" },
    review: (round) =>
      round === 1 ? report({ findings: [REAL] }) : report({ earlier: resolved("Mythos M1", "P1") }),
  });
  expect(steps).not.toContain("fix-2");
  expect(result.why).toBe("passed in 2 rounds");
});

test("reopens a closed finding that a later round reports open, though it was not asked", async () => {
  const { turn, result } = await play({
    review: (round, step) => {
      if (round === 1) return report({ findings: opus(step) ? [REAL, REAL] : [] });
      if (round === 2) return report({ earlier: resolved("P1", "P2"), findings: [REAL] });
      return report({
        verdict: "CHANGES",
        earlier: [...resolved("P3"), { id: "P1", status: "open", why: "fix 2 broke it again" }],
        findings: [finding("nit")],
      });
    },
  });
  expect(result).toMatchObject({
    result: "change the approach",
    why: "round 3 left a real fault: P1",
  });
  expect(turn("report").prompt).toMatch(/for your ruling:\n- P1 .*OPEN: still open: fix 2 broke/);
  // The builder's answer from round 1 is not what the log says of it now.
  expect(result.rounds.at(-1)).toBe("round 3, Opus: P4 nit open, P1 blocker open");
});

test("does not pass on an open finding under a label no finding has", async () => {
  const { result } = await play({
    review: (_, step) =>
      report(opus(step) ? { earlier: [{ id: "P7", status: "open", why: "it leaks" }] } : {}),
  });
  expect(result).toMatchObject({
    result: "incomplete",
    why: "Opus, round 1, has P7 open: it leaks",
  });
});

test("lists a reopened fault that was fixed again as not read again", async () => {
  const { turn, result } = await play({
    input: { kind: "risky" },
    review: (round, step) => {
      const mythos = [{}, { findings: [REAL] }, { earlier: resolved("M1") }][round - 1];
      const more = [
        { findings: [REAL] },
        { earlier: resolved("P1") },
        // Not asked about in round 3, under the name brief.md writes, and all that this report holds.
        { verdict: "CHANGES", earlier: [{ id: "Opus P1", status: "open", why: "it is back" }] },
      ][round - 1];
      return report({ kind: "risky", ...(opus(step) ? more : mythos) });
    },
    gate: (repo, round) => ({
      decision: round === 3 ? "stop" : "go",
      head: git(repo, "rev-parse", "HEAD"),
      evidence: "",
    }),
  });
  expect(turn("fix-3").prompt).toContain("P1 [blocker]");
  expect(result.why).toBe("the lead stopped it");
  const told = turn("report").prompt;
  expect(told).toMatch(/nobody read again:\n- P1 [^\n]*\n\n/);
  expect(told).toMatch(/closed by a re-review[^\n]*:\n- M1 /);
  expect(told).toContain("no reviewer had seen what came after round 3: ");
  expect(told).not.toContain("listed none");
});

test("asks the builder once about a finding both reviewers report open", async () => {
  const { turn } = await play({
    input: { kind: "risky" },
    review: (round, step) => {
      if (round === 1) return report({ kind: "risky", findings: opus(step) ? [REAL] : [] });
      return report({ kind: "risky", ...(round === 2 ? STILL : { earlier: resolved("P1") }) });
    },
  });
  expect(turn("fix-2").prompt.match(/^- P1 \[/gm)).toHaveLength(1);
});

test("does not pass, or ask the builder again, on an old bug reported open unasked", async () => {
  const { steps, result } = await play({
    review: (round, step) => {
      if (round === 1) {
        return report({ findings: opus(step) ? [REAL, finding("pre-existing")] : [] });
      }
      return round === 2
        ? report({ earlier: resolved("P1"), findings: [REAL] })
        : report({
            earlier: [...resolved("P3"), { id: "P2", status: "open", why: "still there" }],
          });
    },
    answers: (ids) =>
      ids.map((id) => ({ id, outcome: id === "P2" ? "follow-up" : "fixed", note: "" })),
  });
  expect(steps).not.toContain("fix-3");
  expect(result).toMatchObject({
    result: "incomplete",
    why: "Opus, round 3, has P2 open: still there",
  });
});

test("logs a fault open that was answered fixed and found open again", async () => {
  const { result } = await play({
    review: (round, step) => (round === 1 ? TWO_ROUNDS(round, step) : report(STILL)),
  });
  expect(result.result).toBe("change the approach");
  expect(result.rounds).toEqual([
    "round 1, Mythos: no findings",
    "round 1, Opus: P1 blocker fixed",
    "round 2, Opus: P1 blocker fixed",
    "round 3, Opus: P1 blocker open",
  ]);
});

const STILL = { earlier: [{ id: "P1", status: "open", why: "no evidence" }] };

test.each(["wrong", "left", "follow-up"])(
  "stops when real faults are answered %s two rounds running",
  async (outcome) => {
    const { steps, result } = await play({
      review: (round, step) => (round === 1 ? TWO_ROUNDS(round, step) : report(STILL)),
      answers: answered(outcome),
    });
    expect(steps).not.toContain("review-3-Opus");
    expect(result.result).toBe("doubt theater");
  },
);

test("does not count a nit answered wrong as doubt theater", async () => {
  const { result } = await play({
    review: (round, step) => {
      if (round === 1) return report({ findings: opus(step) ? [REAL, finding("nit")] : [] });
      return round === 2
        ? report({
            earlier: [...resolved("P1"), { id: "P2", status: "open", why: "it is there" }],
            findings: [REAL],
          })
        : report({ earlier: resolved("P2", "P3") });
    },
    answers: (ids) => ids.map((id) => ({ id, outcome: id === "P2" ? "wrong" : "fixed", note: "" })),
  });
  expect(result.why).toBe("passed in 3 rounds");
});

test("counts only rounds in a row as doubt theater", async () => {
  const { result } = await play({
    input: { kind: "risky" },
    review: (round, step) => {
      if (!opus(step)) return report({ kind: "risky" });
      if (round === 4) return report({ kind: "risky", earlier: resolved("P1") });
      return report({ kind: "risky", ...(round === 1 ? { findings: [REAL] } : STILL) });
    },
    answers: (ids, round) => answered(round === 2 ? "fixed" : "wrong")(ids),
  });
  expect(result.why).toBe("passed in 4 rounds");
});

test("leaves a finding answered wrong to a re-review or the lead, never to the builder", async () => {
  const alone = await play({
    review: (_, step) => report({ findings: opus(step) ? [finding("nit")] : [] }),
    answers: answered("wrong"),
  });
  expect(alone.result).toMatchObject({
    result: "incomplete",
    why: "waiting on your ruling: P1",
  });
  expect(alone.turn("report").prompt).toMatch(/for your ruling:\n- P1 .*OPEN: wrong it/);
  const accepted = await play({
    review: TWO_ROUNDS,
    answers: answered("wrong"),
    build: (repo) => git(repo, "rev-parse", "HEAD"),
  });
  // Nothing was committed, and an answer to judge is no reason to read the whole change again.
  const { heads } = accepted;
  expect(accepted.turn("review-2-Opus").prompt).toContain(`git diff ${heads[0]}..${heads[0]}`);
  expect(accepted.result.result).toBe("passed");
  expect(accepted.turn("report").prompt).toMatch(/for your ruling:\n- P1 .*wrong: wrong it/);
});

test("gives the lead a contested finding whole, with the builder's reason and the reviewer's", async () => {
  const fault = finding("blocker", { scenario: "first line.\nsecond line.", fix: "all of it." });
  const reason = `the caller holds the lock.\n${"evidence ".repeat(200)}end`;
  const wrong = (ids: ReadonlyArray<string>) =>
    ids.map((id) => ({ id, outcome: "wrong", note: reason }));
  const first = (_: number, step: string) => report({ findings: opus(step) ? [fault] : [] });
  const waiting = await play({
    input: { stopAfterFixes: true },
    review: first,
    answers: wrong,
  });
  expect(waiting.turn("report").prompt).toContain(
    `P1 [blocker] file:1: first line.\nsecond line. Fix: all of it. Outcome: wrong, OPEN: ${reason}`,
  );
  // Round 3 finds it open again and the run ends there, with no new answer from the builder.
  const disputed = await play({
    review: (round, step) => (round === 1 ? first(round, step) : report(STILL)),
    answers: (ids, round) => (round === 1 ? answered("fixed")(ids) : wrong(ids)),
  });
  expect(disputed.result.result).toBe("change the approach");
  expect(disputed.turn("report").prompt).toContain(
    `still open: no evidence (the builder's last answer: wrong: ${reason})`,
  );
});

test("counts an earlier finding the re-review does not mention as open", async () => {
  const { turn } = await play({
    review: (round, step) => (round === 1 ? TWO_ROUNDS(round, step) : report()),
  });
  expect(turn("fix-2").prompt).toContain("still open: the re-review gave it no status");
});

test("gives an old bug the builder fixed whole, as no reviewer was asked about it", async () => {
  const { turn } = await play({
    review: (round, step) =>
      round === 1
        ? report({ findings: opus(step) ? [REAL, finding("pre-existing", { harm: true })] : [] })
        : report({ earlier: resolved("P1") }),
  });
  const told = turn("report").prompt;
  expect(told).toMatch(/an old bug fixed:\n- P2 [^\n]*Outcome: fixed: fixed it\n\n/);
  expect(told).toMatch(/Fixed and not read again[^\n]*:\n- none\n/);
});

test("carries a pre-existing finding but asks nobody for its status", async () => {
  const { steps, turn, result } = await play({
    review: (round, step) =>
      round === 1
        ? report({ findings: opus(step) ? [REAL, finding("pre-existing")] : [] })
        : report({ earlier: resolved("P1") }),
    answers: (ids) =>
      ids.map((id) => ({ id, outcome: id === "P2" ? "follow-up" : "fixed", note: "" })),
  });
  expect(turn("review-2-Opus").prompt).toContain("P2 [pre-existing]");
  expect(steps).not.toContain("fix-2");
  expect(result.result).toBe("passed");
});

test("gives the lead whole, before a re-review, what the builder did not fix", async () => {
  const { turn } = await play({
    review: (round, step) =>
      round > 1
        ? report({ earlier: resolved("P1", "P2", "P3") })
        : report({ findings: opus(step) ? [REAL, REAL, finding("nit")] : [] }),
    answers: (ids) =>
      ids.map((id) => ({
        id,
        outcome: { P1: "fixed", P2: "wrong", P3: "left" }[id]!,
        note: `why ${id}`,
      })),
  });
  expect(turn("gate-1").prompt).toMatch(
    /settled:\n- P2 .*Fix: mend it\. Outcome: wrong, OPEN: why P2\n- P3 .*Outcome: left: why P3\n\nFixed [^\n]*:\n- P1 \[blocker, about behaviour\] file:1\n\n/,
  );
});

test("tells the lead, before a re-review, of what an earlier round left open, and no more", async () => {
  const { turn } = await play({
    review: (round, step) => {
      if (round === 1) {
        const own = [REAL, finding("pre-existing")];
        return report({ findings: opus(step) ? own : [finding("nit")] });
      }
      // M1 is closed since round 1.
      return report({
        earlier: [...resolved("M1"), ...(round === 2 ? STILL.earlier : resolved("P1"))],
      });
    },
    answers: (ids) =>
      ids.map((id) => ({ id, outcome: id === "P2" ? "wrong" : "fixed", note: `why ${id}` })),
  });
  expect(turn("gate-2").prompt).toMatch(
    /settled:\n- P2 [^\n]*Outcome: wrong, OPEN: why P2\n\nFixed [^\n]*:\n- P1 [^\n]*\n\n/,
  );
});

test.each<[string, Partial<Scenario>, string]>([
  [
    "called fixed with no commit",
    { build: (repo) => git(repo, "rev-parse", "HEAD") },
    "called fixed with no new commit: fixed it",
  ],
  ["not answered", { answers: () => [] }, "the builder gave no answer"],
])("does not call a finding fixed that was %s and then resolved", async (_, more, note) => {
  const { turn, result } = await play({ review: TWO_ROUNDS, ...more });
  expect(result.result).toBe("passed");
  const told = turn("report").prompt;
  expect(told).toMatch(
    new RegExp(`closed without a fix[^\\n]*:\\n- P1 [^\\n]*none: ${note}\\n\\n`),
  );
  expect(told).toMatch(/closed by a re-review[^\n]*:\n- none\n/);
});

test("keeps every report whole in the folder the input names", async () => {
  const { repo, turn } = await play({
    review: (round, step) => ({ ...TWO_ROUNDS(round, step), text: `all of ${step}` }),
  });
  const names = NodeFS.readdirSync(`${repo}.reports`);
  expect(names.map((name) => name.replace(/^[^-]+-/, "")).toSorted()).toEqual([
    "1-Mythos.md",
    "1-Opus.md",
    "1-answers.md",
    "2-Opus.md",
  ]);
  expect(
    names.map((name) => NodeFS.readFileSync(NodePath.join(`${repo}.reports`, name), "utf8")),
  ).toEqual(
    expect.arrayContaining([
      "all of review-2-Opus\n",
      "P1 [blocker] file:1: a blocker here. Fix: mend it. Outcome: fixed: fixed it\n",
    ]),
  );
  expect(turn("report").prompt).toMatch(/the builder's answers, round 1: [^\n]*-1-answers\.md\n/);
  expect(turn("report").prompt).toContain(`${repo}.reports/`);
});

test.each([
  ["text that fits no finding", { other: ["the lock is odd"] }, "wrote: the lock is odd"],
  [
    "CHANGES with nothing listed",
    { verdict: "CHANGES" },
    "asked for changes in round 1 and listed none",
  ],
])("does not pass on %s", async (_, more, why) => {
  const { result } = await play({ review: (_, step) => report(opus(step) ? more : {}) });
  expect(result.result).toBe("incomplete");
  expect(result.why).toContain(why);
});

test("has Fable stand in for a reviewer at its usage limit, and says so", async () => {
  const { steps, turn, result } = await play({
    review: (_, step) => (step === "review-1-Mythos" ? undefined : report()),
  });
  // Once each: a usage limit is not tried again at once.
  expect(steps).toEqual(["review-1-Mythos", "review-1-Mythos-stand-in", "review-1-Opus", "report"]);
  expect(turn("review-1-Mythos-stand-in").model?.model).toBe("claude-fable-5-2");
  expect(result.result).toBe("passed");
  expect(result.rounds[0]).toBe("round 1, Fable for Mythos: no findings");
  expect(turn("report").prompt).toContain("Mythos was not reached in round 1");
});

test("passes a re-review by the stand-in, after a first round by both", async () => {
  const { steps, result } = await play({
    review: (round, step) => (step === "review-2-Opus" ? undefined : TWO_ROUNDS(round, step)),
  });
  expect(steps).toContain("review-2-Opus-stand-in");
  expect(result).toMatchObject({ result: "passed", why: "passed in 2 rounds" });
});

test("does not pass on two reviews that are both the stand-in's", async () => {
  const { result } = await play({
    review: (_, step) => (step.endsWith("stand-in") ? report() : undefined),
  });
  expect(result).toMatchObject({
    result: "incomplete",
    why: "both reviews of round 1 are Fable's, one opinion twice",
  });
});

test("does not pass when a report could not be written", async () => {
  const { result, tags } = await play({
    input: { reports: "/dev/null/reports" },
    review: () => report(),
  });
  expect(result.result).toBe("incomplete");
  expect(result.why).toContain("Mythos's report of round 1 is in no file");
  expect(tags).toContain("incomplete");
});

test.each([
  ["answers", "the builder's answers of round 1 are in no file"],
  ["Opus", "Opus's report of round 1 is in no file"],
])("gives a fix whole, and does not pass, with no file for the %s", async (what, why) => {
  const one = change({ review: TWO_ROUNDS });
  // The others go in, and a folder stands where this one would: only the run's id names it.
  let seen: Seen | undefined;
  await drive([one], (world) =>
    world.server((workflows) =>
      Effect.gen(function* () {
        const runId = yield* one.start(workflows);
        NodeFS.mkdirSync(`${one.repo}.reports/${runId}-1-${what}.md`, { recursive: true });
        const ended = yield* ending(workflows, world, runId, one);
        if (typeof ended === "string") return [ended];
        seen = ended;
        return [];
      }),
    ),
  );
  expect(seen!.result.result).toBe("incomplete");
  expect(seen!.result.why).toContain(why);
  const whole = "P1 [blocker] file:1: a blocker here. Fix: mend it. Outcome: fixed: fixed it";
  expect(seen!.turn("gate-1").prompt).toContain(`\n\nFixed:\n- ${whole}\n`);
  expect(seen!.turn("report").prompt).toContain(`re-review:\n- ${whole}\n`);
  expect(seen!.turn("report").prompt).not.toContain("whole in the files");
});

test("stays paused, for all to see, when its last message does not reach the lead", async () => {
  const one = change({ review: () => report(), told: DIED });
  await drive([one], (world) =>
    world.server((workflows) =>
      Effect.gen(function* () {
        const ended = yield* ending(workflows, world, yield* one.start(workflows), one);
        expect(ended).toMatch(/^it is paused: /);
        return [];
      }),
    ),
  );
});

test("never passes with a reviewer nobody stood in for", async () => {
  const one = await play({
    review: (_, step) => (step.includes("Mythos") ? undefined : report()),
  });
  expect(one.result).toMatchObject({
    result: "incomplete",
    why: "Mythos was not reached in round 1",
  });
  const none = await play({ review: () => undefined });
  expect(none.result.why).toBe("no reviewer was reached in round 1");
  expect(none.steps).toContain("report");
  expect(none.turn("report").prompt).toContain("\nNo reviewer read it.\n");
});

test("passes on a nit left as it is, with nothing to commit", async () => {
  const { result, heads } = await play({
    review: (_, step) => report({ findings: opus(step) ? [finding("nit")] : [] }),
    answers: answered("left"),
    build: (repo) => git(repo, "rev-parse", "HEAD"),
  });
  expect(result).toMatchObject({ result: "passed", head: heads[0] });
});

const ONE_CHECK = (round: number, step: string) =>
  report({ findings: round === 1 && opus(step) ? [finding("should", { about: "checks" })] : [] });

test("asks a builder whose turn dies once more, on its own thread, and then tells the lead", async () => {
  const once = await play({ review: ONE_CHECK, fails: (nth) => (nth === 1 ? DIED : undefined) });
  expect(once.steps.filter((step) => step === "fix-1")).toHaveLength(2);
  expect(once.result.result).toBe("passed");
  const twice = await play({ review: ONE_CHECK, fails: () => DIED });
  expect(twice.result.result).toBe("stopped");
  expect(twice.result.why).toContain("the builder gave no result");
  expect(twice.steps).toContain("report");
});

test("tells the lead of work a builder left behind when its turn died", async () => {
  let left = "";
  const { turn, result, heads } = await play({
    review: ONE_CHECK,
    fails: (nth, repo) => {
      if (nth === 1) left = commit(repo, "half of it");
      else NodeFS.writeFileSync(NodePath.join(repo, "file"), "and more");
      return DIED;
    },
  });
  expect(result).toMatchObject({ result: "stopped", head: heads[0] });
  expect(turn("report").prompt).toContain(
    `no reviewer had seen what came after round 1: \`git diff ${heads[0]}..${left}\`. The checkout also had changes in no commit then.\n`,
  );
});

test("says so when it cannot read where the checkout is", async () => {
  const { turn, heads } = await play({
    review: TWO_ROUNDS,
    gate: (repo) => {
      NodeFS.rmSync(NodePath.join(repo, ".git"), { recursive: true });
      return { decision: "stop", head: "", evidence: "" };
    },
  });
  expect(turn("report").prompt).toContain(
    `Round 1 read ${heads[0]}. Where the checkout was when the run ended could not be read: `,
  );
});

test.each<[string, Partial<Scenario>, string]>([
  ["a finding left out", { answers: () => [] }, "incomplete"],
  ["a should left as if a nit", { answers: answered("left") }, "incomplete"],
  ["a should sent off as pre-existing", { answers: answered("follow-up") }, "incomplete"],
  ["the same head for a fix", { build: (repo) => git(repo, "rev-parse", "HEAD") }, "incomplete"],
  [
    "a checkout with changes left in it",
    {
      build: (repo) => {
        const sha = commit(repo, "fix");
        NodeFS.writeFileSync(NodePath.join(repo, "file"), "more");
        return sha;
      },
    },
    "stopped",
  ],
  [
    "a head the checkout is not at",
    {
      build: (repo) => {
        commit(repo, "fix");
        return git(repo, "rev-parse", "HEAD~1");
      },
    },
    "stopped",
  ],
  [
    "a head that dropped the reviewed commit",
    {
      build: (repo) => {
        git(repo, "reset", "-q", "--hard", "HEAD~1");
        return commit(repo, "rewritten");
      },
    },
    "stopped",
  ],
])("does not pass on %s", async (_, builder, ends) => {
  const { result, steps } = await play({ review: ONE_CHECK, ...builder });
  expect(result.result).toBe(ends);
  expect(steps).toContain("report");
});

test.each([
  ["unfilled", `${BRIEF} {{GOAL}}`, "unfilled GOAL; missing none"],
  ["without a placeholder it fills", "{{BASE}} {{HEAD}} {{KIND}}", "unfilled none; missing ROUNDS"],
])("starts no reviewer on a brief %s, and says why", async (_, brief, why) => {
  const { steps, result } = await play({ brief, review: () => report() });
  expect(steps).toEqual(["report"]);
  expect(result.result).toBe("stopped");
  expect(result.why).toContain(why);
});

test("runs two changes at once without mixing them", async () => {
  const faulty = change({ review: TWO_ROUNDS });
  const clean = change({ review: () => report() });
  await drive([faulty, clean], (world) =>
    world.server((workflows) =>
      Effect.gen(function* () {
        const ids = [yield* faulty.start(workflows), yield* clean.start(workflows)];
        const [first, second] = yield* Effect.all(
          [ending(workflows, world, ids[0]!, faulty), ending(workflows, world, ids[1]!, clean)],
          { concurrency: 2 },
        );
        if (typeof first === "string" || typeof second === "string")
          return ["a run did not complete"];
        expect(first.result).toMatchObject({ why: "passed in 2 rounds", head: faulty.heads[1] });
        expect(second.steps).toEqual(PASSED_AT_ONCE);
        expect(second.result.head).toBe(clean.heads[0]);
        return [];
      }),
    ),
  );
});

/** Holds the run in its `head-1` step: `git status` waits while `hold` exists. */
const holdAfterFixes = () => {
  const bin = NodeFS.mkdtempSync(NodePath.join(root, "bin-"));
  const hold = NodePath.join(bin, "hold");
  NodeFS.writeFileSync(
    NodePath.join(bin, "git"),
    `#!/bin/sh\ncase "$*" in *status*) while [ -e '${hold}' ]; do sleep 0.05; done;; esac\nexec /usr/bin/git "$@"\n`,
    { mode: 0o755 },
  );
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  return {
    on: () => NodeFS.writeFileSync(hold, ""),
    off: () => {
      NodeFS.rmSync(hold, { force: true });
      process.env.PATH = path;
    },
  };
};
const reachesStep = Effect.fn(function* (
  workflows: Workflows.Workflows["Service"],
  runId: string,
  name: string,
) {
  // oxlint-disable-next-line t3code/no-polling-loop-in-tests -- a step's start is no event a test can wait for; bounded at 30 s.
  for (let waited = 0; waited < 300; waited++) {
    const { steps } = yield* workflows.get(runId);
    if (steps.some((step) => step.name === name && step.status === "running")) return true;
    // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- the engine under test runs on the real clock.
    yield* Effect.sleep("100 millis");
  }
  return false;
});

it("carries on after the server restarts in the middle, and asks nobody twice", async () => {
  const held = holdAfterFixes();
  const one = change({
    review: TWO_ROUNDS,
    build: (repo) => {
      held.on();
      return commit(repo, "fix");
    },
  });
  let runId = "";
  await drive([one], (world) =>
    Effect.gen(function* () {
      const stopped = yield* world.server((workflows) =>
        Effect.gen(function* () {
          runId = yield* one.start(workflows);
          return yield* reachesStep(workflows, runId, "head-1");
        }),
      );
      held.off();
      if (!stopped) return ["it never reached head-1"];
      return yield* world.server((workflows) =>
        Effect.gen(function* () {
          const ended = yield* ending(workflows, world, runId, one);
          if (typeof ended === "string") return [ended];
          expect(ended.steps).toEqual([
            "review-1-Mythos",
            "review-1-Opus",
            "fix-1",
            "gate-1",
            "review-2-Opus",
            "report",
          ]);
          expect(ended.result.why).toBe("passed in 2 rounds");
          return [];
        }),
      );
    }),
  );
});
