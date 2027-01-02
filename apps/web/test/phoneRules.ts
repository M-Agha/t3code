// Fork (FORK.md, "Tundra on the phone", "Every main screen at phone size"): the rules a phone screen
// keeps, by measuring what is drawn. The screens are in phoneScreens.tsx.
import {
  CLOSER,
  type Closer,
  LEAST_GAP,
  NOT_BESIDE,
  PHONE_SCREENS,
  type Promised,
  SMALL,
  type Small,
  TOUCH_SIZE,
} from "./phoneScreens";

export interface Fault {
  readonly rule: "missing" | "outside" | "covered" | "small" | "name" | "gap" | "sideways";
  readonly control: string;
  readonly measured: string;
}

/** What the rules forgive; the rules' own test brings its own. */
export interface Exceptions {
  readonly small: typeof SMALL;
  readonly closer: ReadonlyArray<Closer>;
  readonly notBeside: RegExp | null;
}
export const SCREEN_EXCEPTIONS: Exceptions = {
  small: SMALL,
  closer: CLOSER,
  notBeside: NOT_BESIDE,
};
/** What each exception was used for on a screen: the smallest size, or the smallest gap. */
export type Smallest = Map<Small | Closer, ReadonlyArray<number>>;

interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

const CONTROLS =
  'button, a[href], input, select, textarea, [contenteditable="true"], [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="combobox"], [role^="menuitem"], [role="option"]';
const LAYERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [data-context-menu="true"]';

const shown = (element: Element) =>
  element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
const both = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  right: Math.min(a.right, b.right),
  top: Math.max(a.top, b.top),
  bottom: Math.min(a.bottom, b.bottom),
});
const around = (boxes: ReadonlyArray<Box>): Box => ({
  left: Math.min(...boxes.map((box) => box.left)),
  right: Math.max(...boxes.map((box) => box.right)),
  top: Math.min(...boxes.map((box) => box.top)),
  bottom: Math.max(...boxes.map((box) => box.bottom)),
});
const width = (box: Box) => Math.max(0, box.right - box.left);
const height = (box: Box) => Math.max(0, box.bottom - box.top);
const isEmpty = (box: Box) => width(box) < 1 || height(box) < 1;
const px = (value: number) => `${Math.round(value * 10) / 10}`;

/** What the element's ancestors and the window leave to be seen of `box`. */
function seenOf(element: Element, box: Box = element.getBoundingClientRect(), itself = false): Box {
  let seen = both(box, { left: 0, top: 0, right: innerWidth, bottom: innerHeight });
  let node = itself ? element : element.parentElement;
  for (; node && node !== document.body; node = node.parentElement) {
    const { overflowX, overflowY, position } = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    if (overflowX !== "visible") seen = both(seen, { ...seen, left: rect.left, right: rect.right });
    if (overflowY !== "visible") seen = both(seen, { ...seen, top: rect.top, bottom: rect.bottom });
    if (position === "fixed") break;
  }
  return seen;
}

const CLEAR = /^(transparent|rgba\(.*, 0\)|.*\/ 0\))$/;
const isPainted = (element: Element) => {
  const style = getComputedStyle(element);
  return (
    !CLEAR.test(style.backgroundColor) ||
    style.backgroundImage !== "none" ||
    (parseFloat(style.borderLeftWidth) > 0 && !CLEAR.test(style.borderLeftColor))
  );
};

/** The element's lines of text: as much as is seen of each, and all of it (a cut name's whole width). */
function textOf(element: Element) {
  const lines: Array<{ readonly seen: Box; readonly whole: Box }> = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const parent = text.parentElement;
    if (!text.textContent?.trim() || !parent || !shown(parent)) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    for (const whole of range.getClientRects()) {
      const seen = seenOf(parent, whole, true);
      if (!isEmpty(seen)) lines.push({ seen, whole });
    }
  }
  return lines;
}

