import { describe, expect, it } from "vite-plus/test";

import { promptLinkAppPath } from "./promptLinks.ts";

describe("link round trips", () => {
  it("maps the catch-up page's own link, and nothing under it (fork)", () => {
    expect(promptLinkAppPath("t3code://catch-up")).toBe("/catch-up");
    expect(promptLinkAppPath("t3code://catch-up/other")).toBeNull();
  });
});
