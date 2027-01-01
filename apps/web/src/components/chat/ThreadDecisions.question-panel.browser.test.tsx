// oxlint-disable t3code/no-mock-soup-in-tests -- a fork test from before upstream banned mocks in new tests (6068); upstream grandfathers its own the same way (legacy-mock-soup-allowlist.json).
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  type ThreadDecisionQuestion,
  type ThreadDecisionsSnapshot,
  ThreadDecisionsError,
} from "@t3tools/contracts/threadDecisions";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { splitQuestion } from "@t3tools/shared/sessionKit/decisions";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { type Locator, page, userEvent } from "vite-plus/test/browser";

// The live region's test reads computed styles.
import "~/index.css";
import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it here keeps its first transform out of the timeout.
import "~/components/ChatView";
import { useComposerDraftStore } from "~/composerDraftStore";
import { assistantCitationFromLocation } from "~/lib/assistantCitationNavigation";
import { findAssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { useRightPanelStore } from "~/rightPanelStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  rejectPendingCommand,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { act, fakeTimers, render } from "../../../test/render";
import { testHistory } from "../../../test/forkApp";
import type { ForkFakeThread } from "../../../test/forkFixtures";
import { recordUses } from "../../../test/forkUses";
import {
  answerStreamRpc,
  emitThreadEvent,
  runningRun,
  threadWithQuestion,
  userItem,
} from "../../../test/forkEnvironment";
import {
  DESKTOP,
  emulateDevice,
  IPAD_PORTRAIT,
  isSheetClosed,
  reduceMotion,
  PHONE,
  swipe,
  tap,
  fingerClock,
} from "../../../test/touchDevice";
import { toastManager } from "../ui/toast";
import type { ChatComposerHandle } from "./ChatComposer";
import { armFreshSession, disarmFreshSession } from "./freshSessionArms";
import { useDraftActions } from "./ThreadDecisions";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const open = (label: string, pick: string, reason: string): ThreadDecisionQuestion => ({
  label,
  keyWords: `${label} words`,
  question: `Settle ${label}?`,
  pick,
  reason,
  sourceMessageId: MessageId.make("reply"),
  askedAt: "2026-01-01T00:00:00.000Z",
  state: "open",
  answerText: null,
  answerMessageId: null,
  resolvedAt: null,
  settledByAgent: false,
  origin: "reply",
  options: null,
  context: null,
  blocks: null,
  oneWay: false,
  matchedOption: null,
  askedInRun: null,
  askedInRunReply: null,
  settledHow: null,
  staleAfter: null,
});

const snapshotFor = (
  thread: FakeThread,
  rows: Partial<
    Pick<ThreadDecisionsSnapshot, "questions" | "decidedWithoutAsking" | "parked" | "pinned">
  > = {},
): ThreadDecisionsSnapshot => {
  const questions = rows.questions ?? [
    open("Q4", "yes", "it stopped cleanly"),
    open("Q5", "no", "nothing reads it"),
    open("Q6", "later", "not urgent"),
  ];
  return {
    threadId: thread.id,
    questions,
    decidedWithoutAsking: rows.decidedWithoutAsking ?? [],
    openCount: questions.filter((question) => question.state === "open").length,
    parked: rows.parked ?? [],
    parkedOpenCount: rows.parked?.length ?? 0,
    artifacts: [],
    artifactCount: 0,
    hiddenArtifacts: [],
    hiddenArtifactCount: 0,
    lastTypedMessageRead: null,
    readBackCount: 0,
    readBack: null,
    pinned: rows.pinned ?? [],
    unreadLines: [],
  };
};

async function openThread(
  thread: FakeThread,
  options?: Parameters<typeof installFakeEnvironment>[1],
  rows?: Parameters<typeof snapshotFor>[1],
  others: ReadonlyArray<FakeThread> = [],
  historyKind: "memory" | "browser" = "memory",
) {
  const environment = installFakeEnvironment([thread, ...others], options);
  // Every thread is answered the first thread's rows (the panel never reads a snapshot's threadId);
  // `push` sends the next snapshot, as the server's changes do.
  const decisions = answerStreamRpc(WS_METHODS.threadDecisionsSubscribe, snapshotFor(thread, rows));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const history = testHistory(`/${ENVIRONMENT_ID}/${thread.id}`, { history: historyKind });
  const router = getRouter(history.history);
  await router.load();
  // AppRoot brings its own router.
  const app = await render(<AppRoot router={router} />, { router: false });
  return {
    router,
    draft: () =>
      useComposerDraftStore.getState().getComposerDraft(scopeThreadRef(ENVIRONMENT_ID, thread.id))
        ?.prompt ?? "",
    setDraft: (prompt: string) =>
      useComposerDraftStore.getState().setPrompt(scopeThreadRef(ENVIRONMENT_ID, thread.id), prompt),
    push: (snapshot: ThreadDecisionsSnapshot) => decisions.push(snapshot),
    [Symbol.asyncDispose]: async () => {
      await app[Symbol.asyncDispose]();
      history[Symbol.dispose]();
      decisions[Symbol.dispose]();
      environment[Symbol.dispose]();
    },
  };
}

const option = (name: string) => page.getByRole("button", { name, exact: true });
// An answer's name says it adds a line, or, once the question's own line is drafted, replaces it.
const answerName = (name: string, place: "message" | "draft") =>
  new RegExp(
    `^${name.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\((?:adds to your ${place}|replaces your answer)\\)$`,
  );
const accept = (label: string, pick: string) =>
  page.getByRole("button", { name: answerName(`Accept ${label}: ${pick}`, "message") });
const answer = (label: string) => option(`Answer ${label} in the composer`);
const drop = (label: string) =>
  page.getByRole("button", { name: answerName(`Drop ${label} as not a decision`, "message") });
const yesToAll = () => option("Yes to all (adds to your message)");
const sendDraft = () => option("Send draft");
// At the default (phone) width the right panel is a modal sheet over the composer; the Tracker sits
// beside the chat from desktop widths up.
const openTracker = async () => {
  await page.viewport(1400, 900);
  await page.getByRole("button", { name: /^Open Tracker/ }).click();
  await expect.element(page.getByLabelText("Tracker view")).toBeVisible();
};
const tracker = {
  accept: (label: string, pick: string) => option(`Accept ${label}: ${pick} (adds to your draft)`),
  remove: (label: string) => option(`Remove ${label}'s line from your draft`),
  edit: (label: string) => option(`Edit ${label}'s line in the composer`),
  select: (label: string) => page.getByRole("checkbox", { name: `Select ${label}`, exact: true }),
};
const editor = () => page.getByTestId("composer-editor");
// The card starts closed; a test that answers on it opens it first.
const showCard = async (label: string) => {
  // On the label, at the toggle's start: its middle can lie under a control (a stale card's Keep).
  await option(`Show ${label}`).click({ position: { x: 24, y: 12 } });
  await expect.element(option(`Hide ${label}`)).toBeVisible();
  // On its way a height reads a hair off (44.00006), and what is pressed is elsewhere a moment later.
  await cardAtRest();
};
/**
 * Q4's question in the closed card's row. A second after the thread has opened the card holds its inside
 * as well, unseen, and with it the question, One-way and "stale?" once more: a case that is slow finds both.
 */
const rowQuestion = () => page.getByText("Settle Q4?", { exact: true }).first();
/** Its glide is over: it is found twice in the same place, since a glide starts a frame after the press. */
const cardAtRest = () => {
  let last = Number.NaN;
  return vi.waitFor(() => {
    const now = document.querySelector("[data-thread-decision]")!.getBoundingClientRect().top;
    const moved = now !== last;
    last = now;
    expect(moved).toBe(false);
  });
};
const newer = (label: string, pick: string) => ({
  ...open(label, pick, "asked later"),
  sourceMessageId: MessageId.make("reply-2"),
  askedAt: "2026-01-02T00:00:00.000Z",
});
const sentTexts = () =>
  dispatchedCommands().flatMap((command) =>
    command.type === "message.dispatch" ? [command.text] : [],
  );

it("Accept adds the answer and moves on; Answer… adds the label and stays", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-panel", 1));
  await showCard("Q4");
  await expect.element(accept("Q4", "yes")).toBeVisible();
  await expect.element(page.getByText("1/3")).toBeVisible();
  // A narrow window with a mouse has the phone's row.
  const row = page.getByRole("group", { name: "Question Q4" }).element().firstElementChild!;
  expect(row.getBoundingClientRect().height).toBe(44);

  await accept("Q4", "yes").click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q4: yes"));
  await expect.element(accept("Q5", "no")).toBeVisible();
  await expect.element(page.getByText("2/3")).toBeVisible();

  await answer("Q5").click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q4: yes\nQ5: "));
  await expect.element(answer("Q5")).toHaveAttribute("aria-pressed", "true");
  await expect.element(page.getByText("2/3")).toBeVisible();

  // Back on Q4, the option the draft chose stays selected.
  await page.getByRole("button", { name: "Previous question" }).click();
  await expect.element(accept("Q4", "yes")).toHaveAttribute("aria-pressed", "true");
});

// A question the agent asked through t3_question's `ask` (FORK.md, "Asked through t3_question").
const asked = (label: string): ThreadDecisionQuestion => ({
  ...open(label, "SQLite", "nothing else needs a server"),
  keyWords: "cache database",
  question: "Which database should the cache use?",
  sourceMessageId: MessageId.make("ask-1"),
  origin: "tool",
  // As the server stores them: the pick's option first.
  options: [{ label: "SQLite", detail: "one file, no server" }, { label: "Postgres" }],
  context: "The cache holds **sessions** only.",
  blocks: "the deploy step",
  oneWay: true,
});
const askedOption = (label: string, choice: string, recommended = false) =>
  page.getByRole("button", {
    name: answerName(`${label}: ${choice}${recommended ? ", recommended" : ""}`, "message"),
  });

it("shows an asked question's options, the pick first as Recommended, and an option drafts its line", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-asked", 1), undefined, {
    questions: [asked("Q7")],
  });
  await showCard("Q7");
  const pick = askedOption("Q7", "SQLite", true);
  const other = askedOption("Q7", "Postgres");
  await expect.element(pick).toHaveAttribute("data-option-index", "1");
  await expect.element(other).toHaveAttribute("data-option-index", "2");
  await expect.element(page.getByText("Recommended", { exact: true })).toBeVisible();
  // No Accept row: the pick is an option among the others.
  expect(page.getByRole("button", { name: /^Accept Q7/ }).elements()).toHaveLength(0);
  await expect.element(page.getByText("One-way", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Blocks: the deploy step")).toBeVisible();
  await expect.element(page.getByText("one file, no server")).toBeVisible();
  // The context waits behind its button.
  await expect.element(page.getByText("sessions")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Context" }).click();
  await expect.element(page.getByText("sessions")).toBeVisible();

  await other.click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q7: Postgres"));
  await expect.element(other).toHaveAttribute("aria-pressed", "true");
  await expect.element(pick).toHaveAttribute("aria-pressed", "false");
  await expect.element(answer("Q7")).toHaveAttribute("aria-pressed", "false");
  // The pick's line reads as the Accept line the draft chose.
  app.setDraft("Q7: sqlite");
  await expect.element(pick).toHaveAttribute("aria-pressed", "true");
  app.setDraft("Q7: whichever is cheaper");
  await expect.element(answer("Q7")).toHaveAttribute("aria-pressed", "true");
});

it("keys 1-5 in the card move to an asked question's option, and Enter drafts it", async () => {
  await using app = await openThread(
    threadWithHistory("thread-decision-asked-keys", 1),
    undefined,
    {
      questions: [asked("Q7")],
    },
  );
  await showCard("Q7");
  const other = askedOption("Q7", "Postgres");
  await expect.element(other).toBeVisible();
  // Typed in the composer, a digit is text.
  await page.viewport(1400, 900);
  await userEvent.click(editor());
  await userEvent.keyboard("2");
  await vi.waitFor(() => expect(app.draft()).toBe("2"));
  expect(document.activeElement).not.toBe(other.element());
  app.setDraft("");
  // With focus in the card (its header), a digit past the options moves nothing; one of them moves
  // focus there, and Enter drafts it.
  const header = page.getByRole("button", { name: "Hide Q7" });
  // The card, a named group, claims its keys, so upstream's type-to-focus leaves them to it; each option
  // announces its own.
  await expect
    .element(page.getByRole("group", { name: "Question Q7" }))
    .toHaveAttribute("aria-keyshortcuts", "1 2");
  await expect.element(other).toHaveAttribute("aria-keyshortcuts", "2");
  (header.element() as HTMLElement).focus();
  await userEvent.keyboard("3");
  expect(document.activeElement).toBe(header.element());
  await userEvent.keyboard("2");
  await vi.waitFor(() => expect(document.activeElement).toBe(other.element()));
  expect(app.draft()).toBe("");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(app.draft()).toBe("Q7: Postgres"));
});

it("another answer on the card rewrites its question's line in place, by click or key", async () => {
  await using app = await openThread(
    threadWithHistory("thread-decision-asked-switch", 1),
    undefined,
    { questions: [asked("Q7")] },
  );
  await showCard("Q7");
  const pick = askedOption("Q7", "SQLite", true);
  const other = askedOption("Q7", "Postgres");
  app.setDraft("Keep this\nQ7: SQLite");
  await expect.element(pick).toHaveAttribute("aria-pressed", "true");
  await other.click();
  await vi.waitFor(() => expect(app.draft()).toBe("Keep this\nQ7: Postgres"));
  await expect.element(other).toHaveAttribute("aria-pressed", "true");
  // A frame after the draft: the next line's focus would lose to it.
  await expect.element(editor()).toHaveFocus();

  (page.getByRole("button", { name: "Hide Q7" }).element() as HTMLElement).focus();
  await userEvent.keyboard("1");
  await vi.waitFor(() => expect(document.activeElement).toBe(pick.element()));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(app.draft()).toBe("Keep this\nQ7: SQLite"));
  // The drafted answer again leaves the line as it is.
  await pick.click();
  expect(app.draft()).toBe("Keep this\nQ7: SQLite");
  await drop("Q7").click();
  await vi.waitFor(() => expect(app.draft()).toBe("Keep this\nQ7: not a decision"));

  // A line that answers it with others has no line of its own to rewrite, so the answers wait.
  app.setDraft("Go with your picks");
  await expect.element(pick).toHaveAttribute("aria-pressed", "true");
  await expect.element(other).toBeDisabled();

  // Typed on, the line itself is all that changes: another answer takes the place of what it reads now.
  app.setDraft("Q7: whichever");
  await page.viewport(1400, 900);
  await userEvent.click(editor());
  await userEvent.keyboard("{Control>}{End}{/Control}s");
  await vi.waitFor(() => expect(app.draft()).toBe("Q7: whichevers"));
  await other.click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q7: Postgres"));
});

it("a first answer on the card moves it on; changing a drafted one keeps it on that question", async () => {
  await using app = await openThread(
    threadWithHistory("thread-decision-asked-change-stays", 1),
    undefined,
    { questions: [asked("Q7"), { ...asked("Q8"), question: "Which queue should the jobs use?" }] },
  );
  await showCard("Q7");
  const card = (label: string) => page.getByRole("group", { name: `Question ${label}` });
  await askedOption("Q7", "Postgres").click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q7: Postgres"));
  await expect.element(card("Q8")).toBeVisible();
  await page.getByRole("button", { name: "Previous question" }).click();
  await askedOption("Q7", "SQLite", true).click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q7: SQLite"));
  await expect.element(card("Q7")).toBeVisible();
  await expect.element(page.getByText("1/2")).toBeVisible();
});

it("an asked question's Tracker row offers its options as the card does, and another one rewrites its line", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-asked-row", 1), undefined, {
    questions: [asked("Q7")],
  });
  await openTracker();
  const row = page
    .getByRole("listitem")
    .filter({ hasText: "Which database should the cache use?" });
  const trackerOption = (name: string) =>
    row.getByRole("button", { name: answerName(`Q7: ${name}`, "draft") });
  const pick = trackerOption("SQLite, recommended");
  const other = trackerOption("Postgres");
  await expect.element(pick).toBeVisible();
  // The pick first and Recommended, its reason and each option's detail under it; the keys are the card's.
  expect(
    row
      .getByRole("button", { name: /^Q7: .*\(adds to your draft\)$/ })
      .elements()
      .map((element) => element.getAttribute("aria-label")),
  ).toEqual(["Q7: SQLite, recommended (adds to your draft)", "Q7: Postgres (adds to your draft)"]);
  await expect.element(row.getByText("Recommended", { exact: true })).toBeVisible();
  await expect.element(row.getByText("nothing else needs a server")).toBeVisible();
  await expect.element(row.getByText("one file, no server")).toBeVisible();
  expect(pick.element().hasAttribute("aria-keyshortcuts")).toBe(false);
  expect(row.getByText(/^Pick:/).elements()).toHaveLength(0);
  await expect.element(row.getByText("One-way", { exact: true })).toBeVisible();
  await expect.element(row.getByText("Blocks: the deploy step")).toBeVisible();
  await expect.element(row.getByText("sessions")).not.toBeInTheDocument();
  await row.getByRole("button", { name: "Context" }).click();
  await expect.element(row.getByText("sessions")).toBeVisible();

  await pick.click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q7: SQLite"));
  await expect.element(pick).toHaveAttribute("aria-pressed", "true");
  await other.click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q7: Postgres"));
  await expect.element(other).toHaveAttribute("aria-pressed", "true");
  await expect.element(pick).toHaveAttribute("aria-pressed", "false");
  // Focus stays on the row, so the next answer is a keypress away.
  expect(document.activeElement).toBe(other.element());
  await other.click();
  expect(app.draft()).toBe("Q7: Postgres");
  // Once its line is drafted, an answer says it replaces it.
  expect(
    row
      .getByRole("button", { name: /^Q7: .*\(replaces your answer\)$/ })
      .elements()
      .map((element) => element.getAttribute("aria-label")),
  ).toEqual([
    "Q7: SQLite, recommended (replaces your answer)",
    "Q7: Postgres (replaces your answer)",
  ]);

  // In place among other lines, for Not a decision and Answer… too; Answer… goes to the composer.
  // A blank line ends its answer, so the text after it stays.
  app.setDraft("Keep this\nQ7: Postgres\n\nAnd this");
  await row.getByRole("button", { name: "Q7 is not a decision (replaces your answer)" }).click();
  await vi.waitFor(() => expect(app.draft()).toBe("Keep this\nQ7: not a decision\n\nAnd this"));
  await row.getByRole("button", { name: "Answer Q7 in your draft" }).click();
  await vi.waitFor(() => expect(app.draft()).toBe("Keep this\nQ7: \n\nAnd this"));
  await expect.element(editor()).toHaveFocus();
  // Answer… again over words already typed goes to them and leaves them.
  app.setDraft("Q7: whichever is cheaper");
  await row.getByRole("button", { name: "Answer Q7 in your draft" }).click();
  await expect.element(editor()).toHaveFocus();
  expect(app.draft()).toBe("Q7: whichever is cheaper");

  // A line that answers it with others has no line of its own to rewrite, so the answers wait.
  app.setDraft("Go with your picks");
  await expect.element(pick).toHaveAttribute("aria-pressed", "true");
  await expect.element(other).toBeDisabled();
  await expect.element(row.getByRole("button", { name: "Answer Q7 in your draft" })).toBeDisabled();

  // Remove brings back the undrafted row, focus on its first answer, the pick.
  app.setDraft("Q7: Postgres");
  await tracker.remove("Q7").click();
  await vi.waitFor(() => expect(app.draft()).toBe(""));
  await vi.waitFor(() => expect(document.activeElement).toBe(pick.element()));
});

it("an asked question without options gets the asked row in the Tracker: Accept, Blocks, Context", async () => {
  await using app = await openThread(
    threadWithHistory("thread-decision-asked-no-options", 1),
    undefined,
    { questions: [{ ...asked("Q7"), options: null }] },
  );
  await openTracker();
  const row = page
    .getByRole("listitem")
    .filter({ hasText: "Which database should the cache use?" });
  await expect.element(row.getByText("One-way", { exact: true })).toBeVisible();
  await expect.element(row.getByText("Blocks: the deploy step")).toBeVisible();
  await expect.element(row.getByText("sessions")).not.toBeInTheDocument();
  await row.getByRole("button", { name: "Context" }).click();
  await expect.element(row.getByText("sessions")).toBeVisible();
  expect(row.getByText(/^Pick:/).elements()).toHaveLength(0);
  const acceptPick = row.getByRole("button", { name: answerName("Accept Q7: SQLite", "draft") });
  await expect.element(row.getByText("nothing else needs a server")).toBeVisible();
  await expect.element(row.getByRole("button", { name: "Answer Q7 in your draft" })).toBeVisible();
  await expect
    .element(
      row.getByRole("button", { name: "Dismiss Q7 without answering (tells the agent nothing)" }),
    )
    .toBeVisible();

  // A drafted Accept stays changeable, as on the card.
  await acceptPick.click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q7: SQLite"));
  await expect.element(acceptPick).toHaveAttribute("aria-pressed", "true");
  await row.getByRole("button", { name: "Q7 is not a decision (replaces your answer)" }).click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q7: not a decision"));
});

