// Fork: what the chat view runs for the fork, in one hook, so that upstream's ChatView.tsx holds one
// call and a line per place its result goes. FORK.md, "The Tracker panel", "Parked items", "Mark
// unread from here", "Prompt cache row" and "Phone alerts".
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { threadParks } from "@t3tools/contracts/orchestrationV2";
import { promptCacheReading } from "@t3tools/client-runtime/state/context-window";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { OLDER_KIND_WORD, type ParkCommand } from "@t3tools/shared/sessionKit/parks";
import { part as gtPart, plural, useGT } from "gt-react";
import { type RefObject, useRef } from "react";
import { useShallow } from "zustand/react/shallow";

import { useComposerDraftStore } from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { phoneAlertsChatKey } from "../../pushAlerts/phoneAlerts.logic";
import { useRightPanelStore } from "../../rightPanelStore";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { forkAddActions, type ForkRightPanel, openTracker } from "../forkRightPanel";
import { toastManager } from "../ui/toast";
import type { ChatComposerHandle, ChatComposerProps } from "./ChatComposer";
import {
  type ThreadDecisionActions,
  threadDecisionsBannerItem,
  useDismissWithUndo,
  useDraftActions,
  useParkedDraft,
  useReopenWithUndo,
  useThreadDecisions,
} from "./ThreadDecisions";
import { asDraftLine, questionsClosedByDraft, questionsHeld } from "./threadDecisions.logic";
import { useUnreadMarker } from "./UnreadFromHere";
import { useSwipeOpensPanel } from "./useSwipeOpensPanel";

type HoldInput = Parameters<typeof questionsHeld>[0];
type CacheInput = Parameters<typeof promptCacheReading>[0];

