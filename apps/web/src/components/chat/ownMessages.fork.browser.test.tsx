// Fork (Own messages): FORK.md, "Own messages".
import { type LegendListRef } from "@legendapp/list/react";
import {
  EnvironmentId,
  GuestMessageId,
  MessageId,
  ScheduledTaskId,
} from "@t3tools/contracts/baseSchemas";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import { pastedSecretReference } from "@t3tools/client-runtime/secret-request";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import { createRef, type ComponentProps, type Ref } from "react";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import "~/index.css";
import { applyThemePalette, type ThemePreference } from "~/themePalette";
import { act, render } from "../../../test/render";
import { emulateDevice, PHONE } from "../../../test/touchDevice";
import { MessagesTimeline } from "./MessagesTimeline";
import { TimelineMinimap } from "./TimelineMinimap";

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const AT = "2026-03-17T19:12:28.000Z";

type Entry = ComponentProps<typeof MessagesTimeline>["timelineEntries"][number];
type Message = Extract<Entry, { kind: "message" }>["message"];

const message = (id: string, text: string, fields: Partial<Message> = {}): Entry => ({
  id: `entry-${id}`,
  kind: "message",
  createdAt: AT,
  message: {
    id: MessageId.make(id),
    role: "user",
    text,
    runId: null,
    createdAt: AT,
    updatedAt: AT,
    streaming: false,
    createdBy: "user",
    creationSource: "web",
    ...fields,
  },
});
type RailHandle =
  ComponentProps<typeof TimelineMinimap>["ref"] extends Ref<infer Handle> ? Handle : never;
const AGENT = { createdBy: "agent", creationSource: "mcp" } as const;
const COMMENT = {
  version: 1,
  kind: "review-comment",
  contextId: ComposerContextId.make("review-comment_made"),
  label: "export.diff:L5 to L6",
  sectionId: "file:export.diff",
  sectionTitle: "File comment",
  filePath: "export.diff",
  startIndex: 4,
  endIndex: 5,
  rangeLabel: "L5 to L6",
  text: "Is this still needed?",
  diff: "-const limit = 1;\n+const limit = 3;",
  fenceLanguage: "diff",
} as const;
const OWN = [
  "See [the plan](https://example.com/plan), [export.ts](src/export.ts) and `limit`. " +
    `${formatComposerContextReference(COMMENT)} ${pastedSecretReference("MADE_UP", `/made/secrets/files/${"0".repeat(32)}`)}`,
  "> They are hard to hit",
  "```text\nconst size = 44;\n```",
].join("\n\n");

const SEAM = { seamItemId: "made", ordinal: 1 };

const renderTimeline = async (
  timelineEntries: Entry[],
  historyControls?: ComponentProps<typeof MessagesTimeline>["historyControls"],
) => {
  const container = document.createElement("div");
  container.style.cssText = "height: 1200px; width: 1100px; display: flex; flex-direction: column;";
  const screen = await render(
    <MessagesTimeline
      isWorking={false}
      listRef={createRef<LegendListRef | null>()}
      latestRun={null}
      turnDiffSummaries={[]}
      runs={[]}
      routeThreadKey={`environment-local:${timelineEntries[0]!.id}`}
      onOpenThread={() => {}}
      onForkFromRun={async () => {}}
      supportsConversationRollback={false}
      onRevertToTurnCount={() => {}}
      isRevertingCheckpoint={false}
      onImageExpand={() => {}}
      activeThreadEnvironmentId={ENVIRONMENT_ID}
      markdownCwd={undefined}
      resolvedTheme="light"
      timestampFormat="locale"
      workspaceRoot={undefined}
      anchorMessageId={null}
      onAnchorReady={() => {}}
      onAnchorSizeChanged={() => {}}
      contentInsetEndAdjustment={0}
      emptyPlaceholderInset={0}
      liveFollowEnabled
      onIsAtEndChange={() => {}}
      timelineEntries={timelineEntries}
      {...(historyControls && { historyControls })}
    />,
    { container },
  );
  const bubbleOf = (text: string) => {
    const found = [...container.querySelectorAll<HTMLElement>("[data-user-message-bubble]")].find(
      (bubble) => bubble.textContent?.includes(text),
    );
    if (!found) throw new Error(`No bubble with "${text}"`);
    return found;
  };
  await vi.waitFor(() => bubbleOf(timelineEntries.length > 1 ? "Another" : "plan"));
  return Object.assign(screen, { container, bubbleOf });
};

