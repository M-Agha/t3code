// oxlint-disable effecttsgo/node-builtin-import -- lays out fake install trees with symlinks and executable bits synchronously
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  makePackageManagedProviderMaintenanceResolver,
  normalizeCommandPath,
  resolveProviderMaintenanceCapabilitiesEffect,
} from "./maintenanceResolver.ts";

const windowsHost = HostProcess.Platform.defaultValue() === "win32";
const makeTempDir = (name: string) =>
  SecureRandom.SecureRandom.pipe(
    Effect.flatMap((random) => random.uuidV4()),
    Effect.map((id) => NodePath.join(NodeFS.realpathSync(NodeOS.tmpdir()), `${name}-${id}`)),
  );
const noSpawn = ChildProcessSpawner.make(() =>
  Effect.die("maintenance resolution should not spawn a process here"),
);

it.layer(
  Layer.mergeAll(
    NodeServices.layer,
    NodeCrypto.layer,
    Layer.succeed(HostProcess.Environment, { PATH: "" }),
  ),
)("providerMaintenance", (it) => {
  // Fork-only (FORK.md, "Provider updates"): the owner's dotfiles wrapper, marked on its second line, sits first
  // on PATH; the update must run the versioned install behind it.
  const versionedToolUpdate = makePackageManagedProviderMaintenanceResolver({
    provider: ProviderDriverKind.make("versionedTool"),
    npmPackageName: "@example/versioned-tool",
    nativeUpdate: {
      args: ["update"],
      isCommandPath: (path) => normalizeCommandPath(path).includes("/versioned-tool/versions/"),
      requiresCommandPath: true,
    },
  });
  const DOTFILES_WRAPPER =
    "#!/bin/sh\n# dotfiles-wrapper: a PATH lookup for the real one skips every file whose first bytes say so\n";
  const wrapperTree = (tempDir: string) => {
    const real = NodePath.join(tempDir, ".local/share/versioned-tool/versions/1.0.0");
    NodeFS.mkdirSync(NodePath.dirname(real), { recursive: true });
    // No script: a resolver that followed any script, marker or not, would walk past a `#!` launcher too.
    NodeFS.writeFileSync(real, "\u007fELF native launcher\n", { mode: 0o755 });
    const localBin = NodePath.join(tempDir, ".local/bin");
    NodeFS.mkdirSync(localBin, { recursive: true });
    NodeFS.symlinkSync(real, NodePath.join(localBin, "versioned-tool"));
    const script = (dir: string, text: string) => {
      const folder = NodePath.join(tempDir, dir);
      NodeFS.mkdirSync(folder, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(folder, "versioned-tool"), text, { mode: 0o755 });
      return folder;
    };
    return {
      localBin,
      wrapper: script("dotfiles-bin", `${DOTFILES_WRAPPER}exec versioned-tool "$@"\n`),
      wrapperCopy: script("worktree-bin", `${DOTFILES_WRAPPER}exec versioned-tool "$@"\n`),
      plain: script("plain-bin", '#!/bin/sh\nexec versioned-tool "$@"\n'),
      // the marker, but not on the second line
      offLine: script(
        "offline-bin",
        `#!/bin/sh\n# another wrapper\n${DOTFILES_WRAPPER.slice("#!/bin/sh\n".length)}exec versioned-tool "$@"\n`,
      ),
    };
  };
  const resolveVersionedTool = (
    tempDir: string,
    folders: ReadonlyArray<string>,
    binaryPath = "versioned-tool",
  ) =>
    resolveProviderMaintenanceCapabilitiesEffect(versionedToolUpdate, {
      binaryPath,
      env: { HOME: tempDir, PATH: folders.join(NodePath.delimiter) },
    }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, noSpawn));

  it.effect.skipIf(windowsHost || !symlinksSupported)(
    "sees past the dotfiles wrapper, and every copy of it on PATH, to the versioned install it runs",
    () =>
      Effect.gen(function* () {
        const tempDir = yield* makeTempDir("t3-dotfiles-wrapper");
        const tree = wrapperTree(tempDir);
        const launcher = NodePath.join(tree.localBin, "versioned-tool");
        // the installation is named past the wrapper too, its version folder masked
        const installation = normalizeCommandPath(
          NodePath.join(tempDir, ".local/share/versioned-tool/versions/*"),
        );
        for (const [folders, binaryPath] of [
          [[tree.wrapper, tree.localBin], undefined],
          [[tree.wrapper, tree.wrapperCopy, tree.localBin], undefined],
          // a Binary path naming the wrapper, whose folder is not on PATH
          [[tree.localBin], NodePath.join(tree.wrapper, "versioned-tool")],
        ] as const) {
          const capabilities = yield* resolveVersionedTool(tempDir, folders, binaryPath);
          expect(capabilities.update?.lockKey).toBe("versionedTool-native");
          expect(capabilities.update?.executable).toBe(launcher);
          expect(capabilities.commandPath).toBe(installation);
        }
      }),
  );

  it.effect.skipIf(windowsHost || !symlinksSupported)(
    "leaves a dotfiles wrapper with nothing behind it, a plain script, and the marker off the second line, manual-only",
    () =>
      Effect.gen(function* () {
        const tempDir = yield* makeTempDir("t3-dotfiles-wrapper");
        const tree = wrapperTree(tempDir);
        for (const folders of [
          [tree.wrapper],
          [tree.wrapper, tree.wrapperCopy],
          [tree.plain, tree.localBin],
          [tree.offLine, tree.localBin],
        ]) {
          const capabilities = yield* resolveVersionedTool(tempDir, folders);
          expect(capabilities.update).toBeNull();
        }
      }),
  );
});