it("a neighbour's Dismiss puts focus on an asked row's first answer", async () => {
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismiss, () => Effect.void);
  await using _app = await openThread(
    threadWithHistory("thread-decision-asked-dismiss-focus", 1),
    { acceptCommands: true },
    { questions: [open("Q6", "yes", "why"), asked("Q7")] },
  );
  await openTracker();
  const row = page
    .getByRole("listitem")
    .filter({ hasText: "Which database should the cache use?" });
  await page
    .getByRole("listitem")
    .filter({ hasText: "Settle Q6?" })
    .getByRole("button", { name: "Dismiss Q6 without answering (tells the agent nothing)" })
    .click();
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(
      row.getByRole("button", { name: answerName("Q7: SQLite, recommended", "draft") }).element(),
    ),
  );
});

it("while T3's own question is answered, an asked row's drafted answers wait", async () => {
  const thread = threadWithHistory("thread-decision-asked-pending-input", 1);
  const asking = threadWithQuestion(
    "thread-decision-asked-pending-input",
    "Which file should change?",
  );
  const [request] = asking.runtimeRequests ?? [];
  const question = asking.items.at(-1);
  if (!request || !question) throw new Error("threadWithQuestion has no question");
  await using app = await openThread(
    thread,
    { acceptCommands: true },
    { questions: [asked("Q7")] },
  );
  await openTracker();
  const row = page
    .getByRole("listitem")
    .filter({ hasText: "Which database should the cache use?" });
  const other = row.getByRole("button", { name: answerName("Q7: Postgres", "draft") });
  app.setDraft("Q7: SQLite");
  await expect.element(other).toBeEnabled();

  await emitThreadEvent(thread.id, { type: "turn-item.updated", payload: question });
  await emitThreadEvent(thread.id, { type: "runtime-request.updated", payload: request });
  await expect.element(page.getByText("Which file should change?")).toBeVisible();
  await expect.element(other).toBeDisabled();
});

// Its run has no reply to show yet (`askedInRunReply` null); ThreadPinned.browser.test.tsx shows one that has.
it("an asked group in the Tracker whose run has no reply has none to show in the chat", async () => {
  await using _app = await openThread(
    threadWithHistory("thread-decision-asked-tracker", 1),
    undefined,
    {
      questions: [asked("Q7")],
    },
  );
  await openTracker();
  await expect.element(page.getByText("Latest asking", { exact: true })).toBeVisible();
  expect(page.getByRole("button", { name: /^Show the .* in the chat$/ }).elements()).toHaveLength(
    0,
  );
});

// (fork) A reply that did not travel with a move (FORK.md, "Tracker rows on a handoff") names no message.
it("a group whose reply did not travel with a move has no reply to show in the chat", async () => {
  const thread = threadWithHistory("thread-decision-untravelled", 1);
  const untravelled = MessageId.make(`${thread.id}:untravelled:0`);
  await using _app = await openThread(thread, undefined, {
    questions: [{ ...open("Q4", "yes", "a"), sourceMessageId: untravelled }],
    decidedWithoutAsking: [{ ...decided("Kept the old index.", 0), messageId: untravelled }],
  });
  await openTracker();
  await expect.element(page.getByText("Reply from before the move", { exact: true })).toBeVisible();
  expect(page.getByText("Latest reply", { exact: true }).elements()).toHaveLength(0);
  expect(page.getByRole("button", { name: /^Show the .* in the chat$/ }).elements()).toHaveLength(
    0,
  );
  await page.getByRole("button", { name: /^Decisions/ }).click();
  await expect.element(option("Veto: Kept the old index. (adds to your draft)")).toBeVisible();
  await expect
    .element(page.getByText("Decided without asking · reply from before the move", { exact: true }))
    .toBeVisible();
  expect(page.getByRole("button", { name: /^Show the .* in the chat$/ }).elements()).toHaveLength(
    0,
  );
});

it("names the banner's Open Tracker and a reply's show-in-chat in the shared tooltip", async () => {
  await using _app = await openThread(threadWithHistory("thread-decision-tooltips", 1));
  await showCard("Q4");
  await expect.element(accept("Q4", "yes")).toBeVisible();
  await userEvent.hover(page.getByRole("button", { name: /^Open Tracker/ }));
  await expect.element(page.getByText("Open Tracker", { exact: true })).toBeVisible();
  await openTracker();
  await userEvent.hover(page.getByRole("button", { name: /^Show the .* in the chat$/ }).first());
  await expect.element(page.getByText("Show in the chat", { exact: true })).toBeVisible();
});

it("selects the option the draft chose as the draft changes", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-draft", 1));
  await showCard("Q4");
  await expect.element(accept("Q4", "yes")).toHaveAttribute("aria-pressed", "false");

  app.setDraft("Q4: not a decision");
  await expect.element(drop("Q4")).toHaveAttribute("aria-pressed", "true");
  await expect.element(accept("Q4", "yes")).toHaveAttribute("aria-pressed", "false");

  app.setDraft("Go with your picks");
  await expect.element(accept("Q4", "yes")).toHaveAttribute("aria-pressed", "true");

  app.setDraft("Q4: only if the log is clean");
  await expect.element(answer("Q4")).toHaveAttribute("aria-pressed", "true");

  app.setDraft("");
  await expect.element(answer("Q4")).toHaveAttribute("aria-pressed", "false");
  await expect.element(page.getByText("In draft", { exact: true })).not.toBeInTheDocument();
});

it("gives way to the agent's own pending question", async () => {
  const thread = threadWithHistory("thread-decision-native", 1);
  const asking = threadWithQuestion("thread-decision-native", "Which file should change?");
  const [request] = asking.runtimeRequests ?? [];
  const question = asking.items.at(-1);
  if (!request || !question) throw new Error("threadWithQuestion has no question");
  await using _app = await openThread(thread);
  await showCard("Q4");
  await expect.element(accept("Q4", "yes")).toBeVisible();

  await emitThreadEvent(thread.id, { type: "turn-item.updated", payload: question });
  await emitThreadEvent(thread.id, { type: "runtime-request.updated", payload: request });
  await expect.element(page.getByText("Which file should change?")).toBeVisible();
  await expect.element(accept("Q4", "yes")).not.toBeInTheDocument();
  expect(document.querySelector("[data-thread-decision]")).toBeNull();
});

it("opens the right panel's Tracker from the panel header", async () => {
  await using _app = await openThread(threadWithHistory("thread-decision-tracker", 1));
  await page.getByRole("button", { name: "Open Tracker", exact: true }).click();
  await expect.element(page.getByLabelText("Tracker view")).toBeVisible();
  // The panel's tab names the surface.
  await expect.element(page.getByRole("button", { name: "Tracker", exact: true })).toBeVisible();
});

const decided = (text: string, ordinal: number, vetoed = false) => ({
  messageId: MessageId.make("reply"),
  ordinal,
  text,
  createdAt: "2026-01-01T00:00:00.000Z",
  vetoed,
  origin: "reply" as const,
});

it("Yes to all adds one Accept line per pick the draft leaves open, once", async () => {
  using uses = recordUses();
  await using app = await openThread(threadWithHistory("thread-decision-yes", 1));
  await showCard("Q4");
  await expect.element(yesToAll()).toBeVisible();
  app.setDraft("Q5: only on main");

  await yesToAll().click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q5: only on main\nQ4: yes\nQ6: later"));
  expect(uses.counted()).toEqual({ "question-card-open": 1, "tracker-yes-to-all": 1 });
  // What the lines name is in the draft now, so there is nothing left to add.
  await expect.element(yesToAll()).toBeDisabled();
  await expect.element(accept("Q4", "yes")).toHaveAttribute("aria-pressed", "true");
});

it("nothing on a question sends: no send arrows in the question panel or the Tracker", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-no-arrows", 1), {
    acceptCommands: true,
  });
  await showCard("Q4");
  await expect.element(accept("Q4", "yes")).toBeVisible();
  await openTracker();
  await expect.element(tracker.accept("Q5", "no")).toBeVisible();
  expect(page.getByRole("button", { name: /and send/i }).elements()).toHaveLength(0);

  await accept("Q4", "yes").click();
  await tracker.accept("Q5", "no").click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q4: yes\nQ5: no"));
  expect(sentTexts()).toEqual([]);
});

it("Send draft shows only while the draft holds Tracker lines, and sends it through the composer", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-send-draft", 1), {
    acceptCommands: true,
  });
  await openTracker();
  await expect.element(tracker.accept("Q4", "yes")).toBeVisible();
  await expect.element(sendDraft()).not.toBeInTheDocument();
  // Plain text is the composer's alone.
  app.setDraft("Also rename it");
  await expect.element(page.getByRole("region", { name: "Your draft" })).not.toBeInTheDocument();
  await page.getByRole("button", { name: /^Decisions/ }).click();
  await expect.element(page.getByRole("region", { name: "Your draft" })).not.toBeInTheDocument();
  await page.getByRole("button", { name: /^Questions/ }).click();
  app.setDraft("");

  await tracker.accept("Q4", "yes").click();
  app.setDraft(`${app.draft()}\nAlso rename it`);
  await expect.element(page.getByText("1 answer + other text")).toBeVisible();
  await sendDraft().click();
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Q4: yes\nAlso rename it"]));
  await vi.waitFor(() => expect(app.draft()).toBe(""));
  await expect.element(sendDraft()).not.toBeInTheDocument();
});

it("a bare label from Answer… stays In draft but is not counted, and holds Send draft back", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-bare-label", 1), {
    acceptCommands: true,
  });
  await openTracker();
  app.setDraft("Q4: yes\nQ5: ");
  await expect.element(page.getByText("1 answer · Q5 unanswered")).toBeVisible();
  await expect.element(tracker.remove("Q5")).toBeVisible();
  await expect.element(sendDraft()).toBeDisabled();

  app.setDraft("Q4: yes\nQ5: only on main");
  await expect.element(page.getByText("2 answers", { exact: true })).toBeVisible();
  await expect.element(sendDraft()).toBeEnabled();
  expect(sentTexts()).toEqual([]);
});

it("while T3's own question is answered, Edit, Remove and Send draft wait", async () => {
  const thread = threadWithHistory("thread-decision-pending-input", 1);
  const asking = threadWithQuestion("thread-decision-pending-input", "Which file should change?");
  const [request] = asking.runtimeRequests ?? [];
  const question = asking.items.at(-1);
  if (!request || !question) throw new Error("threadWithQuestion has no question");
  await using app = await openThread(thread, { acceptCommands: true });
  await openTracker();
  app.setDraft("Q4: yes");
  await expect.element(tracker.remove("Q4")).toBeEnabled();
  await expect.element(sendDraft()).toBeEnabled();

  await emitThreadEvent(thread.id, { type: "turn-item.updated", payload: question });
  await emitThreadEvent(thread.id, { type: "runtime-request.updated", payload: request });
  await expect.element(page.getByText("Which file should change?")).toBeVisible();
  await expect.element(tracker.remove("Q4")).toBeDisabled();
  await expect.element(tracker.edit("Q4")).toBeDisabled();
  await expect.element(sendDraft()).toBeDisabled();
});

// A fact question (the shape with no pick), its parts as the server's splitQuestion gives them.
it("a fact question's card shows its key words and question, with Answer… and Not a decision but no Accept", async () => {
  await using _app = await openThread(
    threadWithHistory("thread-decision-fact-question", 1),
    undefined,
    { questions: [{ ...open("Q4", "", ""), ...splitQuestion("Q4, cluster: What is it called?") }] },
  );
  await showCard("Q4");
  await expect.element(answer("Q4")).toBeVisible();
  await expect.element(drop("Q4")).toBeVisible();
  expect(page.getByRole("button", { name: /^Accept Q4/ }).elements()).toHaveLength(0);
  await expect.element(page.getByText("cluster", { exact: true })).toBeVisible();
  await expect.element(page.getByText("What is it called?", { exact: true })).toBeVisible();
});

it("Accept N picks adds a line per pick not in the draft, skips no-pick ones, and hides at zero", async () => {
  await using app = await openThread(
    threadWithHistory("thread-decision-accept-picks", 1),
    undefined,
    {
      questions: [
        open("Q4", "yes", "a"),
        open("Q5", "no", "b"),
        open("Q6", "", ""),
        open("Q7", "go", "c"),
      ],
    },
  );
  await openTracker();
  app.setDraft("Q5: maybe");
  const acceptPicks = page.getByRole("button", { name: /^Accept 2 picks/ });
  await expect.element(acceptPicks).toBeVisible();
  await acceptPicks.click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q5: maybe\nQ4: yes\nQ7: go"));
  await expect
    .element(page.getByRole("button", { name: /^Accept \d+ picks?/ }))
    .not.toBeInTheDocument();
  // Q6 has no pick, so its row offers no Accept either.
  await expect.element(option("Answer Q6 in your draft")).toBeVisible();
  expect(page.getByRole("button", { name: /^Accept Q6/ }).elements()).toHaveLength(0);
});

it("an answered row shows its exact line; Remove takes out that line and Edit goes to it", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-remove", 1));
  await openTracker();
  app.setDraft("Keep this\nQ4: yes\nQ5: not a decision");
  await expect.element(tracker.remove("Q4")).toBeVisible();
  await expect.element(page.getByText("Q4: yes", { exact: true }).last()).toBeVisible();

  await tracker.remove("Q4").click();
  await vi.waitFor(() => expect(app.draft()).toBe("Keep this\nQ5: not a decision"));
  await expect.element(tracker.accept("Q4", "yes")).toBeVisible();

  await tracker.edit("Q5").click();
  await expect.element(editor()).toHaveFocus();
});

it("a line that closes several questions is shown with Edit in composer, not Remove", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-shared-line", 1));
  await openTracker();
  app.setDraft("Go with your picks");
  await expect.element(option("Edit the line that answers Q4 in the composer")).toBeVisible();
  expect(page.getByRole("button", { name: /^Remove Q/ }).elements()).toHaveLength(0);
});

it("Select mode: rows toggle, the reply's box goes mixed, drafted rows can't be picked, Add ends it", async () => {
  using uses = recordUses();
  await using app = await openThread(threadWithHistory("thread-decision-select", 1), undefined, {
    questions: [
      open("Q4", "yes", "a"),
      open("Q5", "no", "b"),
      open("Q6", "", ""),
      { ...open("Q2", "later", "c"), sourceMessageId: MessageId.make("older") },
    ],
  });
  await openTracker();
  app.setDraft("Q2: now");
  const draftBar = page.getByRole("region", { name: "Your draft" });
  await expect.element(draftBar).toBeVisible();
  await option("Select").click();
  expect(uses.counted()).toEqual({ "tracker-open": 1, "tracker-select": 1 });
  // Select mode shows its own preview of the draft, so the draft bar steps aside.
  await expect.element(draftBar).not.toBeInTheDocument();

  const drafted = page.getByRole("checkbox", { name: "Q2 is already in your draft" });
  await expect.element(drafted).toHaveAttribute("aria-disabled", "true");
  const latest = page.getByRole("checkbox", { name: /latest reply/ });
  await expect.element(latest).toHaveAttribute("aria-checked", "false");

  // The whole row is the toggle.
  await page.getByText("Settle Q4?", { exact: true }).last().click();
  await expect.element(tracker.select("Q4")).toHaveAttribute("aria-checked", "true");
  await expect.element(latest).toHaveAttribute("aria-checked", "mixed");
  await page.getByText("Settle Q6?", { exact: true }).last().click();
  await expect.element(tracker.select("Q6")).toHaveAttribute("aria-checked", "true");
  await expect.element(latest).toHaveAttribute("aria-checked", "mixed");

  // The preview is the whole draft after Add; Q6 has no pick, so Accept skips it.
  const preview = page.getByRole("group", { name: "Your draft after this action" });
  await expect.element(preview).toHaveTextContent("Q2: now+Adds Q4: yes");
  await expect.element(page.getByText("Skipped, no pick: Q6")).toBeVisible();
  await option("Add 1 to draft").click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q2: now\nQ4: yes"));
  await expect.element(option("Select")).toBeVisible();
  await expect.element(draftBar).toBeVisible();
  expect(sentTexts()).toEqual([]);
});

it("Select mode does not carry over to another thread", async () => {
  const first = threadWithHistory("thread-decision-select-thread", 1);
  const other = threadWithHistory("thread-decision-other", 1);
  await using app = await openThread(first, undefined, undefined, [other]);
  const go = (thread: FakeThread) =>
    act(() =>
      app.router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
      }),
    );
  // The Tracker open on both threads, so switching keeps the panel where it is.
  await go(other);
  await openTracker();
  await go(first);
  await openTracker();
  await option("Select").click();
  await expect.element(option("Done")).toBeVisible();

  await go(other);
  await expect.element(option("Select")).toBeVisible();
  expect(page.getByRole("button", { name: "Done", exact: true }).elements()).toHaveLength(0);
});

it("Select mode's preview shows the lines it adds, below a long draft, and takes focus", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-preview", 1));
  await openTracker();
  app.setDraft(Array.from({ length: 30 }, (_, n) => `Earlier line ${n}`).join("\n"));
  await option("Select").click();
  // Tests run without the app's CSS, so the preview's height cap is given here.
  const style = document.createElement("style");
  style.textContent =
    '[aria-label="Your draft after this action"] { max-height: 60px; overflow-y: auto; }';
  document.head.append(style);
  try {
    await page.getByText("Settle Q4?", { exact: true }).last().click();
    const preview = page.getByRole("group", { name: "Your draft after this action" });
    await expect.element(preview).toHaveAttribute("tabindex", "0");
    await vi.waitFor(() => {
      const box = preview.element();
      expect(box.scrollHeight).toBeGreaterThan(box.clientHeight);
      expect(box.scrollTop + box.clientHeight).toBeGreaterThanOrEqual(box.scrollHeight - 1);
    });
  } finally {
    style.remove();
  }
});

it("answering in the Tracker keeps focus there, on the row's next control", async () => {
  const thread = threadWithHistory("thread-decision-focus", 1);
  const older = MessageId.make("older-reply");
  const decidedWithoutAsking = [
    decided("Kept the old index.", 0),
    // The panel counts the newest reply's choices alone, so nothing it shows changes for this one.
    { ...decided("Named it cache.", 0), messageId: older },
  ];
  await using app = await openThread(thread, undefined, { decidedWithoutAsking });
  await openTracker();
  await tracker.accept("Q4", "yes").click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q4: yes"));
  await expect.element(tracker.edit("Q4")).toHaveFocus();
  await tracker.remove("Q4").click();
  await expect.element(tracker.accept("Q4", "yes")).toHaveFocus();
  await option("Q5 is not a decision (adds to your draft)").click();
  await expect.element(tracker.edit("Q5")).toHaveFocus();

  await option("Select").click();
  await page.getByText("Settle Q6?", { exact: true }).last().click();
  await option("Add 1 to draft").click();
  await expect.element(option("Select")).toHaveFocus();

  await page.getByRole("button", { name: /^Decisions/ }).click();
  const veto = (choice: string) => option(`Veto: ${choice} (adds to your draft)`);
  const remove = (choice: string) => option(`Remove the veto from your draft: ${choice}`);
  app.setDraft("");
  for (const choice of ["Kept the old index.", "Named it cache."]) {
    await veto(choice).click();
    await expect.element(remove(choice)).toHaveFocus();
    await remove(choice).click();
    await expect.element(veto(choice)).toHaveFocus();
  }

  // The next snapshot moves no focus.
  await veto("Named it cache.").click();
  const elsewhere = veto("Kept the old index.");
  (elsewhere.element() as HTMLElement).focus();
  app.push(
    snapshotFor(thread, {
      decidedWithoutAsking: [
        ...decidedWithoutAsking,
        { ...decided("Left the flag on.", 1), messageId: older },
      ],
    }),
  );
  await expect.element(veto("Left the flag on.")).toBeInTheDocument();
  await expect.element(elsewhere).toHaveFocus();
});

