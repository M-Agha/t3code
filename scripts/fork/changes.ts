// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- A one-shot fork tool; synchronous Node APIs keep it small.
// What an upgrade added or changed, for the owner: a text that fits a phone, and a page with every
// commit between the last list they got and what runs now. GIT_DIR names a clone other than this one.
//   node scripts/fork/changes.ts <from> <to> [--page <file>] [--summary <file>]
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";

import { baseTagOf, fail, git, gitTry, lines } from "./git.ts";
import { lost } from "./losses.ts";

/** The groups in the page's order; every commit is in one. */
const GROUPS = {
  gone: "No longer in it",
  new: "New",
  changed: "Changed",
  back: "Taken back",
  ours: "Our own",
  fixed: "Fixed",
  faster: "Faster",
  phone: "Only in the phone apps, not in use here",
  undone: "Added and taken back again",
  hood: "Under the hood",
} as const;
type Group = keyof typeof GROUPS;
/** The groups a page shows opened: the few that need no search. */
const OPEN: ReadonlySet<string> = new Set(["gone", "new", "changed", "back", "ours"]);
/** Upstream's word at the head of a subject; any other word says that something changed. */
const KINDS: Readonly<Record<string, Group>> = {
  feat: "new",
  fix: "fixed",
  perf: "faster",
  revert: "back",
};
/** Upstream's names for its parts, where they say nothing to a reader; any other is shown as it is. */
const AREAS: Readonly<Record<string, string>> = {
  web: "the app",
  desktop: "the Mac app",
  server: "the server",
  clients: "every app",
  "client-runtime": "every app",
  shared: "app and server",
  contracts: "app and server",
  providers: "every agent",
  mobile: "phone apps",
  "mobile-nitro": "phone apps",
};
/**
 * Files that change nothing in what runs. A commit of these alone is under the hood, whatever its word.
 * Under a `src/` a folder named docs is a part of the app, and an .md file can be an agent's prompt.
 */
const UNSEEN =
  /\.(?:test|spec|story)\.|^(?!(?:.*\/)?src\/).*\.mdx?$|(?:^|\/)(?:stories|fixtures|tests?|__tests__)\/|^(?:\.|docs\/|scripts\/|evals\/|apps\/marketing\/)/;

interface Commit {
  readonly sha: string;
  /** It ran before and does not now. */
  readonly gone: boolean;
  readonly subject: string;
  /** Its own, the last in the brackets that end its subject; undefined: it has none. */
  readonly number: string | undefined;
  /** What a revert of it quotes: the subject without those brackets. */
  readonly title: string;
  /** What it says it takes back, each by its commit or its number; by its title where it names neither. */
  readonly reverts: ReadonlyArray<string>;
  readonly files: ReadonlyArray<string>;
}
interface Change {
  readonly sha: string;
  readonly group: Group;
  readonly area: string;
  readonly text: string;
}
interface Changes {
  readonly title: string;
  /** Newest first. */
  readonly all: ReadonlyArray<Change>;
}

