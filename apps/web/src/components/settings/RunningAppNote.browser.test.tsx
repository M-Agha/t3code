import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { RunningAppNote } from "./RunningAppNote";

it("names the running app, and these screens' version when it is another", async () => {
  const screensVersion = "0.1.19-fork.20261227.6872.1";
  await using mixed = await render(
    <RunningAppNote
      appName="Tundra"
      appVersion="0.1.19-fork.20261220.6700.1"
      screensVersion={screensVersion}
    />,
  );
  expect(mixed.container.textContent).toBe(`Tundra, screens ${screensVersion}`);
  await using tundra = await render(
    <RunningAppNote appName="Tundra" appVersion={screensVersion} screensVersion={screensVersion} />,
  );
  expect(tundra.container.textContent).toBe("Tundra");
});
