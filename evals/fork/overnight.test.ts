// Fork-only (FORK.md, "The overnight run"): overnight.ts beside it, loaded by the server's loader and driven
// in the real engine by workflow-authoring's grade.ts. Its steps are the night's real scripts on a made-up
// home (scripts/fork/overnight.testing.ts); the agents, T3's command, GitHub and what is heavy are stand-ins.
// oxlint-disable effecttsgo/node-builtin-import -- the test drives git and the disk with Node, as the workflow under test does.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import { it as effectIt } from "@effect/vitest";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { loadDefinitions } from "../../apps/server/src/workflows/WorkflowRuntime.ts";
import type * as Workflows from "../../apps/server/src/workflows/Workflows.ts";
import {
  BASE,
  BUILD,
  commits,
  gitIn,
  GREEN,
  HEAD,
  nightOf,
  put,
  release,
  said,
  secondsAt,
  TARGET,
} from "../../scripts/fork/overnight.testing.ts";
import { SAYS } from "../../scripts/fork/losses.ts";
import { type AgentTurnInput, type Case, grade } from "../workflow-authoring/grade.ts";

const file = NodePath.join(import.meta.dirname, "overnight.ts");
const BRANCH = "upgrade/7026-2027-01-05";
const LIMIT_MS = 120_000;
type Night = ReturnType<typeof nightOf>;
type Agent = Case["scenarios"][number]["agent"];

afterEach(() => {
  vi.unstubAllEnvs();
});
/** The Mac at 22:00 of Tuesday, 5 January, before the night's folder is there. */
const evening = (): Night => {
  const one = nightOf();
  NodeFS.rmSync(one.night, { recursive: true });
  // Set one by one: Node reads the home and the zone from the process itself.
  vi.stubEnv("HOME", one.home);
  vi.stubEnv("PATH", `${one.home}/bin:${process.env["PATH"]}`);
  vi.stubEnv("TZ", "UTC");
  vi.stubEnv("T3_FORK_NOW", String(secondsAt("05T22:00")));
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  one.put("surface", "total                              11         8\n");
  one.put("verify", said());
  one.put("trial", `${BUILD} answered after 9 s.\n`);
  return one;
};

const NOBODY: Agent = (turn) => {
  throw new Error(`no agent was to work: ${turn.origin.step}`);
};
const threadOf = (turn: AgentTurnInput) => turn.thread ?? `thread-${turn.key}`;
/** Agents that do and answer what the case has for each step; T3 knows the model of their threads. */
const agents = (one: Night, does: Readonly<Record<string, () => ReturnType<Agent>>>): Agent => {
  const done = new Map<string, ReturnType<Agent>>();
  return (turn) => {
    const { step } = turn.origin;
    const answer = done.get(step) ?? does[step]?.() ?? { output: null };
    done.set(step, answer);
    if (turn.model !== undefined)
      one.put(`threads/${threadOf(turn)}`, JSON.stringify({ thread: { model: turn.model.model } }));
    return answer;
  };
};
const merged = (one: Night, dropped: ReadonlyArray<Record<string, string>> = []) => ({
  merge: () => {
    one.git("reset", "-q", "--hard", "night");
    one.onGitHub(GREEN);
    return { output: { outcome: "merged", why: "One conflict, in a.ts.", dropped } };
  },
});
const FINE = { output: { findings: [], agrees: true } };

interface Ended {
  readonly status: string;
  readonly detail: string | null;
  readonly title: string | null;
  /** Its steps in the order in which they began. */
  readonly steps: ReadonlyArray<string>;
  readonly turns: ReadonlyArray<AgentTurnInput>;
}
const start = (workflows: Workflows.Workflows["Service"], scheduledAt = "2027-01-05T22:00:00Z") =>
  workflows.start("overnight", { scheduledAt }, { idempotencyKey: scheduledAt });