/** The brackets that end a subject: its own number in the last, and before it those that a revert names. */
const ENDING = /(?: \((?:#\d+(?:, )?)+\))+$/;
const numbersIn = (subject: string): string[] => ENDING.exec(subject)?.[0].match(/#\d+/g) ?? [];
/**
 * Those a revert takes back, and its own: also at the end of what GitHub quotes, or one that stands before
 * its words. In a revert of a revert the last quote alone hides them, and what the first took back stays.
 */
const namedIn = (subject: string): string[] => [
  ...numbersIn(subject.replace(/"(?=[^"]*$)/, "")),
  ...(/(?<=^ revert(?:\([^)]*\))?!?: )#\d+(?= \()/i.exec(subject) ?? []),
];
const commitsOf = (range: string): Commit[] =>
  git(
    // The user's config must not quote a path, nor put a signature's check between two commits.
    "-c",
    "core.quotePath=false",
    "log",
    "--no-show-signature",
    "--topo-order",
    // A merge has the files that are as neither side had them, else none: what came in is listed itself.
    "--diff-merges=combined",
    "--name-only",
    // A message holds no NUL, and the blank before each part keeps two of them apart.
    "--format=%x00%x00%m%H%x00 %s%x00 %b%x00",
    range,
  )
    .split("\0\0")
    .slice(1)
    .map((record) => {
      const [head = "", subject = "", body = "", files = ""] = record.split("\0");
      const shas = [...body.matchAll(/^ ?This reverts commit ([0-9a-f]{40})/gm)];
      const number = numbersIn(subject).at(-1);
      const title = subject.trim().replace(ENDING, "");
      const named = [
        ...shas.map(([, sha = ""]) => sha),
        ...namedIn(subject).filter((one) => one !== number),
      ];
      const quoted = /^(?:Revert|revert(?:\([^)]*\))?!?:) "(.*)"$/.exec(title)?.[1];
      if (named.length === 0 && quoted !== undefined) named.push(quoted);
      return {
        sha: head.slice(1),
        gone: head.startsWith("<"),
        // git's own words for a revert, and for one of a revert, which adds the change anew.
        subject: subject
          .trim()
          .replace(/^Revert "(?:\w+(\([^)]*\))?!?: )?(.*)"/, "revert$1: $2")
          .replace(/^Reapply "(.*)"/, "$1"),
        number,
        title,
        reverts: /^ (?:\(fork\) )?revert\b/i.test(subject) ? named : [],
        files: lines(files.trim()),
      };
    });

/** The commits that were taken back in the same range, and those that did it: together they changed nothing. */
const undoneIn = (commits: ReadonlyArray<Commit>): Set<string> => {
  const undone = new Set<string>();
  // Newest first: a revert that was taken back itself leaves its commit in.
  for (const [at, { sha, reverts }] of commits.entries()) {
    if (undone.has(sha)) continue;
    const found = reverts.map((name) =>
      commits.find(
        (one, n) =>
          // Others may have the same title: it means the last one before the revert.
          one.sha === name || one.number === name || (n > at && one.title === name),
      ),
    );
    for (const one of found) if (one !== undefined) undone.add(one.sha);
    // One of several from before the range: the revert is a change of its own too.
    if (found.length > 0 && !found.includes(undefined)) undone.add(sha);
  }
  return undone;
};

/** The feature of each commit of ours, as FORK.md's table names it. */
const featuresAt = (ref: string): Map<string, string> =>
  new Map(
    [...(gitTry("show", `${ref}:FORK.md`) ?? "").matchAll(/^\| `(.+)` +\| (.+?) +\|$/gm)].map(
      ([, subject = "", feature = ""]) => [subject, feature],
    ),
  );

const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? "" : "s"}`;
/** The number of a Nightly. Of two on one commit git names either, and the newer is the one that runs. */
const buildOf = (tag: string): number =>
  Math.max(
    ...lines(git("tag", "--list", "v*-nightly.*", "--points-at", `${tag}^{commit}`)).map((one) =>
      Number(one.split(".").at(-1)),
    ),
  );
const changesBetween = (from: string, to: string): Changes => {
  const [old, base] = [baseTagOf(from), baseTagOf(to)];
  const range = `${from}...${to}`;
  const commits = commitsOf(range);
  const ours = new Set(lines(git("rev-list", range, `^${old}`, `^${base}`)));
  const now = commits.filter(({ gone }) => !gone);
  const undone = undoneIn(now);
  const features = featuresAt(to);
  const all = commits.map((commit): Change => {
    const { sha, subject } = commit;
    const [, type = "", scopes = "", said = subject] =
      /^(\w+)(?:\(([^)]*)\))?!?: (.+)$/.exec(subject) ?? [];
    const [, word = "", own = subject.replace(/^\(fork\) /, "")] =
      /^\(fork\) ([^:]+): (.+)$/.exec(subject) ?? [];
    const isOurs = ours.has(sha);
    const text = (isOurs ? own : said).replace(ENDING, "");
    const areas = new Set(scopes.split(",").map((scope) => AREAS[scope] ?? scope));
    const area = isOurs ? (features.get(subject) ?? word) : [...areas].join(", ");
    const groupOf = (): Group => {
      if (commit.gone) return "gone";
      if (undone.has(sha)) return "undone";
      if (area === AREAS["mobile"]) return "phone";
      if (commit.files.every((file) => UNSEEN.test(file))) return "hood";
      return isOurs ? "ours" : (KINDS[type] ?? "changed");
    };
    return {
      sha,
      group: groupOf(),
      area: area === "" ? "general" : area,
      text: text.charAt(0).toUpperCase() + text.slice(1),
    };
  });
  const mine = now.filter(({ sha }) => ours.has(sha)).length;
  const parts = [
    ...(now.length > mine ? [`${count(now.length - mine, "change")} from T3`] : []),
    ...(mine > 0 ? [`${count(mine, "change")} of our own`] : []),
    ...(commits.length > now.length
      ? [`${count(commits.length - now.length, "change")} no longer in it`]
      : []),
  ];
  return {
    title: `T3 Code build ${buildOf(base)} (${old === base ? "as before" : `before: ${buildOf(old)}`}): ${parts.length === 0 ? "nothing changed" : parts.join(", ")}`,
    all,
  };
};

/** What is wrong with a finished page: it must link each of git's commits, once. */
const listProblem = (page: string, commits: ReadonlyArray<string>): string | null => {
  const listed = [...page.matchAll(/\/commit\/([0-9a-f]{40})"/g)].map(([, sha = ""]) => sha);
  const [missing, extra] = [lost(commits, listed).length, lost(listed, commits).length];
  return missing + extra === 0
    ? null
    : `This list is incomplete: ${count(missing, "commit")} missing, ${extra} too many.`;
};

const urlOf = ({ sha }: Change): string => `https://github.com/M-Agha/t3code/commit/${sha}`;
const byArea = (changes: ReadonlyArray<Change>) =>
  [...Map.groupBy(changes, ({ area }) => area)].toSorted(
    ([, one], [, two]) => two.length - one.length,
  );