const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
/** Red, green, blue and alpha, whatever way the browser writes the colour. */
const rgba = (colour: string) => {
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = colour;
  pixel.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = pixel.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255] as const;
};
const over = (top: ReturnType<typeof rgba>, under: ReadonlyArray<number>) =>
  [0, 1, 2].map((at) => top[at]! * top[3] + under[at]! * (1 - top[3]));
const groundOf = (element: Element | null): ReadonlyArray<number> =>
  element === null
    ? [255, 255, 255]
    : over(rgba(getComputedStyle(element).backgroundColor), groundOf(element.parentElement));
const luminance = (colour: ReadonlyArray<number>) =>
  colour
    .map((value) => value / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, at) => sum + value * [0.2126, 0.7152, 0.0722][at]!, 0);
const contrastOf = (element: Element) => {
  const ground = groundOf(element);
  const [light = 0, dark = 0] = [
    luminance(over(rgba(getComputedStyle(element).color), ground)),
    luminance(ground),
  ].toSorted((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
};
/** Ends every transition on the page, so that a colour or a length is read as it stays. */
const settle = () => {
  for (const animation of document.getAnimations()) animation.finish();
};
/** What a variable paints where `element` stands. */
const paint = (token: string, element: Element) => {
  const probe = element.appendChild(document.createElement("i"));
  probe.style.background = `var(${token})`;
  const { backgroundColor } = getComputedStyle(probe);
  probe.remove();
  return backgroundColor;
};

/** The colour of the one-pixel ring inside `element`'s edge. */
const ringOf = (element: Element) => {
  const { boxShadow } = getComputedStyle(element);
  const colour = /([a-z]+\([^()]*\)) 0px 0px 0px 1px inset/.exec(boxShadow)?.[1];
  if (!colour) throw new Error(`No ring in "${boxShadow}"`);
  return rgba(colour);
};

const THEMES: ReadonlyArray<ThemePreference> = [
  "system",
  "t3-chat",
  "grove",
  "ocean",
  "ember",
  "iris",
];
it("the owner's bubble is the accent in the message surface, and all on it is read in every theme", async () => {
  onTestFinished(() => {
    applyThemePalette("system");
    document.documentElement.classList.remove("dark");
    document.documentElement.style.removeProperty("--context-chip-message");
  });
  await using screen = await renderTimeline([
    message("own", OWN, {
      context: { version: 1, records: [COMMENT] },
      attachments: [
        { type: "file", id: "notes", name: "notes.zip", mimeType: "application/zip", sizeBytes: 2 },
      ],
    }),
  ]);
  const bubble = screen.bubbleOf("plan");
  const surfaces = [...screen.container.querySelectorAll<HTMLElement>(".bg-message")];
  expect(surfaces.map((one) => one.textContent?.includes("notes.zip"))).toEqual([true, false]);
  const inks = () => {
    const found = new Set<Element>();
    for (const surface of surfaces) {
      const words = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT);
      while (words.nextNode()) {
        const { parentElement, textContent } = words.currentNode;
        if (textContent?.trim() && parentElement) found.add(parentElement);
      }
    }
    // The bar over a code block is the same on every code block of the app.
    return [...found].filter((one) => !one.closest(".sr-only, .chat-markdown-codeblock-header"));
  };
  await vi.waitFor(() => expect(bubble.querySelector(".chat-markdown-codeblock")).not.toBeNull());
  const link = bubble.querySelector('a[href="https://example.com/plan"]')!;
  expect(getComputedStyle(link).textDecorationLine).toBe("underline");
  const chip = bubble.querySelector("[data-slot=context-chip]")!;
  const block = bubble.querySelector(".chat-markdown-codeblock")!;
  for (const theme of THEMES) {
    for (const mode of ["light", "dark"] as const) {
      const where = `${theme}, ${mode}`;
      document.documentElement.classList.toggle("dark", mode === "dark");
      applyThemePalette(theme, mode);
      // A theme whose message surface is dark on a light page, or the reverse, solves one for its chips.
      document.documentElement.style.setProperty("--context-chip-message", "gray");
      settle();
      const ground = rgba(getComputedStyle(bubble).backgroundColor);
      const plain = rgba(paint("--message-surface", document.body));
      const accent = rgba(paint("--primary", document.body));
      for (const at of [0, 1, 2] as const)
        expect(Math.abs(ground[at] - (accent[at] * 0.2 + plain[at] * 0.8)), where).toBeLessThan(2);
      for (const surface of surfaces) {
        const ring = ringOf(surface);
        expect(ring[3], where).toBeCloseTo(0.55, 2);
        for (const at of [0, 1, 2] as const)
          expect(Math.abs(ring[at] - accent[at]), where).toBeLessThan(3);
      }
      expect(getComputedStyle(chip).color, where).toBe(getComputedStyle(bubble).color);
      expect(rgba(getComputedStyle(block).backgroundColor), where).toEqual(
        rgba(paint("--code-background", document.body)),
      );
      expect(inks().length, where).toBeGreaterThan(5);
      for (const element of inks())
        expect(contrastOf(element), `"${element.textContent}" in ${where}`).toBeGreaterThanOrEqual(
          4.5,
        );
    }
  }
});

it("a code block in the owner's bubble and the actions beside it keep the page's muted colour", async () => {
  const root = document.documentElement.style;
  onTestFinished(() => {
    root.removeProperty("--message-surface");
    root.removeProperty("--message-foreground");
  });
  // A theme may set a dark message surface on a light page.
  root.setProperty("--message-surface", "black");
  root.setProperty("--message-foreground", "white");
  await using screen = await renderTimeline([
    message("own", OWN, { context: { version: 1, records: [COMMENT] } }),
    message("last", "Another of the owner's"),
  ]);
  const bubble = screen.bubbleOf("plan");
  await vi.waitFor(() => expect(bubble.querySelector(".chat-markdown-codeblock")).not.toBeNull());
  const muted = rgba(paint("--contrast-muted-foreground", document.body));
  expect(rgba(paint("--contrast-muted-foreground", bubble))).not.toEqual(muted);
  for (const part of [
    ".end-full p",
    ".end-full svg",
    ".chat-markdown-codeblock-header button[aria-label^=Copy] svg",
  ]) {
    const found = [...bubble.querySelectorAll(part)];
    expect(found, part).not.toHaveLength(0);
    for (const one of found) expect(rgba(getComputedStyle(one).color), part).toEqual(muted);
  }
});

it.each([
  ["glides in a thread that is all loaded", undefined, "smooth"],
  ["is at once while older pages may arrive above", { hasMoreHistory: true }, "instant"],
  ["is at once while a gap may fill", { hasMoreHistory: false, gaps: [SEAM] }, "instant"],
] as const)("a jump from the rail %s", async (_, history, behavior) => {
  await using screen = await renderTimeline(
    Array.from({ length: 40 }, (_, index) => message(`m${index}`, `Another ${index}`)),
    history && { loading: false, error: null, onLoadEarlier: () => {}, ...history },
  );
  using scrollTo = vi.spyOn(Element.prototype, "scrollTo");
  const rail = screen.container.querySelector<HTMLElement>(
    'button[aria-label^="Jump to message"]',
  )!;
  const { top } = rail.getBoundingClientRect();
  await act(() =>
    rail.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1, clientY: top })),
  );
  const asked = scrollTo.mock.calls.map(([to]: ReadonlyArray<unknown>) =>
    to instanceof Object && "behavior" in to ? to.behavior : undefined,
  );
  expect(asked[0]).toBe(behavior);
});

