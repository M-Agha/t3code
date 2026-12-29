// The app's own font where macOS's is missing, as main.tsx loads it: another one is wider.
import "@fontsource-variable/inter";
import "~/index.css";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { emulateDevice } from "../../../test/touchDevice";
import type { CatchUpModel, CatchUpRow } from "./catchUp.logic";
import { CatchUpView } from "./CatchUpView";
import { type CatchUpPress, usePressedActions } from "./pressedActions";

const NOW = Date.parse("2026-12-25T20:00:00.000Z");
const LONG =
  "May I continue in this thread, fix the check failures listed below in the fork's own code, then run the checks again, build and push, or should I stop here and hand it back?";

const rows = (name: string, count: number): ReadonlyArray<CatchUpRow> =>
  Array.from({ length: count }, (_, index) => ({
    key: `${name}-${index}`,
    who: `${name} thread ${index} with a title as long as the owner's titles get`,
    line: LONG,
    at: new Date(NOW - (index + 1) * 3_600_000).toISOString(),
    target: { kind: "thread", threadId: ThreadId.make(`${name}-${index}`) },
  }));
const leftOut = (...words: ReadonlyArray<string>) =>
  words.map((one) => ({ count: 11, words: one }));

const says = (row: CatchUpRow, words: string, text: string): CatchUpPress => ({
  key: row.key,
  says: words,
  title: "Sending",
  description: text,
  send: {
    kind: "wrong",
    threadId: ThreadId.make(row.key),
    messageId: MessageId.make("reply"),
    ordinal: 0,
  },
});

/** What the sidebar (256 px at least) and the header (52) leave of 1366 x 860. */
const DESKTOP = { width: 1110, height: 808 };

/** Every panel with more rows than it shows, each as long as rows get. */
const FULL: CatchUpModel = {
  needs: rows("need", 9).map((row, index) => ({
    ...row,
    picked: true,
    // A workflow's question says more; one row of the three shown.
    about: index === 0 ? LONG : null,
    blocks:
      index === 0 ? null : "merging the slice-1 build and every step that builds on it afterwards",
    answers: ["You enable Codex", "Fable only", "Hold the merge"].map((label) => ({
      label,
      press: says(row, label, `Q7: ${label}`),
    })),
    oneWay: false,
  })),
  needsLeftOut: leftOut(
    "older than three days",
    "waiting for usage to come back",
    "paused workflow runs",
  ),
  notYours: leftOut(
    "from helpers that ended",
    "from helpers to their lead agent",
    "in settled threads",
    "in workflow steps",
    "in work for another machine",
    "in side chats",
    "in archived threads",
  ),
  merged: rows("merge", 14).map((row) => ({
    key: row.key,
    line: row.line,
    url: `https://github.com/acme/web/pull/${row.key}`,
    at: row.at!,
  })),
  mergedTotal: 14,
  mergedWhere: "13 in dotfiles · 1 in corne-zmk-config",
  replies: rows("reply", 9),
  finishedLeftOut: leftOut("unread replies in settled threads", "unread replies from before then"),
  decided: rows("choice", 9).map((row, index) => ({
    ...row,
    vetoed: index === 1,
    message: "Veto: Kept it.\nStop.",
    wait: null,
    press: index === 1 ? null : says(row, "it is wrong", "Veto: Kept it.\nStop."),
  })),
  decidedTotal: 9,
  decidedLeftOut: leftOut("made inside delegated work, for its lead agent to review"),
  running: rows("run", 12).map((row, index) => ({
    ...row,
    line: "working, 12 helpers at work",
    silent: index === 0,
  })),
  runningLeftOut: leftOut("quiet with nothing new", "snoozed", "at work for another machine"),
};

const setup = (
  size: { readonly width: number; readonly height: number },
  model: CatchUpModel = FULL,
  press: (press: CatchUpPress) => void = () => {},
) => {
  const container = document.createElement("div");
  container.className = "flex flex-col";
  container.style.width = `${size.width}px`;
  container.style.height = `${size.height}px`;
  return render(
    <CatchUpView
      environmentId={EnvironmentId.make("env")}
      model={model}
      nowMs={NOW}
      notice={null}
      otherMachines={["Work Mac"]}
      press={press}
    />,
    { container },
  );
};

