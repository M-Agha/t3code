import { describe, expect, it } from "vite-plus/test";

import {
  answerPart,
  closingFor,
  decidedWithoutAsking,
  finderReading,
  readReplyDecisions,
  sentToFinder,
  splitQuestion,
  type OpenQuestion,
  unreadLabelLines,
} from "./decisions.ts";

const REPLY = [
  "Done the migration.",
  "",
  "**Decided without asking**",
  "- Kept the old index: dropping it needs a rebuild.",
  "- Named the table `fork_x`,",
  "  matching the fork prefix.",
  "",
  "Q4, follow continuation: Resume the run? My pick is yes: the log shows it stopped cleanly.",
  "",
  "Q5, table name: Rename it? My pick is no: nothing reads it yet.",
].join("\n");

describe("readReplyDecisions", () => {
  it("reads the trailing Q-block and the decided-without-asking bullets before it", () => {
    const read = readReplyDecisions(REPLY);
    expect(read.questions.map((q) => q.label)).toEqual(["Q4", "Q5"]);
    expect(read.decidedWithoutAsking).toEqual([
      "Kept the old index: dropping it needs a rebuild.",
      "Named the table `fork_x`, matching the fork prefix.",
    ]);
  });

  it.each([
    "Q6, Q7 and Q15 are still open.",
    "Q4 (remove the 19, keep the rest), Q6 (the index) and Q8 (the docs) are still open.",
  ])("does not read %s as asking its first label", (status) => {
    const read = readReplyDecisions(
      `Q17, next project: Which one? My pick is #2: daily use.\n\n${status}`,
    );
    expect(read.questions.map((q) => q.label)).toEqual(["Q17"]);
  });

  it("reads an inline decided-without-asking line after the block", () => {
    expect(
      decidedWithoutAsking("Q1, a: b? My pick is c: d.\n\n**Decided without asking:** used pnpm"),
    ).toEqual(["used pnpm"]);
  });
});

describe("splitQuestion", () => {
  it.each([
    [
      "Q4, follow continuation: Resume the run? My pick is yes: the log shows it stopped cleanly.",
      {
        keyWords: "follow continuation",
        question: "Resume the run?",
        pick: "yes",
        reason: "the log shows it stopped cleanly.",
      },
    ],
    [
      "**Q2, db path:** Move it? My pick is **keep**: nothing else reads it.",
      { keyWords: "db path", question: "Move it?", pick: "keep", reason: "nothing else reads it." },
    ],
    ["Q3: Should I push?", { keyWords: "", question: "Should I push?", pick: "", reason: "" }],
  ])("splits %s", (text, parts) => {
    expect(splitQuestion(text)).toEqual(parts);
  });
});

describe("closingFor", () => {
  const open: OpenQuestion[] = [
    { label: "Q3", sourceMessageId: "m1", askedAt: "2026-01-01T00:00:00.000Z" },
    { label: "Q6", sourceMessageId: "m1", askedAt: "2026-01-01T00:00:00.000Z" },
    { label: "Q4", sourceMessageId: "m2", askedAt: "2026-01-02T00:00:00.000Z" },
    { label: "Q5", sourceMessageId: "m2", askedAt: "2026-01-02T00:00:00.000Z" },
  ];

  it.each([
    ["a clarification without a label closes nothing", "What does the log say?", [], []],
    ["a label answers it", "Q4: yes", ["Q4"], []],
    ["lower case labels count", "yes to q4", ["Q4"], []],
    ["not a decision drops it", "Q4: not a decision", [], ["Q4"]],
    ["a label nobody asked closes nothing", "Q9: yes", [], []],
    ["your picks settles the newest asking reply only", "go with your picks", ["Q4", "Q5"], []],
    [
      "a dropped label leaves the picks for the rest",
      "go with your picks, but Q5 is not a decision",
      ["Q4"],
      ["Q5"],
    ],
    [
      "one answer per line closes each label, across replies",
      "Q4: yes\nQ5: not a decision\nQ6: no",
      ["Q4", "Q6"],
      ["Q5"],
    ],
    ["a bare not a decision drops the newest reply's rest", "not a decision", [], ["Q4", "Q5"]],
  ])("%s", (_name, message, answered, dropped) => {
    expect(closingFor(message, open)).toEqual({ answered, dropped });
  });
});

