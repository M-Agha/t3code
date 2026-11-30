// Fork-only decision tracking on top of the verbatim session-kit parser in ./reply.ts and judge in ./judge.ts.
import type { Question } from "../types/index.d.ts";
import { withVerdict } from "./board-file.ts";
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
  askedQuestions,
  DECIDED_HEADING,
  labelMentions,
  Q_LINE,
  type Reply,
  readReply,
  settles,
  shapeOf,
  unreadExcerpts,
} from "./reply.ts";

export { FIND_SYSTEM, type Found, findPrompt, JUDGE_SYSTEM, parseFound, Q_LINE, readReply };

export interface QuestionParts {
  readonly keyWords: string;
  readonly question: string;
  readonly pick: string;
  readonly reason: string;
}

const LABEL_PREFIX = /^Q\d+[\s:,.)—–-]*/i;

/**
 * A question row's text as the contract's parts: session-kit's `shapeOf`, with "" for what it leaves out
 * (a fact question's pick and reason, a pick's reason), so the panels' Accept hides on an empty pick.
 * A line in no shape is its question alone, label off.
 */
export const splitQuestion = (text: string): QuestionParts => {
  const shape = shapeOf(text);
  if (shape === undefined) {
    const plain = text.replace(/\*\*/g, "").trim();
    return { keyWords: "", question: plain.replace(LABEL_PREFIX, ""), pick: "", reason: "" };
  }
  return {
    keyWords: shape.keys,
    question: shape.question,
    pick: shape.pick ?? "",
    reason: shape.reason ?? "",
  };
};

/** Whether `text` asks in session-kit's shape (key words and a question, with or without a pick): only such a text re-asks a known label. */
export const asksByPattern = (text: string): boolean => shapeOf(text) !== undefined;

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