it("focus after a Dismiss passes over a row's disabled control to the next one", async () => {
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismiss, () => Effect.void);
  await using app = await openThread(
    threadWithHistory("thread-decision-focus-next", 1),
    undefined,
    {
      questions: [open("Q4", "yes", "a"), asked("Q7"), asked("Q8")],
    },
  );
  await openTracker();
  // One line answers both, so Q7's own answers wait and only Edit in composer is left.
  app.setDraft("Q7 and Q8: Postgres");
  await expect.element(page.getByRole("button", { name: /^Q7: Postgres/ })).toBeDisabled();
  // The Tracker's: the card has one of the same name, and comes first.
  await dismissCard("Q4").last().click();
  await expect.element(option("Edit the line that answers Q7 in the composer")).toHaveFocus();
});

it("Select mode ends once nothing is left to select", async () => {
  await using app = await openThread(
    threadWithHistory("thread-decision-select-end", 1),
    undefined,
    {
      questions: [open("Q4", "yes", "a")],
    },
  );
  await openTracker();
  await option("Select").click();
  await expect.element(option("Done")).toBeVisible();
  app.setDraft("Q4: yes");
  await expect.element(option("Select")).toBeVisible();
  expect(page.getByRole("button", { name: "Done", exact: true }).elements()).toHaveLength(0);
});

it("Select mode's Not a decision adds a line per selected question, picks or not", async () => {
  await using app = await openThread(
    threadWithHistory("thread-decision-select-drop", 1),
    undefined,
    { questions: [open("Q4", "yes", "a"), open("Q6", "", "")] },
  );
  await openTracker();
  await option("Select").click();
  // Its heading is the reply's toggle; tests run without the app's CSS, so the box itself has no size.
  await page.getByText("Latest reply", { exact: true }).click();
  await expect
    .element(page.getByRole("checkbox", { name: /latest reply/ }))
    .toHaveAttribute("aria-checked", "true");
  // Without the app's CSS the composer overlaps the dock here, so the radio is clicked in place.
  const notADecision = page.getByRole("radio", { name: "Not a decision" });
  await act(() => notADecision.element().dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await expect.element(notADecision).toHaveAttribute("aria-checked", "true");
  await option("Add 2 to draft").click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q4: not a decision\nQ6: not a decision"));
});

it("Veto puts its line in the draft, the row then shows it with Remove, and a sent one reads Vetoed", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-veto", 1), undefined, {
    decidedWithoutAsking: [
      decided("Kept the old index.", 0),
      decided("Left answer all out.", 1, true),
    ],
  });
  await openTracker();
  const decisionsTab = page.getByRole("button", { name: "Decisions, 1 choice to review" });
  await decisionsTab.click();
  await expect.element(page.getByText("Vetoed", { exact: true })).toBeVisible();
  expect(page.getByRole("button", { name: /^Veto: Left answer all out/ }).elements()).toHaveLength(
    0,
  );

  await option("Veto: Kept the old index. (adds to your draft)").click();
  await vi.waitFor(() => expect(app.draft()).toBe("Veto: Kept the old index."));
  const remove = option("Remove the veto from your draft: Kept the old index.");
  await expect.element(remove).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Decisions", exact: true })).toBeVisible();
  await expect.element(page.getByText("1 veto", { exact: true })).toBeVisible();

  await remove.click();
  await vi.waitFor(() => expect(app.draft()).toBe(""));
  await expect.element(decisionsTab).toBeVisible();
});

// The chat view does not render again for these keys (ChatView.fork.browser.test.tsx), so each part of
// the Tracker has to follow the draft itself.
it("typing on in a line the draft already holds changes what each part of the Tracker shows of it", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-typing", 1), undefined, {
    questions: [open("Q4", "yes", "a"), open("Q5", "no", "b"), asked("Q7")],
    decidedWithoutAsking: [
      decided("Kept the old index.", 0),
      decided("Left the flag on.", 1),
      { ...decided("Named it cache.", 0), messageId: MessageId.make("older-reply") },
    ],
  });
  await openTracker();
  // The panel's own text: the composer shows the same line.
  const shows = (text: string) =>
    vi.waitFor(() =>
      expect(document.querySelector("[data-thread-decisions-panel]")?.textContent).toContain(text),
    );

  app.setDraft("Q4: only");
  await shows("Q4: only");
  app.setDraft("Q4: only on main");
  await shows("Q4: only on main");

  // An asked question keeps its options: the one typed out is chosen, and another replaces the line.
  const typed = page.getByRole("button", { name: /^Q7: Postgres/ });
  app.setDraft("Q7: Post");
  await expect.element(typed).toHaveAttribute("aria-pressed", "false");
  app.setDraft("Q7: Postgres");
  await expect.element(typed).toHaveAttribute("aria-pressed", "true");
  app.setDraft("Q7: Postgres later");
  await expect.element(typed).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: /^Q7: SQLite/ }).click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q7: SQLite"));
  // Only the option changes here: the first line closes the question before and after.
  app.setDraft("go with your picks\nQ4 and Q7: Post");
  await expect.element(typed).toHaveAttribute("aria-pressed", "false");
  app.setDraft("go with your picks\nQ4 and Q7: Postgres");
  await expect.element(typed).toHaveAttribute("aria-pressed", "true");

  app.setDraft("Keep");
  await option("Select").click();
  await tracker.select("Q4").click();
  await shows("Keep");
  app.setDraft("Keep this");
  await shows("Keep this");

  await page.getByRole("button", { name: "Decisions, 2 choices to review" }).click();
  // One veto in the draft at every step, so after the first the vetoes' count draws nothing again.
  const holdsVetoOf = async (vetoed: string, others: ReadonlyArray<string>, toReview: string) => {
    app.setDraft(`Keep this\nVeto: ${vetoed}`);
    const remove = (choice: string) => option(`Remove the veto from your draft: ${choice}`);
    await expect.element(remove(vetoed)).toBeInTheDocument();
    for (const other of others) await expect.element(remove(other)).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: `Decisions, ${toReview}`, exact: true }))
      .toBeInTheDocument();
    await shows(toReview);
    await shows("1 veto in draft");
    await shows("1 veto + other text");
  };
  const [kept, left, named] = ["Kept the old index.", "Left the flag on.", "Named it cache."];
  // An older reply's: the count on the tab stays.
  await holdsVetoOf(named, [kept, left], "2 choices to review");
  await holdsVetoOf(kept, [left, named], "1 choice to review");
  // Both in the newest reply: only the two rows change.
  await holdsVetoOf(left, [kept, named], "1 choice to review");
});

/** Q3 answered, on the Tracker's Decisions tab, with the page's clock faked from here on. */
const openAnsweredQ3 = async () => {
  const app = await openThread(threadWithHistory("thread-decision-reopen", 1), undefined, {
    questions: [
      open("Q4", "yes", "a"),
      {
        ...open("Q3", "yes", "b"),
        state: "answered",
        answerText: "Q3: only on main",
        resolvedAt: "2026-01-01T00:01:00.000Z",
      },
    ],
  });
  await openTracker();
  await page.getByRole("button", { name: "Decisions", exact: true }).click();
  await expect.element(page.getByText("Pick was: yes")).toBeVisible();
  return app;
};

const recordReopens = (reopened: unknown[]) =>
  answerRpc(WS_METHODS.threadDecisionsReopen, (input: never) => {
    reopened.push(input);
    return Effect.void;
  });

it("Reopen waits for its toast's Undo; undone, it never reaches the server", async () => {
  const reopened: unknown[] = [];
  using _reopen = recordReopens(reopened);
  await using _app = await openAnsweredQ3();
  // The page's clock, faked from here, so the 8 s hold passes on demand.
  using _timers = fakeTimers();
  await option("Reopen Q3").click();
  await expect.element(page.getByText("Reopening Q3")).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.element(page.getByText("Reopening Q3")).not.toBeInTheDocument();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reopened).toEqual([]);
});

it("a Reopen again while the undone toast still fades stays held when that toast goes", async () => {
  const reopened: unknown[] = [];
  using _reopen = recordReopens(reopened);
  await using _app = await openAnsweredQ3();
  using _timers = fakeTimers();
  await option("Reopen Q3").click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await option("Reopen Q3").click();
  await vi.waitFor(() => expect(page.getByText("Reopening Q3").elements()).toHaveLength(1), {
    timeout: 5_000,
  });
  expect(reopened).toEqual([]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.element(page.getByText("Reopening Q3")).not.toBeInTheDocument();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reopened).toEqual([]);
});

it("Reopen's toast ✕ cancels like Undo; it never sends the reopen", async () => {
  const reopened: unknown[] = [];
  using _reopen = recordReopens(reopened);
  await using _app = await openAnsweredQ3();
  using _timers = fakeTimers();
  await option("Reopen Q3").click();
  await expect.element(page.getByText("Reopening Q3")).toBeVisible();
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  await expect.element(page.getByText("Reopening Q3")).not.toBeInTheDocument();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reopened).toEqual([]);
});

it("a pointer on Reopen's toast holds its countdown, which sends the reopen once it runs out", async () => {
  const reopened: unknown[] = [];
  using _reopen = recordReopens(reopened);
  await using _app = await openAnsweredQ3();
  using _timers = fakeTimers();
  await option("Reopen Q3").click();
  await expect.element(page.getByText("Reopening Q3")).toBeVisible();
  // A pointer resting on the toast (on its Undo, say) holds the countdown.
  await userEvent.hover(page.getByText("Reopening Q3"));
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reopened).toEqual([]);
  await userEvent.unhover(page.getByText("Reopening Q3"));
  await vi.advanceTimersByTimeAsync(7_000);
  expect(reopened).toEqual([]);
  await vi.advanceTimersByTimeAsync(1_500);
  await vi.waitFor(() => expect(reopened).toHaveLength(1), { timeout: 5_000 });
  expect(reopened[0]).toMatchObject({ label: "Q3" });
  // Sent and answered: the row waits for the snapshot that moves Q3 back to Questions.
  await vi.advanceTimersByTimeAsync(1_000);
  await expect.element(option("Reopen Q3")).toBeDisabled();
});

it("a reopen held while another surface opens keeps its Undo", async () => {
  const reopened: unknown[] = [];
  using _reopen = answerRpc(WS_METHODS.threadDecisionsReopen, (input: never) => {
    reopened.push(input);
    return Effect.void;
  });
  const thread = threadWithHistory("thread-decision-surface", 1);
  await using _app = await openThread(thread, undefined, {
    questions: [
      open("Q4", "yes", "a"),
      {
        ...open("Q3", "yes", "b"),
        state: "answered",
        answerText: "Q3: yes",
        resolvedAt: "2026-01-01T00:01:00.000Z",
      },
    ],
  });
  await openTracker();
  await page.getByRole("button", { name: "Decisions", exact: true }).click();
  using _timers = fakeTimers();
  await option("Reopen Q3").click();
  await expect.element(page.getByText("Reopening Q3")).toBeVisible();
  // Parked takes the panel, so the Tracker's panel unmounts with the reopen still held.
  act(() =>
    useRightPanelStore.getState().open(scopeThreadRef(ENVIRONMENT_ID, thread.id), "parked"),
  );
  await expect.element(page.getByLabelText("Tracker view")).not.toBeInTheDocument();
  expect(reopened).toEqual([]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(reopened).toEqual([]);
});

it("a reopen still held when the page goes away is sent", async () => {
  const reopened: unknown[] = [];
  using _reopen = answerRpc(WS_METHODS.threadDecisionsReopen, (input: never) => {
    reopened.push(input);
    return Effect.void;
  });
  await using _app = await openThread(threadWithHistory("thread-decision-pagehide", 1), undefined, {
    questions: [
      open("Q4", "yes", "a"),
      {
        ...open("Q3", "yes", "b"),
        state: "answered",
        answerText: "Q3: yes",
        resolvedAt: "2026-01-01T00:01:00.000Z",
      },
    ],
  });
  await openTracker();
  await page.getByRole("button", { name: "Decisions", exact: true }).click();
  using _timers = fakeTimers();
  await option("Reopen Q3").click();
  await expect.element(page.getByText("Reopening Q3")).toBeVisible();
  window.dispatchEvent(new Event("pagehide"));
  await vi.waitFor(() => expect(reopened).toHaveLength(1));
  expect(reopened[0]).toMatchObject({ label: "Q3" });
});

it("a send T3 refuses leaves the draft as it was, with T3's reason alone", async () => {
  // The composer's own send is held unanswered, so T3 refuses the next one while it is in flight.
  await using app = await openThread(threadWithHistory("thread-decision-refused", 1), {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await openTracker();
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("First{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toEqual(["First"]));
  app.setDraft("Q4: yes\nKeep this");

  await sendDraft().click();
  await expect.element(page.getByText("Still sending your previous message.")).toBeVisible();
  await vi.waitFor(() => expect(app.draft()).toBe("Q4: yes\nKeep this"));
  expect(page.getByText("Not sent", { exact: true }).elements()).toHaveLength(0);
  expect(sentTexts()).toHaveLength(1);

  // Unanswered, the first send gives up after a minute, and its toast lies over a later test.
  await rejectPendingCommand("The provider is unavailable.");
  await expect.element(page.getByText("Message not sent", { exact: true })).toBeVisible();
});

// No fake environment makes the composer refuse without a word, so its handle is faked here.
it.each([
  ["blocked", false, true],
  ["refused", false, false],
  // A send that throws is T3's to report; nothing goes unhandled.
  ["sent", true, false],
] as const)(
  "Send draft reports false when the composer's send is %s (throws: %s), and says Not sent only if nothing else did",
  async (outcome, throws, toasted) => {
    // Recorded, not shown: a toast left on screen would leak into the next test.
    const add = vi.spyOn(toastManager, "add").mockReturnValue("toast");
    const sendingRef: { current: Promise<void> | null } = { current: null };
    const composer = {
      submit: () => {
        if (throws) sendingRef.current = Promise.reject(new Error("socket closed"));
        return outcome;
      },
    } as Partial<ChatComposerHandle> as ChatComposerHandle;
    const results: Array<Promise<boolean>> = [];
    function Harness() {
      const { sendDraft } = useDraftActions({
        composerRef: { current: composer },
        promptRef: { current: "Keep this" },
        sendingRef,
        draftTarget: scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("thread-decision-blocked")),
      });
      return (
        <button type="button" onClick={() => results.push(sendDraft())}>
          Send draft
        </button>
      );
    }
    await using _app = await render(<Harness />, { router: false });
    await page.getByRole("button", { name: "Send draft" }).click();
    await expect(results[0]).resolves.toBe(false);
    expect(add.mock.calls.some(([toast]) => toast.title === "Not sent")).toBe(toasted);
    add.mockRestore();
  },
);

it("Remove edits the stored draft, not the composer's text when that is another answer", async () => {
  const draftTarget = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("thread-decision-store-draft"));
  useComposerDraftStore.getState().setPrompt(draftTarget, "Keep this\nQ4: yes");
  // The composer shows the answer to T3's own pending question.
  const promptRef = { current: "Pending answer" };
  const composer = {
    resetCursorState: () => {},
  } as Partial<ChatComposerHandle> as ChatComposerHandle;
  function Harness() {
    const { removeLine } = useDraftActions({
      composerRef: { current: composer },
      promptRef,
      sendingRef: { current: null },
      draftTarget,
    });
    return (
      <button type="button" onClick={() => removeLine("Q4: yes")}>
        Remove
      </button>
    );
  }
  await using _app = await render(<Harness />, { router: false });
  await page.getByRole("button", { name: "Remove" }).click();
  expect(useComposerDraftStore.getState().getComposerDraft(draftTarget)?.prompt).toBe("Keep this");
});

it("a send the server rejects leaves the draft as it was", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-rejected", 1), {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await openTracker();
  app.setDraft("Q4: yes\nKeep this");
  await sendDraft().click();
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Q4: yes\nKeep this"]));

  // T3 reports the failure and puts the draft back.
  await rejectPendingCommand("The provider is unavailable.");
  await vi.waitFor(() => expect(app.draft()).toBe("Q4: yes\nKeep this"));
  expect(page.getByText("Not sent", { exact: true }).elements()).toHaveLength(0);
});

it("Send draft waits for its send in flight, so a next answer cannot overtake it", async () => {
  await using app = await openThread(threadWithHistory("thread-decision-in-flight", 1), {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await openTracker();
  app.setDraft("Q4: yes");
  await sendDraft().click();
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Q4: yes"]));
  app.setDraft("Q5: only on main");
  await expect.element(page.getByText("1 answer", { exact: true })).toBeVisible();
  await expect.element(sendDraft()).toBeDisabled();

  // Answered here, so that its toast goes with this app and not over a later test.
  await rejectPendingCommand("The provider is unavailable.");
  await expect.element(page.getByText("Message not sent", { exact: true })).toBeVisible();
});

it("the Tracker's shortcut opens it, and closes the panel while it shows", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  await using _app = await openThread(threadWithHistory("thread-decision-shortcut", 1));
  await page.viewport(1400, 900);
  await expect.element(page.getByRole("button", { name: /^Open Tracker/ })).toBeVisible();
  const view = page.getByLabelText("Tracker view");
  await userEvent.keyboard("{Control>}{Shift>}y{/Shift}{/Control}");
  await expect.element(view).toBeVisible();
  await userEvent.keyboard("{Control>}{Shift>}y{/Shift}{/Control}");
  await expect.element(view).not.toBeInTheDocument();
});

const dismissCard = (label: string) =>
  option(`Dismiss ${label} without answering (tells the agent nothing)`);
const sentMessages = () =>
  dispatchedCommands().flatMap((command) => (command.type === "message.dispatch" ? [command] : []));

it("the question card's whole row is its one collapse control, with the chevron inside it", async () => {
  // The closed row's question needs desktop width (at phone width it truncates away).
  await page.viewport(1400, 900);
  await using _app = await openThread(threadWithHistory("thread-decision-one-toggle", 1));
  await expect.element(accept("Q4", "yes")).not.toBeInTheDocument();
  await showCard("Q4");
  await expect.element(accept("Q4", "yes")).toBeVisible();
  const card = document.querySelector<HTMLElement>("[data-thread-decision]")!;
  // One element says whether the card is open; the chevron is drawn, not a control.
  expect(card.querySelectorAll("[aria-expanded]")).toHaveLength(1);
  await page.getByRole("button", { name: "Hide Q4", exact: true }).click();
  await expect.element(accept("Q4", "yes")).not.toBeInTheDocument();
  await expect.element(rowQuestion()).toBeVisible();
  expect(card.querySelectorAll("[aria-expanded]")).toHaveLength(1);
  // The controls above the trigger still answer their own clicks.
  await page.getByRole("button", { name: "Next question" }).click();
  await expect.element(page.getByText("2/3")).toBeVisible();
  await page.getByRole("button", { name: "Show Q5", exact: true }).click();
  await expect.element(accept("Q5", "no")).toBeVisible();
});

it("Dismiss on the card closes the question at once, sends nothing, and Undo reopens it", async () => {
  const dismissed: unknown[] = [];
  const reopened: unknown[] = [];
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismiss, (input: never) => {
    dismissed.push(input);
    return Effect.void;
  });
  using _reopen = answerRpc(WS_METHODS.threadDecisionsReopen, (input: never) => {
    reopened.push(input);
    return Effect.void;
  });
  const thread = threadWithHistory("thread-decision-dismiss-card", 1);
  await using app = await openThread(thread, { acceptCommands: true });
  await dismissCard("Q4").click();
  await vi.waitFor(() =>
    expect(dismissed).toEqual([{ threadId: thread.id, label: "Q4", sourceMessageId: "reply" }]),
  );
  await expect.element(page.getByText("Dismissed Q4")).toBeVisible();
  expect(app.draft()).toBe("");
  expect(sentTexts()).toEqual([]);
  // At once, with no hold for an Undo: Undo is a Reopen of its own.
  expect(reopened).toEqual([]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await vi.waitFor(() =>
    expect(reopened).toEqual([{ threadId: thread.id, label: "Q4", sourceMessageId: "reply" }]),
  );
  await expect.element(page.getByText("Dismissed Q4")).not.toBeInTheDocument();
});

it("Dismiss on a Tracker row closes it without a message, and it lists under Dismissed", async () => {
  const dismissed: unknown[] = [];
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismiss, (input: never) => {
    dismissed.push(input);
    return Effect.void;
  });
  const thread = threadWithHistory("thread-decision-dismiss-row", 1);
  await using app = await openThread(thread, { acceptCommands: true });
  await openTracker();
  await option("Dismiss Q5 without answering (tells the agent nothing)").click();
  await vi.waitFor(() =>
    expect(dismissed).toEqual([{ threadId: thread.id, label: "Q5", sourceMessageId: "reply" }]),
  );
  // The row leaves with the snapshot; focus moves on to the next row's first answer.
  await vi.waitFor(() =>
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Accept Q6: later (adds to your draft)",
    ),
  );
  expect(app.draft()).toBe("");
  expect(sentTexts()).toEqual([]);

  const after = snapshotFor(thread);
  await app.push({
    ...after,
    questions: after.questions.map((question) =>
      question.label === "Q5"
        ? { ...question, state: "dismissed" as const, resolvedAt: "2026-01-01T00:02:00.000Z" }
        : question,
    ),
    openCount: 2,
  });
  await expect.element(tracker.accept("Q5", "no")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Decisions", exact: true }).click();
  const section = page.getByRole("region", { name: "Dismissed", exact: true });
  await expect.element(section.getByText("Settle Q5?")).toBeVisible();
  await expect.element(section.getByRole("button", { name: "Reopen Q5" })).toBeEnabled();
  await expect.element(page.getByText("1 dismissed")).toBeVisible();
});

it("a sent message hides the open questions until the judge has read it", async () => {
  const thread = threadWithHistory("thread-decision-hold-judged", 1);
  await using app = await openThread(thread, { acceptCommands: true });
  await showCard("Q4");
  await openTracker();
  await expect.element(accept("Q4", "yes")).toBeVisible();
  await expect.element(tracker.accept("Q5", "no")).toBeVisible();

  await userEvent.click(editor());
  await userEvent.keyboard("Q4: only on main{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Q4: only on main"]));
  await expect.element(accept("Q4", "yes")).not.toBeInTheDocument();
  expect(document.querySelector("[data-thread-decision]")).toBeNull();
  await expect.element(page.getByText("Reading your message")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Questions", exact: true })).toBeVisible();

  // The judge read it and closed Q4: the rest come back.
  const [sent] = sentMessages();
  const after = snapshotFor(thread);
  await app.push({
    ...after,
    questions: after.questions.map((question) =>
      question.label === "Q4" ? { ...question, state: "answered" as const } : question,
    ),
    openCount: 2,
    lastTypedMessageRead: sent!.messageId,
  });
  await expect.element(accept("Q5", "no")).toBeVisible();
  await expect.element(tracker.accept("Q6", "later")).toBeVisible();
  await expect.element(page.getByText("Reading your message")).not.toBeInTheDocument();
});

