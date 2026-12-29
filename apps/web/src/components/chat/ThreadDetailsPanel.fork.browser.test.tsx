// Fork (Prompt cache row): the fork's cases of ThreadDetailsPanel.browser.test.tsx.
import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ComponentProps } from "react";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { act, fakeTimers, render } from "../../../test/render";
import { takeUses } from "~/forkUse";
import { __setClientSettingsForTests } from "../../hooks/useSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { PopoverCreateHandle } from "../ui/popover";
import { ChatCanvasContext } from "./ChatCanvasContext";
import { resolveChatCanvasLayout } from "./chatCanvasLayout";
import { ThreadDetailsPanel } from "./ThreadDetailsPanel";
import { ThreadDetailsContext } from "./ThreadDetailsUsage";

const threadRef: ScopedThreadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
};
const container = { width: 1200, height: 800 };
const placement = { x: 908, y: 0, right: 12, width: 280, height: 400 } as const;

/** A started thread with no working folder, so the panel asks no server for git. */
function Panel({
  anchor,
  handle,
  usage,
}: Pick<ComponentProps<typeof ThreadDetailsPanel>, "anchor" | "handle" | "usage">) {
  const noop = () => {};
  const scriptResult = async () => ({ ok: true }) as never;
  return (
    <RegistryContext value={appAtomRegistry}>
      <ChatCanvasContext
        value={{
          container,
          lane: { padding: 48, minChatWidth: 640 },
          layout: resolveChatCanvasLayout({ container, preview: null }),
          previewKey: null,
          measureDetailsCard: noop,
          detailsCardTopInset: 0,
          preferredDetailsCard: placement,
          detailsCardPlacement: placement,
        }}
      >
        <ThreadDetailsPanel
          anchor={anchor}
          handle={handle}
          environmentId={threadRef.environmentId}
          threadId={threadRef.threadId}
          projectId={ProjectId.make("project")}
          composerDraftTarget={threadRef}
          worktreePath={null}
          isServerThread
          activeProjectName="plain"
          activeProjectScripts={undefined}
          preferredScriptId={null}
          keybindings={[]}
          availableEditors={[]}
          showOpenInPicker={false}
          openInShortcutEnabled={false}
          gitCwd={null}
          workspaceMutationId={null}
          isGitRepo={false}
          offersWorkspaceModes={false}
          envLocked
          availableEnvironments={[]}
          onEnvModeChange={noop}
          envMode="local"
          startFromOrigin={false}
          onStartFromOriginChange={noop}
          onComposerFocusRequest={noop}
          onRunProjectScript={noop}
          onAddProjectScript={scriptResult}
          onUpdateProjectScript={scriptResult}
          onDeleteProjectScript={scriptResult}
          usage={usage}
          taskList={null}
        />
      </ChatCanvasContext>
    </RegistryContext>
  );
}

const contextUsage = {
  usedTokens: 120_000,
  maxTokens: 200_000,
  usedPercentage: 60,
  autoCompactThreshold: null,
  inputTokens: null,
  cachedInputTokens: null,
  outputTokens: null,
} as never;
// UsageRow names its row in aria-label: the label, value and tooltip details.
const rowName = (label: string) =>
  document.querySelector(`[aria-label^="${label}:"]`)?.getAttribute("aria-label") ?? null;

// A fixed epoch on a whole minute, the minute tick's own resolution.
const cacheNow = Date.parse("2026-12-24T10:00:00.000Z");

it("shows a Cache row under Context that counts down, and none without a cache lifetime", async () => {
  using _clock = fakeTimers();
  vi.setSystemTime(cacheNow);
  const cache = { expiresAtMs: cacheNow + 42.5 * 60_000, ttlMs: 3_600_000, coldBecause: null };
  await using screen = await render(<ThreadDetailsContext usage={contextUsage} cache={cache} />);
  expect(rowName("Cache")).toBe("Cache: 42m. Your next message reuses the cached thread");
  // Fork (use counter): the row on screen is no use; the owner's look at its tooltip is one.
  expect(takeUses()).toEqual([]);
  await userEvent.hover(screen.getByLabelText(/^Cache: /));
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  await expect.element(page.getByText("Cache: warm for 42m")).toBeVisible();
  expect(takeUses()).toEqual([{ feature: "cache-tooltip", count: 1 }]);
  await screen.rerender(<ThreadDetailsContext usage={contextUsage} cache={null} />);
  expect(rowName("Context")).toMatch(/^Context:/);
  expect(rowName("Cache")).toBeNull();
});

