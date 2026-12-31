/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English copy: upstream's translation catalogs have no entries for it, so wrapping it would change nothing on screen. FORK.md, "Translation". */
// Fork (Pinned messages, MAIN-144). FORK.md, "Pinned messages".
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadPinKind } from "@t3tools/contracts/threadDecisions";
import { PinIcon, PinOffIcon } from "lucide-react";
import { use, useEffect, useLayoutEffect, useRef } from "react";

import type { TimelineEntry } from "../../session-logic";
import type { ChatMessage } from "../../types";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import type { MessagesTimelineHistoryControls } from "./MessagesTimeline";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import { openJumpTimeline, usePinnedJumpStore } from "./pinnedJumpStore";
import { useSetPinned, useThreadDecisions } from "./ThreadDecisions";
import { TimelineRowCtx } from "./timelineRowContext";
import { rowHoldingEntry } from "./unreadFromHere.logic";

/**
 * Pin, or Unpin once pinned: beside a message's own actions, the user's and the agent's. Shown to whoever
 * may operate the thread, as Mark unread from here is: pinning needs the same scope.
 */
export const PinMessageButton = ({
  message,
  kind = "message",
}: {
  readonly message: Pick<ChatMessage, "id" | "streaming">;
  /** `sent`: a send_to_user message, whose id is its turn item's (FORK.md, "Pinned messages"). */
  readonly kind?: ThreadPinKind;
}) => {
  const { threadRef, canOperateThread } = use(TimelineRowCtx);
  if (threadRef === null || !canOperateThread || message.streaming) return null;
  return <PinToggle threadRef={threadRef} messageId={message.id} kind={kind} />;
};

const PinToggle = (props: {
  readonly threadRef: ScopedThreadRef;
  readonly messageId: MessageId;
  readonly kind: ThreadPinKind;
}) => {
  const setPinned = useSetPinned();
  // The Tracker's subscription: one per thread, shared by every row.
  const pins = useThreadDecisions(props.threadRef)?.pinned;
  // Until the snapshot arrives, whether it is pinned is unknown: no button rather than a wrong one.
  if (pins === undefined) return null;
  const pinned = pins.some((pin) => pin.messageId === props.messageId);
  const label = pinned ? "Unpin this message" : "Pin this message";
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-label={label}
          onClick={() =>
            // The button stays in place, so focus stays on it; the snapshot flips its label.
            void setPinned(props.threadRef, props.messageId, !pinned, props.kind)
          }
        />
      }
      label={pinned ? "Unpin" : "Pin"}
    >
      {pinned ? <PinOffIcon className="size-3" /> : <PinIcon className="size-3" />}
    </SharedTooltipTrigger>
  );
};

/**
 * Fork (Message links): the turn fold (`runOf` names an entry's) and the superseded attempt that
 * hold a message's entry, by entry or message id; null when no loaded entry is it.
 */
export const foldsHolding = <Run extends string>(
  entries: ReadonlyArray<TimelineEntry>,
  messageId: string,
  runOf: (entryId: string) => Run | undefined,
): {
  readonly runId: Run | undefined;
  readonly attemptId: NonNullable<TimelineEntry["attempt"]>["id"] | undefined;
} | null => {
  const entry = entries.find(
    (candidate) =>
      candidate.id === messageId ||
      (candidate.kind === "message" && candidate.message.id === messageId),
  );
  if (entry === undefined) return null;
  const attemptId = entry.attempt?.status === "superseded" ? entry.attempt.id : undefined;
  return { runId: runOf(entry.id), attemptId };
};

/**
 * Runs the open thread's pending Pinned jump: pages history back until the message is loaded, then
 * goes to its row (or the fold that holds it) at once, and marks it landed. Gives up, saying so, when
 * the history runs out first.
 */
