import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as Stream from "effect/Stream";

import * as Sqlite from "../persistence/Sqlite.ts";
import { daily, issuesOpened, Tick, type Trigger, webhook } from "./triggers.ts";
import { workflow, type WorkflowDefinition } from "./workflow.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import * as Workflows from "./Workflows.ts";

/** The engine over a fresh database, with agents that never answer: listing asks them nothing. */
const layerEngine = (definitions: ReadonlyArray<WorkflowDefinition>) =>
  WorkflowEngine.layer(definitions).pipe(
    Layer.provide(
      Layer.succeed(
        WorkflowAgents,
        WorkflowAgents.of({
          start: () => Effect.never,
          result: () => Effect.never,
          interrupt: () => Effect.succeed("ended" as const),
        }),
      ),
    ),
    Layer.provide(Sqlite.layerMemory),
    Layer.provide(NodeCrypto.layer),
  );

// Run now (fork): it sends `{}`, so only a scheduled workflow whose payload takes that is offered.
it.effect(
  "lists a scheduled workflow as one a person may start only when its payload takes none",
  () =>
    Effect.gen(function* () {
      const noTime = Schema.Struct({ scheduledAt: Schema.optionalKey(Schema.String) });
      const oneWay = Schema.String.pipe(
        Schema.decodeTo(Schema.Struct({}), {
          decode: SchemaGetter.transform(() => ({})),
          encode: SchemaGetter.transform(() => "x"),
        }),
      );
      const definitions = [
        workflow(
          "strict",
          { version: 1, payload: Tick, triggers: [daily("09:00")] },
          () => Effect.void,
        ),
        workflow(
          "loose",
          {
            version: 1,
            payload: noTime,
            triggers: [daily("09:00") as Trigger<typeof noTime.Type>],
          },
          () => Effect.void,
        ),
        workflow("unscheduled", { version: 1, payload: noTime }, () => Effect.void),
        workflow(
          "hooked",
          {
            version: 1,
            payload: noTime,
            triggers: [webhook("push") as Trigger<typeof noTime.Type>],
          },
          () => Effect.void,
        ),
        workflow(
          "tracked",
          {
            version: 1,
            payload: noTime,
            triggers: [issuesOpened({ project: "p" }) as Trigger<typeof noTime.Type>],
          },
          () => Effect.void,
        ),
        // A check that throws on `{}` rather than refusing it: the listing must not throw with it.
        workflow(
          "throwing",
          {
            version: 1,
            payload: Schema.declare((_u: unknown): _u is Tick => {
              throw new Error("check throws");
            }),
            triggers: [daily("09:00")],
          },
          () => Effect.void,
        ),
        // Encodes `{}` (as `start` reads it) but cannot decode it: listed, so the check is the encode.
        workflow(
          "encodable",
          {
            version: 1,
            payload: oneWay,
            triggers: [daily("09:00") as Trigger<typeof oneWay.Type>],
          },
          () => Effect.void,
        ),
      ] as never;
      const listed = Effect.flatMap(Workflows.Workflows, (workflows) =>
        Stream.runHead(Workflows.wholeLists(workflows.watch)),
      ).pipe(
        Effect.map((first) =>
          Option.getOrThrow(first)
            .workflows.filter((summary) => summary.scheduled === true)
            .map((summary) => summary.name),
        ),
      );
      assert.deepStrictEqual(yield* listed.pipe(Effect.provide(layerEngine(definitions))), [
        "loose",
        "encodable",
      ]);
    }),
);
