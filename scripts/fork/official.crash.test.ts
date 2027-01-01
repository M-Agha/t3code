// Fork-only (FORK.md, "The official app"). The install, failed or killed at every step it takes, one
// step a case: after the repair this Mac is what it was, or all new, never a mix. And the undo, cut off
// at every step it takes, when the new server is the one that starts, and answers, at the next login.
import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { APP, type Box, NEW, OLD, template } from "./officialSandbox.ts";

// More than the longest scenario has, which the first case of each checks.
const STEPS = 88;
const CHUNK = 8;
// Steps take turns at failing, a kill -9 and a polite kill; T3_FORK_CRASH_ALL=1 does all to each.
const HOW = ["fail", "KILL", "TERM"] as const;
const all = process.env.T3_FORK_CRASH_ALL === "1";

const PREVIOUS = `home/.t3/fork-install/previous/${APP}/Contents/Resources/app.asar`;

const scenarios: Record<string, { args: Array<string>; change: (box: Box) => void }> = {
  "a night's install": { args: ["--job"], change: () => {} },
  "an install whose server never answers": {
    args: ["--job"],
    // And a Mac without two of the files the install writes.
    change: (box) => {
      box.file(`mute-${NEW.fork}`);
      box.remove("home/.t3/userdata/client-settings.json");
      box.remove("home/.t3/bin/t3");
    },
  },
  "the switch from Tundra": { args: ["--job", "--switch"], change: (box) => box.onTundra() },
};

