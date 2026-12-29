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
const WRAPPED = "parkedQueuedEdit.ts wraps this module and adds ours; its test holds that.";

/** Lists that leave ours out on purpose, as `file#nearest named declaration`. */
const WITHOUT_OURS: Record<string, string> = {
  [`${CHAT}/ChatComposer.tsx#onSelectComposerItem`]: "The @-menu adds a machine, never a park.",
  [`${CHAT}/ChatComposer.tsx#onComposerCommandKey`]: RECALL,
  [`${CHAT}/chatViewSend.ts#rewindToMessage`]: RECALL,
  [`${CHAT}/composerCommandKey.ts#composerCommandKeyHandler`]: RECALL,
  [`${CHAT}/composerCommandKey.ts#replacePromptFromHistory`]: RECALL,
  [`${CHAT}/composerPromptHistory.ts#ComposerPromptHistoryMentions`]: RECALL,
  [`${CHAT}/composerPromptHistory.ts#NO_MENTIONS`]: RECALL,
  [`${CHAT}/composerPromptHistory.ts#recallComposerMessage`]: RECALL,
  [`${CHAT}/useComposerContextImport.ts#useComposerContextImport`]: PASTE,
  [`${CHAT}/useComposerContextImport.ts#importContextRecords`]: PASTE,
  [`${CHAT}/useComposerSend.ts#onSend`]:
    "The side-chat count; a parked chip refuses a side chat on its own, just after.",
  [`${CHAT}/useComposerStash.ts#stashedRecords`]:
    "A stash restore drops parked chips (FORK.md, Parked items).",
  ...(NodeFS.existsSync(NodePath.join(REPO_ROOT, CHAT, "parkedQueuedEdit.ts"))
    ? {
        [`${CHAT}/queuedMessageEdit.ts#HydratedQueuedEditContext`]: WRAPPED,
        [`${CHAT}/queuedMessageEdit.ts#draftContextRecords`]: WRAPPED,
        [`${CHAT}/queuedMessageEdit.ts#hydrateQueuedEditContext`]: WRAPPED,
      }
    : {}),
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
  const visit = (value: unknown, path: ReadonlyArray<Node>): void => {
    if (Array.isArray(value)) return value.forEach((entry) => visit(entry, path));
    if (!isNode(value) || value.type === "ImportDeclaration") return;
    const name = nameOf(value);
    if (typeof name === "string") {
      const upstream = UPSTREAM_SLOT.exec(name)?.slice(1).find(Boolean)?.toLowerCase();
      const slot = upstream ?? (OUR_SLOT.test(name) ? "ours" : undefined);
      if (slot !== undefined) hits.push({ slot, at: value.start, path });
    }
    for (const child of Object.values(value)) visit(child, [...path, value]);
  };
  visit(program, []);

  const slotsIn = (node: Node) =>
    new Set(hits.filter(({ at }) => at >= node.start && at < node.end).map(({ slot }) => slot));
  const lists = new Map<Node, { place: string; hasOurs: boolean }>();
  for (const { slot, path } of hits) {
    if (slot !== "environment") continue;
    let depth = path.findLastIndex((node) => {
      const slots = slotsIn(node);
      slots.delete("ours");
      return slots.size > 1;
    });
    while (CHAINS.has(path[depth]?.type ?? "") && CHAINS.has(path[depth - 1]?.type ?? "")) depth--;
    const list = path[depth];
    if (list === undefined || list.type === "Program") continue;
    const names = path
      .slice(0, depth + 1)
      .map(({ id, type }) => (DECLARES.has(type) && isNode(id) ? nameOf(id) : undefined));
    const place = `${file}#${names.findLast((name) => typeof name === "string") ?? "(module)"}`;
    lists.set(list, { place, hasOurs: slotsIn(list).has("ours") });
  }
  return [...lists.values()];
};

it("every list of the composer's context slots names the parked one", () => {
  const files = NodeChildProcess.execFileSync(
    "git",
    ["grep", "--untracked", "-l", "environmentContexts", "--"].concat(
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

  const missing = lists.filter(({ hasOurs, place }) => !hasOurs && !(place in WITHOUT_OURS));
  expect(
    [...new Set(missing.map(({ place }) => place))],
    "These list the composer's context slots without `parkedContexts`, so a parked chip is lost " +
      "there. Add it beside the others (`parked: parkedContexts` in a list of records); if a chip " +
      "must not travel there, add the place to WITHOUT_OURS with why.",
  ).toEqual([]);
});
