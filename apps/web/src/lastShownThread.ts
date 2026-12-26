// Fork (Tundra on the phone): an installed web app reopens where it was. FORK.md, "Tundra on the
// phone", "Launch reopens the last thread".
import { ScopedThreadRef } from "@t3tools/contracts/environment";

import { isElectron } from "./env";
import { getLocalStorageItem, setLocalStorageItem } from "./hooks/useLocalStorage";

const LAST_SHOWN_THREAD_KEY = "t3code:last-shown-thread:v1";

/**
 * An installed web app: Android's WebAPK or shortcut, Safari's Home Screen app, or a desktop
 * browser's app window. Never the desktop app, which keeps upstream's start.
 */
const isInstalledWebApp = (): boolean =>
  !isElectron &&
  (window.matchMedia("(display-mode: standalone)").matches ||
    // Safari on iPadOS marks its Home Screen apps this way too.
    Reflect.get(navigator, "standalone") === true);

/**
 * The launch's thread, or the catch-up page (FORK.md, "The catch-up page"), until the page uses it
 * or rules it out; "none" once decided against.
 */
let launch: { readonly thread: ScopedThreadRef } | "catch-up" | "none" | undefined;

/**
 * Decided by the page's first load: only a load that starts at / is a launch. An installed web app
 * reopens its last thread; any other launch shows the catch-up page. Every other start, and every
 * later visit or redirect to /, opens a draft as upstream does.
 */
export const noteFirstLoad = (pathname: string): void => {
  if (launch !== undefined) return;
  if (pathname !== "/") {
    launch = "none";
    return;
  }
  const thread = isInstalledWebApp() ? readLastShownThread() : null;
  launch = thread === null ? "catch-up" : { thread };
};

/** The thread the launch is still to open, until `endLaunch`. */
export const pendingLaunchThread = (): ScopedThreadRef | null =>
  typeof launch === "object" ? launch.thread : null;

/** Whether this launch shows the catch-up page where / would start a draft, until `endLaunch`. */
export const launchesToCatchUp = (): boolean => launch === "catch-up";

export const endLaunch = (): void => {
  launch = "none";
};

/** Each test boots the app as a new page load would. */
export const __resetLaunchThreadForTests = (): void => {
  launch = undefined;
};

export const rememberShownThread = (ref: ScopedThreadRef): void => {
  try {
    setLocalStorageItem(LAST_SHOWN_THREAD_KEY, ref, ScopedThreadRef);
  } catch (error) {
    // Storage full or off: the next launch opens a draft, as it did before.
    console.error("Could not remember the shown thread.", error);
  }
};

const readLastShownThread = (): ScopedThreadRef | null => {
  try {
    return getLocalStorageItem(LAST_SHOWN_THREAD_KEY, ScopedThreadRef);
  } catch (error) {
    console.error("Could not read the last shown thread.", error);
    return null;
  }
};
