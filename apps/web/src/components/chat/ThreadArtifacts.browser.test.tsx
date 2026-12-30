// oxlint-disable t3code/no-mock-soup-in-tests -- a fork test from before upstream banned mocks in new tests (6068); upstream grandfathers its own the same way (legacy-mock-soup-allowlist.json).
import "~/index.css";

import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadArtifact, ThreadDecisionsSnapshot } from "@t3tools/contracts/threadDecisions";
import * as Cause from "effect/Cause";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

const state = vi.hoisted(() => ({
  snapshot: null as ThreadDecisionsSnapshot | null,
  // Link; Unlink and Hide have their own, so a test tells which one ran.
  command: vi.fn(),
  unlink: vi.fn(),
  unlinkCommand: null as unknown,
  hide: vi.fn(),
  hideCommand: null as unknown,
  // Opens a link where the setting says, in the app or outside it.
  openLink: vi.fn(async (_url: string) => {}),
}));
vi.mock(import("../../state/query"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentQuery: (() => ({ data: state.snapshot, error: null })) as never,
}));
vi.mock(import("@effect/atom-react"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomValue: (() => true) as never,
}));
vi.mock(import("../../browser/useOpenLink"), () => ({ useOpenLink: () => state.openLink }));
vi.mock(import("../../state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: ((command: unknown) =>
    command === state.unlinkCommand
      ? state.unlink
      : command === state.hideCommand
        ? state.hide
        : state.command) as never,
}));

import { readLocalApi } from "~/localApi";
import { serverEnvironment } from "~/state/server";
import { act, render, type Screen } from "../../../test/render";
import { expectOwnTarget } from "../../../test/rowActions";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { ThreadArtifactsPanel } from "./ThreadArtifacts";

state.unlinkCommand = serverEnvironment.unlinkThreadArtifact;
state.hideCommand = serverEnvironment.setThreadArtifactHidden;

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const artifact = (id: string, fields: Partial<ThreadArtifact> = {}): ThreadArtifact => ({
  id,
  url: `https://claude.ai/artifact/${id}`,
  title: null,
  description: null,
  mentionedOnly: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
  linkedByUser: false,
  type: null,
  notFoundAt: null,
  ...fields,
});

const setup = (
  artifacts: ReadonlyArray<ThreadArtifact>,
  hiddenArtifacts: ReadonlyArray<ThreadArtifact> = [],
) => {
  state.snapshot = {
    threadId: threadRef.threadId,
    questions: [],
    decidedWithoutAsking: [],
    openCount: 0,
    parked: [],
    parkedOpenCount: 0,
    artifacts,
    artifactCount: artifacts.length,
    hiddenArtifacts,
    hiddenArtifactCount: hiddenArtifacts.length,
    lastTypedMessageRead: null,
    readBackCount: 0,
    readBack: null,
    pinned: [],
    unreadLines: [],
  };
  state.command.mockReset().mockResolvedValue({ _tag: "Success" });
  state.unlink.mockReset().mockResolvedValue({ _tag: "Success" });
  state.hide.mockReset().mockResolvedValue({ _tag: "Success" });
};

// The app's root mounts the shared tooltip the row's buttons use.
const panel = () => (
  <SharedTooltipProvider>
    <ThreadArtifactsPanel threadRef={threadRef} />
  </SharedTooltipProvider>
);

// A row's actions are always in the DOM and focusable; hover or keyboard focus shows them.
const actionsOpacity = (button: { element: () => Element }) =>
  getComputedStyle(button.element().parentElement!).opacity;

const BOARD = artifact("Board1", {
  title: "Tracker redesign",
  description: "Four directions",
  type: { kind: "typed", url: "https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd", name: "Design" },
});
const REVIEW = artifact("Q3shipReview", {
  title: "Q3 shipping review",
  mentionedOnly: true,
  linkedByUser: true,
});
const CANVAS = artifact("Canvas1", { title: "Spending canvas", mentionedOnly: true });
const GONE = artifact("Gone1", {
  title: "Type test: Whiteboard",
  type: {
    kind: "typed",
    url: "https://claude.ai/artifact/PLsEyfjXbDUM1iasW7rjLR",
    name: "Whiteboard",
  },
  notFoundAt: "2026-01-02T00:00:00.000Z",
});

