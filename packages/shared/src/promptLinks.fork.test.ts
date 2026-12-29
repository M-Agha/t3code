import { describe, expect, it } from "vite-plus/test";

import { promptLinkAppPath } from "./promptLinks.ts";

describe("link round trips", () => {
  it("maps the catch-up page's own link, and nothing under it (fork)", () => {
    expect(promptLinkAppPath("t3code://catch-up")).toBe("/catch-up");
    expect(promptLinkAppPath("t3code://catch-up/other")).toBeNull();
  });

  // Upstream's desktop app drops `t3code://catch-up` and passes a thread link on to the screens.
  it("maps the catch-up link written as a thread link, and no other thread's (fork)", () => {
    expect(promptLinkAppPath("t3code://threads/fork/catch-up")).toBe("/catch-up");
    expect(promptLinkAppPath("t3code://threads/fork/catch-up2")).toBe("/fork/catch-up2");
  });
});
