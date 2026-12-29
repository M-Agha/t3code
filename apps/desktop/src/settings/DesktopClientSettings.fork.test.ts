import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as DesktopConfig from "../app/DesktopConfig.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopClientSettings from "./DesktopClientSettings.ts";

const layerNode = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

// Fork (Workflow notifications): FORK.md, "Workflow notifications".
it.effect("keeps workflow notifications off across a save and a load", () =>
  Effect.gen(function* () {
    const baseDir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({
      prefix: "t3-desktop-client-settings-fork-test-",
    });
    const layerEnvironment = DesktopEnvironment.layer({
      dirname: "/repo/apps/desktop/src",
      homeDirectory: baseDir,
      platform: "darwin",
      processArch: "x64",
      appVersion: "1.2.3",
      appPath: "/repo",
      isPackaged: true,
      resourcesPath: "/missing/resources",
      runningUnderArm64Translation: false,
    }).pipe(
      Layer.provide(Layer.merge(layerNode, DesktopConfig.layerTest({ T3CODE_HOME: baseDir }))),
    );
    const saved = { ...DEFAULT_CLIENT_SETTINGS, workflowNotifications: false };
    yield* Effect.gen(function* () {
      const settings = yield* DesktopClientSettings.DesktopClientSettings;
      yield* settings.set(saved);
      assert.deepEqual(yield* settings.get, Option.some(saved));
    }).pipe(
      Effect.provide(
        DesktopClientSettings.layer.pipe(Layer.provide(layerEnvironment), Layer.provide(layerNode)),
      ),
    );
  }).pipe(Effect.provide(layerNode)),
);