it("another agent's message is a grey line that one tap opens to its bubble; the rest stay as they were", async () => {
  await using screen = await renderTimeline([
    message("first", "First of the owner's"),
    message("agent", "Tests are green\n\nAll of them.", AGENT),
    message("t3code", "Resumed after a restart", { createdBy: "agent", creationSource: "server" }),
    message("step", "Step two of the workflow", { createdBy: "system", creationSource: "server" }),
    message("task", "Triage the inbox", { scheduledTaskId: ScheduledTaskId.make("daily") }),
    message("guest", "Robin: hello", {
      context: {
        version: 1,
        records: [],
        guest: {
          guestMessageId: GuestMessageId.make("guest"),
          name: "Robin",
          text: "Hello from a guest",
        },
      },
    }),
    message("last", "Another of the owner's"),
  ]);
  const surface = (text: string) => getComputedStyle(screen.bubbleOf(text)).backgroundColor;
  const plain = paint("--message-surface", document.body);
  for (const text of ["Resumed", "Step two", "Triage"]) expect(surface(text), text).toBe(plain);
  expect(surface("Hello from a guest")).toBe(paint("--guest-surface", document.body));
  expect(surface("Another of")).toBe(surface("First of"));
  expect(surface("Another of")).not.toBe(plain);

  const line = screen.bubbleOf("Tests are green");
  const muted = paint("--contrast-muted-foreground", document.body);
  expect(rgba(getComputedStyle(line).backgroundColor)[3]).toBe(0);
  const toggle = line.querySelector<HTMLElement>("button[aria-expanded]")!;
  expect(rgba(getComputedStyle(toggle).color)).toEqual(rgba(muted));
  await act(async () => toggle.click());
  expect(line.textContent).toContain("All of them.");
  expect(getComputedStyle(line).backgroundColor).toBe(plain);

  const lines = [...screen.container.querySelectorAll<HTMLElement>("[data-minimap-strip]")];
  const accent = paint("--primary", document.body);
  expect(lines.map((one) => getComputedStyle(one).backgroundColor === accent)).toEqual([
    true,
    false,
    false,
    false,
    false,
    false,
    true,
  ]);
});

