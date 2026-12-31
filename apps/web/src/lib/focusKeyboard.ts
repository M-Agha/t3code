// Fork (Tundra on the phone): FORK.md, "Tundra on the phone", "A mouse and keyboard on an iPad" and
// "No sheet brings the keyboard up".
import { isEditableFocused } from "./editableFocus";
import type { WorkspaceFocusTarget } from "./workspaceFocus";

/**
 * The media query for a device where focusing a text field raises the on-screen keyboard. An iPad's
 * primary pointer stays coarse with a mouse and keyboard attached, but only a mouse or trackpad turns
 * on its `any-hover`. Asked on Apple's touch devices only (`navigator.standalone` is theirs): Samsung
 * phones report a mouse they do not have.
 */
export const focusRaisesKeyboardQuery = (): string =>
  "standalone" in navigator ? "(pointer: coarse) and (any-hover: none)" : "(pointer: coarse)";

export const focusRaisesKeyboard = (view: Window = window): boolean =>
  view.matchMedia(focusRaisesKeyboardQuery()).matches;

let isFingerLast = false;
if (typeof document !== "undefined") {
  const onPointer = ({ pointerType }: PointerEvent) => {
    isFingerLast = pointerType === "touch";
  };
  // Not one typed into a text field: that may be the on-screen keyboard's.
  const onKey = ({ target }: KeyboardEvent) => {
    if (!isEditableFocused(target)) isFingerLast = false;
  };
  document.addEventListener("pointerdown", onPointer, { capture: true });
  document.addEventListener("keydown", onKey, { capture: true });
}
/**
 * How a script gives `target` the focus. A browser draws a ring around it after any key, one of the
 * on-screen keyboard too, until the next tap; a swipe does not end that. A text field keeps its own,
 * and so does a popped-out window, since only the main one's page is listened to above.
 */
export const focusOptions = (target: HTMLElement): FocusOptions =>
  isFingerLast && target.ownerDocument === document && !isEditableFocused(target)
    ? { preventScroll: true, focusVisible: false }
    : { preventScroll: true };

let isTyping = false;
/** `run`, for someone who is typing: the areas it gives the focus to may bring the keyboard up. */
export const whileTyping =
  <Result>(typing: boolean, run: () => Result) =>
  (): Result => {
    const before = isTyping;
    isTyping = typing;
    try {
      return run();
    } finally {
      isTyping = before;
    }
  };

let isBoxLost = false;
/** Told as a control that had the focus goes, by the name of its area. */
export const focusLostFrom = (area: string | undefined) => {
  isBoxLost = area === "composer";
};

/**
 * Whether an area that opens or comes back passes over `target`: only a finger on a text field brings
 * the keyboard up. The message box's area takes no focus at all: closed, the box opens for anything in
 * it that has it, and the area alone would draw a ring around it. A control lost in the message box
 * (`isLost`) leaves the focus, and a keyboard that may be up, to the box all the same.
 */
export const raisesKeyboard = (target: HTMLElement, area: HTMLElement, isLost = false): boolean =>
  !isTyping &&
  !(isLost && isBoxLost) &&
  focusRaisesKeyboard(area.ownerDocument.defaultView ?? window) &&
  (isEditableFocused(target) || area.dataset.workspaceArea === "composer");

/**
 * Whether the request is answered. For someone typing only once a text field has the focus: a folded
 * message box takes it by its button, which is gone as the box opens. Until then a control lost with
 * the sheet is not looked for either (`recover` in workspaceFocus.ts), which would take the focus.
 */
export const focusTarget = (
  { area, restore, selector, typingAt }: WorkspaceFocusTarget,
  focus: (area: string, restore?: boolean, selector?: string) => boolean,
): boolean => {
  const isTyping = typingAt !== undefined;
  // They left that page through the sheet: the keyboard would come up over the next one. Asked here,
  // since the sheet closes before the path changes.
  if (isTyping && typingAt !== window.location.pathname) return true;
  const hasFocus = whileTyping(isTyping, () => focus(area, restore, selector))();
  if (isTyping) return hasFocus && isEditableFocused();
  // "content" is the message box's area, which takes none on a phone: then the chat above it.
  return hasFocus || (area === "content" && focusRaisesKeyboard() && focus("conversation"));
};
