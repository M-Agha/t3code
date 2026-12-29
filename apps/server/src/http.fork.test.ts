import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";

import * as ServerConfig from "./config.ts";
import * as ServerHttp from "./http.ts";

const makeStaticRequest = Effect.fn("HttpForkTest.makeStaticRequest")(function* (
  staticDir: string,
) {
  const config = yield* ServerConfig.ServerConfig;
  const services = yield* Layer.build(
    HttpRouter.serve(
      ServerHttp.layerStaticAndDevRoute.pipe(Layer.provideMerge(NodeHttpPlatform.layer)),
      { disableListenLog: true },
    ).pipe(
      Layer.provideMerge(ServerConfig.layer({ ...config, staticDir })),
      Layer.provideMerge(NodeHttpServer.layerTest),
    ),
  );
  return (resource: string) => Context.get(services, HttpClient.HttpClient).get(resource);
});

it.layer(
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-static-http-fork-test-" }).pipe(
    Layer.provideMerge(NodeServices.layer),
  ),
)("static HTTP responses", (it) => {
  // Fork (FORK.md, "Phone alerts"): a browser registers a worker only from a script served as
  // JavaScript, and checks for a new one only when the response may be revalidated.
  it.effect("serves the web app's service worker as JavaScript that is revalidated", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staticDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-static-sw-" });
      const source = yield* fs.readFileString(
        path.join(import.meta.dirname, "../../web/public/sw.js"),
      );
      yield* fs.writeFileString(path.join(staticDir, "sw.js"), source);
      const request = yield* makeStaticRequest(staticDir);

      const response = yield* request("/sw.js");
      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toMatch(/^(text|application)\/javascript/);
      expect(response.headers["cache-control"]).toBe("no-cache");
      expect(yield* response.text).toBe(source);
    }),
  );
});