it.each([
  {
    coldBecause: null,
    expiresIn: -1,
    says: "Your next message re-reads the whole thread, so it is slower and uses more of your limit",
  },
  {
    coldBecause: "selection",
    expiresIn: 60_000,
    says: "The selected model, speed or provider starts a cache of its own. Your next message re-reads the whole thread, so it is slower and uses more of your limit",
  },
  {
    coldBecause: "fresh",
    expiresIn: 60_000,
    says: "Your next message starts a new session, which has no cache yet",
  },
  {
    coldBecause: "handoff",
    expiresIn: 60_000,
    says: "Your next message hands the thread to a new session, which reads it in full with no cache",
  },
  {
    coldBecause: "compacted",
    expiresIn: 60_000,
    says: "The shortened thread has not been sent yet, so your next message reads it in full",
  },
] as const)(
  "a cold cache ($coldBecause) says what the next message costs",
  async ({ coldBecause, expiresIn, says }) => {
    using _clock = fakeTimers();
    vi.setSystemTime(cacheNow);
    await using _screen = await render(
      <ThreadDetailsContext
        usage={contextUsage}
        cache={{ expiresAtMs: cacheNow + expiresIn, ttlMs: 3_600_000, coldBecause }}
      />,
    );
    expect(rowName("Cache")).toBe(`Cache: Cold. ${says}`);
  },
);

it("turns the Cache row Cold at expiry without its parent rendering again", async () => {
  using _clock = fakeTimers();
  vi.setSystemTime(cacheNow);
  const parentRendered = vi.fn();
  const cache = { expiresAtMs: cacheNow + 10_000, ttlMs: 3_600_000, coldBecause: null };
  function Parent() {
    parentRendered();
    return <ThreadDetailsContext usage={contextUsage} cache={cache} />;
  }
  await using _screen = await render(<Parent />);
  expect(rowName("Cache")).toMatch(/^Cache: 1m/);
  const renders = parentRendered.mock.calls.length;
  await act(() => vi.advanceTimersByTime(10_000));
  expect(rowName("Cache")).toMatch(/^Cache: Cold/);
  expect(parentRendered).toHaveBeenCalledTimes(renders);
});

// UsageRow draws the fill as `max(<fill>%, 6px)`.
const cacheBarWidth = () =>
  document.querySelector<HTMLElement>('[aria-label^="Cache:"] span.absolute.rounded-full')?.style
    .width ?? null;

it("the details panel passes the cache through to a row under Context; a lifetime past the bar's scale fills it", async () => {
  using _clock = fakeTimers();
  vi.setSystemTime(cacheNow);
  const anchor = document.createElement("button");
  document.body.append(anchor);
  onTestFinished(() => anchor.remove());
  const handle = PopoverCreateHandle();
  // The Context block is off by default.
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, threadDetailsUsageEnabled: true });
  onTestFinished(() => __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS));
  const usage = (expiresIn: number) => ({
    providerInstanceId: null,
    model: null,
    sources: {} as never,
    contextWindow: contextUsage,
    cache: { expiresAtMs: cacheNow + expiresIn, ttlMs: 3_600_000, coldBecause: null },
  });
  await using screen = await render(
    <Panel anchor={{ current: anchor }} handle={handle} usage={usage(30 * 60_000)} />,
  );
  await expect.poll(() => rowName("Cache")).toMatch(/^Cache: 30m/);
  expect(cacheBarWidth()).toBe("max(50%, 6px)");
  await screen.rerender(
    <Panel anchor={{ current: anchor }} handle={handle} usage={usage(2 * 3_600_000)} />,
  );
  await expect.poll(() => cacheBarWidth()).toBe("max(100%, 6px)");
});
