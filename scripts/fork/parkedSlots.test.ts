// The composer names upstream's four context slots and our parked one wherever a draft is built, copied,
// counted or sent. A list without ours loses the chip in silence: upstream sent dictation past it in
// 5124, and saved a queued edit without it in 6872. Its limit: a list is found by the slots' names, so
// one that loops over kinds or types is not; `rowAt` has the limit of one written as statements.
import { expect, it } from "vite-plus/test";

import { isNode, type Node, webSources } from "./webSources.ts";

const CHAT = "apps/web/src/components/chat";

const UPSTREAM_SLOT =
  /(environment|thread|terminal)Contexts$|(reviewComment)s$|(previewAnnotation)s$/i;
const OUR_SLOT = /parkedContexts?$/i;

const RECALL = "Recall brings back no parked record (FORK.md, Parked items).";
const PASTE = "A paste drops parked chips (FORK.md, Parked items).";
const WRAPPED = "parkedQueuedEdit.ts wraps this module and adds ours; its test holds that.";

/** How many lists of `file#nearest named declaration` leave ours out on purpose, and why. */
const WITHOUT_OURS: Record<string, readonly [lists: number, why: string]> = {
  [`${CHAT}/ChatComposer.tsx#onSelectComposerItem`]: [
    1,
    "The @-menu adds a machine, never a park.",
  ],
  [`${CHAT}/ChatComposer.tsx#onPromptChange`]: [
    1,
    "It keeps each slot in turn: the threads' and environments' lines touch, ours come just after.",
  ],
  [`${CHAT}/ChatComposer.tsx#onComposerCommandKey`]: [1, RECALL],
  [`${CHAT}/chatViewSend.ts#rewindToMessage`]: [1, RECALL],
  [`${CHAT}/composerCommandKey.ts#composerCommandKeyHandler`]: [2, RECALL],
  [`${CHAT}/composerCommandKey.ts#replacePromptFromHistory`]: [1, RECALL],
  [`${CHAT}/composerPromptHistory.ts#ComposerPromptHistoryMentions`]: [1, RECALL],
  [`${CHAT}/composerPromptHistory.ts#NO_MENTIONS`]: [1, RECALL],
  [`${CHAT}/composerPromptHistory.ts#recallComposerMessage`]: [1, RECALL],
  [`${CHAT}/queuedMessageEdit.ts#HydratedQueuedEditContext`]: [1, WRAPPED],
  [`${CHAT}/queuedMessageEdit.ts#draftContextRecords`]: [2, WRAPPED],
  [`${CHAT}/queuedMessageEdit.ts#hydrateQueuedEditContext`]: [3, WRAPPED],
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
  [`${CHAT}/useQueuedRunEdit.ts#openEdit`]: [
    1,
    "Ours is in the same body, set apart from the row upstream rewrote, where it conflicts.",
  ],
};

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
const BODIES = new Set(["BlockStatement", "Program"]);

/** Each smallest construct that names `environmentContexts` beside another upstream slot. */
const slotLists = ({ file, program }: { readonly file: string; readonly program: unknown }) => {
  type Hit = { readonly slot: string; readonly at: number; readonly path: ReadonlyArray<Node> };
  const hits: Array<Hit> = [];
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

  type Span = Pick<Node, "start" | "end">;
  const hitsIn = ({ start, end }: Span) => hits.filter(({ at }) => at >= start && at < end);
  const isList = (span: Span) =>
    new Set(hitsIn(span).flatMap(({ slot }) => (slot === "ours" ? [] : [slot]))).size > 1;

  /**
   * The statements in a row around `at` that each name a slot: a list written out as statements. Its
   * limit: with a statement between them they are no row. Ours anywhere in that body then counts, and
   * at a module's top level they are not read.
   */
  const rowAt = (block: Node, at: number) => {
    const all = Array.isArray(block.body) ? block.body.filter(isNode) : [];
    const here = all.findIndex(({ end }) => at < end);
    const from = all.findLastIndex((one, index) => index < here && hitsIn(one).length === 0) + 1;
    const to = all.findIndex((one, index) => index > here && hitsIn(one).length === 0);
    const row = all.slice(from, to === -1 ? undefined : to);
    const span = { start: row[0]?.start ?? 0, end: row.at(-1)?.end ?? 0 };
    return isList(span) ? span : undefined;
  };
  const listOf = ({ at, path }: Hit) => {
    let depth = path.findLastIndex(isList);
    while (CHAINS.has(path[depth]?.type ?? "") && CHAINS.has(path[depth - 1]?.type ?? "")) depth--;
    const list = path[depth];
    if (list === undefined) return undefined;
    // A whole body is no list, so ours elsewhere in it says nothing of these statements.
    const row = BODIES.has(list.type) ? rowAt(list, at) : undefined;
    if (row === undefined && list.type === "Program") return undefined;
    const names = path
      .slice(0, depth + 1)
      .map(({ id, type }) => (DECLARES.has(type) && isNode(id) ? nameOf(id) : undefined));
    const place = `${file}#${names.findLast((name) => typeof name === "string") ?? "(module)"}`;
    return { place, start: (row ?? list).start, end: (row ?? list).end, whole: list };
  };
  const lists = new Map<string, { place: string; hasOurs: boolean }>();
  const ours = hits
    .filter(({ slot }) => slot === "ours")
    .map((hit) => ({ hit, list: listOf(hit) }));
  for (const hit of hits) {
    const list = hit.slot === "environment" ? listOf(hit) : undefined;
    if (list === undefined) continue;
    // Ours counts for its own list only: a list nested in another says nothing for the outer one.
    const hasOurs = ours.some(
      (one) => one.list?.whole === list.whole && one.hit.at >= list.start && one.hit.at < list.end,
    );
    lists.set(`${list.start}-${list.end}`, { place: list.place, hasOurs });
  }
  return [...lists.values()];
};

it("every list of the composer's context slots names the parked one", () => {
  const lists = webSources("environmentContexts").flatMap(slotLists);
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
