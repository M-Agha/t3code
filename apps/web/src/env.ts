// Preload installs desktopBridge before web code runs, so module-load detection is reliable.
export const isElectron = typeof window !== "undefined" && window.desktopBridge !== undefined;

/**
 * Fork: an installed web app (Android's WebAPK or shortcut, Safari's Home Screen app, or a desktop
 * browser's app window), never the desktop app.
 */
export const isInstalledWebApp = (): boolean =>
  !isElectron &&
  typeof window !== "undefined" &&
  (window.matchMedia("(display-mode: standalone)").matches ||
    // Safari on iPadOS marks its Home Screen apps this way too.
    Reflect.get(navigator, "standalone") === true);

/**
 * Fork: what a keybinding's `isDesktop` asks: a window of the app's own, so no browser tabs whose keys
 * (Cmd+1 to 9, Ctrl+Tab) its shortcuts would take.
 */
export const hasOwnAppWindow = (): boolean => isElectron || isInstalledWebApp();