it("another agent's line is low for a mouse, and for a finger as tall as the bubble it was", async () => {
  await using screen = await renderTimeline([
    message("agent", "Tests are green\n\nAll of them.", AGENT),
    message("task", "Triage the inbox\n\nAll of it.", {
      scheduledTaskId: ScheduledTaskId.make("daily"),
    }),
    message("last", "Another of the owner's"),
  ]);
  const heightOf = (text: string) =>
    screen.bubbleOf(text).querySelector("button[aria-expanded]")!.getBoundingClientRect().height;
  // A bubble of the same make that stayed one, folded too. The line's letters are a little smaller.
  // A runner without a mouse reports no fine pointer.
  expect(heightOf("Tests are") < 24).toBe(matchMedia("(pointer: fine)").matches);
  expect(heightOf("Triage")).toBeGreaterThan(32);
  await using _finger = await emulateDevice(PHONE);
  expect(heightOf("Tests are")).toBeGreaterThan(heightOf("Triage") - 2);
});

it("the lines of the owner's messages are longer, move only as the others do, and take the pointer and the arrows", async () => {
  const onSelect = vi.fn();
  // More messages than the rail has lines, so neighbours share one.
  const items = Array.from({ length: 400 }, (_, index) => ({
    id: `row-${index}`,
    rowIndex: index,
    userText: `Prompt ${index}`,
    assistantText: null,
    isOwn: index === 103 || index === 297,
  }));
  const ref = createRef<RailHandle>();
  await using _screen = await render(
    <div style={{ position: "relative", height: "440px", width: "400px" }}>
      <TimelineMinimap
        ref={ref}
        environmentId={ENVIRONMENT_ID}
        hasPersistentGutter
        hitStrip={{ left: 0, width: 24 }}
        items={items}
        stripMap={new Map()}
        onMarksRegroup={() => {}}
        scrollNode={document.body}
        onSelect={onSelect}
      />
    </div>,
    // The rail alone, without routes.
    { router: false },
  );
  const lines = () => [...document.querySelectorAll<HTMLElement>("[data-minimap-strip]")];
  const ownLines = () =>
    lines().filter(
      (one) => getComputedStyle(one).backgroundColor === paint("--primary", document.body),
    );
  await vi.waitFor(() => expect(lines().length).toBeLessThan(items.length / 2));
  expect(ownLines()).toHaveLength(2);
  const [own, grey] = [ownLines()[0]!, lines()[0]!];
  // The rail's first measure regroups the lines: end what that set in motion.
  settle();
  const widthOf = (line: HTMLElement) => Math.round(line.getBoundingClientRect().width);
  expect([widthOf(own), widthOf(grey)]).toEqual([14, 8]);
  // What marks a line as in view lies over it, and the accent still shows through.
  own.dataset.inView = "true";
  settle();
  expect(getComputedStyle(own, "::after").opacity).toBe("1");
  const [, , , cover] = rgba(getComputedStyle(own, "::after").backgroundColor);
  expect(cover).toBeCloseTo(0.35, 2);
  own.dataset.inView = "false";
  for (const pseudo of [undefined, "::after"] as const)
    expect(getComputedStyle(own, pseudo).transitionProperty).toBe(
      getComputedStyle(grey, pseudo).transitionProperty,
    );

  const rail = document.querySelector<HTMLElement>('button[aria-label^="Jump to message"]')!;
  const at = (index: number) => {
    const { top, height } = rail.getBoundingClientRect();
    return { bubbles: true, detail: 1, clientY: top + (height * index) / (items.length - 1) };
  };
  // Under the pointer, and one line away from it, a line of the owner's is as long as any other.
  const lengthsAt = async (line: number) => {
    const message = (line * (items.length - 1)) / (lines().length - 1);
    await act(() => rail.dispatchEvent(new MouseEvent("mousemove", at(message))));
    settle();
    return [lines()[line]!, lines()[line + 1]!].map(widthOf);
  };
  const ownAt = lines().indexOf(own);
  const grown = await lengthsAt(2);
  expect(grown).toEqual([24, 16]);
  expect(await lengthsAt(ownAt)).toEqual(grown);
  expect(await lengthsAt(ownAt - 1)).toEqual(grown);
  await lengthsAt(ownAt - 2);
  expect(widthOf(own), "two lines away").toBe(14);

  // Message 102 shares its line with the owner's 103.
  await act(() => rail.dispatchEvent(new MouseEvent("mousemove", at(102))));
  expect(rail.getAttribute("aria-label")).toBe("Jump to message: Prompt 103");
  await act(() => rail.dispatchEvent(new MouseEvent("click", at(102))));
  expect(onSelect).toHaveBeenLastCalledWith(items[103]);
  await act(() => rail.dispatchEvent(new MouseEvent("click", at(0))));
  expect(onSelect).toHaveBeenLastCalledWith(items[0]);

  const arrow = (name: string) =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
  await act(() => ref.current!.setCurrentIndex(200));
  await act(() => arrow("Previous turn").click());
  expect(onSelect).toHaveBeenLastCalledWith(items[103]);
  await act(() => arrow("Next turn").click());
  expect(onSelect).toHaveBeenLastCalledWith(items[297]);
  await act(() => ref.current!.step("previous"));
  expect(onSelect).toHaveBeenLastCalledWith(items[103]);
  await act(() => ref.current!.setCurrentIndex(103));
  await act(() => arrow("Previous turn").click());
  expect(onSelect).toHaveBeenLastCalledWith(items[0]);
  await act(() => ref.current!.setCurrentIndex(0));
  expect(arrow("Previous turn").disabled).toBe(true);
  expect(ref.current!.step("previous")).toBe(false);
  // Scrolled into the answer to one of theirs.
  await act(() => ref.current!.setCurrentIndex(297.5));
  await act(() => rail.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })));
  await act(() => rail.focus());
  expect(rail.getAttribute("aria-label")).toBe("Jump to message: Prompt 297");
  await act(() => arrow("Previous turn").click());
  expect(onSelect).toHaveBeenLastCalledWith(items[297]);
  // One that has only come into view is the current message too.
  await act(() => rail.blur());
  await act(() => ref.current!.setCurrentIndex(102.75));
  await act(() => rail.focus());
  expect(rail.getAttribute("aria-label")).toBe("Jump to message: Prompt 103");
});

