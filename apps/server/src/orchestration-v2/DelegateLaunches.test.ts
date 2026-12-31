import { assert, it } from "@effect/vitest";
import { TurnItemId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageLimits } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { applyUsageLimitsUpdate } from "@t3tools/provider-core/server/usageLimits";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { layerFakeProviderInstances } from "../../testkit/FakeProviderInstances.ts";
import * as DelegateLaunches from "./DelegateLaunches.ts";

const instanceId = ProviderInstanceId.make("claudeAgent");
const model = "claude-opus-test";
const otherModel = "claude-sonnet-test";
const stopMs = Date.parse("2026-12-25T10:00:00.000Z");
const resetsAt = "2026-12-25T15:00:00.000Z";
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const limits = (
  checkedAtMs: number,
  windows: ReadonlyArray<{ readonly id: string; readonly usedPercent: number }>,
): ServerProviderUsageLimits => ({
  checkedAt: iso(checkedAtMs),
  windows: windows.map(({ id, usedPercent }) => ({
    id,
    kind: "weekly",
    label: id,
    usedPercent,
    resetsAt,
  })),
});

const otherInstance = ProviderInstanceId.make("claudeAgent-other");

const snapshot = (
  email: string,
  usageLimits: ServerProviderUsageLimits | undefined,
  options: {
    readonly instance?: ProviderInstanceId;
    readonly status?: ServerProvider["auth"]["status"];
    readonly checkedAtMs?: number;
    readonly profileId?: string;
    readonly workspaceId?: string;
  } = {},
): ServerProvider => ({
  instanceId: options.instance ?? instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: {
    status: options.status ?? "authenticated",
    type: "subscription",
    email,
    ...(options.profileId && { profileId: options.profileId }),
    ...(options.workspaceId && { workspaceId: options.workspaceId }),
  },
  checkedAt:
    options.checkedAtMs === undefined
      ? (usageLimits?.checkedAt ?? iso(stopMs))
      : iso(options.checkedAtMs),
  models: [
    { slug: model, name: model, isCustom: false, capabilities: null },
    { slug: otherModel, name: otherModel, isCustom: false, capabilities: null },
  ],
  slashCommands: [],
  skills: [],
  ...(usageLimits && { usageLimits }),
});

type LaunchesOptions = NonNullable<Parameters<typeof layerFakeProviderInstances>[1]>;

const roomWith = (
  providers: ServerProvider | ReadonlyArray<ServerProvider>,
  before: (launches: DelegateLaunches.DelegateLaunches["Service"]) => Effect.Effect<void> = () =>
    Effect.void,
  options: LaunchesOptions & { readonly cwd?: string } = {},
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(stopMs + 60_000);
    const launches = yield* DelegateLaunches.DelegateLaunches;
    yield* before(launches);
    return yield* launches.roomSince(instanceId, model, stopMs, options.cwd ?? null);
  }).pipe(
    Effect.provide(launchesOver(Array.isArray(providers) ? providers : [providers], options)),
  );

const launchesOver = (providers: ReadonlyArray<ServerProvider>, options: LaunchesOptions = {}) => {
  return DelegateLaunches.layer.pipe(
    Layer.provide(layerFakeProviderInstances(providers, options)),
    Layer.provide(
      Layer.effect(
        ProviderRegistry.ProviderRegistry,
        Effect.map(ProviderRegistry.ProviderRegistry, (registry) =>
          ProviderRegistry.ProviderRegistry.of({
            ...registry,
            getProviders: Effect.succeed(providers),
          }),
        ),
      ).pipe(Layer.provide(ProviderRegistry.layerEmpty)),
    ),
  );
};

const refusal = (at: number) => {
  const updatedAt = DateTime.makeUnsafe(at);
  return {
    id: TurnItemId.make(`refused-${at}`),
    providerThreadId: null,
    startedAt: updatedAt,
    status: "failed",
    failure: {
      class: "usage_limit",
      message: "Claude usage limit reached.",
      code: null,
      retryable: null,
      resetAt: resetsAt,
    },
    updatedAt,
  } as const;
};

const open = [
  { id: "five_hour", usedPercent: 20 },
  { id: "seven_day", usedPercent: 40 },
];