/** What the eye sees of an element: its box where that is painted, else its icons and text. */
function inkOf(element: Element): Box {
  if (isPainted(element)) return seenOf(element);
  const boxes = [
    ...[...element.querySelectorAll("*")]
      .filter((node) => shown(node) && (node.matches("svg, img") || isPainted(node)))
      .map((node) => seenOf(node)),
    ...textOf(element).map((line) => line.seen),
  ].filter((box) => !isEmpty(box));
  return boxes.length === 0 ? seenOf(element) : around(boxes);
}

/** An icon button of which the fold leaves its clear edge alone: nothing drawn there stands too close. */
const isIconCut = (element: Element) => {
  const icons = [...element.querySelectorAll("svg, img")];
  return (
    icons.length > 0 &&
    !isPainted(element) &&
    textOf(element).length === 0 &&
    icons.every((icon) => isEmpty(seenOf(icon)))
  );
};

/** A control that is off for now takes no press, so the browser looks through it: not while `look` runs. */
function pressable<Seen>(element: Element, look: () => Seen) {
  const off = element instanceof HTMLElement && getComputedStyle(element).pointerEvents === "none";
  if (off) element.style.pointerEvents = "auto";
  try {
    return look();
  } finally {
    if (off) element.style.removeProperty("pointer-events");
  }
}

const nameOf = (element: Element) =>
  (element.getAttribute("aria-label") || element.textContent?.trim() || element.tagName).slice(
    0,
    60,
  );

/** The dialog, sheet or menu on top, else the page: what lies under one is covered on purpose. */
const topLayer = (): Element =>
  [...document.querySelectorAll(LAYERS)].findLast((layer) => {
    const box = seenOf(layer);
    const hit = document.elementFromPoint((box.left + box.right) / 2, box.top + height(box) / 2);
    return shown(layer) && !isEmpty(box) && layer.contains(hit);
  }) ?? document.body;

const atMiddle = (box: Box) =>
  document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
const isHit = (element: Element, box: Box) => element.contains(atMiddle(box));

/** A painted text as low as a button, and no control or part of one. */
function isChip(element: Element) {
  const box = element.getBoundingClientRect();
  return (
    height(box) >= 12 &&
    height(box) <= 32 &&
    width(box) >= 12 &&
    isPainted(element) &&
    Boolean(element.textContent?.trim()) &&
    !element.closest(CONTROLS)
  );
}

/** The controls and chips of the top layer, seen or covered. */
const drawn = () =>
  [...topLayer().querySelectorAll(`${CONTROLS}, span, div`)]
    .filter((element) => shown(element) && (element.matches(CONTROLS) || isChip(element)))
    .map((element) => ({ element, ink: inkOf(element) }))
    .filter(({ ink }) => !isEmpty(ink));
/** Those that a tap on their middle reaches. */
const pieces = () => drawn().filter(({ element, ink }) => isHit(element, ink));

/** A row's own toggle lies over all of the row and draws nothing. */
const isSeeThrough = (control: Element) =>
  !isPainted(control) && textOf(control).length === 0 && !control.querySelector("svg, img");

/** A chip whose middle is under a control: no gap is left to measure there. */
const coveredChips = (): ReadonlyArray<Fault> =>
  drawn().flatMap(({ element, ink }): ReadonlyArray<Fault> => {
    if (element.matches(CONTROLS) || isHit(element, ink)) return [];
    const over = atMiddle(ink)?.closest(CONTROLS);
    if (!over || isSeeThrough(over)) return [];
    return [{ rule: "covered", control: nameOf(element), measured: `under "${nameOf(over)}"` }];
  });

/** The 1 px field that Base UI keeps for a form beside its own control: nothing there to tap. */
const isFormField = (element: Element) =>
  element.matches('input[aria-hidden="true"]') && element.getBoundingClientRect().width <= 1;
