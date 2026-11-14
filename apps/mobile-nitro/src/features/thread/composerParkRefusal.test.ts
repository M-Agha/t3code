import { describe, expect, it } from "vite-plus/test";

import { composerParkRefusal } from "./composerParkRefusal.ts";

describe("composerParkRefusal (fork)", () => {
  const send = { text: "/park fix the flaky test", queuedEdit: false, answersApproval: false };

  it("refuses /park on a send and on a queued message's save", () => {
    expect(composerParkRefusal(send)?.[0]).toBe("Park from the web composer");
    expect(composerParkRefusal({ ...send, queuedEdit: true })?.[0]).toBe(
      "Queued message not updated",
    );
  });

  it("lets other text and an approval's redirect through", () => {
    expect(composerParkRefusal({ ...send, text: "fix the flaky test" })).toBeNull();
    expect(composerParkRefusal({ ...send, answersApproval: true })).toBeNull();
  });
});