const overflow = (element: Element) => ({
  what: element.textContent?.slice(0, 20),
  down: element.scrollHeight - element.clientHeight,
  across: element.scrollWidth - element.clientWidth,
});

/** The row pressed as the app holds it, until the test ends. */
const holding = (): Disposable & { readonly press: (press: CatchUpPress) => void } => ({
  press: (one) =>
    usePressedActions.setState(new Map([[one.key, { says: one.says, sent: false }]]), true),
  [Symbol.dispose]: () => usePressedActions.setState(new Map(), true),
});

it("holds four full panels on a 1366 x 860 screen beside the sidebar, with nothing cut off", async () => {
  await using _device = await emulateDevice({ width: 1366, height: 860 }, { touch: false });
  await using screen = await setup(DESKTOP);
  await expect.element(page.getByText("and 6 more waiting")).toBeVisible();

  const parts = [
    screen.container.firstElementChild!,
    ...screen.container.querySelectorAll("section"),
  ];
  await document.fonts.ready;
  const cut = parts.map(overflow).filter((one) => one.down > 0 || one.across > 0);
  expect(cut.map((one) => JSON.stringify(one))).toEqual([]);
});

it("is one column at 390 px, its counts on top and every button 44 px", async () => {
  await using _device = await emulateDevice({ width: 390, height: 844 });
  await using screen = await setup({ width: 390, height: 844 });
  await expect.element(page.getByRole("navigation", { name: "Catch up sections" })).toBeVisible();

  const panels = [...screen.container.querySelectorAll("section")].map((one) =>
    one.getBoundingClientRect(),
  );
  expect(new Set(panels.map((panel) => panel.left)).size).toBe(1);
  expect(overflow(screen.container.firstElementChild!).across).toBe(0);
  const small = [...screen.container.querySelectorAll("button, section a")]
    .filter((one) => one.getBoundingClientRect().height < 44)
    .map((one) => one.textContent);
  expect(small).toEqual([]);
  // A row that says much must not squeeze the thread's name out.
  const names = [...screen.container.querySelectorAll("section b")].filter(
    (one) => one.getBoundingClientRect().width < 80 && one.textContent!.includes("thread"),
  );
  expect(names.map((one) => one.textContent)).toEqual([]);

  await page.getByRole("button", { name: "and 6 more waiting" }).click();
  await expect
    .element(page.getByRole("link", { name: /^Read it: need thread 8/ }))
    .toBeInTheDocument();
});

it("an answer shorter than a finger stands in the middle of its button, and a long one keeps its start", async () => {
  await using _device = await emulateDevice({ width: 390, height: 844 });
  const row = FULL.needs[0]!;
  const answers = ["yes", LONG].map((label) => ({ label, press: says(row, label, label) }));
  await using _screen = await setup(
    { width: 390, height: 844 },
    {
      ...FULL,
      needs: [{ ...row, answers }],
    },
  );

  const box = (label: string) => {
    const button = page.getByRole("button", { name: label, exact: true }).element();
    const inner = button.querySelector("span[dir]")!.getBoundingClientRect();
    const outer = button.getBoundingClientRect();
    return { left: inner.left - outer.left, right: outer.right - inner.right };
  };
  await expect.element(page.getByRole("button", { name: "yes", exact: true })).toBeVisible();
  const short = box("yes");
  expect(Math.abs(short.left - short.right)).toBeLessThanOrEqual(1);
  expect(box(LONG).left).toBeGreaterThan(0);
});

it("says that one thing needs you, not need you", async () => {
  await using screen = await setup(DESKTOP, { ...FULL, needs: FULL.needs.slice(0, 1) });
  await expect.element(page.getByRole("region", { name: "1 needs you" })).toBeVisible();
  expect(screen.container.querySelector("[role=status]")!.textContent).toMatch(/^1 needs you, /);
});

