import * as NodeServices from "@effect/platform-node/NodeServices";
import { createPackageWithOptions } from "@electron/asar";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  createBuildConfig,
  DesktopDmgBackgroundSourceMissingError,
  resolveDesktopBuildIconAssets,
  resolveDesktopProductName,
  stageDesktopDmgBackground,
  validateMacPackagedPayload,
} from "./build-desktop-artifact.ts";
import { resolveWebIconOverrides } from "./lib/brand-assets.ts";
import { IconCatalogRenamedError, withoutIconCatalog } from "./lib/fork-icon-catalog.ts";
import { PackagedKeychainNameError } from "./lib/fork-keychain-name.ts";

/** A packaged Mac app with this package.json. */
const makePackagedAppFixture = Effect.fn("test.makePackagedAppFixture")(function* (
  packageJson: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-mac-payload-test-" });
  const sourceDir = path.join(tempDir, "app-source");
  const serverEntryPath = path.join(sourceDir, "apps/server/dist/bin.mjs");
  yield* fs.makeDirectory(path.dirname(serverEntryPath), { recursive: true });
  yield* fs.writeFileString(serverEntryPath, "console.log('server');\n");
  yield* fs.writeFileString(path.join(sourceDir, "package.json"), packageJson);
  const stageDistDir = path.join(tempDir, "dist");
  const resourcesDir = path.join(stageDistDir, "mac-arm64/Tundra.app/Contents/Resources");
  yield* fs.makeDirectory(resourcesDir, { recursive: true });
  yield* Effect.promise(() =>
    createPackageWithOptions(sourceDir, path.join(resourcesDir, "app.asar"), {}),
  );
  return { stageDistDir } as const;
});

it.layer(NodeServices.layer)("build-desktop-artifact, the fork's build", (it) => {
  // Fork-only (FORK.md, "Tundra branding"): the Keychain item "t3code Safe Storage" is named from
  // the packaged package.json, so the build refuses one that would rename it.
  it.effect("refuses a macOS app whose package.json would rename its Keychain item", () =>
    Effect.scoped(
      Effect.gen(function* () {
        for (const [packageJson, problem] of [
          ['{"name":"t3code","productName":"Tundra"}', 'has productName "Tundra"'],
          ['{"name":"tundra"}', 'has name "tundra", not "t3code"'],
          ["{}", 'has name "(none)", not "t3code"'],
        ] as const) {
          const fixture = yield* makePackagedAppFixture(packageJson);
          const error = yield* validateMacPackagedPayload({
            stageDistDir: fixture.stageDistDir,
          }).pipe(Effect.flip);
          assert.instanceOf(error, PackagedKeychainNameError);
          assert.equal(error.problem, problem);
        }
      }),
    ),
  );

  it.effect("names the fork build Tundra", () =>
    Effect.gen(function* () {
      const version = "0.1.16-fork.20261211.6068.1";
      const config = yield* createBuildConfig(
        "mac",
        "dmg",
        version,
        false,
        false,
        undefined,
        undefined,
      );

      assert.equal(resolveDesktopProductName(version), "Tundra");
      assert.equal(config.productName, "Tundra");
      assert.equal(config.artifactName, "Tundra-${version}-${arch}.${ext}");
      // electron-builder would merge it into the packaged package.json, which names the Keychain item.
      assert.notProperty(config, "extraMetadata");
    }),
  );

  it.effect(
    "ships no icon catalog of T3 Code's, which macOS 26 would draw over the Tundra icon",
    () =>
      Effect.gen(function* () {
        const macOf = (version: string) =>
          createBuildConfig("mac", "dmg", version, false, false, undefined, undefined).pipe(
            Effect.map(({ mac }) => JSON.stringify(mac)),
          );
        const fork = yield* macOf("0.1.19-fork.20261229.6992.1");
        // The rest of upstream's Mac config stays, permission texts and links included.
        assert.include(fork, "NSMicrophoneUsageDescription");
        assert.include(fork, '"schemes":["http","https"]');
        assert.include(fork, '"icon":"icon.icns"');
        assert.notInclude(fork, "Assets.car");
        assert.notInclude(fork, "CFBundleIconName");
        // Upstream still names both this way: a renamed key would pass the checks above unseen.
        const nightly = yield* macOf("0.1.19-nightly.20261229.6992");
        assert.include(nightly, "assets/nightly/Assets.car");
        assert.include(nightly, "CFBundleIconName");
      }),
  );

  it.effect(
    "stops the build and says what upstream renamed when its icon catalog has another name",
    () =>
      Effect.gen(function* () {
        const error = yield* withoutIconCatalog({
          extraResources: [{ from: "assets/prod/Assets.car", to: "Assets.car" }],
          extendInfo: { CFBundleIconFile: "AppIcon" },
        }).pipe(Effect.flip);
        assert.instanceOf(error, IconCatalogRenamedError);
        assert.include(error.message, "extraResources and extendInfo.CFBundleIconName");
        assert.include(String(error.cause), 'at ["extendInfo"]["CFBundleIconName"]');
      }),
  );

  it.effect("gives the fork build the Tundra icon and DMG background", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const repoRoot = yield* path.fromFileUrl(new URL("..", import.meta.url));
      assert.equal(
        resolveDesktopBuildIconAssets("0.1.16-fork.20261211.6068.1").macIconPng,
        "assets/fork/tundra-macos-1024.png",
      );
      for (const override of resolveWebIconOverrides("production", "dist/client")) {
        assert.match(override.sourceRelativePath, /^assets\/fork\/tundra-web-/);
        assert.isTrue(yield* fs.exists(path.join(repoRoot, override.sourceRelativePath)));
      }
      assert.include(
        yield* fs.readFileString(
          path.join(repoRoot, "apps/desktop/resources/dmg/dmg-background-tundra.svg"),
        ),
        ">Drag Tundra into Applications.<",
      );

      // A latest-channel DMG reads the fork's background, and only that one.
      const resources = yield* fs.makeTempDirectoryScoped({ prefix: "t3-dmg-background-" });
      yield* fs.makeDirectory(path.join(resources, "dmg"));
      yield* fs.writeFileString(path.join(resources, "dmg", "dmg-background-latest.svg"), "<svg/>");
      const missing = yield* stageDesktopDmgBackground(resources, "latest", false).pipe(
        Effect.flip,
      );
      assert.instanceOf(missing, DesktopDmgBackgroundSourceMissingError);
      assert.equal(missing.sourcePath, path.join(resources, "dmg", "dmg-background-tundra.svg"));
      // A nightly DMG keeps upstream's own.
      const nightly = yield* stageDesktopDmgBackground(resources, "nightly", false).pipe(
        Effect.flip,
      );
      assert.instanceOf(nightly, DesktopDmgBackgroundSourceMissingError);
      assert.equal(nightly.sourcePath, path.join(resources, "dmg", "dmg-background-nightly.svg"));
    }).pipe(Effect.scoped),
  );
});
