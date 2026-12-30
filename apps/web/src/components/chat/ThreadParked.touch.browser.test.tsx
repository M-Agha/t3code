// oxlint-disable t3code/no-mock-soup-in-tests -- a fork test from before upstream banned mocks in new tests (6068); upstream grandfathers its own the same way (legacy-mock-soup-allowlist.json).
// Fork (Parked): the row's layout on a touch screen, with the app's stylesheet (ThreadParked.browser.
// test.tsx renders unstyled, so its hover-revealed actions stay clickable there).
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadDecisionsSnapshot, ThreadParkedItem } from "@t3tools/contracts/threadDecisions";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({ snapshot: null as ThreadDecisionsSnapshot | null }));
vi.mock(import("../../state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuery: (() => ({ data: state.snapshot, error: null })) as never,
}));
vi.mock(import("@effect/atom-react"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomValue: (() => true) as never,
}));
// The thread's shell, which the stubbed atoms above would read as `true`; none has loaded.
vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useThreadShell: (() => null) as never,
}));
vi.mock(import("../ChatMarkdown"), () => ({
  default: ((props: { readonly text: string }) => <p>{props.text}</p>) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: (() => async () => ({ _tag: "Success" })) as never,
}));

import "~/index.css";

import { act, render } from "../../../test/render";
import { expectOwnTarget } from "../../../test/rowActions";
import { ThreadParkedPanel } from "./ThreadParked";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };
const actions = {
  canOperate: true,
  insert: () => true,
  sendDraft: async () => true,
  focusLine: () => {},
  removeLine: () => {},
  replaceLine: () => false,
  draftTarget: threadRef,
  answeringPendingInput: false,
  editingQueuedRun: false,
  inDraft: {},
  parked: { inDraft: [], attach: () => true },
  reopen: { isPending: () => false, start: () => {} },
  dismiss: { isPending: () => false, start: () => {} },
  questionsHeld: false,
};

const item = (id: number, text: string): ThreadParkedItem => ({
  id,
  kind: "agent",
  text,
  state: "open",
  parkedBy: "user",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  resolvedAt: null,
});
const snapshotOf = (parked: ReadonlyArray<ThreadParkedItem>): ThreadDecisionsSnapshot => ({
  threadId: threadRef.threadId,
  questions: [],
  decidedWithoutAsking: [],
  openCount: 0,
  parked,
  parkedOpenCount: parked.length,
  artifacts: [],
  artifactCount: 0,
  hiddenArtifacts: [],
  hiddenArtifactCount: 0,
  lastTypedMessageRead: null,
  readBackCount: 0,
  readBack: null,
  pinned: [],
  unreadLines: [],
});
const panel = () => <ThreadParkedPanel threadRef={threadRef} actions={actions} />;

// On a touch screen the actions always show (Sol round 1, S7): beside the row's time, never over it.
it("keeps a touch screen's always-shown actions off the row's time", async () => {
  state.snapshot = snapshotOf([item(1, "a short one"), item(2, "the next")]);
  const session = cdp();
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  try {
    // Proves the emulation reaches CSS's pointer media query, which the strip's classes read.
    expect(window.matchMedia("(pointer: coarse)").matches).toBe(true);
    await using screen = await render(panel());
    const row = screen.container.querySelector<HTMLElement>('[data-thread-parked="1"]')!;
    const time = row.querySelector<HTMLElement>("span.tabular-nums")!;
    const menu = screen.getByRole("button", { name: "Actions for: a short one" }).element();
    const strip = menu.parentElement!;
    expect(getComputedStyle(strip).opacity).toBe("1");
    expect(time.textContent).not.toBe("");
    const stripBox = strip.getBoundingClientRect();
    const timeBox = time.getBoundingClientRect();
    // No overlap: either beside it or wholly above or below.
    const overlaps =
      timeBox.left < stripBox.right &&
      stripBox.left < timeBox.right &&
      timeBox.top < stripBox.bottom &&
      stripBox.top < timeBox.bottom;
    expect(overlaps, JSON.stringify({ timeBox, stripBox })).toBe(false);
    // Add to draft stood 22 px beside it, so a tap on its middle hit the "…": now the menu's first item.
    expect(
      [...strip.querySelectorAll("button")].filter((button) => button.checkVisibility()),
    ).toEqual([menu]);
    expectOwnTarget(menu);
    await userEvent.click(menu);
    const items = page.getByRole("menuitem");
    await expect.element(items.first()).toHaveTextContent("Add to draft");
  } finally {
    await session.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  }
});

it("on a touch screen a finished item's focus goes to the next row's one button", async () => {
  state.snapshot = snapshotOf([item(1, "a short one"), item(2, "the next")]);
  const session = cdp();
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  try {
    await using screen = await render(panel());
    await userEvent.click(screen.getByRole("button", { name: "Actions for: a short one" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Mark done" }));
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    state.snapshot = snapshotOf([item(2, "the next")]);
    await act(() => screen.rerender(panel()));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Actions for: the next");
  } finally {
    await session.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  }
});