/** What a tap on a control's own middle hits in its place; what the fold cuts can be scrolled to. */
const coveredControls = (): ReadonlyArray<Fault> =>
  drawn().flatMap(({ element }): ReadonlyArray<Fault> => {
    if (!element.matches(CONTROLS) || isFormField(element) || isCutByFold(element)) return [];
    const over = pressable(element, () => {
      const seen = seenOf(element);
      return isHit(element, seen) ? null : (atMiddle(seen) ?? document.body);
    });
    if (!over) return [];
    const taker = over.closest(CONTROLS) ?? over;
    return [{ rule: "covered", control: nameOf(element), measured: `under "${nameOf(taker)}"` }];
  });

/** Everything that has a place, as one string: the same twice over means nothing is moving. */
export const layoutNow = () =>
  pieces()
    .map(({ element, ink }) => `${nameOf(element)} ${Object.values(ink).map(px).join(" ")}`)
    .join("\n");

/**
 * How far a finger on the element's middle can move and still be on it, up to TOUCH_SIZE. It counts
 * what enlarges a target without being drawn (`::after`), and what a neighbour takes of it.
 */
function touchSizeOf(element: Element) {
  const seen = seenOf(element);
  // The browser rounds a point to a whole pixel, so a step from a fraction of one loses the last.
  const middle = (from: number, to: number) => Math.floor((from + to) / 2);
  const x = middle(seen.left, seen.right);
  const y = middle(seen.top, seen.bottom);
  const reach = (dx: number, dy: number) => {
    let steps = 0;
    while (
      steps < TOUCH_SIZE / 2 &&
      element.contains(document.elementFromPoint(x + dx * (steps + 1), y + dy * (steps + 1)))
    )
      steps++;
    return steps;
  };
  // And the pixel it starts from.
  const size = (less: number) => Math.min(TOUCH_SIZE, less + 1);
  return [size(reach(-1, 0) + reach(1, 0)), size(reach(0, -1) + reach(0, 1))] as const;
}

/** Keeps the smallest use of an exception, for `looseFloors`. */
function noteUse(
  one: Small | Closer | undefined,
  measured: ReadonlyArray<number>,
  smallest: Smallest,
) {
  if (!one) return;
  const before = smallest.get(one);
  smallest.set(
    one,
    measured.map((size, at) => Math.min(size, before?.[at] ?? size)),
  );
}

function smallFault(
  element: Element,
  exceptions: Exceptions,
  smallest: Smallest,
): ReadonlyArray<Fault> {
  const name = nameOf(element);
  const [wide, high] = touchSizeOf(element);
  const exception = exceptions.small
    .flatMap(({ controls }) => controls)
    .find(
      ({ names, inside, from = 0 }) =>
        innerWidth >= from && names.test(name) && (!inside || element.closest(inside)),
    );
  noteUse(exception, [wide, high], smallest);
  const least = exception?.least ?? [TOUCH_SIZE, TOUCH_SIZE];
  if (wide >= least[0] && high >= least[1]) return [];
  return [
    {
      rule: "small",
      control: name,
      measured: `a finger has ${wide} by ${high} px of it, at least ${least.join(" by ")}`,
    },
  ];
}

/** From top to bottom, the element and what a finger should have of it, drawn or not. */
const targetOf = (element: Element) => {
  const box = element.getBoundingClientRect();
  const middle = (box.top + box.bottom) / 2;
  return {
    top: Math.min(box.top, middle - TOUCH_SIZE / 2),
    bottom: Math.max(box.bottom, middle + TOUCH_SIZE / 2),
  };
};
/** Every box around it that scrolls, the nearest first. */
function scrollersOf(element: Element) {
  const scrollers: Element[] = [];
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) scrollers.push(node);
  }
  return scrollers;
}
/** Whether the fold cuts what a finger should have of it, which scrolling further would show. */
function isCutByFold(element: Element) {
  const target = targetOf(element);
  return scrollersOf(element).some((node) => {
    const port = node.getBoundingClientRect();
    return (
      (target.top < port.top && node.scrollTop > 0) ||
      (target.bottom > port.bottom && node.scrollTop + node.clientHeight < node.scrollHeight - 1)
    );
  });
}

