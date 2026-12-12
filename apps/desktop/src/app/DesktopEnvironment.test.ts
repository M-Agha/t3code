import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { DesktopAppBrandingSchema } from "@t3tools/contracts/ipc";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopConfig from "./DesktopConfig.ts";

const defaultInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "darwin",
  processArch: "arm64",
  appVersion: "0.0.22",
  appPath: "/Applications/T3 Code.app/Contents/Resources/app.asar",
  isPackaged: false,
  resourcesPath: "/Applications/T3 Code.app/Contents/Resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

const layerEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) =>
  DesktopEnvironment.layer({
    ...defaultInput,
    ...overrides,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, DesktopConfig.layerTest(env)),
    ),
  );

const makeEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) => DesktopEnvironment.DesktopEnvironment.pipe(Effect.provide(layerEnvironment(overrides, env)));

describe("DesktopEnvironment", () => {
  it.effect("uses the packaged Windows server sidecar as the backend root", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment({
        platform: "win32",
        isPackaged: true,
        appPath: "/install/resources/app.asar",
        resourcesPath: "/install/resources",
      });

      assert.equal(environment.appRoot, "/install/resources/app.asar");
      assert.equal(environment.serverRoot, "/install/resources/server.asar");
      assert.equal(
        environment.backendEntryPath,
        "/install/resources/server.asar/apps/server/dist/bin.mjs",
      );
      assert.equal(
        environment.clientAssetsDir,
        "/install/resources/server.asar/apps/server/dist/client",
      );
    }),
  );

  it.effect("keeps implicit development state separate from production state", () =>
    Effect.gen(function* () {
      const development = yield* makeEnvironment(
        {},
        { VITE_DEV_SERVER_URL: "http://localhost:5173" },
      );
      const production = yield* makeEnvironment();

      assert.equal(development.stateDir, "/Users/alice/.t3/dev");
      assert.equal(production.stateDir, "/Users/alice/.t3/userdata");
    }),
  );

  it.effect("ignores a relative XDG_CONFIG_HOME", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment(
        { platform: "linux", homeDirectory: "/home/alice" },
        { XDG_CONFIG_HOME: "config" },
      );

      assert.equal(environment.appDataDirectory, "/home/alice/.config");
    }),
  );
});

// Fork-only: the branding crosses IPC through DesktopAppBrandingSchema, so every stage label the app
// resolves must decode. A "Fork" label the schema did not list crashed the packaged fork on launch
// (2026-11-15), and the separately written TypeScript type could not catch it.
const decodeBranding = Schema.decodeUnknownSync(DesktopAppBrandingSchema);

describe("DesktopEnvironment branding", () => {
  it("decodes through the IPC schema for every stage", () => {
    for (const input of [
      { isDevelopment: false, appVersion: "0.1.9" },
      { isDevelopment: false, appVersion: "0.0.43-nightly.20260929.2428" },
      { isDevelopment: true, appVersion: "0.1.9" },
    ]) {
      const branding = DesktopEnvironment.resolveDesktopAppBranding(input);
      assert.deepEqual(decodeBranding(branding), branding);
    }
  });

  // Fork-only: every displayed name is Tundra, while app.setName keeps its old value (FORK.md,
  // "Tundra branding").
  it("shows Tundra and keeps the internal name for every stage", () => {
    for (const [input, displayName, internalName] of [
      [
        { isDevelopment: false, appVersion: "0.1.16-fork.20261211.6068.1" },
        "Tundra",
        "T3 Code Fork",
      ],
      [
        { isDevelopment: false, appVersion: "0.0.43-nightly.20260929.2428" },
        "Tundra (Nightly)",
        "T3 Code Nightly",
      ],
      [{ isDevelopment: true, appVersion: "0.1.9" }, "Tundra (Dev)", "T3 Code Dev"],
    ] as const) {
      const branding = DesktopEnvironment.resolveDesktopAppBranding(input);
      assert.equal(branding.baseName, "Tundra");
      assert.equal(branding.displayName, displayName);
      assert.equal(DesktopEnvironment.resolveDesktopAppInternalName(branding), internalName);
    }
  });
});