it("a sent message's questions come back when its run ends, though the judge never read it", async () => {
  const thread = threadWithHistory("thread-decision-hold-run", 1);
  await using _app = await openThread(thread, { acceptCommands: true });
  await showCard("Q4");
  await expect.element(accept("Q4", "yes")).toBeVisible();
  await userEvent.click(editor());
  await userEvent.keyboard("Tell me more{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Tell me more"]));
  await expect.element(accept("Q4", "yes")).not.toBeInTheDocument();

  const [sent] = sentMessages();
  const running = runningRun(thread.id, "thread-decision-hold-run-run-1", 2, sent!.messageId);
  await emitThreadEvent(thread.id, { type: "run.updated", payload: running });
  await emitThreadEvent(thread.id, {
    type: "turn-item.updated",
    payload: userItem(thread.id, running.id, sent!.messageId, 2, "Tell me more"),
  });
  // The server has the message and its run still runs: still held.
  await expect.element(page.getByText("Tell me more")).toBeVisible();
  expect(document.querySelector("[data-thread-decision]")).toBeNull();

  await emitThreadEvent(thread.id, {
    type: "run.updated",
    payload: { ...running, status: "completed", completedAt: running.requestedAt },
  });
  await expect.element(accept("Q4", "yes")).toBeVisible();
});

it("the card's Dismiss waits while the draft answers its question, and hands focus on", async () => {
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismiss, () => Effect.void);
  const thread = threadWithHistory("thread-decision-dismiss-focus", 1);
  await using app = await openThread(thread, { acceptCommands: true });
  await showCard("Q4");
  await answer("Q4").click();
  await vi.waitFor(() => expect(app.draft()).toBe("Q4: "));
  await expect.element(dismissCard("Q4")).toBeDisabled();
  app.setDraft("");
  await expect.element(dismissCard("Q4")).toBeEnabled();

  // The card moves on to the next question, and focus stays on its row.
  await dismissCard("Q4").click();
  await expect.element(accept("Q5", "no")).toBeVisible();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Hide Q5");
});

it("Undo says it is reopening until the reopen is done", async () => {
  let release = () => {};
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismiss, () => Effect.void);
  using _reopen = answerRpc(WS_METHODS.threadDecisionsReopen, () => Effect.promise(() => done));
  const thread = threadWithHistory("thread-decision-undo-pending", 1);
  await using _app = await openThread(thread, { acceptCommands: true });
  await dismissCard("Q4").click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.element(page.getByText("Reopening Q4…")).toBeVisible();
  await expect.element(page.getByText("It goes back to Questions.")).toBeVisible();
  await expect.element(page.getByText(/^Nothing was sent/)).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  release();
  await expect.element(page.getByText("Reopening Q4…")).not.toBeInTheDocument();
});

it("a send's hold keeps the card's question and collapse", async () => {
  const thread = threadWithHistory("thread-decision-hold-keeps-view", 1);
  // At phone width an open card leaves the composer no room to click.
  await page.viewport(1400, 900);
  await using app = await openThread(thread, { acceptCommands: true });
  await page.getByRole("button", { name: "Next question" }).click();
  await showCard("Q5");
  await expect.element(accept("Q5", "no")).toBeVisible();

  await userEvent.click(editor());
  await userEvent.keyboard("Tell me more{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Tell me more"]));
  await vi.waitFor(() => expect(document.querySelector("[data-thread-decision]")).toBeNull());

  const [sent] = sentMessages();
  await app.push({ ...snapshotFor(thread), lastTypedMessageRead: sent!.messageId });
  await expect.element(page.getByRole("button", { name: "Hide Q5", exact: true })).toBeVisible();
  await expect.element(accept("Q5", "no")).toBeVisible();
  await expect.element(page.getByText("2/3")).toBeVisible();
});

it("a second press on Dismiss while the first is on its way dismisses nothing more", async () => {
  let release = () => {};
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  const dismissed: unknown[] = [];
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismiss, (input: never) => {
    dismissed.push(input);
    return Effect.promise(() => done);
  });
  // Alone, so the card stays on it: with another question it would move on to that one's Dismiss.
  await using _app = await openThread(
    threadWithHistory("thread-decision-dismiss-twice", 1),
    { acceptCommands: true },
    { questions: [open("Q4", "yes", "it stopped cleanly")] },
  );
  await dismissCard("Q4").click();
  await vi.waitFor(() => expect(dismissed).toHaveLength(1));
  // The DOM's own click: a locator's would wait for the button to be enabled.
  (dismissCard("Q4").element() as HTMLButtonElement).click();
  await expect.element(dismissCard("Q4")).toBeDisabled();
  release();
  await expect.element(dismissCard("Q4")).toBeEnabled();
  // Any number of toasts: a second one is the count's to name.
  await vi.waitFor(() => expect(page.getByText("Dismissed Q4").elements()).not.toHaveLength(0));
  expect(dismissed, "dismissals sent").toHaveLength(1);
});

it("dismissing the card's last question hands focus to the composer", async () => {
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismiss, () => Effect.void);
  const thread = threadWithHistory("thread-decision-dismiss-last", 1);
  await using _app = await openThread(
    thread,
    { acceptCommands: true },
    { questions: [open("Q4", "yes", "it stopped cleanly")] },
  );
  await dismissCard("Q4").click();
  await vi.waitFor(() => expect(editor().element().contains(document.activeElement)).toBe(true));
});

it("dismissing the Tracker's last open question hands focus to the composer", async () => {
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismiss, () => Effect.void);
  const thread = threadWithHistory("thread-decision-dismiss-last-row", 1);
  await using _app = await openThread(
    thread,
    { acceptCommands: true },
    { questions: [open("Q4", "yes", "it stopped cleanly")] },
  );
  await openTracker();
  // The row's, which reads "Dismiss"; the card's is its ✕, with the same name.
  await page.getByText("Dismiss", { exact: true }).click();
  await vi.waitFor(() => expect(editor().element().contains(document.activeElement)).toBe(true));
});

it("an agent's settling reads as the agent's, and its Undo is Reopen, held behind its toast", async () => {
  const reopened: unknown[] = [];
  using _reopen = answerRpc(WS_METHODS.threadDecisionsReopen, (input: never) => {
    reopened.push(input);
    return Effect.void;
  });
  const settled = (label: string, state: "answered" | "dropped", answerText: string) => ({
    ...open(label, "yes", "why"),
    state,
    answerText,
    answerMessageId: state === "answered" ? MessageId.make("said") : null,
    resolvedAt: "2026-01-01T00:01:00.000Z",
    settledByAgent: true,
  });
  await using _app = await openThread(
    threadWithHistory("thread-decision-agent-settled", 1),
    undefined,
    {
      questions: [
        open("Q6", "yes", "a"),
        settled("Q3", "answered", "resume it"),
        settled("Q4", "dropped", "the table was removed"),
        {
          ...open("Q5", "yes", "b"),
          state: "answered",
          answerText: "Q5: yes",
          resolvedAt: "2026-01-01T00:02:00.000Z",
        },
      ],
    },
  );
  await openTracker();
  await page.getByRole("button", { name: "Decisions", exact: true }).click();
  const row = (label: string) =>
    document.querySelector(`li[data-thread-decision="${label}"]`)?.textContent ?? "";
  await vi.waitFor(() => expect(row("Q3")).toContain("Settled by the agentresume it"));
  expect(row("Q4")).toContain("Settled by the agentthe table was removed");
  // A person's answer keeps its own words.
  expect(row("Q5")).toContain("YouQ5: yes");
  expect(row("Q5")).not.toContain("Settled by the agent");
  expect(
    document.querySelector('section[aria-label="Not a decision"] [data-thread-decision="Q4"]'),
  ).not.toBeNull();
  await expect.element(option("Reopen Q5")).toBeEnabled();
  await expect.element(option("Reopen Q3")).not.toBeInTheDocument();
  await expect
    .element(option("Undo the agent's settling of Q4 (reopens it)"))
    .toHaveTextContent("Undo");

  using _timers = fakeTimers();
  await option("Undo the agent's settling of Q3 (reopens it)").click();
  await expect.element(page.getByText("Reopening Q3")).toBeVisible();
  await vi.advanceTimersByTimeAsync(9_000);
  await vi.waitFor(() => expect(reopened).toHaveLength(1), { timeout: 5_000 });
  expect(reopened[0]).toMatchObject({ label: "Q3", sourceMessageId: "reply" });
});

const readBackButton = () => option("Check earlier messages");
const checking = () => option("Checking earlier messages…");
const reading = (read: number, total: number, closed = 0) => ({
  running: true,
  read,
  total,
  closed,
  error: null,
});

it("offers the read-back only while questions from before the judge are open, and only once it ran", async () => {
  const thread = threadWithHistory("thread-decision-read-back-offer", 1);
  await using app = await openThread(thread);
  await openTracker();
  await expect.element(tracker.accept("Q4", "yes")).toBeVisible();
  await expect.element(readBackButton()).not.toBeInTheDocument();
  await app.push({ ...snapshotFor(thread), readBackCount: 2 });
  await expect.element(readBackButton()).toBeEnabled();
  // Its name is what it shows; the count describes it.
  await expect
    .element(readBackButton())
    .toHaveAccessibleDescription("2 questions asked before the judge took over");
  // Select mode has its own bar.
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await expect.element(readBackButton()).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect.element(readBackButton()).toBeVisible();
  // The read-back ran (here, or on another client): the snapshot stops offering it.
  await app.push({ ...snapshotFor(thread), readBackCount: 0 });
  await expect.element(readBackButton()).not.toBeInTheDocument();
});

it("the read-back shows the server's progress on every client, and says how it ended", async () => {
  const calls: unknown[] = [];
  let refuse = false;
  using _readBack = answerRpc(WS_METHODS.threadDecisionsReadBack, (input: never) => {
    calls.push(input);
    return refuse
      ? Effect.fail(
          new ThreadDecisionsError({
            message: "This thread's earlier messages are already being read.",
          }),
        )
      : Effect.void;
  });
  const thread = threadWithHistory("thread-decision-read-back-run", 1);
  await using app = await openThread(thread);
  await openTracker();
  await app.push({ ...snapshotFor(thread), readBackCount: 1 });
  await readBackButton().click();
  await vi.waitFor(() => expect(calls).toEqual([{ threadId: thread.id }]));

  // Running is the server's: shown from the snapshot, whichever client started it.
  await app.push({ ...snapshotFor(thread), readBackCount: 1, readBack: reading(1, 2) });
  await expect.element(checking()).toHaveAttribute("aria-disabled", "true");
  await expect.element(page.getByRole("status").getByText("1 of 2 messages read")).toBeVisible();
  // Busy, it keeps the focus it had, and a click sends nothing.
  expect(checking().element()).toBe(document.activeElement);
  checking()
    .element()
    .dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await expect.poll(() => calls.length).toBe(1);
  // A tab switch keeps it: the panel, not the tab, holds the snapshot.
  await page.getByRole("button", { name: "Decisions", exact: true }).click();
  await page.getByRole("button", { name: /^Questions/ }).click();
  await expect.element(checking()).toHaveAttribute("aria-disabled", "true");

  // It failed: the error reaches the client, the offer stays, and so does focus on it.
  checking().element().focus();
  await app.push({
    ...snapshotFor(thread),
    readBackCount: 1,
    readBack: { ...reading(2, 2), running: false, error: "1 of 2 messages got no answer." },
  });
  await expect.element(page.getByText("Could not read your earlier messages")).toBeVisible();
  await expect
    .element(
      page.getByRole("status").getByText("Last check failed: 1 of 2 messages got no answer."),
    )
    .toBeVisible();
  await expect.element(readBackButton()).not.toHaveAttribute("aria-disabled");
  expect(readBackButton().element()).toBe(document.activeElement);

  // A refused start toasts the server's words. From the keyboard, as focus is on it: the toasts sit
  // over the panel's top right, where a pointer would land on them.
  refuse = true;
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByText("This thread's earlier messages are already being read."))
    .toBeVisible();
  refuse = false;

  // It succeeded: the offer goes, the toast says what it closed, and focus stays in the Tracker.
  expect(readBackButton().element()).toBe(document.activeElement);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(calls).toHaveLength(3));
  await app.push({ ...snapshotFor(thread), readBackCount: 1, readBack: reading(0, 2) });
  await expect.element(checking()).toBeVisible();
  checking().element().focus();
  await app.push({
    ...snapshotFor(thread),
    readBackCount: 0,
    readBack: { ...reading(2, 2, 1), running: false },
  });
  await expect
    .element(page.getByText("Read your earlier messages: 1 question closed"))
    .toBeVisible();
  await expect.element(readBackButton()).not.toBeInTheDocument();
  await vi.waitFor(() =>
    expect(page.getByRole("button", { name: "Select", exact: true }).element()).toBe(
      document.activeElement,
    ),
  );
});

