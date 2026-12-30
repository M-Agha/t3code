// oxlint-disable t3code/no-mock-soup-in-tests -- a fork test from before upstream banned mocks in new tests (6068); upstream grandfathers its own the same way (legacy-mock-soup-allowlist.json).
// Fork (Mark unread from here). FORK.md, "Mark unread from here".
import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { LegendListRef } from "@legendapp/list/react";
import { createRef, type ComponentProps } from "react";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, fakeTimers, render, type Screen } from "../../../test/render";
import { takeUses } from "~/forkUse";
import { applyThemePalette } from "~/themePalette";
import { useUiStateStore } from "../../uiStateStore";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { MessagesTimeline } from "./MessagesTimeline";
import { CHAT_TIMELINE_ANCHOR_OFFSET, rememberTimelinePosition } from "./timelineScrollAnchoring";
import type { TimelineViewport } from "./timelineViewport";
import type { UnreadMarker } from "./unreadFromHere.logic";
import { NewMessagesDivider } from "./UnreadFromHere";
import { useTimelineFollow } from "./useTimelineFollow";

// The latest run as the thread's shell reads it; null leaves the shell unloaded, as without an environment.
const shell = vi.hoisted(() => ({
  latestRun: null as { readonly completedAt: string | null } | null,
}));
vi.mock(import("../../state/entities"), async (importOriginal) => {
  const shellOf = (ref: unknown) =>
    ref === null || shell.latestRun === null ? null : { title: "", latestRun: shell.latestRun };
  return {
    ...(await importOriginal()),
    useQuietThreadShell: shellOf as never,
    readThreadShell: shellOf as never,
  };
});

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
type Entry = TimelineProps["timelineEntries"][number];

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");

const at = (minute: number) => new Date(Date.UTC(2026, 10, 21, 10, minute)).toISOString();

// The timeline remembers scroll position per thread key, so every render gets a fresh thread.
const baseProps = (): Omit<TimelineProps, "timelineEntries"> => ({
  isWorking: false,
  listRef: createRef<LegendListRef | null>(),
  latestRun: null,
  turnDiffSummaries: [],
  runs: [],
  routeThreadKey: `environment-local:thread-${Math.random().toString(36).slice(2)}`,
  onOpenThread: () => {},
  supportsConversationRollback: false,
  onRevertToTurnCount: () => {},
  isRevertingCheckpoint: false,
  onImageExpand: () => {},
  activeThreadEnvironmentId: ENVIRONMENT_ID,
  markdownCwd: undefined,
  resolvedTheme: "light",
  timestampFormat: "locale",
  workspaceRoot: undefined,
  anchorMessageId: null,
  onAnchorReady: () => {},
  onAnchorSizeChanged: () => {},
  contentInsetEndAdjustment: 0,
  emptyPlaceholderInset: 0,
  liveFollowEnabled: true,
  onIsAtEndChange: () => {},
});

const message = (
  id: string,
  role: "user" | "assistant",
  minute: number,
  run: string,
  text = id,
): Entry => ({
  id: `entry-${id}`,
  kind: "message",
  createdAt: at(minute),
  message: {
    id: MessageId.make(id),
    role,
    text,
    runId: RunId.make(run),
    createdAt: at(minute),
    updatedAt: at(minute),
    streaming: false,
  },
});

/** Turns whose answers are tall enough that the thread scrolls. */
const longThread = (turns: number) =>
  Array.from({ length: turns }, (_, index) => [
    message(`u${index}`, "user", index * 2, `run-${index}`, `Question ${index}`),
    message(
      `a${index}`,
      "assistant",
      index * 2 + 1,
      `run-${index}`,
      `Answer ${index}\n\n${"line\n\n".repeat(8)}`,
    ),
  ]).flat();

const marker = (threadKey: string, since: string | null, last = since): UnreadMarker => ({
  threadKey,
  since,
  last,
});

const timelineBox = () => {
  const container = document.createElement("div");
  container.style.cssText = "height: 800px; width: 900px; display: flex; flex-direction: column;";
  return container;
};

/** `sharedTooltip` mounts the shared tooltip as the app's root does; a rerender must then wrap too. */
const renderTimeline = async (props: TimelineProps, sharedTooltip = false) => {
  const container = timelineBox();
  const timeline = <MessagesTimeline {...props} />;
  return render(
    sharedTooltip ? <SharedTooltipProvider>{timeline}</SharedTooltipProvider> : timeline,
    { container },
  );
};

const divider = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('[role="separator"][aria-label="New messages"]');

