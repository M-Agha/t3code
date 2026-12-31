/* oxlint-disable t3code/no-untranslated-copy -- Fork-only English copy: upstream's translation catalogs have no entries for it, so wrapping it would change nothing on screen. Copy they do hold goes through gt`…` or <T>. FORK.md, "Translation". */
import { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ParkedContextRecord } from "@t3tools/contracts/composerContext";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  isUntravelledMessageId,
  THREAD_DECIDED_WITHOUT_ASKING_LIMIT,
  THREAD_DECISION_STALE_AFTER_MS,
  type ThreadDecidedWithoutAsking,
  type ThreadDecisionQuestion,
  type ThreadDecisionsSnapshot,
  type ThreadParkedItem,
  type ThreadDecisionsReadBack,
  type ThreadDecisionUnreadLine,
  type ThreadPinKind,
  type ThreadPinnedMessage,
} from "@t3tools/contracts/threadDecisions";
import type { ForkUse } from "@t3tools/contracts/phoneAlerts";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import {
  ArrowUpRightIcon,
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  MessageCircleQuestionIcon,
  PanelRightIcon,
  PencilLineIcon,
  XIcon,
} from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, mSource } from "gt-react";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import {
  createContext,
  Fragment,
  startTransition,
  type ReactNode,
  type RefObject,
  type KeyboardEvent,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";

import { collapseExpandedComposerCursor } from "~/composer-logic";
import { isEditableFocused } from "~/lib/editableFocus";
import { openAssistantCitation, sideChatParentId } from "~/lib/assistantCitationNavigation";
import { parkedContextRecord, parkedContextReference } from "~/lib/composerContextRecords";
import { formatInlineContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { readThreadShell } from "~/state/entities";
import { useComposerDraftStore } from "~/composerDraftStore";
import { countUse } from "~/forkUse";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { useRelativeTimeState } from "~/hooks/useRelativeTimeState";
import { useStableCallback } from "~/hooks/useStableCallback";
import ChatMarkdown from "~/components/ChatMarkdown";
import { RelativeTime } from "~/components/RelativeTime";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { COARSE_POINTER_BUTTON_TARGETS } from "~/lib/touchTargets";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Label } from "../ui/label";
import { Radio, RadioGroup } from "../ui/radio-group";
import { ScrollArea } from "../ui/scroll-area";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ComposerBanner } from "./ComposerBanner";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { glideCard } from "./cardGlide";
import type { ChatComposerHandle, ChatComposerProps } from "./ChatComposer";
import { OptionRadio } from "./ComposerPendingUserInputPanel";
import { useDecisionsPanelTab } from "./decisionsPanelTabStore";
import { usePinnedJumpStore } from "./pinnedJumpStore";
import {
  acceptsPick,
  answerLines,
  askingOf,
  ariaItemText,
  choicesToReview,
  citedQuote,
  decidedWithoutAskingByReply,
  decisionMessages,
  type DraftChoice,
  draftLineOf,
  draftedOption,
  DRAFT_PLAIN_TEXT,
  draftSummary,
  endsAtClosingFence,
  groupSelection,
  latestReplyOpenQuestions,
  lineEnd,
  neighbourOf,
  nextUndrafted,
  openQuestions,
  openQuestionsByReply,
  parkedChipRestorable,
  parkedIdsInDraft,
  plural,
  readParked,
  resolvedQuestions,
  unfinishedLabels,
  vetoInDraft,
  withLineReplaced,
  withoutLine,
} from "./threadDecisions.logic";
import { markdownPlainText } from "./timelineMinimapItems";

/** How the decision buttons reach the thread: an ordinary message, or a line added to the composer. */
export interface ThreadDecisionActions {
  readonly canOperate: boolean;
  /**
   * True once the composer took the text; failures are reported to the user. The composer takes
   * focus unless `focus` is false (the Tracker keeps it, so rows can be answered one after another).
   */
  readonly insert: (text: string, options?: { readonly focus?: boolean }) => boolean;
  /**
   * Sends the draft as the composer's send button does, so a busy run queues or steers as the user
   * set. Resolves true once sent or queued.
   */
  readonly sendDraft: () => Promise<boolean>;
  /** Puts the caret at the end of the draft's line in the composer; at the draft's end for null. */
  readonly focusLine: (line: string | null) => void;
  /** Takes the draft's line out of the composer. */
  readonly removeLine: (line: string) => void;
  /**
   * Puts `text` in place of the draft's line, the caret at its end, focusing the composer unless
   * `focus` is false; true once the draft held the line.
   */
  readonly replaceLine: (
    line: string,
    text: string,
    options?: { readonly focus?: boolean },
  ) => boolean;
  /**
   * The draft the composer shows. Its text changes at every key, so ChatView, which makes these
   * actions, never reads it: what draws it does (`useOfDraft`).
   */
  readonly draftTarget: ChatComposerProps["composerDraftTarget"];
  /**
   * The composer is answering T3's own pending question, so what it shows is that answer, not the
   * draft: the Tracker's line edits and Send draft wait.
   */
  readonly answeringPendingInput: boolean;
  /**
   * The composer edits a queued message, so a chip added now would change that message rather than
   * the draft: Parked's Add to draft waits, as `/park` does.
   */
  readonly editingQueuedRun: boolean;
  /** The open questions the composer's draft already closes, and how. */
  readonly inDraft: Readonly<Record<string, DraftChoice>>;
  /** Parked items as chips in the composer's draft (Add to draft): `useParkedDraft`. */
  readonly parked: {
    /** The items whose chips the thread's draft, or a queued message's open edit, holds: In draft. */
    readonly inDraft: ReadonlyArray<number>;
    /** Adds the item's chip at the draft's end without moving focus; true once the composer took it. */
    readonly attach: (item: { readonly id: number; readonly text: string }) => boolean;
  };
  /** Reopen, held for its Undo by ChatView (`useReopenWithUndo`), which outlives the panel. */
  readonly reopen: ReopenWithUndo;
  /** Dismiss, with its Undo toast, held by ChatView (`useDismissWithUndo`) for the same reason. */
  readonly dismiss: DismissWithUndo;
  /**
   * The user's newest message may answer the open questions and is not yet judged, nor its run over
   * (`questionsHeld`): the question card and the Tracker's open questions wait for it.
   */
  readonly questionsHeld: boolean;
}

export function useThreadDecisions(
  threadRef: ScopedThreadRef | null,
): ThreadDecisionsSnapshot | null {
  return (
    useEnvironmentQuery(
      threadRef === null
        ? null
        : serverEnvironment.threadDecisionsLive({
            environmentId: threadRef.environmentId,
            input: { threadId: threadRef.threadId },
          }),
    ).data ?? null
  );
}

/**
 * What `read` makes of the draft's text. The caller renders again only once that changes, so read the
 * least it draws.
 */
function useOfDraft<T>(
  target: ThreadDecisionActions["draftTarget"],
  read: (draft: string) => T,
): T {
  return useComposerDraftStore(
    useShallow((store) => read(store.getComposerDraft(target)?.prompt ?? "")),
  );
}

/**
 * The draft actions the Tracker needs from the composer. Kept out of ChatView's body so the callbacks
 * hold these inputs, never a render's thread state.
 */
export function useDraftActions(input: {
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly promptRef: RefObject<string>;
  /** The composer's send in flight, which `submit` starts. */
  readonly sendingRef: RefObject<Promise<void> | null>;
  readonly draftTarget: ChatComposerProps["composerDraftTarget"];
}): Pick<ThreadDecisionActions, "sendDraft" | "focusLine" | "removeLine" | "replaceLine"> {
  const { composerRef, promptRef, sendingRef, draftTarget } = input;
  const gt = useGT();
  const sendDraft = useStableCallback(async () => {
    const composer = composerRef.current;
    if (composer === null) return false;
    sendingRef.current = null;
    const submitted = composer.submit();
    // Every other refusal already told the user why.
    if (submitted === "blocked") {
      toastManager.add({
        type: "warning",
        title: gt`Not sent`,
        description: "The composer cannot send right now, so your draft is as it was.",
      });
    }
    if (submitted !== "sent") return false;
    try {
      await sendingRef.current;
      return true;
    } catch {
      // A failed send is T3's to report, and T3 puts the draft back.
      return false;
    }
  });
  // The draft from the store: while T3's own question is answered, the composer's prompt is that answer.
  const readDraft = () =>
    useComposerDraftStore.getState().getComposerDraft(draftTarget)?.prompt ?? "";
  const focusLine = useStableCallback((line: string | null) => {
    const composer = composerRef.current;
    const prompt = readDraft();
    const end = line === null ? null : lineEnd(prompt, line);
    if (end === null) composer?.focusAtEnd();
    else composer?.focusAt(collapseExpandedComposerCursor(prompt, end));
  });
  const removeLine = useStableCallback((line: string) => {
    const prompt = readDraft();
    const next = withoutLine(prompt, line);
    if (next === prompt) return;
    promptRef.current = next;
    useComposerDraftStore.getState().setPrompt(draftTarget, next);
    composerRef.current?.resetCursorState({ prompt: next, cursor: next.length });
  });
  const replaceLine = useStableCallback(
    (line: string, text: string, options?: { readonly focus?: boolean }) => {
      const replaced = withLineReplaced(readDraft(), line, text);
      if (replaced === null) return false;
      promptRef.current = replaced.draft;
      useComposerDraftStore.getState().setPrompt(draftTarget, replaced.draft);
      const cursor = collapseExpandedComposerCursor(replaced.draft, replaced.end);
      composerRef.current?.resetCursorState({ prompt: replaced.draft, cursor });
      // A frame later, as the composer's own replacements focus: the editor focused before it takes
      // the new text writes its old text back.
      if (options?.focus !== false) {
        window.requestAnimationFrame(() => {
          if (promptRef.current === replaced.draft) composerRef.current?.focusAt(cursor);
        });
      }
      return true;
    },
  );
  return { sendDraft, focusLine, removeLine, replaceLine };
}

/**
 * Fork (Parked): the composer's side of Parked: Add to draft, In draft, and the undo gate's item check
 * (ChatComposer's `parkedChipRestorable`). FORK.md, "Parked items".
 */
export function useParkedDraft(input: {
  readonly composerRef: RefObject<ChatComposerHandle | null>;
  readonly threadRef: ScopedThreadRef | null;
  /** The draft the composer shows: a queued message's edit while one is open. */
  readonly draftTarget: ChatComposerProps["composerDraftTarget"];
  /** The thread's own draft. */
  readonly threadDraftTarget: ChatComposerProps["composerDraftTarget"];
  readonly editingQueuedRun: boolean;
  readonly parked: ReadonlyArray<ThreadParkedItem> | undefined;
}): {
  readonly actions: ThreadDecisionActions["parked"];
  readonly chipRestorable: (record: ParkedContextRecord) => boolean;
} {
  const { composerRef, threadRef, draftTarget, threadDraftTarget } = input;
  const gt = useGT();
  // Add to draft puts the item's chip at the draft's end, as a dropped pull request goes in: its
  // record, which a send carries to the agent, then the text. Focus stays put, so several items can go
  // in one message. While the chip is there the item is locked (ThreadParked.tsx), so nothing
  // rewrites it.
  const attach = useStableCallback((item: { readonly id: number; readonly text: string }) => {
    // The Parked tab lists the active thread's items, so it has one.
    if (threadRef === null) return false;
    const record = parkedContextRecord(item, threadRef.threadId);
    const chip = `${formatInlineContextReference(parkedContextReference(record))} `;
    const store = useComposerDraftStore.getState();
    const draft = store.getComposerDraft(draftTarget);
    const held = draft?.parkedContexts ?? [];
    // After a closing code fence, a space would put the chip on the fence line (Sol round 3, S4).
    const ownLine = endsAtClosingFence(draft?.prompt ?? "");
    store.addParkedContexts(draftTarget, [record]);
    const inserted = composerRef.current?.insertTextAtEnd(ownLine ? `\n${chip}` : chip, {
      ensureLeadingBoundary: !ownLine,
      focus: false,
    });
    if (inserted === true) return true;
    store.setParkedContexts(draftTarget, held);
    toastManager.add({
      type: "error",
      title: gt`Unable to add to chat`,
      description: gt`The composer is busy; try again once it is ready.`,
    });
    return false;
  });
  // A chip in the thread's draft or in an open queued message's edit locks its item (R3): either
  // would send the words it holds.
  const inDraft = useComposerDraftStore(
    useShallow((store) => [
      ...new Set([
        ...parkedIdsInDraft(store.getComposerDraft(threadDraftTarget)),
        ...parkedIdsInDraft(store.getComposerDraft(draftTarget)),
      ]),
    ]),
  );
  const chipRestorable = useStableCallback((record: ParkedContextRecord) =>
    parkedChipRestorable(record, readParked(input.parked ?? []), input.editingQueuedRun),
  );
  return { actions: { inDraft, attach }, chipRestorable };
}

