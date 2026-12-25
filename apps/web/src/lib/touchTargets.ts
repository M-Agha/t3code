// Fork (Tundra on the phone): FORK.md, "Tundra on the phone", item 3.
/**
 * On a touch screen, every button in the container is at least 44 px square: the size Button's own
 * touch hit area (its `::after`) has at the default text size, so the drawn box and the hit area
 * agree and neighbours' hit areas stop overlapping. In pixels, not rem: a finger does not shrink
 * with the app's text size. Icons keep their size. With a mouse nothing changes.
 */
export const COARSE_POINTER_BUTTON_TARGETS =
  "pointer-coarse:[&_button]:min-h-[44px] pointer-coarse:[&_button]:min-w-[44px]";