const rowOf = (element: HTMLElement | null) =>
  element?.closest<HTMLElement>("[data-timeline-row-id]")?.dataset.timelineRowId;

/** Whether the list has loaded. Until then it hides its rows by opacity, which toBeVisible does not see. */
const showsRows = (container: HTMLElement) =>
  container.querySelector("[data-timeline-row-id]")?.checkVisibility({ opacityProperty: true }) ===
  true;

const letSettle = () => act(() => vi.advanceTimersByTimeAsync(3000));
/**
 * Runs an opening on the held clock: the list's load, upstream's restore and the jump, past the 60
 * frames each may settle for. However slow the page, the opening is over when this returns.
 */
const finishOpening = async (clock: Disposable) => {
  await letSettle();
  clock[Symbol.dispose]();
};

/** The row stands where an opening puts it: at the top, or a little under it for find's own margin. */
const expectRowAtTop = (container: HTMLElement, viewport: HTMLElement, row: string) => {
  const { top, height } = viewport.getBoundingClientRect();
  const drawn = container.querySelector(`[data-timeline-row-id="${row}"]`);
  expect(drawn, `${row} is drawn`).not.toBeNull();
  const rowTop = drawn!.getBoundingClientRect().top;
  expect(rowTop).toBeGreaterThanOrEqual(top - 2);
  expect(rowTop).toBeLessThan(top + height / 4);
};

/** Leaves the thread scrolled up, so ChatView shows its scroll to end from the first frame. */
const leaveScrolledUp = (threadKey: string) =>
  rememberTimelinePosition(
    threadKey,
    { rowId: "entry-u25", offsetWithinRow: 0, scrollOffset: 0, atEnd: false },
    false,
  );

/** The divider sits beside the row it marks, in the same list item. */
const dividerRow = (container: HTMLElement) =>
  divider(container)?.parentElement?.querySelector<HTMLElement>("[data-timeline-row-id]")?.dataset
    .timelineRowId;

/** The divider is where the jump puts it, below the top fade, within `tolerance` px. */
const dividerAtTop = (container: HTMLElement, viewport: HTMLElement, tolerance = 2) => {
  const line = divider(container);
  return (
    line !== null &&
    Math.abs(
      line.getBoundingClientRect().top -
        viewport.getBoundingClientRect().top -
        CHAT_TIMELINE_ANCHOR_OFFSET,
    ) <= tolerance
  );
};

describe("Mark unread from here: the New divider", () => {
  it("sits above the first agent message after the marker, as a labelled separator", async () => {
    const props = baseProps();
    await using screen = await renderTimeline({
      ...props,
      timelineEntries: [
        message("u1", "user", 1, "run-1"),
        message("a1", "assistant", 2, "run-1"),
        message("u2", "user", 3, "run-2"),
        message("a2", "assistant", 4, "run-2"),
      ],
      unreadMarker: marker(props.routeThreadKey, at(3)),
    });
    await vi.waitFor(() => expect(dividerRow(screen.container)).toBe("entry-a2"));
    expect(
      screen.container.querySelectorAll('[role="separator"][aria-label="New messages"]'),
    ).toHaveLength(1);
  });

  it("takes its colour from the theme", async () => {
    onTestFinished(() => applyThemePalette("system"));
    await using screen = await render(<NewMessagesDivider />);
    const colours = (theme: string) => {
      applyThemePalette(theme, "dark");
      const line = divider(screen.container)!;
      const [before, word, after] = [...line.children].map((part) => getComputedStyle(part));
      const probe = line.appendChild(document.createElement("i"));
      probe.style.color = "var(--tracker-draft)";
      probe.style.background = "color-mix(in oklab, var(--tracker-draft) 60%, transparent)";
      const { color, backgroundColor } = getComputedStyle(probe);
      probe.remove();
      expect(word!.color).toBe(color);
      expect([before!.backgroundColor, after!.backgroundColor]).toEqual([
        backgroundColor,
        backgroundColor,
      ]);
      return color;
    };
    expect(colours("ember"), "each theme has its own").not.toBe(colours("ocean"));
  });
});