const groupsOf = (all: ReadonlyArray<Change>) =>
  Object.entries(GROUPS).flatMap(([group, label]) => {
    const changes = all.filter((change) => change.group === group);
    return changes.length === 0 ? [] : [{ group, label, changes }];
  });

// Anyone can write a subject of upstream's.
const html = (text: string): string => text.replace(/[&<>"]/g, (one) => `&#${one.charCodeAt(0)};`);
const pageOf = ({ title, all }: Changes): string =>
  [
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${html(title)}</title>`,
    "<style>:root{color-scheme:light dark;font:1rem/1.5 system-ui}body{max-width:44rem;margin:auto;padding:1rem}h1{font-size:1.25rem}h2{font-size:1rem;margin-block:1rem 0}summary{font-weight:600;padding-block:.75rem}ul{margin:0;padding-inline-start:1.25rem}li{padding-block:.375rem}a{color:inherit}</style>",
    `<h1>${html(title)}</h1>`,
    ...groupsOf(all).flatMap(({ group, label, changes }) => [
      `<details${OPEN.has(group) ? " open" : ""}><summary>${label}: ${changes.length}</summary>`,
      ...byArea(changes).flatMap(([area, some]) => [
        `<h2>${html(area)}</h2><ul>`,
        ...some.map((change) => `<li><a href="${urlOf(change)}">${html(change.text)}</a>`),
        "</ul>",
      ]),
      "</details>",
    ]),
  ].join("\n");

/** A line's commits, in the brackets at its end: `… (d9936e98250, ebfba787919)`. */
const CITED = / \(([0-9a-f]{7,40}(?:, [0-9a-f]{7,40})*)\)$/;
/**
 * What the words of a line may not hold: a link in any of Markdown's forms, a tag, an address, a commit
 * that nobody looked up. The client takes `https:` without slashes too, and `www\.` or `&#64;` for what
 * they stand for, and an address with `\-` in it. One that ends in a digit, as `x@1.0.0-rc.1`, it leaves
 * alone. `[…]:` gives a link its target only at a line's start, where its name may have begun on an earlier one.
 */
const FOREIGN =
  /\][([]|^(?:[\s\d>*+.)-]*\[)?(?:\\.|[^\\[\]])*\]:|<[a-z/!?]|<\S*@|https?:|\/\/\S|(?<![a-z0-9])www\.|[\w.+-]@[\w.\\-]*\.[\w\\-]*[a-z](?!\.?[a-z\d])|\((?=\d*[a-f])[0-9a-f]{7,40}\b|\\[.:/@]|&#?\w+;/i;
/** The heading over what an agent tried of the fork's own: no commit made that work. */
const TRIED = "**Checked, still works**";
/** A line in bold is no claim of its own, so these are all there are. */
const HEADINGS = new Set([...Object.values(GROUPS).map((label) => `**${label}**`), TRIED]);
/** An agent's lines with their commits as links, and what is wrong with them: each names what it tells of. */
const citedIn = (summary: string, all: ReadonlyArray<Change>) => {
  const cited = new Set<Change>();
  const problems: string[] = [];
  let [told, tried] = [0, 0];
  let heading = "";
  let empty = false;
  const closeHeading = (): void => {
    if (empty) problems.push(`no line below ${heading}`);
  };
  // The client ends a line at each of these.
  const written = summary.trim().split(/\r\n?|\n/);
  const said = written.map((line) => {
    if (line.trim() === "") return line;
    if (HEADINGS.has(line)) {
      closeHeading();
      empty = true;
      return (heading = line);
    }
    empty = false;
    const [ending = "", shas = ""] = (heading === TRIED ? null : CITED.exec(line)) ?? [];
    const words = line.slice(0, line.length - ending.length);
    if (!/\p{L}{2}/u.test(words)) problems.push(`no words in: ${line}`);
    const foreign = FOREIGN.exec(words)?.[0];
    if (foreign !== undefined)
      problems.push(`a link, a tag or a commit ("${foreign}") among the words of: ${line}`);
    if (heading === TRIED) {
      tried += 1;
      return line;
    }
    told += 1;
    if (ending === "") {
      problems.push(`no commit at the end of: ${line}`);
      return line;
    }
    const names = shas.split(", ");
    if (names.length > 5)
      problems.push(`${names.length} commits, and five are the most in: ${line}`);
    const links = names.map((sha) => {
      const [change, second] = all.filter((one) => one.sha.startsWith(sha));
      if (change === undefined || second !== undefined) problems.push(`${sha} is not in the list`);
      else if (change.group === "undone") problems.push(`${sha} was taken back again`);
      else cited.add(change);
      return change === undefined ? sha : `[${sha.slice(0, 7)}](${urlOf(change)})`;
    });
    return `${words} (${links.join(", ")})`;
  });
  closeHeading();
  return { said, cited, problems, told, tried };
};
/** What is wrong with the size of an agent's lines: the owner reads them on a phone, and reads little. */
const sizeProblems = (told: number, tried: number): string[] => [
  ...(told === 0 ? ["no line tells of a change"] : []),
  ...(told + tried > 10 ? [`${told + tried} lines, and ten are the most`] : []),
  ...(tried > 2 ? [`${tried} lines under ${TRIED}, and two are the most`] : []),
];

const markdown = (text: string): string => text.replace(/[\\[\]<*]/g, "\\$&");
/** How many areas a count names on a phone. */
const TOP = 5;
/** The text for the thread: an agent's lines, or what is new in upstream's words, then the rest as counts. */
const textOf = ({ title, all }: Changes, summary: string | null) => {
  const fresh = all.filter(({ group }) => group === "new");
  const news = fresh.map(({ text, sha }) => `- ${markdown(text)} (${sha})`);
  const own = summary ?? (news.length === 0 ? "" : ["**New**", ...news].join("\n"));
  const { said, cited, told, tried, ...found } = citedIn(own, all);
  // Upstream's own words are no claim of an agent's: they are escaped, and not held to its rules.
  const problems = summary === null ? [] : [...found.problems, ...sizeProblems(told, tried)];
  const rest = groupsOf(all.filter((change) => !cited.has(change))).map(
    ({ group, label, changes }) => {
      const areas = byArea(changes);
      const top = areas.slice(0, TOP).map(([area, some]) => `${markdown(area)} ${some.length}`);
      const other = areas.slice(TOP).flatMap(([, some]) => some).length;
      const split = [...top, ...(other === 0 ? [] : [`other ${other}`])].join(", ");
      return `- ${label}: ${changes.length}${areas.length === 1 || group === "hood" ? "" : ` (${split})`}`;
    },
  );
  const heading = own === "" ? "**Counted**" : "**The rest, counted**";
  const counted = rest.length === 0 ? [] : ["", heading, ...rest];
  return { text: [title, ...(own === "" ? [] : ["", ...said]), ...counted].join("\n"), problems };
};

const USAGE = "usage: changes.ts <from> <to> [--page <file>] [--summary <file>]";
const readArgs = () => {
  try {
    const { values, positionals } = NodeUtil.parseArgs({
      allowPositionals: true,
      options: { page: { type: "string" }, summary: { type: "string" } },
    });
    if (positionals.length === 2) return { ...values, ends: positionals };
  } catch (error) {
    fail(`${String(error)}\n${USAGE}`);
  }
  return fail(USAGE);
};
const main = (): void => {
  const { ends, page: file, summary } = readArgs();
  const [from = "", to = ""] = ends.map(
    (ref) =>
      gitTry("rev-parse", "--verify", "--quiet", `${ref}^{commit}`) ??
      fail(`no commit ${ref} in this clone`),
  );
  const changes = changesBetween(from, to);
  const page = pageOf(changes);
  const problem = listProblem(page, lines(git("rev-list", `${from}...${to}`)));
  if (file !== undefined)
    NodeFS.writeFileSync(
      file,
      problem === null ? page : page.replace("<h1>", () => `<p>${problem}</p><h1>`),
    );
  const lead = summary === undefined ? null : NodeFS.readFileSync(summary, "utf8");
  const { text, problems } = textOf(changes, lead);
  if (problems.length > 0) console.error(problems.join("\n"));
  else console.log(problem === null ? text : `${problem}\n\n${text}`);
  if (problems.length > 0 || problem !== null) process.exitCode = 1;
};

// Not `=== true`: a Node without it would do nothing and end with 0.
if (import.meta.main !== false) main();