/** Scrolls as a finger could: only what scrolls. (`scrollIntoView` also moves what is cut off.) */
function scrollTo(element: Element) {
  for (const node of scrollersOf(element)) {
    const port = node.getBoundingClientRect();
    const box = targetOf(element);
    if (box.bottom > port.bottom) node.scrollTop += box.bottom - port.bottom;
    if (box.top < port.top) node.scrollTop -= port.top - box.top;
  }
}

/** How much of `name` can be read in the element, over all its lines, and how much there is of it. */
function nameIn(element: Element, name: string) {
  const texts: Array<{ readonly text: Text; readonly parent: Element; readonly from: number }> = [];
  let all = "";
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!(node instanceof Text) || !parent || !shown(parent)) continue;
    texts.push({ text: node, parent, from: all.length });
    all += node.data;
  }
  const start = all.indexOf(name);
  if (start < 0) return null;
  // A name can go over several texts: "From " and the machine, or a word in bold.
  const lines = texts.flatMap(({ text, parent, from }) => {
    const [first, last] = [
      Math.max(start - from, 0),
      Math.min(start + name.length - from, text.length),
    ];
    if (first >= last) return [];
    const range = document.createRange();
    range.setStart(text, first);
    range.setEnd(text, last);
    return [...range.getClientRects()].map((whole) => ({
      whole,
      seen: seenOf(parent, whole, true),
    }));
  });
  // Of a line that its box cuts off below, a strip can stay: all its width, and nothing to read.
  const read = lines.filter(({ seen, whole }) => height(seen) >= height(whole) / 2);
  const sum = (boxes: ReadonlyArray<Box>) => boxes.reduce((px, box) => px + width(box), 0);
  return { read: sum(read.map(({ seen }) => seen)), whole: sum(lines.map(({ whole }) => whole)) };
}

function promisedFaults(
  promised: Promised,
  exceptions: Exceptions,
  smallest: Smallest,
): ReadonlyArray<Fault> {
  const found = promised.find.elements().filter(shown);
  // A name can stand on the page under a sheet as well as on the sheet.
  const element = found.find((one) => topLayer().contains(one)) ?? found[0];
  const { control } = promised;
  if (!element) return [{ rule: "missing", control, measured: "not on the screen" }];
  scrollTo(element);
  const box = element.getBoundingClientRect();
  const seen = seenOf(element);
  const cut = Math.max(width(box) - width(seen), height(box) - height(seen));
  if (isEmpty(seen) || (cut > 1 && !promised.mayBeCut)) {
    return [{ rule: "outside", control, measured: `${px(cut)} px of it are cut off` }];
  }
  return pressable(element, () => {
    if (!isHit(element, seen)) {
      const over = atMiddle(seen);
      if (!over || !promised.under?.test(nameOf(over))) {
        const measured = `under ${over ? `"${nameOf(over)}"` : "nothing"}`;
        return [{ rule: "covered", control, measured }];
      }
    }
    const faults = element.matches(CONTROLS) ? [...smallFault(element, exceptions, smallest)] : [];
    if (promised.name !== undefined) {
      const { of, least } = promised.name;
      const found = nameIn(element, of);
      const measured = !found
        ? `"${of}" is not in "${element.textContent}"`
        : found.read < Math.min(least, Math.floor(found.whole))
          ? `${px(found.read)} px of its name are left, at least ${least}`
          : null;
      if (measured) faults.push({ rule: "name", control, measured });
    }
    return faults;
  });
}

/**
 * Neighbours in a row. Text and what is painted count from their edge. A button that is an icon alone
 * counts from its box, which lights up under a finger: a chip that ends where a toggle's box begins
 * touches it, though the icon is 8 px further. Two such buttons count from icon to icon.
 */