// Fork (Tundra on the phone): 44 px tall for a finger.
const OPTION_ROW =
  "group flex w-full items-start gap-2.5 rounded-md bg-transparent py-1.5 ps-2 text-start outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary/25 sm:ps-1.5 pointer-coarse:min-h-[44px] pointer-coarse:items-center";

/** One answer of the composer panel, drawn like T3's own question panel's option rows. */
function OptionRow(props: {
  readonly label: string;
  readonly ariaLabel: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onChoose: () => void;
  readonly preview?: ReactNode;
  /** An asked question's pick. */
  readonly recommended?: boolean;
  /** An asked question's option's number for the card's 1-5 keys. */
  readonly index?: number | undefined;
  /** The Tracker's name for the control, where focus goes after an action (`useFocusAfter`). */
  readonly control?: string | undefined;
}) {
  return (
    <div>
      <button
        type="button"
        aria-pressed={props.selected}
        aria-label={props.ariaLabel}
        disabled={props.disabled}
        onClick={props.onChoose}
        data-option-index={props.index}
        data-tracker-control={props.control}
        aria-keyshortcuts={props.index === undefined ? undefined : `${props.index}`}
        className={cn(
          OPTION_ROW,
          "min-w-0 flex-1",
          props.selected ? "text-foreground" : "text-foreground/70",
          props.disabled
            ? cn("cursor-not-allowed", !props.selected && "opacity-50")
            : "cursor-pointer hover:bg-muted/30",
        )}
      >
        <span className="pointer-events-none flex h-5 shrink-0 items-center">
          <OptionRadio checked={props.selected} />
        </span>
        <span className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">{props.label}</span>
        {props.recommended === true ? (
          <span className="shrink-0 text-xs text-tracker-pick">Recommended</span>
        ) : null}
        {props.index === undefined ? null : (
          <kbd className="shrink-0 font-mono text-xs text-muted-foreground">{props.index}</kbd>
        )}
      </button>
      {props.preview}
    </div>
  );
}

/** The question card's shown question (by label) and collapse, and the newest asking it has seen. */
interface QuestionCardView {
  readonly askedAt: string;
  readonly label: string;
  readonly collapsed: boolean;
}

// By thread, outside the card, which a send's hold unmounts. Ceiling: one entry per thread opened in a
// session, never pruned (drop a thread's entry when its view closes if it grows).
const useQuestionCardViews = create<Record<string, QuestionCardView>>()(() => ({}));

/**
 * On the card's own width (`ComposerBanner.Root` is the container), below what one row needs: the label
 * (32 px), One-way (60), three key words (90), a third for the question, the pager and three buttons
 * (224), and the space around them. In rem, so that it grows with the text.
 */
const NARROW_CARD_GONE = "pointer-coarse:@max-[36.5rem]:hidden";
/** The dots before what goes, and the copies beside Blocks: one width for the three, so nothing leaves before its copy shows. */
const NARROW_CARD_DOTS_GONE =
  "pointer-coarse:@max-[36.5rem]:*:data-[slot=composer-banner-separator]:hidden";
const NARROW_CARD_SHOWN = "hidden pointer-coarse:@max-[36.5rem]:inline-flex";
/** How long after the card opened a press still counts as the double tap's second, in ms: as long as a phone waits for one. */
const OPENING_MS = 400;
/** The closed card's inside is made this long after the thread has opened, or the card has closed, in ms. */
const MADE_AHEAD_MS = 1000;

/**
 * Which making of the card's inside is in the page; 0 while there is none. Made ahead, an opening only
 * lays it out; made anew after each closing, it opens at its top with its Context closed.
 */
const useMadeAhead = (collapsed: boolean): number => {
  // Counted for a closed card alone, as it is when this is drawn: a making that a tap overtook would else
  // throw away the inside of the card the tap has opened, in the middle of its glide.
  const [made, make] = useReducer((last: number) => (collapsed ? last + 1 : Math.max(last, 1)), 0);
  if (!collapsed && made === 0) make();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for the thread's opening or the card's glide to be over, which has no event
  useEffect(() => {
    if (!collapsed) return;
    // A transition: a tap or a key that comes while it is being made goes first.
    const timer = window.setTimeout(() => startTransition(make), MADE_AHEAD_MS);
    return () => window.clearTimeout(timer);
  }, [collapsed]);
  return made;
};

