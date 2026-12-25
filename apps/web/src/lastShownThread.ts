// Fork (Tundra on the phone): an installed web app reopens where it was. FORK.md, "Tundra on the
// phone", item 1.
import { ScopedThreadRef } from "@t3tools/contracts/environment";

import { getLocalStorageItem, setLocalStorageItem } from "./hooks/useLocalStorage";

const LAST_SHOWN_THREAD_KEY = "t3code:last-shown-thread:v1";

/** A home-screen app: Android's WebAPK or shortcut, or Safari's Home Screen web app. */
export const isInstalledWebApp = (): boolean =>
  window.matchMedia("(display-mode: standalone)").matches ||
  // Safari on iPadOS marks its Home Screen apps this way too.
  Reflect.get(navigator, "standalone") === true;

export const rememberShownThread = (ref: ScopedThreadRef): void => {
  try {
    setLocalStorageItem(LAST_SHOWN_THREAD_KEY, ref, ScopedThreadRef);
  } catch (error) {
    // Storage full or off: the next launch opens a draft, as it did before.
    console.error("Could not remember the shown thread.", error);
  }
};

export const readLastShownThread = (): ScopedThreadRef | null => {
  try {
    return getLocalStorageItem(LAST_SHOWN_THREAD_KEY, ScopedThreadRef);
  } catch (error) {
    console.error("Could not read the last shown thread.", error);
    return null;
  }
};