/** Runs the workflow, once for each time that it is due. */
const run = async (agent: Agent, ...due: string[]): Promise<Ended> => {
  let ended: Ended | undefined;
  const problems = await grade(file, {
    id: "fork-overnight",
    source: "evals/fork/overnight.ts",
    task: "",
    scenarios: [
      {
        name: "a night",
        agent,
        check: (world) =>
          world.server((workflows) =>
            Effect.gen(function* () {
              // All at once, as T3 may start them late.
              const runs = yield* Effect.forEach(due.length === 0 ? [undefined] : due, (time) =>
                start(workflows, time),
              );
              for (const { runId } of runs) {
                yield* workflows.waitFor(runId, (its) => its.endedAt !== null);
                const { run: its, steps } = yield* workflows.get(runId);
                ended = {
                  status: its.status,
                  detail: its.detail,
                  title: its.title,
                  // Its wait for its turn is a step of the engine's.
                  steps: steps.map((one) => one.name).filter((name) => !name.startsWith("@pool:")),
                  turns: world.turns,
                };
              }
              return [];
            }),
          ),
      },
    ],
  });
  expect(problems).toEqual([]);
  return ended!;
};
const night = (one: Night) => JSON.parse(one.read(".t3/fork-night/2027-01-05/night.json"));
/** Who worked: its step, its model, and the step in whose thread it went on. */
const who = ({ turns }: Ended) =>
  turns.map((turn) => [
    turn.origin.step,
    turn.model?.model ??
      turns.find((one) => one !== turn && threadOf(one) === turn.thread)?.origin.step,
  ]);
const briefOf = ({ turns }: Ended, step: string) =>
  turns.find((turn) => turn.origin.step === step)?.prompt ?? "";