it("says why a question cannot be brought back yet, in place of its button", async () => {
  const wait = "Bring back works once its agent is done";
  const [row] = FULL.decided;
  await using _screen = await setup(DESKTOP, {
    ...FULL,
    decided: [{ ...row!, message: null, press: null, wait }],
  });
  await expect.element(page.getByText(wait)).toBeVisible();
  await expect.element(page.getByRole("button", { name: /^Bring back/ })).not.toBeInTheDocument();
});

it("names one left out as one: a reply, a question", async () => {
  await using _screen = await setup(DESKTOP, {
    ...FULL,
    replies: FULL.replies.slice(0, 4),
    notYours: [{ count: 1, words: "in a settled thread" }],
  });
  await expect.element(page.getByText("and 1 more reply", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "1 other open question is not yours" }).click();
  await expect.element(page.getByText("That is 1 in a settled thread.")).toBeVisible();
});

it("gives merged work the rows no reply needs, and one line to the questions that are not yours", async () => {
  await using _screen = await setup(DESKTOP, { ...FULL, replies: [] });
  await expect.element(page.getByText("and 8 more merged")).toBeVisible();

  const others = page.getByRole("button", { name: "77 other open questions are not yours" });
  await expect.element(page.getByText(/from helpers that ended/)).not.toBeInTheDocument();
  await others.click();
  await expect.element(page.getByText(/^They are 11 from helpers that ended/)).toBeVisible();
  // The panel was full, so it moves to show them whole.
  const reasons = page.getByText(/^They are 11/).element();
  const panel = reasons.closest("section")!;
  expect(reasons.getBoundingClientRect().bottom).toBeLessThan(panel.getBoundingClientRect().bottom);
});

it("answers with one press, moves on to the next row, and says what is sent until its Undo passes", async () => {
  using held = holding();
  const press = vi.fn(held.press);
  await using _screen = await setup(DESKTOP, FULL, press);
  await page.getByRole("button", { name: "Fable only" }).first().click();
  expect(press.mock.calls).toEqual([[says(FULL.needs[0]!, "Fable only", "Q7: Fable only")]]);

  await expect.element(page.getByText("Sending: Fable only")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Undo" })).toBeVisible();
  // Two of the three rows shown still offer their answers, and the next one has the focus.
  expect(page.getByRole("button", { name: "Fable only" }).elements()).toHaveLength(2);
  const next = page.getByRole("button", { name: "You enable Codex" }).first().element();
  expect(document.activeElement).toBe(next);
});

it("gives a question that cannot be undone no answer button, only the way to read it", async () => {
  const needs = FULL.needs.slice(0, 1).map((need) => ({ ...need, oneWay: true }));
  await using _screen = await setup(DESKTOP, { ...FULL, needs });
  await expect.element(page.getByText(/^Cannot be undone, so read it first/)).toBeVisible();
  await expect.element(page.getByRole("link", { name: /^Read it: need thread 0/ })).toBeVisible();
  expect(page.getByRole("button", { name: "Fable only" }).elements()).toEqual([]);
});

it("marks the agent's pick, and no answer of a question that comes with none", async () => {
  const [picked, plain] = FULL.needs;
  const needs = [picked!, { ...plain!, picked: false }];
  await using _screen = await setup(DESKTOP, { ...FULL, needs });
  const strong = () =>
    page
      .getByRole("button", { name: /^(You enable Codex|Fable only)$/ })
      .elements()
      .map((button) => button.classList.contains("bg-primary"));
  await expect.element(page.getByRole("button", { name: "Fable only" }).first()).toBeVisible();
  expect(strong()).toEqual([true, false, false, false]);
});

it("shows Wrong's whole message, and sends it only from there", async () => {
  const press = vi.fn();
  await using _screen = await setup(DESKTOP, FULL, press);
  await page
    .getByRole("button", { name: /^Wrong/ })
    .first()
    .click();
  await expect.element(page.getByText("Veto: Kept it. Stop.")).toBeVisible();
  expect(press).not.toHaveBeenCalled();

  await expect.element(page.getByRole("button", { name: "Send" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(press).toHaveBeenCalledTimes(1);
  await expect.element(page.getByText("Veto: Kept it. Stop.")).not.toBeInTheDocument();
});
