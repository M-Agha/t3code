import { createBrowserHistory, createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";

import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { render } from "./render";

type AppRouter = ReturnType<typeof getRouter>;

/**
 * Boots the whole app at `path`, with onboarding done. Install the fake environment first.
 * `beforeRender` gets the loaded router, for a test that watches where the first render goes.
 * `history: "browser"` runs it on the page's real history (popstate, blockers on Back); the page's
 * own address comes back when the app is disposed. Do not go Back past the app's first entry.
 */
export async function openApp(
  path: string,
  beforeRender?: (router: AppRouter) => void,
  options: { readonly history?: "memory" | "browser" } = {},
) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const pageAddress = { href: window.location.href, state: window.history.state };
  if (options.history === "browser") window.history.replaceState(null, "", path);
  const history =
    options.history === "browser"
      ? createBrowserHistory()
      : createMemoryHistory({ initialEntries: [path] });
  const router = getRouter(history);
  await router.load();
  beforeRender?.(router);
  // AppRoot brings its own router.
  const screen = await render(<AppRoot router={router} />, { router: false });
  return {
    ...screen,
    router,
    [Symbol.asyncDispose]: async () => {
      await screen[Symbol.asyncDispose]();
      if (options.history !== "browser") return;
      // A closed sheet pops its step a turn after it unmounts; on the page's own history that would
      // step the test page itself back. The app is gone, so its history moves nothing any more.
      history.back = () => {};
      history.forward = () => {};
      history.go = () => {};
      history.destroy();
      window.history.replaceState(pageAddress.state, "", pageAddress.href);
    },
  };
}
