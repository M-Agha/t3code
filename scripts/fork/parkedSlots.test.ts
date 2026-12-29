// oxlint-disable effecttsgo/node-builtin-import -- The test reads source files listed by git grep.
// The composer carries upstream's four context slots and our parked one, listed by name wherever a
// draft is built, copied, counted or sent. A list without ours loses the chip in silence: upstream
// sent dictation past it in 5124, and saved a queued edit without it in 6872.
// Its limit: a list is found by the slots' names, so one that loops over kinds or types is not.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { parseSync } from "vite-plus";
import { expect, it } from "vite-plus/test";

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../../..");
const CHAT = "apps/web/src/components/chat";

const UPSTREAM_SLOT =
  /(environment|thread|terminal)Contexts$|(reviewComment)s$|(previewAnnotation)s$/i;
const OUR_SLOT = /parkedContexts?$/i;

const RECALL = "Recall brings back no parked record (FORK.md, Parked items).";
const PASTE = "A paste drops parked chips (FORK.md, Parked items).";

/** How many lists of `file#nearest named declaration` leave ours out on purpose, and why. */
const WITHOUT_OURS: Record<string, readonly [lists: number, why: string]> = {
  [`${CHAT}/ChatComposer.tsx#onSelectComposerItem`]: [
    1,
    "The @-menu adds a machine, never a park.",
  ],
  [`${CHAT}/ChatComposer.tsx#onComposerCommandKey`]: [1, RECALL],
  [`${CHAT}/chatViewSend.ts#rewindToMessage`]: [1, RECALL],
  [`${CHAT}/composerCommandKey.ts#composerCommandKeyHandler`]: [2, RECALL],
  [`${CHAT}/composerCommandKey.ts#replacePromptFromHistory`]: [1, RECALL],
  [`${CHAT}/composerPromptHistory.ts#ComposerPromptHistoryMentions`]: [1, RECALL],
  [`${CHAT}/composerPromptHistory.ts#NO_MENTIONS`]: [1, RECALL],
  [`${CHAT}/composerPromptHistory.ts#recallComposerMessage`]: [1, RECALL],
  [`${CHAT}/useComposerContextImport.ts#useComposerContextImport`]: [1, PASTE],
  [`${CHAT}/useComposerContextImport.ts#importContextRecords`]: [1, PASTE],
  [`${CHAT}/useComposerSend.ts#onSend`]: [
    1,
    "The side-chat count; a parked chip refuses a side chat on its own, just after.",
  ],
  [`${CHAT}/useComposerStash.ts#stashedRecords`]: [
    1,
    "A stash restore drops parked chips (FORK.md, Parked items).",
  ],
};

interface Node {
  readonly type: string;
  readonly start: number;
  readonly end: number;
  readonly [key: string]: unknown;
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

const nameOf = (node: Node) => {
  if (node.type === "Identifier" || node.type === "JSXIdentifier") return node.name;
  return node.type === "Literal" ? node.value : undefined;
};

const DECLARES = new Set([
  "VariableDeclarator",
  "FunctionDeclaration",
  "TSInterfaceDeclaration",
  "TSTypeAliasDeclaration",
]);
// `a || b || c` nests to the left, so the innermost pair is not yet the whole list.
const CHAINS = new Set(["LogicalExpression", "BinaryExpression"]);

/** Each smallest construct that names `environmentContexts` beside another upstream slot. */
const slotLists = (file: string, text: string) => {
  const { errors, program } = parseSync(file, text, { preserveParens: false });
  // A file that parses in part would hide its lists.
  expect(errors, `${file} does not parse`).toEqual([]);
  const hits: Array<{ slot: string; at: number; path: ReadonlyArray<Node> }> = [];
  const ours: Array<ReadonlyArray<Node>> = [];
  const visit = (value: unknown, path: ReadonlyArray<Node>): void => {
    if (Array.isArray(value)) return value.forEach((entry) => visit(entry, path));
    if (!isNode(value) || value.type === "ImportDeclaration") return;
    const name = nameOf(value);
    if (typeof name === "string") {
      const upstream = UPSTREAM_SLOT.exec(name)?.slice(1).find(Boolean)?.toLowerCase();
      if (upstream !== undefined) hits.push({ slot: upstream, at: value.start, path });
      else if (OUR_SLOT.test(name)) ours.push(path);
    }
    for (const child of Object.values(value)) visit(child, [...path, value]);
  };
  visit(program, []);

  const slotsIn = (node: Node) =>
    new Set(hits.filter(({ at }) => at >= node.start && at < node.end).map(({ slot }) => slot));
  const listOf = (path: ReadonlyArray<Node>) => {
    let depth = path.findLastIndex((node) => slotsIn(node).size > 1);
    while (CHAINS.has(path[depth]?.type ?? "") && CHAINS.has(path[depth - 1]?.type ?? "")) depth--;
    const names = path
      .slice(0, depth + 1)
      .map(({ id, type }) => (DECLARES.has(type) && isNode(id) ? nameOf(id) : undefined));
    const place = `${file}#${names.findLast((name) => typeof name === "string") ?? "(module)"}`;
    return { list: path[depth], place };
  };
  // Ours counts for its own list only: a list nested in another says nothing for the outer one.
  const withOurs = new Set(ours.map((path) => listOf(path).list));
  const lists = new Map<Node, { place: string; hasOurs: boolean }>();
  for (const { slot, path } of hits) {
    if (slot !== "environment") continue;
    const { list, place } = listOf(path);
    if (list === undefined || list.type === "Program") continue;
    lists.set(list, { place, hasOurs: withOurs.has(list) });
  }
  return [...lists.values()];
};

it("every list of the composer's context slots names the parked one", () => {
  const files = NodeChildProcess.execFileSync(
    "git",
    // -i, as a file may only have `addEnvironmentContexts`.
    ["grep", "--untracked", "-l", "-i", "environmentContexts", "--"].concat(
      ":(glob)apps/web/src/**/*.ts",
      ":(glob)apps/web/src/**/*.tsx",
      ":(exclude,glob)**/*.test.*",
      ":(exclude,glob)**/*.story.*",
    ),
    { cwd: REPO_ROOT, encoding: "utf8" },
  )
    .trim()
    .split("\n");
  const lists = files.flatMap((file) =>
    slotLists(file, NodeFS.readFileSync(NodePath.join(REPO_ROOT, file), "utf8")),
  );
  // None with ours means the slots were renamed and this scan reads nothing.
  expect(lists.filter(({ hasOurs }) => hasOurs).length).toBeGreaterThan(20);

  const without = lists.filter(({ hasOurs }) => !hasOurs).map(({ place }) => place);
  const apart = [...new Set([...without, ...Object.keys(WITHOUT_OURS)])].flatMap((place) => {
    const found = without.filter((one) => one === place).length;
    const allowed = WITHOUT_OURS[place]?.[0] ?? 0;
    return found === allowed ? [] : [`${place}: ${found} without ours, ${allowed} on purpose`];
  });
  expect(
    apart,
    "More than on purpose: a list there names the composer's context slots without " +
      "`parkedContexts`, so a parked chip is lost. Add it beside the others (`parked: " +
      "parkedContexts` in a list of records); if a chip must not travel there, count the list in " +
      "WITHOUT_OURS with why. Fewer: lower the count there, or drop the entry.",
  ).toEqual([]);
});