// A fence line's run of backticks or tildes, and what follows it on the line.
const FENCE = /^\s*(`{3,}|~{3,})/;
const fenceOf = (text: string) => {
  const run = FENCE.exec(text)?.[1];
  return run === undefined ? undefined : { run, info: text.slice(text.indexOf(run) + run.length) };
};

// Each line with its number (from 1) and whether a fenced block holds it (a label there is an example).
// Fails open: only a fence a later line closes (same character, as long, bare) hides lines;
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
  return texts.map((text, index) => ({ lineNumber: index + 1, text, fenced: fenced.has(index) }));
};

// The reply as session-kit reads it here: the fork's fence rule first (numberedLines), which fails open
// where session-kit's runs an unclosed fence to the reply's end, so a question below a cut-off fence is
// still read. Lines a closed block holds, and every other fence line (it opens nothing here), are blank;
// the line count is kept, so a line's index still names it.
const fenceFree = (reply: string): string[] =>
  numberedLines(reply).map(({ text, fenced }) => (fenced || FENCE.test(text) ? "" : text));

/** The questions a reply asks by pattern (session-kit's `askedQuestions`), and its decided-without-asking bullets. */
export interface ReplyDecisions {
  readonly questions: ReadonlyArray<Asked & { readonly keys: string }>;
  readonly decidedWithoutAsking: ReadonlyArray<string>;
}

export const readReplyDecisions = (reply: string): ReplyDecisions => ({
  questions: askedQuestions(fenceFree(reply).join("\n")).asked,
  decidedWithoutAsking: decidedWithoutAsking(reply),
});

/** A reply's line that session-kit's `askedQuestions` names unread; `lineNumber` counts from 1. */
export interface LabelLine {
  readonly lineNumber: number;
  readonly label: string;
  readonly line: string;
  /** What the finder is sent for it: session-kit's `unreadExcerpts`, the line and a few below it. */
  readonly excerpt: string;
}

// A label line's text from its label on, without the list marker or bold marks before it.
const fromLabel = (line: Pick<LabelLine, "label" | "line">): string =>
  line.line.slice(line.line.indexOf(line.label));

/**
 * The lines session-kit's `askedQuestions` names unread (one per label, a bold lead-in included), each
 * located by its whole excerpt, in order: excerpts are slices of these same lines, so each is found. Ceiling:
 * an identical earlier slice session-kit passed over (a Decided bullet with the same lines below it) is
 * named instead; nothing but the line number differs then.
 */
export const unreadLabelLines = (reply: string): LabelLine[] => {
  const lines = fenceFree(reply);
  let from = 0;
  return unreadExcerpts(lines.join("\n")).map(({ label, text }) => {
    const span = text.split("\n").length;
    const at = lines.findIndex(
      (_, index) => index >= from && lines.slice(index, index + span).join("\n") === text,
    );
    from = at + 1;
    return { lineNumber: at + 1, label, line: lines[at]!.trim(), excerpt: text };
  });
};

/** The first line of `reply` that asks `label` by pattern, for a warning that points at it. */
export const askingLine = (
  reply: string,
  label: string,
): Pick<LabelLine, "lineNumber" | "line"> | undefined => {
  const lines = fenceFree(reply);
  const at = lines.findIndex((line) => shapeOf(line)?.label === label);
  return at === -1 ? undefined : { lineNumber: at + 1, line: lines[at]!.trim() };
};

/** Those of `lines` the finder is sent: whole excerpts from the first, as many as session-kit's `findPrompt` fits. */
export const sentToFinder = (lines: ReadonlyArray<LabelLine>): ReadonlyArray<LabelLine> =>
  lines.slice(0, findPrompt(lines.map((line) => line.excerpt)).sent);

/** A question the finder found, with the reply's line it is on (where the finder's row records it). */
export interface FoundQuestion extends Asked {
  readonly lineNumber: number;
}

/** What the finder's answer makes of a reply's unread label lines. */
export interface FinderReading {
  /** Questions it found, as rows' text, for the same upsert as the pattern's. */
  readonly questions: ReadonlyArray<FoundQuestion>;
  /** Label lines it gave no reading of: every one when it did not answer; else those it was not sent. */
  readonly unread: ReadonlyArray<LabelLine>;
}

// Text compared without bold marks, spacing or case: the finder gives "the question as one sentence".
const comparable = (text: string) =>
  text.replaceAll("**", "").replace(/\s+/g, " ").trim().toLowerCase();

// `found`: `parseFound`'s reading, undefined when the finder gave none. A label it was not sent is its
// invention and dropped, as session-kit drops it; a line it was sent and left out asks nothing. Ceiling:
// an indented line continuing a found question is dropped, where the pattern keeps it.
export const finderReading = (
  found: ReadonlyArray<Found> | undefined,
  lines: ReadonlyArray<LabelLine>,
): FinderReading => {
  if (found === undefined) return { questions: [], unread: lines };
  const seen = sentToFinder(lines);
  const questions = new Map<string, FoundQuestion>();
  for (const question of found) {
    const line = seen.find((sent) => sent.label === question.label);
    if (line === undefined) continue;
    // The reply's own line when it starts with the label and holds the finder's question, so a status line
    // ("Q7 is still open.") never stands for it. Else (a bold lead-in, "**Gate fix, Q6:**", or a line in
    // other words) the finder's key words and question.
    const own =
      Q_LINE.test(line.line) && comparable(fromLabel(line)).includes(comparable(question.text));
    questions.set(question.label, {
      label: question.label,
      text: own
        ? fromLabel(line)
        : `${question.label}${question.keys === "" ? "" : `, ${question.keys}`}: ${question.text}`,
      lineNumber: line.lineNumber,
    });
  }
  return {
    questions: [...questions.values()],
    unread: lines.filter((line) => !questions.has(line.label) && !seen.includes(line)),
  };
};

export interface OpenQuestion {
  readonly label: string;
  /**
   * The asking it belongs to, which "go with your picks" settles as a whole: the reply that asked it, or
   * for a question asked through t3_question, the run whose calls asked it (the call, from no run).
   */
  readonly turn: string;
  /** UTC ISO, which sorts as text. */
  readonly askedAt: string;
}

export interface Closing {
  readonly answered: ReadonlyArray<string>;
  readonly dropped: ReadonlyArray<string>;
}

// What a reply settles among this server's open-question rows: session-kit's `settles`, which reads the
// reply's `passing` labels too ("go with your picks except Q2" leaves Q2 open).
const settledBy = (reply: Reply, open: ReadonlyArray<OpenQuestion>): Closing => {
  const settled = settles(
    open.map((q) => ({ label: q.label, turn: q.turn, at: q.askedAt })),
    reply,
  );
  return {
    answered: settled.answered.map((q) => q.label),
    dropped: settled.dropped.map((q) => q.label),
  };
};

/** Labels a user message closes by the patterns alone: its explicit answers (session-kit's `readReply`). */
export const closingFor = (message: string, open: ReadonlyArray<OpenQuestion>): Closing =>
  settledBy(readReply(message), open);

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

// An answer as compared with an option or the pick: its first line, any case, no trailing punctuation or
// spaces. Also what makes two of an ask's options the same (toolAsks.ts), so each can be matched.
export const optionComparable = (text: string) =>
  (text.split("\n")[0] ?? "")
    .toLowerCase()
    .replace(/[\s.!;,]+$/, "")
    .replace(/\s+/g, " ")
    .trim();

// A bare assent to one question: it takes the pick.
const ASSENT = new Set(["yes", "y", "ok", "okay"]);
// More than one clause: "go with your picks, but Postgres for the cache" may except any question, which
// only the judge reads, so it records no pick. Ceiling: "yes to all your picks, thanks" records none either.
const CLAUSES = /[.!?;\n,]|\bbut\b/i;

/**
 * The option a message's answer to `label` chose, or null: its own part after the label, as an option's
 * label (`optionComparable`; the card's buttons draft `Q4: <label>`), searched first. Otherwise a bare
 * `Q4: yes`, or a message naming no label that is only "go with your picks", took `pick`.
 */
export const matchedOption = (
  message: string,
  label: string,
  options: ReadonlyArray<{ readonly label: string }>,
  pick: string,
): string | null => {
  const named = labelMentions(message).some((mention) => mention.labels.includes(label));
  const part = named
    ? answerPart(message, label).replace(LEADING_LABEL, "").replace(/^\s*:/, "")
    : message;
  const said = optionComparable(part);
  const option = options.find((option) => optionComparable(option.label) === said)?.label;
  if (option !== undefined) return option;
  const assented = named
    ? ASSENT.has(said)
    : readReply(message).turn === "answer" &&
      message.split(CLAUSES).filter((clause) => clause.trim() !== "").length === 1;
  return assented ? pick : null;
};

/** An open question with its text, which the judge reads. */
export interface JudgedQuestion extends OpenQuestion {
  readonly text: string;
}

/** A row as session-kit's board holds one: key words apart, the question with its pick as the text. */
const boardQuestion = (row: JudgedQuestion, id: number): Question => {
  const parts = splitQuestion(row.text);
  const pick =
    parts.pick === ""
      ? ""
      : ` My pick is ${parts.pick}${parts.reason === "" ? "" : `: ${parts.reason}`}`;
  return {
    id,
    label: row.label,
    keys: parts.keyWords,
    text: `${parts.question}${pick}`,
    turn: row.turn,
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
 * The judge's answer as a closing: its verdict, narrowed as the terminal narrows it (`scopeVerdict` only
 * removes labels), added to the message's explicit answers, which it never reverses (`withVerdict`);
 * undefined when the answer is not the asked JSON, and the caller falls back to `closingFor`.
 */
export const judgedClosing = (
  answer: string,
  open: ReadonlyArray<JudgedQuestion>,
  message: string,
  reply: string | undefined,
): Closing | undefined => {
  const verdict = scopeVerdict(
    parseVerdict(
      answer,
      open.map((q) => q.label),
    ),
    open.map(boardQuestion),
    message,
    reply,
  );
  return verdict === undefined
    ? undefined
    : settledBy(withVerdict(readReply(message), verdict), open);
};
