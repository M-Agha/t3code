import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { ClientSettingsSchema } from "./settings.ts";

const decodeClientSettings = Schema.decodeUnknownSync(ClientSettingsSchema);

describe("ClientSettings workflow notifications", () => {
  it("keep an old off for the web app to take over, and add no key of their own", () => {
    expect(decodeClientSettings({ workflowNotifications: false }).workflowNotifications).toBe(
      false,
    );
    expect(decodeClientSettings({})).not.toHaveProperty("workflowNotifications");
  });
});
