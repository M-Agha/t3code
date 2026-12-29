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

interface Swap {
  readonly original: string;
  readonly use: string;
  /** The names that `use` replaces, where the others stay upstream's; without it, all of them. */
  readonly names?: ReadonlyArray<string>;
  /** Who may import the original's: the module that wraps it, if one does. */
  readonly importers: ReadonlyArray<string>;
}

const SWAPS: ReadonlyArray<Swap> = [
  {
    original: "components/chat/queuedMessageEdit",
    use: "components/chat/parkedQueuedEdit",
    names: ["draftContextRecords", "hydrateQueuedEditContext", "recoverQueuedMessageEdit"],
    importers: ["components/chat/parkedQueuedEdit.ts"],
  },
  {
    original: "components/chat/ChatRightPanel",
    use: "components/chat/ForkChatRightPanel",
    importers: ["components/chat/ForkChatRightPanel.tsx"],
  },
  { original: "components/T3Wordmark", use: "components/TundraMark", importers: [] },
];

const sources = NodeFS.readdirSync(src, { recursive: true })
  .map(String)
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));

/** Each file of apps/web/src that takes one of `names`, or anything at all, from `module`. */
const importersOf = (module: string, names?: ReadonlyArray<string>) =>
  sources.filter((file) =>
    [
      ...NodeFS.readFileSync(NodePath.join(src, file), "utf8").matchAll(
        /\b(?:import|export)\b([^;"]*?)(?:\bfrom\s*|\()"([^"]+)"/g,
      ),
    ].some(([, clause = "", path = ""]) => {
      const target = path.startsWith("~/")
        ? path.slice(2)
        : path.startsWith(".")
          ? NodePath.join(NodePath.dirname(file), path)
          : null;
      if (target?.replace(/\.tsx?$/, "") !== module) return false;
      const taken = clause.includes("{") ? clause.split(/\W+/) : null;
      return names === undefined || taken === null || names.some((name) => taken.includes(name));
    }),
  );

it.each(SWAPS)("$original is imported only where $use is not wanted", (swap) => {
  // The scan sees imports at all: the fork's module has some.
  expect(importersOf(swap.use, swap.names)).not.toEqual([]);
  expect(importersOf(swap.original, swap.names)).toEqual(swap.importers);
});

it("the app's mark is Tundra's, not the T3 mark upstream draws", () => {
  expect(renderToStaticMarkup(<TundraMark />)).not.toBe(renderToStaticMarkup(<T3Wordmark />));
});