describe("a night", () => {
  it(
    "merges, passes the gate and two reviews, and lays the build down",
    async () => {
      const one = evening();
      const ended = await run(
        agents(one, { ...merged(one), "first-review": () => FINE, "second-review": () => FINE }),
      );
      expect(ended).toMatchObject({ status: "completed", title: `Overnight: ${TARGET}` });
      expect(ended.steps.toSorted()).toEqual(
        "open pick claim ready merge join gate first-review second-review review build trial land candidate"
          .split(" ")
          .toSorted(),
      );
      expect(who(ended)).toEqual([
        ["merge", "opus"],
        ["first-review", "opus"],
        ["second-review", "fable"],
      ]);
      for (const turn of ended.turns) {
        expect(turn).toMatchObject({ project: one.clone, launch: { runtimeMode: "full-access" } });
        expect(turn.prompt).not.toMatch(/undefined|null/);
      }
      expect(briefOf(ended, "merge")).toContain(`git push origin HEAD:refs/heads/${BRANCH}`);
      expect(night(one)).toMatchObject({ state: "candidate", commit: commits.commit });
      // What lies in there may quote the owner's words.
      expect(NodeFS.statSync(NodePath.join(one.night, "bin")).mode & 0o777).toBe(0o700);
      expect(one.refs()[HEAD]).toBe(commits.commit);
      expect(one.refs()[`refs/heads/${BRANCH}`]).toBeUndefined();
      expect(one.read(`.t3/fork-night/candidates/${commits.commit}/candidate.json`)).toContain(
        BUILD,
      );
      expect(one.read("leased")).toContain("-- mise exec node@26.0.0 -- ");
    },
    LIMIT_MS,
  );

  it(
    "has a P1 mended once, in the same thread, and looked at again by who found it alone",
    async () => {
      const one = evening();
      const loss = `a.ts: ${SAYS.file}`;
      for (const time of ["verify", "verify-again"]) one.put(time, said([loss]));
      let mended = "";
      const ended = await run(
        agents(one, {
          ...merged(one, [{ name: "a.ts", why: "upstream moved it" }]),
          "first-review": () => ({
            output: { findings: [{ level: "P2", text: "a name" }], agrees: true },
          }),
          "second-review": () => ({
            output: { findings: [{ level: "P1", text: "a.ts:1 loses a thread" }], agrees: true },
          }),
          mend: () => {
            put(NodePath.join(one.clone, "a.ts"), "mended\n");
            one.git("commit", "-qam", "(fork) mend a.ts");
            mended = one.git("rev-parse", "HEAD");
            one.onGitHub(GREEN, {}, undefined, mended);
            return { output: { outcome: "merged", why: "It kept one side.", dropped: [] } };
          },
          "second-review-2": () => FINE,
        }),
      );
      expect(ended).toMatchObject({ status: "completed", detail: null });
      expect(who(ended).toSorted()).toEqual([
        ["first-review", "opus"],
        ["mend", "merge"],
        ["merge", "opus"],
        ["second-review", "fable"],
        ["second-review-2", "second-review"],
      ]);
      expect(ended.steps).toEqual(expect.arrayContaining(["join-2", "gate-2", "review-2"]));
      expect(night(one)).toMatchObject({ state: "candidate", commit: mended });
      expect(one.refs()[HEAD]).toBe(mended);

      expect(briefOf(ended, "merge")).toContain(`refs/heads/${BRANCH}`);
      const first = briefOf(ended, "first-review");
      for (const part of [
        commits.commit,
        commits.merged,
        "in a.ts.",
        `${loss} (upstream moved it)`,
      ])
        expect(first).toContain(part);
      expect(briefOf(ended, "mend")).toContain("- a.ts:1 loses a thread\n");
      const again = briefOf(ended, "second-review-2");
      for (const part of [`${commits.commit}..${mended}`, "It kept one side.", loss])
        expect(again).toContain(part);
    },
    LIMIT_MS,
  );

  it(
    "builds what others landed where upstream has nothing newer, with no agent",
    async () => {
      const one = evening();
      one.put("releases.json", JSON.stringify([release(BASE)]));
      one.someone();
      const other = NodePath.join(one.home, "other");
      put(NodePath.join(other, "scripts/fork/new.ts"), "theirs\n");
      const theirsIn = gitIn(other);
      theirsIn("add", "-A");
      theirsIn("-c", "user.name=o", "-c", "user.email=o@o", "commit", "-q", "-m", "a script");
      theirsIn("push", "-q", "origin", `HEAD:${HEAD}`);
      const theirs = theirsIn("rev-parse", "HEAD");
      const ended = await run(NOBODY);
      expect(ended).toMatchObject({ status: "completed", title: "Overnight: fork/main" });
      expect(ended.steps).toEqual(["open", "pick", "ready", "build", "trial", "land", "candidate"]);
      expect(night(one)).toMatchObject({ state: "candidate", commit: theirs });
      // The night runs by their scripts, which the clone had not seen before.
      expect(one.read(".t3/fork-night/2027-01-05/bin/scripts/fork/new.ts")).toBe("theirs\n");
      expect(one.refs()[HEAD]).toBe(theirs);
    },
    LIMIT_MS,
  );

  it(
    "ends where the scripts end it, with their reason, and no agent works after that",
    async () => {
      const idle = evening();
      idle.put("releases.json", JSON.stringify([release(BASE)]));
      // The first look at GitHub fails, and `pick` has hours for the next.
      idle.instead(" origin +fork/main:", 'echo fetch >>"$HOME/failed"; exit 128');
      const nothing = await run(NOBODY);
      expect(nothing).toMatchObject({ status: "skipped", detail: "there is nothing to do" });
      expect(night(idle)["state"]).toBe("nothing");
      expect(idle.read("failed")).toBe("fetch\n");

      const poor = evening();
      poor.put(".t3/workflows/desktop-app.mode", "tundra\n");
      const held = await run(NOBODY);
      expect(held).toMatchObject({
        status: "stopped",
        detail: "held at pick: this Mac lacks upstream's own app",
      });
      expect(held.steps).toEqual(["open", "pick"]);
    },
    LIMIT_MS,
  );

  it.each([
    [
      "the merge's agent gives no answer",
      () => ({ merge: () => ({ ending: "stopped" as const, detail: "someone ended it" }) }),
      /^held at join: .*someone ended it/,
    ],
    [
      "the owner has to decide",
      () => ({
        merge: () => ({
          output: { outcome: "owner", why: "It has a tracker.", question: "Ours?", dropped: [] },
        }),
      }),
      /^held at join: It has a tracker\.$/,
    ],
    [
      "a reviewer gives no answer",
      (one: Night) => ({
        ...merged(one),
        "first-review": () => FINE,
        "second-review": () => ({ ending: "stopped" as const, detail: "someone ended it" }),
      }),
      /^held at review: the second review gave no answer: .*someone ended it/,
    ],
  ])(
    "is held where %s",
    async (_, does, why) => {
      const one = evening();
      const ended = await run(agents(one, does(one)));
      expect(ended).toMatchObject({ status: "stopped", detail: expect.stringMatching(why) });
      expect(night(one)["state"]).toBe("held");
      expect(night(one)["question"]).toBe(why.source.includes("tracker") ? "Ours?" : undefined);
      expect(one.refs()[HEAD]).toBe(commits.start);
    },
    LIMIT_MS,
  );

  it(
    "leaves nothing behind while the nights are off, and does nothing in one that is not due",
    async () => {
      const off = evening();
      NodeFS.rmSync(NodePath.join(off.nights, "on"));
      expect(await run(NOBODY)).toMatchObject({ status: "skipped", steps: ["open"] });
      expect(NodeFS.existsSync(off.night)).toBe(false);

      const other = evening();
      other.put(".t3/fork-night/on", "nights: wed\nland: yes\n");
      expect(await run(NOBODY)).toMatchObject({ status: "skipped", steps: ["open", "pick"] });
      expect(other.read(".t3/fork-night/2027-01-05/night.json")).toBe("");
      expect(other.read("ran") + other.read("said") + other.read("gh")).toBe("");
    },
    LIMIT_MS,
  );

  it(
    "is one night from its evening to 10:00, and begins once",
    async () => {
      const one = evening();
      one.put("releases.json", JSON.stringify([release(BASE)]));
      const again = await run(NOBODY, "2027-01-05T22:00:00Z", "2027-01-06T09:59:00Z");
      expect(again).toMatchObject({
        status: "stopped",
        detail: `not begun: ${one.night} holds a night that began before`,
        steps: ["open"],
      });
      expect(NodeFS.readdirSync(one.nights)).not.toContain("2027-01-06");
      await run(NOBODY, "2027-01-06T10:00:00Z");
      expect(NodeFS.readdirSync(one.nights)).toContain("2027-01-06");
    },
    LIMIT_MS,
  );

  it(
    "ends with the words of a script that breaks",
    async () => {
      const one = evening();
      put(NodePath.join(one.home, "bin/mise"), "#!/bin/sh\necho no such node >&2\nexit 3\n", 0o755);
      expect(await run(NOBODY)).toMatchObject({
        status: "stopped",
        detail: "pick broke: mise: exited 3: no such node",
      });
    },
    LIMIT_MS,
  );
});