describe("Mark unread from here: the opening jump", () => {
  const history = (hasMoreHistory: boolean) => ({
    hasMoreHistory,
    loading: false,
    error: null,
    onLoadEarlier: () => {},
  });
  let timelineViewport: TimelineViewport | null = null;
  const onViewportAttach = (viewport: TimelineViewport) => {
    timelineViewport = viewport;
    return () => {};
  };

  it("puts the divider at the top on open, instead of the end", async () => {
    const props = baseProps();
    using clock = fakeTimers();
    await using screen = await renderTimeline({
      ...props,
      timelineEntries: longThread(30),
      // a10 (minute 21) is the first agent message after minute 20.
      unreadMarker: marker(props.routeThreadKey, at(20)),
    });
    await finishOpening(clock);
    const viewport = props.listRef.current!.getScrollableNode()!;
    expect(dividerRow(screen.container)).toBe("entry-a10");
    expect(dividerAtTop(screen.container, viewport)).toBe(true);
  });

  it("leaves upstream's opening at the end when there is no divider", async () => {
    const props = baseProps();
    using clock = fakeTimers();
    await using screen = await renderTimeline({
      ...props,
      timelineEntries: longThread(30),
      unreadMarker: marker(props.routeThreadKey, at(59)),
    });
    await finishOpening(clock);
    const viewport = props.listRef.current!.getScrollableNode()!;
    expect(screen.container.textContent).toContain("Answer 29");
    expect(divider(screen.container)).toBeNull();
    expect(viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight).toBeLessThanOrEqual(
      2,
    );
  });

  it("jumps after upstream restores a remembered position with a command, once rows arrive", async () => {
    // A position away from the end opens with follow released, as in the app.
    const props = { ...baseProps(), liveFollowEnabled: false };
    leaveScrolledUp(props.routeThreadKey);
    using clock = fakeTimers();
    // The list mounts before the rows, so the restore's command comes once the jump listens.
    await using screen = await renderTimeline({
      ...props,
      timelineEntries: [],
      historyControls: history(true),
      unreadMarker: marker(props.routeThreadKey, at(20)),
    });
    expect(props.listRef.current).not.toBeNull();
    await screen.rerender(
      <MessagesTimeline
        {...props}
        timelineEntries={longThread(30)}
        historyControls={history(false)}
        unreadMarker={marker(props.routeThreadKey, at(20))}
      />,
    );
    await finishOpening(clock);
    const viewport = props.listRef.current!.getScrollableNode()!;
    expect(dividerRow(screen.container)).toBe("entry-a10");
    expect(dividerAtTop(screen.container, viewport)).toBe(true);
  });

  it("jumps after upstream restores a remembered position in a list that opens with its rows", async () => {
    const props = { ...baseProps(), liveFollowEnabled: false };
    using clock = fakeTimers();
    leaveScrolledUp(props.routeThreadKey);
    await using screen = await renderTimeline({
      ...props,
      timelineEntries: longThread(30),
      unreadMarker: marker(props.routeThreadKey, at(20)),
    });
    await finishOpening(clock);
    const viewport = props.listRef.current!.getScrollableNode()!;
    expect(dividerAtTop(screen.container, viewport)).toBe(true);
  });

  it("jumps once: the user's own scroll afterwards stays, and a rewind moves only the divider", async () => {
    const props = baseProps();
    const entries = longThread(30);
    const ui = (unreadMarker: UnreadMarker) => (
      <MessagesTimeline {...props} timelineEntries={entries} unreadMarker={unreadMarker} />
    );
    using clock = fakeTimers();
    await using screen = await renderTimeline({
      ...props,
      timelineEntries: entries,
      unreadMarker: marker(props.routeThreadKey, at(20)),
    });
    await finishOpening(clock);
    const viewport = props.listRef.current!.getScrollableNode()!;
    expect(dividerAtTop(screen.container, viewport)).toBe(true);
    // The user scrolls to the top themselves (the wheel also stops the jump's settling).
    await act(async () => {
      viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true }));
      viewport.scrollTop = 0;
    });
    await vi.waitFor(() =>
      expect(screen.container.querySelector('[data-timeline-row-id="entry-a1"]')).not.toBeNull(),
    );
    using _timers = fakeTimers();
    // The visit's echo, then a rewind to an earlier message, while the thread stays open.
    await screen.rerender(ui(marker(props.routeThreadKey, at(20), at(59))));
    await screen.rerender(ui(marker(props.routeThreadKey, at(2), at(2))));
    await act(() => vi.advanceTimersByTime(1000));
    expect(dividerRow(screen.container)).toBe("entry-a1");
    expect(viewport.scrollTop).toBeLessThanOrEqual(2);
  });

  it("does not jump after the user scrolled to the end before the divider was decided", async () => {
    const props = baseProps();
    const all = longThread(30);
    const ui = (timelineEntries: Entry[], hasMoreHistory: boolean) => (
      <MessagesTimeline
        {...props}
        timelineEntries={timelineEntries}
        historyControls={history(hasMoreHistory)}
        unreadMarker={marker(props.routeThreadKey, at(4))}
        onViewportAttach={onViewportAttach}
      />
    );
    using clock = fakeTimers();
    // The first unread message, a2 (minute 5), is not loaded yet, so nothing is decided.
    await using screen = await renderTimeline({
      ...props,
      timelineEntries: all.slice(20),
      historyControls: history(true),
      unreadMarker: marker(props.routeThreadKey, at(4)),
      onViewportAttach,
    });
    // Until the jump has heard of the list's load, it reads this command as upstream's.
    await finishOpening(clock);
    expect(showsRows(screen.container)).toBe(true);
    expect(screen.container.textContent).toContain("Answer 29");
    // Runs the effects React may still hold back after the load.
    await screen.rerender(ui(all.slice(20), true));
    // Scroll to end while following, as End in the composer sends it: a command, not a gesture.
    await act(async () => timelineViewport!.navigate({ releasesFollow: false }));
    // A jump starts with a navigation, in the commit that brings its rows: no clock to wait out.
    const navigated = vi.fn();
    timelineViewport!.subscribe(navigated);
    using recorded = recordPositions(screen.container, props.listRef.current!.getScrollableNode()!);
    await screen.rerender(ui(all, false));
    expect(screen.container.textContent).toContain("Question 0");
    expect(navigated).not.toHaveBeenCalled();
    await expectNoJump(recorded);
  });

  it("does not jump once the user has scrolled the viewport of a list that remounted", async () => {
    const props = baseProps();
    const all = longThread(30);
    const ui = (timelineEntries: Entry[], hasMoreHistory: boolean) => (
      <MessagesTimeline
        {...props}
        timelineEntries={timelineEntries}
        historyControls={history(hasMoreHistory)}
        unreadMarker={marker(props.routeThreadKey, at(4))}
      />
    );
    using clock = fakeTimers();
    // Only turns 10 on are loaded; the first unread message, a2 (minute 5), is not.
    await using screen = await renderTimeline({
      ...props,
      timelineEntries: all.slice(20),
      historyControls: history(true),
      unreadMarker: marker(props.routeThreadKey, at(4)),
    });
    await letSettle();
    expect(showsRows(screen.container)).toBe(true);
    expect(screen.container.textContent).toContain("Answer 29");
    expect(divider(screen.container)).toBeNull();
    // The list remounts (the thread shows its empty state for a moment) with a new viewport.
    await screen.rerender(
      <MessagesTimeline
        {...props}
        timelineEntries={[]}
        unreadMarker={marker(props.routeThreadKey, at(4))}
      />,
    );
    expect(props.listRef.current).toBeNull();
    await screen.rerender(ui(all.slice(20), true));
    await finishOpening(clock);
    expect(showsRows(screen.container)).toBe(true);
    expect(screen.container.textContent).toContain("Answer 29");
    const viewport = props.listRef.current!.getScrollableNode()!;
    // The user scrolls up and the earlier history loads.
    await act(async () => {
      viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true }));
      viewport.scrollTop = Math.max(0, viewport.scrollTop - 400);
    });
    await screen.rerender(ui(all, false));
    expect(screen.container.textContent).toContain("Question 0");
    using _timers = fakeTimers();
    await act(() => vi.advanceTimersByTime(1000));
    // A jump right after a remount can land a few px off; none leaves the divider screens away.
    expect(dividerAtTop(screen.container, viewport, viewport.clientHeight / 2)).toBe(false);
  });
});

