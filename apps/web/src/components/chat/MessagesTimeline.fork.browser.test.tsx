// Fork (Message links): the fork's cases of MessagesTimeline.browser.test.tsx.
import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type LegendListRef } from "@legendapp/list/react";
import { createRef, type ComponentProps, type ReactElement } from "react";
import * as DateTime from "effect/DateTime";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { takeUses } from "~/forkUse";
import { orchestrationEnvironment } from "../../state/orchestration";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import { act, render } from "../../../test/render";
import { MessagesTimeline } from "./MessagesTimeline";
import { deriveTimelineEntriesFromVisibleTurnItems } from "../../session-logic";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { linkedThreadTimelineKey } from "../../linkedThreadSurface";
import { usePinnedJumpStore } from "./pinnedJumpStore";

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const CREATED_AT = "2026-03-17T19:12:28.000Z";

type TimelineProps = ComponentProps<typeof MessagesTimeline>;

function baseProps(): Omit<TimelineProps, "timelineEntries"> {
  return {
    isWorking: false,
    listRef: createRef<LegendListRef | null>(),
    latestRun: null,
    turnDiffSummaries: [],
    runs: [],
    routeThreadKey: `environment-local:thread-${Math.random().toString(36).slice(2)}`,
    onOpenThread: () => {},
    onForkFromRun: async () => {},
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
  };
}

/** A row of the tool that sends a message to a thread. */
function threadSend(fields: Record<string, unknown>) {
  return {
    position: 0,
    visibility: "local",
    sourceThreadId: "thread-1",
    sourceItemId: "send",
    item: {
      id: "send",
      threadId: "thread-1",
      runId: "run-1",
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 0,
      status: "completed",
      title: null,
      startedAt: null,
      completedAt: null,
      updatedAt: {},
      type: "dynamic_tool",
      toolName: "mcp__t3-code__t3_thread_send",
      ...fields,
    },
  } as never;
}

/** The timeline's own machine, connected, with links to no other: what an unlinked one leaves. */
function connectedWithoutLinks() {
  const presentation = {
    entry: { target: { label: "Here" } },
    connection: { phase: "connected" },
  } as never;
  const names = Atom.make(AsyncResult.success({ links: [] }));
  const namesSpy = vi.spyOn(peerLinkEnvironment, "names").mockReturnValue(names);
  const presentationsSpy = vi
    .spyOn(environmentPresentations, "presentationsAtom", "get")
    .mockReturnValue(Atom.make(new Map([[ENVIRONMENT_ID, presentation]])));
  return {
    names: namesSpy,
    [Symbol.dispose]: () => {
      namesSpy.mockRestore();
      presentationsSpy.mockRestore();
    },
  };
}

async function renderElement(element: ReactElement, options: { router?: false } = {}) {
  const container = document.createElement("div");
  container.style.cssText = "height: 1200px; width: 900px; display: flex; flex-direction: column;";
  const screen = await render(element, { container, ...options });
  const buttons = (name: string | RegExp) =>
    [...container.querySelectorAll<HTMLElement>("button, [role=button]")].filter((button) => {
      const label = button.getAttribute("aria-label") ?? button.textContent ?? "";
      return typeof name === "string" ? label === name : name.test(label);
    });
  return Object.assign(screen, {
    text: () => container.textContent ?? "",
    buttons,
    button: (name: string | RegExp) => {
      const [match] = buttons(name);
      if (!match) throw new Error(`Missing button: ${String(name)}`);
      return match;
    },
  });
}

async function click(element: HTMLElement) {
  await act(async () => element.click());
}

