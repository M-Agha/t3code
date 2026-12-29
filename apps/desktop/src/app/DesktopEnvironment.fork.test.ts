import { assert, describe, it } from "@effect/vitest";
import { DesktopAppBrandingSchema } from "@t3tools/contracts/ipc";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";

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