export const usePinnedJump = (input: {
  readonly threadKey: string;
  readonly entries: ReadonlyArray<TimelineEntry>;
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  readonly historyControls: MessagesTimelineHistoryControls | undefined;
  /**
   * Fork (Message links): whether the list has loaded, restored its position and synced the thread.
   * A link opens a thread not yet loaded, whose empty timeline must not read as "not in the chat".
   */
  readonly ready: boolean;
  /**
   * Goes to a row at once: releases follow, then brings the row near the top, where the minimap's
   * scroll does. Settles when it is there.
   */
  readonly scrollToRowIndex: (index: number) => Promise<void> | void;
  /** Fork (Message links): opens the turn or attempt fold holding a message; false if none did. */
  readonly openFoldHolding: (messageId: string) => boolean;
}) => {
  const { threadKey, entries, rows, historyControls, ready, scrollToRowIndex, openFoldHolding } =
    input;
  const jump = usePinnedJumpStore((state) =>
    state.jump?.threadKey === threadKey ? state.jump : null,
  );
  const end = usePinnedJumpStore((state) => state.end);
  const land = usePinnedJumpStore((state) => state.land);
  // Fork (Message links): a jump pending when the person leaves its thread ends.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds this timeline's entry in openJumpTimeline's registry until unmount
  useEffect(() => openJumpTimeline(threadKey), [threadKey]);
  // The pages asked for this jump, by the first loaded entry, so one page is asked for once, and
  // whether the last one asked began loading, so an error left from before it is not read as its.
  const requested = useRef<{ key: number; pages: Set<string>; started: boolean }>({
    key: 0,
    pages: new Set(),
    started: false,
  });
  const rowId = jump === null ? null : rowHoldingEntry(entries, rows, jump.messageId);
  // The jump that already tried to open a fold: one try, then it lands on the row that holds it.
  const unfolded = useRef(0);
  const holder = rows.find((row) => row.id === rowId);
  const folded = holder?.kind === "turn-fold" || holder?.kind === "attempt-fold";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls LegendList, an external imperative list, or asks for an earlier history page, once the jump's message is or is not loaded
  useLayoutEffect(() => {
    if (jump === null || !ready) return;
    if (rowId !== null) {
      if (folded && unfolded.current !== jump.key) {
        unfolded.current = jump.key;
        if (openFoldHolding(jump.messageId)) return;
      }
      end(jump.key);
      land(threadKey, rowId, scrollToRowIndex(rows.findIndex((row) => row.id === rowId)));
      return;
    }
    if (historyControls?.loading) {
      if (requested.current.key === jump.key) requested.current.started = true;
      return;
    }
    if (requested.current.key !== jump.key) {
      requested.current = { key: jump.key, pages: new Set(), started: false };
    }
    const loaded = entries.some((entry) => entry.id === jump.messageId);
    // As useThreadFindNavigation's page requests: a message not loaded is above the top, in a gap
    // an earlier jump left, or in a deferred turn fold (a page opens the newest folds a couple at a
    // time). One page per loaded page, then wait for it: its load starts (`loading`) only after a
    // render or more. A failed page is not asked again: the jump ends with its error.
    const deferredTurnKey = entries
      .flatMap((entry) => {
        const deferredWork =
          entry.kind === "work" ? entry.entry.projectedItem?.item.deferredWork : undefined;
        return deferredWork?.deferredTurn === true ? [deferredWork.cursor] : [];
      })
      .join("\n");
    const unloaded =
      historyControls?.hasMoreHistory ||
      (historyControls?.gaps?.length ?? 0) > 0 ||
      deferredTurnKey !== "";
    if (!loaded && historyControls !== undefined && unloaded) {
      // A page filling a gap leaves the first entry as it was, so the count tells the pages apart.
      const page = `${entries[0]?.id ?? "first"}:${entries.length}:${deferredTurnKey}`;
      if (!requested.current.pages.has(page)) {
        requested.current.pages.add(page);
        requested.current.started = false;
        historyControls.onLoadEarlier(jump.messageId);
        return;
      }
      if (!requested.current.started || historyControls.error === null) return;
    }
    end(jump.key);
    toastManager.add({
      type: "warning",
      title: "This message is not in the chat",
      description: historyControls?.error ?? "It may have been removed.",
    });
  }, [
    end,
    entries,
    folded,
    historyControls,
    jump,
    land,
    openFoldHolding,
    ready,
    rowId,
    rows,
    scrollToRowIndex,
    threadKey,
  ]);
};

/**
 * Fork (Message links): what a timeline row carries once a jump landed on it, an outline pulse
 * (`data-jump-landed`) and focus, so a keyboard or screen reader starts at the message.
 */
export const useJumpLanding = (rowId: string) => {
  const { routeThreadKey } = use(TimelineRowCtx);
  const landed = usePinnedJumpStore((state) =>
    state.landed?.threadKey === routeThreadKey && state.landed.rowId === rowId
      ? state.landed
      : null,
  );
  const ref = useRef<HTMLDivElement>(null);
  const landedKey = landed?.key ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the row a jump landed on, once per jump; the list may mount it only after the scroll reaches it
  useEffect(() => {
    if (landedKey !== null) ref.current?.focus({ preventScroll: true });
  }, [landedKey]);
  if (landed === null) return { ref };
  return {
    ref,
    tabIndex: -1,
    "data-jump-landed": landed.highlight ? "highlight" : "",
  };
};