/**
 * The timeline wired to upstream's follow as ChatView wires it, so stick-to-bottom, the composer's
 * growth and the jump meet as in the app. `inset` is the composer's height (a docked card grows
 * it); the button is ChatView's scroll to end.
 */
const FollowedTimeline = ({ inset, ...props }: TimelineProps & { readonly inset: number }) => {
  const follow = useTimelineFollow({
    legendListRef: props.listRef,
    composerTimelineInset: inset,
    routeThreadKey: props.routeThreadKey,
    activeThreadKey: props.routeThreadKey,
    isServerThread: false,
    detailLoaded: false,
    conversationRows: [],
    workRows: [],
    threadStatus: "live",
    activeActivityRun: null,
    activeRunningTurnId: null,
    timelineEntries: props.timelineEntries,
    timelineAnchorMessageId: null,
    setTimelineAnchor: () => {},
  });
  return (
    <>
      <button type="button" onClick={() => follow.scrollToEnd()}>
        Scroll to end
      </button>
      <MessagesTimeline
        {...props}
        contentInsetEndAdjustment={inset}
        liveFollowEnabled={follow.timelineLiveFollowEnabled}
        onIsAtEndChange={follow.onIsAtEndChangeStable}
        onViewportAttach={follow.attachTimelineViewport}
        onFooterGrow={follow.onTimelineFooterGrowStable}
      />
    </>
  );
};

