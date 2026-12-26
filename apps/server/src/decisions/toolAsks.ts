// Fork-only: what t3_question's `ask` and `decided` take from an agent, checked here, at the trust boundary,
// with errors that say what to change (FORK.md, "Asked through t3_question").

import { optionComparable, splitQuestion } from "@t3tools/shared/sessionKit/decisions";

/** One question as an agent asks it through `ask`. */
export interface ToolAskQuestion {
  readonly key: string;
  readonly question: string;
  readonly context?: string | undefined;
  readonly options?:
    | ReadonlyArray<{ readonly label: string; readonly detail?: string | undefined }>
    | undefined;
  readonly pick: string;
  readonly reason: string;
  readonly blocks?: string | undefined;
  readonly oneWay?: boolean | undefined;
  /** A re-ask of a question this thread's agent asked through `ask` before. */
  readonly label?: string | undefined;
  /** Plain words for the catch-up page (`headlineOf`). */
  readonly headline?: string | undefined;
  /** Labels of this thread's open questions this one replaces; each closes as replaced by it. */
  readonly replaces?: ReadonlyArray<string> | undefined;
}

const ASK_LIMITS = {
  questions: 10,
  keyLength: 40,
  questionLength: 1000,
  contextLength: 1200,
  options: { min: 2, max: 5 },
  optionLabelLength: 40,
  optionDetailLength: 300,
  pickLength: 200,
  reasonLength: 500,
  blocksLength: 200,
  decidedItems: 20,
  decidedLength: 300,
} as const;

const WORDS = /\S+/g;
// The global rule's own phrase: in a question it would end the question where the judge splits it.
const MY_PICK = /\bmy pick is\b/i;

const blank = (text: string) => text.trim() === "";
// The row's text is one line in the reply shape (`askedText`), and the judge reads one question per line;
// only `context` may run to several.
const multiline = (text: string) => /[\r\n]/.test(text);
// The reply shape splits a pick from its reason at a colon and a space (reply.ts shapeOf), so only that is
// refused in a pick or an option label: "08:00" or a URL reads back whole. Tested as shapeOf reads it, with
// every `**` removed, so "**Option A:** Postgres" is refused. The key words allow no colon at all
// (shapeOf's head takes them up to the first one).
const splitsShape = (text: string) => /:(?:\s|$)/.test(text.replaceAll("**", ""));

// As shapeOf reads a line: bold marks dropped, spaces collapsed; only a different split is refused.
const plain = (text: string) => text.replaceAll("**", "").replace(/\s+/g, " ").trim();
const readsBack = (q: ToolAskQuestion) => {
  const asked = trimmedAsk(q);
  const read = splitQuestion(askedText("Q1", asked));
  return (
    plain(read.keyWords) === plain(asked.key) &&
    plain(read.question) === plain(asked.question) &&
    plain(read.pick) === plain(asked.pick)
  );
};