it.effect("a complete check after the stop with every window open is room", () =>
  Effect.gen(function* () {
    assert.isDefined(yield* roomWith(snapshot("a", limits(stopMs + 30_000, open))));
  }),
);

it.effect("a check made before the stop, at it, or none at all, is not room", () =>
  Effect.gen(function* () {
    assert.isUndefined(yield* roomWith(snapshot("a", limits(stopMs - 30_000, open))));
    assert.isUndefined(yield* roomWith(snapshot("a", limits(stopMs, open))));
    assert.isUndefined(yield* roomWith(snapshot("a", undefined)));
  }),
);

it.effect("a streamed update after the stop is partial, and not room", () =>
  Effect.gen(function* () {
    const streamed = applyUsageLimitsUpdate({
      previous: limits(stopMs - 30_000, [{ id: "five_hour", usedPercent: 100 }]),
      update: { windows: limits(0, open).windows },
      checkedAt: iso(stopMs + 30_000),
    });
    assert.isUndefined(yield* roomWith(snapshot("a", streamed)));
  }),
);

it.effect("a new login that is full too is not room", () =>
  Effect.gen(function* () {
    const full = limits(stopMs + 30_000, [{ id: "five_hour", usedPercent: 100 }]);
    assert.isUndefined(yield* roomWith(snapshot("b", full)));
  }),
);

it.effect("a model's own limit still full is not room, with the account open", () =>
  Effect.gen(function* () {
    const windows = [...open, { id: "seven_day_opus", usedPercent: 100 }];
    assert.isUndefined(yield* roomWith(snapshot("a", limits(stopMs + 30_000, windows))));
  }),
);

it.effect("a check whose probe failed is not room, though it keeps the last windows", () =>
  Effect.gen(function* () {
    const failed: ServerProviderUsageLimits = {
      ...limits(stopMs + 30_000, open),
      unavailable: { reason: "probeFailed" },
    };
    assert.isUndefined(yield* roomWith(snapshot("a", failed)));
  }),
);

it.effect("a limit observed after the check holds the account: the rest wait", () =>
  Effect.gen(function* () {
    // Room was read at +30 s; a resume that started on it was refused at +40 s.
    const room = yield* roomWith(snapshot("a", limits(stopMs + 30_000, open)), (launches) =>
      launches.observe(instanceId, refusal(stopMs + 40_000)),
    );
    assert.isUndefined(room);
  }),
);

it.effect("a hold on this model alone, observed after the check, is not room", () =>
  Effect.gen(function* () {
    const room = yield* roomWith(snapshot("a", limits(stopMs + 30_000, open)), (launches) =>
      launches.observe(instanceId, refusal(stopMs + 40_000), {
        timedRetries: new Map(),
        model,
        modelCooldown: { model, resetAt: resetsAt, accountResetAt: undefined },
      }),
    );
    assert.isUndefined(room);
  }),
);

it.effect("a folder with a token of its own never has the machine login's room", () =>
  Effect.gen(function* () {
    const checked = snapshot("a", limits(stopMs + 30_000, open));
    const folderTokens = new Map([
      ["/own", "token:own"],
      ["/same", "shared"],
    ]);
    const roomIn = (cwd: string) =>
      roomWith(
        checked,
        // The refused turn ran in /own: its hold is on that token, not on the machine's login.
        (launches) =>
          launches.observe(instanceId, refusal(stopMs + 40_000), {
            timedRetries: new Map(),
            cwd: "/own",
            isUsageReportCurrent: () => Effect.succeed(true),
          }),
        { sharedLogin: true, folderTokens, cwd },
      );
    assert.isUndefined(yield* roomIn("/own"));
    assert.isDefined(yield* roomIn("/plain"));
    // A folder that names the machine's own token runs on the login that was checked.
    assert.isDefined(yield* roomIn("/same"));
  }),
);

