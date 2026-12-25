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

let launchTaken = false;

/**
 * The thread an installed app's launch reopens, once per page load: the first call takes it, and
 * every later visit (or redirect) to / gets null and opens a draft, as upstream does.
 */
export const takeLaunchThread = (): ScopedThreadRef | null => {
  if (launchTaken) return null;
  launchTaken = true;
  return isInstalledWebApp() ? readLastShownThread() : null;
};

/** Each test boots the app as a new page load would. */
export const __resetLaunchThreadForTests = (): void => {
  launchTaken = false;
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