it("the read-back keeps one bar and live region for its whole run, and its end takes no focus it never had", async () => {
  const thread = threadWithHistory("thread-decision-read-back-one-bar", 1);
  await using app = await openThread(thread, { acceptCommands: true });
  await openTracker();
  await app.push({ ...snapshotFor(thread), readBackCount: 3 });
  await expect.element(readBackButton()).toBeVisible();
  const region = () => document.querySelector('[data-tracker-row="read-back"] [role="status"]');
  // Empty, it is already in the accessibility tree, so the first progress line is announced.
  const idle = region();
  expect(idle?.textContent).toBe("");
  expect(getComputedStyle(idle!).display).not.toBe("none");
  await app.push({ ...snapshotFor(thread), readBackCount: 3, readBack: reading(0, 2) });
  await expect.element(page.getByRole("status").getByText("0 of 2 messages read")).toBeVisible();
  expect(region()).toBe(idle);

  // A send mid-run holds the open questions: the same bar stays.
  await userEvent.click(editor());
  await userEvent.keyboard("go on{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toEqual(["go on"]));
  await expect.element(page.getByText("Reading your message")).toBeVisible();
  expect(region()).toBe(idle);
  const [sent] = sentMessages();
  checking().element().focus();

  // The read-back closes the last open question mid-run: the same bar stays, focus on it.
  const answered = snapshotFor(thread).questions.map((question) => ({
    ...question,
    state: "answered" as const,
    answerText: "yes",
    resolvedAt: "2026-01-02T00:00:00.000Z",
  }));
  await app.push({
    ...snapshotFor(thread, { questions: answered }),
    lastTypedMessageRead: sent!.messageId,
    readBack: reading(1, 2, 3),
  });
  await expect.element(page.getByText("No open questions")).toBeVisible();
  await expect.element(page.getByRole("status").getByText("1 of 2 messages read")).toBeVisible();
  expect(region()).toBe(idle);
  expect(checking().element()).toBe(document.activeElement);

  // It ends while this client's focus has left the bar, for the page: the toast, and focus stays put.
  checking().element().blur();
  expect(document.activeElement).toBe(document.body);
  await app.push({
    ...snapshotFor(thread, { questions: answered }),
    lastTypedMessageRead: sent!.messageId,
    readBack: { ...reading(2, 2, 3), running: false },
  });
  await expect
    .element(page.getByText("Read your earlier messages: 3 questions closed"))
    .toBeVisible();
  await expect.element(readBackButton()).not.toBeInTheDocument();
  expect(document.activeElement).toBe(document.body);
});

it("warns on the Questions tab of a label line nothing could read, and shows its reply", async () => {
  const thread = threadWithHistory("thread-decision-unread-lines", 1);
  await using app = await openThread(thread);
  await openTracker();
  await expect.element(tracker.accept("Q4", "yes")).toBeVisible();
  const warning = () => page.getByRole("region", { name: /^Could not read/ });
  await expect.element(warning()).not.toBeInTheDocument();
  const line = {
    messageId: MessageId.make("reply"),
    createdAt: "2026-01-01T00:00:00.000Z",
    lineNumber: 3,
    label: "Q7",
    line: "- **Q7, push fork/main:** Force-push it?",
    kind: "unreadable" as const,
  };
  await app.push({ ...snapshotFor(thread), unreadLines: [line] });
  await expect.element(warning()).toHaveAccessibleName("Could not read 1 label line");
  await expect.element(warning().getByText(line.line, { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Show the reply with Q7's line in the chat", exact: true })
    .click();
  // The citation reveal quotes the line from its label on, as the rendered reply has it.
  await vi.waitFor(() =>
    expect(assistantCitationFromLocation(`/#${app.router.state.location.hash}`)).toMatchObject({
      threadId: thread.id,
      messageId: "reply",
      text: "Q7, push fork/main: Force-push it?",
    }),
  );
  // It stays with no question open, and goes once the server clears it.
  await app.push({ ...snapshotFor(thread, { questions: [] }), unreadLines: [line] });
  await expect.element(page.getByText("No open questions", { exact: true })).toBeVisible();
  await expect.element(warning()).toBeVisible();
  await app.push(snapshotFor(thread, { questions: [] }));
  await expect.element(warning()).not.toBeInTheDocument();
});

// Q118 on the work Mac (2026-12-01): a line naming another pick than an asked question's card was read, so
// its warning says so rather than "Could not read".
it("words a line naming another pick than its card apart from a line nothing could read", async () => {
  const thread = threadWithHistory("thread-decision-other-pick", 1);
  await using app = await openThread(thread);
  await openTracker();
  await expect.element(tracker.accept("Q4", "yes")).toBeVisible();
  const unreadable = () => page.getByRole("region", { name: /^Could not read/ });
  const otherPick = () => page.getByRole("region", { name: /another pick/ });
  const at = { messageId: MessageId.make("reply"), createdAt: "2026-01-01T00:00:00.000Z" };
  const unread = {
    ...at,
    lineNumber: 3,
    label: "Q7",
    line: "- **Q7, push fork/main:** Force-push it?",
    kind: "unreadable" as const,
  };
  const picked = {
    ...at,
    lineNumber: 5,
    label: "Q118",
    line: "Q118, waiting batch rows: How long may it wait? My pick is no limit: it finishes.",
    kind: "otherPick" as const,
  };
  await app.push({ ...snapshotFor(thread), unreadLines: [unread, picked] });
  await expect.element(unreadable()).toHaveAccessibleName("Could not read 1 label line");
  await expect
    .element(otherPick())
    .toHaveAccessibleName("Q118 here names another pick than its card");
  await expect.element(otherPick().getByText(picked.line, { exact: true })).toBeVisible();
  await expect
    .element(unreadable().getByText(picked.line, { exact: true }))
    .not.toBeInTheDocument();
  await expect
    .element(
      page.getByRole("status").filter({
        hasText:
          /^Could not read 1 label line\. Q118 here names another pick than its card, 1 line$/,
      }),
    )
    .toBeInTheDocument();
  const advice = (text: RegExp) => otherPick().getByText(text);
  await expect.element(advice(/^This line changed nothing: the card keeps/)).toBeVisible();
  // Alone, it says nothing of reading.
  await app.push({ ...snapshotFor(thread), unreadLines: [picked] });
  await expect.element(unreadable()).not.toBeInTheDocument();
  await expect.element(otherPick()).toBeVisible();
  // A second line of the warned label leaves the heading as it is; the live region counts it, so it is heard.
  const again = { ...picked, lineNumber: 9 };
  await app.push({ ...snapshotFor(thread), unreadLines: [picked, again] });
  await expect
    .element(otherPick())
    .toHaveAccessibleName("Q118 here names another pick than its card");
  await expect
    .element(
      page.getByRole("status").filter({
        hasText: /^Q118 here names another pick than its card, 2 lines$/,
      }),
    )
    .toBeInTheDocument();
  await expect.element(advice(/^These lines changed nothing: each card keeps/)).toBeVisible();
  // Two labels: the heading and its cards agree in number.
  const other = {
    ...picked,
    lineNumber: 11,
    label: "Q119",
    line: picked.line.replace("Q118", "Q119"),
  };
  await app.push({ ...snapshotFor(thread), unreadLines: [picked, other] });
  await expect
    .element(otherPick())
    .toHaveAccessibleName("Q118, Q119 here name another pick than their cards");
});

// Fable's P2-2 and P3 (PR #28): a warning no asking will clear has a Dismiss; the list scrolls; and a
// warning that arrives while the tab is open is announced.
it("Dismiss on an unread line's warning sends that line, and the warning is announced", async () => {
  const dismissed: unknown[] = [];
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismissUnreadLine, (input: never) => {
    dismissed.push(input);
    return Effect.void;
  });
  const thread = threadWithHistory("thread-decision-unread-dismiss", 1);
  await using app = await openThread(thread, { acceptCommands: true });
  await openTracker();
  const announced = () =>
    page.getByRole("status").filter({ hasText: /^Could not read 1 label line$/ });
  await expect.element(announced()).not.toBeInTheDocument();
  const line = {
    messageId: MessageId.make("reply"),
    createdAt: "2026-01-01T00:00:00.000Z",
    lineNumber: 3,
    label: "Q7",
    line: "Q7 is recorded.",
    kind: "unreadable" as const,
  };
  await app.push({ ...snapshotFor(thread), unreadLines: [line] });
  await expect.element(announced()).toBeInTheDocument();
  const list = page.getByRole("region", { name: /^Could not read/ }).getByRole("list");
  const style = getComputedStyle(list.element());
  expect([style.maxHeight === "none", style.overflowY]).toEqual([false, "auto"]);
  const dismiss = page.getByRole("button", {
    name: "Dismiss the warning about Q7's line (tells the agent nothing)",
    exact: true,
  });
  await dismiss.click();
  await vi.waitFor(() =>
    expect(dismissed).toEqual([{ threadId: thread.id, messageId: "reply", lineNumber: 3 }]),
  );
  expect(sentTexts()).toEqual([]);
  // The row leaves with the snapshot; focus goes to the Questions tab, the last row gone.
  await app.push(snapshotFor(thread));
  await expect.element(dismiss).not.toBeInTheDocument();
  await vi.waitFor(() =>
    expect(document.activeElement?.getAttribute("data-tracker-control")).toBe("questions"),
  );
});

// The next line's Dismiss would take a second Enter for a warning nobody meant to dismiss.
it("a refused Dismiss of an unread line moves no focus to the next line's", async () => {
  let refuse = () => {};
  const refused = new Promise<void>((resolve) => {
    refuse = resolve;
  });
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismissUnreadLine, () =>
    Effect.promise(() => refused).pipe(
      Effect.andThen(Effect.fail(new ThreadDecisionsError({ message: "No such line." }))),
    ),
  );
  const thread = threadWithHistory("thread-decision-unread-refused", 1);
  await using app = await openThread(thread, { acceptCommands: true });
  await openTracker();
  const unreadLines = ["Q7", "Q8"].map((label, at) => ({
    messageId: MessageId.make("reply"),
    createdAt: "2026-01-01T00:00:00.000Z",
    lineNumber: at + 3,
    label,
    line: `${label} is recorded.`,
    kind: "unreadable" as const,
  }));
  await app.push({ ...snapshotFor(thread), unreadLines });
  const dismiss = (label: string) =>
    page.getByRole("button", { name: new RegExp(`^Dismiss the warning about ${label}'s line`) });
  await dismiss("Q7").click();
  await expect.element(dismiss("Q7")).toBeDisabled();
  refuse();
  await expect.element(dismiss("Q7")).toBeEnabled();
  // Nor does a later snapshot.
  await app.push({ ...snapshotFor(thread), unreadLines });
  await expect.element(dismiss("Q8")).not.toHaveFocus();
});

// An agent's `feature/<key>-web` read "feature/-web" when the markdown took `<key>` for a tag.
const LITERAL = "<key> <path> a < b > c";
const literal = (field: string) => `${field} ${LITERAL}`;
// Text, not attributes: what the row shows.
const shownText = (selector: string) => document.querySelector(selector)?.textContent ?? "";

it("every field of an asked question shows raw HTML as written, on the card and the Tracker row", async () => {
  await using _app = await openThread(threadWithHistory("thread-decision-literal", 1), undefined, {
    questions: [
      {
        ...asked("Q7"),
        keyWords: literal("words"),
        // A field that starts with a tag, and a line that is only one (an HTML block, another parse).
        question: `<lead> starts ${literal("question")}`,
        pick: literal("pick"),
        reason: literal("reason"),
        options: [
          { label: literal("pick"), detail: literal("detail") },
          { label: literal("other") },
        ],
        context: `<only>\n\n**Bold** context ${LITERAL}`,
        blocks: literal("blocks"),
      },
    ],
  });
  await showCard("Q7");
  const fields = [
    ...["words", "question", "pick", "reason", "detail", "other", "blocks"].map(literal),
    "<lead> starts",
    "<only>",
  ];
  const card = page.getByRole("group", { name: "Question Q7" });
  await card.getByRole("button", { name: "Context" }).click();
  await expect.element(card.getByText("Bold", { exact: true })).toBeVisible();
  const cardText = card.element().textContent ?? "";
  for (const field of [...fields, `context ${LITERAL}`]) expect(cardText).toContain(field);
  // Context keeps its markdown.
  expect(card.element().querySelector("strong")?.textContent).toBe("Bold");

  await openTracker();
  const row = '[data-thread-decisions-panel] [data-thread-decision="Q7"]';
  await page
    .elementLocator(document.querySelector(row)!)
    .getByRole("button", { name: "Context" })
    .click();
  await vi.waitFor(() => expect(document.querySelector(`${row} strong`)?.textContent).toBe("Bold"));
  for (const field of [...fields, `context ${LITERAL}`]) expect(shownText(row)).toContain(field);
});

it("a reply's questions, answers, choices, parked items and your pins show raw HTML as written", async () => {
  const thread = threadWithHistory("thread-decision-literal-reply", 1);
  await using _app = await openThread(thread, undefined, {
    questions: [
      {
        ...open("Q4", literal("pick"), literal("reason")),
        keyWords: literal("words"),
        question: literal("question"),
      },
      {
        ...open("Q3", "yes", "b"),
        question: literal("answered"),
        state: "answered",
        answerText: literal("answer"),
        resolvedAt: "2026-01-01T00:01:00.000Z",
      },
    ],
    decidedWithoutAsking: [decided(literal("decided"), 0)],
    parked: [
      {
        id: 1,
        kind: "me",
        text: literal("parked"),
        state: "open",
        parkedBy: "agent",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        resolvedAt: null,
      },
    ],
    pinned: [
      {
        messageId: MessageId.make("pin-user"),
        role: "user",
        firstLine: literal("user pin"),
        createdAt: "2026-01-01T00:00:00.000Z",
        pinnedBy: "user",
        kind: "message",
      },
      {
        messageId: MessageId.make("pin-agent"),
        role: "assistant",
        firstLine: literal("agent pin"),
        createdAt: "2026-01-01T00:00:00.000Z",
        pinnedBy: "user",
        kind: "message",
      },
    ],
  });
  await showCard("Q4");
  const fields = ["words", "question", "pick", "reason"].map(literal);
  const card = page.getByRole("group", { name: "Question Q4" });
  await expect.element(card).toBeVisible();
  for (const field of fields) expect(card.element().textContent).toContain(field);

  await openTracker();
  const row = (label: string) => `[data-thread-decisions-panel] [data-thread-decision="${label}"]`;
  await vi.waitFor(() => expect(shownText(row("Q4"))).toContain(literal("question")));
  for (const field of fields) expect(shownText(row("Q4"))).toContain(field);

  await page.getByRole("button", { name: /^Decisions/ }).click();
  await vi.waitFor(() => expect(shownText(row("Q3"))).toContain(literal("answered")));
  expect(shownText(row("Q3"))).toContain(literal("answer"));
  expect(shownText('[data-tracker-row="veto:reply:0"]')).toContain(literal("decided"));

  await page.getByRole("button", { name: "Messages", exact: true }).click();
  await vi.waitFor(() =>
    expect(shownText('[data-tracker-row="pin-user"]')).toContain(literal("user pin")),
  );
  expect(shownText('[data-tracker-row="pin-agent"]')).toContain(literal("agent pin"));

  act(() =>
    useRightPanelStore.getState().open(scopeThreadRef(ENVIRONMENT_ID, thread.id), "parked"),
  );
  await vi.waitFor(() =>
    expect(shownText("[data-thread-parked-panel]")).toContain(literal("parked")),
  );
});

// Show in the chat quotes the reply as the chat renders it, where an agent's `<key>` is dropped,
// though the Tracker shows it; a quote with the tag would match nothing and highlight nothing. Each of
// the four places that build a quote: a reply's question, a Decided heading, an unread label line and
// an agent's pin.
it("Show in the chat finds a reply's question, choice, unread line and agent's pin with <key> in them", async () => {
  const history = threadWithHistory("thread-decision-literal-show", 1);
  const reply = MessageId.make("thread-decision-literal-show-assistant-0");
  const thread = {
    ...history,
    items: history.items.map((item) =>
      item.type === "assistant_message"
        ? {
            ...item,
            text: [
              "Branch: feature/<key>-web, cut from dev.",
              "",
              "- **Q4, feature/<key>-web:** Cut it?",
              "- **Q7, push feature/<key>-web:** Force-push it?",
              "",
              "**Decided without asking**",
              "- Named it feature/<key>-web.",
            ].join("\n"),
          }
        : item,
    ),
  };
  const rows: Parameters<typeof snapshotFor>[1] = {
    questions: [
      { ...open("Q4", "yes", "current"), keyWords: "feature/<key>-web", sourceMessageId: reply },
    ],
    decidedWithoutAsking: [{ ...decided("Named it feature/<key>-web.", 0), messageId: reply }],
    pinned: [
      {
        messageId: reply,
        role: "assistant",
        firstLine: "Branch: feature/<key>-web, cut from dev.",
        createdAt: "2026-01-01T00:00:00.000Z",
        pinnedBy: "user",
        kind: "message",
      },
    ],
  };
  using uses = recordUses();
  await using app = await openThread(thread, undefined, rows);
  const citation = () => assistantCitationFromLocation(`/#${app.router.state.location.hash}`);
  const revealed = async (text: string) => {
    await vi.waitFor(() => expect(citation()).toMatchObject({ messageId: reply, text }));
    // The reveal's own lookup: the quote is found in the rendered reply.
    await vi.waitFor(() => {
      const shown = citation();
      expect(shown && findAssistantCitationSourceAnchor(document, shown)).not.toBeNull();
    });
  };

  await openTracker();
  await expect.element(tracker.accept("Q4", "yes")).toBeVisible();
  await app.push({
    ...snapshotFor(thread, rows),
    unreadLines: [
      {
        messageId: reply,
        createdAt: "2026-01-01T00:00:00.000Z",
        lineNumber: 4,
        label: "Q7",
        line: "- **Q7, push feature/<key>-web:** Force-push it?",
        kind: "unreadable" as const,
      },
    ],
  });
  await page
    .getByRole("button", { name: "Show the latest reply in the chat", exact: true })
    .click();
  await revealed("Q4, feature/-web");
  expect(uses.counted()).toEqual({ "tracker-open": 1, "tracker-show": 1 });

  await page
    .getByRole("button", { name: "Show the reply with Q7's line in the chat", exact: true })
    .click();
  await revealed("Q7, push feature/-web: Force-push it?");

  await page.getByRole("button", { name: /^Decisions/ }).click();
  await page
    .getByRole("button", {
      name: "Show the decided without asking · latest reply in the chat",
      exact: true,
    })
    .click();
  await revealed("Named it feature/-web.");

  await page.getByRole("button", { name: "Messages", exact: true }).click();
  await page.getByRole("button", { name: /^Show in the chat: Branch: feature\/<key>-web/ }).click();
  await revealed("Branch: feature/-web, cut from dev.");
  // Three replies shown, one pinned message, and each tab once; Questions is the Tracker's own.
  await page.getByRole("button", { name: /^Questions/ }).click();
  expect(uses.counted()).toEqual({
    "tracker-open": 1,
    "tracker-show": 3,
    "tracker-decisions": 1,
    "tracker-pinned": 1,
    "pinned-jump": 1,
  });
});

it("a question the agent replaced or withdrew says so where it says Settled by the agent, with Undo", async () => {
  const reopened: unknown[] = [];
  using _reopen = answerRpc(WS_METHODS.threadDecisionsReopen, (input: never) => {
    reopened.push(input);
    return Effect.void;
  });
  const closed = (label: string, answerText: string, settledHow: "replaced" | "withdrawn") => ({
    ...open(label, "yes", "why"),
    state: "dropped" as const,
    answerText,
    resolvedAt: "2026-01-01T00:01:00.000Z",
    settledByAgent: true,
    settledHow,
  });
  await using _app = await openThread(
    threadWithHistory("thread-decision-replaced-withdrawn", 1),
    undefined,
    {
      questions: [
        open("Q7", "yes", "a"),
        closed("Q3", "Replaced by Q7", "replaced"),
        closed("Q2", "Q2 is withdrawn: the cache moved.", "withdrawn"),
      ],
    },
  );
  await openTracker();
  await page.getByRole("button", { name: "Decisions", exact: true }).click();
  const row = (label: string) =>
    document.querySelector(`li[data-thread-decision="${label}"]`)?.textContent ?? "";
  await vi.waitFor(() => expect(row("Q3")).toContain("Replaced by Q7"));
  expect(row("Q3")).not.toContain("Settled by the agent");
  expect(row("Q2")).toContain("Withdrawn by the agentQ2 is withdrawn: the cache moved.");
  expect(row("Q2")).not.toContain("Settled by the agent");
  await expect
    .element(option("Undo the agent's settling of Q3 (reopens it)"))
    .toHaveTextContent("Undo");

  using _timers = fakeTimers();
  await option("Undo the agent's settling of Q2 (reopens it)").click();
  await vi.advanceTimersByTimeAsync(9_000);
  await vi.waitFor(() => expect(reopened).toHaveLength(1), { timeout: 5_000 });
  expect(reopened[0]).toMatchObject({ label: "Q2", sourceMessageId: "reply" });
});

it("an open question past its staleAfter shows stale? on the card and its row; Drop dismisses, Keep holds it", async () => {
  const dismissed: unknown[] = [];
  const kept: unknown[] = [];
  using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismiss, (input: never) => {
    dismissed.push(input);
    return Effect.void;
  });
  using _keep = answerRpc(WS_METHODS.threadDecisionsKeepQuestion, (input: never) => {
    kept.push(input);
    return Effect.void;
  });
  // The page's timers and clock, faked from before the first render (running on with real time, so the
  // app still starts), so Q5's staleAfter passes on demand.
  const now = Date.parse("2026-06-01T00:00:00.000Z");
  using _timers = fakeTimers({ now, shouldAdvanceTime: true });
  const at = (ms: number) => new Date(now + ms).toISOString();
  const thread = threadWithHistory("thread-decision-stale", 1);
  const rows = {
    questions: [
      { ...open("Q4", "yes", "a"), staleAfter: at(-1_000) },
      { ...open("Q5", "no", "b"), staleAfter: at(30_000) },
    ],
  };
  await using app = await openThread(thread, { acceptCommands: true }, rows);
  await openTracker();
  const keep = (label: string) => option(`Keep ${label} open for 3 more days`);
  const drop = (label: string) =>
    option(`Drop ${label}, stale (dismisses it; tells the agent nothing)`);
  const card = page.getByRole("group", { name: "Question Q4" });
  // Q4 on the card, which shows it first, and on its Tracker row.
  await vi.waitFor(() => expect(keep("Q4").elements()).toHaveLength(2));
  await expect.element(card.getByText("stale?").first()).toBeVisible();
  // Not before its time: Q5 turns stale once the clock passes its staleAfter.
  expect(keep("Q5").elements()).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(61_000);
  await vi.waitFor(() => expect(keep("Q5").elements()).toHaveLength(1));

  await drop("Q5").click();
  await vi.waitFor(() =>
    expect(dismissed).toEqual([{ threadId: thread.id, label: "Q5", sourceMessageId: "reply" }]),
  );

  await card.getByRole("button", { name: /^Keep Q4/ }).click();
  await vi.waitFor(() => expect(kept).toEqual([{ threadId: thread.id, label: "Q4" }]));
  expect(sentTexts()).toEqual([]);
  // The server's next snapshot moves Q4's staleAfter on: its badges go.
  const after = snapshotFor(thread, rows);
  await app.push({
    ...after,
    questions: after.questions.map((question) =>
      question.label === "Q4" ? { ...question, staleAfter: at(3 * 86_400_000) } : question,
    ),
  });
  await vi.waitFor(() => expect(keep("Q4").elements()).toHaveLength(0));
  expect(page.getByText("stale?").elements()).toHaveLength(1);
});

it("a thread opens with the question card closed on one row naming its question; Enter opens it", async () => {
  // From desktop widths up the closed row has room for the question beside its label and key words.
  await page.viewport(1400, 900);
  using uses = recordUses();
  await using _app = await openThread(threadWithHistory("thread-decision-starts-closed", 1));
  const toggle = option("Show Q4");
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  await expect.element(page.getByText("Q4 words")).toBeVisible();
  await expect.element(rowQuestion()).toBeVisible();
  await expect.element(page.getByText("1/3")).toBeVisible();
  await expect.element(accept("Q4", "yes")).not.toBeInTheDocument();
  (toggle.element() as HTMLElement).focus();
  expect(uses.counted()).toEqual({});
  await userEvent.keyboard("{Enter}");
  await expect.element(accept("Q4", "yes")).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect.element(accept("Q4", "yes")).not.toBeInTheDocument();
  expect(uses.counted()).toEqual({ "question-card-open": 1 });
});

it("a newer question keeps an open card open while the one it showed is open, on the new asking", async () => {
  const thread = threadWithHistory("thread-decision-newer-keeps-open", 1);
  await using app = await openThread(thread);
  await showCard("Q4");
  const questions = snapshotFor(thread).questions;
  // Newest first, as the server orders them; the card shows the newest asking's.
  await app.push(snapshotFor(thread, { questions: [newer("Q7", "go"), ...questions] }));
  await expect.element(option("Hide Q7")).toHaveAttribute("aria-expanded", "true");
  await expect
    .element(page.getByRole("button", { name: "Open Tracker (+3 earlier)" }))
    .toBeVisible();
});

it("a newer question after the shown one was answered keeps the card open on the next, closed with none", async () => {
  const thread = threadWithHistory("thread-decision-newer-after-answer", 1);
  await using app = await openThread(thread);
  await showCard("Q4");
  // Answered on the card: it moves on to Q5, so Q4 leaving and Q7 arriving keep it open.
  await accept("Q4", "yes").click();
  await expect.element(option("Hide Q5")).toBeVisible();
  const [, q5, q6] = snapshotFor(thread).questions;
  await app.push(snapshotFor(thread, { questions: [newer("Q7", "go"), q5!, q6!] }));
  await expect.element(option("Hide Q7")).toHaveAttribute("aria-expanded", "true");
  // The only question goes with nothing open to move to: the next asking arrives closed.
  await app.push(
    snapshotFor(thread, {
      questions: [{ ...newer("Q8", "stop"), askedAt: "2026-01-03T00:00:00.000Z" }],
    }),
  );
  await expect.element(option("Show Q8")).toHaveAttribute("aria-expanded", "false");
});

it("a newer question replaces a shown one that went unanswered on the card, and arrives closed", async () => {
  const thread = threadWithHistory("thread-decision-newer-shown-gone", 1);
  await using app = await openThread(thread, undefined, { questions: [open("Q4", "yes", "r")] });
  await showCard("Q4");
  await app.push(snapshotFor(thread, { questions: [newer("Q7", "go")] }));
  await expect.element(option("Show Q7")).toHaveAttribute("aria-expanded", "false");
});

it("a card carried open to a newer asking stays open when the question it showed closes", async () => {
  const thread = threadWithHistory("thread-decision-carried-stays", 1);
  await using app = await openThread(thread, undefined, { questions: [open("Q4", "yes", "r")] });
  await showCard("Q4");
  await app.push(snapshotFor(thread, { questions: [newer("Q7", "go"), open("Q4", "yes", "r")] }));
  await expect.element(option("Hide Q7")).toHaveAttribute("aria-expanded", "true");
  await app.push(snapshotFor(thread, { questions: [newer("Q7", "go")] }));
  await expect.element(page.getByRole("group", { name: "Question Q7" })).toBeInTheDocument();
  await expect.element(option("Hide Q7")).toHaveAttribute("aria-expanded", "true");
});

it("a card that came up closed on a newer asking stays closed when the earlier question is reopened", async () => {
  const thread = threadWithHistory("thread-decision-reopen-stays-closed", 1);
  await using app = await openThread(thread, undefined, { questions: [open("Q4", "yes", "r")] });
  await showCard("Q4");
  await app.push(snapshotFor(thread, { questions: [newer("Q7", "go")] }));
  await expect.element(option("Show Q7")).toHaveAttribute("aria-expanded", "false");
  await app.push(snapshotFor(thread, { questions: [newer("Q7", "go"), open("Q4", "yes", "r")] }));
  await expect
    .element(page.getByRole("button", { name: "Open Tracker (+1 earlier)" }))
    .toBeVisible();
  await expect.element(option("Show Q7")).toHaveAttribute("aria-expanded", "false");
});

it("a newer asking that arrives while the card is held off screen comes up closed", async () => {
  const thread = threadWithHistory("thread-decision-newer-while-held", 1);
  // At phone width an open card leaves the composer no room to click.
  await page.viewport(1400, 900);
  await using app = await openThread(thread, { acceptCommands: true });
  await showCard("Q4");
  await userEvent.click(editor());
  await userEvent.keyboard("Tell me more{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toEqual(["Tell me more"]));
  await vi.waitFor(() => expect(document.querySelector("[data-thread-decision]")).toBeNull());
  const [sent] = sentMessages();
  const questions = snapshotFor(thread).questions;
  await app.push({
    ...snapshotFor(thread, { questions: [newer("Q7", "go"), ...questions] }),
    lastTypedMessageRead: sent!.messageId,
  });
  await expect.element(option("Show Q7")).toHaveAttribute("aria-expanded", "false");
});

it("a newer asking that arrives while another thread is open comes up closed on return", async () => {
  const first = threadWithHistory("thread-decision-switch-back", 1);
  const other = threadWithHistory("thread-decision-switch-other", 1);
  await using app = await openThread(first, undefined, undefined, [other]);
  const go = (thread: FakeThread) =>
    act(() =>
      app.router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
      }),
    );
  await showCard("Q4");
  // Every thread is answered the same rows, so the other thread shows the older asking too.
  await go(other);
  await expect.element(option("Show Q4")).toBeVisible();
  const questions = snapshotFor(first).questions;
  await app.push(snapshotFor(first, { questions: [newer("Q7", "go"), ...questions] }));
  await expect.element(option("Show Q7")).toBeVisible();
  await go(first);
  await expect.element(page.getByRole("group", { name: "Question Q7" })).toBeInTheDocument();
  await expect.element(option("Show Q7")).toHaveAttribute("aria-expanded", "false");
});

