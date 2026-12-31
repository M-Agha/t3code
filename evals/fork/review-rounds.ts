// Fork-only. A T3 workflow, not a script: a copy in ~/.t3/workflows runs once Settings → Labs →
// Workflows is on. On trial (the owner's Q1, 2026-12-31), so install.sh does not copy it.
//
// It runs the review rounds of agent-skills' `reviewing` skill for one change: Claude Mythos and
// Claude Opus read it in parallel, the builder's own thread fixes or answers each finding, and the
// skill's "When the rounds stop" decides here, in code, whether another round follows. The lead is
// asked before each re-review and told how the run ended. It never pushes, opens a pull request or
// merges, and a finding's text stays on this machine.
//
//   t3 workflow start review-rounds --key <branch>@<head> --input '{
//     "title": "…", "repo": "<the change's worktree>", "project": "<the project's folder>",
//     "base": "<merge-base>", "head": "<commit>", "kind": "ordinary" | "risky",
//     "brief": "<file>", "task": "<file>", "reports": "<folder>",
//     "builder": "<thread id>", "lead": "<thread id>",
//     "rereader": "Mythos" | "Opus" (optional), "stopAfterFixes": true (optional) }'
//
// - `brief`: the skill's brief.md with every placeholder filled except BASE, HEAD, KIND and ROUNDS,
//   which change by round and are filled here.
// - `task`: the lead's own rules for a reviewer (its clone, its test runs), added after the brief.
// - `reports`: every report, and the builder's answers of each round, are written there whole. It is
//   outside `repo` or where git ignores it.
// - `rereader`: who reads an ordinary change from round 2 on; by default the one whose real faults
//   weigh most. `stopAfterFixes`: end after round 1's fixes, for the lead to judge them itself.
//
// The change is committed and `repo` is clean, at the start and after each round's fixes.
//
// One open run per lead at a time: an answer from a later turn goes to the newest request on the
// thread (`submitRunOutput`), so a second run's gate would take the first one's answer.
//
// The server loads this with type stripping and does not type-check it; evals' typecheck does, and
// review-rounds.test.ts beside it drives it in the real engine. A changed body is a new `version`.
// Raise it only with no run open (`t3 workflow list`): a running server holds the new file back until
// the open runs end, but one that starts on it cannot carry them on until the old version returns.
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-error-in-effect-catch, effecttsgo/global-error-in-effect-failure -- a workflow file may not import effect, so Node is its only way to run git and read a file.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const { workflow, step, agent, title, tags } = T3;

const claude = (model: string) => ({
  instanceId: "claudeAgent",
  model,
  options: [{ id: "effort", value: "high" }],
});
// The one place that names the models. `opus` is the server catalog's newest Opus (MAIN-277). The
// stand-in reads for either reviewer that could not be reached (hands-off, section 3).
const MODELS = { Mythos: claude("claude-mythos-5-2"), Opus: claude("opus") };
const STAND_IN = claude("claude-fable-5-2");
/** Each reviewer's labels: M1, P1, … */
const LETTER = { Mythos: "M", Opus: "P" } as const;
type Reviewer = keyof typeof MODELS;
const REVIEWERS: ReadonlyArray<Reviewer> = ["Mythos", "Opus"];
// An ordinary change's last round. A risky one has no last round.
const LAST_ROUND = 3;
// The placeholders of brief.md filled here. Any other one left in the file ends the run.
const OURS = ["BASE", "HEAD", "KIND", "ROUNDS"];
const PLACEHOLDER = /\{\{([A-Z_]+)\}\}/g;

const Kind = Schema.Literals(["ordinary", "risky"]);
const Payload = Schema.Struct({
  title: Schema.String,
  repo: Schema.String,
  project: Schema.String,
  base: Schema.String,
  head: Schema.String,
  kind: Kind,
  brief: Schema.String,
  task: Schema.String,
  reports: Schema.String,
  builder: Schema.String,
  lead: Schema.String,
  rereader: Schema.optional(Schema.Literals(["Mythos", "Opus"])),
  stopAfterFixes: Schema.optional(Schema.Boolean),
});

