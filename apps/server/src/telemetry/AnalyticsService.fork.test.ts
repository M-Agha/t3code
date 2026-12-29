import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerConfig from "../config.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AnalyticsService from "./AnalyticsService.ts";

const decodeSentBatch = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({ events: Schema.Array(Schema.Struct({ event: Schema.String })) }),
  ),
);

/** Records one event with no saved telemetry level and returns the event names of every batch sent. */
const sentWith = (env: NodeJS.ProcessEnv) =>
  Effect.gen(function* () {
    const bodies: Array<string> = [];
    const client = HttpClient.make((request) =>
      Effect.sync(() => {
        if (request.body._tag !== "Uint8Array") assert.fail("Expected a JSON body");
        bodies.push(new TextDecoder().decode(request.body.body));
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }),
    );
    yield* Effect.gen(function* () {
      const analytics = yield* AnalyticsService.AnalyticsService;
      yield* analytics.record("feature.used", { feature: "terminal.open" });
      yield* analytics.flush;
    }).pipe(
      Effect.provide(
        AnalyticsService.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "t3-telemetry-fork-" }),
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({ T3CODE_TELEMETRY_HOST: "http://localhost" }),
              ),
              Layer.succeed(HostProcess.Environment, env),
              Layer.succeed(HostProcess.Platform, "linux"),
              Layer.succeed(HostProcess.Architecture, "arm64"),
              Layer.succeed(HttpClient.HttpClient, client),
              ManagedPolicy.layerTest(undefined),
              ServerSettings.layerTest(),
            ),
          ),
        ),
      ),
    );
    return bodies.map((body) => decodeSentBatch(body).events.map(({ event }) => event));
  });

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("AnalyticsService", (it) => {
  // Fork ("Telemetry off by default"): nothing is sent until the owner picks a level or opts in.
  it.effect("(fork) sends nothing with no saved level, and sends once opted in", () =>
    Effect.gen(function* () {
      assert.deepEqual(yield* sentWith({}), []);
      assert.deepEqual(yield* sentWith({ T3CODE_TELEMETRY_ENABLED: "true" }), [["feature.used"]]);
    }),
  );
});