export const useForkChatView = (input: {
  readonly routeKind: "server" | "draft";
  readonly routeThreadRef: ScopedThreadRef;
  readonly activeThread: Parameters<typeof threadParks>[0] | null | undefined;
  readonly activeThreadRef: ScopedThreadRef | null;
  /** The thread's shell; null for a new thread's draft. */
  readonly serverThread: EnvironmentThreadShell | null;
  /** The thread's detail has loaded and is live. */
  readonly threadLoaded: boolean;
  readonly canOperateThread: boolean;
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly promptRef: RefObject<string>;
  /** The draft the composer shows: a queued message's edit while one is open. */
  readonly composerDraftTarget: ChatComposerProps["composerDraftTarget"];
  readonly threadDraftTarget: ChatComposerProps["composerDraftTarget"];
  readonly editingQueuedRun: boolean;
  readonly answeringPendingInput: boolean;
  readonly focusComposer: () => void;
  readonly cwd: string | undefined;
  readonly serverProjection:
    | (CacheInput["projection"] & {
        readonly messages: HoldInput["projected"];
        readonly runs: HoldInput["runs"];
      })
    | null;
  readonly serverConversationRows: HoldInput["timeline"];
  readonly serverCompactionRows: CacheInput["entries"];
  readonly optimisticUserMessages: HoldInput["optimistic"];
  readonly activeProviderThread: CacheInput["providerThread"];
  readonly hasPendingHandoff: boolean;
  readonly pendingHandoffSelection: CacheInput["selection"];
  readonly freshSessionPending: boolean;
  /** The chat with its panel and that one's button, which a side chat has none of. */
  readonly workspaceLayoutElement: Element | null;
}) => {
  const { activeThread, activeThreadRef, composerRef, serverThread, serverProjection } = input;
  const isServerThread = serverThread !== null;
  const gt = useGT();
  useSwipeOpensPanel(activeThreadRef, input.workspaceLayoutElement);

  // The watermark at open, for the timeline's "New" divider.
  const unreadMarker = useUnreadMarker(
    activeThreadRef === null ? null : scopedThreadKey(activeThreadRef),
    serverThread,
    input.threadLoaded,
  );

  const parkThreadItems = useAtomCommand(serverEnvironment.parkThreadItems, {
    reportFailure: true,
  });
  const onPark = useStableCallback(async (parks: ParkCommand["parks"]) => {
    if (activeThreadRef === null) return false;
    if (parks.length === 0) {
      useRightPanelStore.getState().open(activeThreadRef, "parked");
      return true;
    }
    // In the older words, which a server from before the rename takes too.
    const result = await parkThreadItems({
      environmentId: activeThreadRef.environmentId,
      input: {
        threadId: activeThreadRef.threadId,
        items: parks.map((park) => ({ kind: OLDER_KIND_WORD[park.kind], text: park.text })),
      },
    });
    if (result._tag !== "Success") return false;
    // No `type`: the success icon is a fixed green no theme sets (FORK.md, Colours).
    toastManager.add({
      title: gt`${plural(
        { count: parks.length },
        { one: "Parked", other: gtPart`Parked ${{ count: parks.length }} items` },
      )}`,
      description: gt`In this thread's Parked tab.`,
    });
    return true;
  });
  const insert = useStableCallback((text: string, options?: { readonly focus?: boolean }) => {
    const composer = composerRef.current;
    const line = asDraftLine(composer?.getSendContext().prompt ?? "", text);
    if (composer?.insertTextAtEnd(line, { focus: options?.focus !== false }) !== true) {
      toastManager.add({
        type: "error",
        title: gt`Unable to add to chat`,
        description: gt`The composer is busy; try again once it is ready.`,
      });
      return false;
    }
    if (options?.focus !== false) input.focusComposer();
    return true;
  });

  // The send in flight, kept so a decision sent through the composer can tell whether it went.
  const sendingRef = useRef<Promise<void> | null>(null);
  const trackSend =
    <Args extends ReadonlyArray<unknown>>(send: (...args: Args) => Promise<void>) =>
    (...args: Args) => {
      const sending = send(...args);
      sendingRef.current = sending;
      return sending;
    };

  const threadDecisions = useThreadDecisions(isServerThread ? activeThreadRef : null);
  const parkedDraft = useParkedDraft({
    composerRef,
    threadRef: activeThreadRef,
    draftTarget: input.composerDraftTarget,
    threadDraftTarget: input.threadDraftTarget,
    editingQueuedRun: input.editingQueuedRun,
    parked: threadDecisions?.parked,
  });
  const decisionActions: ThreadDecisionActions = {
    canOperate: input.canOperateThread && isServerThread,
    insert,
    ...useDraftActions({
      composerRef,
      promptRef: input.promptRef,
      sendingRef,
      draftTarget: input.composerDraftTarget,
    }),
    draftTarget: input.composerDraftTarget,
    answeringPendingInput: input.answeringPendingInput,
    editingQueuedRun: input.editingQueuedRun,
    // ChatView renders again for this one: a key that closes no question gives the same object.
    inDraft: useComposerDraftStore(
      useShallow((store) =>
        questionsClosedByDraft(
          store.getComposerDraft(input.composerDraftTarget)?.prompt ?? "",
          threadDecisions,
        ),
      ),
    ),
    parked: parkedDraft.actions,
    reopen: useReopenWithUndo(),
    dismiss: useDismissWithUndo(),
    questionsHeld: questionsHeld({
      snapshot: threadDecisions,
      timeline: input.serverConversationRows,
      projected: serverProjection?.messages ?? [],
      optimistic: input.optimisticUserMessages,
      runs: serverProjection?.runs ?? [],
    }),
  };
  const banner = threadDecisionsBannerItem({
    snapshot: threadDecisions,
    actions: decisionActions,
    onOpenPanel: useStableCallback(() => {
      if (activeThreadRef) openTracker(activeThreadRef);
    }),
    threadRef: input.routeThreadRef,
    cwd: input.cwd,
  });

  // ThreadDecisions.park refuses every thread threadParks rules out.
  const parkAvailable = isServerThread && activeThread != null && threadParks(activeThread);
  const panel: ForkRightPanel = {
    addActions:
      isServerThread && activeThreadRef ? forkAddActions(activeThreadRef, parkAvailable) : [],
    // What each surface lists: open items, every row not hidden.
    counts: {
      parked: threadDecisions?.parkedOpenCount ?? 0,
      artifacts: threadDecisions?.artifactCount ?? 0,
    },
  };

  return {
    decisionActions,
    bannerItems: banner === null ? [] : [banner],
    panel,
    onPark,
    trackSend,
    /** The composer's own props. */
    composer: { parkAvailable, parkedChipRestorable: parkedDraft.chipRestorable },
    /** The timeline's own props. */
    timeline: { unreadMarker, latestRunQuiet: serverThread?.source.latestRunQuiet === true },
    /** The thread a deliberate input in this chat counts as seen; a draft has none. */
    phoneAlertsChat:
      input.routeKind === "server"
        ? phoneAlertsChatKey(input.routeThreadRef.environmentId, input.routeThreadRef.threadId)
        : undefined,
    promptCache: serverProjection
      ? promptCacheReading({
          projection: serverProjection,
          entries: input.serverCompactionRows,
          providerThread: input.activeProviderThread,
          selection: input.pendingHandoffSelection,
          freshSession: input.freshSessionPending,
          handoff: input.hasPendingHandoff,
        })
      : null,
  };
};
