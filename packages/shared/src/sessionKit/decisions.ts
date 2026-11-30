// Fork-only decision tracking on top of the verbatim session-kit parser in ./reply.ts and judge in ./judge.ts.
import type { Question } from "../types/index.d.ts";
import {
  FIND_SYSTEM,
  type Found,
  findPrompt,
  JUDGE_SYSTEM,
  judgePrompt,
  parseFound,
  parseVerdict,
  scopeVerdict,
} from "./judge.ts";
import {
  type Asked,
  DECIDED_HEADING,
  labelMentions,
  Q_LINE,
  readReply,
  settles,
  trailingQuestions,
} from "./reply.ts";

export { FIND_SYSTEM, type Found, findPrompt, JUDGE_SYSTEM, parseFound, Q_LINE, readReply };

export interface QuestionParts {
  readonly keyWords: string;
  readonly question: string;
  readonly pick: string;
  readonly reason: string;
}

// The global rule's shape: `Q<n>, <key words>: <question> My pick is <pick>: <reason>`.
const SHAPED = /^Q\d+,\s*([^:]+?):\s+(.+?)\s+My pick is\s+(.+?):\s+(.+)$/is;
const LABEL_PREFIX = /^Q\d+[\s:,.)—–-]*/i;

export const splitQuestion = (text: string): QuestionParts => {
  const plain = text.replace(/\*\*/g, "").trim();
  const shaped = SHAPED.exec(plain);
  if (shaped !== null) {
    const [, keyWords = "", question = "", pick = "", reason = ""] = shaped;
    return { keyWords: keyWords.trim(), question: question.trim(), pick: pick.trim(), reason };
  }
  return { keyWords: "", question: plain.replace(LABEL_PREFIX, ""), pick: "", reason: "" };
};

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/;

/** The bullets under a reply's last "Decided without asking" heading, before or after its Q-block. */
export const decidedWithoutAsking = (reply: string): string[] => {
  const lines = reply.replace(/\s+$/, "").split("\n");
  const at = lines.findLastIndex((line) => DECIDED_HEADING.test(line));
  if (at === -1) return [];
  const items: string[] = [];
  // The heading's own line may carry the first choice: "**Decided without asking:** x".
  const inline = lines[at]!.replace(DECIDED_HEADING, "")
    .replace(/^\**:?\**\s*\**\s*/, "")
    .trim();
  if (inline) items.push(inline);
  for (const line of lines.slice(at + 1)) {
    if (Q_LINE.test(line)) break;
    const bullet = BULLET.exec(line);
    if (bullet) {
      items.push(bullet[1]!.trim());
    } else if (/^\s+\S/.test(line) && items.length > 0) {
      items[items.length - 1] = `${items.at(-1)} ${line.trim()}`;
    } else if (line.trim() !== "") {
      break;
    }
  }
  return items.filter((item) => item !== "");
};

export interface ReplyDecisions {
  readonly questions: ReadonlyArray<Asked>;
  readonly decidedWithoutAsking: ReadonlyArray<string>;
}

export const readReplyDecisions = (reply: string): ReplyDecisions => ({
  questions: trailingQuestions(reply),
  decidedWithoutAsking: decidedWithoutAsking(reply),
});

/** A reply's line that starts with a label (session-kit's `Q_LINE`); `lineNumber` counts from 1. */
export interface LabelLine {
  readonly lineNumber: number;
  /** Where the line starts in the reply: whether the finder saw it is a matter of position. */
  readonly start: number;
  readonly label: string;
  readonly line: string;
}

/** A label line's text from its label on, without the list marker or bold marks before it. */
export const fromLabel = (line: Pick<LabelLine, "label" | "line">): string =>
  line.line.slice(line.line.indexOf(line.label));