type Position = "divider" | "end" | "elsewhere";

const positionOf = (container: HTMLElement, viewport: HTMLElement): Position =>
  dividerAtTop(container, viewport)
    ? "divider"
    : viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 2
      ? "end"
      : "elsewhere";

/** Records where the viewport is after each scroll, so a position that lasts one frame is seen. */
const recordPositions = (container: HTMLElement, viewport: HTMLElement) => {
  const positions: Position[] = [];
  const record = () => positions.push(positionOf(container, viewport));
  viewport.addEventListener("scroll", record, { passive: true });
  return {
    positions,
    [Symbol.dispose]: () => viewport.removeEventListener("scroll", record),
  };
};

/** The positions from the first `position` on, each run of repeats collapsed. */
const settledFrom = (positions: ReadonlyArray<Position>, position: Position) =>
  positions
    .slice(positions.indexOf(position))
    .filter((current, index, all) => index === 0 || current !== all[index - 1]);

/**
 * Waits until the viewport has stopped scrolling for a few polls, then has the opening settled at
 * `position` and never left it. Each poll checks the positions first, so a viewport that keeps
 * moving fails with them.
 */
const expectHeldAt = async (
  recorded: { readonly positions: ReadonlyArray<Position> },
  position: Position,
) => {
  let seen = -1;
  let quietPolls = 0;
  await vi.waitFor(
    () => {
      expect(recorded.positions).toContain(position);
      expect(settledFrom(recorded.positions, position)).toEqual([position]);
      quietPolls = recorded.positions.length === seen ? quietPolls + 1 : 0;
      seen = recorded.positions.length;
      expect(quietPolls).toBeGreaterThanOrEqual(5);
    },
    { interval: 50, timeout: 3000 },
  );
};

/** Waits until the viewport is quiet, then has it never seen at the divider. */
const expectNoJump = async (recorded: { readonly positions: ReadonlyArray<Position> }) => {
  let seen = -1;
  let quietPolls = 0;
  await vi.waitFor(
    () => {
      quietPolls = recorded.positions.length === seen ? quietPolls + 1 : 0;
      seen = recorded.positions.length;
      expect(quietPolls).toBeGreaterThanOrEqual(5);
    },
    { interval: 50, timeout: 3000 },
  );
  expect(recorded.positions).not.toContain("divider");
};

