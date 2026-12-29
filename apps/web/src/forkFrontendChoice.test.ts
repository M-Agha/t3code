import { expect, it } from "vite-plus/test";

import { git, webFiles } from "../../../scripts/fork/webSources.ts";
import { OFFERS_FRONTEND_CHOICE } from "./forkFrontendChoice";

it("no screen of ours offers to leave our screens for upstream's", () => {
  expect(OFFERS_FRONTEND_CHOICE).toBe(false);
  const offers = webFiles("desktopBridge\\??\\.(restoreBundledFrontend|chooseCustomFrontend)");
  // Upstream's two places: the command palette and the error page.
  expect(offers).toEqual([
    "apps/web/src/components/CommandPalette.tsx",
    "apps/web/src/routes/__root.tsx",
  ]);
  const uses = (pattern: string, file: string) =>
    Number(git("grep", "-c", "-E", "-e", pattern, "--", file)[0]?.split(":").at(-1) ?? 0);
  for (const file of offers) expect(uses("OFFERS_FRONTEND_CHOICE &&", file), file).toBe(1);
});
