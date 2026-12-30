// What we draw follows the theme (the owner, 2026-12-29; FORK.md, "Before a change goes out"), so a line
// of ours brings no colour that no theme sets: not in upstream's files either, which use such colours
// themselves. Its limits: a colour by its CSS name outside a class (`color: red`), and upstream's own
// components drawn in a fixed one (`<Badge variant="info">`, a toast's `type`), are not seen.
import { parseSync } from "vite-plus";
import { expect, it } from "vite-plus/test";

import { git, hasUpstream, read, upstream } from "./webSources.ts";

const WEB = "apps/web/src";

/** The fixed colours a file of ours or a line of ours in upstream's file has, how often, and why. */
const ON_PURPOSE: Record<string, readonly [times: number, why: string]> = {
  [`${WEB}/components/workflows/WorkflowNotificationCoordinator.tsx: text-info-foreground`]: [
    1,
    "The question mark of upstream's own notice (ThreadNotificationCoordinator.tsx).",
  ],
  [`${WEB}/lib/contextChipAccents.ts: oklch(`]: [
    1,
    "Parked's row in upstream's table of fixed accents; every kind of chip has one.",
  ],
};

const PALETTE =
  "(?:slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe|red|orange|amber|yellow|lime|green|emerald|" +
  "teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3}|white|black";
const FIXED = `(?:${PALETTE}|(?:info|success|guest)(?:-foreground|-surface)?)(?![\\w-])`;
const UTILITY =
  "(?:text|bg|fill|stroke|from|via|to|accent|caret|decoration|placeholder|divide|outline|" +
  "border(?:-[trblxyse])?|(?:inset-)?ring(?:-offset)?|(?:inset-|drop-|text-)?shadow)";
const COLOUR = new RegExp(
  [
    "#(?:[\\da-fA-F]{8}|[\\da-fA-F]{6}|[\\da-fA-F]{3,4})(?![\\w-])",
    // `oklch(from var(--ring) …)` is made of a role.
    "(?<![a-zA-Z\\d])(?:rgba?|hsla?|hwb|oklch|oklab|lch|lab|color)\\((?!\\s*from\\b)",
    `(?<![\\w-])${UTILITY}-${FIXED}`,
    `--(?:color-)?${FIXED}`,
    // `text-[red]`; a system colour (`text-[HighlightText]`), which wins over a theme, has a capital.
    `(?<![\\w-])${UTILITY}-\\[(?!(?:inherit|initial|unset|transparent)\\])[a-z]+\\]`,
  ].join("|"),
  "g",
);
const coloursIn = (line: string) => [...line.matchAll(COLOUR)].map(([colour]) => colour);

const blank = (text: string) => text.replace(/[^\n]/g, " ");
/** The file's lines without what its comments say: `#61234` there is a pull request. */
const codeLines = (file: string) => {
  const text = read(file);
  if (file.endsWith(".css")) return text.replace(/\/\*[\s\S]*?\*\//g, blank).split("\n");
  const { comments, errors } = parseSync(file, text);
  if (errors.length > 0) throw new Error(`${file} does not parse: ${errors[0]?.message}`);
  return comments
    .reduce(
      (code, { start, end }) =>
        code.slice(0, start) + blank(code.slice(start, end)) + code.slice(end),
      text,
    )
    .split("\n");
};

const STYLED = [
  `:(glob)${WEB}/**/*.ts`,
  `:(glob)${WEB}/**/*.tsx`,
  `:(glob)${WEB}/**/*.css`,
  ":(exclude,glob)**/*.test.*",
  ":(exclude,glob)**/*.story.*",
];

/** Where a hunk's added lines stand; git leaves out the count of a single one. */
const addedLines = (row: string) => {
  const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row);
  return hunk === null ? null : { from: Number(hunk[1]), count: Number(hunk[2] ?? 1) };
};

/** The lines that upstream's Nightly does not have, those not yet committed or added included. */
const ourLines = () => {
  const lines: Array<{ readonly file: string; readonly line: number; readonly code: string }> = [];
  let file = "";
  let code: ReadonlyArray<string> = [];
  const add = (from: number, count: number) =>
    code
      .slice(from - 1, from - 1 + count)
      .forEach((text, at) => lines.push({ file, line: from + at, code: text }));
  const diff = ["diff", "-U0", "--no-renames", "--no-ext-diff", "--no-color", "--diff-filter=AM"];
  for (const row of git(...diff, "--src-prefix=a/", "--dst-prefix=b/", upstream, "--", ...STYLED)) {
    if (row.startsWith("+++ b/")) code = codeLines((file = row.slice("+++ b/".length)));
    const added = addedLines(row);
    if (added !== null) add(added.from, added.count);
  }
  for (file of git("ls-files", "--others", "--exclude-standard", "--", ...STYLED)) {
    code = codeLines(file);
    add(1, code.length);
  }
  return lines;
};

it("knows a fixed colour from a theme's", () => {
  const fixed = ["#fff", "#1e1e2e80", "rgb(", "hsl(", "oklch(", "bg-blue-500", "text-white"];
  const classes = ["border-t-success", "text-info-foreground", "--color-red-400", "--info"];
  const guests = ["text-guest-foreground", "bg-guest-surface", "--guest", "text-[red]"];
  for (const colour of [...fixed, ...classes, ...guests])
    expect(coloursIn(`x ${colour}/60 `)).toEqual([colour]);
  // Within a class's own value, where `_` stands for a space.
  for (const colour of ["#fff", "rgba(", "oklch("])
    expect(coloursIn(`shadow-[0_0_0_1px_${colour},0,0)]`)).toEqual([colour]);
  const themed =
    "text-foreground bg-update-foreground/60 var(--ring) server-info #chat color-mix(in srgb " +
    "text-[HighlightText] bg-[transparent] text-[12px] toRgb(";
  expect(coloursIn(`${themed} oklch(from var(--ring) l c h)`)).toEqual([]);
});

it("reads every line a diff adds, a single one too", () => {
  expect(addedLines("@@ -3 +7 @@ const one = 1;")).toEqual({ from: 7, count: 1 });
  expect(addedLines("@@ -3,2 +7,12 @@")).toEqual({ from: 7, count: 12 });
  expect(addedLines("@@ -3,2 +7,0 @@")).toEqual({ from: 7, count: 0 });
  expect(addedLines("+const one = 1;")).toBeNull();
});

it.skipIf(!hasUpstream)("no line of ours brings a colour that no theme sets", () => {
  const lines = ourLines();
  // 13,000 today. Few means the diff is read wrong and this scan reads nothing.
  expect(lines.length).toBeGreaterThan(5_000);

  const found = lines.flatMap(({ file, line, code }) =>
    coloursIn(code).map((colour) => ({ key: `${file}: ${colour}`, line })),
  );
  const apart = [...new Set([...found.map(({ key }) => key), ...Object.keys(ON_PURPOSE)])].flatMap(
    (key) => {
      const at = found.filter((one) => one.key === key).map(({ line }) => line);
      const allowed = ON_PURPOSE[key]?.[0] ?? 0;
      return at.length === allowed
        ? []
        : [`${key}: ${at.length} (line ${at}), ${allowed} on purpose`];
    },
  );
  expect(
    apart,
    `Lines that ${upstream} does not have, with a colour that stays the same in every theme. Take a ` +
      'role a theme sets (FORK.md, the Tracker\'s "Colours", says which we use), or, where T3 Code draws ' +
      "the same thing in that colour, count it in ON_PURPOSE with why. Fewer than there: lower the count.",
  ).toEqual([]);
});
