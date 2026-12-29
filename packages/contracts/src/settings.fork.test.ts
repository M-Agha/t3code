import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { ClientSettingsSchema } from "./settings.ts";

const decodeClientSettings = Schema.decodeUnknownSync(ClientSettingsSchema);

describe("ClientSettings workflow notifications", () => {
  it("are on for settings saved before the switch, whatever thread notifications say", () => {
    const settings = decodeClientSettings({
      notificationMode: "off",
      inAppNotificationsEnabled: false,
    });

    expect(settings.workflowNotifications).toBe(true);
    expect(decodeClientSettings({ workflowNotifications: false }).workflowNotifications).toBe(
      false,
    );
  });
});
