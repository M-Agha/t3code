// Fork-only (FORK.md, "The official app"). The install, failed or killed at every step it takes, one
// step a case: after the repair this Mac is what it was, or all new, never a mix.
import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { type Box, NEW, OLD, template } from "./officialSandbox.ts";

// More than the longest scenario has, which the first case of each checks.
const STEPS = 88;
const CHUNK = 8;
// Steps take turns at failing, a kill -9 and a polite kill; T3_FORK_CRASH_ALL=1 does all to each.
const HOW = ["fail", "KILL", "TERM"] as const;
const all = process.env.T3_FORK_CRASH_ALL === "1";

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
      const box = () => {
        const of = made.clone(ready);
        change(of);
        return of;
      };
      beforeAll(async () => {
        const first = made.box();
        change(first);
        expect(await first.official(["prepare", NEW.fork, ...args])).toMatchObject({ code: 0 });
        ready = first;
        before = first.state();
        const good = box();
        const { code } = await good.official(["install", NEW.fork, "--prepared"], {
          STEP_HOW: "count",
        });
        count = good.steps().length;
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
  },
);