/** The composer's open questions, one at a time, built like T3's AskUserQuestion panel. */
function QuestionPanel(props: {
  readonly questions: readonly [ThreadDecisionQuestion, ...ThreadDecisionQuestion[]];
  /** Every open question, the earlier ones too: a draft line may close one of them with this one. */
  readonly open: ReadonlyArray<ThreadDecisionQuestion>;
  readonly earlier: number;
  readonly actions: ThreadDecisionActions;
  readonly onOpenPanel: () => void;
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
}) {
  const { questions, actions } = props;
  const gt = useGT();
  const toggleRef = useRef<HTMLButtonElement>(null);
  // The card starts closed (the owner's Q837). A newer asking that arrives while the card is on screen
  // leaves it open, on the new asking, if the question it showed is still open (now among the earlier
  // ones); otherwise, and for one that arrived while the card was unmounted, it starts over closed.
  const askedAt = questions.reduce((newest, q) => (q.askedAt > newest ? q.askedAt : newest), "");
  const [mountedAskedAt] = useState(askedAt);
  const threadKey = scopedThreadKey(props.threadRef);
  const stored = useQuestionCardViews((views) => views[threadKey]);
  const setView = (next: QuestionCardView) =>
    useQuestionCardViews.setState({ [threadKey]: { ...next, askedAt } });
  // By label, never index: answered questions leave the list as the snapshot updates.
  const view =
    stored !== undefined && askedAt <= stored.askedAt
      ? stored
      : stored !== undefined &&
          askedAt > mountedAskedAt &&
          !stored.collapsed &&
          props.open.some((q) => q.label === stored.label)
        ? { ...stored, askedAt }
        : { askedAt, label: questions[0].label, collapsed: true };
  const collapsed = view.collapsed;
  const made = useMadeAhead(collapsed);
  const setCurrentLabel = (label: string) => setView({ ...view, label });
  const setCollapsed = (next: boolean) => setView({ ...view, collapsed: next });
  // The open card's foot, or its last answer, stands where the closed row was, so a double tap's second
  // tap lands on it. Judged by when the press began, and a key's click (`detail` 0) always answers.
  const openedAt = useRef(-Infinity);
  const pressCameWithOpening = useRef(false);
  const question = questions.find((q) => q.label === view.label) ?? questions[0];
  const shownView = view === stored ? null : { askedAt, label: question.label, collapsed };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the view a newer asking first shows, so a later change to the earlier questions cannot move it
  useEffect(() => {
    if (shownView !== null) useQuestionCardViews.setState({ [threadKey]: shownView });
  }, [shownView, threadKey]);
  const index = questions.indexOf(question);
  const choice = actions.inDraft[question.label];
  const options = question.options;
  const optionsRef = useRef<HTMLDivElement>(null);
  // Keys 1-5, with focus in the card, move focus to that option, where Enter drafts it. In the card only:
  // the card claims them (`aria-keyshortcuts`), so upstream's type-to-focus (`isKeyClaimedInPath`) leaves
  // them alone there and still sends a digit typed elsewhere to the composer.
  const optionKeys =
    options === null || collapsed ? undefined : options.map((_, at) => `${at + 1}`).join(" ");
  const focusOption = (event: KeyboardEvent<HTMLDivElement>) => {
    if (optionKeys === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
    if (!/^[1-5]$/.test(event.key) || isEditableFocused(event.target)) return;
    const button = optionsRef.current?.querySelector<HTMLButtonElement>(
      `[data-option-index="${event.key}"]`,
    );
    if (button == null || button.disabled) return;
    event.preventDefault();
    button.focus();
  };
  // The card moves on to the next question and keeps focus on its row; with none left, the composer.
  const dismiss = () => {
    const next = neighbourOf(
      questions.map((q) => q.label),
      question.label,
    );
    actions.dismiss.start(props.threadRef, question);
    if (next === null) {
      actions.focusLine(null);
      return;
    }
    setCurrentLabel(next);
    toggleRef.current?.focus();
  };
  const advance = () => {
    const next = nextUndrafted(
      questions.map((q) => q.label),
      question.label,
      actions.inDraft,
    );
    if (next !== undefined) setCurrentLabel(next);
  };
  const yesToAll = answerLines(questions, "accept", actions.inDraft);
  const yesToAllInsert =
    yesToAll.length === 0 || !actions.canOperate
      ? undefined
      : () => {
          countUse("tracker-yes-to-all");
          actions.insert(yesToAll.join("\n"));
        };
  const goTo = (at: number) => {
    const target = questions[at];
    if (target !== undefined) setCurrentLabel(target.label);
  };
  const openTracker =
    props.earlier > 0 ? `Open Tracker (+${props.earlier} earlier)` : "Open Tracker";
  const toggleName = collapsed ? `Show ${question.label}` : `Hide ${question.label}`;
  // Fork (Tundra on the phone): the head is one row of 44 px, T3's own, and no control lies over its
  // label, so a tap meant to toggle the card never answers (FORK.md, "The question card on a phone").
  // Under 480 px what the row has no room for stands in the open card.
  const phone = useMediaQuery({ max: 480 });
  const stale = useQuestionStale(question);
  const drafted = choice !== undefined;
  const draftedRow = phone && collapsed && drafted;
  const staleRow = phone && collapsed && stale && !drafted;
  const dismissName = `Dismiss ${question.label} without answering (tells the agent nothing)`;
  const dismissing = actions.dismiss.isPending(props.threadRef, question);
  const several = questions.length > 1;
  // From 480 px up a finger's row can still be too narrow, as on an upright iPad beside the sidebar: then
  // the key words go, and with a stale or drafted question's controls the notes too (NARROW_CARD_GONE).
  const crowded = !phone && (several || stale);
  const badgeLeaves = question.oneWay && (phone || (crowded && (stale || drafted)));
  const goneWhenNarrow = crowded ? NARROW_CARD_GONE : undefined;
  // From two questions up, as the transcript mod draws its "yes to all": one Accept line per question
  // the draft leaves open, so it is disabled with nothing to add. Never on a closed card a finger opens.
  const answersInBulk = several ? (
    <Button
      size="xs"
      variant="ghost-muted"
      className={cn("me-1", collapsed && !phone && "pointer-coarse:hidden")}
      disabled={yesToAllInsert === undefined}
      aria-label="Yes to all (adds to your message)"
      onClick={yesToAllInsert}
    >
      Yes to all
    </Button>
  ) : null;
  const count = several ? (
    <ComposerBanner.Count>
      {index + 1}/{questions.length}
    </ComposerBanner.Count>
  ) : null;
  // Beside Drop and Keep they would leave a narrow closed row no question; the count stays.
  const arrowsLeave = collapsed && stale && !phone ? NARROW_CARD_GONE : undefined;
  const previous = several ? (
    <Button
      size="icon-xs"
      variant="ghost"
      className={arrowsLeave}
      aria-label={gt`Previous question`}
      disabled={index === 0}
      onClick={() => goTo(index - 1)}
    >
      <ChevronLeftIcon className="size-3.5" />
    </Button>
  ) : null;
  const next = several ? (
    <Button
      size="icon-xs"
      variant="ghost"
      className={arrowsLeave}
      aria-label={gt`Next question`}
      disabled={index === questions.length - 1}
      onClick={() => goTo(index + 1)}
    >
      <ChevronRightIcon className="size-3.5" />
    </Button>
  ) : null;
  const staleControls = stale ? (
    <StaleControls
      question={question}
      threadRef={props.threadRef}
      canOperate={actions.canOperate && !drafted}
      onDrop={dismiss}
    />
  ) : null;
  // At the end of the Context line it has the room for its name.
  const trackerNamed = phone && question.context !== null;
  const tracker = (
    <SharedTooltipTrigger
      render={
        <Button
          size={trackerNamed ? "xs" : "icon-xs"}
          variant={trackerNamed ? "ghost-muted" : "ghost"}
          aria-label={openTracker}
          onClick={props.onOpenPanel}
        />
      }
      label={openTracker}
    >
      {trackerNamed ? "Tracker" : null}
      <PanelRightIcon className="size-3.5" />
    </SharedTooltipTrigger>
  );
  // One collapse control under the whole row: FORK.md, "Questions and decisions", Display.
  return (
    <Collapsible
      open={!collapsed}
      onOpenChange={(open, { event }) => {
        if (open) {
          countUse("question-card-open");
          openedAt.current = event.timeStamp;
        }
        if (toggleRef.current) glideCard(toggleRef.current);
        setCollapsed(!open);
      }}
      data-thread-decision={question.label}
      role="group"
      aria-label={`Question ${question.label}`}
      aria-keyshortcuts={optionKeys}
      onKeyDown={focusOption}
    >
      <ComposerBanner.Row className="relative rounded-xl px-4 py-1.5 hover:bg-foreground/5 max-[480px]:min-h-[44px] max-[480px]:py-0 pointer-coarse:min-h-[44px] pointer-coarse:py-0 pointer-coarse:pe-2">
        <CollapsibleTrigger
          ref={toggleRef}
          aria-label={toggleName}
          title={
            collapsed ? "Show the question and its answers" : "Hide the question and its answers"
          }
          data-thread-decision-toggle={collapsed ? "collapsed" : "expanded"}
          className="absolute inset-0 cursor-pointer rounded-xl outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        />
        <ComposerBanner.Content
          className={cn(
            "pointer-events-none overflow-hidden",
            // The dot before the key words goes with them; the question's own stands in a wrapper.
            crowded && NARROW_CARD_DOTS_GONE,
          )}
        >
          <span className="shrink-0 font-medium text-foreground">{question.label}</span>
          {draftedRow ? (
            <>
              <ComposerBanner.Separator />
              <span className="flex shrink-0 items-center gap-1 text-tracker-draft">
                <CheckIcon aria-hidden className="size-3" />
                In draft
              </span>
            </>
          ) : null}
          {staleRow ? (
            <>
              <ComposerBanner.Separator />
              <span className="min-w-0 truncate text-warning-foreground">Stale: drop or keep?</span>
            </>
          ) : null}
          {question.keyWords === "" || (phone && collapsed) ? null : (
            <>
              <ComposerBanner.Separator />
              <span
                dir="auto"
                className={cn(
                  "min-w-0 truncate",
                  goneWhenNarrow,
                  // An asked question's key words are its title. On a phone they read as T3's header.
                  question.origin === "tool" && !phone
                    ? "font-medium text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {question.keyWords}
              </span>
            </>
          )}
          {question.oneWay && !phone ? (
            <OneWayBadge className={badgeLeaves ? NARROW_CARD_GONE : undefined} />
          ) : null}
          {collapsed && !staleRow ? (
            <>
              {/* In a wrapper the dot keeps its own margins, which Content takes from its children. */}
              {phone ? (
                <ComposerBanner.Separator />
              ) : (
                <span className="contents">
                  <ComposerBanner.Separator />
                </span>
              )}
              {/* One plain line, so the markdown's code ticks are dropped rather than shown raw. */}
              <span
                dir="auto"
                className={cn(
                  "min-w-0 flex-1 truncate text-secondary-label",
                  // Beside long key words it keeps a third of the row.
                  question.keyWords !== "" && "min-w-1/3",
                )}
              >
                {question.question.replaceAll("`", "")}
              </span>
            </>
          ) : null}
        </ComposerBanner.Content>
        <ComposerBanner.Actions
          className={cn(
            "pointer-events-none relative flex-nowrap gap-0 *:[button]:pointer-events-auto",
            COARSE_POINTER_BUTTON_TARGETS,
          )}
        >
          {phone ? (
            draftedRow ? null : (
              count
            )
          ) : (
            <>
              {drafted ? (
                <span className={cn("px-1.5 text-muted-foreground", !collapsed && goneWhenNarrow)}>
                  In draft
                </span>
              ) : null}
              {stale ? (
                <StaleNote className={!collapsed || drafted ? NARROW_CARD_GONE : undefined} />
              ) : null}
              {staleControls}
              {answersInBulk}
              {previous}
              {count}
              {next}
            </>
          )}
          <ComposerBanner.ToggleIcon expanded={!collapsed} />
          {phone ? null : tracker}
          {draftedRow ? null : (
            <ComposerBanner.Dismiss
              aria-label={dismissName}
              title={dismissName}
              disabled={!actions.canOperate || drafted || dismissing}
              onClick={dismiss}
            />
          )}
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
      <CollapsiblePanel
        // It glides instead (cardGlide.ts), and its inside stays in the page while closed (useMadeAhead).
        animate={false}
        keepMounted
        onPointerDownCapture={(event) => {
          pressCameWithOpening.current =
            event.pointerType !== "mouse" && event.timeStamp - openedAt.current < OPENING_MS;
        }}
        onClickCapture={(event) => {
          if (!pressCameWithOpening.current || event.detail === 0) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {made === 0 ? null : (
          <Fragment key={made}>
            <ComposerBanner.Scroll>
              <ComposerBanner.Body className="ps-6 pe-4 pb-1 wrap-anywhere sm:ps-5.5">
                {/* Every question, context, detail, reason and choice the fork shows renders raw HTML as
                written (parseRawHtml false): an agent's `feature/<key>-x` is text, not a tag to drop. */}
                <ChatMarkdown
                  parseRawHtml={false}
                  text={question.question}
                  cwd={props.cwd}
                  threadRef={props.threadRef}
                  lineBreaks
                  className="pt-0.5 text-foreground/85"
                />
                <AskedDetails
                  question={question}
                  cwd={props.cwd}
                  threadRef={props.threadRef}
                  notes={
                    badgeLeaves || stale ? (
                      <span
                        className={cn(
                          "me-2 items-center gap-2",
                          phone ? "inline-flex" : NARROW_CARD_SHOWN,
                        )}
                      >
                        {badgeLeaves ? <OneWayBadge /> : null}
                        {stale ? <StaleNote /> : null}
                      </span>
                    ) : null
                  }
                  contextEnd={phone ? tracker : null}
                />
                <div ref={optionsRef} className="-ms-2 mt-1.5 sm:-ms-1.5">
                  <QuestionChoices
                    question={question}
                    open={props.open}
                    actions={actions}
                    place="message"
                    onChosen={(moveOn) => {
                      if (moveOn) advance();
                    }}
                    cwd={props.cwd}
                    threadRef={props.threadRef}
                  />
                </div>
              </ComposerBanner.Body>
            </ComposerBanner.Scroll>
            {phone && (several || stale || question.context === null) ? (
              <div
                data-thread-decision-foot
                className={cn(
                  // One row; it wraps only where a large text, or every control at once, has no room.
                  "flex flex-wrap items-center ps-4 pe-4 pointer-coarse:pe-2",
                  COARSE_POINTER_BUTTON_TARGETS,
                )}
              >
                {/* First, so that it does not slide under the finger once Drop has gone. */}
                {answersInBulk}
                {staleControls}
                {/* The pager last, so that Next stays under the finger from question to question. */}
                <span className="ms-auto flex">
                  {question.context === null ? tracker : null}
                  {previous}
                  {next}
                </span>
              </div>
            ) : null}
          </Fragment>
        )}
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** An asked question's context (t3_question's `ask`), collapsed until shown. */
function AskedContext(props: {
  readonly text: string;
  /** A control at the end of its line: the card's Open Tracker on a phone. */
  readonly end?: ReactNode;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
}) {
  const [shown, setShown] = useState(false);
  const id = useId();
  return (
    <div className="-ms-2 mt-1 sm:-ms-1.5">
      <div
        className={
          props.end == null
            ? undefined
            : cn("flex items-center justify-between", COARSE_POINTER_BUTTON_TARGETS)
        }
      >
        <Button
          size="xs"
          variant="ghost-muted"
          aria-expanded={shown}
          aria-controls={id}
          onClick={() => setShown(!shown)}
        >
          {shown ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
          Context
        </Button>
        {props.end}
      </div>
      {shown ? (
        <div id={id}>
          <ChatMarkdown
            parseRawHtml={false}
            text={props.text}
            cwd={props.cwd}
            threadRef={props.threadRef}
            lineBreaks
            className="ps-2 pe-2 pb-1 text-xs text-foreground/80"
          />
        </div>
      ) : null}
    </div>
  );
}

function OneWayBadge(props: { readonly className?: string | undefined }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-sm bg-warning-surface px-1 text-xs font-medium text-warning-foreground",
        props.className,
      )}
    >
      One-way
    </span>
  );
}

const STALE_DAYS = THREAD_DECISION_STALE_AFTER_MS / 86_400_000;

/** Whether a question has been open long enough to ask Drop or Keep. */
function useQuestionStale(question: ThreadDecisionQuestion): boolean {
  // The snapshot says when; the page re-renders once its clock gets there.
  return useDeadlinePassed(question.staleAfter === null ? null : Date.parse(question.staleAfter));
}

/** An open question past its `staleAfter`, on the card and its Tracker row. */
function StaleNote(props: { readonly className?: string | undefined }) {
  return (
    <span className={cn("shrink-0 text-xs font-medium text-warning-foreground", props.className)}>
      stale?
    </span>
  );
}

/** A stale question's Drop, its Dismiss (`onDrop`), and Keep, N more days open. Neither reaches the agent. */
function StaleControls(props: {
  readonly question: ThreadDecisionQuestion;
  readonly threadRef: ScopedThreadRef;
  readonly canOperate: boolean;
  readonly onDrop: () => void;
}) {
  const { question, threadRef } = props;
  const keep = useAtomCommand(serverEnvironment.keepThreadDecision, { reportFailure: true });
  return (
    <>
      <Button
        size="xs"
        variant="ghost"
        disabled={!props.canOperate}
        aria-label={`Drop ${question.label}, stale (dismisses it; tells the agent nothing)`}
        onClick={props.onDrop}
      >
        Drop
      </Button>
      <Button
        size="xs"
        variant="ghost"
        disabled={!props.canOperate}
        aria-label={`Keep ${question.label} open for ${STALE_DAYS} more days`}
        onClick={() =>
          void keep({
            environmentId: threadRef.environmentId,
            input: { threadId: threadRef.threadId, label: question.label },
          })
        }
      >
        Keep
      </Button>
    </>
  );
}

/** An asked question's Blocks and its collapsed Context, under its question on the card and in the Tracker. */
function AskedDetails(props: {
  readonly question: ThreadDecisionQuestion;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
  /** Beside Blocks, on a card whose head has no room for them. */
  readonly notes?: ReactNode;
  readonly contextEnd?: ReactNode;
}) {
  const { question, notes = null } = props;
  return (
    <>
      {question.blocks === null && notes === null ? null : (
        <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">
          {notes}
          {question.blocks === null ? null : <span>Blocks: {question.blocks}</span>}
        </p>
      )}
      {question.context === null ? null : (
        <AskedContext
          key={question.label}
          text={question.context}
          end={props.contextEnd}
          cwd={props.cwd}
          threadRef={props.threadRef}
        />
      )}
    </>
  );
}

/**
 * A question's answers on the card and an asked question's Tracker row. Another answer rewrites the
 * question's own draft line in place; the drafted one again leaves it (Answer… goes to its line). A
 * line closing it with others ("go with your picks") is not its own to rewrite, so the answers wait.
 */
function QuestionChoices(props: {
  readonly question: ThreadDecisionQuestion;
  readonly open: ReadonlyArray<ThreadDecisionQuestion>;
  readonly actions: ThreadDecisionActions;
  /**
   * The card ("message": its 1-5 keys, the composer takes focus) or the Tracker ("draft": focus
   * stays in the panel, but Answer… goes to the composer to be typed).
   */
  readonly place: "message" | "draft";
  /**
   * After a first answer reached the draft; `advance` is false for Answer…, which waits for typing. Not
   * after a drafted answer is changed: the owner is still comparing them.
   */
  readonly onChosen?: (advance: boolean) => void;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
}) {
  const { question, actions, place } = props;
  const choice = actions.inDraft[question.label];
  const line = useOfDraft(actions.draftTarget, (draft) =>
    choice === undefined ? null : draftLineOf(draft, question, props.open),
  );
  // A drafted answer can be changed only through its own line, which T3's own question's answer hides.
  const disabled =
    !actions.canOperate ||
    (choice !== undefined && (line?.own !== true || actions.answeringPendingInput));
  // An asked question's options (t3_question's `ask`), stored the pick first, each drafting its own line.
  const drafted = useOfDraft(actions.draftTarget, (draft) =>
    choice === undefined ? null : draftedOption(draft, question),
  );
  const choose = (text: string, selected: boolean, advance: boolean) => {
    if (selected) {
      if (!advance && line !== null) actions.focusLine(line.line);
      return;
    }
    const focus = place === "message" || !advance;
    if (line?.own === true) {
      actions.replaceLine(line.line, text, { focus });
      return;
    }
    if (actions.insert(text, { focus })) props.onChosen?.(advance);
  };
  const markdown = (text: string) =>
    text === "" ? undefined : (
      <ChatMarkdown
        parseRawHtml={false}
        text={text}
        cwd={props.cwd}
        threadRef={props.threadRef}
        lineBreaks
        className="ps-9 pe-2 pb-1.5 text-xs text-foreground/70 sm:ps-8"
      />
    );
  const answerSelected = choice === "answer" && drafted === null;
  const effect = line?.own === true ? "replaces your answer" : `adds to your ${place}`;
  return (
    <>
      {question.options !== null ? (
        question.options.map((option, at) => {
          const recommended = option.label === question.pick;
          const selected = drafted === option.label;
          return (
            <OptionRow
              key={option.label}
              label={option.label}
              ariaLabel={`${question.label}: ${option.label}${recommended ? ", recommended" : ""} (${effect})`}
              selected={selected}
              disabled={disabled}
              recommended={recommended}
              index={place === "message" ? at + 1 : undefined}
              // The row's first answer, where focus lands after Remove or a neighbour's Dismiss.
              control={at === 0 ? "accept" : undefined}
              onChoose={() =>
                choose(decisionMessages.option(question, option.label), selected, true)
              }
              preview={markdown(
                [option.detail, recommended ? question.reason : undefined]
                  .filter((part) => part !== undefined && part !== "")
                  .join("\n\n"),
              )}
            />
          );
        })
      ) : question.pick === "" ? null : (
        <OptionRow
          label={`Accept: ${question.pick}`}
          ariaLabel={`Accept ${question.label}: ${question.pick} (${effect})`}
          selected={choice === "accept"}
          disabled={disabled}
          control="accept"
          onChoose={() => choose(decisionMessages.accept(question), choice === "accept", true)}
          preview={markdown(question.reason)}
        />
      )}
      <OptionRow
        label="Answer…"
        ariaLabel={
          place === "message"
            ? `Answer ${question.label} in the composer`
            : `Answer ${question.label} in your draft`
        }
        selected={answerSelected}
        disabled={disabled}
        control="answer"
        onChoose={() => choose(decisionMessages.answer(question), answerSelected, false)}
      />
      <OptionRow
        label="Not a decision"
        ariaLabel={
          place === "message"
            ? `Drop ${question.label} as not a decision (${effect})`
            : `${question.label} is not a decision (${effect})`
        }
        selected={choice === "drop"}
        disabled={disabled}
        onChoose={() => choose(decisionMessages.drop(question), choice === "drop", true)}
      />
    </>
  );
}

/** The composer panel: the latest reply's open questions, or nothing. */
export function threadDecisionsBannerItem(input: {
  readonly snapshot: ThreadDecisionsSnapshot | null;
  readonly actions: ThreadDecisionActions;
  readonly onOpenPanel: () => void;
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
}): ComposerBannerStackItem | null {
  if (input.actions.questionsHeld) return null;
  const [first, ...rest] = latestReplyOpenQuestions(input.snapshot);
  if (first === undefined) return null;
  return {
    id: "thread-decisions",
    variant: "info",
    // The panel draws its own header, so the notice row's icon and title are not used.
    icon: null,
    title: null,
    content: (
      // By thread: a switch keeps the composer mounted, and the card reads which askings came while it was.
      <QuestionPanel
        key={scopedThreadKey(input.threadRef)}
        questions={[first, ...rest]}
        open={openQuestions(input.snapshot)}
        earlier={(input.snapshot?.openCount ?? 0) - rest.length - 1}
        actions={input.actions}
        onOpenPanel={input.onOpenPanel}
        threadRef={input.threadRef}
        cwd={input.cwd}
      />
    ),
  };
}

function EmptyState(props: { readonly title: string; readonly description: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 p-6 text-center">
      <MessageCircleQuestionIcon aria-hidden className="size-6 text-muted-foreground/60" />
      <p className="text-sm font-medium">{props.title}</p>
      <p className="max-w-64 text-xs text-muted-foreground">{props.description}</p>
    </div>
  );
}

const CHIP_TONES = {
  open: "bg-warning-surface text-warning-foreground",
  draft: "bg-tracker-draft/12 text-tracker-draft",
  answered: "bg-accent text-foreground",
  dropped: "bg-muted text-secondary-foreground",
} as const;

/** A question's label, coloured by its state; the state is also said in words beside it or above it. */
function StateChip(props: { readonly label: string; readonly tone: keyof typeof CHIP_TONES }) {
  return (
    <span
      className={cn(
        "inline-flex h-4.5 shrink-0 items-center rounded-sm px-1 font-mono text-xs font-medium",
        CHIP_TONES[props.tone],
      )}
    >
      {props.label}
    </span>
  );
}

/** A line as it stands in the draft, in the draft colour. */
function DraftLineCode(props: { readonly line: string }) {
  return (
    <code className="min-w-0 truncate rounded-sm bg-tracker-draft/10 px-1 font-mono text-xs text-tracker-draft">
      {props.line}
    </code>
  );
}

/** Where focus goes after an action: a row, and its controls in order of preference. */
interface FocusTarget {
  readonly row: string;
  readonly controls: ReadonlyArray<string>;
}

/**
 * Moves focus after a Tracker action that replaces the clicked control (Accept becomes Edit, Remove
 * brings Accept back), so a keyboard user can go on to the next row. Rows carry `data-tracker-row`,
 * controls `data-tracker-control`.
 */
const FocusAfterContext = createContext<(target: FocusTarget) => void>(() => {});

function useFocusAfter(panelRef: RefObject<HTMLElement | null>) {
  // State, so that asking renders the panel: what the action changed can be the row's alone. Each request
  // is settled in that render, so one that finds no control moves no focus later.
  const [target, focusAfter] = useState<FocusTarget | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves DOM focus to a control the last action's re-render brought in
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (target === null || panel === null) return;
    // Focus that fell to the body with the clicked control is the panel's to move; anywhere else,
    // the user moved it.
    const active = panel.ownerDocument.activeElement;
    if (active !== null && active !== panel.ownerDocument.body && !panel.contains(active)) return;
    const row = panel.querySelector(`[data-tracker-row="${CSS.escape(target.row)}"]`);
    const named = target.controls.flatMap((control) => [
      ...(row?.querySelectorAll<HTMLElement>(`[data-tracker-control="${control}"]`) ?? []),
    ]);
    named.find((element) => !element.matches(":disabled"))?.focus();
  }, [panelRef, target]);
  return focusAfter;
}

/** The bar under the tabs: a tab's counts, and its mode's control. */
function StatusBar(props: { readonly children: ReactNode }) {
  return (
    <div
      data-tracker-row="status"
      className="flex min-h-9 shrink-0 items-center gap-1.5 border-b border-border px-4 py-1 text-xs text-muted-foreground"
    >
      {props.children}
    </div>
  );
}

function Dot() {
  return <span aria-hidden>·</span>;
}

/**
 * A reply's markdown as the chat renders an agent's reply, to cite: the reveal highlights a quote
 * only where it matches the rendered text, so marks go and raw HTML is parsed as the reply's is (a
 * `<key>` the reply drops is dropped here too, though the Tracker shows it).
 */
const replyQuote = (markdown: string) => markdownPlainText(markdown);

/**
 * Shows a reply in the chat, through the same reveal a quote's citation uses; `quote` is the reply's
 * text as rendered (`replyQuote`). A quote that renders to nothing (`- <br>`) is no citation, and an
 * asking's reply has none to quote, so the reply is shown by the message-level jump a Pinned row of
 * yours takes.
 */
function useShowReply(threadRef: ScopedThreadRef, counted: ForkUse = "tracker-show") {
  const navigate = useNavigate();
  const startJump = usePinnedJumpStore((state) => state.start);
  return (messageId: MessageId, quote: string) => {
    countUse(counted);
    if (quote === "") {
      startJump(scopedThreadKey(threadRef), messageId);
      return;
    }
    const text = citedQuote(quote);
    openAssistantCitation(
      navigate,
      {
        version: 1,
        environmentId: threadRef.environmentId,
        threadId: threadRef.threadId,
        messageId,
        text,
        // No real offsets or context: the reveal then finds a quote that occurs once in the reply.
        start: 0,
        end: text.length,
        prefix: "",
        suffix: "",
      },
      sideChatParentId(readThreadShell(threadRef)),
    );
  };
}

/**
 * A reply group's heading: which reply, its age, and a button that shows it in the chat. A group
 * recorded through t3_question, one asked through it whose run has no reply to show
 * (`askedInRunReply`), or one whose reply did not travel with a move (FORK.md, "Tracker rows on a
 * handoff"), has no message to show (`onShow` undefined).
 */
function ReplyHeading(props: {
  readonly title: string;
  readonly at: string;
  readonly onShow: (() => void) | undefined;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex min-h-8 items-center gap-1.5 ps-4 pe-3 pt-3 text-xs text-muted-foreground">
      <span className="font-medium text-foreground/80">{props.title}</span>
      <Dot />
      <RelativeTime timestamp={props.at} />
      {props.onShow === undefined ? null : (
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`Show the ${props.title.toLowerCase()} in the chat`}
              onClick={props.onShow}
            />
          }
          label="Show in the chat"
        >
          <ArrowUpRightIcon />
        </SharedTooltipTrigger>
      )}
      {props.children === undefined ? null : <span className="ms-auto">{props.children}</span>}
    </div>
  );
}