describe("answerPart", () => {
  it("cuts a message into each label's answer, up to the next label it names", () => {
    const message = "Why is it here? q5: Yes Q6: No, keep it\nand rename it";
    expect(answerPart(message, "Q5")).toBe("q5: Yes");
    expect(answerPart(message, "Q6")).toBe("Q6: No, keep it\nand rename it");
  });

  it("keeps labels joined by and or commas together, and a range as one", () => {
    expect(answerPart("Q3 and Q4: yes. Q5: no", "Q3")).toBe("Q3 and Q4: yes.");
    expect(answerPart("Q3, Q4: yes. Q5: no", "Q4")).toBe("Q4: yes.");
    expect(answerPart("Q3-Q5: not a decision", "Q4")).toBe("Q3-Q5: not a decision");
  });

  it("runs on past a label cited inside the answer", () => {
    expect(answerPart("Q28: Same as Q27, but smaller. Q29: no", "Q28")).toBe(
      "Q28: Same as Q27, but smaller.",
    );
  });

  it("starts where a label opens its answer, not where another answer cites it, and never joins lines", () => {
    const message = "Q3: Same as Q4\nQ4: yes\nQ5: no";
    expect(answerPart(message, "Q3")).toBe("Q3: Same as Q4");
    expect(answerPart(message, "Q4")).toBe("Q4: yes");
    expect(answerPart(message, "Q5")).toBe("Q5: no");
  });

  it("is the whole message when the label is not named", () => {
    expect(answerPart("  Go with your picks  ", "Q4")).toBe("Go with your picks");
  });
});