const Finding = Schema.Struct({
  level: Schema.Literals(["blocker", "should", "nit", "pre-existing"]),
  /** What it is about: what the change does, or only its tests, checks and trailers. */
  about: Schema.Literals(["behaviour", "checks"]),
  /** It loses data, leaks, or gets past a login or permission, however rare the case. */
  harm: Schema.Boolean,
  place: Schema.String,
  scenario: Schema.String,
  fix: Schema.String,
});
const Report = Schema.Struct({
  kind: Kind,
  /** One per finding under "Earlier rounds", by its id as that section gives it. */
  earlier: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      status: Schema.Literals(["resolved", "open"]),
      why: Schema.String,
    }),
  ),
  /** The new findings, in label order. */
  findings: Schema.Array(Finding),
  /** What it found that fits none of the fields above, in its own words. */
  other: Schema.Array(Schema.String),
  verdict: Schema.Literals(["APPROVE", "CHANGES"]),
  /** The whole report, as the brief lays it out. */
  text: Schema.String,
});
const Outcome = Schema.Literals(["fixed", "wrong", "left", "follow-up"]);
const Fixes = Schema.Struct({
  head: Schema.String,
  answers: Schema.Array(
    Schema.Struct({ id: Schema.String, outcome: Outcome, note: Schema.String }),
  ),
});

/** The lead's word before a re-review: `head` is what is read next. */
const Gate = Schema.Struct({
  decision: Schema.Literals(["go", "stop"]),
  head: Schema.String,
  evidence: Schema.String,
});

/** A finding with what became of it so far. */
interface Entry {
  readonly id: string;
  readonly reviewer: Reviewer;
  readonly finding: typeof Finding.Type;
  /** The round whose fixes last answered it; 0 before any did. */
  answeredIn: number;
  outcome: typeof Outcome.Type | undefined;
  note: string;
  open: boolean;
  /** A re-review called it resolved. */
  confirmed: boolean;
}

/** The skill's "real fault": it starts another round and a change never passes with one open. */
const isReal = ({ level, about, harm }: typeof Finding.Type) =>
  level !== "pre-existing" &&
  (harm || level === "blocker" || (level === "should" && about === "behaviour"));

/** The reviewer whose real faults weigh most: blockers first, then how many. Mythos on a tie. */
const heaviest = (real: ReadonlyArray<Entry>): Reviewer => {
  const weight = (reviewer: Reviewer) =>
    real
      .filter((entry) => entry.reviewer === reviewer)
      .reduce((sum, { finding }) => sum + (finding.level === "blocker" ? 1000 : 1), 0);
  return weight("Opus") > weight("Mythos") ? "Opus" : "Mythos";
};

/**
 * Whether the builder's word closes this finding. `wrong` never does: a re-review or the lead closes
 * it, since a builder judging its own work has been overruled (the lead, 2026-12-31).
 */
const settles = (entry: Entry) =>
  entry.outcome === "fixed" ||
  (entry.outcome === "left" && entry.finding.level === "nit" && !isReal(entry.finding)) ||
  (entry.outcome === "follow-up" && entry.finding.level === "pre-existing");

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);
const git = (repo: string, ...args: ReadonlyArray<string>) =>
  Effect.tryPromise({
    try: (signal) => execFile("git", ["-C", repo, ...args], { timeout: 60_000, signal }),
    catch: (error) => new Error(`git ${args.join(" ")}: ${String(error)}`),
  }).pipe(Effect.map(({ stdout }) => stdout.trim()));