/** "Pick: <pick>." and the reason, in the pick colour; nothing for a question without a pick. */
function PickLine(props: { readonly question: ThreadDecisionQuestion }) {
  const { question } = props;
  if (question.pick === "") return null;
  return (
    <div className="mt-1 text-xs text-muted-foreground wrap-anywhere">
      <span className="font-medium text-tracker-pick">Pick: {question.pick}.</span>{" "}
      {/* Inline, so the reason runs on after the pick as one paragraph. */}
      <ChatMarkdown
        parseRawHtml={false}
        text={question.reason}
        cwd={undefined}
        className="inline text-xs [&_p]:inline"
      />
    </div>
  );
}

function QuestionBody(props: { readonly question: ThreadDecisionQuestion }) {
  const { question } = props;
  return (
    <>
      <ChatMarkdown
        text={question.question}
        cwd={undefined}
        lineBreaks
        parseRawHtml={false}
        className="mt-1 text-sm"
      />
      <PickLine question={question} />
    </>
  );
}

/**
 * An open question in the Questions tab: its answers, or its line once the draft holds one. A question
 * asked through t3_question's `ask`, with options or without, draws its answers, Blocks and Context as
 * the card does, and keeps them once drafted, so another answer rewrites its line.
 */
function QuestionRow(props: {
  readonly question: ThreadDecisionQuestion;
  readonly open: ReadonlyArray<ThreadDecisionQuestion>;
  /** The labels of the rows the tab shows, in order. */
  readonly order: ReadonlyArray<string>;
  readonly actions: ThreadDecisionActions;
  readonly threadRef: ScopedThreadRef;
}) {
  const { question, actions } = props;
  const gt = useGT();
  const focusAfter = useContext(FocusAfterContext);
  const drafted = actions.inDraft[question.label] !== undefined;
  const stale = useQuestionStale(question);
  const line = useOfDraft(actions.draftTarget, (draft) =>
    drafted ? draftLineOf(draft, question, props.open) : null,
  );
  // Accept and Not a decision keep focus in the panel, on the row's Edit once it is drafted.
  const answer = (text: string) => {
    if (actions.insert(text, { focus: false })) {
      focusAfter({ row: question.label, controls: ["edit", "edit-in-composer"] });
    }
  };
  const draftedLine = (
    <div className="mt-1.5 flex min-w-0 items-center gap-1">
      {line === null ? null : <DraftLineCode line={line.line} />}
      <span className="ms-auto flex shrink-0 items-center">
        {line?.own ? (
          <>
            <Button
              size="xs"
              variant="ghost"
              disabled={actions.answeringPendingInput}
              data-tracker-control="edit"
              aria-label={`Edit ${question.label}'s line in the composer`}
              onClick={() => actions.focusLine(line.line)}
            >
              {/* The catalogs hold "Edit", "Remove" and "Review" as JSX only, so <T>, not gt`…`. */}
              <T>Edit</T>
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={actions.answeringPendingInput}
              aria-label={`Remove ${question.label}'s line from your draft`}
              onClick={() => {
                actions.removeLine(line.line);
                focusAfter({ row: question.label, controls: ["accept", "answer"] });
              }}
            >
              <T>Remove</T>
            </Button>
          </>
        ) : (
          <Button
            size="xs"
            variant="ghost"
            disabled={actions.answeringPendingInput}
            data-tracker-control="edit-in-composer"
            aria-label={`Edit the line that answers ${question.label} in the composer`}
            onClick={() => actions.focusLine(line?.line ?? null)}
          >
            Edit in composer
          </Button>
        )}
      </span>
    </div>
  );
  const dismissRow = () => {
    actions.dismiss.start(props.threadRef, question);
    // The row leaves with the snapshot; its neighbour takes focus, or the composer, as the card.
    const next = neighbourOf(props.order, question.label);
    if (next === null) {
      actions.focusLine(null);
      return;
    }
    focusAfter({ row: next, controls: ["accept", "answer", "edit", "edit-in-composer"] });
  };
  const dismiss = (
    <Button
      size="xs"
      variant="ghost"
      className="ms-auto"
      disabled={!actions.canOperate || actions.dismiss.isPending(props.threadRef, question)}
      aria-label={`Dismiss ${question.label} without answering (tells the agent nothing)`}
      onClick={dismissRow}
    >
      {gt`Dismiss`}
    </Button>
  );
  return (
    <li
      className="border-b border-border px-4 py-2.5"
      data-thread-decision={question.label}
      data-tracker-row={question.label}
    >
      <div className="flex min-h-5 items-center gap-2">
        <StateChip label={question.label} tone={drafted ? "draft" : "open"} />
        <span className="min-w-0 truncate text-xs text-muted-foreground">{question.keyWords}</span>
        {question.oneWay ? <OneWayBadge /> : null}
        {drafted ? (
          <span className="ms-auto shrink-0 text-xs font-medium text-tracker-draft">In draft</span>
        ) : (
          <span className="ms-auto flex shrink-0 items-center">
            {stale ? (
              <>
                <StaleNote />
                <StaleControls
                  question={question}
                  threadRef={props.threadRef}
                  canOperate={
                    actions.canOperate && !actions.dismiss.isPending(props.threadRef, question)
                  }
                  onDrop={dismissRow}
                />
              </>
            ) : null}
          </span>
        )}
      </div>
      {question.origin === "tool" ? (
        <>
          <ChatMarkdown
            parseRawHtml={false}
            text={question.question}
            cwd={undefined}
            lineBreaks
            className="mt-1 text-sm"
          />
          <AskedDetails question={question} cwd={undefined} threadRef={props.threadRef} />
          <div className="-ms-2 mt-1">
            <QuestionChoices
              question={question}
              open={props.open}
              actions={actions}
              place="draft"
              cwd={undefined}
              threadRef={props.threadRef}
            />
          </div>
          {drafted ? draftedLine : <div className="mt-1 flex justify-end">{dismiss}</div>}
        </>
      ) : (
        <>
          <QuestionBody question={question} />
          {drafted ? (
            draftedLine
          ) : (
            // On a phone the row wraps, and a 28 px button takes 44 px of a finger.
            <div className="-ms-2 mt-1 flex flex-wrap items-center pointer-coarse:gap-y-4">
              {question.pick === "" ? null : (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={!actions.canOperate}
                  data-tracker-control="accept"
                  aria-label={`Accept ${question.label}: ${question.pick} (adds to your draft)`}
                  onClick={() => answer(decisionMessages.accept(question))}
                >
                  <span className="font-medium text-tracker-pick">Accept: {question.pick}</span>
                </Button>
              )}
              <Button
                size="xs"
                variant="ghost"
                disabled={!actions.canOperate}
                data-tracker-control="answer"
                aria-label={`Answer ${question.label} in your draft`}
                onClick={() => actions.insert(decisionMessages.answer(question))}
              >
                Answer…
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={!actions.canOperate}
                aria-label={`${question.label} is not a decision (adds to your draft)`}
                onClick={() => answer(decisionMessages.drop(question))}
              >
                Not a decision
              </Button>
              {dismiss}
            </div>
          )}
        </>
      )}
    </li>
  );
}

