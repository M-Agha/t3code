// oxlint-disable effecttsgo/node-builtin-import -- a plain Node script, as the rest of scripts/fork.
// Fork: the build scripts/fork/measure.ts measures. The app's own, but for two modules: main.tsx starts
// from the tests' fake server (apps/web/test/measuredPage.ts), and the connection goes to it.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { defineConfig, mergeConfig } from "vite-plus";

import web from "../../apps/web/vite.config.ts";

const root = NodePath.resolve(import.meta.dirname, "../../apps/web");
const page = NodeURL.fileURLToPath(new URL("../../apps/web/test/measuredPage.ts", import.meta.url));
const driver = NodePath.resolve(root, "../../packages/client-runtime/src/connection/driver.ts");
const DRIVER = "\0measured-driver";
const TEST = "\0measured-test";

const plugin = {
  name: "measured-page",
  enforce: "pre" as const,
  async resolveId(id: string, from: string | undefined) {
    // forkEnvironment.ts names it; nothing the page does calls it.
    if (id === "vite-plus/test") return TEST;
    if (from === DRIVER) return undefined;
    if (
      /\/driver(\.ts)?$/.test(id) &&
      from &&
      NodePath.resolve(from, "..", id).startsWith(driver.slice(0, -3))
    )
      return DRIVER;
    if (/^\.\/main(\.tsx)?$/.test(id) && from !== page) return page;
  },
  // A mark each time the chat is drawn anew, for measure.ts to count.
  transform(code: string, id: string) {
    if (!id.endsWith("/src/components/ChatView.tsx")) return;
    const start = /export default function ChatView\([^)]*\) \{/;
    if (!start.test(code)) throw new Error("ChatView.tsx starts another way: count it anew.");
    return {
      code: code.replace(start, (found) => `${found} performance.mark("ChatView renders");`),
      map: null,
    };
  },
  load(id: string) {
    if (id === TEST) return "export const vi = {};";
    if (id === DRIVER)
      return `
        import * as Layer from "effect/Layer";
        import { fakeDriver } from "${NodePath.join(root, "test/fakeEnvironment.ts")}";
        import { ConnectionDriver } from "${driver}";
        export * from "${driver}";
        export const layer = Layer.succeed(ConnectionDriver, fakeDriver);`;
  },
};

export default defineConfig(async (env) =>
  mergeConfig(await (typeof web === "function" ? web(env) : web), {
    root,
    plugins: [plugin],
    build: { outDir: process.env.MEASURE_OUT, emptyOutDir: false, sourcemap: false },
  }),
);
