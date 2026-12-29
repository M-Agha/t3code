// Since 6145 a chat and its panels can draw in a window of their own, where the global `document` and
// its `Element` are another page's: the fork's focus moves read them, and did nothing there.
// Its limit: a local variable named `document` counts as the global one, so give it another name.
import { expect, it } from "vite-plus/test";

import { git, isNode, webFiles, webSources } from "./webSources.ts";

const NAMES_FORK = "fork \\(|fork\\.md|the fork's";
const MAIN_WINDOW = new Set<unknown>(["window", "globalThis", "self"]);
const DOM_CLASS = /(?:Element|Node|Event|Document|Fragment|ShadowRoot|Window)$/;

/** Files that only ever run in the app's main window, each with why. */
const RUNS_THERE: Record<string, string> = {
  "apps/web/src/components/ui/swipe-sheet.tsx": "A phone's sheet; no window of its own there.",
  "apps/web/src/components/workflows/WorkflowNotificationCoordinator.tsx":
    "Mounted once, by the app.",
  "apps/web/src/pushAlerts/phoneAlerts.logic.ts": "A phone's browser; no window of its own there.",
  "apps/web/src/pushAlerts/phoneAlerts.ts": "Started once, by the app.",
};

// Upstream's own files name the fork further down, where it changed them.
const forkFiles = webSources(NAMES_FORK).filter(({ program, text }) =>
  new RegExp(NAMES_FORK, "i").test(text.slice(0, program.body[0]?.start)),
);

/** The name `node` reads from the main window, bare or as `window.<name>`. */
const globalName = (node: unknown) => {
  if (!isNode(node)) return undefined;
  if (node.type === "Identifier") return node.name;
  if (node.type !== "MemberExpression" || !isNode(node.object) || !isNode(node.property)) return;
  return MAIN_WINDOW.has(node.object.name) ? node.property.name : undefined;
};

/** Where each read of the main window's page starts. */
const mainWindowReads = (program: unknown) => {
  const found: Array<number> = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!isNode(value)) return;
    const isClass = value.type === "BinaryExpression" && value.operator === "instanceof";
    const name = isClass ? globalName(value.right) : globalName(value);
    if (isClass ? DOM_CLASS.test(String(name)) : name === "document") found.push(value.start);
    for (const [key, child] of Object.entries(value)) {
      // `view.document` and `{ document: … }` name a member, not the global.
      const isMember = (key === "property" || key === "key") && value.computed !== true;
      if (!isMember) visit(child);
    }
  };
  visit(program);
  return found;
};

it("the fork's web files read the document of the window they are drawn in", () => {
  // Fewer means the opening comment is written another way now, and this scan skips files.
  expect(forkFiles.length).toBeGreaterThan(30);

  const reads = forkFiles.flatMap(({ file, program, text }) =>
    mainWindowReads(program).map((at) => {
      const line = text.slice(0, at).split("\n").length;
      return { file, where: `${file}:${line}: ${text.split("\n")[line - 1]?.trim()}` };
    }),
  );
  expect(
    reads.flatMap(({ file, where }) => (file in RUNS_THERE ? [] : [where])),
    "These read the main window's page, though a chat or panel can be drawn in another window. Take " +
      "`document` from the element's `ownerDocument` or from the view it is drawn in, as " +
      "ThreadParked.tsx does. A file that only runs in the main window goes in RUNS_THERE with why.",
  ).toEqual([]);
  const unused = Object.keys(RUNS_THERE).filter((path) => !reads.some(({ file }) => file === path));
  expect(unused, "These read no page any more: drop them from RUNS_THERE.").toEqual([]);
});

// Only upstream's tag tells which files are the fork's, and GitHub's shallow checkout has none.
const [upstream] = git("tag", "--merged", "HEAD", "--sort=-v:refname", "--list", "v*-nightly.*");
it.skipIf(upstream === undefined)(
  "every web file the fork added opens with a comment that says so",
  () => {
    const theirs = new Set(git("ls-tree", "-r", "--name-only", `${upstream}`, "apps/web/src/"));
    const named = new Set(forkFiles.map(({ file }) => file));
    expect(
      webFiles("").filter((file) => !theirs.has(file) && !named.has(file)),
      'Open each with a comment that names its section of FORK.md, as `// Fork-only: FORK.md, "…".`, ' +
        "above the imports: the test before this one finds the fork's files by it.",
    ).toEqual([]);
  },
);
