// Fork: openApp.tsx with the page's real history on request, and a page load whose launch is still to
// come (upstream's openApp starts after it: forkAfterLaunch.ts).
import { createBrowserHistory, createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";

import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { render } from "./render";

type AppRouter = ReturnType<typeof getRouter>;

export interface TestHistoryOptions {
  readonly history?: "memory" | "browser";
  /**
   * Browser only: the app starts on an entry a sheet left behind (a reload with a sheet open),
   * with the page's own entry under it.
   */
  readonly onLeftoverSheetEntry?: boolean;
  /** Browser only: the app's first entry is itself a step a sheet left (nothing under it). */
  readonly onFirstEntryLeftover?: boolean;
}

/**
 * The router history for a test. `history: "browser"` is the page's real history (popstate,
 * blockers on Back); disposing hands the page its own address back. Do not go Back past the app's
 * first entry.
 */
export function testHistory(path: string, options: TestHistoryOptions = {}) {
  if (options.history !== "browser") {
    return { history: createMemoryHistory({ initialEntries: [path] }), [Symbol.dispose]: () => {} };
  }
  const pageAddress = { href: window.location.href, state: window.history.state };
  window.history.replaceState(
    options.onFirstEntryLeftover
      ? { __TSR_index: 0, key: "leftover", __TSR_key: "leftover", __t3SheetEntry: "leftover" }
      : null,
    "",
    path,
  );
  if (options.onLeftoverSheetEntry) {
    window.history.pushState(
      { __TSR_index: 1, key: "leftover", __TSR_key: "leftover", __t3SheetEntry: "leftover" },
      "",
      path,
    );
  }
  const history = createBrowserHistory();
  return {
    history,
    [Symbol.dispose]: () => {
      // A closed sheet pops its step a turn after it unmounts; on the page's own history that
      // would step the test page itself back. The app is gone, so its history moves nothing.
      history.back = () => {};
      history.forward = () => {};
      history.go = () => {};
      history.destroy();
      window.history.replaceState(pageAddress.state, "", pageAddress.href);
    },
  };
}

/**
 * Boots the whole app at `path`, with onboarding done. Install the fake environment first.
 * `beforeRender` gets the loaded router, for a test that watches where the first render goes.
 */
export async function openApp(
  path: string,
  beforeRender?: (router: AppRouter) => void,
  options: TestHistoryOptions = {},
) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const history = testHistory(path, options);
  const router = getRouter(history.history);
  await router.load();
  beforeRender?.(router);
  // AppRoot brings its own router.
  const screen = await render(<AppRoot router={router} />, { router: false });
  return {
    ...screen,
    router,
    [Symbol.asyncDispose]: async () => {
      await screen[Symbol.asyncDispose]();
      history[Symbol.dispose]();
    },
  };
}