it.each([
  ["at", 0],
  ["above", -0.5],
])(
  "the up arrow keeps the focus and its place as the last page arrives, %s the first loaded",
  async (_, index) => {
    const onSelect = vi.fn();
    const ref = createRef<RailHandle>();
    const rail = (first: number) => (
      <div style={{ position: "relative", height: "440px", width: "400px" }}>
        <TimelineMinimap
          ref={ref}
          environmentId={ENVIRONMENT_ID}
          hasPersistentGutter
          hitStrip={{ left: 0, width: 24 }}
          items={Array.from({ length: 20 - first }, (_, at) => ({
            id: `row-${first + at}`,
            rowIndex: at,
            userText: `Prompt ${first + at}`,
            assistantText: null,
            isOwn: first + at === 4 || first + at === 15,
            hasOlder: first > 0,
          }))}
          stripMap={new Map()}
          onMarksRegroup={() => {}}
          scrollNode={document.body}
          onSelect={onSelect}
        />
      </div>
    );
    await using screen = await render(rail(10), { router: false });
    await act(() => ref.current!.setCurrentIndex(index));
    const up = document.querySelector<HTMLButtonElement>('button[aria-label="Previous turn"]')!;
    await act(() => up.focus());
    expect(document.activeElement).toBe(up);
    // The timeline has not measured anew yet.
    await screen.rerender(rail(0));
    expect(up.disabled).toBe(false);
    expect(document.activeElement).toBe(up);
    const painted = document.querySelector('[data-minimap-navigation-icon="previous"]')!;
    settle();
    expect(getComputedStyle(painted).opacity).toBe("1");
    await act(() => up.click());
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: "row-4" }));
  },
);