function gapFaults({ closer, notBeside }: Exceptions, smallest: Smallest): ReadonlyArray<Fault> {
  const all = pieces()
    .filter(({ element }) => !notBeside?.test(nameOf(element)) && !isIconCut(element))
    .map(({ element, ink }) => ({
      element,
      ink,
      box: seenOf(element),
      isIcon: element.matches(CONTROLS) && textOf(element).length === 0,
    }));
  return all.flatMap((one) =>
    all.flatMap((other): ReadonlyArray<Fault> => {
      if (one.element.contains(other.element) || other.element.contains(one.element)) return [];
      const icons = one.isIcon && other.isIcon;
      const left = one.isIcon && !icons ? one.box : one.ink;
      const right = other.isIcon && !icons ? other.box : other.ink;
      const shared = Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top);
      const isBeside =
        shared >= Math.min(height(left), height(right)) / 2 &&
        left.left <= right.left &&
        left.right <= right.right;
      const gap = right.left - left.right;
      const control = `${nameOf(one.element)} | ${nameOf(other.element)}`;
      if (!isBeside) return [];
      const exception = closer.find(({ pair }) => pair.test(control));
      noteUse(exception, [gap], smallest);
      const least = exception?.least ?? LEAST_GAP;
      if (gap >= least) return [];
      return [{ rule: "gap", control, measured: `${px(gap)} px apart, at least ${least}` }];
    }),
  );
}

/** The page, or any box that fills most of it, is wider inside than out. 2 px are a sheet's borders. */
export const sidewaysFaults = (past = 2): ReadonlyArray<Fault> =>
  [...document.querySelectorAll("html, body, body *")]
    .filter(
      (box) =>
        box.clientWidth >= innerWidth * 0.6 &&
        box.clientHeight >= innerHeight * 0.4 &&
        box.scrollWidth > box.clientWidth + past &&
        shown(box),
    )
    .slice(-1)
    .map((box) => ({
      rule: "sideways" as const,
      control: `${box.tagName.toLowerCase()}.${box.classList.item(0) ?? ""}`,
      measured: `${box.scrollWidth} px of content in ${box.clientWidth}`,
    }));

/** Every rule on what is on the screen now. */
export function phoneFaults(
  promises: ReadonlyArray<Promised>,
  exceptions: Exceptions,
  smallest: Smallest = new Map(),
): ReadonlyArray<Fault> {
  const small = pieces()
    .filter(({ element }) => {
      const box = element.getBoundingClientRect();
      const seen = seenOf(element);
      // What the fold cuts, by half a pixel too, is judged when it is promised, scrolled to.
      return element.matches(CONTROLS) && height(box) - height(seen) < 0.1 && !isCutByFold(element);
    })
    .flatMap(({ element }) => smallFault(element, exceptions, smallest));
  const faults = [
    ...sidewaysFaults(),
    ...gapFaults(exceptions, smallest),
    ...coveredChips(),
    ...coveredControls(),
    ...small,
    ...promises.flatMap((promised) => promisedFaults(promised, exceptions, smallest)),
  ];
  const said = new Set<string>();
  return faults.filter(({ rule, control }) => {
    const key = `${rule} ${control}`;
    return !said.has(key) && Boolean(said.add(key));
  });
}

/** Under what was measured a floor may lie this many px: the font is the same everywhere, its rounding may not be. */
const SLACK = 2;

/**
 * The exceptions of a screen whose floor lies far under what the screen has, or that it does not use;
 * with no screen, those that name none there is.
 */
export const looseFloors = (
  { small, closer }: Exceptions,
  screen: string | null,
  smallest: Smallest,
): ReadonlyArray<string> =>
  [
    ...small.flatMap(({ controls }) => controls).map((one) => ({ one, name: one.names })),
    ...closer.map((one) => ({ one, name: one.pair })),
  ]
    .filter(({ one }) =>
      screen === null ? !PHONE_SCREENS.some(({ name }) => name === one.at) : one.at === screen,
    )
    .flatMap(({ one, name }) => {
      const measured = smallest.get(one);
      if (!measured) return [`${name}: not on "${one.at}"`];
      const floors = typeof one.least === "number" ? [one.least] : one.least;
      return floors.flatMap((least, at) => {
        const size = measured[at] ?? 0;
        return least < size - SLACK
          ? [`${name}: ${least} at least, the smallest has ${px(size)}`]
          : [];
      });
    });