describe("Mark unread from here: the opening holds through re-measures", () => {
  const history = (hasMoreHistory: boolean) => ({
    hasMoreHistory,
    loading: false,
    error: null,
    onLoadEarlier: () => {},
  });

  /**
   * Opens another thread, then switches the same timeline to `props`' thread as the sidebar does,
   * recording the positions from the switch on. The clock stands still from the switch until
   * finishOpening, so what a case does before that comes while the restore is under way.
   */
  const switchTo = async (props: TimelineProps, opening: Partial<TimelineProps> = {}) => {
    await using stack = new AsyncDisposableStack();
    const container = timelineBox();
    // Not `using`: that would let the switch's clock go as this returns.
    onTestFinished(() => void vi.useRealTimers());
    const firstClock = fakeTimers();
    const screen = stack.use(
      await render(
        <FollowedTimeline
          {...baseProps()}
          listRef={props.listRef}
          timelineEntries={longThread(12)}
          inset={100}
        />,
        { container },
      ),
    );
    await finishOpening(firstClock);
    expect(showsRows(screen.container)).toBe(true);
    expect(screen.container.textContent).toContain("Answer 11");
    const viewport = props.listRef.current!.getScrollableNode()!;
    const recorded = stack.use(recordPositions(screen.container, viewport));
    const clock = fakeTimers();
    await screen.rerender(<FollowedTimeline {...props} {...opening} inset={100} />);
    return { opened: stack.move(), screen, container, viewport, recorded, clock };
  };

  const openedAtDivider = () => {
    const props = { ...baseProps(), timelineEntries: longThread(30) };
    // a10 (minute 21) is the first agent message after minute 20.
    return { ...props, unreadMarker: marker(props.routeThreadKey, at(20)) };
  };

  // Each re-measure lands while upstream's opening restore still holds the end, before the jump.
  it.each([
    {
      name: "a question card docks and grows the composer",
      remeasure: (screen: Screen, _container: HTMLElement, props: TimelineProps) =>
        screen.rerender(<FollowedTimeline {...props} inset={300} />),
    },
    {
      name: "a side panel opens and narrows the chat",
      remeasure: async (_screen: Screen, container: HTMLElement) => {
        container.style.width = "700px";
      },
    },
    {
      name: "its rows render taller",
      remeasure: (screen: Screen, _container: HTMLElement, props: TimelineProps) =>
        screen.rerender(
          <FollowedTimeline
            {...props}
            timelineEntries={props.timelineEntries.map((entry) =>
              entry.kind === "message" && entry.message.role === "assistant"
                ? { ...entry, message: { ...entry.message, text: `${entry.message.text}\n\nmore` } }
                : entry,
            )}
            inset={100}
          />,
        ),
    },
  ])("a thread opened at the divider stays there when $name", async ({ remeasure }) => {
    const props = openedAtDivider();
    const { opened, screen, container, recorded, clock } = await switchTo(props);
    await using _opened = opened;
    await remeasure(screen, container, props);
    await finishOpening(clock);
    await expectHeldAt(recorded, "divider");
  });

  it("a thread opened at the divider stays there when its rows load late and a card docks", async () => {
    const props = openedAtDivider();
    // Only the latest turns are there at first, still syncing, so the divider is not decided yet.
    const partial = {
      timelineEntries: props.timelineEntries.slice(40),
      historyControls: history(true),
      syncing: true,
    };
    const { opened, screen, recorded, clock } = await switchTo(props, partial);
    await using _opened = opened;
    await screen.rerender(<FollowedTimeline {...props} {...partial} inset={300} />);
    await screen.rerender(<FollowedTimeline {...props} inset={300} />);
    await finishOpening(clock);
    await expectHeldAt(recorded, "divider");
  });

  it("a thread with no divider opens at the end and stays there when a card docks", async () => {
    const props = { ...baseProps(), timelineEntries: longThread(30) };
    props.unreadMarker = marker(props.routeThreadKey, at(59));
    const { opened, screen, recorded, clock } = await switchTo(props);
    await using _opened = opened;
    await screen.rerender(<FollowedTimeline {...props} inset={300} />);
    await finishOpening(clock);
    await expectHeldAt(recorded, "end");
    expect(divider(screen.container)).toBeNull();
  });

  const clickScrollToEnd = (screen: Screen) =>
    act(async () => screen.container.querySelector("button")!.click());

  const noRowsYet = { timelineEntries: [], syncing: true, hideEmptyPlaceholder: true };

  it.each([
    { name: "", opening: {} },
    { name: " of rows that loaded late", opening: noRowsYet },
  ])(
    "does not jump when the user scrolls to the end during the restore$name",
    async ({ opening }) => {
      const props = openedAtDivider();
      leaveScrolledUp(props.routeThreadKey);
      const { opened, screen, recorded, clock } = await switchTo(props, opening);
      await using _opened = opened;
      await screen.rerender(<FollowedTimeline {...props} inset={100} />);
      await clickScrollToEnd(screen);
      await finishOpening(clock);
      await expectHeldAt(recorded, "end");
      expect(recorded.positions).not.toContain("divider");
    },
  );

  it("still jumps when the user scrolls to the end before any row has loaded", async () => {
    const props = openedAtDivider();
    leaveScrolledUp(props.routeThreadKey);
    const { opened, screen, recorded, clock } = await switchTo(props, noRowsYet);
    await using _opened = opened;
    expect(props.listRef.current).not.toBeNull();
    await clickScrollToEnd(screen);
    await screen.rerender(<FollowedTimeline {...props} inset={100} />);
    // The restore finds the old position first; the jump follows.
    await finishOpening(clock);
    await expectHeldAt(recorded, "divider");
  });

  const findsAnswer5: Partial<TimelineProps> = {
    findOpen: true,
    findExpanded: true,
    findQuery: "Answer 5",
    activeFindMatch: { entryId: "entry-a5", runId: null, occurrence: 0 },
  };
  const citesAnswer5: Partial<TimelineProps> = {
    citationRequest: {
      key: "cited",
      citation: {
        version: 1,
        environmentId: ENVIRONMENT_ID,
        threadId: ThreadId.make("cited"),
        messageId: MessageId.make("a5"),
        text: "Answer 5",
        start: 0,
        end: 8,
        prefix: "",
        suffix: "",
      },
    },
    citationHistory: { _tag: "found" },
  };

  it.each([
    { name: "at the divider", leftUp: true, unread: true, opening: {}, row: "entry-a10" },
    { name: "where it was left", leftUp: true, unread: false, opening: {}, row: "entry-u25" },
    {
      name: "where it was left, the list being the second since an empty thread",
      afterEmpty: true,
      leftUp: true,
      unread: false,
      opening: {},
      row: "entry-u25",
    },
    {
      name: "at find's match",
      leftUp: false,
      unread: false,
      opening: findsAnswer5,
      row: "entry-a5",
    },
    { name: "at a citation", leftUp: true, unread: false, opening: citesAnswer5, row: "entry-a5" },
  ])(
    "a thread switched to before the first list has loaded shows its rows, opening $name",
    async ({ afterEmpty = false, leftUp, unread, opening, row }) => {
      const props = { ...openedAtDivider(), ...opening };
      if (!unread) props.unreadMarker = marker(props.routeThreadKey, null);
      if (leftUp) leaveScrolledUp(props.routeThreadKey);
      const { listRef } = props;
      const first = { ...baseProps(), listRef, timelineEntries: longThread(12) };
      // A citation is otherwise scrolled to in the browser's own time, off the held clock.
      const reducedMotion = (value: string) =>
        cdp().send("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-reduced-motion", value }],
        });
      await reducedMotion("reduce");
      onTestFinished(async () => void (await reducedMotion("")));
      const container = timelineBox();
      using clock = fakeTimers();
      await using screen = await render(<FollowedTimeline {...first} inset={100} />, { container });
      if (afterEmpty) {
        await letSettle();
        expect(showsRows(container)).toBe(true);
        const empty = { ...baseProps(), listRef, timelineEntries: [] };
        await screen.rerender(<FollowedTimeline {...empty} inset={100} />);
        expect(listRef.current, "an empty thread has no list").toBeNull();
        const next = { ...first, routeThreadKey: baseProps().routeThreadKey };
        await screen.rerender(<FollowedTimeline {...next} inset={100} />);
      }
      expect(showsRows(container)).toBe(false);
      // The other thread's rows are still to come.
      await screen.rerender(<FollowedTimeline {...props} {...noRowsYet} inset={100} />);
      await screen.rerender(<FollowedTimeline {...props} inset={100} />);
      await finishOpening(clock);
      expect(showsRows(container)).toBe(true);
      expectRowAtTop(container, listRef.current!.getScrollableNode()!, row);
    },
  );

  it("opens a list that mounted without rows at find's match, never at the end", async () => {
    const props = { ...baseProps(), timelineEntries: longThread(30) };
    using clock = fakeTimers();
    const loading = { timelineEntries: [], historyControls: history(true), syncing: true };
    await using screen = await render(<FollowedTimeline {...props} {...loading} inset={100} />, {
      container: timelineBox(),
    });
    const viewport = props.listRef.current!.getScrollableNode()!;
    using recorded = recordPositions(screen.container, viewport);
    await screen.rerender(<FollowedTimeline {...props} {...findsAnswer5} inset={100} />);
    await finishOpening(clock);
    await expectHeldAt(recorded, "elsewhere");
    expect(recorded.positions).not.toContain("end");
    expectRowAtTop(screen.container, viewport, "entry-a5");
  });

  // Without ChatView's follow, so it can be let go in the middle of the opening.
  it.each([
    {
      name: "wheels while following",
      following: true,
      navigate: (viewport: HTMLElement) =>
        viewport.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true })),
    },
    {
      name: "scrolls to the end once follow has let go",
      following: false,
      navigate: (_viewport: HTMLElement, timeline: TimelineViewport) =>
        timeline.navigate({ releasesFollow: false }),
    },
    {
      name: "pages up from the composer once follow has let go",
      following: false,
      navigate: (_viewport: HTMLElement, timeline: TimelineViewport) =>
        timeline.navigate({ releasesFollow: true }),
    },
  ])("does not jump when the user $name during the restore", async ({ following, navigate }) => {
    let timelineViewport: TimelineViewport | null = null;
    const props = {
      ...openedAtDivider(),
      onViewportAttach: (viewport: TimelineViewport) => {
        timelineViewport = viewport;
        return () => {};
      },
    };
    leaveScrolledUp(props.routeThreadKey);
    using firstClock = fakeTimers();
    await using screen = await renderTimeline({
      ...baseProps(),
      listRef: props.listRef,
      onViewportAttach: props.onViewportAttach,
      timelineEntries: longThread(12),
    });
    await finishOpening(firstClock);
    expect(showsRows(screen.container)).toBe(true);
    expect(screen.container.textContent).toContain("Answer 11");
    const viewport = props.listRef.current!.getScrollableNode()!;
    // The clock stands still, so the restore cannot finish before the user acts.
    using clock = fakeTimers();
    await screen.rerender(<MessagesTimeline {...props} />);
    await screen.rerender(<MessagesTimeline {...props} liveFollowEnabled={following} />);
    using recorded = recordPositions(screen.container, viewport);
    await act(async () => void navigate(viewport, timelineViewport!));
    await finishOpening(clock);
    await expectNoJump(recorded);
  });

  it("hands back to upstream's follow once the user scrolls to the end", async () => {
    const props = openedAtDivider();
    const { opened, screen, viewport, recorded, clock } = await switchTo(props);
    await using _opened = opened;
    await finishOpening(clock);
    await expectHeldAt(recorded, "divider");
    using _clock = fakeTimers();
    await clickScrollToEnd(screen);
    await letSettle();
    const atEnd = () =>
      expect(
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight,
      ).toBeLessThanOrEqual(2);
    atEnd();
    // A new reply arrives: upstream's follow keeps the end in view.
    await screen.rerender(
      <FollowedTimeline
        {...props}
        timelineEntries={[
          ...props.timelineEntries,
          message("a30", "assistant", 70, "run-30", `Answer 30\n\n${"line\n\n".repeat(8)}`),
        ]}
        inset={100}
      />,
    );
    await letSettle();
    expect(screen.container.textContent).toContain("Answer 30");
    atEnd();
  });
});

