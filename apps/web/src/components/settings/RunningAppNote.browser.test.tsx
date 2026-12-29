import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { RunningAppNote } from "./RunningAppNote";

it("names the running app, and these screens' version when it is another", async () => {
  const screensVersion = "0.1.19-fork.20261227.6872.1";
  await using official = await render(
    <RunningAppNote
      appName="T3 Code (Nightly)"
      appVersion="0.1.19-nightly.20261227.6872"
      screensVersion={screensVersion}
    />,
  );
  expect(official.container.textContent).toBe(`T3 Code (Nightly), screens ${screensVersion}`);
  await using tundra = await render(
    <RunningAppNote appName="Tundra" appVersion={screensVersion} screensVersion={screensVersion} />,
  );
  expect(tundra.container.textContent).toBe("Tundra");
});
