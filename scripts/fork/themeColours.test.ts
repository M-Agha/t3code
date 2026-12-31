// What we draw follows the theme (the owner, 2026-12-29; FORK.md, "Before a change goes out"), so a line
// of ours brings no colour that no theme sets: not in upstream's files either, which use such colours
// themselves. Its limits: a colour by its CSS name outside a class (`color: red`), and upstream's own
// components drawn in a fixed one (`<Badge variant="info">`, a toast's `type`), are not seen.
import { parseSync } from "vite-plus";
import { expect, it } from "vite-plus/test";

import { git, hasTag, hasUpstream, read, tagIn, upstream } from "./webSources.ts";

const WEB = "apps/web/src";
/** Tailwind's palette, and upstream's colours, made of it. Read as one. */
const STYLESHEETS = ["apps/web/node_modules/tailwindcss/theme.css", `${WEB}/index.css`];

/** The fixed colours a file of ours or a line of ours in upstream's file has, how often, and why. */
const ON_PURPOSE: Record<string, readonly [times: number, why: string]> = {
  [`${WEB}/components/settings/VersionTitle.tsx: text-success`]: [
    1,
    "The check of upstream's own copy button (AboutVersionTitle.tsx).",
  ],
  [`${WEB}/components/workflows/WorkflowNotificationCoordinator.tsx: text-info-foreground`]: [
    1,
    "The question mark of upstream's own notice (ThreadNotificationCoordinator.tsx).",
  ],
  [`${WEB}/lib/contextChipAccents.ts: oklch(`]: [
    1,
    "Parked's row in upstream's table of fixed accents; every kind of chip has one.",
  ],
};

/** CSS's own colour names, which are the same in every theme. The standard no longer changes. */
const NAMED =
  "aliceblue|antiquewhite|aqua|aquamarine|azure|beige|bisque|black|blanchedalmond|blue|blueviolet|brown|" +
  "burlywood|cadetblue|chartreuse|chocolate|coral|cornflowerblue|cornsilk|crimson|cyan|dark(?:blue|cyan|" +
  "goldenrod|gr[ae]y|green|khaki|magenta|olivegreen|orange|orchid|red|salmon|seagreen|slateblue|" +
  "slategr[ae]y|turquoise|violet)|deeppink|deepskyblue|dimgr[ae]y|dodgerblue|firebrick|floralwhite|" +
  "forestgreen|fuchsia|gainsboro|ghostwhite|gold|goldenrod|gr[ae]y|green|greenyellow|honeydew|hotpink|" +
  "indianred|indigo|ivory|khaki|lavender|lavenderblush|lawngreen|lemonchiffon|light(?:blue|coral|cyan|" +
  "goldenrodyellow|gr[ae]y|green|pink|salmon|seagreen|skyblue|slategr[ae]y|steelblue|yellow)|lime|" +
  "limegreen|linen|magenta|maroon|medium(?:aquamarine|blue|orchid|purple|seagreen|slateblue|springgreen|" +
  "turquoise|violetred)|midnightblue|mintcream|mistyrose|moccasin|navajowhite|navy|oldlace|olive|" +
  "olivedrab|orange|orangered|orchid|pale(?:goldenrod|green|turquoise|violetred)|papayawhip|peachpuff|" +
  "peru|pink|plum|powderblue|purple|rebeccapurple|red|rosybrown|royalblue|saddlebrown|salmon|sandybrown|" +
  "seagreen|seashell|sienna|silver|skyblue|slateblue|slategr[ae]y|snow|springgreen|steelblue|tan|teal|" +
  "thistle|tomato|turquoise|violet|wheat|white|whitesmoke|yellow|yellowgreen";
const HEX = "#(?:[\\da-fA-F]{8}|[\\da-fA-F]{6}|[\\da-fA-F]{3,4})(?![\\w-])";
// `oklch(from var(--ring) …)` is made of a role, and `chart.color(` is a method.
const COLOUR_FUNCTION =
  "(?<![a-zA-Z\\d.])(?:rgba?|hsla?|hwb|oklch|oklab|lch|lab|color)\\((?!\\s*from[\\s_])";

const cssComments = /\/\*[\s\S]*?\*\//g;
/**
 * The variables of a stylesheet that lead to a colour and that no theme sets, `--info` and what is
 * made of it: worked out, so upstream's next one is known too. A black shadow is no such colour.
 */