// Fork (Tundra on the phone), item 3: touch targets of at least 44 px, none overlapping.
function expectTouchTargets(buttons: ReadonlyArray<Element>) {
  expect(buttons.length).toBeGreaterThan(0);
  const rects = buttons.map((button) => ({
    name: button.getAttribute("aria-label") ?? button.textContent,
    rect: button.getBoundingClientRect(),
  }));
  for (const { name, rect } of rects) {
    expect(Math.min(rect.width, rect.height), name ?? "").toBeGreaterThanOrEqual(44);
  }
  for (const [at, a] of rects.entries()) {
    for (const b of rects.slice(at + 1)) {
      const overlapX = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      const overlapY = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      expect(overlapX > 0.5 && overlapY > 0.5, `${a.name} overlaps ${b.name}`).toBe(false);
    }
  }
}

// The question card's own toggle lies under its row on purpose; the controls over it are the targets.
const shownButtons = (container: Element) =>
  [...container.querySelectorAll("button")].filter(
    (button) =>
      button.getClientRects().length > 0 &&
      button.closest("[inert]") === null &&
      !button.hasAttribute("data-thread-decision-toggle"),
  );

it.each([
  ["phone", PHONE],
  ["upright iPad", IPAD_PORTRAIT],
] as const)(
  "on a touch screen, a reply's actions, the question card and the composer are 44 px targets (%s)",
  async (_, size) => {
    await using _device = await emulateDevice(size);
    const plain = threadWithHistory("thread-touch-targets", 1);
    // A reply with a table, for the table's copy row.
    const thread: FakeThread = {
      ...plain,
      items: plain.items.map((item) =>
        item.type === "assistant_message"
          ? { ...item, text: `${item.text}\n\n| a | b |\n| - | - |\n| 1 | 2 |` }
          : item,
      ),
    };
    await using _app = await openThread(thread);
    await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
    const copy = page.getByRole("button", { name: "Copy message" }).last();
    await expect.element(copy).toBeVisible();
    const form = page.getByTestId("composer-editor").element().closest("form")!;

    expectTouchTargets(shownButtons(copy.element().parentElement!));
    const copyTable = page.getByRole("button", { name: "Copy table" });
    await expect.element(copyTable).toBeVisible();
    expectTouchTargets(shownButtons(copyTable.element().parentElement!));
    expectTouchTargets(shownButtons(page.getByRole("group", { name: "Question Q4" }).element()));
    expectTouchTargets(shownButtons(form));
  },
);

// Fork (Tundra on the phone), item 4: the card's head is one row, and a tap on it opens it.
it.each([
  ["on an upright iPad", IPAD_PORTRAIT, true],
  ["with a mouse", { width: 900, height: 900 }, false],
] as const)("%s long key words leave the closed card its question", async (where, size, touch) => {
  await using _device = await emulateDevice(size, { touch });
  const thread = threadWithHistory(`thread-card-question-${where.replaceAll(" ", "-")}`, 1);
  const asking = {
    ...open("Q4", "yes", "it stopped cleanly"),
    keyWords: "whether failed uploads are retried after a restart, and for how long they are kept",
    oneWay: true,
  };
  await using app = await openThread(thread, undefined, {
    questions: [asking, second],
  });
  const question = rowQuestion();
  await expect.element(question).toBeVisible();

  const shown = question.element();
  expect(shown.scrollWidth).toBeLessThanOrEqual(shown.clientWidth);
  const card = page.getByRole("group", { name: "Question Q4" }).element();
  expectLabelClear(card);
  // One row, of a finger's height or a mouse's.
  const topOf = (text: RegExp) =>
    page.getByText(text).first().element().getBoundingClientRect().top;
  // Upright, an iPad's card has no room for both, and a letter or two of key words says nothing.
  const keyWords = page.getByText(/^whether failed/);
  if (touch) await expect.element(keyWords).not.toBeVisible();
  else expect(topOf(/^whether failed/)).toBe(topOf(/^Q4$/));
  expect(topOf(/^Settle Q4/)).toBe(topOf(/^Q4$/));
  expect(card.getBoundingClientRect().height).toBe(touch ? 44 : 36);
  await expect.element(page.getByText("One-way", { exact: true }).first()).toBeVisible();
  // The dot before the question keeps its own margins, as it always had here.
  const dots = [...card.querySelectorAll('[data-slot="composer-banner-separator"]')];
  expect(
    dots
      .filter((dot) => dot.getClientRects().length > 0)
      .map((dot) => getComputedStyle(dot).marginInlineStart),
  ).toEqual(touch ? ["4px"] : ["0px", "4px"]);
  // "In draft" takes room too. On the iPad One-way goes, so the question is still whole; with a mouse
  // all stay, and the question keeps a third of the row, as before: whole or not goes by the font.
  app.setDraft("Q4: yes");
  await expect.element(page.getByText("In draft", { exact: true })).toBeVisible();
  // An agent's words may run from right to left, and are cut off at their own end.
  expect(shown.getAttribute("dir")).toBe("auto");
  expect(keyWords.element().getAttribute("dir")).toBe("auto");
  // Its third is of the row without the row's own margins.
  if (touch) expect(shown.clientWidth, "the question whole").toBe(shown.scrollWidth);
  else expect(shown.clientWidth / shown.parentElement!.clientWidth).toBeGreaterThan(0.3);
  app.setDraft("");
  // Alone, without a pager, it has the room for both on an iPad too.
  await app.push(snapshotFor(thread, { questions: [asking] }));
  await expect.element(keyWords).toBeVisible();
});

// Fork (FORK.md, "A swipe closes a sheet"). The owner: not from an edge, anywhere on the panel.
it("on a phone a swipe from the middle of the Tracker's list closes it, and up scrolls it", async () => {
  await using _device = await emulateDevice(PHONE);
  await using _app = await openThread(threadWithHistory("thread-tracker-swipe", 1), undefined, {
    questions: Array.from({ length: 30 }, (_, at) => open(`Q${at + 4}`, "yes", "it is long")),
  });
  await showCard("Q4");
  await page.getByRole("button", { name: /^Open Tracker/ }).click();
  const view = page.getByLabelText("Tracker view");
  await expect.element(view).toBeVisible();
  const sheet = view.element().closest<HTMLElement>('[data-slot="sheet-popup"]')!;
  await vi.waitFor(() => expect(sheet.getAnimations()).toHaveLength(0));
  const { left, width, height } = sheet.getBoundingClientRect();
  const middle = { x: left + width / 2, y: height / 2 };
  let list = document.elementFromPoint(middle.x, middle.y);
  while (list && list.scrollHeight <= list.clientHeight + 200) list = list.parentElement;
  expect(sheet.contains(list)).toBe(true);

  // Chrome lets no page take a finger that lands while the list still coasts.
  const coasted = new Promise((resolve) => list!.addEventListener("scrollend", resolve));
  await swipe(middle, { x: middle.x, y: middle.y - 200 }, { stepMs: 8 });
  await coasted;
  expect(list!.scrollTop).toBeGreaterThan(50);
  await expect.element(view).toBeVisible();

  await swipe(middle, { x: middle.x + 150, y: middle.y }, { stepMs: 8 });
  // Closed, the sheet stays made beside the page for the next swipe (FORK.md, "The sheets glide").
  await vi.waitFor(() => expect(isSheetClosed(sheet)).toBe(true));
});

it("on an upright iPad a tap on the middle of the closed card opens it", async () => {
  await using _device = await emulateDevice(IPAD_PORTRAIT);
  await using app = await openThread(threadWithHistory("thread-card-ipad", 1));
  const toggle = option("Show Q4");
  await expect.element(toggle).toBeVisible();

  // Around the card's middle, where a thumb lands, is the toggle and no answer (its controls start
  // past two thirds of it).
  const rect = toggle.element().getBoundingClientRect();
  const y = rect.top + rect.height / 2;
  for (let at = 0.3; at <= 0.55; at += 0.05) {
    const hit = document.elementFromPoint(rect.left + rect.width * at, y);
    expect(hit?.closest("button"), `${Math.round(at * 100)}%`).toBe(toggle.element());
  }
  await userEvent.click(toggle);
  await expect.element(option("Hide Q4")).toBeVisible();
  expect(app.draft()).toBe("");
});

// Fork (Tundra on the phone): no control lies under the card's label or key words, in any state,
// so a tap meant to open or close the card never answers.
const NARROW_PHONE = { width: 360, height: 780 } as const;

function expectLabelClear(card: Element) {
  const content = card.querySelector("[data-slot=composer-banner-content]")!;
  const box = content.getBoundingClientRect();
  const clips = getComputedStyle(content).overflow === "hidden";
  const words = [...content.children].filter((child) => !child.matches("[aria-hidden]"));
  for (const word of words) {
    const rect = word.getBoundingClientRect();
    // What shows of it: a clipping label hides what runs past its own box.
    const left = clips ? Math.max(rect.left, box.left) : rect.left;
    const right = clips ? Math.min(rect.right, box.right) : rect.right;
    const top = clips ? Math.max(rect.top, box.top) : rect.top;
    const bottom = clips ? Math.min(rect.bottom, box.bottom) : rect.bottom;
    if (right - left <= 0.5 || bottom - top <= 0.5) continue;
    for (const control of shownButtons(card)) {
      const other = control.getBoundingClientRect();
      const overlapX = Math.min(right, other.right) - Math.max(left, other.left);
      const overlapY = Math.min(bottom, other.bottom) - Math.max(top, other.top);
      expect(
        overlapX > 0.5 && overlapY > 0.5,
        `"${word.textContent}" lies under ${control.getAttribute("aria-label") ?? control.textContent}`,
      ).toBe(false);
    }
  }
}

const longWords = {
  ...open("Q4", "yes", "it stopped cleanly"),
  keyWords: "retry cap for the dead letters",
};
const second = open("Q5", "no", "nothing reads it");
const stale = { staleAfter: "2020-01-01T00:00:00.000Z" } as const;
const inContext = { context: "The queue drops a letter after three tries." } as const;
/** State, questions, draft, whether the card is open, and its head as read: "closed" shows no key words. */
const cardStates = [
  ["closed", [longWords], "", false, "Q4·Settle Q4?"],
  ["closed with several", [longWords, second], "", false, "Q4·Settle Q4?1/2"],
  // Stale as well: an answer in the draft is the later word.
  [
    "closed with In draft",
    [{ ...longWords, ...stale }, second],
    "Q4: yes",
    false,
    "Q4·In draft·Settle Q4?",
  ],
  [
    "closed and stale",
    [{ ...longWords, ...stale }, second],
    "",
    false,
    "Q4·Stale: drop or keep?1/2",
  ],
  ["open with one question", [longWords], "", true, `Q4·${longWords.keyWords}`],
  ["open with several", [longWords, second], "", true, `Q4·${longWords.keyWords}1/2`],
  ["open with In draft", [longWords, second], "Q4: yes", true, `Q4·${longWords.keyWords}1/2`],
  [
    "open with Drop and Keep",
    [{ ...longWords, ...stale, ...inContext }, second],
    "",
    true,
    `Q4·${longWords.keyWords}1/2`,
  ],
  [
    "open with every control",
    [{ ...longWords, ...stale, oneWay: true }, second],
    "",
    true,
    `Q4·${longWords.keyWords}1/2`,
  ],
] as const;

const partsOf = (card: Element, ...slots: ReadonlyArray<string>) =>
  slots.flatMap((slot) => [...card.querySelectorAll(slot)]);
const HEAD_CONTROLS = "[data-slot=composer-banner-actions]";
const FOOT = "[data-thread-decision-foot]";
/** The notes that show, wherever they stand. */
const shownNotes = (card: Element) =>
  [...card.querySelectorAll("span")].filter(
    (one) =>
      /^(One-way|stale\?|In draft)$/.test(one.textContent) &&
      one.childElementCount === 0 &&
      one.offsetWidth > 0,
  );
const contextLine = (card: Element) =>
  [...card.querySelectorAll("button")].filter((button) =>
    /^Context|^Tracker/.test(button.textContent),
  );

/** The head is one row of 44 px, every control and note lies inside the card, and the text shows. */
function expectControlsInside(card: Element) {
  const box = card.getBoundingClientRect();
  const head = card.querySelector("[data-composer-banner-row]")!.getBoundingClientRect();
  const items = [...partsOf(card, `${HEAD_CONTROLS} > *`, `${FOOT} button`), ...contextLine(card)];
  for (const item of items) {
    const rect = item.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const name = item.getAttribute("aria-label") ?? item.textContent;
    expect(rect.left, `${name} starts off the card`).toBeGreaterThanOrEqual(box.left - 0.5);
    expect(rect.right, `${name} ends off the card`).toBeLessThanOrEqual(box.right + 0.5);
    expect(rect.top, `${name} rises off the card`).toBeGreaterThanOrEqual(box.top - 0.5);
    expect(rect.bottom, `${name} hangs off the card`).toBeLessThanOrEqual(box.bottom + 0.5);
  }
  expect(head.height, "the head's height").toBe(44);
  const content = card.querySelector("[data-slot=composer-banner-content]")!;
  const text = content.lastElementChild!.getBoundingClientRect();
  const shown = Math.min(text.right, content.getBoundingClientRect().right) - text.left;
  expect(shown, "the text's width").toBeGreaterThan(24);
}

it.each(
  [NARROW_PHONE, PHONE].flatMap((size) =>
    cardStates.map(([state, questions, draft, opened, head]) => ({
      size,
      state,
      questions,
      draft,
      opened,
      head,
    })),
  ),
)(
  "at $size.width px the card's head is one row clear of its controls ($state)",
  async ({ size, state, questions, draft, opened, head }) => {
    await using _device = await emulateDevice(size);
    // A thread of its own per case: the card remembers its open state by thread.
    const name = `thread-card-clear-${size.width}-${state.replaceAll(" ", "-")}`;
    await using app = await openThread(threadWithHistory(name, 1), undefined, {
      questions: [...questions],
    });
    app.setDraft(draft);
    await expect.element(option("Show Q4")).toBeVisible();
    if (opened) await showCard("Q4");
    const group = page.getByRole("group", { name: "Question Q4" });
    const card = group.element();
    await vi.waitFor(() =>
      expect(card.querySelector("[data-composer-banner-row]")!.textContent).toBe(head),
    );
    if (opened) await expect.element(accept("Q4", "yes")).toBeVisible();

    expectLabelClear(card);
    // Under a scrolled list's edge an answer is not there to press, so the answers are not among these.
    await vi.waitFor(() => expectControlsInside(card));
    // A closed card may hold its inside already, unseen.
    const targets = [
      ...partsOf(card, `${HEAD_CONTROLS} button`, `${FOOT} button`),
      ...contextLine(card),
    ].filter((button) => button.checkVisibility());
    // Closed with In draft it has none: its X would do nothing.
    if (state === "closed with In draft") expect(targets).toEqual([]);
    else expectTouchTargets(targets);
  },
);

// The last width of the phone's card and the first of the Mac's row, which is 44 px tall for a finger.
// With a mouse the phone's height comes from the width alone, so the classes must end where the query does.
const PAGER = ["Previous", "Next"];
const phoneSide = { closed: ["Dismiss"], open: ["Dismiss"], foot: ["Yes", "Open", ...PAGER] };
const macRow = ["Yes", ...PAGER, "Open", "Dismiss"];
it.each([
  { width: 479, pointer: "a finger", height: 44, ...phoneSide },
  { width: 479, pointer: "a mouse", height: 44, ...phoneSide },
  { width: 480, pointer: "a finger", height: 44, closed: macRow.slice(1), open: macRow, foot: [] },
  { width: 480, pointer: "a mouse", height: 40, closed: macRow, open: macRow, foot: [] },
])(
  "at $width px with $pointer, the controls of several questions stand on their side of the phone's edge",
  async ({ width, pointer, height, closed, open: opened, foot }) => {
    await using _device = await emulateDevice(
      { width, height: 900 },
      { touch: pointer === "a finger" },
    );
    const thread = threadWithHistory(`thread-card-edge-${width}-${pointer.replace(" ", "-")}`, 1);
    await using _app = await openThread(thread, undefined, { questions: [longWords, second] });
    await expect.element(option("Show Q4")).toBeVisible();
    const card = page.getByRole("group", { name: "Question Q4" }).element();
    const names = (part: string) =>
      partsOf(card, part)
        .flatMap(shownButtons)
        .map((one) => one.ariaLabel?.split(" ")[0]);
    const headHeight = () =>
      card.querySelector("[data-composer-banner-row]")!.getBoundingClientRect().height;
    expect(names(HEAD_CONTROLS), "the closed head").toEqual(closed);
    expect(headHeight(), "the closed head's height").toBe(height);

    await showCard("Q4");
    await expect.element(accept("Q4", "yes")).toBeVisible();
    expect(names(HEAD_CONTROLS), "the open head").toEqual(opened);
    expect(names(FOOT), "the foot").toEqual(foot);
    expect(headHeight(), "the open head's height").toBe(height);
  },
);