/** Every problem with `questions`, one per line, or undefined when there is none. */
export const askProblem = (questions: ReadonlyArray<ToolAskQuestion>): string | undefined => {
  if (questions.length === 0 || questions.length > ASK_LIMITS.questions) {
    return `questions: give 1 to ${ASK_LIMITS.questions}.`;
  }
  const problems: string[] = [];
  const labels = new Set<string>();
  const replaced = new Set<string>();
  questions.forEach((q, index) => {
    const at = `questions[${index}]`;
    const before = problems.length;
    const words = q.key.match(WORDS)?.length ?? 0;
    if (words < 2 || words > 3 || /[:\n]/.test(q.key) || q.key.length > ASK_LIMITS.keyLength) {
      problems.push(
        `${at}.key: two or three words, one line, no colon, at most ${ASK_LIMITS.keyLength} characters ("table name").`,
      );
    }
    if (
      blank(q.question) ||
      multiline(q.question) ||
      q.question.length > ASK_LIMITS.questionLength
    ) {
      problems.push(
        `${at}.question: one question that stands alone, on one line (more goes in context), at most ${ASK_LIMITS.questionLength} characters.`,
      );
    } else if (MY_PICK.test(q.question)) {
      problems.push(`${at}.question: leave out "My pick is"; give the pick and reason as fields.`);
    }
    if (
      q.context !== undefined &&
      (blank(q.context) || q.context.length > ASK_LIMITS.contextLength)
    ) {
      problems.push(`${at}.context: omit it, or at most ${ASK_LIMITS.contextLength} characters.`);
    }
    if (
      blank(q.pick) ||
      q.pick.length > ASK_LIMITS.pickLength ||
      splitsShape(q.pick) ||
      multiline(q.pick)
    ) {
      problems.push(
        `${at}.pick: your recommended answer, one line with no colon followed by a space or at its end, at most ${ASK_LIMITS.pickLength} characters.`,
      );
    }
    if (blank(q.reason) || multiline(q.reason) || q.reason.length > ASK_LIMITS.reasonLength) {
      problems.push(
        `${at}.reason: why the pick, one line, at most ${ASK_LIMITS.reasonLength} characters.`,
      );
    }
    if (
      q.blocks !== undefined &&
      (blank(q.blocks) || multiline(q.blocks) || q.blocks.length > ASK_LIMITS.blocksLength)
    ) {
      problems.push(
        `${at}.blocks: omit it, or say what waits on the answer in one line of at most ${ASK_LIMITS.blocksLength} characters.`,
      );
    }
    if (q.label !== undefined) {
      if (labels.has(q.label))
        problems.push(`${at}.label: ${q.label} is asked twice in this call.`);
      labels.add(q.label);
    }
    // The row's text is read back by the judge and the re-ask check (askedText): a pick or question the reply
    // shape would split elsewhere ("my **pick** is" or "my  pick is" in the question, a bold-only pick) is refused.
    if (problems.length === before && !readsBack(q)) {
      problems.push(
        `${at}: the line "Q<n>, <key>: <question> My pick is <pick>: <reason>" would read back as another pick or question; keep "my pick is" out of the question, however written, and give the pick in words.`,
      );
    }
    q.replaces?.forEach((label, replacesIndex) => {
      if (replaced.has(label)) {
        problems.push(`${at}.replaces[${replacesIndex}]: ${label} is named twice in this call.`);
      }
      replaced.add(label);
    });
    if (q.options === undefined) return;
    const { min, max } = ASK_LIMITS.options;
    if (q.options.length < min || q.options.length > max) {
      problems.push(`${at}.options: give ${min} to ${max}, or none.`);
      return;
    }
    const seen = new Set<string>();
    q.options.forEach((option, optionIndex) => {
      const where = `${at}.options[${optionIndex}]`;
      if (
        blank(option.label) ||
        option.label.length > ASK_LIMITS.optionLabelLength ||
        splitsShape(option.label) ||
        multiline(option.label)
      ) {
        problems.push(
          `${where}.label: one line, no colon followed by a space or at its end, at most ${ASK_LIMITS.optionLabelLength} characters.`,
        );
      }
      // Folded as an answer is matched to an option (`matchedOption`), or the later one could never be chosen.
      const folded = optionComparable(option.label);
      if (seen.has(folded)) {
        problems.push(
          `${where}.label: "${option.label}" reads as an earlier option (case, spacing and trailing punctuation do not count); change its words.`,
        );
      }
      seen.add(folded);
      if (
        option.detail !== undefined &&
        (blank(option.detail) || option.detail.length > ASK_LIMITS.optionDetailLength)
      ) {
        problems.push(
          `${where}.detail: omit it, or at most ${ASK_LIMITS.optionDetailLength} characters.`,
        );
      }
    });
    if (!blank(q.pick) && !q.options.some((option) => option.label.trim() === q.pick.trim())) {
      problems.push(`${at}.pick: must be one of the options' labels, as written there.`);
    }
  });
  // After every question: a label this call asks again would be closed and reopened in one call.
  for (const label of replaced) {
    if (labels.has(label))
      problems.push(`replaces: ${label} is asked in this call; it cannot be replaced by it.`);
  }
  return problems.length === 0 ? undefined : problems.join("\n");
};

