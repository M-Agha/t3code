// Fork (FORK.md, "Tundra on the phone"): the thread's title keeps its room beside the project's name
// and the chip a linked environment's thread has. Widths are the row's own: a phone's, a desktop's
// beside its right panel, and a desktop's.
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import appCss from "../../index.css?inline";
import { ChatHeader } from "./ChatHeader";

const LONG_TITLE = "Retry queue backoff with jitter, and a name no header has the room for".repeat(
  3,
);
const ORIGIN = "T3 Code · Studio-Mac-mini";
/** `ChatHeader` keeps this much of its row for the toggles (`pr-24`). */
const TOGGLES = 96;

const project = (title: string): EnvironmentProject => ({
  environmentId: EnvironmentId.make("environment"),
  id: ProjectId.make("project"),
  title,
  workspaceRoot: "/workspace/project",
  repositoryIdentity: null,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-03-17T19:12:28.000Z",
  updatedAt: "2026-03-17T19:12:28.000Z",
});

async function measure(input: {
  readonly room: number;
  readonly title?: string;
  readonly projectTitle?: string;
}) {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  using _style = { [Symbol.dispose]: () => style.remove() };
  await using screen = await render(
    <div className="flex" style={{ width: input.room + TOGGLES }}>
      <ChatHeader
        activeThreadEnvironmentId={EnvironmentId.make("environment")}
        activeThreadId={ThreadId.make("thread")}
        activeThreadTitle={input.title ?? LONG_TITLE}
        activeThreadLinkOrigin={ORIGIN}
        isServerThread
        activeProject={project(input.projectTitle ?? "dotfiles")}
        originTitle={null}
        originDescription={null}
        onOpenOrigin={() => {}}
        rightPanelOpen={false}
        onNewThreadInProject={() => {}}
      />
    </div>,
  );
  const title = screen.getByRole("button", { name: /^Thread actions for / }).element();
  const row = title.closest("nav")!.getBoundingClientRect();
  const label = screen.getByText(`From ${ORIGIN}`).element();
  // What is left of the chip once the elements around it have cut it.
  let [left, right] = [row.left, row.right];
  for (let node: Element = label; node.tagName !== "NAV"; node = node.parentElement!) {
    const rect = node.getBoundingClientRect();
    if (node !== label && getComputedStyle(node).overflowX === "visible") continue;
    [left, right] = [Math.max(left, rect.left), Math.min(right, rect.right)];
  }
  return {
    title: title.getBoundingClientRect(),
    chipShown: Math.max(0, right - left),
    chipFull: label.scrollWidth <= label.clientWidth,
    // The "…" is drawn only where the label itself is clipped.
    chipOverflow: [getComputedStyle(label).textOverflow, getComputedStyle(label).overflowX],
    row,
  };
}

it.each([
  ["a 360 px phone", 194, "dotfiles"],
  ["a 412 px phone", 246, "dotfiles"],
  ["a 360 px phone, under a long project name", 194, "design-system-playground"],
  ["a desktop's narrowest row beside the right panel", 200, "dotfiles"],
] as const)(
  "on %s the title keeps its room and the chip is gone",
  async (_, room, projectTitle) => {
    const { title, chipShown, row } = await measure({ room, projectTitle });
    expect(title.width).toBeGreaterThanOrEqual(100);
    expect(title.right).toBeLessThanOrEqual(row.right);
    expect(chipShown).toBe(0);
  },
);

it("beside a right panel the chip is cut short before the title is", async () => {
  const { title, chipShown, chipFull, chipOverflow, row } = await measure({ room: 340 });
  expect(title.width).toBeGreaterThanOrEqual(120);
  expect(chipFull).toBe(false);
  expect(chipOverflow).toEqual(["ellipsis", "clip"]);
  expect(chipShown).toBeGreaterThanOrEqual(64);
  expect(title.right + chipShown).toBeLessThanOrEqual(row.right + 0.5);
});

it.each([
  ["a title that fits", "Fix login"],
  ["a title that does not", LONG_TITLE],
] as const)("in a desktop's row the chip is whole beside %s", async (_, title) => {
  const { chipFull, chipShown } = await measure({ room: 600, title });
  expect(chipFull).toBe(true);
  expect(chipShown).toBeGreaterThan(150);
});