describe("MessagesTimeline work rows", () => {
  // Fork (Message links): FORK.md, "Message links".
  it.each([
    { environmentId: undefined, name: "Open thread Recipient" },
    // A machine this client does not know: upstream's opener reads it through the link, whose names
    // have not loaded here, and there is no title to look up.
    { environmentId: "linked-machine", name: "Open thread" },
  ])(
    "opens the thread a send reached at the message it left, environment $environmentId",
    async ({ environmentId, name }) => {
      const titles = Atom.make<AsyncResult.AsyncResult<Record<ThreadId, string>, never>>(
        AsyncResult.success({ [ThreadId.make("recipient-thread")]: "Recipient" }),
      );
      const registry = AtomRegistry.make();
      using _registry = { [Symbol.dispose]: () => registry.dispose() };
      using _titles = vi.spyOn(orchestrationEnvironment, "threadTitles").mockReturnValue(titles);
      usePinnedJumpStore.setState({ jump: null });
      const projectedItem = threadSend({
        runId: null,
        status: "completed",
        input: {
          threadId: "recipient-thread",
          message: "Rebase on main",
          ...(environmentId === undefined ? {} : { environmentId }),
        },
        output: {
          threadId: "recipient-thread",
          messageId: "sent-message-1",
          runId: "recipient-run",
          status: "running",
          delivery: "started",
        },
        updatedAt: DateTime.makeUnsafe(CREATED_AT),
      });
      const entries = deriveTimelineEntriesFromVisibleTurnItems({
        visibleTurnItems: [projectedItem],
        optimisticMessages: [],
      });
      const onOpenThread = vi.fn();
      await using screen = await renderElement(
        <RegistryContext value={registry}>
          <MessagesTimeline
            {...baseProps()}
            onOpenThread={onOpenThread}
            timelineEntries={entries}
          />
        </RegistryContext>,
      );
      takeUses();
      await click(screen.button(name));
      const target = scopeThreadRef(
        environmentId === undefined ? ENVIRONMENT_ID : EnvironmentId.make(environmentId),
        ThreadId.make("recipient-thread"),
      );
      expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(
        target.threadId,
        target.environmentId,
        undefined,
      );
      await vi.waitFor(() =>
        expect(usePinnedJumpStore.getState().jump).toMatchObject({
          threadKey:
            environmentId === undefined
              ? scopedThreadKey(target)
              : linkedThreadTimelineKey({ viaEnvironmentId: ENVIRONMENT_ID, ...target }),
          messageId: "sent-message-1",
        }),
      );
      expect(takeUses()).toEqual([{ feature: "message-link", count: 1 }]);
    },
  );

  it("starts no jump for a sent thread whose machine nothing links to any more", async () => {
    using machine = connectedWithoutLinks();
    usePinnedJumpStore.setState({ jump: null });
    const entries = deriveTimelineEntriesFromVisibleTurnItems({
      visibleTurnItems: [
        threadSend({
          runId: null,
          status: "completed",
          input: {
            threadId: "recipient-thread",
            message: "Rebase on main",
            environmentId: "unlinked-machine",
          },
          output: {
            threadId: "recipient-thread",
            messageId: "sent-message-1",
            runId: "recipient-run",
            status: "running",
            delivery: "started",
          },
          updatedAt: DateTime.makeUnsafe(CREATED_AT),
        }),
      ],
      optimisticMessages: [],
    });
    const onOpenThread = vi.fn();
    await using screen = await renderElement(
      <MessagesTimeline {...baseProps()} onOpenThread={onOpenThread} timelineEntries={entries} />,
    );
    await click(screen.button("Open thread"));
    expect(onOpenThread).toHaveBeenCalledOnce();
    expect(machine.names).toHaveBeenCalled();
    await act(async () => {});
    expect(usePinnedJumpStore.getState().jump).toBeNull();
  });
});

// Fork (Pinned messages): a jump to a message shares the minimap's scroll without its animation.
it.each([
  { reducedMotion: false, animated: true },
  { reducedMotion: true, animated: false },
])(
  "scrolls to a turn picked in the minimap, animated $animated with reduced motion $reducedMotion",
  async ({ reducedMotion, animated }) => {
    const matchMedia = window.matchMedia.bind(window);
    using _media = vi.spyOn(window, "matchMedia").mockImplementation((query) => {
      const list = matchMedia(query);
      return query.includes("prefers-reduced-motion")
        ? Object.defineProperty(list, "matches", { value: reducedMotion })
        : list;
    });
    const props = baseProps();
    await using screen = await renderElement(
      <MessagesTimeline
        {...props}
        timelineEntries={["First", "Second"].map((text) => ({
          id: `entry-${text}`,
          kind: "message",
          createdAt: CREATED_AT,
          message: {
            id: MessageId.make(text),
            role: "user",
            text,
            runId: null,
            createdAt: CREATED_AT,
            updatedAt: CREATED_AT,
            streaming: false,
          },
        }))}
      />,
    );
    const list = props.listRef.current;
    if (!list) throw new Error("no list");
    using scrollToIndex = vi.spyOn(list, "scrollToIndex");
    await click(screen.button(/^Jump to message/));
    expect(scrollToIndex).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ animated }));
  },
);
