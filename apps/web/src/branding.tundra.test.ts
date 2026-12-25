// Fork (Tundra branding). FORK.md, "Tundra branding".
import { assert, it } from "vite-plus/test";

import indexHtml from "../index.html?raw";
import manifest from "../public/manifest.webmanifest?raw";
import { formatAppDisplayName, resolveWebAppStageLabel, WEB_APP_BASE_NAME } from "./branding.logic";
import { APP_BASE_NAME } from "./branding";

// What vite.config.ts's bootstrapTitlePlugin stamps into a build's title, and branding.ts's name
// outside the desktop app, from the same two parts. The plugin's own call is not run here: a unit
// test cannot load vite.config.ts without the repo's env and every build plugin.
const webName = (development: boolean) =>
  formatAppDisplayName({
    baseName: WEB_APP_BASE_NAME,
    stageLabel: resolveWebAppStageLabel({ hostedAppChannel: "", development }),
  });

it("names the web app plain Tundra outside the desktop app, and Tundra (Dev) in development", () => {
  assert.equal(APP_BASE_NAME, "Tundra");
  assert.equal(webName(false), "Tundra");
  assert.equal(webName(true), "Tundra (Dev)");
  assert.deepInclude(JSON.parse(manifest), { name: "Tundra", short_name: "Tundra" });
  assert.include(indexHtml, "<title>Tundra</title>");
});

// Fork (Tundra on the phone), item 7.
it("offers launchers a maskable icon and Safari the Home Screen app tags", () => {
  assert.deepInclude(JSON.parse(manifest).icons, {
    src: "/icon-maskable-512x512.png",
    sizes: "512x512",
    type: "image/png",
    purpose: "maskable",
  });
  for (const tag of [
    '<meta name="apple-mobile-web-app-capable" content="yes" />',
    '<meta name="apple-mobile-web-app-title" content="Tundra" />',
    '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
  ]) {
    assert.include(indexHtml, tag);
  }
});