it("lists published, linked and not found artifacts with their types and counts", async () => {
  setup([REVIEW, BOARD, GONE, CANVAS]);
  await using screen = await render(panel());
  const groups = ["Published here", "Linked", "Not found"].map((name) =>
    screen.getByRole("region", { name: new RegExp(`^${name}`) }),
  );
  await expect.element(groups[0]!.getByRole("img", { name: "Design" })).toBeVisible();
  await expect.element(groups[0]!.getByText("Design · Four directions")).toBeVisible();
  await expect.element(groups[1]!.getByText("Type unknown · linked by you")).toBeVisible();
  await expect.element(groups[1]!.getByText("Type unknown · mentioned in a reply")).toBeVisible();
  await expect
    .element(groups[2]!.getByRole("img", { name: "Whiteboard, not found" }))
    .toBeVisible();
  await expect
    .element(
      groups[2]!.getByText(
        "Whiteboard · the last read reported it not found: deleted, or not shared with you",
      ),
    )
    .toBeVisible();
  await expect.element(screen.getByText("1 published · 2 linked · 1 not found")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: /Tracker redesign/ }))
    .toHaveAttribute("href", "https://claude.ai/artifact/Board1");
});

it("offers Unlink only on an artifact the user linked, from hover or the keyboard", async () => {
  setup([REVIEW, BOARD]);
  await using screen = await render(panel());
  const actions = screen.getByRole("button", { name: "Actions for Tracker redesign" });
  expect(actionsOpacity(actions)).toBe("0");
  await userEvent.hover(screen.getByRole("link", { name: /Tracker redesign/ }));
  await expect.poll(() => actionsOpacity(actions)).toBe("1");
  await actions.click();
  await expect.element(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Unlink from thread" }).query()).toBeNull();
  await userEvent.keyboard("{Escape}");

  // The row's actions show for keyboard focus too: Open in browser, Copy link, then "…".
  const review = screen.getByRole("link", { name: /Q3 shipping review/ });
  await act(() => (review.element() as HTMLElement).focus());
  await userEvent.tab();
  await expect
    .element(screen.getByRole("button", { name: "Open in browser: Q3 shipping review" }))
    .toHaveFocus();
  await userEvent.tab();
  await userEvent.tab();
  // Shown by focus alone: "…" has no tooltip, and a shared tooltip never marks its trigger open.
  const more = screen.getByRole("button", { name: "Actions for Q3 shipping review" });
  await expect.element(more).toHaveFocus();
  await expect.poll(() => actionsOpacity(more)).toBe("1");
  await userEvent.keyboard("{Enter}");
  await page.getByRole("menuitem", { name: "Unlink from thread" }).click();
  expect(state.unlink).toHaveBeenCalledWith({
    environmentId: threadRef.environmentId,
    input: { threadId: threadRef.threadId, id: "Q3shipReview" },
  });
  expect(state.command).not.toHaveBeenCalled();
});

it("names a row's Open in browser and Copy link in the shared tooltip", async () => {
  setup([BOARD]);
  await using screen = await render(panel());
  await userEvent.hover(screen.getByRole("link", { name: /Tracker redesign/ }));
  await userEvent.hover(screen.getByRole("button", { name: "Open in browser: Tracker redesign" }));
  await expect.element(page.getByText("Open in browser", { exact: true })).toBeVisible();
  await userEvent.hover(screen.getByRole("button", { name: "Copy link: Tracker redesign" }));
  await expect.element(page.getByText("Copy link", { exact: true })).toBeVisible();
});

// The next snapshot, as the server sends it once a row is unlinked, hidden or shown again.
const land = async (
  screen: Screen,
  artifacts: ReadonlyArray<ThreadArtifact>,
  hiddenArtifacts: ReadonlyArray<ThreadArtifact> = [],
) => {
  state.snapshot = {
    ...state.snapshot!,
    artifacts,
    artifactCount: artifacts.length,
    hiddenArtifacts,
    hiddenArtifactCount: hiddenArtifacts.length,
  };
  await act(() => screen.rerender(panel()));
};

it("moves focus to the next row once the snapshot drops the unlinked one, else to Link", async () => {
  const mine = artifact("Mine1", { title: "Mine", mentionedOnly: true, linkedByUser: true });
  setup([BOARD, REVIEW, mine, CANVAS]);
  await using screen = await render(panel());
  await userEvent.hover(screen.getByRole("link", { name: /Q3 shipping review/ }));
  await screen.getByRole("button", { name: "Actions for Q3 shipping review" }).click();
  await page.getByRole("menuitem", { name: "Unlink from thread" }).click();
  await vi.waitFor(() => expect(state.unlink).toHaveBeenCalledOnce());
  await land(screen, [BOARD, mine, CANVAS]);
  await expect.element(screen.getByRole("link", { name: /^Mine/ })).toHaveFocus();

  await land(screen, [mine]);
  await userEvent.hover(screen.getByRole("link", { name: /^Mine/ }));
  await screen.getByRole("button", { name: "Actions for Mine" }).click();
  await page.getByRole("menuitem", { name: "Unlink from thread" }).click();
  await land(screen, []);
  await expect.element(screen.getByRole("button", { name: "Link artifact" })).toHaveFocus();
});

it("links an artifact from the empty state, its link read before it is sent", async () => {
  setup([]);
  await using screen = await render(panel());
  await expect.element(screen.getByText("No artifacts")).toBeVisible();
  await screen.getByRole("button", { name: "Link artifact" }).click();
  const url = page.getByRole("textbox", { name: "Link" });
  await expect.element(url).toHaveFocus();
  await url.fill("https://example.com/artifact/x");
  await expect.element(page.getByText(/^Use a claude\.ai artifact link/)).toBeVisible();
  await expect
    .element(page.getByRole("dialog").getByRole("button", { name: "Link", exact: true }))
    .toBeDisabled();

  await url.fill("https://claude.ai/artifact/Q3shipReview?tab=1#top");
  await expect
    .element(
      page.getByText(
        /claude\.ai artifact Q3shipReview · type unknown until this thread publishes it/,
      ),
    )
    .toBeVisible();
  await page.getByRole("textbox", { name: /Title/ }).fill("Q3 shipping review");
  await page.getByRole("dialog").getByRole("button", { name: "Link", exact: true }).click();
  expect(state.command).toHaveBeenCalledWith({
    environmentId: threadRef.environmentId,
    input: {
      threadId: threadRef.threadId,
      url: "https://claude.ai/artifact/Q3shipReview",
      title: "Q3 shipping review",
    },
  });
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("shows the server's refusal in the dialog and returns focus to Link once closed", async () => {
  setup([BOARD]);
  await using screen = await render(panel());
  const trigger = screen.getByRole("button", { name: "Link", exact: true });
  await trigger.click();
  state.command.mockResolvedValue({
    _tag: "Failure",
    cause: Cause.fail(new Error("This thread was not found.")),
  });
  await page.getByRole("textbox", { name: "Link" }).fill("https://claude.ai/artifact/Q3shipReview");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("This thread was not found.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(trigger).toHaveFocus();
});

it("names a page, a markdown page and a type no thread has named, and counts only groups with rows", async () => {
  setup([
    artifact("Plan1", { title: "Plan", type: { kind: "page", format: "html" } }),
    artifact("Notes1", { title: "Notes", type: { kind: "page", format: "markdown" } }),
    artifact("Odd1", {
      title: "Odd",
      type: { kind: "typed", url: "https://claude.ai/artifact/OddType1", name: null },
    }),
  ]);
  await using screen = await render(panel());
  await expect.element(screen.getByRole("img", { name: "Page", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("img", { name: "Markdown page" })).toBeVisible();
  await expect.element(screen.getByRole("img", { name: "Typed artifact" })).toBeVisible();
  await expect.element(screen.getByText("3 published", { exact: true })).toBeVisible();
});

const menuOf = async (screen: Screen, title: string) => {
  await userEvent.hover(screen.getByRole("link", { name: new RegExp(`^${title}`) }));
  await screen.getByRole("button", { name: `Actions for ${title}` }).click();
};

// On a touch screen the menu is the only way to the last two.
it("does what each item of the menu says: Open, Open in browser and Copy link", async () => {
  setup([BOARD]);
  state.openLink.mockClear();
  using external = vi.spyOn(readLocalApi()!.shell, "openExternal").mockResolvedValue(undefined);
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await using screen = await render(panel());
  const calls = async (name: string) => {
    await menuOf(screen, "Tracker redesign");
    await page.getByRole("menuitem", { name, exact: true }).click();
    await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    const urls = [state.openLink, external, write].map((one) => one.mock.calls.map(([url]) => url));
    for (const one of [state.openLink, external, write]) one.mockClear();
    return urls;
  };
  expect(await calls("Open"), "where the setting says").toEqual([[BOARD.url], [], []]);
  expect(await calls("Open in browser"), "outside the app").toEqual([[], [BOARD.url], []]);
  expect(await calls("Copy link"), "to the clipboard").toEqual([[], [], [BOARD.url]]);
});

it("offers Hide from thread on a published or mentioned row, and Unlink alone on the user's", async () => {
  setup([BOARD, CANVAS, REVIEW]);
  await using screen = await render(panel());
  await menuOf(screen, "Spending canvas");
  await expect.element(page.getByRole("menuitem", { name: "Hide from thread" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await menuOf(screen, "Q3 shipping review");
  await expect.element(page.getByRole("menuitem", { name: "Unlink from thread" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Hide from thread" }).query()).toBeNull();
  await userEvent.keyboard("{Escape}");

  await menuOf(screen, "Tracker redesign");
  await page.getByRole("menuitem", { name: "Hide from thread" }).click();
  expect(state.hide).toHaveBeenCalledWith({
    environmentId: threadRef.environmentId,
    input: { threadId: threadRef.threadId, id: "Board1", hidden: true },
  });
  // The next row takes focus once the snapshot lists the row as hidden.
  await land(screen, [CANVAS, REVIEW], [BOARD]);
  await expect.element(screen.getByRole("link", { name: /^Spending canvas/ })).toHaveFocus();
});

it("lists hidden rows in a collapsed group, counted apart, that offers Unhide", async () => {
  setup([BOARD], [CANVAS]);
  await using screen = await render(panel());
  // The footer and the groups count only what the list shows.
  await expect.element(screen.getByText("1 published", { exact: true })).toBeVisible();
  const toggle = screen.getByRole("button", { name: "Hidden 1" });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("link", { name: /^Spending canvas/ }).query()).toBeNull();

  await toggle.click();
  await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
  // The row's link carries the muted colour, which the title inherits.
  await expect
    .element(screen.getByRole("link", { name: /^Spending canvas/ }))
    .toHaveClass("text-muted-foreground");
  await menuOf(screen, "Spending canvas");
  await expect.element(page.getByRole("menuitem", { name: "Open" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Hide from thread" }).query()).toBeNull();
  await page.getByRole("menuitem", { name: "Unhide" }).click();
  expect(state.hide).toHaveBeenCalledWith({
    environmentId: threadRef.environmentId,
    input: { threadId: threadRef.threadId, id: "Canvas1", hidden: false },
  });

  // None hidden: no group; focus follows the row to where it lists now.
  await land(screen, [BOARD, CANVAS]);
  expect(screen.getByRole("button", { name: /^Hidden/ }).query()).toBeNull();
  await expect.element(screen.getByRole("link", { name: /^Spending canvas/ })).toHaveFocus();
  await expect.element(screen.getByText("1 published · 1 linked")).toBeVisible();
});

it("shows the list, not the empty state, when every artifact is hidden", async () => {
  setup([], [BOARD]);
  await using screen = await render(panel());
  await expect.element(screen.getByRole("button", { name: "Hidden 1" })).toBeVisible();
  expect(screen.getByText("No artifacts").query()).toBeNull();
});

it("notes rows past the snapshot's limit under the list, and hidden ones inside the Hidden group", async () => {
  setup([BOARD], [CANVAS]);
  state.snapshot = { ...state.snapshot!, artifactCount: 51, hiddenArtifactCount: 60 };
  await using screen = await render(panel());
  const older = screen.getByText("Older artifacts are not shown.");
  const toggle = screen.getByRole("button", { name: "Hidden 60" });
  await expect.element(older).toBeVisible();
  // Above the Hidden group: it belongs to the list shown.
  expect(
    older.element().compareDocumentPosition(toggle.element()) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByText("Older hidden artifacts are not shown.").query()).toBeNull();
  await toggle.click();
  const region = screen.getByRole("region", { name: /^Hidden/ });
  await expect.element(region.getByText("Older hidden artifacts are not shown.")).toBeVisible();
});

// As Parked's row does: the actions always show there, so a strip over the row would hide its time.
it("keeps a touch screen's always-shown actions plain, and off the row's time", async () => {
  const html = { type: { kind: "page", format: "html" } } as const;
  setup([artifact("plan", { title: "Plan", ...html }), artifact("next", html)]);
  await using screen = await render(panel());
  const shown = () =>
    [...strip.querySelectorAll("button")]
      .filter((button) => button.checkVisibility())
      .map((button) => button.getAttribute("aria-label"));
  const strip = screen.getByRole("button", { name: "Actions for Plan" }).element().parentElement!;
  const link = screen.getByRole("link", { name: /Plan/ }).element();
  // With a mouse it lies over the row, which keeps its whole width.
  expect(link.getBoundingClientRect().right).toBeGreaterThan(strip.getBoundingClientRect().left);
  expect(shown()).toEqual(["Open in browser: Plan", "Copy link: Plan", "Actions for Plan"]);
  const session = cdp();
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  try {
    // Proves the emulation reaches CSS's pointer media query, which the strip's classes read.
    expect(window.matchMedia("(pointer: coarse)").matches).toBe(true);
    expect(getComputedStyle(strip).opacity).toBe("1");
    expect(getComputedStyle(strip).maskImage, "it would fade the first action").toBe("none");
    const fills = [strip, ...strip.querySelectorAll("span")]
      .filter((element) => element.checkVisibility())
      .map((element) => getComputedStyle(element).backgroundColor);
    expect([...new Set(fills)]).toEqual(["rgba(0, 0, 0, 0)"]);
    const time = strip.closest("li")!.querySelector<HTMLElement>("span.tabular-nums")!;
    expect(time.textContent).not.toBe("");
    const [timeBox, stripBox] = [time, strip].map((one) => one.getBoundingClientRect());
    // On the time's line and close beside it; padding there would take taps meant for the row.
    expect(stripBox!.left - timeBox!.right).toBeGreaterThanOrEqual(8);
    expect(stripBox!.left - timeBox!.right).toBeLessThanOrEqual(12);
    const middle = (timeBox!.top + timeBox!.bottom) / 2;
    expect(Math.abs((stripBox!.top + stripBox!.bottom) / 2 - middle)).toBeLessThanOrEqual(3);
    expect(getComputedStyle(strip).paddingLeft).toBe("0px");
    // Three stood 22 px apart, so a tap on one's middle hit the next: the "…" alone, which has them all.
    expect(shown()).toEqual(["Actions for Plan"]);
    const more = screen.getByRole("button", { name: "Actions for Plan" });
    expectOwnTarget(more.element());
    await more.click();
    await expect.element(page.getByRole("menuitem", { name: "Hide from thread" })).toBeVisible();
    expect(
      page
        .getByRole("menuitem")
        .elements()
        .map((item) => item.textContent),
    ).toEqual(["Open", "Open in browser", "Copy link", "Hide from thread"]);
  } finally {
    await session.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  }
});