// macOS only: official.sh is, down to ditto and stat's flags.
describe.skipIf(HostProcess.Platform.defaultValue() !== "darwin")(
  "official.sh install, stopped at each step",
  () => {
    let made: ReturnType<typeof template>;
    beforeAll(() => {
      made = template();
    });
    afterAll(() => made.remove());

    describe.each(Object.entries(scenarios))("%s", (name, { args, change }) => {
      let ready: Box;
      let before: ReturnType<Box["state"]>;
      let after: ReturnType<Box["state"]>;
      let count = 0;
      let counted: Array<string> = [];
      const box = () => {
        const of = made.clone(ready);
        change(of);
        return of;
      };
      beforeAll(async () => {
        const first = made.box();
        change(first);
        first.asJob();
        expect(await first.official(["prepare", NEW.fork, ...args])).toMatchObject({ code: 0 });
        // As the job does; without it the backup is checked in the install, with T3 stopped.
        if (!name.includes("never answers")) {
          expect(await first.official(["check"])).toMatchObject({ code: 0 });
          expect(first.has("home/.t3/fork-install/checked")).toBe(true);
        }
        ready = first;
        before = first.state();
        const good = box();
        const { code } = await good.official(["install", NEW.fork, "--prepared"], {
          STEP_HOW: "count",
        });
        counted = good.steps();
        count = counted.length;
        after = good.state();
        expect(code).toBe(name.includes("never answers") ? 1 : 0);
      });

      it("has a case for every step, and ends as the scenario says", () => {
        expect(count).toBeGreaterThan(40);
        expect(count).toBeLessThanOrEqual(STEPS);
        if (name.includes("never answers")) expect(after).toEqual(before);
        else expect(after).toMatchObject({ server: NEW.fork, mode: "official\n", running: true });
        expect(before).toMatchObject({ server: OLD.fork, running: true });
      });

      it.skipIf(name.includes("never answers"))(
        "leaves no mark that T3 is stopped once its server answered, and the repair stops nothing",
        async () => {
          // The mark goes as the first thing after the server's last answer, and not as the last of all.
          const answered = counted.findLastIndex((line) => line.includes(" thread list")) + 1;
          const unmarked =
            counted.findLastIndex((line) => line.endsWith("/fork-install/stopped")) + 1;
          expect(answered).toBeGreaterThan(20);
          expect(unmarked).toBe(answered + 1);
          expect(count).toBeGreaterThan(unmarked + 10);
          const stops = (of: Box) =>
            of.calls().filter((call) => call.includes("bootout --wait")).length;
          const outcomes = await Promise.all(
            [unmarked + 1, count].map(async (step) => {
              const of = box();
              await of.official(["install", NEW.fork, "--prepared"], {
                STEP_HOW: "KILL",
                STEP_AT: String(step),
              });
              const left = of.state();
              const stopped = stops(of);
              const repair = await of.official(["repair"]);
              const outcome = { step, left, state: of.state(), again: stops(of) - stopped };
              made.drop(of);
              return { ...outcome, repaired: repair.code };
            }),
          );
          for (const outcome of outcomes) {
            const said = JSON.stringify(outcome);
            // A mark that T3 is stopped, beside a server that runs, would have a job stop it again.
            expect(outcome.left, said).toMatchObject({
              server: NEW.fork,
              running: true,
              unfinished: ["run"],
            });
            expect([outcome.repaired, outcome.again], said).toEqual([0, 0]);
            expect(outcome.state, said).toEqual(after);
          }
        },
      );

      const chunks = Array.from({ length: STEPS / CHUNK }, (_, chunk) => chunk * CHUNK + 1);
      it.each(chunks)("is whole after a stop at one of the eight steps from %i", async (from) => {
        const cases = Array.from({ length: CHUNK }, (_, i) => from + i)
          .filter((step) => step <= count)
          .flatMap((step) =>
            (all ? HOW : [HOW[step % HOW.length] ?? "KILL"]).map((how) => ({ step, how })),
          );
        const outcomes = await Promise.all(
          cases.map(async ({ step, how }) => {
            const of = box();
            const run = await of.official(["install", NEW.fork, "--prepared"], {
              STEP_HOW: how,
              STEP_AT: String(step),
            });
            // A polite kill is the script's own to put right. After a kill -9, or a failure in the
            // undo itself, the next install does this first, and auto-install.sh does it at once.
            const repair = how === "TERM" ? { code: 0, out: "" } : await of.official(["repair"]);
            const state = of.state();
            const planted = of.steps().at(step - 1);
            made.drop(of);
            return { step, how, planted, state, out: run.out + repair.out, repaired: repair.code };
          }),
        );
        for (const outcome of outcomes) {
          expect(outcome.planted, `step ${outcome.step} was reached`).toBeDefined();
          const whole = outcome.state.server === NEW.fork ? after : before;
          expect(outcome.state, JSON.stringify(outcome)).toEqual(whole);
          expect(outcome.repaired).toBe(0);
        }
      });
    });

    const undone: Record<string, { args: Array<string>; change: (box: Box) => void }> = {
      // And a Mac without two of the files the install writes.
      "a night's install": {
        args: ["--job"],
        change: (box) => {
          box.remove("home/.t3/userdata/client-settings.json");
          box.remove("home/.t3/bin/t3");
        },
      },
      "the switch from Tundra": { args: ["--job", "--switch"], change: (box) => box.onTundra() },
    };
    describe.each(Object.entries(undone))("the undo of %s", (name, { args, change }) => {
      let ready: Box;
      let before: ReturnType<Box["state"]>;
      let after: ReturnType<Box["state"]>;
      let steps: Array<string> = [];
      const mute = `mute-${NEW.fork}`;
      const box = (silent = true) => {
        const of = made.clone(ready);
        change(of);
        if (silent) of.file(mute);
        return of;
      };
      beforeAll(async () => {
        ready = made.box();
        change(ready);
        expect(await ready.official(["prepare", NEW.fork, ...args])).toMatchObject({ code: 0 });
        before = ready.state();
        const good = box(false);
        expect(await good.official(["install", NEW.fork, "--prepared"])).toMatchObject({ code: 0 });
        after = good.state();
        const failed = box();
        const count = { STEP_HOW: "count" };
        expect((await failed.official(["install", NEW.fork, "--prepared"], count)).code).toBe(1);
        expect(failed.state()).toEqual(before);
        steps = failed.steps();
      });

      const chunks = Array.from({ length: STEPS / CHUNK }, (_, chunk) => chunk * CHUNK + 1);
      it.each(chunks)(
        "ends all new after a cut at one of the eight steps from %i",
        async (from) => {
          // From the first at which the unit names the new server.
          const moved = steps.findIndex((line) => line.includes(" t3 service install"));
          expect(moved).toBeGreaterThan(20);
          expect(steps.length).toBeGreaterThan(moved + 20);
          expect(steps.length).toBeLessThanOrEqual(STEPS);
          const cases = Array.from({ length: CHUNK }, (_, i) => from + i).filter(
            (step) => step > moved + 1 && step <= steps.length,
          );
          const outcomes = await Promise.all(
            cases.map(async (step) => {
              const of = box();
              const run = await of.official(["install", NEW.fork, "--prepared"], {
                STEP_HOW: "KILL",
                STEP_AT: String(step),
              });
              of.remove(`home/${mute}`);
              // Without one the server would begin an empty one.
              const there = of.has("home/.t3/userdata/statev2.sqlite");
              if (!there) return { step, there };
              const started = of.login();
              of.says("after the login");
              const repair = await of.official(["repair"]);
              const outcome = {
                step,
                there,
                planted: of.steps().at(step - 1),
                started,
                state: of.state(),
              };
              const previous = of.read(PREVIOUS);
              made.drop(of);
              return { ...outcome, previous, out: run.out + repair.out, repaired: repair.code };
            }),
          );
          for (const outcome of outcomes) {
            const said = JSON.stringify(outcome);
            // Judged only here: a script that still runs would outlive the sandbox.
            expect(outcome.there, `step ${outcome.step} leaves a database`).toBe(true);
            if (!("state" in outcome)) continue;
            expect(outcome.planted, `step ${outcome.step} was reached`).toBeDefined();
            // The old server is the unit's again only at the undo's last steps.
            if (outcome.step < moved + 20) expect(outcome.started, said).toBe(NEW.fork);
            const whole = outcome.started === NEW.fork ? after : before;
            const messages = [...whole.database.messages, "after the login"].sort();
            expect(outcome.state, said).toEqual({
              ...whole,
              database: { ...whole.database, messages },
            });
            expect(outcome.repaired, said).toBe(0);
            if (whole === after && name.startsWith("a night")) {
              expect(outcome.previous, said).toBe(`app ${OLD.app}`);
            }
          }
        },
      );
    });
  },
);