/** A question in Select mode: the whole row toggles it; one the draft holds cannot be selected. */
function SelectableRow(props: {
  readonly question: ThreadDecisionQuestion;
  readonly drafted: boolean;
  readonly selected: boolean;
  readonly onToggle: () => void;
}) {
  const { question, drafted, selected } = props;
  return (
    <li data-thread-decision={question.label}>
      <label
        className={cn(
          "grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 border-b border-border py-2.5 pe-4",
          drafted ? "cursor-default" : "cursor-pointer",
          selected ? "border-s-2 border-s-ring bg-accent ps-3.5" : "ps-4",
        )}
      >
        <Checkbox
          className="mt-0.5"
          checked={selected}
          disabled={drafted}
          aria-label={
            drafted ? `${question.label} is already in your draft` : `Select ${question.label}`
          }
          onCheckedChange={props.onToggle}
        />
        <div className="min-w-0">
          <div className="flex min-h-5 items-center gap-2">
            <StateChip label={question.label} tone={drafted ? "draft" : "open"} />
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {question.keyWords}
            </span>
            {drafted ? (
              <span className="ms-auto shrink-0 text-xs font-medium text-tracker-draft">
                In draft
              </span>
            ) : null}
          </div>
          <QuestionBody question={question} />
        </div>
      </label>
    </li>
  );
}

type BulkChoice = "accept" | "drop";

/** Select mode's dock: what the selection adds, shown against the whole draft, and one Add. */
function SelectDock(props: {
  readonly selected: ReadonlyArray<ThreadDecisionQuestion>;
  readonly actions: ThreadDecisionActions;
  readonly onClear: () => void;
  readonly onAdded: () => void;
}) {
  const { selected, actions } = props;
  const [choice, setChoice] = useState<BulkChoice>("accept");
  const added = answerLines(selected, choice, actions.inDraft);
  const skipped = choice === "accept" ? selected.filter((question) => question.pick === "") : [];
  const existing = useOfDraft(actions.draftTarget, (draft) =>
    draft.split("\n").filter((line) => line.trim() !== ""),
  );
  const replies = new Set(selected.map(askingOf)).size;
  const previewRef = useRef<HTMLDivElement>(null);
  const addedKey = added.join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the capped preview to the lines this action adds, which come last
  useLayoutEffect(() => {
    const preview = previewRef.current;
    // Nothing to add, nothing to show.
    if (preview !== null && addedKey !== "") preview.scrollTop = preview.scrollHeight;
  }, [addedKey, previewRef]);
  const add = () => {
    if (actions.insert(added.join("\n"), { focus: false })) props.onAdded();
  };
  return (
    <section
      aria-label={`Answer ${plural(selected.length, "selected question")}`}
      className="shrink-0 border-t border-border bg-muted px-4 pt-2.5 pb-3"
    >
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{selected.length} selected</span>
        <Dot />
        <span>from {plural(replies, "reply", "replies")}</span>
        <Button
          size="xs"
          variant="ghost"
          className="ms-auto"
          disabled={selected.length === 0}
          onClick={props.onClear}
        >
          Clear
        </Button>
      </div>
      <RadioGroup
        aria-label="Answer the selected questions with"
        value={choice}
        onValueChange={(value) => setChoice(value === "drop" ? "drop" : "accept")}
        className="mt-2 flex-row"
      >
        <Label className="cursor-pointer">
          <Radio value="accept" />
          Accept picks
        </Label>
        <Label className="cursor-pointer">
          <Radio value="drop" />
          Not a decision
        </Label>
      </RadioGroup>
      {existing.length + added.length === 0 ? null : (
        <div
          ref={previewRef}
          role="group"
          // Focusable, so the capped preview scrolls from the keyboard too.
          tabIndex={0}
          aria-label="Your draft after this action"
          className="mt-2.5 max-h-24 overflow-y-auto rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs leading-relaxed text-muted-foreground wrap-anywhere"
        >
          {existing.map((line, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- draft lines can repeat; their order is their identity
            <div key={`existing-${index}`} className="grid grid-cols-[1rem_minmax(0,1fr)]">
              <span />
              <span>{line}</span>
            </div>
          ))}
          {added.map((line) => (
            <div key={line} className="grid grid-cols-[1rem_minmax(0,1fr)] text-foreground">
              <span className="text-tracker-draft">
                <span aria-hidden>+</span>
                <span className="sr-only">Adds </span>
              </span>
              <span>{line}</span>
            </div>
          ))}
        </div>
      )}
      {skipped.length === 0 ? null : (
        <p className="mt-1.5 text-xs text-muted-foreground">
          Skipped, no pick: {skipped.map((question) => question.label).join(", ")}
        </p>
      )}
      <div className="mt-2.5 flex items-center gap-2">
        <Button size="sm" disabled={added.length === 0 || !actions.canOperate} onClick={add}>
          Add {added.length} to draft
        </Button>
        <span className="ms-auto text-xs text-muted-foreground">Send from the draft bar</span>
      </div>
    </section>
  );
}

const replyTitle = (index: number) => (index === 0 ? "Latest reply" : "Earlier reply");
// A group whose reply did not travel with a move: the chat here does not hold it, and it is older than
// every reply that did (FORK.md, "Tracker rows on a handoff").
const UNTRAVELLED_TITLE = "Reply from before the move";
// A group the agent asked or recorded through t3_question: no reply holds it.
const askedTitle = (index: number) => (index === 0 ? "Latest asking" : "Earlier asking");

/**
 * The one-time read-back (MAIN-129), on this click only: the judge reads the messages from before it
 * took over, on the server, its progress in the snapshot on every client. `useReadBackOutcome`, which
 * outlives this bar, toasts the end; `heldFocusRef` tells it whether this bar had focus as it went.
 */
function ReadBackBar(props: {
  readonly threadRef: ScopedThreadRef;
  readonly count: number;
  readonly readBack: ThreadDecisionsReadBack | null;
  readonly heldFocusRef: RefObject<boolean>;
}) {
  const { threadRef, readBack, heldFocusRef } = props;
  const countId = useId();
  const barRef = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads DOM focus as the bar leaves the document (the cleanup runs before the removal), for the panel's end-of-run focus move
  useLayoutEffect(() => {
    const bar = barRef.current;
    heldFocusRef.current = false;
    return () => {
      heldFocusRef.current = bar?.contains(bar.ownerDocument.activeElement) ?? false;
    };
  }, [heldFocusRef]);
  const [starting, setStarting] = useState(false);
  const canRun = useAtomValue(
    serverEnvironment.readBackThreadDecisions.permissionAtom(threadRef.environmentId),
  );
  const start = useAtomCommand(serverEnvironment.readBackThreadDecisions);
  const running = readBack?.running === true;
  const busy = starting || running;
  const onClick = () => {
    // Kept focusable while busy (`aria-disabled`), so the click is dropped here.
    if (busy) return;
    setStarting(true);
    void start({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    }).then((result) => {
      setStarting(false);
      if (result._tag === "Success") return;
      toastManager.add({
        type: "error",
        title: "Could not read your earlier messages",
        description:
          thrownErrorMessage(squashAtomCommandFailure(result), mSource) ?? "Nothing was changed.",
      });
    });
  };
  return (
    <div
      ref={barRef}
      data-tracker-row="read-back"
      className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 border-b border-border px-4 py-1 text-xs text-muted-foreground"
    >
      <span id={countId} className="min-w-0">
        {plural(props.count, "question")} asked before the judge took over
      </span>
      <Button
        size="xs"
        variant="ghost"
        className="ms-auto shrink-0"
        data-tracker-control="read-back"
        disabled={!canRun}
        aria-disabled={busy || undefined}
        aria-describedby={countId}
        onClick={onClick}
      >
        {busy ? "Checking earlier messages…" : "Check earlier messages"}
      </Button>
      {/* In the accessibility tree while empty, so its first line is announced. */}
      <span role="status" className="w-full min-w-0 empty:sr-only">
        {running
          ? `${readBack.read} of ${plural(readBack.total, "message")} read`
          : readBack?.error == null
            ? null
            : `Last check failed: ${readBack.error}`}
      </span>
    </div>
  );
}

/**
 * Toasts how a read-back ended, on every client that watched it run, and keeps focus in the Tracker
 * when the bar that had this client's focus goes away with it (`barFocusRef`); focus anywhere else,
 * the body included, is the user's. Held by the panel, which a tab switch keeps.
 */
function useReadBackOutcome(
  readBack: ThreadDecisionsReadBack | null,
  panelRef: RefObject<HTMLElement | null>,
  barFocusRef: RefObject<boolean>,
) {
  const wasRunning = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- toasts a server-side run's end, seen as a snapshot change, and moves the focus its bar took with it
  useEffect(() => {
    const running = readBack?.running === true;
    const ended = wasRunning.current && !running;
    wasRunning.current = running;
    if (!ended || readBack === null) return;
    if (readBack.error === null) {
      toastManager.add({
        title: `Read your earlier messages: ${plural(readBack.closed, "question")} closed`,
      });
    } else {
      toastManager.add({
        type: "error",
        title: "Could not read your earlier messages",
        description: readBack.error,
      });
    }
    const panel = panelRef.current;
    const held = barFocusRef.current;
    barFocusRef.current = false;
    if (!held || panel === null) return;
    const active = panel.ownerDocument.activeElement;
    if (active !== null && active !== panel.ownerDocument.body) return;
    // Select when questions remain, else the Questions tab.
    (
      panel.querySelector<HTMLElement>(
        '[data-tracker-row="status"] [data-tracker-control="select"]',
      ) ?? panel.querySelector<HTMLElement>('[data-tracker-control="questions"]')
    )?.focus();
  }, [readBack, panelRef, barFocusRef]);
}

/**
 * Reply lines starting with a label that neither the pattern nor the finder could read (FORK.md, "Label
 * lines the pattern cannot read"), and lines naming another pick than an asked question's card, each with
 * its reply's age, Show in the chat and Dismiss. Each list scrolls past a few rows, so lines that never
 * clear cannot push the questions out of the panel.
 */