/** A choice as `decided` takes it: its text alone, as every session before the catch-up page sends it. */
export type ToolDecidedItem =
  | string
  | { readonly text: string; readonly headline?: string | undefined };

/** The page cuts a headline to two lines; past this it is no headline. */
const HEADLINE_LENGTH = 200;

/**
 * An agent's plain words for a question, a choice or a pull request, as they are stored: one line, null for
 * none. A poor one is trimmed, never refused: it must not cost the user the question it came with.
 */
export const headlineOf = (headline: string | undefined): string | null =>
  headline?.replace(/\s+/g, " ").trim().slice(0, HEADLINE_LENGTH) || null;

/** The choices as they are stored. */
export const trimmedDecided = (items: ReadonlyArray<ToolDecidedItem>) =>
  items.map((item) =>
    typeof item === "string"
      ? { text: item.trim(), headline: null }
      : { text: item.text.trim(), headline: headlineOf(item.headline) },
  );

/** Every problem with `decided`'s items, or undefined when there is none. */
export const decidedProblem = (items: ReadonlyArray<ToolDecidedItem>): string | undefined => {
  if (items.length === 0 || items.length > ASK_LIMITS.decidedItems) {
    return `items: give 1 to ${ASK_LIMITS.decidedItems}.`;
  }
  const problems = items.flatMap((item, index) => {
    const text = typeof item === "string" ? item : item.text;
    return blank(text) || text.length > ASK_LIMITS.decidedLength || text.includes("\n")
      ? [
          `items[${index}]: one line saying what you chose, at most ${ASK_LIMITS.decidedLength} characters.`,
        ]
      : [];
  });
  return problems.length === 0 ? undefined : problems.join("\n");
};

/**
 * A question trimmed as it is stored: every text field, and each option, the pick's first, then the rest in
 * the agent's order. That is the order the card numbers them for its keys, so the judge's "(options: 1. …)"
 * and `list` number them alike ("the first one").
 */
export const trimmedAsk = (q: ToolAskQuestion) => {
  const pick = q.pick.trim();
  const options =
    q.options?.map((option) => ({
      label: option.label.trim(),
      ...(option.detail === undefined ? {} : { detail: option.detail.trim() }),
    })) ?? null;
  return {
    key: q.key.trim().replace(/\s+/g, " "),
    question: q.question.trim(),
    context: q.context?.trim() ?? null,
    options:
      options === null
        ? null
        : [
            ...options.filter((option) => option.label === pick),
            ...options.filter((option) => option.label !== pick),
          ],
    pick,
    reason: q.reason.trim(),
    blocks: q.blocks?.trim() ?? null,
    oneWay: q.oneWay === true,
    headline: headlineOf(q.headline),
  };
};

/**
 * The row's `text`, in the reply shape, so the judge, the rules and `list` read a tool-asked question as
 * they read a reply's. The validation keeps it splittable: no colon in the key, none followed by a space in
 * the pick, and no "My pick is" in the question.
 */
export const askedText = (label: string, q: ReturnType<typeof trimmedAsk>) =>
  `${label}, ${q.key}: ${q.question} My pick is ${q.pick}: ${q.reason}`;

/** The key words and question of a row `askedText` wrote, read back by position: its parts are stored apart. */
export const askedParts = (label: string, text: string, pick: string, reason: string) => {
  const head = `${label}, `;
  const tail = ` My pick is ${pick}: ${reason}`;
  const keyEnd = text.indexOf(": ", head.length);
  return {
    keyWords: text.slice(head.length, keyEnd),
    question: text.slice(keyEnd + 2, text.length - tail.length),
  };
};
