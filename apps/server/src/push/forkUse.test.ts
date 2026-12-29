// Fork (FORK.md, "The use counter"): the file, on a real disk in a folder of the test's own.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { PhoneAlertsInUseInput } from "@t3tools/contracts/phoneAlerts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ForkUse from "./forkUse.ts";

const DAY = "2026-12-29";
const NOW = Date.parse(`${DAY}T23:30:00.000Z`);

const layerTest = ServerConfig.layerTest(process.cwd(), { prefix: "t3-fork-use-test-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

const setup = Effect.gen(function* () {
  yield* TestClock.setTime(NOW);
  const fs = yield* FileSystem.FileSystem;
  const { logsDir } = yield* ServerConfig.ServerConfig;
  const file = (yield* Path.Path).join(logsDir, ForkUse.FORK_USE_FILE);
  const add = yield* ForkUse.make();
  return {
    fs,
    logsDir,
    file,
    add,
    desktop: (feature: string, count = 1) => add({ touch: false, counts: [{ feature, count }] }),
    stored: fs.readFileString(file).pipe(Effect.map((text): unknown => JSON.parse(text))),
    names: fs.readDirectory(logsDir),
  };
});

const test = <A, E>(
  name: string,
  body: (
    given: Effect.Success<typeof setup>,
  ) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  it.effect(name, () => setup.pipe(Effect.flatMap(body), Effect.scoped, Effect.provide(layerTest)));

test("adds to the day, the device and the feature, and starts a new day at midnight UTC", (t) =>
  Effect.gen(function* () {
    yield* t.desktop("tracker-open", 2);
    yield* t.desktop("tracker-open");
    yield* t.add({
      touch: true,
      counts: [
        { feature: "tracker-open", count: 1 },
        { feature: "phone-paste", count: 4 },
      ],
    });
    yield* TestClock.adjust("1 hour");
    yield* t.desktop("cache-tooltip");
    assert.deepStrictEqual(yield* t.stored, {
      [DAY]: { desktop: { "tracker-open": 3 }, phone: { "tracker-open": 1, "phone-paste": 4 } },
      "2026-12-30": { desktop: { "cache-tooltip": 1 } },
    });
  }));

test("drops a name it does not know and a number no hand can reach, and keeps the rest", (t) =>
  Effect.gen(function* () {
    const bad = [
      { feature: "a thread's title", count: 1 },
      { feature: "__proto__", count: 1 },
      { feature: "parked-open", count: 0 },
      { feature: "parked-open", count: -1 },
      { feature: "parked-open", count: 1.5 },
      { feature: "parked-open", count: Number.NaN },
      { feature: "parked-open", count: 1_001 },
    ];
    yield* t.add({ touch: false, counts: bad });
    assert.isFalse(yield* t.fs.exists(t.file), "nothing good, so no file");
    // One at a time beside a good one, which a bad one must not take with it.
    for (const [index, one] of bad.entries()) {
      yield* t.add({ touch: false, counts: [one, { feature: "artifacts-open", count: 2 }] });
      const said = `${one.feature} ${one.count} beside a good count`;
      const kept = (yield* t.fs.exists(t.file)) ? yield* t.stored : "no file";
      assert.deepStrictEqual(
        kept,
        { [DAY]: { desktop: { "artifacts-open": 2 * (index + 1) } } },
        said,
      );
    }
  }));

test("moves a broken file aside, whole, and counts on in a new one", (t) =>
  Effect.gen(function* () {
    for (const broken of [
      '{"2026-12-28": {"desk',
      '{"2026-12-28": {"desktop": {"cache-tooltip": "x"}}}',
    ]) {
      yield* t.fs.writeFileString(t.file, broken);
      yield* t.desktop("cache-tooltip");
      assert.deepStrictEqual(yield* t.stored, { [DAY]: { desktop: { "cache-tooltip": 1 } } });
      const aside = (yield* t.names).filter((name) => name.startsWith("fork-use.broken-"));
      assert.strictEqual(aside.length, 1, "one file aside");
      const path = `${t.logsDir}/${aside[0]}`;
      assert.strictEqual(yield* t.fs.readFileString(path), broken);
      yield* t.fs.remove(path);
    }
  }));

test("fails no caller when the file can be neither read nor moved", (t) =>
  Effect.gen(function* () {
    // A folder in the file's place.
    yield* t.fs.makeDirectory(t.file);
    const outcome = yield* Effect.exit(t.desktop("cache-tooltip"));
    assert.isTrue(Exit.isSuccess(outcome), "the caller goes on");
    assert.strictEqual((yield* t.fs.stat(t.file)).type, "Directory");
  }));

test("loses no count of calls at once, and leaves only the whole file", (t) =>
  Effect.gen(function* () {
    yield* Effect.all(
      Array.from({ length: 20 }, () => t.desktop("tracker-show")),
      { concurrency: "unbounded" },
    );
    assert.deepStrictEqual(yield* t.stored, { [DAY]: { desktop: { "tracker-show": 20 } } });
    const left = (yield* t.names).filter((name) => name !== ForkUse.FORK_USE_FILE);
    assert.isEmpty(left.filter((name) => /fork-use|t3-write/.test(name)));
  }));

test("keeps the count of a call its phone hung up on", (t) =>
  Effect.gen(function* () {
    const call = yield* Effect.forkChild(t.desktop("phone-paste"));
    yield* Effect.yieldNow;
    yield* Fiber.interrupt(call);
    assert.isTrue(yield* t.fs.exists(t.file), "the file was written");
    assert.deepStrictEqual(yield* t.stored, { [DAY]: { desktop: { "phone-paste": 1 } } });
  }));

// The struct as it was before `uses`, which a server or a client not updated yet still has.
const { uses: _uses, ...fieldsBefore } = PhoneAlertsInUseInput.fields;
const Before = Schema.Struct(fieldsBefore);
const encode = Schema.encodeSync(PhoneAlertsInUseInput);
const decode = Schema.decodeSync(PhoneAlertsInUseInput);
const isInUse = Schema.is(PhoneAlertsInUseInput);
const encodeBefore = Schema.encodeSync(Before);
const decodeBefore = Schema.decodeSync(Before);
const IN_USE = { threadId: null, seenAt: null, active: true };
const USES = { touch: false, counts: [{ feature: "tracker-open", count: 1 }] };

it("a server from before the counter takes a message with uses, as the same message without", () => {
  const sent = encode({ ...IN_USE, uses: USES });
  assert.deepStrictEqual(sent, { ...IN_USE, uses: USES });
  assert.deepStrictEqual(decodeBefore(sent), IN_USE);
});

it("takes a client's message from before the counter, and one with a name it does not know", () => {
  const before = encodeBefore(IN_USE);
  assert.isTrue(isInUse(before), "uses may be missing");
  assert.deepStrictEqual(decode(before), IN_USE);
  const newer = { ...IN_USE, uses: { touch: true, counts: [{ feature: "later", count: 1.5 }] } };
  assert.deepStrictEqual(decode(newer), newer);
});