/** `head`'s full id, once the checkout is clean at it and it descends from `from`. */
const checkedHead = Effect.fn("checkedHead")(function* (repo: string, from: string, head: string) {
  const sha = yield* git(repo, "rev-parse", "--verify", `${head}^{commit}`);
  yield* git(repo, "merge-base", "--is-ancestor", from, sha);
  const at = yield* git(repo, "rev-parse", "HEAD");
  if (at !== sha) return yield* Effect.fail(new Error(`${repo} is at ${at}, not ${sha}`));
  const dirty = yield* git(repo, "status", "--porcelain");
  if (dirty !== "") return yield* Effect.fail(new Error(`${repo} has changes: ${dirty}`));
  return sha;
});

const readFile = (path: string) =>
  Effect.tryPromise({
    try: () => NodeFSP.readFile(path, "utf8"),
    catch: (error) => new Error(`could not read ${path}: ${String(error)}`),
  });

/** The label in an id: brief.md has a reviewer write the other one's as `Mythos M1`. */
const labelIn = (id: string) => /\b[MP]\d+\b/.exec(id)?.[0];

const lineOf = ({ id, finding }: Entry) =>
  `${id} [${finding.level}] ${finding.place}: ${finding.scenario} Fix: ${finding.fix}`;

const roundsText = (
  round: number,
  reviewer: Reviewer,
  range: string,
  highest: number,
  carried: ReadonlyArray<Entry>,
) =>
  [
    `round ${round}. The fix range is \`git diff ${range}\`. Your highest label so far is ${highest === 0 ? "none" : `${LETTER[reviewer]}${highest}`}.`,
    ...carried.map(
      (entry) =>
        `  - ${lineOf(entry)} Outcome: ${entry.outcome ?? "not answered"}: ${entry.note}${entry.reviewer === reviewer ? "" : ` (${entry.reviewer}'s finding)`}`,
    ),
  ].join("\n");

const returning = (reviewer: Reviewer) =>
  [
    "## Submitting the review",
    "",
    `Your labels are ${LETTER[reviewer]}1, ${LETTER[reviewer]}2, … in place of the brief's F1, F2. When the review is written, submit it with \`t3_submit_output\`:`,
    "",
    "- `text`: the whole review, as the brief lays it out.",
    "- `verdict`: its verdict.",
    '- `kind`: how you read the change, "ordinary" or "risky", as the brief defines risky.',
    "- `earlier`: every finding listed under Earlier rounds, by the label there, whoever wrote it, other than a pre-existing one. One you leave out counts as open.",
    "- `findings`: the new ones only, in label order. A still-open one goes in `earlier`.",
    '  - `about`: "checks" when the finding is only about tests, checks or trailers; otherwise "behaviour".',
    "  - `harm`: true when it loses data, leaks, or gets past a login or permission, however rare the case and whatever its level.",
    "- `other`: a possible fault that fits none of these fields, in your own words. Any text here keeps the change from passing until the lead has ruled on it, so remarks and praise go in `text`, and with no such fault it is empty.",
  ].join("\n");

const fixBrief = (change: string, repo: string, head: string, open: ReadonlyArray<Entry>) =>
  [
    `The review of "${change}" at ${head} is in. You built it; settle every finding below in ${repo}.`,
    "",
    ...open.map((entry) => `- ${lineOf(entry)}${entry.note === "" ? "" : ` (${entry.note})`}`),
    "",
    "For each one, check the claim against the code first. Then give it one outcome:",
    "",
    "- `fixed`: every instance is fixed, with a check you saw go red without the fix.",
    "- `wrong`: the claim is false; the note holds the evidence someone else can verify. It stays open until a reviewer or the lead accepts that.",
    "- `left`: a nit only, with the reason.",
    "- `follow-up`: a pre-existing bug only; it goes to the owner.",
    "",
    "Commit the fixes as new commits on top of that head: history already reviewed stays as it is while the review runs. Describe each fix in your own words in the commit message, since a finding's text stays on this machine. Leave the checkout clean at the last commit; the reviews, the push and the pull request are handled outside this message, so your work here ends there.",
    "",
    "Then submit with `t3_submit_output`: `head`, the full id of the commit the checkout is at, and `answers`, one per finding by its id (`M1`). If you end a turn to wait for a test run, submit from the turn that finishes.",
  ].join("\n");

interface Ended {
  readonly result:
    | "passed"
    | "incomplete"
    | "fixed, not read again"
    | "change the approach"
    | "doubt theater"
    | "stopped";
  readonly why: string;
}
const end = (result: Ended["result"], why: string): Ended => ({ result, why });

export default workflow(
  "review-rounds",
  { version: 2, payload: Payload },
  Effect.fn(function* (change, run) {
    yield* title(`Review: ${change.title}`);
    yield* tags(["review", change.kind]);

    const entries: Array<Entry> = [];
    const log: Array<string> = [];
    const notes: Array<string> = [];
    // Each reviewer's last read: the head, and the round it was in.
    const reads = new Map<Reviewer, { readonly head: string; readonly round: number }>();
    let head = change.head;
    let risky = change.kind === "risky";
    // Why the reading itself fell short, such as a reviewer nobody stood in for. With any, a run
    // never reads as passed.
    const gaps: Array<string> = [];

    const stateOf = (entry: Entry) =>
      `${lineOf(entry)} Outcome: ${entry.outcome ?? "none"}${entry.open ? ", OPEN" : ""}: ${entry.note}`;

    // Whether every report and answer so far is in its file.
    let filed = true;
    // A fix is one line in what the lead reads, as long as its finding and answer are whole in a file.
    // What the lead may rule on is given whole, by `stateOf`.
    const oneLine = (entry: Entry) =>
      filed
        ? `${entry.id} [${entry.finding.level}, about ${entry.finding.about}] ${entry.finding.place}`
        : stateOf(entry);
    const list = (lines: ReadonlyArray<string>) =>
      lines.length === 0 ? ["- none"] : lines.map((line) => `- ${line}`);
    const fileOf = (round: number, what: string) =>
      NodePath.join(change.reports, `${run.id}-${round}-${what}.md`);
    const keep = (round: number, what: string, text: string) =>
      step.try(
        `keep-${round}-${what}`,
        { returns: Schema.Void },
        Effect.tryPromise({
          try: async () => {
            await NodeFSP.mkdir(change.reports, { recursive: true });
            await NodeFSP.writeFile(fileOf(round, what), `${text}\n`);
          },
          catch: (error) => new Error(String(error)),
        }),
      );

    const review = Effect.fn("review")(function* (
      reviewer: Reviewer,
      round: number,
      template: string,
      task: string,
    ) {
      const last = reads.get(reviewer);
      const carried = entries.filter((entry) =>
        entry.reviewer === reviewer
          ? entry.answeredIn > 0 && entry.answeredIn >= (last?.round ?? 0)
          : !risky && round > 1 && entry.answeredIn === round - 1,
      );
      const highest = entries.filter((entry) => entry.reviewer === reviewer).length;
      // With nothing fixed or answered since its last read, there is no fix range: the whole change.
      const from =
        last === undefined || (last.head === head && carried.length === 0)
          ? change.base
          : last.head;
      const rounds =
        last === undefined && carried.length === 0
          ? "none"
          : roundsText(round, reviewer, `${from}..${head}`, highest, carried);
      const values: Record<string, string> = {
        ROUNDS: rounds,
        BASE: change.base,
        HEAD: head,
        KIND: risky ? "risky" : "ordinary",
      };
      // In one pass, so a placeholder quoted in a finding stays as written.
      const brief = template.replace(PLACEHOLDER, (whole, name: string) => values[name] ?? whole);
      const options = {
        project: change.project,
        runtimeMode: "full-access",
        returns: Report,
        timeout: "3 hours",
        quiet: "45 minutes",
        brief: [brief, task, returning(reviewer)].join("\n\n"),
      } as const;
      const first = yield* agent.try(`review-${round}-${reviewer}`, {
        ...options,
        model: MODELS[reviewer],
        title: `Review: ${change.title} (${reviewer}, round ${round})`,
      });
      const threadOf = (turn: typeof first) => turn.thread?.threadId ?? "no thread";
      if (first.outcome === "done") {
        const report = first.value;
        return {
          reviewer,
          by: reviewer,
          carried,
          report,
          thread: threadOf(first),
          unreached: "",
        };
      }
      const second = yield* agent.try(`review-${round}-${reviewer}-stand-in`, {
        ...options,
        model: STAND_IN,
        title: `Review: ${change.title} (Fable for ${reviewer}, round ${round})`,
      });
      return {
        reviewer,
        by: second.outcome === "done" ? `Fable for ${reviewer}` : reviewer,
        carried,
        report: second.outcome === "done" ? second.value : undefined,
        thread: threadOf(second),
        unreached: `${first.reason} (${threadOf(first)})`,
      };
    });

    /** Hands the lead the fix range before a re-review; its answer names the head to read. */
    const gate = Effect.fn("gate")(function* (
      round: number,
      from: string,
      next: ReadonlyArray<Reviewer>,
    ) {
      const last = entries.filter((entry) => entry.answeredIn === round);
      const fixed = last.filter((entry) => entry.outcome === "fixed");
      // One left open in an earlier round too: the lead can rule on it now.
      const unsettled = entries.filter(
        (entry) => entry.open || (last.includes(entry) && !fixed.includes(entry)),
      );
      const said = yield* agent.try(`gate-${round}`, {
        thread: { threadId: change.lead },
        returns: Gate,
        quiet: "6 hours",
        brief: [
          `Review of "${change.title}", round ${round}: ${last.length === 0 ? "" : "the fixes are in, and "}${next.join(" and ")} read${next.length === 1 ? "s" : ""} next. Your word first.`,
          "",
          last.length === 0
            ? `Nothing was found or fixed in this round. A reviewer called the change risky, so it needs a round of both, at ${head} in ${change.repo}. Workflow run ${run.id}.`
            : `Fix range: \`git diff ${from}..${head}\` in ${change.repo}. Workflow run ${run.id}.`,
          "",
          "Not fixed, or not settled:",
          ...list(unsettled.map(stateOf)),
          "",
          `Fixed${filed && fixed.length > 0 ? ` (each whole, with its answer, in ${fileOf(round, "answers")})` : ""}:`,
          ...list(fixed.map(oneLine)),
          "",
          "Submit with `t3_submit_output`, from this turn or a later one:",
          "",
          '- `decision`: "go" for the re-review, "stop" to end the run here.',
          "- `head`: the commit to read next: the head above, or a later one on top of it when the builder has added to its fixes since.",
          "- `evidence`: what your answer rests on, kept in the final report. The reviewers do not see it.",
        ].join("\n"),
      });
      if (said.outcome === "failed") {
        return end("stopped", `the lead gave no word before round ${round + 1}: ${said.reason}`);
      }
      notes.push(`lead, before round ${round + 1}: ${said.value.decision}: ${said.value.evidence}`);
      if (said.value.decision === "stop") return end("stopped", "the lead stopped it");
      const at = yield* step.try(
        `gate-head-${round}`,
        { returns: Schema.String },
        checkedHead(change.repo, head, said.value.head),
      );
      if (at.outcome === "failed") return end("stopped", `the lead's head: ${at.reason}`);
      head = at.value;
      return undefined;
    });

    const rounds = Effect.gen(function* () {
      const opened = yield* step.try(
        "change",
        {
          returns: Schema.Struct({
            head: Schema.String,
            brief: Schema.String,
            task: Schema.String,
          }),
        },
        Effect.gen(function* () {
          const brief = yield* readFile(change.brief);
          const task = yield* readFile(change.task);
          const names = [...brief.matchAll(PLACEHOLDER)].map(([, name]) => name!);
          const unfilled = names.filter((name) => !OURS.includes(name));
          const absent = OURS.filter((name) => !names.includes(name));
          if (unfilled.length > 0 || absent.length > 0) {
            return yield* Effect.fail(
              new Error(
                `${change.brief}: unfilled ${unfilled.join(", ") || "none"}; missing ${absent.join(", ") || "none"}`,
              ),
            );
          }
          return { head: yield* checkedHead(change.repo, change.base, change.head), brief, task };
        }),
      );
      if (opened.outcome === "failed") return end("stopped", opened.reason);
      head = opened.value.head;

      // Rounds in a row whose answers left a real fault unfixed.
      let waved = 0;
      let next = REVIEWERS;
      for (let round = 1; ; round++) {
        const reading = head;
        const reviews = yield* Effect.forEach(
          next,
          (reviewer) => review(reviewer, round, opened.value.brief, opened.value.task),
          { concurrency: 2 },
        );
        const open: Array<Entry> = [];
        const reopen = (entry: Entry, why: string) => {
          entry.open = true;
          // Both sides stay in the note, so the lead can rule from the message alone.
          entry.note = `still open: ${why} (the builder's last answer: ${entry.outcome ?? "none"}: ${entry.note})`;
          // That answer no longer says how it stands.
          entry.outcome = undefined;
          open.push(entry);
        };
        const strays: Array<{ readonly by: string; readonly id: string; readonly why: string }> =
          [];
        for (const { reviewer, by, carried, report, thread, unreached } of reviews) {
          if (unreached !== "") {
            notes.push(`${reviewer} was not reached in round ${round}: ${unreached}`);
          }
          if (report === undefined) {
            gaps.push(`${reviewer} was not reached in round ${round}`);
            continue;
          }
          const kept = yield* keep(round, reviewer, report.text);
          notes.push(
            `${by}, round ${round}: ${report.verdict}, thread ${thread}, ${kept.outcome === "done" ? fileOf(round, reviewer) : `not written: ${kept.reason}`}`,
          );
          if (kept.outcome === "failed") {
            filed = false;
            gaps.push(`${by}'s report of round ${round} is in no file, only in its thread`);
          }
          for (const text of report.other) gaps.push(`${by}, round ${round}, wrote: ${text}`);
          if (report.kind === "risky" && !risky) {
            risky = true;
            notes.push(`${by} called the change risky in round ${round}`);
          }
          for (const entry of carried) {
            if (entry.finding.level === "pre-existing") continue;
            const said = report.earlier.filter(({ id }) => labelIn(id) === entry.id);
            const against = said.find(({ status }) => status === "open");
            if (said.length > 0 && against === undefined) {
              entry.open = false;
              entry.confirmed = true;
            } else {
              reopen(entry, against?.why ?? "the re-review gave it no status");
            }
          }
          const asked = new Set(carried.map(({ id }) => id));
          const uncarried = report.earlier.filter(
            ({ id, status }) => status === "open" && !asked.has(labelIn(id) ?? ""),
          );
          strays.push(...uncarried.map(({ id, why }) => ({ by, id, why })));
          const before = entries.filter((entry) => entry.reviewer === reviewer).length;
          report.findings.forEach((finding, at) => {
            const entry: Entry = {
              id: `${LETTER[reviewer]}${before + at + 1}`,
              reviewer,
              finding,
              answeredIn: 0,
              outcome: undefined,
              note: "",
              open: true,
              confirmed: false,
            };
            entries.push(entry);
            open.push(entry);
          });
          const stillOpen = carried.some((entry) => entry.open && open.includes(entry));
          if (
            report.verdict === "CHANGES" &&
            report.findings.length + report.other.length + uncarried.length === 0 &&
            !stillOpen
          ) {
            gaps.push(`${by} asked for changes in round ${round} and listed none`);
          }
          reads.set(reviewer, { head: reading, round });
        }
        // Reported open though this round did not ask about it. After every report is in, so the
        // other reviewer's "resolved" does not hide it.
        for (const { by, id, why } of strays) {
          const entry = entries.find((one) => one.id === labelIn(id));
          if (entry === undefined || entry.finding.level === "pre-existing") {
            gaps.push(`${by}, round ${round}, has ${id} open: ${why}`);
          } else if (!open.includes(entry)) reopen(entry, why);
        }
        if (reviews.length > 1 && reviews.every(({ reviewer, by }) => by !== reviewer)) {
          gaps.push(`both reviews of round ${round} are Fable's, one opinion twice`);
        }
        if (reviews.every(({ report }) => report === undefined)) {
          return end("incomplete", `no reviewer was reached in round ${round}`);
        }
        const real = open.filter(({ finding }) => isReal(finding));
        const logRound = () => {
          for (const { reviewer, by, report } of reviews) {
            const lines = open.map(
              (entry) =>
                `${entry.id} ${entry.finding.level} ${entry.outcome === undefined ? "open" : `${entry.outcome}${entry.outcome === "left" ? `: ${entry.note}` : ""}`}`,
            );
            const own = lines.filter(
              (_, at) => open[at]!.reviewer === reviewer || reviews.length === 1,
            );
            log.push(
              `round ${round}, ${by}: ${report === undefined ? "not reached" : own.join(", ") || "no findings"}`,
            );
          }
        };
        if (!risky && round >= LAST_ROUND && real.length > 0) {
          logRound();
          return end(
            "change the approach",
            `round ${round} left a real fault: ${real.map(({ id }) => id).join(", ")}`,
          );
        }

        const from = head;
        if (open.length > 0) {
          const fixed = yield* agent.try(`fix-${round}`, {
            thread: { threadId: change.builder },
            returns: Fixes,
            quiet: "45 minutes",
            brief: fixBrief(change.title, change.repo, head, open),
          });
          if (fixed.outcome === "failed") {
            logRound();
            return end("stopped", `the builder gave no result: ${fixed.reason}`);
          }
          const moved = yield* step.try(
            `head-${round}`,
            { returns: Schema.String },
            checkedHead(change.repo, from, fixed.value.head),
          );
          if (moved.outcome === "failed") {
            logRound();
            return end("stopped", `the builder's head: ${moved.reason}`);
          }
          head = moved.value;
          for (const entry of open) {
            const answer = fixed.value.answers.find(({ id }) => id === entry.id);
            // A fix with no commit behind it is a claim, not a fix.
            const claimed = answer?.outcome === "fixed" && head === from;
            entry.answeredIn = round;
            entry.confirmed = false;
            entry.outcome = claimed ? undefined : answer?.outcome;
            entry.note = `${claimed ? "called fixed with no new commit: " : ""}${answer?.note ?? "the builder gave no answer"}`;
            entry.open = !settles(entry);
          }
          const kept = yield* keep(round, "answers", open.map(stateOf).join("\n\n"));
          if (kept.outcome === "failed") {
            filed = false;
            gaps.push(`the builder's answers of round ${round} are in no file: ${kept.reason}`);
          } else notes.push(`the builder's answers, round ${round}: ${fileOf(round, "answers")}`);
        }
        logRound();
        waved = real.some((entry) => entry.open) ? waved + 1 : 0;
        if (waved >= 2) {
          return end(
            "doubt theater",
            "real faults were left unfixed two rounds running; both sides go to the owner",
          );
        }
        // A risky change passes only on a round both reviewers read.
        if (real.length === 0 && (!risky || next.length === REVIEWERS.length)) {
          const unsettled = entries.filter((entry) => entry.open);
          const short = [
            ...gaps,
            ...(unsettled.length === 0
              ? []
              : [`waiting on your ruling: ${unsettled.map(({ id }) => id).join(", ")}`]),
          ];
          return short.length > 0
            ? end("incomplete", short.join("; "))
            : end("passed", `passed in ${round} round${round === 1 ? "" : "s"}`);
        }
        if (round === 1 && change.stopAfterFixes === true) {
          return end(
            "fixed, not read again",
            `the input ends it after round 1's fixes; real faults: ${real.map(({ id }) => id).join(", ") || "none"}`,
          );
        }
        // Round 3 is round 2's reader again: another would be asked about what round 2 closed.
        if (risky) next = REVIEWERS;
        else if (round === 1) next = [change.rereader ?? heaviest(real)];
        const stopped = yield* gate(round, from, next);
        if (stopped !== undefined) return stopped;
      }
    });

    const ended = yield* rounds;
    const contested = entries.filter((entry) => entry.open || entry.outcome === "wrong");
    const unread = entries.filter(
      (entry) => !contested.includes(entry) && isReal(entry.finding) && !entry.confirmed,
    );
    // The lead rules on these too, so their notes stay whole: one closed without a fix, and an old bug
    // fixed on the way, whose status no reviewer is asked for.
    const kept = entries.filter(
      (entry) =>
        !contested.includes(entry) &&
        (entry.outcome !== "fixed" || entry.finding.level === "pre-existing"),
    );
    const rest = entries.filter((entry) => ![contested, unread, kept].flat().includes(entry));
    const last = [...reads.values()].toSorted((a, b) => b.round - a.round)[0];
    // Where the checkout is as the run ends, not where the last good answer left `head`: a builder
    // whose turn died, or that named another commit, can have left work nobody read. Read once: a
    // report sent again after a pause still speaks of that moment, so its words name it.
    const tree = yield* step.try(
      "checkout",
      { returns: Schema.Struct({ at: Schema.String, dirty: Schema.Boolean }) },
      Effect.gen(function* () {
        const at = yield* git(change.repo, "rev-parse", "HEAD");
        return { at, dirty: (yield* git(change.repo, "status", "--porcelain")) !== "" };
      }),
    );
    const readState = (read: { readonly head: string; readonly round: number }) => {
      if (tree.outcome === "failed") {
        return `Round ${read.round} read ${read.head}. Where the checkout was when the run ended could not be read: ${tree.reason}`;
      }
      const { at, dirty } = tree.value;
      const commits =
        at === read.head
          ? `Round ${read.round} read ${at}, where the checkout was when the run ended.`
          : `When the run ended, no reviewer had seen what came after round ${read.round}: \`git diff ${read.head}..${at}\`.`;
      return `${commits}${dirty ? " The checkout also had changes in no commit then." : ""}`;
    };
    const whole = filed ? " (whole in the files the notes name)" : "";
    // Every ending returns, so `t3 workflow list` shows each as completed; the tag says which it was.
    yield* tags(["review", risky ? "risky" : "ordinary", ended.result]);
    // A run nobody hears of is the lost handoff this replaces: not `agent.try`, so a report that does
    // not arrive leaves the run paused, where the list shows it and `resume` sends it again.
    yield* agent("report", {
      thread: { threadId: change.lead },
      brief: [
        `Review of "${change.title}": ${ended.result}. ${ended.why}`,
        "",
        `Head: ${head} in ${change.repo}. Kind: ${risky ? "risky" : "ordinary"}. Workflow run ${run.id}.`,
        last === undefined ? "No reviewer read it." : readState(last),
        "",
        "Open, or answered `wrong`, for your ruling:",
        ...list(contested.map(stateOf)),
        "",
        "Real faults the builder fixed, and nobody read again:",
        ...list(unread.map(stateOf)),
        "",
        "Left, for a follow-up, closed without a fix, or an old bug fixed:",
        ...list(kept.map(stateOf)),
        "",
        `Fixed and not read again, no real fault${whole}:`,
        ...list(rest.filter((entry) => !entry.confirmed).map(oneLine)),
        "",
        `Fixed, and closed by a re-review${whole}:`,
        ...list(rest.filter((entry) => entry.confirmed).map(oneLine)),
        "",
        "For the decision log:",
        ...list(log),
        "",
        "Notes:",
        ...list([...gaps, ...notes]),
        "",
        "This is a report, not an approval, and nothing was pushed or merged.",
      ].join("\n"),
    });
    return { ...ended, head, rounds: log };
  }),
);