it("on a touch screen of 1100 px at a 21 px root font the key words and the notes leave the row where the text has no room for them", async () => {
  const fontSize = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "21px";
  using _font = {
    [Symbol.dispose]: () => void (document.documentElement.style.fontSize = fontSize),
  };
  await using _device = await emulateDevice({ width: 1100, height: 900 });
  await using _app = await openThread(threadWithHistory("thread-card-ipad-large", 1), undefined, {
    questions: [{ ...longWords, ...stale, oneWay: true }, second],
  });
  const group = page.getByRole("group", { name: "Question Q4" });
  await expect.element(group).toBeVisible();
  const card = group.element();
  // Wider than the limit is at 16 px (584), and narrower than it is at 21 px (766).
  const { width } = card.getBoundingClientRect();
  expect(width).toBeGreaterThan(584);
  expect(width).toBeLessThan(766);
  await expect.element(group.getByText(longWords.keyWords)).not.toBeVisible();
  const dots = partsOf(card, "[data-slot=composer-banner-separator]");
  expect(dots.filter((one) => one.getClientRects().length > 0).length, "closed, its dots").toBe(1);

  await showCard("Q4");
  // The dots, the row's notes and their copies beside Blocks change at one width.
  const notes = shownNotes(card);
  expect(notes.map((one) => one.textContent)).toEqual(["One-way", "stale?"]);
  const row = card.querySelector("[data-composer-banner-row]")!;
  expect(notes.some((one) => row.contains(one))).toBe(false);
});

it("with a mouse a narrow card keeps its key words and its notes in the row", async () => {
  await using _device = await emulateDevice({ width: 900, height: 900 }, { touch: false });
  const thread = threadWithHistory("thread-card-mouse-narrow", 1);
  await using app = await openThread(thread, undefined, {
    questions: [{ ...longWords, ...stale, oneWay: true }, second],
  });
  app.setDraft("Q4: yes");
  await showCard("Q4");
  const card = page.getByRole("group", { name: "Question Q4" }).element();
  // Narrower than a finger's row needs, where an iPad's drops them.
  expect(card.getBoundingClientRect().width).toBeLessThan(584);
  // With every control at once they have no width left, as before; they are not taken out.
  const keyWords = page.getByText(longWords.keyWords).element();
  expect(getComputedStyle(keyWords).display).not.toBe("none");
  const notes = shownNotes(card);
  expect(notes.map((one) => one.textContent)).toEqual(["One-way", "In draft", "stale?"]);
  const row = card.querySelector("[data-composer-banner-row]")!;
  expect(notes.every((one) => row.contains(one))).toBe(true);
});

it("on a touch screen of 500 px the closed card of a stale question still shows its question", async () => {
  await using _device = await emulateDevice({ width: 500, height: 900 });
  const thread = threadWithHistory("thread-card-narrow-stale", 1);
  await using _app = await openThread(thread, undefined, {
    questions: [{ ...longWords, ...stale }, second],
  });
  const card = page.getByRole("group", { name: "Question Q4" }).element();
  const arrows = () =>
    partsOf(card, HEAD_CONTROLS)
      .flatMap(shownButtons)
      .filter((one) => /^(Previous|Next) question$/.test(one.ariaLabel ?? "")).length;
  await expect.element(page.getByText("1/2")).toBeVisible();
  expect(arrows(), "closed").toBe(0);
  const content = card.querySelector("[data-slot=composer-banner-content]")!;
  const question = rowQuestion().element();
  // What shows of it: the row clips what runs past its end.
  const end = Math.min(
    question.getBoundingClientRect().right,
    content.getBoundingClientRect().right,
  );
  expect(end - question.getBoundingClientRect().left, "the question").toBeGreaterThan(48);

  await showCard("Q4");
  expect(arrows(), "open").toBe(2);
});

it("on a phone the foot stays whole while the card closes", async () => {
  await using _device = await emulateDevice(PHONE);
  await using _app = await openThread(threadWithHistory("thread-card-closing", 1), undefined, {
    // Stale: on a wider touch screen its closed row drops the pager.
    questions: [{ ...longWords, ...stale }, second],
  });
  await showCard("Q4");
  const card = page.getByRole("group", { name: "Question Q4" }).element();
  const foot = () => partsOf(card, FOOT).flatMap(shownButtons).length;
  await vi.waitFor(() => expect(foot()).toBe(6));
  await cardAtRest();
  // Read on its way out: the panel is gone once it has closed.
  await pressCard("Hide Q4");
  expect(foot(), "the foot's buttons as the card closes").toBe(6);
  expect(partsOf(card, FOOT).every((part) => part.checkVisibility())).toBe(true);
  await glided();
  await vi.waitFor(() =>
    expect(partsOf(card, FOOT).some((part) => part.checkVisibility())).toBe(false),
  );
  await expect.element(option("Show Q4")).toBeVisible();
});

// The open card's foot, or its last answer, stands where the closed row was: 412 px, y 744 to 788.
it.each([
  ["Drop", [{ ...longWords, ...stale }], /^Drop Q4, stale/, ["Drop", "Keep", "Open"]],
  // Not stale too: with Drop and Keep a wide font wraps the foot, and the pager stands there instead.
  ["Yes to all", [longWords, second], /^Yes to all/, ["Yes", "Open", "Previous", "Next"]],
  ["the last answer", [{ ...longWords, ...inContext }], /not a decision/, []],
] as const)(
  "on a phone the second tap of a double tap on the closed row leaves %s alone",
  async (what, questions, name, foot) => {
    const dismissed: unknown[] = [];
    using _dismiss = answerRpc(WS_METHODS.threadDecisionsDismiss, (input: never) => {
      dismissed.push(input);
      return Effect.void;
    });
    await using _device = await emulateDevice(PHONE);
    const thread = threadWithHistory(`thread-card-double-${what.replaceAll(" ", "-")}`, 1);
    await using app = await openThread(
      thread,
      { acceptCommands: true },
      { questions: [...questions] },
    );
    await showCard("Q4");
    const card = page.getByRole("group", { name: "Question Q4" });
    const control = card.getByRole("button", { name });
    await expect.element(control).toBeVisible();
    expect(
      partsOf(card.element(), FOOT)
        .flatMap(shownButtons)
        .map((one) => one.ariaLabel?.split(" ")[0]),
    ).toEqual(foot);
    const middle = () => {
      const box = control.element().getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    };
    await cardAtRest();
    const point = middle();
    await option("Hide Q4").click();
    await expect.element(control).not.toBeInTheDocument();
    await cardAtRest();
    const under = () => document.elementFromPoint(point.x, point.y)?.closest("button") ?? null;
    expect(under(), "the closed row, under the finger").toBe(option("Show Q4").element());

    const clicked = async (startedAt: number) => {
      const click = new Promise((resolve) =>
        window.addEventListener("click", resolve, { capture: true, once: true }),
      );
      await tap(point, startedAt);
      await click;
    };
    const at = fingerClock();
    await clicked(at(0));
    await vi.waitFor(() => expect(under(), "then the control").toBe(control.element()));
    await clicked(at(175));
    await expect.element(option("Hide Q4")).toBeVisible();
    expect(dismissed).toEqual([]);
    expect(app.draft()).toBe("");

    // A tap meant for it, half a second after the card opened.
    await clicked(at(500));
    await vi.waitFor(() => expect(dismissed.length + app.draft().length).toBeGreaterThan(0));
  },
);

it("a mouse answers at once in the card it has just opened", async () => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  await using app = await openThread(threadWithHistory("thread-card-mouse-at-once", 1), undefined, {
    questions: [longWords],
  });
  await expect.element(option("Show Q4")).toBeVisible();
  // The page's own events, as a mouse sends them: a real click may take longer than the guard lasts.
  const pressed = new Promise<void>((resolve) => {
    new MutationObserver((_, observer) => {
      const answerYes = accept("Q4", "yes").query();
      if (answerYes === null) return;
      observer.disconnect();
      answerYes.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }),
      );
      answerYes.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      resolve();
    }).observe(document.body, { childList: true, subtree: true });
  });
  await option("Show Q4").click();
  await pressed;
  await vi.waitFor(() => expect(app.draft()).toBe("Q4: yes"));
});

it("on a phone a key answers at once, also after a press that came with the card's opening", async () => {
  await using _device = await emulateDevice(PHONE);
  await using app = await openThread(threadWithHistory("thread-card-double-key", 1), undefined, {
    questions: [longWords],
  });
  await showCard("Q4");
  const answerYes = accept("Q4", "yes");
  await expect.element(answerYes).toBeVisible();
  await cardAtRest();
  await option("Hide Q4").click();
  await expect.element(answerYes).not.toBeInTheDocument();
  await cardAtRest();
  const row = option("Show Q4").element().getBoundingClientRect();
  const at = fingerClock();
  await tap({ x: row.left + 40, y: row.top + 22 }, at(0));
  await expect.element(answerYes).toBeVisible();
  // At rest first, or the press would miss it. A press the system takes over never becomes a click.
  await cardAtRest();
  const pressed = new Promise<EventTarget | null>((resolve) =>
    window.addEventListener("pointerdown", (event) => resolve(event.target), {
      capture: true,
      once: true,
    }),
  );
  const box = answerYes.element().getBoundingClientRect();
  const onAnswer = { x: box.left + 20, y: box.top + 10 };
  await swipe(onAnswer, onAnswer, { steps: 0, startedAt: at(100), end: "touchCancel" });
  expect(answerYes.element().contains((await pressed) as Node)).toBe(true);
  (answerYes.element() as HTMLButtonElement).focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(app.draft()).toBe("Q4: yes"));
});

it("on a phone what the card's row has no room for stands in the open card", async () => {
  await using _device = await emulateDevice(PHONE);
  const thread = threadWithHistory("thread-card-parts", 1);
  await using app = await openThread(thread, undefined, { questions: [asked("Q4")] });
  await showCard("Q4");
  const card = page.getByRole("group", { name: "Question Q4" });
  const boxOf = (locator: Locator) => locator.element().getBoundingClientRect();
  const blocks = card.getByText("Blocks: the deploy step");
  const badge = card.getByText("One-way", { exact: true });
  await expect.element(blocks).toBeVisible();
  expect(boxOf(badge).bottom).toBeGreaterThan(boxOf(blocks).top);
  // Its key words are as quiet as the header of T3's own question.
  const colorOf = (locator: Locator) => getComputedStyle(locator.element()).color;
  expect(colorOf(card.getByText("cache database", { exact: true }))).toBe(colorOf(blocks));
  // The Tracker's button ends the Context line, by name.
  const trackerButton = card.getByRole("button", { name: "Open Tracker" });
  expect(trackerButton.element().textContent).toBe("Tracker");
  expect(boxOf(trackerButton).top).toBe(boxOf(card.getByRole("button", { name: "Context" })).top);

  // The foot is there for what it holds, and for nothing else.
  const foot = () =>
    [...document.querySelectorAll(`${FOOT} button`)].map((one) => one.ariaLabel?.split(" ")[0]);
  expect(card.element().querySelector(FOOT)).toBeNull();
  await app.push(snapshotFor(thread, { questions: [{ ...asked("Q4"), ...stale }] }));
  await vi.waitFor(() => expect(foot()).toEqual(["Drop", "Keep"]));
  await expect.element(card.getByText("stale?")).toBeVisible();
  await app.push(
    snapshotFor(thread, { questions: [{ ...asked("Q4"), context: null, blocks: null }] }),
  );
  await vi.waitFor(() => expect(foot()).toEqual(["Open"]));
  // In the foot it is its icon, as in the row: the name belongs to the Context line.
  expect(trackerButton.element().textContent).toBe("");
  await expect.element(badge).toBeVisible();
  await app.push(
    snapshotFor(thread, { questions: [asked("Q4"), { ...asked("Q5"), context: null }] }),
  );
  await vi.waitFor(() => expect(foot()).toEqual(["Yes", "Previous", "Next"]));
  // From one question to the next, Next keeps its place, also where the Tracker's button joins the foot.
  const next = page.getByRole("button", { name: "Next question" });
  const place = boxOf(next);
  await next.click();
  await vi.waitFor(() => expect(foot()).toEqual(["Yes", "Open", "Previous", "Next"]));
  expect(boxOf(next).left).toBe(place.left);
});

it("at a 21 px root font on a 360 px phone, the open card with every control keeps them inside", async () => {
  const fontSize = document.documentElement.style.fontSize;
  document.documentElement.style.fontSize = "21px";
  using _font = {
    [Symbol.dispose]: () => void (document.documentElement.style.fontSize = fontSize),
  };
  await using _device = await emulateDevice(NARROW_PHONE);
  await using _app = await openThread(threadWithHistory("thread-card-large-font", 1), undefined, {
    questions: [{ ...longWords, ...stale }, second],
  });
  const card = page.getByRole("group", { name: "Question Q4" }).element();
  await expect.element(page.getByText("Stale: drop or keep?")).toBeVisible();
  expectLabelClear(card);
  expectControlsInside(card);
  await showCard("Q4");
  await expect.element(accept("Q4", "yes")).toBeVisible();

  expectLabelClear(card);
  await vi.waitFor(() => expectControlsInside(card));
  expectTouchTargets(partsOf(card, `${HEAD_CONTROLS} button`, `${FOOT} button`));
});

it.each([
  ["closed", "", false, [second], ["stale?"]],
  ["closed and alone", "", false, [], ["stale?"]],
  ["closed with In draft", "Q4: yes", false, [second], ["In draft"]],
  // Not stale, it has the room for both.
  ["closed and alone with In draft, not stale", "Q4: yes", false, [], ["One-way", "In draft"]],
  ["open", "", true, [second], ["One-way", "stale?"]],
  ["open with In draft", "Q4: yes", true, [second], ["One-way", "stale?"]],
] as const)(
  "on an upright iPad the card with every control cuts neither its label nor a note (%s)",
  async (state, draft, opened, others, notes) => {
    await using _device = await emulateDevice(IPAD_PORTRAIT);
    const thread = threadWithHistory(`thread-card-ipad-${state.replaceAll(" ", "-")}`, 1);
    await using app = await openThread(thread, undefined, {
      questions: [
        { ...longWords, ...(state.endsWith("not stale") ? {} : stale), oneWay: true },
        ...others,
      ],
    });
    app.setDraft(draft);
    if (opened) await showCard("Q4");
    const card = page.getByRole("group", { name: "Question Q4" }).element();
    const row = card.querySelector("[data-composer-banner-row]")!;
    await vi.waitFor(() => expect(row.textContent).toMatch(draft === "" ? /Keep/ : /In draft/));

    const content = card.querySelector("[data-slot=composer-banner-content]")!;
    const label = content.firstElementChild!.getBoundingClientRect();
    expect(label.right, "the label's end").toBeLessThanOrEqual(
      content.getBoundingClientRect().right,
    );
    expectLabelClear(card);
    expect(row.getBoundingClientRect().height).toBe(44);
    // Closed, the one note that says where the question stands; open, the rest beside Blocks, as on a phone.
    const shown = shownNotes(card);
    expect(shown.map((one) => one.textContent)).toEqual([...notes]);
    expect(shown.every((one) => row.contains(one) !== opened)).toBe(true);
    const x = dismissCard("Q4").element().getBoundingClientRect();
    expect(x.right, "the end of the last control").toBeLessThanOrEqual(
      card.getBoundingClientRect().right,
    );
    expectTouchTargets(
      partsOf(card, `${HEAD_CONTROLS} button`).filter((one) => one.clientWidth > 0),
    );
  },
);

it("on a phone a tap on the open card's key words closes it and adds nothing", async () => {
  await using _device = await emulateDevice(PHONE);
  await using app = await openThread(threadWithHistory("thread-card-close", 1));
  await showCard("Q4");
  const label = page
    .getByRole("group", { name: "Question Q4" })
    .getByText("Q4 words", { exact: true });
  const rect = label.element().getBoundingClientRect();

  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const hit = document.elementFromPoint(x, y)?.closest("button");
  expect(hit?.getAttribute("aria-label")).toBe("Hide Q4");
  // At the label's own point, not the toggle's middle, which its controls may cover.
  const toggle = hit!.getBoundingClientRect();
  await userEvent.click(hit!, { position: { x: x - toggle.left, y: y - toggle.top } });
  await expect.element(option("Show Q4")).toBeVisible();
  expect(app.draft()).toBe("");
});