describe("finderReading", () => {
  const reply = [
    "- **Q7, push fork/main:** Force-push it? My pick is yes: the backup is pushed.",
    "",
    "**Gate fix, Q6:** keep the gate?",
    "",
    "Q3 is still open.",
    "",
    "I'll wait for your answer.",
    "",
    "Q8, last: Ship? My pick is yes: ready.",
  ].join("\n");
  const asked = readReplyDecisions(reply).questions;

  it("names the label lines the pattern left unread, by line, and none mid-sentence", () => {
    expect(asked.map((q) => q.label)).toEqual(["Q8"]);
    expect(unreadLabelLines(reply, asked)).toEqual([
      {
        lineNumber: 1,
        start: 0,
        label: "Q7",
        line: "- **Q7, push fork/main:** Force-push it? My pick is yes: the backup is pushed.",
      },
      { lineNumber: 5, start: 114, label: "Q3", line: "Q3 is still open." },
    ]);
    expect(reply.slice(114)).toMatch(/^Q3 is still open\./);
    expect(unreadLabelLines("As Q4 decided, done.", [])).toEqual([]);
  });

  it("names no label line inside a fenced code block", () => {
    const fenced = [
      "The rule's shape:",
      "```",
      "Q4, follow continuation: Resume the run? My pick is resume: it stopped cleanly.",
      "```",
      "~~~text",
      "Q5 is still open.",
      "~~~",
      "Q6 is recorded.",
      "",
      "Done.",
    ].join("\n");
    expect(unreadLabelLines(fenced, []).map((line) => line.label)).toEqual(["Q6"]);
  });

  // Fable's P2 (PR #28, round 2): the skip fails open; a fence that is not closed hides nothing below it.
  const ASKING = "Q7, deploy: Deploy now? My pick is yes: ready.";
  it.each([
    // The block below it must not pair with it, which would make the question code.
    ["a one-line fence", ["```sh pnpm i```", ASKING, "", "```", "pnpm test", "```", "Done."]],
    ["a fence never closed", ["Install it:", "```", "pnpm i", ASKING, "", "Done."]],
    [
      "a four-backtick block holding a three-backtick line",
      ["````md", "```", "Q8, sample: Example? My pick is a: b.", "````", ASKING, "", "Done."],
    ],
  ])("names the question line after %s", (_, lines) => {
    expect(unreadLabelLines(lines.join("\n"), []).map((line) => [line.label, line.line])).toEqual([
      ["Q7", ASKING],
    ]);
  });

  // Sol's P2 (PR #28, round 2): a real unread Q7 calls the finder; its listing a fenced sample adds nothing.
  it("records no question from a fenced sample the finder lists", () => {
    const reply = [
      "Q7, deploy: Deploy now? My pick is yes: ready.",
      "",
      "The shape, for reference:",
      "```",
      "Q8, sample: Example? My pick is a: b.",
      "```",
      "",
      "Done.",
    ].join("\n");
    const lines = unreadLabelLines(reply, []);
    expect(lines.map((line) => line.label)).toEqual(["Q7"]);
    const reading = finderReading(
      [
        { label: "Q7", keys: "deploy", text: "Deploy now?" },
        { label: "Q8", keys: "sample", text: "Example?" },
      ],
      reply,
      [],
      lines,
    );
    expect(reading.questions.map((question) => question.label)).toEqual(["Q7"]);
    // A non-line mention outside a fence still names a label: the bold lead-in keeps its question.
    const lead = "- **Gate fix, Q6 and Q7:** keep the gate, and deploy?\n\nDone.";
    expect(
      finderReading([{ label: "Q6", keys: "gate fix", text: "Keep the gate?" }], lead, [], [])
        .questions,
    ).toEqual([{ label: "Q6", text: "Q6, gate fix: Keep the gate?", lineNumber: 1 }]);
  });

  it("records what the finder lists in the reply's own words, else in its own", () => {
    const reading = finderReading(
      [
        { label: "Q7", keys: "push fork/main", text: "Force-push it?" },
        { label: "Q6", keys: "gate fix", text: "Keep the gate?" },
        { label: "Q8", keys: "last", text: "Ship?" },
      ],
      reply,
      asked,
      unreadLabelLines(reply, asked),
    );
    // Q8 is the pattern's; Q3, left out, was read as asking nothing.
    expect(reading).toEqual({
      questions: [
        {
          label: "Q7",
          text: "Q7, push fork/main:** Force-push it? My pick is yes: the backup is pushed.",
          lineNumber: 1,
        },
        { label: "Q6", text: "Q6, gate fix: Keep the gate?", lineNumber: 3 },
      ],
      unread: [],
    });
    expect(splitQuestion(reading.questions[0]!.text)).toMatchObject({
      keyWords: "push fork/main",
      pick: "yes",
    });
  });

  it("leaves every label line unread when the finder gave no answer", () => {
    expect(
      finderReading(undefined, reply, asked, unreadLabelLines(reply, asked)).unread.map(
        (line) => line.label,
      ),
    ).toEqual(["Q7", "Q3"]);
  });

  // Sol's P1 (PR #28): a status line of the same label below the asking line must not become the row.
  it("records a question from the line that asks it, not a later line of its label", () => {
    const twice = [
      "Q7, deploy: Deploy now? My pick is yes: ready.",
      "",
      "Done.",
      "",
      "Q7 is still open.",
    ].join("\n");
    const none = readReplyDecisions(twice).questions;
    expect(none).toEqual([]);
    const lines = unreadLabelLines(twice, none);
    const asking = "Q7, deploy: Deploy now? My pick is yes: ready.";
    // The finder's question matches the asking line; in other words, the shaped line is still taken.
    for (const text of ["Deploy now?", "Should it be deployed now?"]) {
      const [question] = finderReading(
        [{ label: "Q7", keys: "deploy", text }],
        twice,
        none,
        lines,
      ).questions;
      expect(question).toEqual({ label: "Q7", text: asking, lineNumber: 1 });
      expect(splitQuestion(question!.text)).toMatchObject({
        keyWords: "deploy",
        question: "Deploy now?",
        pick: "yes",
      });
    }
    // With no line that asks it, the finder's own words, never the status line.
    const status = "Q7, deploy: Deploy now?\n\nDone.\n\nQ7 is still open.";
    const statusLines = unreadLabelLines(status, []);
    expect(
      finderReading([{ label: "Q7", keys: "deploy", text: "Ship it?" }], status, [], statusLines)
        .questions,
    ).toEqual([{ label: "Q7", text: "Q7, deploy: Ship it?", lineNumber: 5 }]);
  });

  // Sol's P1 (PR #28, round 2): a status line above the asking line repeats the finder's question text.
  it("records a question from its shaped line when a status line above holds the same text", () => {
    const reply = [
      "Q7, deploy: Deploy now? remains open.",
      "Q7, deploy: Deploy now? My pick is yes: ready.",
      "",
      "I'll wait.",
    ].join("\n");
    const lines = unreadLabelLines(reply, []);
    expect(lines.map((line) => line.lineNumber)).toEqual([1, 2]);
    const [question] = finderReading(
      [{ label: "Q7", keys: "deploy", text: "Deploy now?" }],
      reply,
      [],
      lines,
    ).questions;
    expect(question).toEqual({
      label: "Q7",
      text: "Q7, deploy: Deploy now? My pick is yes: ready.",
      lineNumber: 2,
    });
    expect(splitQuestion(question!.text)).toMatchObject({ keyWords: "deploy", pick: "yes" });
  });

  it("drops a label the finder lists that the reply's tail never names", () => {
    expect(
      finderReading(
        [{ label: "Q12", keys: "made up", text: "Invented?" }],
        reply,
        asked,
        unreadLabelLines(reply, asked),
      ).questions,
    ).toEqual([]);
  });

  // Fable's P3 (PR #28): "Q4:" occurs inside a longer tail line, but its own line was never sent.
  it("tells the lines the finder saw by their position, not their text", () => {
    const long = ["Q4:", "x".repeat(5000), "Q42: as Q4: said, done.", "", "That's all."].join("\n");
    const lines = unreadLabelLines(long, []);
    expect(lines.map((line) => line.label)).toEqual(["Q4", "Q42"]);
    expect(sentToFinder(long, lines).map((line) => line.label)).toEqual(["Q42"]);
    expect(finderReading([], long, [], lines).unread.map((line) => line.label)).toEqual(["Q4"]);
  });
});