// A fence line's run of backticks or tildes, and what follows it on the line.
const FENCE = /^\s*(`{3,}|~{3,})/;
const fenceOf = (text: string) => {
  const run = FENCE.exec(text)?.[1];
  return run === undefined ? undefined : { run, info: text.slice(text.indexOf(run) + run.length) };
};

// Each line with its number (from 1), start, and whether a fenced block holds it (a label there is an
// example). Fails open: only a fence a later line closes (same character, as long, bare) hides lines;
// "```sh pnpm i```" opens none (CommonMark). Ceiling: O(n²) scan per unclosed opener; replies are short.
const numberedLines = (reply: string) => {
  const texts = reply.split("\n");
  const closes = (text: string, open: string) => {
    const fence = fenceOf(text);
    return (
      fence !== undefined &&
      fence.run[0] === open[0] &&
      fence.run.length >= open.length &&
      fence.info.trim() === ""
    );
  };
  const fenced = new Set<number>();
  let closed = -1;
  for (const [open, text] of texts.entries()) {
    const fence = open > closed ? fenceOf(text) : undefined;
    if (fence === undefined || (fence.run[0] === "`" && fence.info.includes("`"))) continue;
    const close = texts.findIndex((later, index) => index > open && closes(later, fence.run));
    if (close === -1) continue;
    for (let index = open; index <= close; index++) fenced.add(index);
    closed = close;
  }
  let start = 0;
  return texts.map((text, index) => {
    const line = { lineNumber: index + 1, start, text, fenced: fenced.has(index) };
    start += text.length + 1;
    return line;
  });
};

/**
 * The reply's lines that start with a label the pattern's reading (`asked`) did not return: a question
 * above a prose line, a status line ("Q4 is still open"), a typo. Each sends the reply to the finder.
 * None inside a closed fenced code block (`numberedLines`).
 */
export const unreadLabelLines = (reply: string, asked: ReadonlyArray<Asked>): LabelLine[] => {
  const read = new Set(asked.map((question) => question.label));
  const lines: LabelLine[] = [];
  for (const { lineNumber, start, text, fenced } of numberedLines(reply)) {
    const label = fenced ? undefined : Q_LINE.exec(text)?.[1];
    if (label !== undefined && !read.has(label)) {
      lines.push({ lineNumber, start, label, line: text.trim() });
    }
  }
  return lines;
};

// Where the tail `findPrompt` sends starts in the reply: the prompt is that tail in a fixed frame, which
// is what `findPrompt("")` gives.
const finderWindowStart = (reply: string) =>
  reply.length - (findPrompt(reply).length - findPrompt("").length);

/**
 * Those of `lines` the finder is sent whole, by position: a short line ("Q4:") also occurs inside a
 * longer one in the tail, so a text match would count it seen.
 */
export const sentToFinder = (reply: string, lines: ReadonlyArray<LabelLine>): LabelLine[] => {
  const from = finderWindowStart(reply);
  return lines.filter((line) => line.start >= from);
};

/** A question the finder found, with the reply's line it is on (where the finder's row records it). */
export interface FoundQuestion extends Asked {
  readonly lineNumber: number;
}

/** What the finder's answer makes of a reply the pattern read as `asked`. */
export interface FinderReading {
  /** Questions it found that the pattern did not, as rows' text, for the same upsert as the pattern's. */
  readonly questions: ReadonlyArray<FoundQuestion>;
  /** Label lines it gave no reading of: every one when it did not answer; else those outside its window. */
  readonly unread: ReadonlyArray<LabelLine>;
}

// Text compared without bold marks, spacing or case: the finder gives "the question as one sentence".
const comparable = (text: string) =>
  text.replaceAll("**", "").replace(/\s+/g, " ").trim().toLowerCase();

// `found`: `parseFound`'s reading, undefined when the finder gave none; `lines`: the reply's label lines
// that sent it (`unreadLabelLines`, less those the caller knows can change nothing). A label it leaves out
// asks nothing (as the terminal takes it) unless its line lies before the tail `findPrompt` sends.
// Ceiling: an indented line continuing a found question is dropped, where the pattern keeps it.
export const finderReading = (
  found: ReadonlyArray<Found> | undefined,
  reply: string,
  asked: ReadonlyArray<Asked>,
  lines: ReadonlyArray<LabelLine>,
): FinderReading => {
  if (found === undefined) return { questions: [], unread: lines };
  const from = finderWindowStart(reply);
  const seen = new Set(sentToFinder(reply, lines));
  // The last line of the tail naming each label, for a question with no label line of its own. A fenced
  // line names none: its label is an example, as in unreadLabelLines.
  const named = new Map<string, number>();
  for (const { lineNumber, start, text, fenced } of numberedLines(reply)) {
    if (start < from || fenced) continue;
    for (const mention of labelMentions(text)) {
      for (const label of mention.labels) named.set(label, lineNumber);
    }
  }
  const read = new Set(asked.map((question) => question.label));
  const questions = new Map<string, FoundQuestion>();
  for (const question of found) {
    const mentioned = named.get(question.label);
    // A label the tail does not name is the finder's invention.
    if (read.has(question.label) || mentioned === undefined) continue;
    // The reply's own line that asks it, so a status line of its label ("Q7 is still open.", or one that
    // repeats the question) never stands for it: a shaped line holding the finder's question, else any
    // line holding it, else a shaped one. With none (a bold lead-in, "**Gate fix, Q6:**", or a line in
    // other words), the finder's own words.
    const own = [...seen].filter((line) => line.label === question.label);
    const holds = (line: LabelLine) =>
      comparable(fromLabel(line)).includes(comparable(question.text));
    const shaped = (line: LabelLine) => splitQuestion(fromLabel(line)).pick !== "";
    const asking =
      own.find((line) => holds(line) && shaped(line)) ?? own.find(holds) ?? own.find(shaped);
    questions.set(
      question.label,
      asking === undefined
        ? {
            label: question.label,
            text: `${question.label}${question.keys === "" ? "" : `, ${question.keys}`}: ${question.text}`,
            lineNumber: mentioned,
          }
        : { label: question.label, text: fromLabel(asking), lineNumber: asking.lineNumber },
    );
  }
  return {
    questions: [...questions.values()],
    unread: lines.filter((line) => !questions.has(line.label) && !seen.has(line)),
  };
};

export interface OpenQuestion {
  readonly label: string;
  readonly sourceMessageId: string;
  /** UTC ISO, which sorts as text. */
  readonly askedAt: string;
}

export interface Closing {
  readonly answered: ReadonlyArray<string>;
  readonly dropped: ReadonlyArray<string>;
}

/** Labels a user message closes: session-kit's `settles`, over this server's open-question rows. */
export const closingFor = (message: string, open: ReadonlyArray<OpenQuestion>): Closing => {
  const settled = settles(
    open.map((q) => ({ label: q.label, turn: q.sourceMessageId, at: q.askedAt })),
    readReply(message),
  );
  return {
    answered: settled.answered.map((q) => q.label),
    dropped: settled.dropped.map((q) => q.label),
  };
};

// A label or range at the start of a stretch, what may join two labels one answer covers, and what
// follows a label that opens its own answer.
const LEADING_LABEL = /^Q\d+(?:\s*(?:[-\u2013\u2014]|\bto\b|\bthrough\b)\s*Q\d+)?/i;
// Same-line only: a newline between two labels ends the first's answer, it does not join them.
const JOINER = /^[ \t,&/]*(?:\b(?:and|or)\b)?[ \t,&/]*$/i;
const OPENS_ANSWER = /^\s*:/;

/**
 * A label's answer: from where it opens one (`Q6: …`, else its first mention) to the next label that
 * opens its own; labels joined by "and" or commas on one line share it ("Q3 and Q4: yes"), and a cited
 * label ("Same as Q27") neither ends it nor starts its own. The whole message when it names no label.
 */
export const answerPart = (message: string, label: string): string => {
  const mentions = labelMentions(message);
  const after = (index: number) => message.slice(index).replace(LEADING_LABEL, "");
  const named = mentions.findIndex((mention) => mention.labels.includes(label));
  if (named === -1) return message.trim();
  const opening = mentions.findIndex(
    (mention) => mention.labels.includes(label) && OPENS_ANSWER.test(after(mention.index)),
  );
  const at = opening === -1 ? named : opening;
  let next = at + 1;
  for (; next < mentions.length; next += 1) {
    const between = message.slice(mentions[next - 1]!.index, mentions[next]!.index);
    if (JOINER.test(between.replace(LEADING_LABEL, ""))) continue;
    if (OPENS_ANSWER.test(after(mentions[next]!.index))) break;
  }
  return message.slice(mentions[at]!.index, mentions[next]?.index ?? message.length).trim();
};

/** An open question with its text, which the judge reads. */
export interface JudgedQuestion extends OpenQuestion {
  readonly text: string;
}

/** A row as session-kit's board holds one: key words apart, the question with its pick as the text. */
const boardQuestion = (row: JudgedQuestion, id: number): Question => {
  const parts = splitQuestion(row.text);
  return {
    id,
    label: row.label,
    keys: parts.keyWords,
    text:
      parts.pick === ""
        ? parts.question
        : `${parts.question} My pick is ${parts.pick}: ${parts.reason}`,
    turn: row.sourceMessageId,
    at: row.askedAt,
    state: "open",
  };
};

/** The judge's input, as the terminal builds it: the open questions, the last reply when known, the message. */
export const judgeInput = (
  open: ReadonlyArray<JudgedQuestion>,
  reply: string | undefined,
  message: string,
): string => judgePrompt(open.map(boardQuestion), reply, message);

/**
 * The judge's answer as a closing, narrowed as the terminal narrows it (`scopeVerdict` only removes
 * labels); undefined when the answer is not the asked JSON, and the caller falls back to `closingFor`.
 */
export const judgedClosing = (
  answer: string,
  open: ReadonlyArray<JudgedQuestion>,
  message: string,
  reply: string | undefined,
): Closing | undefined =>
  scopeVerdict(
    parseVerdict(
      answer,
      open.map((q) => q.label),
    ),
    open.map(boardQuestion),
    message,
    reply,
  );
