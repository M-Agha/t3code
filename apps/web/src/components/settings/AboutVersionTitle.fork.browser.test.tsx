// Fork (FORK.md, "The official app"): the version stays in one piece, and breaks only after a dot.
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { LONG_VERSION } from "../../../test/longVersion";
import { render } from "../../../test/render";
import { releaseOf } from "../../forkAppUpdates";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { AboutVersionTitle } from "./AboutVersionTitle";
import { VersionText } from "./forkVersion";
import { RunningAppNote } from "./RunningAppNote";
import { VersionTitle } from "./VersionTitle";

const version = "0.1.19-fork.20261230.7032.20261231020206";

const lines = (element: Element) => {
  const words = document.createRange();
  const found = new Map<number, string>();
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (let at = 0; at < node.textContent!.length; at++) {
      words.setStart(node, at);
      words.setEnd(node, at + 1);
      const top = Math.round(words.getBoundingClientRect().top);
      found.set(top, (found.get(top) ?? "") + node.textContent![at]);
    }
  }
  return [...found.values()];
};

it.for([
  { version, width: 600, count: 1 },
  { version, width: 170, count: 2 },
  { version, width: 120, count: 3 },
  // Here a line would end at the hyphen.
  { version: "0.1.19-nightly.20261230.7032", width: 80, count: 4 },
])(
  "at $width px $version stands on $count line(s), each ending at a dot",
  async ({ version, width, count }) => {
    await using screen = await render(
      <p style={{ width, font: "12px/16px monospace" }}>
        <VersionText version={version} />
      </p>,
    );
    const shown = lines(screen.container.querySelector("p")!);
    expect(shown.join("")).toBe(version);
    expect(shown).toHaveLength(count);
    for (const line of shown.slice(0, -1)) expect(line).toMatch(/\.$/);
  },
);

it("goes to the next line whole when it fits there and not beside the words before it", async () => {
  await using screen = await render(
    <p style={{ width: 300, font: "12px/16px monospace" }}>
      Words before it <VersionText version={version} />
    </p>,
  );
  expect(lines(screen.container.querySelector("p")!)).toEqual(["Words before it ", version]);
});

it("breaks the screens' version beside the app's name after a dot too", async () => {
  await using screen = await render(
    <p style={{ width: 170 }}>
      <RunningAppNote appName="Tundra" appVersion="0.1.18" screensVersion={version} />
    </p>,
  );
  // The space before the version collapses at the line's end, and counts as a line of its own.
  const shown = lines(screen.container.querySelector("p")!).filter((line) => line.trim() !== "");
  expect(shown).toEqual(["Tundra, screens", "0.1.19-fork.20261230.7032.", "20261231020206"]);
});

it("the version links to the Nightly it stands on, not to a release of ours, which there is none of", async () => {
  await using screen = await render(<VersionTitle upstream={<AboutVersionTitle />} />);
  expect(screen.container.querySelector("a")!.href).toBe(
    "https://github.com/pingdotgg/t3code/releases/tag/v0.1.19-nightly.20261227.6872",
  );
});

it.for([
  ["0.1.19-fork.20261231.7085.20261231210000", "0.1.19-nightly.20261231.7085"],
  ["0.1.19-nightly.20261231.7085", "0.1.19-nightly.20261231.7085"],
  ["0.1.19", "0.1.19"],
  // No release has these names.
  ["0.1.19-fork.1", null],
  ["0.1.19-pr.70119.3", null],
  ["0.0.0", null],
] as const)("%s stands on the release %s", ([version, release]) => {
  expect(releaseOf(version)).toBe(release);
});

const showsTooltip = async (
  half: ReturnType<typeof page.getByRole>,
  label: string,
  tabs: number,
) => {
  const tooltip = page.getByText(label, { exact: true });
  for (let tab = 0; tab < tabs; tab++) await userEvent.tab();
  await expect.element(half).toHaveFocus();
  await expect.element(tooltip).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(tooltip).not.toBeInTheDocument();
  await half.hover();
  await expect.element(tooltip).toBeVisible();
};

it("the title's link says where it goes in a tooltip, by keyboard and by mouse", async () => {
  await using screen = await render(
    <SharedTooltipProvider>
      <VersionTitle upstream={<AboutVersionTitle />} />
    </SharedTooltipProvider>,
  );
  await showsTooltip(screen.getByRole("link"), "View release on GitHub", 1);
});

it("the title's button keeps what upstream hangs on it: its tooltip, by keyboard and by mouse", async () => {
  await using screen = await render(
    <SharedTooltipProvider>
      <VersionTitle upstream={<AboutVersionTitle />} />
    </SharedTooltipProvider>,
  );
  await showsTooltip(screen.getByRole("button", { name: /^Copy version / }), "Copy version", 2);
});

it("in a browser the title names no app, and its button lets the text wrap, which Safari asks for and Chromium does not", async () => {
  await using screen = await render(<VersionTitle upstream={<AboutVersionTitle />} />);
  expect(screen.container.textContent).toBe(`Version${LONG_VERSION}`);
  // The title's "button" is the version's link, an InlineButton drawn as one.
  const link = screen.container.querySelector("a")!;
  expect(getComputedStyle(link).whiteSpace).toBe("normal");
});