it(
  "ends a script that hangs, and what that started, so that the next night has the clone",
  async () => {
    const one = evening();
    vi.stubEnv("T3_FORK_STEP_LIMIT_MS", "4000");
    const pids = NodePath.join(one.home, "pids");
    const hangs = `#!/bin/sh\ntrap '' TERM\nsleep 60 &\necho "$$ $!" >"${pids}"\nwait\nwait\n`;
    put(NodePath.join(one.home, "bin/mise"), hangs, 0o755);
    expect(await run(NOBODY)).toMatchObject({
      status: "stopped",
      detail: "pick broke: mise: it did not end in 4s",
    });
    const started = NodeFS.readFileSync(pids, "utf8").trim().split(" ");
    expect(started).toHaveLength(2);
    const lives = () =>
      started.filter((pid) => {
        try {
          return process.kill(Number(pid), 0);
        } catch {
          return false;
        }
      });
    // It is killed five seconds after it was asked to end.
    await expect.poll(lives, { timeout: 45_000 }).toEqual([]);
  },
  LIMIT_MS,
);

// The installers copy it into ~/.t3/workflows, where Node loads it with no repository around it.
effectIt.effect("loads from a folder outside the repo, as the installed copy does", () =>
  Effect.acquireRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-fork-installed-"))),
    (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
  ).pipe(
    Effect.flatMap((dir) => {
      const copy = NodePath.join(dir, "overnight.ts");
      NodeFS.copyFileSync(file, copy);
      put(
        NodePath.join(dir, "tsconfig.json"),
        JSON.stringify({ compilerOptions: { verbatimModuleSyntax: true } }),
      );
      return loadDefinitions(copy);
    }),
    Effect.map((loaded) =>
      expect(loaded.map(({ name, version }) => [name, version])).toEqual([["overnight", 1]]),
    ),
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
);
