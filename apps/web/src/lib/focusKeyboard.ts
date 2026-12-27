// Fork (Tundra on the phone): FORK.md, "Tundra on the phone", "A mouse and keyboard on an iPad".

/**
 * The media query for a device where focusing a text field raises the on-screen keyboard. An iPad's
 * primary pointer stays coarse with a mouse and keyboard attached, but only a mouse or trackpad turns
 * on its `any-hover`. Asked on Apple's touch devices only (`navigator.standalone` is theirs): Samsung
 * phones report a mouse they do not have.
 */
export const focusRaisesKeyboardQuery = (): string =>
  "standalone" in navigator ? "(pointer: coarse) and (any-hover: none)" : "(pointer: coarse)";