it.effect("a hold on another model, or on another instance, leaves room", () =>
  Effect.gen(function* () {
    const checked = limits(stopMs + 30_000, open);
    const otherModelHeld = yield* roomWith(snapshot("a", checked), (launches) =>
      launches.observe(instanceId, refusal(stopMs + 40_000), {
        timedRetries: new Map(),
        model: otherModel,
        modelCooldown: { model: otherModel, resetAt: resetsAt, accountResetAt: undefined },
      }),
    );
    assert.isDefined(otherModelHeld);
    const otherInstanceHeld = yield* roomWith(
      [snapshot("a", checked), snapshot("c", checked, { instance: otherInstance })],
      (launches) => launches.observe(otherInstance, refusal(stopMs + 40_000)),
    );
    assert.isDefined(otherInstanceHeld);
  }),
);

it.effect("a newer check, or a running thread's partial one, that shows a window full", () =>
  Effect.gen(function* () {
    const streamedFull = applyUsageLimitsUpdate({
      previous: limits(stopMs + 30_000, open),
      update: { windows: limits(0, [{ id: "five_hour", usedPercent: 100 }]).windows },
      checkedAt: iso(stopMs + 40_000),
    });
    assert.isUndefined(yield* roomWith(snapshot("a", streamedFull)));
  }),
);

it.effect("a usage read that left the login unknown counts; a signed-out one does not", () =>
  Effect.gen(function* () {
    const checked = limits(stopMs + 30_000, open);
    assert.isDefined(yield* roomWith(snapshot("a", checked, { status: "unknown" })));
    assert.isUndefined(yield* roomWith(snapshot("a", checked, { status: "unauthenticated" })));
  }),
);

it.effect("a report with no windows is not room", () =>
  Effect.gen(function* () {
    assert.isUndefined(yield* roomWith(snapshot("a", limits(stopMs + 30_000, []))));
  }),
);

it.effect("another model's own limit full leaves room for this one", () =>
  Effect.gen(function* () {
    const windows = [...open, { id: "seven_day_sonnet", usedPercent: 100 }];
    assert.isDefined(yield* roomWith(snapshot("a", limits(stopMs + 30_000, windows))));
  }),
);

it.effect("two instances on one account: the old login open, the new one full, is no room", () =>
  Effect.gen(function* () {
    // The old login's usage was read last, but the new login signed in after it.
    const oldLogin = snapshot("a", limits(stopMs + 40_000, open), { checkedAtMs: stopMs + 40_000 });
    const newLogin = snapshot(
      "b",
      limits(stopMs + 30_000, [{ id: "five_hour", usedPercent: 100 }]),
      {
        instance: otherInstance,
        checkedAtMs: stopMs + 50_000,
      },
    );
    assert.isUndefined(yield* roomWith([oldLogin, newLogin], undefined, { sharedLogin: true }));
  }),
);

const keyOf = (providers: ReadonlyArray<ServerProvider>, instance: typeof instanceId) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(stopMs + 60_000);
    const launches = yield* DelegateLaunches.DelegateLaunches;
    return yield* launches.roomSince(instance, model, stopMs, null);
  }).pipe(Effect.provide(launchesOver(providers, { sharedLogin: true })));

it.effect("the key is the login: two logins on one instance, two keys; one login on two, one", () =>
  Effect.gen(function* () {
    const checked = limits(stopMs + 30_000, open);
    const firstLogin = yield* keyOf([snapshot("a", checked)], instanceId);
    const secondLogin = yield* keyOf([snapshot("b", checked)], instanceId);
    assert.isDefined(firstLogin);
    assert.isDefined(secondLogin);
    assert.notEqual(firstLogin, secondLogin);
    const bothInstances = [
      snapshot("a", checked),
      snapshot("a", checked, { instance: otherInstance }),
    ];
    assert.equal(
      yield* keyOf(bothInstances, instanceId),
      yield* keyOf(bothInstances, otherInstance),
    );
  }),
);

it.effect("logins that differ only in profile id, or only in workspace id, are two keys", () =>
  Effect.gen(function* () {
    const checked = limits(stopMs + 30_000, open);
    for (const field of ["profileId", "workspaceId"] as const) {
      const one = yield* keyOf([snapshot("a", checked, { [field]: "one" })], instanceId);
      const two = yield* keyOf([snapshot("a", checked, { [field]: "two" })], instanceId);
      assert.isDefined(one);
      assert.notEqual(one, two);
    }
  }),
);
