// Fork (FORK.md, "Tundra on the phone", "Every main screen at phone size"): the screens, what each
// promises, and the exceptions. A new screen is one entry in PHONE_SCREENS. Every name here is
// invented: the pictures are public.
import "@fontsource-variable/inter";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { MessageId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { CatchUpReading } from "@t3tools/contracts/catchUp";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type {
  ThreadArtifact,
  ThreadDecisionQuestion,
  ThreadDecisionsSnapshot,
  ThreadParkedItem,
} from "@t3tools/contracts/threadDecisions";
import * as Schema from "effect/Schema";
import { expect } from "vite-plus/test";
import { page, type Locator } from "vite-plus/test/browser";

import { openCommandPalette } from "~/commandPaletteBus";
import { useComposerDraftStore } from "~/composerDraftStore";
import { endLaunch } from "~/lastShownThread";
import { useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { serverEnvironment } from "~/state/server";
import appCss from "../src/index.css?inline";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeThread,
} from "./fakeEnvironment";
import { openApp } from "./forkApp";
import { answerStreamRpc, threadWithQuestion } from "./forkEnvironment";
import { machineNamed, type ForkFakeThread } from "./forkFixtures";
import { LONG_VERSION } from "./longVersion";
import { act } from "./render";
import { emulateDevice, IPAD_PORTRAIT, PHONE } from "./touchDevice";

const NAMES = {
  ordinary: {
    thread: "Fix login redirect",
    project: "atlas",
    machine: "Studio-Mac-mini",
    model: "GPT-5.4",
    branch: "main",
    file: "notes.md",
    keyWords: "retry cap",
  },
  long: {
    thread:
      "Retry queue backoff with jitter, and keep every failed upload until the server has answered it",
    project: "design-system-playground-and-docs",
    machine: "Studio-Mac-mini-in-the-back-office-by-the-window",
    model: "GPT-5.4 Codex Extended Preview",
    branch: "feature/retry-queue-backoff-with-jitter-and-upload-limits",
    file: "quarterly-report-final-with-comments-2026-12.pdf",
    keyWords: "whether failed uploads are retried after a restart",
  },
} as const;
export type Length = keyof typeof NAMES;
type Names = (typeof NAMES)[Length];

const LINKED = `T3 Code · ${NAMES.long.machine}`;

const PROJECT = ProjectId.make("project-pictures");
const AT = "2026-03-17T19:12:28.000Z";

const question = (names: Names, label: string, oneWay = false): ThreadDecisionQuestion => ({
  label,
  keyWords: names.keyWords,
  question: `Shall the queue retry a failed upload of ${names.file}?`,
  pick: "yes",
  reason: "a restart loses it otherwise",
  sourceMessageId: MessageId.make("reply"),
  askedAt: AT,
  state: "open",
  answerText: null,
  answerMessageId: null,
  resolvedAt: null,
  settledByAgent: false,
  origin: "reply",
  options: null,
  context: null,
  blocks: null,
  oneWay,
  matchedOption: null,
  askedInRun: null,
  askedInRunReply: null,
  settledHow: null,
  staleAfter: null,
});

const artifact = (id: string, rest: Partial<ThreadArtifact>): ThreadArtifact => ({
  id,
  url: `https://claude.ai/artifact/${id}`,
  title: null,
  description: null,
  mentionedOnly: false,
  updatedAt: AT,
  linkedByUser: false,
  type: { kind: "page", format: "markdown" },
  notFoundAt: null,
  ...rest,
});
const artifactsOf = (names: Names) => [
  artifact("plan", { title: names.thread, description: names.keyWords }),
  artifact("notes", { title: names.file }),
  artifact("linked", { title: names.keyWords, linkedByUser: true, type: null }),
  artifact("gone", { title: "Limits", notFoundAt: AT }),
];
const parkedItem = (id: number, rest: Partial<ThreadParkedItem>): ThreadParkedItem => ({
  id,
  kind: "agent",
  text: "Rename it",
  state: "open",
  parkedBy: "user",
  createdAt: AT,
  updatedAt: AT,
  resolvedAt: null,
  ...rest,
});
const parkedOf = (names: Names) => [
  parkedItem(1, { text: `Find out ${names.keyWords}` }),
  parkedItem(2, { text: names.file }),
  parkedItem(3, { kind: "me", text: names.thread, parkedBy: "agent" }),
];

const decisionsOf = (
  thread: FakeThread,
  questions: ThreadDecisionQuestion[],
  rest: Partial<ThreadDecisionsSnapshot> = {},
): ThreadDecisionsSnapshot => ({
  threadId: thread.id,
  questions,
  decidedWithoutAsking: [],
  openCount: questions.length,
  parked: [],
  parkedOpenCount: 0,
  artifacts: [],
  artifactCount: 0,
  hiddenArtifacts: [],
  hiddenArtifactCount: 0,
  lastTypedMessageRead: null,
  readBackCount: 0,
  readBack: null,
  pinned: [],
  unreadLines: [],
  ...rest,
});

const readCatchUp = Schema.decodeUnknownSync(CatchUpReading);
const none = { settled: 0, helperEnded: 0, helperAsking: 0, delegated: 0, sideChat: 0 };
const catchUpOf = (thread: FakeThread, names: Names) =>
  readCatchUp({
    behind: false,
    snapshot: {
      readAt: AT,
      mark: null,
      knownMerges: [],
      since: { at: AT, from: "day" },
      questions: ["Q7", "Q8"].map((label) => ({
        threadId: thread.id,
        threadTitle: names.thread,
        headline: null,
        question: {
          ...question(names, label),
          sourceMessageId: `ask-${label}`,
          origin: "tool",
          options: [{ label: "yes" }, { label: "not yet" }],
        },
      })),
      notYours: { ...none, workflowStep: 0, gone: 0 },
      decided: [],
      decidedTotal: 0,
      decidedByHelpers: 0,
      agentAnswered: [],
      merged: [],
      mergedTotal: 0,
      openPullRequests: 0,
      replies: [],
      parkedForYou: 0,
    },
  });

/** A finger's size in px. */
export const TOUCH_SIZE = 44;

/**
 * The least px between two controls side by side, or a control and a chip: what the header's toggles,
 * the closest of today's, have. Never 0: the owner sent a chip back for "touching" a toggle.
 */
export const LEAST_GAP = 4;
export interface Closer {
  readonly pair: RegExp;
  readonly least: number;
  readonly at: string;
}
/** `<left> | <right>` that may stand closer. */
export const CLOSER: ReadonlyArray<Closer> = [
  // A tab and the cross in it are one thing to the eye.
  { pair: /^Close (Tracker|Artifacts|Parked) \| \1(, \d+)?$/, least: 2, at: "tracker" },
];
/** Drawn as a line at an edge at most, so what stands beside it has nothing to touch. */
export const NOT_BESIDE = /^Resize Sidebar$/;

export interface Small {
  readonly names: RegExp;
  /** Only in an element that matches; the first entry that fits a control is the one that counts. */
  readonly inside?: string;
  /** Only from this width on. */
  readonly from?: number;
  readonly least: readonly [width: number, height: number];
  /** The screen that has it at its smallest; `least` lies no more than 2 px under that. */
  readonly at: string;
}

const SIDEBAR = '[data-slot="sidebar"]';
const SIDEBAR_BESIDE_CHAT = `${SIDEBAR}:not([data-mobile])`;
const SETTINGS_SECTIONS = '[aria-label="Settings sections"]';

/** Controls under TOUCH_SIZE, by accessible name: why, and the size each may not go below. */
export const SMALL: ReadonlyArray<{
  readonly because: string;
  readonly controls: ReadonlyArray<Small>;
}> = [
  {
    because: "a line of text in the header, as upstream has it; the header is no taller",
    controls: [
      {
        names: /^New thread in /,
        inside: "header",
        least: [44, 20],
        at: "chat-linked-beside-panel",
      },
      { names: /^Thread actions for /, least: [44, 24], at: "chat-composer-closed" },
    ],
  },
  {
    because: "from 640 px on the header keeps upstream's row of 32 px toggles",
    controls: [
      {
        names: /^Toggle (thread details panel|terminal drawer)$/,
        from: 640,
        least: [32, 44],
        at: "chat-composer-closed",
      },
      { names: /^Maximize panel$/, from: 640, least: [32, 44], at: "tracker" },
    ],
  },
  {
    because: "the sidebar is as upstream has it",
    controls: [
      { names: /^Search threads$/, least: [44, 22], at: "sidebar" },
      { names: /^Projects$/, inside: SIDEBAR, least: [32, 44], at: "sidebar" },
      { names: /^New thread$/, inside: SIDEBAR, least: [28, 44], at: "sidebar" },
      { names: /^T3 Code home$/, least: [44, 28], at: "sidebar" },
      { names: /^Resize Sidebar$/, least: [16, 44], at: "sidebar" },
    ],
  },
  {
    because: "beside the chat an iPad's sidebar is 208 px wide, and its foot holds five",
    controls: [
      {
        names: /^(Settings|Catch up|Pull requests|Usage|Wrapped \d+)$/,
        inside: `${SIDEBAR_BESIDE_CHAT} [data-slot="sidebar-footer"]`,
        least: [35, 44],
        at: "sidebar",
      },
    ],
  },
  {
    because: "from 640 px on the settings' list and page are upstream's, side by side",
    controls: [
      { names: /^Search settings$/, from: 640, least: [44, 22], at: "settings-page" },
      { names: /./, inside: SETTINGS_SECTIONS, from: 640, least: [44, 32], at: "settings-page" },
      {
        // Where the fold cuts the last of them goes by the machine.
        names: /notifications$|needs you$|^(Alerts on this device|Project grouping)$/,
        from: 640,
        least: [30, 18],
        at: "settings-list",
      },
      { names: /^Find a machine on the map$/, from: 640, least: [44, 26], at: "settings-page" },
      { names: /^How to use the map$/, from: 640, least: [44, 43], at: "settings-page" },
      { names: /^Zoom out$/, from: 640, least: [28, 44], at: "settings-page" },
    ],
  },
  {
    because: "upstream's settings search is a line of text in a taller box",
    controls: [{ names: /^Search settings$/, least: [44, 24], at: "settings-list" }],
  },
  {
    because: "the version is upstream's line of text in the row's title",
    controls: [{ names: /^\d\S*, View release on /, least: [44, 16], at: "settings-about" }],
  },
  {
    because: "on a phone the panel's row of tabs leaves it this much",
    controls: [{ names: /^Maximize panel$/, least: [41, 44], at: "tracker" }],
  },
  {
    because: "the question's own head is upstream's",
    controls: [
      { names: /^Choice$/, least: [44, 36], at: "chat-question" },
      { names: /^Dismiss question without answering$/, least: [44, 40], at: "chat-question" },
      { names: /^Worked for /, least: [44, 23], at: "chat-question" },
    ],
  },
  {
    because: "the panel's tab and the cross in it are upstream's",
    controls: [
      { names: /^Close (Tracker|Artifacts|Parked)$/, least: [16, 16], at: "tracker" },
      { names: /^(Tracker|Artifacts|Parked)(, \d+)?$/, least: [44, 24], at: "tracker" },
    ],
  },
  {
    because:
      "it stands on its row's last line, and its 44 px are the row's: from the foot up, not round its middle",
    controls: [
      {
        names: /^Actions for/,
        inside: "[data-thread-artifact], [data-thread-parked]",
        least: [44, 35],
        at: "artifacts",
      },
    ],
  },
  {
    because: "in the Tracker a neighbour's target takes its edge",
    controls: [
      { names: /^Select$/, least: [44, 41], at: "tracker" },
      { names: /^Show the latest reply in the chat$/, least: [41, 44], at: "tracker" },
    ],
  },
  {
    because: "the new thread's row of pickers and its project are upstream's",
    controls: [
      { names: /^Current checkout$/, least: [33, 42], at: "new-thread" },
      { names: /^(Branch|Permissions): /, least: [44, 42], at: "new-thread" },
      { names: /^(atlas|design-system-playground-and-docs)$/, least: [36, 24], at: "new-thread" },
    ],
  },
];

export interface Promised {
  readonly control: string;
  readonly find: Locator;
  /** A name in it, and the least px of that name that can be read, or all of it where that is shorter. */
  readonly name?: { readonly of: string; readonly least: number };
  /** Text that may end in an ellipsis or under the fold. */
  readonly mayBeCut?: true;
  /** The control drawn over this text, which takes its taps. */
  readonly under?: RegExp;
}

/** The sizes a screen is opened at: a phone's, half an iPad's, an upright iPad's, and one on its side. */
const HEIGHTS = {
  360: 780,
  412: PHONE.height,
  600: IPAD_PORTRAIT.height,
  820: IPAD_PORTRAIT.height,
  1180: IPAD_PORTRAIT.width,
} as const;
type Width = keyof typeof HEIGHTS;
export const WIDTHS: ReadonlyArray<Width> = [360, 412, 820];

interface At {
  readonly names: Names;
  readonly width: number;
  readonly length: Length;
}

export interface PhoneScreen {
  readonly name: string;
  /** Default: WIDTHS. */
  readonly widths?: ReadonlyArray<Width>;
  readonly thread?: (names: Names, id: string) => Partial<ForkFakeThread>;
  /** Labels of the thread's open questions. */
  readonly questions?: ReadonlyArray<string>;
  /** What else the Tracker's stream says of the thread. */
  readonly decisions?: (names: Names) => Partial<ThreadDecisionsSnapshot>;
  /** Default: the thread. */
  readonly path?: string;
  readonly draft?: (names: Names) => string;
  /** From the open app to the screen. */
  readonly show?: (at: At & { readonly thread: ForkFakeThread }) => Promise<void>;
  readonly promises: (at: At) => ReadonlyArray<Promised>;
}

const isPhone = ({ width }: { readonly width: number }) => width < 640;
const byRole =
  (role: Parameters<typeof page.getByRole>[0]) =>
  (name: string | RegExp, rest: Pick<Promised, "name" | "mayBeCut"> = {}): Promised => ({
    control: String(name),
    find: page.getByRole(role, typeof name === "string" ? { name, exact: true } : { name }),
    ...rest,
  });
const button = byRole("button");
const menuItem = byRole("menuitem");
const option = byRole("option");
const text = (name: string, least: number): Promised => ({
  control: name,
  find: page.getByText(name, { exact: true }),
  name: { of: name, least },
  mayBeCut: true,
});
/** The composer leaves "GPT-" out of a long name. */
const shownModel = ({ model }: Names) => model.replace(/^GPT-/, "");
const press = (name: string | RegExp) => button(name).find.click();

const header = (at: At) => [
  button("Toggle main sidebar"),
  button(/^New thread in /, { name: { of: at.names.project, least: 28 } }),
  button(/^Thread actions for /, { name: { of: at.names.thread, least: 80 } }),
  ...(isPhone(at)
    ? [button("More actions")]
    : [button("Toggle thread details panel"), button("Toggle terminal drawer")]),
  button("Toggle right panel"),
];
const composer = (at: At) => [
  { control: "message", find: page.getByTestId("composer-editor") },
  // A phone has all there is to attach in the menu of its +.
  ...(isPhone(at) ? [button("Attach")] : [button("Attach files"), button("Paste")]),
  button(new RegExp(`^${at.names.model}`), { name: { of: shownModel(at.names), least: 60 } }),
];
const openComposer = async (at: At) => {
  if (isPhone(at)) await press("Expand composer");
};

const openPanel =
  (kind: "decisions" | "artifacts" | "parked") => (at: { thread: ForkFakeThread }) =>
    act(() =>
      useRightPanelStore.getState().open(scopeThreadRef(ENVIRONMENT_ID, at.thread.id), kind),
    );

export const PHONE_SCREENS: ReadonlyArray<PhoneScreen> = [
  {
    name: "chat-composer-closed",
    promises: (at) => [
      ...header(at),
      // The model is its icon there, and its name once the box is open.
      ...(isPhone(at)
        ? [button("Attach"), button("Expand composer"), button(new RegExp(`^${at.names.model}`))]
        : composer(at)),
      button(isPhone(at) ? "Send message" : "Submit message"),
      button("Fork from this response"),
      button("Reply to this response"),
      button("Mark unread from here"),
    ],
  },
  {
    name: "chat-composer-open",
    draft: ({ file }) => `Then update ${file}`,
    show: openComposer,
    promises: (at) => [...header(at), ...composer(at), button("Submit message")],
  },
  {
    name: "chat-attach-menu",
    widths: [360, 412],
    show: () => press("Attach"),
    promises: () => ["Take photo", "Photos", "Files", "Paste"].map((name) => menuItem(name)),
  },
  {
    // The page asks for `interactive-widget=resizes-content`: the keyboard takes its height.
    name: "chat-keyboard",
    draft: ({ file }) => `Then update ${file}`,
    show: async (at) => {
      await openComposer(at);
      await page.getByTestId("composer-editor").click();
      await page.viewport(at.width, window.innerHeight - 340);
    },
    promises: (at) => [...header(at), ...composer(at), button("Submit message")],
  },
  {
    name: "chat-question",
    thread: ({ file }, name) => {
      const { title: _, ...rest } = threadWithQuestion(name, `Which copy of ${file} should stay?`);
      return rest;
    },
    promises: (at) => [
      ...header(at),
      button(/^Choice/),
      button("Dismiss question without answering"),
      button(/^Continue/),
      button(/^Submit/),
    ],
  },
  {
    name: "chat-decision-card",
    questions: ["Q1", "Q2", "Q3"],
    // An iPad on its side too: there the closed card has the room for its key words.
    widths: [360, 412, 820, 1180],
    promises: (at) => [
      ...header(at),
      button("Show Q1"),
      ...(at.width < 1180 ? [] : [{ ...text(at.names.keyWords, 40), under: /^Show Q1$/ }]),
      {
        ...text(`Shall the queue retry a failed upload of ${at.names.file}?`, 120),
        under: /^Show Q1$/,
      },
      // On a phone it stands in the open card.
      ...(isPhone(at) ? [] : [button("Open Tracker")]),
      button(/^Dismiss Q1/),
    ],
  },
  {
    name: "chat-linked",
    // Half an iPad's too: the narrowest header that has the room for the chip.
    widths: [360, 412, 600, 820],
    // A long machine beside an ordinary title too: the chip then takes all the room it is given.
    thread: () => ({ linkOrigin: { sessionId: "s", label: LINKED, access: "full-access" } }),
    // It gives way to the title: gone on a phone, and beside a long title.
    promises: (at) => [
      ...header(at),
      ...(at.width < 600 || at.length === "long" ? [] : [text(`From ${LINKED}`, 64)]),
    ],
  },
  {
    // Only an iPad on its side has the room for the panel beside the chat, whose header is then short.
    name: "chat-linked-beside-panel",
    widths: [1180],
    thread: () => ({ linkOrigin: { sessionId: "s", label: LINKED, access: "full-access" } }),
    show: openPanel("decisions"),
    promises: (at) => [
      button(/^New thread in /, { name: { of: at.names.project, least: 28 } }),
      button(/^Thread actions for /, { name: { of: at.names.thread, least: 80 } }),
      button("Toggle thread details panel"),
      ...composer(at),
      button("Submit message"),
      { control: "the reply's time", find: page.getByText(/^\d{1,2}:\d{2}/).last() },
    ],
  },
  {
    name: "sidebar",
    show: async (at) => {
      if (isPhone(at)) await press("Toggle main sidebar");
    },
    promises: (at) => [
      button("Toggle main sidebar"),
      byRole("combobox")("Search threads"),
      byRole("combobox")("Projects"),
      button("New thread"),
      text(at.names.project, 60),
      text(at.names.thread, 100),
      text(at.names.machine, 60),
      ...["Settings", "Catch up", "Pull requests", "Usage"].map((name) => button(name)),
    ],
  },
  {
    // Beside such a page the sidebar's foot is one button. Its own text is not measured here.
    name: "sidebar-on-a-page",
    widths: [360, 412],
    path: "/pull-requests",
    show: () => press("Toggle main sidebar"),
    promises: () => [button("Toggle main sidebar"), button("Back")],
  },
  {
    name: "title-menu",
    show: () => press(/^Thread actions for /),
    promises: ({ names }) => [
      menuItem(`New thread on ${names.branch}`, {
        name: { of: names.branch, least: 90 },
        mayBeCut: true,
      }),
      ...["Snooze", "Rename thread", "Regenerate title", "Mark unread", "Copy link"].map((name) =>
        menuItem(name),
      ),
      menuItem("Project settings"),
      menuItem("Archive thread"),
      menuItem("Delete"),
    ],
  },
  {
    name: "tracker",
    questions: ["Q1", "Q2", "Q3"],
    show: openPanel("decisions"),
    promises: () => [
      button("Close Tracker"),
      button("Add panel surface"),
      button("Maximize panel"),
      button("Toggle right panel"),
      button(/^Questions/),
      button("Decisions"),
      button("Messages"),
      button("Select"),
      button(/^Accept 3 picks/),
      button(/^Accept Q1: yes/),
      button("Answer Q1 in your draft"),
      button(/^Q1 is not a decision/),
      button(/^Dismiss Q1/),
      button(/^Dismiss Q3/),
    ],
  },
  {
    name: "artifacts",
    decisions: (names) => ({ artifacts: artifactsOf(names), artifactCount: 4 }),
    show: openPanel("artifacts"),
    promises: ({ names }) => [
      byRole("link")(new RegExp(`^${names.thread}`), { name: { of: names.thread, least: 112 } }),
      button(`Actions for ${names.thread}`),
      button(`Actions for ${names.file}`),
      button("Actions for Limits"),
      button("Link"),
    ],
  },
  {
    name: "parked",
    decisions: (names) => ({ parked: parkedOf(names), parkedOpenCount: 3 }),
    show: openPanel("parked"),
    promises: ({ names }) => [
      text(`Find out ${names.keyWords}`, 160),
      button(`Actions for: Find out ${names.keyWords}`),
      button(`Actions for: ${names.file}`),
      // The row's name for a screen reader is cut short.
      button(new RegExp(`^Actions for: ${names.thread.slice(0, 18)}`)),
    ],
  },
  {
    name: "catch-up",
    path: "/catch-up",
    promises: ({ names }) => [
      button("Toggle main sidebar"),
      button("I’ve seen this"),
      button(/need you$/),
      button(/running$/),
      text(names.thread, 90),
      text(`Shall the queue retry a failed upload of ${names.file}?`, 200),
      button("yes"),
      button("not yet"),
      byRole("link")(/^Read it/),
    ],
  },
  {
    name: "settings-list",
    path: "/settings",
    promises: () => [
      byRole("combobox")("Search settings"),
      button("Close"),
      button("General"),
      button("Providers"),
      button("Projects"),
      button("Archive"),
    ],
  },
  {
    name: "settings-page",
    path: "/settings/connections",
    promises: (at) => [
      button("Close"),
      button("Add environment"),
      ...(isPhone(at) ? [button("Back to all settings")] : [button("How to use the map")]),
    ],
  },
  {
    name: "settings-about",
    path: "/settings/about",
    promises: (at) => [
      button("Close"),
      // All of it: the owner reads it out.
      byRole("link")(`${LONG_VERSION}, View release on GitHub`, {
        name: { of: LONG_VERSION, least: Infinity },
      }),
      button(`Copy version ${LONG_VERSION}`),
      ...(isPhone(at) ? [button("Back to all settings")] : []),
    ],
  },
  {
    name: "new-thread",
    path: "/",
    promises: (at) => [
      button("Toggle main sidebar"),
      button(/^New thread in /, { name: { of: at.names.project, least: 28 } }),
      byRole("combobox")(at.names.project, { name: { of: at.names.project, least: 60 } }),
      ...composer(at),
      button("Current checkout"),
      byRole("combobox")(/^Branch: /),
      button(/^Permissions: /),
    ],
  },
  {
    name: "command-palette",
    show: async () => {
      await act(() => openCommandPalette());
    },
    promises: ({ names }) => [
      byRole("combobox")(/.*/),
      option(new RegExp(`^New thread in ${names.project}`), {
        name: { of: names.project, least: 90 },
        mayBeCut: true,
      }),
      option("New thread in..."),
      option("Link pull request to thread"),
    ],
  },
  {
    name: "command-palette-submenu",
    show: async () => {
      await act(() => openCommandPalette());
      await option("New thread in...").find.click();
    },
    promises: ({ names }) => [
      byRole("combobox")(/.*/),
      // Upstream hides what stands in the field from a screen reader, this button too.
      {
        control: "Back",
        find: page.getByRole("button", { name: "Back", exact: true, includeHidden: true }),
      },
      option(new RegExp(`^${names.project}`), { name: { of: names.project, least: 90 } }),
    ],
  },
];

/**
 * What the owner's Android phone draws the app in, on every machine that measures: the app's own
 * stack asks for Apple's font first, which a Mac has and GitHub's Linux does not. Linux still rounds
 * a text up to 2 px narrower.
 */
const FONT = '"Inter Variable"';
/** Fails where another font would be measured in its place, which nothing else would show. */
async function loadFont() {
  const faces = await document.fonts.load(`14px ${FONT}`);
  expect(
    faces.map(({ status }) => status),
    `${FONT} is loaded`,
  ).toEqual(["loaded"]);
  const [first] = getComputedStyle(document.body).fontFamily.split(",");
  expect(first, "the font the page asks for first").toBe(FONT);
}

export async function openScreen(screen: PhoneScreen, width: Width, length: Length) {
  const names = NAMES[length];
  const stack = new AsyncDisposableStack();
  // Its own threads per screen: the app keeps what it once read of a thread for the page's life.
  const id = `${screen.name}-${width}-${length}`;
  const place = { inProject: PROJECT, onBranch: names.branch };
  const thread: ForkFakeThread = {
    ...threadWithHistory(id, 1),
    ...screen.thread?.(names, id),
    title: names.thread,
    ...place,
  };
  const other: ForkFakeThread = {
    ...threadWithHistory(`${id}-other`, 1),
    title: "Notes",
    ...place,
  };

  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = `${appCss}\n:root { --font-sans: ${FONT}, sans-serif; }`;
  stack.defer(() => style.remove());
  await loadFont();
  stack.use(machineNamed(names.machine));
  stack.use(
    installFakeEnvironment([thread, other], {
      acceptCommands: true,
      extraProjects: [{ id: PROJECT, title: names.project }],
      providers: [
        {
          ...CODEX_PROVIDER,
          models: CODEX_PROVIDER.models.map((model) => ({ ...model, name: names.model })),
        },
      ],
    }),
  );
  const questions = (screen.questions ?? []).map((label) => question(names, label));
  stack.use(
    answerStreamRpc(
      WS_METHODS.threadDecisionsSubscribe,
      decisionsOf(thread, questions, screen.decisions?.(names)),
    ),
  );
  stack.use(answerStreamRpc(WS_METHODS.catchUpSubscribe, catchUpOf(thread, names)));
  appAtomRegistry.refresh(
    serverEnvironment.catchUpLive({ environmentId: ENVIRONMENT_ID, input: {} }),
  );
  const ref = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  stack.defer(() => useRightPanelStore.getState().close(ref));
  stack.use(await emulateDevice({ width, height: HEIGHTS[width] }));
  useComposerDraftStore.getState().setPrompt(ref, screen.draft?.(names) ?? "");
  // The first visit to / of a page's life opens Catch-up; a screen must not need another before it.
  endLaunch();
  stack.use(await openApp(screen.path ?? `/${ENVIRONMENT_ID}/${thread.id}`));
  if (screen.path === undefined) {
    await expect.element(page.getByText(`Answer 0 for ${id}.`)).toBeVisible();
  }
  const at = { names, width, length };
  await screen.show?.({ ...at, thread });
  return { promises: screen.promises(at), [Symbol.asyncDispose]: () => stack.disposeAsync() };
}
