// Fork (Questions and decisions): the seam that ThreadDecisions.tsx draws its panel through.
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { ComposerBannerStack } from "./ComposerBannerStack";

it("draws an item's content in place of its title row", () => {
  const drawn = (content?: string) => {
    const item = { id: "one", variant: "info", icon: null, title: "The title", content } as const;
    return renderToStaticMarkup(<ComposerBannerStack items={[item]} />);
  };
  expect(drawn("The panel")).toContain("The panel");
  expect(drawn("The panel")).not.toContain("The title");
  expect(drawn()).toContain("The title");
});