it("on a phone the open card's answers are 44 px tall", async () => {
  await using _device = await emulateDevice(PHONE);
  await using _app = await openThread(threadWithHistory("thread-card-answers", 1));
  await showCard("Q4");
  await expect.element(accept("Q4", "yes")).toBeVisible();

  for (const answer of [
    accept("Q4", "yes"),
    drop("Q4"),
    page.getByRole("button", { name: "Answer Q4 in the composer" }),
  ]) {
    expect(answer.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
});

it("with a mouse, a reply's actions and the card's controls keep their size and their row", async () => {
  await using _device = await emulateDevice(DESKTOP, { touch: false });
  await using app = await openThread(threadWithHistory("thread-mouse-targets", 1), undefined, {
    questions: [{ ...longWords, ...stale, ...inContext, oneWay: true }, second],
  });
  const copy = page.getByRole("button", { name: "Copy message" }).last();
  await expect.element(copy).toBeInTheDocument();

  expect(copy.element().getBoundingClientRect().height).toBeLessThan(32);
  expect(option("Open Tracker").element().getBoundingClientRect().height).toBeLessThan(32);
  // Closed and stale it still names its question: only the phone's row has no room for that.
  await expect.element(rowQuestion()).toBeVisible();
  await showCard("Q4");
  await expect.element(accept("Q4", "yes")).toBeVisible();
  expect(accept("Q4", "yes").element().getBoundingClientRect().height).toBeLessThan(44);

  // Every control stands in the row, and nothing of it a second time in the card.
  const card = page.getByRole("group", { name: "Question Q4" }).element();
  const controls = [...card.querySelectorAll("button:not([aria-pressed])")];
  expect(controls.map((one) => one.ariaLabel?.split(" ")[0] ?? one.textContent)).toEqual([
    "Hide",
    "Drop",
    "Keep",
    "Yes",
    "Previous",
    "Next",
    "Open",
    "Dismiss",
    "Context",
  ]);
  const row = card.querySelector("[data-composer-banner-row]")!;
  expect(row.textContent).toBe(`Q4·${longWords.keyWords}One-waystale?DropKeepYes to all1/2`);
  expect((card as HTMLElement).innerText.match(/One-way|stale\?/g)).toEqual(["One-way", "stale?"]);

  app.setDraft("Q4: yes");
  await vi.waitFor(() => expect(row.textContent).toContain("In draft"));
  await expect.element(page.getByRole("button", { name: /^Drop Q4, stale/ })).toBeDisabled();
});

it("on a phone the open card brings back Yes to all and the pager", async () => {
  await using _device = await emulateDevice(PHONE);
  await using _app = await openThread(threadWithHistory("thread-card-reopen", 1));
  await expect.element(option("Show Q4")).toBeVisible();
  // Hidden, so out of the accessibility tree.
  await expect.element(yesToAll()).not.toBeInTheDocument();
  await expect.element(option("Next question")).not.toBeInTheDocument();

  await showCard("Q4");
  await expect.element(yesToAll()).toBeVisible();
  await expect.element(option("Next question")).toBeVisible();
});

// Fork (Tundra on the phone): a jump into the chat from the Tracker's sheet closes it, and a link to
// the page already shown keeps its new state.
const sheetOpen = () => document.querySelector('[data-slot="sheet-popup"][data-open]') !== null;

it("on a phone, Show in the chat closes the Tracker's sheet each time, and reveals again", async () => {
  await using _device = await emulateDevice(PHONE);
  // The reply holds the question: a source that is gone, or without it, warns with a toast that lies
  // over the sheet's Show button until it leaves.
  const history = threadWithHistory("thread-show-again", 1);
  const reply = MessageId.make("thread-show-again-assistant-0");
  const thread: FakeThread = {
    ...history,
    items: history.items.map((item) =>
      item.type === "assistant_message"
        ? { ...item, text: "**Questions for you**\n\n- **Q4, Q4 words:** Settle Q4?" }
        : item,
    ),
  };
  await using app = await openThread(
    thread,
    undefined,
    { questions: [{ ...open("Q4", "yes", "it stopped cleanly"), sourceMessageId: reply }] },
    [],
    "browser",
  );
  const activation = () =>
    Reflect.get(app.router.state.location.state, "assistantCitationActivation") as unknown;
  const index = () => app.router.state.location.state.__TSR_index;
  const show = page.getByRole("button", { name: "Show the latest reply in the chat" });
  await showCard("Q4");
  const openTheTracker = async () => {
    const before = index();
    await page.getByRole("button", { name: /^Open Tracker/ }).click();
    await expect.element(show).toBeVisible();
    await vi.waitFor(() => expect(index()).toBe(before + 1));
  };

  await openTheTracker();
  await show.click();
  await vi.waitFor(() => expect(sheetOpen()).toBe(false));
  await vi.waitFor(() => expect(activation()).toBeTypeOf("string"));
  // The reply took the sheet's step: one Back leaves it.
  expect(index()).toBe(1);
  const first = activation();

  await openTheTracker();
  await show.click();
  await vi.waitFor(() => expect(sheetOpen()).toBe(false));
  await vi.waitFor(() => expect(activation()).not.toBe(first));
  expect(activation()).toBeTypeOf("string");
  // The same address again: the sheet's step went and the reply's own entry took the new state.
  await vi.waitFor(() => expect(index()).toBe(1));
  // Both found the question in the reply.
  expect(document.querySelector('[role="dialog"][data-type="warning"]')).toBeNull();
});

it("on a phone, a pinned row's Show closes the Tracker's sheet and leaves no step", async () => {
  await using _device = await emulateDevice(PHONE);
  await using app = await openThread(
    threadWithHistory("thread-show-pin", 1),
    undefined,
    {
      pinned: [
        {
          messageId: MessageId.make("pin-user"),
          role: "user",
          firstLine: "user pin",
          createdAt: "2026-01-01T00:00:00.000Z",
          pinnedBy: "user",
          kind: "message",
        },
      ],
    },
    [],
    "browser",
  );
  await showCard("Q4");
  await page.getByRole("button", { name: /^Open Tracker/ }).click();
  await vi.waitFor(() => expect(app.router.state.location.state.__TSR_index).toBe(1));
  await page.getByRole("button", { name: "Messages", exact: true }).click();
  await page.getByRole("button", { name: /^Show in the chat: user pin/ }).click();

  await vi.waitFor(() => expect(sheetOpen()).toBe(false));
  await vi.waitFor(() => expect(app.router.state.location.state.__TSR_index).toBe(0));
});

// Fork (Questions and decisions, "The card glides"): the card's new height is laid out once, and card
// and chat move there by the browser alone.
const chatList = () => document.querySelector<HTMLElement>(".messages-timeline-scroll")!;
const chatContent = () =>
  chatList().querySelector<HTMLElement>(":scope > :not([data-timeline-minimap-portal])")!;
const cardPlace = () =>
  document
    .querySelector("[data-thread-decision]")!
    .closest<HTMLElement>('[data-slot="composer-banner-attachment"]')!;
const cardTop = () => cardPlace().firstElementChild!.getBoundingClientRect().top;
const chatTop = () => chatContent().getBoundingClientRect().top;
const composerTopNow = () =>
  document.querySelector('[data-chat-composer-main-surface="true"]')!.getBoundingClientRect().top;
/** How far below the composer's upper edge the page still draws the card, under the composer or past it. */
const cardBelowComposer = () => {
  const card = cardPlace().firstElementChild!;
  const { left, width } = card.getBoundingClientRect();
  const edge = composerTopNow();
  const drawn = (y: number) =>
    document.elementsFromPoint(left + width / 2, y).some((one) => card.contains(one));
  expect(drawn(edge - 4), "the card is found right above the composer").toBe(true);
  let below = 0;
  for (let y = edge + 1; y < window.innerHeight; y += 4) if (drawn(y)) below = y - edge;
  return below;
};
const fromEnd = () => chatList().scrollHeight - chatList().clientHeight - chatList().scrollTop;
const glideOf = (element: Element | null | undefined) =>
  (element?.getAnimations() ?? []).filter((one) => !(one instanceof CSSTransition));
/** The card's glide and the chat's; the card's first. */
const glides = () => [cardPlace().firstElementChild, chatContent()].flatMap(glideOf);
/** And the "Scroll to end" button's, a banner's and an approval's, which go with them. */
const allGlides = () => [
  ...glides(),
  ...glideOf(document.querySelector("[data-scroll-to-end]")?.parentElement),
  ...glideOf(banner()),
  ...glideOf(approval().query()?.parentElement),
];
const stopped = (ms: number) => {
  for (const one of allGlides()) {
    one.pause();
    one.currentTime = ms;
  }
};
/** A press of the card's toggle, and its glide held still at its start, before it is seen. */
const pressCard = async (name: string) => {
  const toggle = option(name).element() as HTMLElement;
  toggle.click();
  await vi.waitFor(() => expect(glides()).not.toHaveLength(0), { interval: 1 });
  stopped(0);
};
const glided = async () => {
  for (const one of allGlides()) one.finish();
  await vi.waitFor(() => expect(allGlides()).toHaveLength(0));
};
const openLongChat = async (name: string, turns = 12, others: ReadonlyArray<FakeThread> = []) => {
  const app = await openThread(
    threadWithHistory(name, turns),
    undefined,
    { questions: [asked("Q4")] },
    others,
  );
  await expect.element(option("Show Q4")).toBeVisible();
  await vi.waitFor(() => expect(fromEnd()).toBeLessThan(2));
  await cardAtRest();
  return app;
};

it.each([
  ["a phone", PHONE, true],
  ["a desktop", DESKTOP, false],
] as const)(
  "on %s the card and the chat over it glide from where they were to a height laid out once",
  async (_, size, touch) => {
    await using _device = await emulateDevice(size, { touch });
    await using _app = await openLongChat(`thread-card-glide-${size.width}`);
    const overlay = cardPlace().closest('[data-chat-composer-overlay="true"]')!;
    const heights: number[] = [];
    const observer = new ResizeObserver(() => heights.push(overlay.getBoundingClientRect().height));
    observer.observe(overlay);
    onTestFinished(() => observer.disconnect());
    await cardAtRest();
    /** For each of the chat's scrolls, whether it was still on its way then. */
    const scrolls: boolean[] = [];
    const scrolled = () => scrolls.push(chatContent().getAnimations().length > 0);
    chatList().addEventListener("scroll", scrolled);
    onTestFinished(() => chatList()?.removeEventListener("scroll", scrolled));

    for (const name of ["Show Q4", "Hide Q4"]) {
      heights.length = 0;
      scrolls.length = 0;
      const before = { card: cardTop(), chat: chatTop(), composer: composerTopNow() };
      await pressCard(name);
      expect(glides(), "the card and the chat, together").toHaveLength(2);
      expect(cardTop(), `${name}: the card starts where it was`).toBeCloseTo(before.card, 0);
      expect(chatTop(), `${name}: and the chat`).toBeCloseTo(before.chat, 0);

      stopped(100);
      const half = { card: cardTop() - before.card, chat: chatTop() - before.chat };
      expect(Math.abs(half.card), "half its time later both are on their way").toBeGreaterThan(20);
      // ChatView rounds the room it leaves up to a whole pixel.
      expect(Math.abs(half.chat - half.card), "as far as each other").toBeLessThan(1);
      expect(composerTopNow(), "the composer stays").toBe(before.composer);
      expect(cardBelowComposer(), "the card ends where the composer begins").toBe(0);
      await vi.waitFor(() =>
        expect(scrolls, "the chat's scroll is heard on its way").toContain(true),
      );

      await glided();
      await cardAtRest();
      const way = { card: cardTop() - before.card, chat: chatTop() - before.chat };
      expect(Math.abs(way.chat - way.card), "and to the end").toBeLessThan(1);
      expect(Math.abs(way.card)).toBeGreaterThan(Math.abs(half.card));
      expect(heights, "the overlay's height, heard once").toHaveLength(1);
      expect(cardPlace().style.cssText, "nothing of the glide stays").toBe("");
      expect(fromEnd(), "the chat is still at its end").toBeLessThan(2);
      expect(scrolls.at(-1), "what follows the chat looks again at its rest").toBe(false);
    }
  },
);

it.each([
  ["opening", "Show Q4", "Hide Q4"],
  ["closing", "Hide Q4", "Show Q4"],
])(
  "a second press on the way turns the %s card round from where it is seen",
  async (way, name, back) => {
    await using _device = await emulateDevice(PHONE);
    await using _app = await openLongChat(`thread-card-glide-turn-${way}`);
    if (way === "closing") await showCard("Q4");
    const before = { card: cardTop(), chat: chatTop() };
    await pressCard(name);
    stopped(80);
    const seen = { card: cardTop(), chat: chatTop() };
    expect(Math.abs(before.card - seen.card)).toBeGreaterThan(20);

    await pressCard(back);
    expect(glides(), "the card and the chat, together").toHaveLength(2);
    await vi.waitFor(() => expect(cardTop()).toBeCloseTo(seen.card, 0));
    expect(chatTop()).toBeCloseTo(seen.chat, 0);
    const length = Number(glides()[0]!.effect!.getComputedTiming().duration);
    expect(length, "only the way it has come takes time").toBeLessThan(200);
    await glided();
    await cardAtRest();
    expect(cardTop()).toBeCloseTo(before.card, 0);
    expect(chatTop()).toBeCloseTo(before.chat, 0);
    expect(cardPlace().style.cssText).toBe("");
  },
);

/** A banner of the stack, which stands over the card: a fresh session, armed and undone. */
const bannerOver = (thread: string) => {
  const key = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, ThreadId.make(thread)));
  const lower = () => act(() => disarmFreshSession(key));
  onTestFinished(() => disarmFreshSession(key));
  return { raise: () => act(() => armFreshSession(key)), lower };
};
const BANNER = "Your next message starts a fresh session";
const banner = () =>
  page
    .getByText(BANNER, { exact: true })
    .query()
    ?.closest<HTMLElement>('[data-slot="composer-banner-attachment"]');
const bannerTop = () => banner()?.getBoundingClientRect().top ?? Number.NaN;

/** A subagent of `parent` that waits for an approval, which stands over the composer and its banners. */
const askingSubagent = (parent: string): ForkFakeThread => {
  const child = threadWithQuestion(`${parent}-child`, "May I?");
  return {
    ...child,
    items: threadWithHistory(`${parent}-child`, 1).items,
    delegateOf: ThreadId.make(parent),
    runtimeRequests: child.runtimeRequests!.map((request) => ({ ...request, kind: "command" })),
  };
};
const approval = () => page.getByRole("region", { name: /^Approval from/ });

it.each([
  ["a banner over the card glides", "banner"],
  ["a subagent's approval over the composer glides", "approval"],
] as const)("%s with it, both ways", async (_, what) => {
  await using _device = await emulateDevice(PHONE);
  const thread = `thread-card-glide-over-${what}`;
  await using _app = await openLongChat(
    thread,
    12,
    what === "approval" ? [askingSubagent(thread)] : [],
  );
  if (what === "banner") await bannerOver(thread).raise();
  const over = what === "banner" ? page.getByText(BANNER, { exact: true }) : approval();
  await expect.element(over).toBeVisible();
  await cardAtRest();
  const overTop = () => over.element().getBoundingClientRect().top;
  for (const name of ["Show Q4", "Hide Q4"]) {
    const before = { top: overTop(), gap: cardTop() - overTop() };
    expect(before.gap).toBeGreaterThan(20);
    await pressCard(name);
    expect(overTop(), `${name}: it starts where it was seen`).toBeCloseTo(before.top, 0);

    stopped(100);
    expect(Math.abs(overTop() - before.top), "on its way").toBeGreaterThan(20);
    expect(cardTop() - overTop(), "and still over the card").toBeCloseTo(before.gap, 0);

    await glided();
    await cardAtRest();
    expect(Math.abs(overTop() - before.top)).toBeGreaterThan(100);
    expect(cardTop() - overTop(), "at rest").toBeCloseTo(before.gap, 0);
  }
});

it.each([
  ["arrives", "opens", "Show Q4"],
  ["arrives", "closes", "Hide Q4"],
  ["goes", "opens", "Show Q4"],
  ["goes", "closes", "Hide Q4"],
] as const)(
  "a banner that %s while the card %s leaves the page as one without a glide",
  async (change, way, name) => {
    await using _device = await emulateDevice(PHONE);
    const thread = `thread-card-glide-${change}-${way}`;
    await using _app = await openLongChat(thread);
    const { raise, lower } = bannerOver(thread);
    const [prepare, happen] = change === "arrives" ? [lower, raise] : [raise, lower];
    const back = way === "opens" ? "Hide Q4" : "Show Q4";
    const press = (which: string) => (option(which).element() as HTMLElement).click();
    const places = () => ({
      card: cardTop(),
      banner: bannerTop(),
      chat: chatTop(),
      fromEnd: Math.round(fromEnd()),
      overlay: cardPlace().closest('[data-chat-composer-overlay="true"]')!.getBoundingClientRect()
        .height,
      left: cardPlace().style.cssText,
    });

    const realMatchMedia = window.matchMedia.bind(window);
    const still = vi
      .spyOn(window, "matchMedia")
      .mockImplementation((query: string) =>
        realMatchMedia(query.includes("reduced-motion") ? "(min-width: 0px)" : query),
      );
    onTestFinished(() => still.mockRestore());
    if (way === "closes") press("Show Q4");
    await prepare();
    await cardAtRest();
    press(name);
    await expect.element(option(back)).toBeVisible();
    await happen();
    await cardAtRest();
    const without = places();
    expect(without.fromEnd).toBeLessThan(2);
    expect(without.left).toBe("");
    press(back);
    await prepare();
    await cardAtRest();
    still.mockRestore();

    await pressCard(name);
    stopped(100);
    await happen();
    await expect.poll(() => banner() != null).toBe(change === "arrives");
    expect(glides(), "still in mid-glide").toHaveLength(2);
    for (const one of allGlides()) one.play();
    await vi.waitFor(() => expect(allGlides()).toHaveLength(0));
    await cardAtRest();
    expect(places()).toEqual(without);
  },
);

/** Every glide of the card and of the chat from here on: how far into it each started, in ms. */
const glideStarts = () => {
  const started: Array<number> = [];
  const animate = Element.prototype.animate;
  const spy = vi.spyOn(Element.prototype, "animate").mockImplementation(function (
    this: Element,
    ...args
  ) {
    const moving = animate.apply(this, args);
    if (this === cardPlace().firstElementChild || this === chatContent())
      queueMicrotask(() => started.push(Number(moving.currentTime)));
    return moving;
  });
  onTestFinished(() => spy.mockRestore());
  return started;
};

it("the glide's first picture already shows the card on its way", async () => {
  await using _device = await emulateDevice(PHONE);
  await using _app = await openLongChat("thread-card-glide-first");
  const started = glideStarts();
  (option("Show Q4").element() as HTMLElement).click();
  await vi.waitFor(() => expect(started).toHaveLength(2));
  for (const ms of started) expect(ms).toBeCloseTo(1000 / 60, 1);
  await cardAtRest();
});

it("two presses before the card is laid out leave it as it was, and start no glide", async () => {
  await using _device = await emulateDevice(PHONE);
  await using _app = await openLongChat("thread-card-glide-twice");
  const closed = { card: cardTop(), chat: chatTop() };
  const started = glideStarts();
  const toggle = option("Show Q4").element() as HTMLElement;
  // In one task, so that no frame comes between.
  toggle.click();
  await Promise.resolve();
  expect(toggle.getAttribute("aria-label"), "the first is drawn").toBe("Hide Q4");
  toggle.click();
  await cardAtRest();
  expect(started).toEqual([]);
  expect({ card: cardTop(), chat: chatTop() }).toEqual(closed);
  expect(cardPlace().style.cssText).toBe("");
});

it.each([
  ["opening", "Show Q4", "Hide Q4"],
  ["closing", "Hide Q4", "Show Q4"],
])(
  "two presses at once on the way let the %s card go on from where it is seen",
  async (way, name, back) => {
    await using _device = await emulateDevice(PHONE);
    await using _app = await openLongChat(`thread-card-glide-frozen-${way}`);
    if (way === "closing") await showCard("Q4");
    await pressCard(name);
    // Early: what is left takes its part of the time, and near the end that is less than a frame.
    stopped(20);
    const seen = { card: cardTop(), chat: chatTop() };
    // In one task, as a page that stood still hears them.
    const toggle = option(back).element() as HTMLElement;
    toggle.click();
    await Promise.resolve();
    expect(toggle.getAttribute("aria-label"), "the first is drawn").toBe(name);
    await pressCard(name);
    expect(glides(), "the card and the chat, together").toHaveLength(2);
    expect(cardTop()).toBeCloseTo(seen.card, 0);
    expect(chatTop()).toBeCloseTo(seen.chat, 0);
    await glided();
    await cardAtRest();
    expect(cardPlace().style.cssText).toBe("");
  },
);

it("with reduced motion the card is open at once, and nothing moves", async () => {
  await using _device = await emulateDevice(PHONE);
  await reduceMotion();
  await using _app = await openLongChat("thread-card-glide-still");
  const before = cardTop();
  (option("Show Q4").element() as HTMLElement).click();
  await vi.waitFor(() => expect(before - cardTop()).toBeGreaterThan(100));
  const open = cardTop();
  expect(glides()).toHaveLength(0);
  await cardAtRest();
  expect(cardTop()).toBe(open);
  expect(fromEnd()).toBeLessThan(2);
});

it("a chat scrolled up stays where it is while the card opens and closes over it", async () => {
  await using _device = await emulateDevice(PHONE);
  await using _app = await openLongChat("thread-card-glide-reader");
  // A finger's scroll, so the list lets go of its end.
  await swipe({ x: 200, y: 300 }, { x: 200, y: 620 }, { restMs: 200 });
  await expect.element(page.getByRole("button", { name: "Scroll to end" })).toBeVisible();
  await cardAtRest();
  const read = { top: chatTop(), scrolled: chatList().scrollTop };
  expect(fromEnd()).toBeGreaterThan(200);
  for (const name of ["Show Q4", "Hide Q4"]) {
    await pressCard(name);
    expect(glides(), "the card alone").toHaveLength(1);
    const button = page.getByRole("button", { name: "Scroll to end" }).element();
    expect(
      button.getBoundingClientRect().bottom,
      "the button stands over the card all the way",
    ).toBeLessThanOrEqual(cardTop() + 1);
    expect(chatTop()).toBeCloseTo(read.top, 0);
    stopped(100);
    expect(button.getBoundingClientRect().bottom).toBeLessThanOrEqual(cardTop() + 1);
    await glided();
    await cardAtRest();
    expect(button.getBoundingClientRect().bottom).toBeLessThanOrEqual(cardTop() + 1);
    expect({ top: chatTop(), scrolled: chatList().scrollTop }).toEqual(read);
  }
});

const inside = () => document.querySelector("[data-thread-decision] [data-option-index]");

it("the closed card's inside is made ahead, unseen, and anew after each closing", async () => {
  await using _device = await emulateDevice(PHONE);
  await using _app = await openLongChat("thread-card-made-ahead", 1);
  expect(inside(), "not with the thread itself").toBeNull();
  await vi.waitFor(() => expect(inside()).not.toBeNull(), { timeout: 3_000 });
  await expect.element(option("Show Q4")).toBeVisible();
  expect(inside()!.checkVisibility(), "but not seen").toBe(false);
  const ahead = inside();

  using _timers = fakeTimers();
  await showCard("Q4");
  expect(inside(), "an opening shows what is there").toBe(ahead);
  await option("Context").click();
  await expect.element(option("Context")).toHaveAttribute("aria-expanded", "true");
  await act(() => vi.advanceTimersByTime(5_000));
  expect(inside(), "an open card keeps its own").toBe(ahead);
  await option("Hide Q4").click();
  await expect.element(option("Show Q4")).toBeVisible();
  expect(inside(), "nor does a closing change it on its way").toBe(ahead);
  await act(() => vi.advanceTimersByTime(1_000));
  expect(inside(), "made anew").not.toBe(ahead);
  await showCard("Q4");
  await expect.element(option("Context")).toHaveAttribute("aria-expanded", "false");
});

it("a tap that overtakes the making of the inside keeps the inside it has opened", async () => {
  await using _device = await emulateDevice(PHONE);
  await using _app = await openLongChat("thread-card-made-overtaken", 1);
  await vi.waitFor(() => expect(inside()).not.toBeNull(), { timeout: 3_000 });
  await showCard("Q4");
  const first = inside();
  using _timers = fakeTimers();
  // One making after a closing goes through first, so that the card opens on another than its first.
  await option("Hide Q4").click();
  await expect.element(option("Show Q4")).toBeVisible();
  await act(() => vi.advanceTimersByTime(1_000));
  expect(inside()).not.toBe(first);
  await showCard("Q4");
  await option("Hide Q4").click();
  const toggle = option("Show Q4").element() as HTMLElement;
  const opened = inside();
  // The making begins in a timer and is drawn in a task of its own: the tap comes between the two.
  vi.advanceTimersByTime(1_000);
  toggle.click();
  await expect.element(option("Hide Q4")).toBeVisible();
  await cardAtRest();
  await act(() => {});
  expect(inside()).toBe(opened);
});
