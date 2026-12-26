import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { emulateDevice } from "../../../test/touchDevice";
import type { CatchUpModel, CatchUpRow } from "./catchUp.logic";
import { CatchUpView } from "./CatchUpView";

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

/** Every panel with more rows than it shows, each as long as rows get. */
const FULL: CatchUpModel = {
  needs: rows("need", 9).map((row) => ({
    ...row,
    blocks: "merging the slice-1 build and every step that builds on it afterwards",
    options: ["You enable Codex", "Fable only", "Hold the merge"],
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
  decided: rows("choice", 9).map((row, index) => ({ ...row, vetoed: index === 1 })),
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
    />,
    { container },
  );
};

const overflow = (element: Element) => ({
  what: element.textContent?.slice(0, 20),
  down: element.scrollHeight - element.clientHeight,
  across: element.scrollWidth - element.clientWidth,
});

it("holds four full panels on a 1366 x 860 screen beside the sidebar, with nothing cut off", async () => {
  await using _device = await emulateDevice({ width: 1366, height: 860 }, { touch: false });
  // The sidebar takes 256 px at least, the header 52.
  await using screen = await setup({ width: 1110, height: 808 });
  await expect.element(page.getByText("and 6 more waiting")).toBeVisible();

  const parts = [
    screen.container.firstElementChild!,
    ...screen.container.querySelectorAll("section"),
  ];
  expect(parts.map(overflow).filter((one) => one.down > 0 || one.across > 0)).toEqual([]);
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
  await expect.element(page.getByRole("link", { name: /^Open need thread 8/ })).toBeInTheDocument();
});

it("says that one thing needs you, not need you", async () => {
  const size = { width: 1110, height: 808 };
  await using screen = await setup(size, { ...FULL, needs: FULL.needs.slice(0, 1) });
  await expect.element(page.getByRole("region", { name: "1 needs you" })).toBeVisible();
  expect(screen.container.querySelector("[role=status]")!.textContent).toMatch(/^1 needs you, /);
});

it("names one left out as one: a reply, a question", async () => {
  await using _screen = await setup(
    { width: 1110, height: 808 },
    {
      ...FULL,
      replies: FULL.replies.slice(0, 4),
      notYours: [{ count: 1, words: "in a settled thread" }],
    },
  );
  await expect.element(page.getByText("and 1 more reply", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "1 other open question is not yours" }).click();
  await expect.element(page.getByText("That is 1 in a settled thread.")).toBeVisible();
});

it("gives merged work the rows no reply needs, and one line to the questions that are not yours", async () => {
  await using _screen = await setup({ width: 1110, height: 808 }, { ...FULL, replies: [] });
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