describe("Mark unread from here: the action", () => {
  it("rewinds the thread's watermark to the message's time less 1 ms", async () => {
    const props = baseProps();
    const entries = [
      message("u1", "user", 1, "run-1"),
      message("a1", "assistant", 2, "run-1"),
      message("u2", "user", 3, "run-2"),
      message("a2", "assistant", 4, "run-2"),
    ];
    // The local path, as the server, marks unread only after a completed run.
    shell.latestRun = { completedAt: at(9) };
    onTestFinished(() => {
      shell.latestRun = null;
    });
    await using screen = await renderTimeline(
      { ...props, timelineEntries: entries, canOperateThread: true },
      true,
    );
    const buttons = () => [
      ...screen.container.querySelectorAll<HTMLButtonElement>(
        'button[aria-label="Mark unread from here"]',
      ),
    ];
    await vi.waitFor(() => expect(buttons()).toHaveLength(2));
    const second = buttons().find((button) => rowOf(button) === "entry-a2");
    await userEvent.hover(second!);
    await expect.element(page.getByText("Mark unread from here", { exact: true })).toBeVisible();
    const addToast = vi.spyOn(toastManager, "add");
    takeUses();
    await act(async () => second!.click());
    expect(takeUses()).toEqual([{ feature: "mark-unread-from", count: 1 }]);
    // No environment is connected here, so it takes the thread menu's local path.
    expect(useUiStateStore.getState().threadLastVisitedAtById[props.routeThreadKey]).toBe(
      new Date(Date.parse(at(4)) - 1).toISOString(),
    );
    // Announced, since nothing on screen changes.
    await vi.waitFor(() =>
      expect(addToast).toHaveBeenCalledWith(
        expect.objectContaining({ type: "success", title: "Marked unread from here" }),
      ),
    );
    addToast.mockRestore();
  });

  it("is not offered while the latest run is under way", async () => {
    const props = baseProps();
    shell.latestRun = { completedAt: null };
    try {
      await using screen = await renderTimeline({
        ...props,
        timelineEntries: [
          message("u1", "user", 1, "run-1"),
          message("a1", "assistant", 2, "run-1"),
        ],
        canOperateThread: true,
      });
      await vi.waitFor(() => expect(screen.container.textContent).toContain("a1"));
      expect(
        screen.container.querySelector('button[aria-label="Mark unread from here"]'),
      ).toBeNull();
    } finally {
      shell.latestRun = null;
    }
  });

  it("is not offered without the right to operate the thread", async () => {
    const props = baseProps();
    await using screen = await renderTimeline({
      ...props,
      timelineEntries: [message("u1", "user", 1, "run-1"), message("a1", "assistant", 2, "run-1")],
    });
    await vi.waitFor(() => expect(screen.container.textContent).toContain("a1"));
    expect(screen.container.querySelector('button[aria-label="Mark unread from here"]')).toBeNull();
  });
});
