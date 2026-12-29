// Fork (Tundra on the phone): the fork's case of composer-logic.test.ts.
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { composerSubmissionIntentForKey } from "./composer-logic";

const ANDROID_CHROME = {
  userAgent:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
  platform: "Linux armv81",
  maxTouchPoints: 5,
};
const IPAD_SAFARI = {
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
  platform: "MacIntel",
  maxTouchPoints: 5,
};

describe("composerSubmissionIntentForKey", () => {
  const input = {
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
    context: {},
    platform: "Linux",
    isSoftwareKeyboardOpen: false,
    hasSoftwareKeyboard: false,
    isDraftThread: false,
  };
  const enter = {
    key: "Enter",
    code: "Enter",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
  };

  // Fork (FORK.md, "Tundra on the phone", Enter): the owner's phone sent on the on-screen Enter.
  it.each([
    ["an Android phone", {}, null, ANDROID_CHROME],
    ["an Android phone", { ctrlKey: true }, "next", ANDROID_CHROME],
    ["an iPad's own keyboard", {}, "foreground", IPAD_SAFARI],
  ] as const)("on %s, Enter with a key code and %j is %s", (_, modifiers, intent, browser) => {
    vi.stubGlobal("navigator", browser);
    onTestFinished(() => void vi.unstubAllGlobals());
    const event = { ...enter, keyCode: 13, ...modifiers };
    // With and without a touch pointer: a phone with a mouse still has its on-screen keyboard.
    for (const hasSoftwareKeyboard of [true, false]) {
      expect(composerSubmissionIntentForKey({ ...input, hasSoftwareKeyboard, event })).toBe(intent);
    }
  });
});