const fixedVariables = (css: string): ReadonlyArray<string> => {
  const declared: Array<{ readonly name: string; readonly value: string; readonly in: string }> =
    [];
  const blocks: string[] = [];
  for (const [, text = "", end] of css.replace(cssComments, "").matchAll(/([^{};]*)([{};])/g)) {
    const [, name, value] = /^\s*(--[\w-]+)\s*:([\s\S]*)$/.exec(text) ?? [];
    if (name && value) declared.push({ name, value, in: blocks.join(" ") });
    if (end === "{") blocks.push(text);
    if (end === "}") blocks.pop();
  }
  // `[data-theme-id]` is any theme, `[data-theme-id="ember"]` one of T3 Code's own.
  const themed = new Set(
    declared.filter((one) => one.in.includes("[data-theme-id]")).map(({ name }) => name),
  );
  const open = declared.filter(
    ({ name, value, in: block }) =>
      !themed.has(name) &&
      !block.includes("[data-theme-id") &&
      !value.includes("var(--app-theme-") &&
      !/shadow|seam/.test(name),
  );
  const fixed = new Set<string>();
  const isFixed = (value: string) =>
    new RegExp(`${HEX}|${COLOUR_FUNCTION}`).test(value) ||
    [...value.matchAll(/var\((--[\w-]+)/g)].some(([, name = ""]) => fixed.has(name));
  // Black or white by its name, `--appearance-contrast-target`: what is made of a role and a share of
  // it is still the role, so only another name for it counts too.
  const named = new Set<string>();
  const isNamed = (value: string) =>
    new RegExp(`^\\s*(?i:${NAMED})\\s*$`).test(value) ||
    named.has(/^\s*var\((--[\w-]+)\)\s*$/.exec(value)?.[1] ?? "");
  for (let before = -1; before !== fixed.size + named.size;) {
    before = fixed.size + named.size;
    for (const { name, value } of open) {
      if (isFixed(value)) fixed.add(name);
      if (isNamed(value)) named.add(name);
    }
  }
  return [...new Set([...fixed, ...named])];
};

const UTILITY =
  "(?:text|bg|fill|stroke|from|via|to|accent|caret|decoration|placeholder|divide|outline|" +
  "border(?:-(?:[trblxyse]|bs|be))?|(?:inset-)?ring(?:-offset)?|(?:inset-|drop-|text-)?shadow)";
/** What finds a fixed colour in a line, `variables` being those that lead to one. */
const finderOf = (variables: ReadonlyArray<string>) => {
  const classes = variables.flatMap((name) => /^--color-(.+)/.exec(name)?.[1] ?? []);
  const fixed = [
    HEX,
    COLOUR_FUNCTION,
    `(?<![\\w-])${UTILITY}-(?:${classes.join("|")})(?![\\w-])`,
    `(?<![\\w-])(?:${variables.join("|")})(?![\\w-])`,
    // Within a class's own value, `shadow-[0_0_2px_red]` or `[fill:red]`, but not a variant's
    // (`data-[tone=red]:`) or a mask's, where a colour is only how much shows.
    "(?<=(?<![\\w-])(?:(?!mask)[a-z][\\w-]*-\\[|\\[(?!(?:-webkit-)?mask)[\\w-]+:)[^\\]\\s\"'`]*)" +
      `(?<![a-zA-Z\\d-])(?i:${NAMED})(?![a-zA-Z\\d(-])(?![^\\]\\s"'\`]*\\]:)`,
  ];
  const finder = new RegExp(fixed.join("|"), "g");
  return (line: string) => [...line.matchAll(finder)].map(([colour]) => colour);
};

const blank = (text: string) => text.replace(/[^\n]/g, " ");
/** The file's lines without what its comments say: `#61234` there is a pull request. */
const codeLines = (file: string) => {
  const text = read(file);
  if (file.endsWith(".css")) return text.replace(cssComments, blank).split("\n");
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

it("works out which variables no theme sets", () => {
  const fixed = fixedVariables(`
    @theme { --color-red-500: oklch(0.6 0.2 25); --shadow-low: 0 1px rgb(0 0 0 / 5%); }
    @theme inline { --color-info: var(--info); --color-accent: var(--accent); }
    :root { --accent: var(--color-red-500); --info: var(--color-red-500); /* --not: #fff; */
      --wash: color-mix(in srgb, var(--info) 9%, var(--accent)); --pick: var(--accent);
      --target: black; --aim: var(--target); --pushed: color-mix(in srgb, var(--pick), var(--target));
      --mark: var(--app-theme-mark, #fff); --edge: var(--wash); --edge-width: 2px;
      @variant dark { --late: #000; } }
    html[data-theme-id="ember"] { --info: #111; --art: #222; }
    html[data-theme-id]:not([data-theme-id=""]) { --accent: var(--app-theme-accent); }`);
  const names = [
    "--color-red-500",
    "--color-info",
    "--info",
    "--wash",
    "--edge",
    "--late",
    "--target",
    "--aim",
  ];
  expect(fixed.toSorted()).toEqual(names.toSorted());
});

it("knows a fixed colour from a theme's", () => {
  const coloursIn = finderOf(fixedVariables(STYLESHEETS.map(read).join("\n")));
  const values = ["#fff", "#1E1e2e80", "rgb(", "hsl(", "oklch("];
  const palette = [
    "bg-blue-500",
    "text-white",
    "border-t-red-500",
    "border-bs-red-500",
    "bg-zinc-25",
  ];
  // Upstream's own that its themes leave alone, and what it makes of them.
  const upstreams =
    "text-info-foreground border-be-success text-guest-foreground bg-guest-surface bg-diff-addition " +
    "text-diff-deletion-foreground --info --color-red-400 --read-aloud-word --diff-modified-icon";
  for (const colour of [...values, ...palette, ...upstreams.split(" ")])
    expect(coloursIn(`x ${colour}/60 `)).toEqual([colour]);
  // Within a class's own value, where `_` stands for a space.
  for (const colour of ["#fff", "rgba(", "oklch(", "red", "White"])
    expect(coloursIn(`shadow-[0_0_0_1px_${colour},0,0)]`)).toEqual([colour]);
  for (const line of [
    "text-[red]",
    "text-[color:red]",
    "[color:red]",
    "bg-[color-mix(in_oklab,red)]",
    "[background:red]",
  ])
    expect(coloursIn(line), line).toEqual(["red"]);
  for (const line of ["[fill:black]", "[box-shadow:0_0_0_1px_black]"])
    expect(coloursIn(line), line).toEqual(["black"]);
  expect(coloursIn("bg-linear-[45deg,red,blue]")).toEqual(["red", "blue"]);
  expect(coloursIn("var(--appearance-contrast-target)")).toEqual(["--appearance-contrast-target"]);
  const themed = [
    "text-foreground bg-update-foreground/60 border-border bg-tracker-draft/10 var(--ring)",
    "server-info #chat toRgb( chart.color( color-mix(in srgb oklch(from var(--ring) l c h)",
    "text-[HighlightText] bg-[transparent] text-[12px] bg-[oklch(from_var(--ring)_l_c_h)]",
    "[mask-image:linear-gradient(to_right,transparent,black_1rem)] shadow-composer",
    "mask-[linear-gradient(black,transparent)] [-webkit-mask-image:linear-gradient(red,transparent)]",
    "data-[tone=red]:bg-accent [grid-area:main] bg-accent text-ring",
  ];
  for (const line of themed) expect(coloursIn(line), line).toEqual([]);
});

it("skips for want of upstream's tag only on a machine of one's own", () => {
  expect(tagIn(["Today that is `v1.2.3-nightly.4`, from"])).toBe("v1.2.3-nightly.4");
  expect(() => tagIn(["The fork sits on a Nightly."])).toThrow("names no tag");
  expect(hasTag("v0.0.0-none", {})).toBe(false);
  expect(() => hasTag("v0.0.0-none", { CI: "true" })).toThrow("v0.0.0-none");
  // Or git quotes a name such as `é.tsx` in a diff, and its lines are looked for in another file.
  expect(git("config", "core.quotePath")).toEqual(["false"]);
});

it("reads every line a diff adds, a single one too", () => {
  expect(addedLines("@@ -3 +7 @@ const one = 1;")).toEqual({ from: 7, count: 1 });
  expect(addedLines("@@ -3,2 +7,12 @@")).toEqual({ from: 7, count: 12 });
  expect(addedLines("@@ -3,2 +7,0 @@")).toEqual({ from: 7, count: 0 });
  expect(addedLines("+const one = 1;")).toBeNull();
});

// Skipped only in a local clone without upstream's tags (webSources.ts).
it.skipIf(!hasUpstream)("no line of ours brings a colour that no theme sets", () => {
  const coloursIn = finderOf(fixedVariables(STYLESHEETS.map(read).join("\n")));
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
