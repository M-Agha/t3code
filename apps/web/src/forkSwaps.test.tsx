// Fork: upstream modules that a fork module stands in for. Upstream's next importer of one type-checks
// and merges clean, and then lacks the fork's behaviour, so the original may be imported only here
// and by the modules named beside it.
// oxlint-disable effecttsgo/node-builtin-import -- reads real source files on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { T3Wordmark } from "./components/T3Wordmark";
import { TundraMark } from "./components/TundraMark";

const src = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));

const SWAPS = [
  { original: "components/T3Wordmark", use: "components/TundraMark", importers: [] },
] as const satisfies ReadonlyArray<{
  readonly original: string;
  readonly use: string;
  readonly importers: ReadonlyArray<string>;
}>;

const sources = NodeFS.readdirSync(src, { recursive: true })
  .map(String)
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));

/** Each file of apps/web/src that imports `module`, by any path. */
const importersOf = (module: string) =>
  sources.filter((file) =>
    [
      ...NodeFS.readFileSync(NodePath.join(src, file), "utf8").matchAll(
        /(?:\bfrom|\bimport\(?)\s*"([^"]+)"/g,
      ),
    ].some(([, path = ""]) => {
      const target = path.startsWith("~/")
        ? path.slice(2)
        : path.startsWith(".")
          ? NodePath.join(NodePath.dirname(file), path)
          : null;
      return target?.replace(/\.tsx?$/, "") === module;
    }),
  );

it.each(SWAPS)("$original is imported only where $use is not wanted", (swap) => {
  // The scan sees imports at all: the fork's module has some.
  expect(importersOf(swap.use)).not.toEqual([]);
  expect(importersOf(swap.original)).toEqual(swap.importers);
});

it("the app's mark is Tundra's, not the T3 mark upstream draws", () => {
  expect(renderToStaticMarkup(<TundraMark />)).not.toBe(renderToStaticMarkup(<T3Wordmark />));
});