function UnreadLinesBar(props: {
  readonly threadRef: ScopedThreadRef;
  readonly lines: ReadonlyArray<ThreadDecisionUnreadLine>;
  readonly canOperate: boolean;
  readonly onShow: (line: ThreadDecisionUnreadLine) => void;
}) {
  const headingId = useId();
  const focusAfter = useContext(FocusAfterContext);
  const dismissLine = useAtomCommand(serverEnvironment.dismissThreadDecisionUnreadLine, {
    reportFailure: true,
  });
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const keyOf = (line: ThreadDecisionUnreadLine) =>
    `unread-line:${line.messageId}:${line.lineNumber}`;
  // Two kinds, each its own section with its own wording: a line no reading took, and one that restates
  // a question asked through t3_question with another pick than its card (FORK.md, "Asked through
  // t3_question"), which was read and is not a question the Tracker missed.
  const unreadable = props.lines.filter((line) => line.kind === "unreadable");
  const otherPick = props.lines.filter((line) => line.kind === "otherPick");
  const otherPickLabels = [...new Set(otherPick.map((line) => line.label))];
  // In the order shown, for the neighbour that takes focus after a Dismiss.
  const shown = [...unreadable, ...otherPick];
  const dismiss = (line: ThreadDecisionUnreadLine) => {
    const key = keyOf(line);
    const next = neighbourOf(shown.map(keyOf), key);
    setPending((current) => new Set(current).add(key));
    void dismissLine({
      environmentId: props.threadRef.environmentId,
      input: {
        threadId: props.threadRef.threadId,
        messageId: line.messageId,
        lineNumber: line.lineNumber,
      },
    }).then((result) => {
      setPending((current) => {
        const rest = new Set(current);
        rest.delete(key);
        return rest;
      });
      // A failed dismiss was reported, and the row stays with its focus.
      if (result._tag !== "Success") return;
      // The next row's Dismiss (else the one before's) takes focus, or the Questions tab.
      focusAfter(
        next === null
          ? { row: "tabs", controls: ["questions"] }
          : { row: next, controls: ["dismiss"] },
      );
    });
  };
  const unreadableHeading = `Could not read ${plural(unreadable.length, "label line")}`;
  const otherPickHeading =
    otherPickLabels.length === 1
      ? `${otherPickLabels[0]} here names another pick than its card`
      : `${otherPickLabels.join(", ")} here name another pick than their cards`;
  const groups = [
    {
      kind: "unreadable",
      lines: unreadable,
      heading: unreadableHeading,
      // The heading counts the lines already.
      announced: unreadableHeading,
      advice:
        "No question could be read from these lines. If one only reports on a question, dismiss it. If one asks you something, answer it in the chat and dismiss it, or ask the agent to ask it again, which clears it.",
    },
    {
      kind: "otherPick",
      lines: otherPick,
      heading: otherPickHeading,
      // The heading names labels, not lines: the count makes a second line of a warned label heard.
      announced: `${otherPickHeading}, ${plural(otherPick.length, "line")}`,
      advice:
        otherPick.length === 1
          ? "This line changed nothing: the card keeps the pick it was asked with. If the agent meant this pick, ask it to ask the question again, which clears the warning; otherwise dismiss it. Answering the question ends it too."
          : "These lines changed nothing: each card keeps the pick it was asked with. If the agent meant a line's pick, ask it to ask that question again, which clears the warning; otherwise dismiss the line. Answering a question ends its warnings too.",
    },
  ].filter((group) => group.lines.length > 0);
  // One shape whether or not lines warn: the live region stays mounted, so the first warning is announced.
  return (
    <>
      <span role="status" className="sr-only">
        {groups.length === 0 ? null : groups.map((group) => group.announced).join(". ")}
      </span>
      {groups.map((group) => (
        <section
          key={group.kind}
          aria-labelledby={`${headingId}-${group.kind}`}
          data-tracker-row={group.kind === "unreadable" ? "unread-lines" : "other-pick-lines"}
          className="shrink-0 border-b border-border bg-warning-surface px-4 py-1.5 text-xs text-warning-foreground"
        >
          <p id={`${headingId}-${group.kind}`} className="font-medium">
            {group.heading}
          </p>
          <p>{group.advice}</p>
          <ul className="mt-1 max-h-32 overflow-y-auto">
            {group.lines.map((line) => (
              <li
                key={keyOf(line)}
                data-tracker-row={keyOf(line)}
                className="flex min-h-7 items-center gap-1.5"
              >
                <span className="min-w-0 flex-1 wrap-anywhere">{line.line}</span>
                <RelativeTime timestamp={line.createdAt} />
                <SharedTooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      data-tracker-control="show"
                      aria-label={`Show the reply with ${line.label}'s line in the chat`}
                      onClick={() => props.onShow(line)}
                    />
                  }
                  label="Show in the chat"
                >
                  <ArrowUpRightIcon />
                </SharedTooltipTrigger>
                <SharedTooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      data-tracker-control="dismiss"
                      disabled={!props.canOperate || pending.has(keyOf(line))}
                      aria-label={`Dismiss the warning about ${line.label}'s line (tells the agent nothing)`}
                      onClick={() => dismiss(line)}
                    />
                  }
                  label="Dismiss"
                >
                  <XIcon />
                </SharedTooltipTrigger>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function QuestionsTab(props: {
  readonly threadRef: ScopedThreadRef;
  readonly snapshot: ThreadDecisionsSnapshot | null;
  readonly actions: ThreadDecisionActions;
  readonly selecting: boolean;
  readonly onSelecting: (selecting: boolean) => void;
  readonly readBackFocusRef: RefObject<boolean>;
}) {
  const gt = useGT();
  const { actions, selecting } = props;
  const showReply = useShowReply(props.threadRef);
  const focusAfter = useContext(FocusAfterContext);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const groups = openQuestionsByReply(props.snapshot);
  const shownLabels = groups.flatMap((group) => group.items.map((question) => question.label));
  const open = openQuestions(props.snapshot);
  const readBackCount = props.snapshot?.readBackCount ?? 0;
  const readBack = props.snapshot?.readBack ?? null;
  // Offered outside Select mode, which has its own bar; while it runs, kept whatever else changes. The
  // second child in every branch below (`null` holds the status bar's place), so React keeps the one bar,
  // with its focus and live region, while the run closes the last open question or a send holds them.
  const readBackBar =
    readBack?.running === true || (!selecting && readBackCount > 0) ? (
      <ReadBackBar
        threadRef={props.threadRef}
        count={readBackCount}
        readBack={readBack}
        heldFocusRef={props.readBackFocusRef}
      />
    ) : null;
  // The third child in every branch below, after the read-back bar's place.
  const unreadLinesBar = (
    <UnreadLinesBar
      threadRef={props.threadRef}
      lines={props.snapshot?.unreadLines ?? []}
      canOperate={actions.canOperate}
      // From the label on, of the line as rendered: parsed whole, so its bold marks pair up.
      onShow={(line) => {
        const text = replyQuote(line.line);
        showReply(MessageId.make(line.messageId), text.slice(text.indexOf(line.label)));
      }}
    />
  );
  // A selection ends with Select mode, however it ends.
  if (!selecting && selected.size > 0) setSelected(new Set());
  if (actions.questionsHeld) {
    return (
      <>
        {null}
        {readBackBar}
        {unreadLinesBar}
        <EmptyState
          title="Reading your message"
          description="Open questions come back once your message is checked against them, or once the reply is done."
        />
      </>
    );
  }
  if (groups.length === 0) {
    return (
      <>
        {null}
        {readBackBar}
        {unreadLinesBar}
        <EmptyState
          title="No open questions"
          description="Questions an agent asks at the end of a reply, as Q-labelled lines, appear here until you answer them."
        />
      </>
    );
  }
  const drafted = (question: ThreadDecisionQuestion) =>
    actions.inDraft[question.label] !== undefined;
  const inDraftCount = open.filter(drafted).length;
  // What the draft now holds cannot stay selected.
  const selectedQuestions = open.filter(
    (question) => selected.has(question.label) && !drafted(question),
  );
  const toggle = (labels: ReadonlyArray<string>, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      for (const label of labels) {
        if (on) next.add(label);
        else next.delete(label);
      }
      return next;
    });
  const stopSelecting = () => {
    setSelected(new Set());
    props.onSelecting(false);
  };
  return (
    <>
      <StatusBar>
        {selecting ? (
          <>
            <span className="font-medium text-foreground">Selecting</span>
            <Dot />
            <span className="min-w-0 truncate">questions in your draft can't be selected</span>
            <Button size="xs" variant="ghost" className="ms-auto" onClick={stopSelecting}>
              {gt`Done`}
            </Button>
          </>
        ) : (
          <>
            <span>{open.length - inDraftCount} to answer</span>
            {inDraftCount > 0 ? (
              <>
                <Dot />
                <span className="text-tracker-draft">{inDraftCount} in draft</span>
              </>
            ) : null}
            <Button
              size="xs"
              variant="ghost"
              className="ms-auto"
              disabled={!actions.canOperate}
              data-tracker-control="select"
              onClick={() => {
                countUse("tracker-select");
                props.onSelecting(true);
              }}
            >
              {gt`Select`}
            </Button>
          </>
        )}
      </StatusBar>
      {readBackBar}
      {unreadLinesBar}
      <ScrollArea className="min-h-0 flex-1">
        {groups.map((group, index) => {
          const [first] = group.items;
          const asked = first?.origin === "tool";
          const untravelled = isUntravelledMessageId(group.messageId);
          const title = asked
            ? askedTitle(index)
            : untravelled
              ? UNTRAVELLED_TITLE
              : replyTitle(index);
          // An asking shows its run's reply, the one read when the questions arrived, by the
          // message-level jump: the reply need not quote them. None until the run has one to show.
          const askedReply = first?.askedInRunReply ?? null;
          const show = untravelled
            ? undefined
            : asked
              ? askedReply === null
                ? undefined
                : () => showReply(askedReply, "")
              : () =>
                  showReply(
                    MessageId.make(group.messageId),
                    replyQuote(
                      first === undefined || first.keyWords === ""
                        ? (first?.label ?? "")
                        : `${first.label}, ${first.keyWords}`,
                    ),
                  );
          const selectable = group.items.filter((question) => !drafted(question));
          const picks = answerLines(group.items, "accept", actions.inDraft);
          return (
            <section key={group.messageId} aria-label={title}>
              {selecting ? (
                <label className="flex min-h-8 cursor-pointer items-center gap-2.5 ps-4 pe-3 pt-3 text-xs text-muted-foreground">
                  <GroupCheckbox
                    title={title}
                    selectable={selectable.map((question) => question.label)}
                    selected={selected}
                    onChange={(on) =>
                      toggle(
                        selectable.map((question) => question.label),
                        on,
                      )
                    }
                  />
                  <span className="font-medium text-foreground/80">{title}</span>
                  <Dot />
                  <RelativeTime timestamp={group.at} />
                </label>
              ) : (
                <ReplyHeading title={title} at={group.at} onShow={show}>
                  {picks.length === 0 ? null : (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={!actions.canOperate}
                      aria-label={`Accept ${plural(picks.length, "pick")} (adds ${picks.join(", ")} to your draft)`}
                      onClick={() => {
                        if (!actions.insert(picks.join("\n"), { focus: false })) return;
                        // The button leaves at zero; the first row it answered takes focus.
                        const label = group.items.find(
                          (question) => !drafted(question) && question.pick !== "",
                        )?.label;
                        if (label !== undefined) {
                          focusAfter({ row: label, controls: ["edit", "edit-in-composer"] });
                        }
                      }}
                    >
                      <span className="font-medium text-tracker-pick">
                        Accept {plural(picks.length, "pick")}
                      </span>
                    </Button>
                  )}
                </ReplyHeading>
              )}
              <ul>
                {group.items.map((question) =>
                  selecting ? (
                    <SelectableRow
                      key={question.label}
                      question={question}
                      drafted={drafted(question)}
                      selected={selected.has(question.label) && !drafted(question)}
                      onToggle={() => toggle([question.label], !selected.has(question.label))}
                    />
                  ) : (
                    <QuestionRow
                      key={question.label}
                      question={question}
                      open={open}
                      order={shownLabels}
                      actions={actions}
                      threadRef={props.threadRef}
                    />
                  ),
                )}
              </ul>
            </section>
          );
        })}
      </ScrollArea>
      {selecting ? (
        <SelectDock
          selected={selectedQuestions}
          actions={actions}
          onClear={() => setSelected(new Set())}
          onAdded={() => {
            stopSelecting();
            focusAfter({ row: "status", controls: ["select"] });
          }}
        />
      ) : null}
    </>
  );
}

function GroupCheckbox(props: {
  readonly title: string;
  readonly selectable: ReadonlyArray<string>;
  readonly selected: ReadonlySet<string>;
  readonly onChange: (on: boolean) => void;
}) {
  const state = groupSelection(props.selectable, props.selected);
  return (
    <Checkbox
      checked={state === true}
      indeterminate={state === "mixed"}
      disabled={props.selectable.length === 0}
      aria-label={`Select every question of the ${props.title.toLowerCase()} you can select`}
      onCheckedChange={() => props.onChange(state !== true)}
    />
  );
}

/** How long Reopen's toast waits for an Undo; Base UI pauses it on hover, focus and window blur. */
const REOPEN_UNDO_MS = 8_000;

/**
 * Reopen, held back while its toast offers Undo; the only Tracker action that skips the draft. Held
 * by ChatView rather than the panel, so a switch to another tab or surface (Parked, Artifacts), which
 * unmounts the panel, keeps the toast's Undo working; when the chat view goes, what is still held
 * goes ahead, since the user asked for it.
 */
export function useReopenWithUndo() {
  const gt = useGT();
  const reopen = useAtomCommand(serverEnvironment.reopenThreadDecision, { reportFailure: true });
  const held = useRef(new Map<string, { readonly toastId: string; readonly run: () => void }>());
  // Held, or sent and not yet failed. A sent reopen leaves its row once the snapshot shows the
  // question open; the key carries resolvedAt, so a question answered again starts afresh.
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const unpend = (key: string) =>
    setPending((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  const release = (key: string) => {
    const entry = held.current.get(key);
    if (entry === undefined) return undefined;
    held.current.delete(key);
    toastManager.close(entry.toastId);
    return entry;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the reopens still held when the chat view unmounts or the page goes
  useEffect(() => {
    const entries = held.current;
    // A paused toast can wait indefinitely, so a reload or quit sends what it holds (best effort).
    const flush = () => {
      for (const entry of entries.values()) {
        toastManager.close(entry.toastId);
        entry.run();
      }
      entries.clear();
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [held]);
  const keyOf = (threadRef: ScopedThreadRef, question: ThreadDecisionQuestion) =>
    `${threadRef.threadId}:${question.label}:${question.resolvedAt ?? ""}`;
  const start = (threadRef: ScopedThreadRef, question: ThreadDecisionQuestion) => {
    const key = keyOf(threadRef, question);
    if (pending.has(key)) return;
    // The thread is fixed now, so a panel that moves to another thread still reopens this one.
    const run = () =>
      void reopen({
        environmentId: threadRef.environmentId,
        input: {
          threadId: threadRef.threadId,
          label: question.label,
          sourceMessageId: question.sourceMessageId,
        },
      }).then((result) => {
        // A failed reopen was reported; its row may be tried again.
        if (result._tag !== "Success") unpend(key);
      });
    let toastId = "";
    // Each toast acts on its own hold only: one still fading after Undo must not send a newer Reopen.
    const own = () => held.current.get(key)?.toastId === toastId;
    const goAhead = () => {
      if (own()) release(key)?.run();
    };
    const undo = () => {
      if (own() && release(key) !== undefined) unpend(key);
    };
    // Base UI's timer (hover pauses it); the reopen goes out once the toast is gone, so an Undo during
    // the fade counts; ✕ cancels like Undo (2026-11-17: a late Undo and the ✕ both reopened a question).
    // No `type`: the info icon is a fixed blue no theme sets (FORK.md, Colours).
    toastId = toastManager.add({
      title: `Reopening ${question.label}`,
      description: "It goes back to Questions.",
      timeout: REOPEN_UNDO_MS,
      onRemove: goAhead,
      actionProps: { children: gt`Undo`, onClick: undo },
      data: { onClose: undo },
    });
    held.current.set(key, { toastId, run });
    setPending((current) => new Set(current).add(key));
  };
  return {
    isPending: (threadRef: ScopedThreadRef, question: ThreadDecisionQuestion) =>
      pending.has(keyOf(threadRef, question)),
    start,
  };
}

export type ReopenWithUndo = ReturnType<typeof useReopenWithUndo>;

/**
 * Dismiss: closes an open question at once, sending nothing to the agent (unlike Not a decision, a
 * draft line it reads), then offers Undo, which reopens it. Held by ChatView, so the toast's Undo
 * outlives the card and the panel. A dismiss in flight disables its button.
 */
export function useDismissWithUndo() {
  const gt = useGT();
  const dismiss = useAtomCommand(serverEnvironment.dismissThreadDecision, { reportFailure: true });
  const reopen = useAtomCommand(serverEnvironment.reopenThreadDecision, { reportFailure: true });
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const keyOf = (threadRef: ScopedThreadRef, question: ThreadDecisionQuestion) =>
    `${threadRef.threadId}:${question.label}`;
  const start = (threadRef: ScopedThreadRef, question: ThreadDecisionQuestion) => {
    const key = keyOf(threadRef, question);
    setPending((current) => new Set(current).add(key));
    const target = {
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        label: question.label,
        sourceMessageId: question.sourceMessageId,
      },
    };
    void dismiss(target).then((result) => {
      setPending((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
      // A failed dismiss was reported.
      if (result._tag !== "Success") return;
      // Undo's reopen waits on the thread's lock, held through a judge call (up to 20 s), so the toast
      // stays, saying so, until it is done. A question asked again meanwhile is already open: the
      // server counts that as reopened.
      const undo = () => {
        toastManager.update(toastId, {
          title: `Reopening ${question.label}…`,
          description: "It goes back to Questions.",
          timeout: 0,
          actionProps: { children: gt`Undo`, disabled: true },
        });
        void reopen(target).then(() => toastManager.close(toastId));
      };
      // No `type`: the info icon is a fixed blue no theme sets (FORK.md, Colours).
      const toastId = toastManager.add({
        title: `Dismissed ${question.label}`,
        description: "Nothing was sent. It is under Decisions, where Reopen brings it back.",
        timeout: REOPEN_UNDO_MS,
        actionProps: { children: gt`Undo`, onClick: undo },
      });
    });
  };
  return {
    isPending: (threadRef: ScopedThreadRef, question: ThreadDecisionQuestion) =>
      pending.has(keyOf(threadRef, question)),
    start,
  };
}

export type DismissWithUndo = ReturnType<typeof useDismissWithUndo>;

function ResolvedRow(props: {
  readonly question: ThreadDecisionQuestion;
  readonly canReopen: boolean;
  readonly reopening: boolean;
  readonly onReopen: () => void;
}) {
  const { question } = props;
  const gt = useGT();
  const answered = question.state === "answered";
  // Settled through t3_question: its Undo is Reopen (MAIN-127).
  const byAgent = question.settledByAgent;
  const departed =
    answered &&
    question.pick !== "" &&
    question.answerText !== null &&
    !acceptsPick(question.answerText, question);
  return (
    <li className="border-b border-border ps-4 pe-3 py-2.5" data-thread-decision={question.label}>
      <div className="flex min-h-6 items-center gap-2">
        <StateChip label={question.label} tone={answered ? "answered" : "dropped"} />
        <span className="min-w-0 truncate text-xs text-muted-foreground">{question.keyWords}</span>
        <span className="ms-auto shrink-0 text-xs text-muted-foreground">
          {question.resolvedAt === null ? null : <RelativeTime timestamp={question.resolvedAt} />}
        </span>
        <Button
          size="xs"
          variant="ghost"
          disabled={!props.canReopen || props.reopening}
          aria-label={
            byAgent
              ? `Undo the agent's settling of ${question.label} (reopens it)`
              : `Reopen ${question.label}`
          }
          onClick={props.onReopen}
        >
          {props.reopening ? "Reopening…" : byAgent ? gt`Undo` : gt`Reopen`}
        </Button>
      </div>
      <ChatMarkdown
        parseRawHtml={false}
        text={question.question}
        cwd={undefined}
        lineBreaks
        className="mt-1 text-sm text-muted-foreground"
      />
      {question.answerText === null ? null : question.settledHow === "replaced" ? (
        // "Replaced by Q<n>" is the whole of it.
        <p className="mt-0.5 text-xs font-semibold text-foreground">{question.answerText}</p>
      ) : (
        <p className="mt-0.5 text-sm whitespace-pre-wrap wrap-anywhere">
          <span className="me-1.5 text-xs font-semibold text-foreground">
            {question.settledHow === "withdrawn"
              ? "Withdrawn by the agent"
              : byAgent
                ? "Settled by the agent"
                : "You"}
          </span>
          {question.answerText}
        </p>
      )}
      {departed ? (
        <p className="mt-0.5 text-xs text-tracker-pick wrap-anywhere">Pick was: {question.pick}</p>
      ) : null}
    </li>
  );
}

function UnaskedRow(props: {
  readonly item: ThreadDecidedWithoutAsking;
  readonly actions: ThreadDecisionActions;
}) {
  const { item, actions } = props;
  const focusAfter = useContext(FocusAfterContext);
  const row = `veto:${item.messageId}:${item.ordinal}`;
  const line = decisionMessages.veto(item);
  const drafted = useOfDraft(
    actions.draftTarget,
    (draft) => !item.vetoed && vetoInDraft(draft, item),
  );
  return (
    <li
      className="flex items-start gap-2.5 border-b border-border py-2 ps-4 pe-3"
      data-tracker-row={row}
    >
      <span
        aria-hidden
        className={cn(
          "w-0.75 self-stretch rounded-full",
          item.vetoed ? "bg-border" : drafted ? "bg-tracker-draft" : "bg-tracker-agent",
        )}
      />
      <div className="min-w-0 flex-1">
        <ChatMarkdown
          text={item.text}
          cwd={undefined}
          lineBreaks
          parseRawHtml={false}
          className="text-sm"
        />
        {drafted ? (
          <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs">
            <span className="shrink-0 font-medium text-tracker-draft">In draft</span>
            <DraftLineCode line={line} />
            <Button
              size="xs"
              variant="ghost"
              className="ms-auto"
              disabled={actions.answeringPendingInput}
              data-tracker-control="remove"
              aria-label={`Remove the veto from your draft: ${ariaItemText(item.text)}`}
              onClick={() => {
                actions.removeLine(line);
                focusAfter({ row, controls: ["veto"] });
              }}
            >
              <T>Remove</T>
            </Button>
          </div>
        ) : null}
      </div>
      {item.vetoed ? (
        <span className="shrink-0 py-0.5 text-xs font-medium text-muted-foreground">Vetoed</span>
      ) : drafted ? null : (
        <Button
          size="xs"
          variant="ghost"
          disabled={!actions.canOperate}
          data-tracker-control="veto"
          aria-label={`Veto: ${ariaItemText(item.text)} (adds to your draft)`}
          onClick={() => {
            if (actions.insert(line, { focus: false })) focusAfter({ row, controls: ["remove"] });
          }}
        >
          <span className="font-medium text-tracker-agent">Veto</span>
        </Button>
      )}
    </li>
  );
}

function DecisionsTab(props: {
  readonly threadRef: ScopedThreadRef;
  readonly snapshot: ThreadDecisionsSnapshot | null;
  readonly actions: ThreadDecisionActions;
  readonly reopen: ReopenWithUndo;
  /** The count on the tab. */
  readonly toReview: number;
}) {
  const { threadRef, snapshot, actions, reopen, toReview } = props;
  const canReopen = useAtomValue(
    serverEnvironment.reopenThreadDecision.permissionAtom(threadRef.environmentId),
  );
  const showReply = useShowReply(threadRef);
  const vetoesInDraft = useOfDraft(
    actions.draftTarget,
    (draft) =>
      (snapshot?.decidedWithoutAsking ?? []).filter(
        (item) => !item.vetoed && vetoInDraft(draft, item),
      ).length,
  );
  const resolved = resolvedQuestions(snapshot);
  const unasked = decidedWithoutAskingByReply(snapshot);
  if (resolved.length === 0 && unasked.length === 0) {
    return (
      <EmptyState
        title="No decisions yet"
        description="Answered, dropped and dismissed questions, and the choices agents list under Decided without asking, appear here."
      />
    );
  }
  const answered = resolved.filter((question) => question.state === "answered");
  const dropped = resolved.filter((question) => question.state === "dropped");
  const dismissed = resolved.filter((question) => question.state === "dismissed");
  const counts = [
    ...(vetoesInDraft > 0 ? [`${plural(vetoesInDraft, "veto", "vetoes")} in draft`] : []),
    ...(answered.length > 0 ? [`${answered.length} answered`] : []),
    ...(dropped.length > 0 ? [`${dropped.length} not a decision`] : []),
    ...(dismissed.length > 0 ? [`${dismissed.length} dismissed`] : []),
  ];
  const resolvedSection = (title: string, questions: ReadonlyArray<ThreadDecisionQuestion>) =>
    questions.length === 0 ? null : (
      <section aria-label={title}>
        <h3 className="ps-4 pe-3 pt-5 pb-1 text-xs font-medium text-foreground/80">{title}</h3>
        <ul>
          {questions.map((question) => (
            <ResolvedRow
              key={question.label}
              question={question}
              canReopen={canReopen}
              reopening={reopen.isPending(threadRef, question)}
              onReopen={() => reopen.start(threadRef, question)}
            />
          ))}
        </ul>
      </section>
    );
  return (
    <>
      <StatusBar>
        <span className={cn(toReview > 0 && "text-tracker-agent")}>
          {plural(toReview, "choice")} to review
        </span>
        {counts.map((count) => (
          <Fragment key={count}>
            <Dot />
            <span>{count}</span>
          </Fragment>
        ))}
      </StatusBar>
      <ScrollArea className="min-h-0 flex-1">
        {unasked.map((group, index) => {
          const [first] = group.items;
          const untravelled = isUntravelledMessageId(group.messageId);
          const which =
            first?.origin === "tool"
              ? askedTitle(index)
              : untravelled
                ? UNTRAVELLED_TITLE
                : replyTitle(index);
          return (
            <section key={group.messageId} aria-label="Decided without asking">
              <ReplyHeading
                title={`Decided without asking · ${which.toLowerCase()}`}
                at={group.at}
                onShow={
                  first?.origin === "tool" || untravelled
                    ? undefined
                    : () =>
                        showReply(MessageId.make(group.messageId), replyQuote(first?.text ?? ""))
                }
              />
              <ul>
                {group.items.map((item) => (
                  <UnaskedRow key={item.ordinal} item={item} actions={actions} />
                ))}
              </ul>
            </section>
          );
        })}
        {snapshot?.decidedWithoutAsking.length === THREAD_DECIDED_WITHOUT_ASKING_LIMIT ? (
          <p className="px-4 pt-2 text-xs text-muted-foreground">
            Older choices are in the thread.
          </p>
        ) : null}
        {resolvedSection("Answered", answered)}
        {resolvedSection("Not a decision", dropped)}
        {resolvedSection("Dismissed", dismissed)}
      </ScrollArea>
    </>
  );
}

/**
 * The draft's summary and the composer's own send, shown while the draft holds Tracker lines
 * (answers, vetoes or an unfinished `Qn:`); a draft of plain text is the composer's alone.
 */
function DraftBar(props: {
  readonly snapshot: ThreadDecisionsSnapshot | null;
  readonly actions: ThreadDecisionActions;
}) {
  const { actions } = props;
  // One send at a time: a second click while the first is in flight would send twice.
  const [sending, setSending] = useState(false);
  const open = openQuestions(props.snapshot);
  const summary = useOfDraft(actions.draftTarget, (draft) =>
    draftSummary(draft, open, actions.inDraft),
  );
  // A bare `Qn: ` from Answer… is a place to type, not an answer, so it is not sent as one.
  const unfinished = useOfDraft(actions.draftTarget, (draft) => unfinishedLabels(draft, open));
  if (summary === DRAFT_PLAIN_TEXT) return null;
  const send = () => {
    setSending(true);
    void actions.sendDraft().finally(() => setSending(false));
  };
  return (
    <section
      aria-label="Your draft"
      className="flex shrink-0 items-center gap-1.5 border-t border-border/60 px-2 py-1.5 text-2xs text-muted-foreground"
    >
      <PencilLineIcon aria-hidden className="size-3.5 shrink-0 text-tracker-draft" />
      <span className="font-medium text-foreground">Draft</span>
      <Dot />
      <span className="min-w-0 truncate">{summary}</span>
      <Button size="xs" variant="ghost" className="ms-auto" onClick={() => actions.focusLine(null)}>
        <T>Review</T>
      </Button>
      <Button
        size="xs"
        disabled={
          !actions.canOperate || sending || unfinished.length > 0 || actions.answeringPendingInput
        }
        onClick={send}
      >
        Send draft
      </Button>
    </section>
  );
}

function TabLabel(props: { readonly name: string; readonly count: number }) {
  return (
    <>
      {props.name}
      {props.count > 0 ? (
        <span className="font-normal text-muted-foreground">{props.count}</span>
      ) : null}
    </>
  );
}

// Fork (Pinned messages, MAIN-144). FORK.md, "Pinned messages".

/** Pins or unpins a message, saying so in a toast when that fails; resolves whether it went through. */
export function useSetPinned() {
  const setPinned = useAtomCommand(serverEnvironment.setThreadMessagePinned);
  return async (
    threadRef: ScopedThreadRef,
    messageId: MessageId,
    pinned: boolean,
    kind: ThreadPinKind = "message",
  ) => {
    const result = await setPinned({
      environmentId: threadRef.environmentId,
      // Fork (Agent pins): a server before `kind` ignores it, as Schema ignores an excess key.
      input: { threadId: threadRef.threadId, messageId, pinned, kind },
    });
    if (result._tag === "Success") return true;
    toastManager.add({
      type: "error",
      title: pinned ? "Could not pin this message" : "Could not unpin this message",
      description:
        thrownErrorMessage(squashAtomCommandFailure(result), mSource) ?? "Nothing was changed.",
    });
    return false;
  };
}

/**
 * A pinned message's line without markup, raw HTML as written (`<key>` stays), for anyone's pin; the
 * raw line when that leaves nothing. Show in the chat quotes an agent's line as rendered instead.
 */
const pinnedLine = (pin: Pick<ThreadPinnedMessage, "firstLine">) =>
  markdownPlainText(pin.firstLine, { escapeHtml: true }) || pin.firstLine;

const AUTHOR = { user: "You", assistant: "Agent" } as const;
const AUTHOR_NAME = { user: "you", assistant: "the agent" } as const;

/** The Pinned tab: the thread's pinned messages in chat order, each a jump to its message. */
function PinnedTab(props: {
  readonly threadRef: ScopedThreadRef;
  readonly snapshot: ThreadDecisionsSnapshot | null;
  /** Whoever may operate the thread may unpin (the Tracker's `actions.canOperate`). */
  readonly canUnpin: boolean;
}) {
  const { threadRef } = props;
  const pinned = props.snapshot?.pinned ?? [];
  const setPinned = useSetPinned();
  const showReply = useShowReply(threadRef, "pinned-jump");
  const focusAfter = useContext(FocusAfterContext);
  const startJump = usePinnedJumpStore((state) => state.start);
  const show = (pin: ThreadPinnedMessage) => {
    // Fork (Agent pins): a sent message has no message id for the citation reveal to find.
    if (pin.role === "assistant" && pin.kind === "message") {
      showReply(pin.messageId, replyQuote(pin.firstLine));
      return;
    }
    countUse("pinned-jump");
    startJump(scopedThreadKey(threadRef), pin.messageId);
  };
  const unpin = (pin: ThreadPinnedMessage) => {
    const next = neighbourOf(
      pinned.map((row) => row.messageId),
      pin.messageId,
    );
    void setPinned(threadRef, pin.messageId, false, pin.kind).then((done) => {
      // A failed Unpin keeps its row, and focus on it.
      if (!done) return;
      // The next row (else the one before) takes focus, or the tab.
      focusAfter(
        next === null ? { row: "tabs", controls: ["pinned"] } : { row: next, controls: ["show"] },
      );
    });
  };
  if (pinned.length === 0) {
    return (
      <p className="px-4 pt-4 text-xs text-muted-foreground">
        Pin a message from its actions in the chat, yours or the agent's, to keep it here.
      </p>
    );
  }
  return (
    <ScrollArea className="min-h-0 flex-1">
      <ul aria-label="Pinned messages">
        {pinned.map((pin) => (
          <PinnedRow
            key={pin.messageId}
            pin={pin}
            canUnpin={props.canUnpin}
            onShow={() => show(pin)}
            onUnpin={() => unpin(pin)}
          />
        ))}
      </ul>
    </ScrollArea>
  );
}

function PinnedRow(props: {
  readonly pin: ThreadPinnedMessage;
  readonly canUnpin: boolean;
  readonly onShow: () => void;
  readonly onUnpin: () => void;
}) {
  const { pin } = props;
  const line = pinnedLine(pin);
  const relative = useRelativeTimeState(pin.createdAt);
  const time = relative.status === "relative" ? relative.label : "";
  return (
    <li
      className="flex items-start gap-1 border-b border-border ps-2 pe-3 py-1.5"
      data-tracker-row={pin.messageId}
    >
      <button
        type="button"
        data-tracker-control="show"
        className="flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-2 py-1 text-start hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
        aria-label={`Show in the chat: ${line || "a message with no text"}, by ${AUTHOR_NAME[pin.role]}${time === "" ? "" : `, ${time}`}${pin.pinnedBy === "agent" ? ", pinned by the agent" : ""}`}
        onClick={props.onShow}
      >
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground/80">{AUTHOR[pin.role]}</span>
          {time === "" ? null : (
            <>
              <Dot />
              <span>{time}</span>
            </>
          )}
          {/* Fork (Agent pins, Q686): an agent's pin says so; the person's needs no mark. */}
          {pin.pinnedBy === "agent" ? (
            <>
              <Dot />
              <span className="inline-flex items-center gap-1">
                <BotIcon aria-hidden className="size-3" />
                Pinned by the agent
              </span>
            </>
          ) : null}
        </span>
        <span className="truncate text-sm">
          {line || <span className="text-muted-foreground">No text</span>}
        </span>
      </button>
      {props.canUnpin ? (
        <Button
          size="xs"
          variant="ghost"
          className="mt-1 shrink-0"
          aria-label={`Unpin: ${line || "a message with no text"}`}
          onClick={props.onUnpin}
        >
          Unpin
        </Button>
      ) : null}
    </li>
  );
}

const tabName = (name: string, count: number) => (count > 0 ? `${name}, ${count}` : name);

export function ThreadDecisionsPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly actions: ThreadDecisionActions;
}) {
  const { actions } = props;
  const snapshot = useThreadDecisions(props.threadRef);
  const { tab, setTab } = useDecisionsPanelTab();
  const [selecting, setSelecting] = useState(false);
  const { reopen } = actions;
  const panelRef = useRef<HTMLDivElement>(null);
  const focusAfter = useFocusAfter(panelRef);
  // Whether the read-back bar had this client's focus when it went: set by the bar, read at a run's end.
  const readBackFocusRef = useRef(false);
  useReadBackOutcome(snapshot?.readBack ?? null, panelRef, readBackFocusRef);
  const counts = {
    questions: actions.questionsHeld ? 0 : (snapshot?.openCount ?? 0),
    decisions: useOfDraft(actions.draftTarget, (draft) => choicesToReview(snapshot, draft)),
    pinned: snapshot?.pinned.length ?? 0,
  };
  // Select mode ends once the draft or the snapshot leaves nothing to select, or the questions are held.
  if (
    selecting &&
    (actions.questionsHeld ||
      !openQuestions(snapshot).some((question) => actions.inDraft[question.label] === undefined))
  ) {
    setSelecting(false);
  }
  return (
    <FocusAfterContext value={focusAfter}>
      <div ref={panelRef} className="flex h-full min-h-0 flex-col" data-thread-decisions-panel>
        <div className="flex shrink-0 items-center px-3 pt-3 pb-2" data-tracker-row="tabs">
          <ToggleGroup
            aria-label="Tracker view"
            variant="segmented"
            value={[tab]}
            onValueChange={(value) => {
              const next = value[0];
              if (next === "questions" || next === "decisions" || next === "pinned") {
                if (next !== "questions") countUse(`tracker-${next}`);
                setTab(next);
                setSelecting(false);
              }
            }}
          >
            <Toggle
              variant="segmented-bordered"
              value="questions"
              data-tracker-control="questions"
              aria-label={tabName("Questions", counts.questions)}
            >
              <TabLabel name="Questions" count={counts.questions} />
            </Toggle>
            <Toggle
              variant="segmented-bordered"
              value="decisions"
              aria-label={
                counts.decisions > 0
                  ? `Decisions, ${plural(counts.decisions, "choice")} to review`
                  : "Decisions"
              }
            >
              <TabLabel name="Decisions" count={counts.decisions} />
            </Toggle>
            {/* Fork (Pinned messages). */}
            <Toggle
              variant="segmented-bordered"
              value="pinned"
              data-tracker-control="pinned"
              aria-label={tabName("Pinned", counts.pinned)}
            >
              <TabLabel name="Pinned" count={counts.pinned} />
            </Toggle>
          </ToggleGroup>
        </div>
        {tab === "questions" ? (
          <QuestionsTab
            threadRef={props.threadRef}
            snapshot={snapshot}
            actions={actions}
            selecting={selecting}
            onSelecting={setSelecting}
            readBackFocusRef={readBackFocusRef}
          />
        ) : tab === "decisions" ? (
          <DecisionsTab
            threadRef={props.threadRef}
            snapshot={snapshot}
            actions={actions}
            reopen={reopen}
            toReview={counts.decisions}
          />
        ) : (
          <>
            <StatusBar>{plural(counts.pinned, "pinned message")}</StatusBar>
            <PinnedTab
              threadRef={props.threadRef}
              snapshot={snapshot}
              canUnpin={actions.canOperate}
            />
          </>
        )}
        {tab === "questions" && selecting ? null : (
          <DraftBar snapshot={snapshot} actions={actions} />
        )}
      </div>
    </FocusAfterContext>
  );
}
