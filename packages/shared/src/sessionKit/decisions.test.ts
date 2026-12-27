import { describe, expect, it } from "vite-plus/test";

import {
  answerPart,
  askingLine,
  closingFor,
  decidedWithoutAsking,
  finderReading,
  judgedClosing,
  type JudgedQuestion,
  matchedOption,
  pickNamed,
  readReplyDecisions,
  sentToFinder,
  splitQuestion,
  type OpenQuestion,
  parseWithdrawn,
  unreadLabelLines,
  withdrawalCandidates,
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

  // session-kit's askedQuestions: a shaped line asks wherever it stands, and a fact question (no pick),
  // a list marker and a lowercase "my pick is" are shapes.
  it("reads every shaped line, a fact question, a list marker and a lowercase pick included", () => {
    const read = readReplyDecisions(
      [
        "- Q4, merge: Merge now? my pick is yes.",
        "",
        "That is the last one.",
        "",
        "Q5, cluster: What is it called?",
      ].join("\n"),
    );
    expect(read.questions).toEqual([
      { label: "Q4", keys: "merge", text: "Q4, merge: Merge now? my pick is yes." },
      { label: "Q5", keys: "cluster", text: "Q5, cluster: What is it called?" },
    ]);
  });

  it("reads an inline decided-without-asking line after the block", () => {
    expect(
      decidedWithoutAsking("Q1, a: b? My pick is c: d.\n\n**Decided without asking:** used pnpm"),
    ).toEqual(["used pnpm"]);
  });
});

describe("matchedOption", () => {
  const options = [{ label: "Postgres" }, { label: "SQLite" }];
  const chose = (message: string) => matchedOption(message, "Q6", options, "SQLite");
  it("reads the option a question's own part names, as the card's buttons draft it", () => {
    expect(chose("Q6: Postgres")).toBe("Postgres");
    expect(chose("q6: postgres.\nQ7: no")).toBe("Postgres");
    expect(chose("Q5: yes\nQ6: SQLite!")).toBe("SQLite");
    expect(chose("Q6: Postgres, but only on main")).toBeNull();
  });
  it("takes the pick on an assent to the question or to the picks", () => {
    expect(chose("Q6: yes")).toBe("SQLite");
    expect(chose("go with your picks")).toBe("SQLite");
    expect(chose("Q6: no")).toBeNull();
  });
  it("records no pick for a real answer that names no option", () => {
    expect(
      chose("Q6: I was thinking of doing both and being able to switch easily between the two."),
    ).toBeNull();
  });
  it("reads an option that says yes as that option, not as an assent to the pick", () => {
    const yesNo = [{ label: "Yes" }, { label: "No" }];
    expect(matchedOption("Q7: Yes", "Q7", yesNo, "No")).toBe("Yes");
    expect(matchedOption("Q7: ok", "Q7", yesNo, "No")).toBe("No");
  });
  it("records no pick for the picks taken with an exception the judge reads", () => {
    expect(chose("Go with your picks.")).toBe("SQLite");
    expect(chose("go with your picks, but Postgres for the cache")).toBeNull();
  });
  it("reads a message naming no label only when it says an option exactly", () => {
    expect(chose("Postgres")).toBe("Postgres");
    expect(chose("Postgres would be better")).toBeNull();
    expect(chose("Q7: Postgres")).toBeNull();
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
    // A fact question: key words and question, and no pick, so the panels offer no Accept.
    [
      "Q5, cluster: What is it called?",
      { keyWords: "cluster", question: "What is it called?", pick: "", reason: "" },
    ],
    // A list marker, and a lowercase pick with no reason.
    [
      "- Q6, merge: Merge now? my pick is yes.",
      { keyWords: "merge", question: "Merge now?", pick: "yes", reason: "" },
    ],
  ])("splits %s", (text, parts) => {
    expect(splitQuestion(text)).toEqual(parts);
  });
});

describe("askingLine", () => {
  // Q118 on the work Mac: the label listed first with no pick, then asked with one; the warning names the
  // line with the pick, so the stored line is held to the same check when it is shown (pickNamed).
  it("names the line asking the label with the question's pick", () => {
    const reply = [
      "Asked:",
      "- **Q1, cache database:** Which database should the cache use?",
      "",
      "Q1, cache database: Which one? My pick is Postgres: it scales.",
    ].join("\n");
    const [, question] = readReplyDecisions(reply).questions;
    expect(askingLine(reply, question!)).toEqual({
      lineNumber: 4,
      line: "Q1, cache database: Which one? My pick is Postgres: it scales.",
    });
  });

  it("keeps a pick wrapped onto the next line in what it names", () => {
    const reply = [
      "Done.",
      "",
      "Q1, cache database: Which one?",
      "My pick is Postgres: it scales.",
    ].join("\n");
    const [question] = readReplyDecisions(reply).questions;
    const line = askingLine(reply, question!);
    expect(line?.lineNumber).toBe(3);
    expect(pickNamed(line!.line)).toBe("Postgres");
  });
});

describe("closingFor", () => {
  const open: OpenQuestion[] = [
    { label: "Q3", turn: "m1", askedAt: "2026-01-01T00:00:00.000Z" },
    { label: "Q6", turn: "m1", askedAt: "2026-01-01T00:00:00.000Z" },
    { label: "Q4", turn: "m2", askedAt: "2026-01-02T00:00:00.000Z" },
    { label: "Q5", turn: "m2", askedAt: "2026-01-02T00:00:00.000Z" },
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
    // Only an explicit form answers: a label in passing is the judge's.
    ["a label in passing closes nothing", "Why Q4?", [], []],
    // `passing` reaches settles: the sweep spares a label the message names in passing.
    ["your picks spare a label named in passing", "go with your picks except Q5", ["Q4"], []],
    // An answer that opens by asking to be told more is the judge's too (reply.ts ASKS_MORE, LEAD-475).
    ["a label asking to be told more closes nothing", "Q4: Explain further", [], []],
    ["a label asking why closes nothing", "Q4: why?", [], []],
    // A label whose own colon ends its line has its answer on the next line, so an ask there is the judge's.
    [
      "a label alone on its line, then an ask under it, closes nothing",
      "Q4:\nexplain further",
      [],
      [],
    ],
    ["a bare label closes nothing", "Q4: ", [], []],
    ["a label alone on its line, then an answer under it, closes it", "Q4:\nmerge it", ["Q4"], []],
    // A code block or a quote under a bare label is its answer, though the reader leaves those lines out.
    ["a label over only a code block closes it", "Q4:\n```sql\nselect 1\n```", ["Q4"], []],
    ["a label over only a quote closes it", "Q4: \n> use the old table", ["Q4"], []],
    // "yes to Q3" names Q3: the label above it is left open, not answered with those words.
    ["a label that only says yes to another closes that one", "Q4:\nyes to Q3", ["Q3"], []],
    ["the same on one line", "Q4: yes to Q3", ["Q3"], []],
    [
      "a paste under a label that does not open its line closes nothing",
      "Not sure about Q4:\n> use it",
      [],
      [],
    ],
    ["a pasted doubt closes nothing", "Q4:\n> not sure", [], []],
    ["a quoted question over a real answer closes it", "Q4:\n> Merge now?\nyes", ["Q4"], []],
    [
      "a quoted question over a yes to another closes that one",
      "Q4:\n> Merge now?\nyes to Q5",
      ["Q5"],
      [],
    ],
    ["the same with a doubt closes neither", "Q4: yes to Q3, not sure", [], []],
    // Listed labels borrow the last one's doubt with its assent, on the assent path as after a colon.
    ["listed labels with a doubtful assent close nothing", "Q3 and Q4 yes, not sure", [], []],
    [
      "an assent leading listed labels, then a doubt, closes nothing",
      "yes to Q3 and Q4, not sure",
      [],
      [],
    ],
    [
      "a comma list led by an assent, then a doubt, closes nothing",
      "yes to Q3, Q4, not sure",
      [],
      [],
    ],
    [
      "an ask word as a verb opening a real answer goes to the judge too",
      "Q4: explain the second option, then go with it",
      [],
      [],
    ],
    [
      "a real answer that matches no option still closes",
      "Q4: I was thinking of doing both and being able to switch easily between the two.",
      ["Q4"],
      [],
    ],
  ])("%s", (_name, message, answered, dropped) => {
    expect(closingFor(message, open)).toEqual({ answered, dropped });
  });
});

describe("judgedClosing", () => {
  const open: JudgedQuestion[] = [
    {
      label: "Q4",
      turn: "m2",
      askedAt: "2026-01-02T00:00:00.000Z",
      text: "Q4, rename: Rename it? My pick is yes: clearer.",
    },
    {
      label: "Q5",
      turn: "m2",
      askedAt: "2026-01-02T00:00:00.000Z",
      text: "Q5, merge: Merge the PR? My pick is yes: green.",
    },
  ];

  it("adds the judge's verdict to the explicit answers and never reverses one", () => {
    expect(
      judgedClosing(
        '{"answered":["Q5"],"dropped":["Q4"]}',
        open,
        "Q4: yes, and merge it",
        undefined,
      ),
    ).toEqual({ answered: ["Q4", "Q5"], dropped: [] });
    expect(judgedClosing("no JSON", open, "Q4: yes", undefined)).toBeUndefined();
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
    "Q9 needs the cache flushed first.",
    "",
    "Q8, last: Ship? My pick is yes: ready.",
  ].join("\n");

  // session-kit's `unread` replaces the fork's own scan: one line per label, a bold lead-in included, a
  // status line that lists labels ("Q3 is still open.") left out.
  it("names the lines session-kit leaves unread, a bold lead-in included, by line", () => {
    expect(readReplyDecisions(reply).questions.map((q) => q.label)).toEqual(["Q7", "Q8"]);
    expect(unreadLabelLines(reply)).toEqual([
      {
        lineNumber: 3,
        label: "Q6",
        line: "**Gate fix, Q6:** keep the gate?",
        excerpt: "**Gate fix, Q6:** keep the gate?\n\nQ3 is still open.\n",
      },
      {
        lineNumber: 7,
        label: "Q9",
        line: "Q9 needs the cache flushed first.",
        excerpt: "Q9 needs the cache flushed first.\n\nQ8, last: Ship? My pick is yes: ready.",
      },
    ]);
    expect(unreadLabelLines("As Q4 decided, done.")).toEqual([]);
  });

  // Sol's P3 (PR #29): a line repeated from a Decided section is located by its whole excerpt, so the
  // warning names the occurrence session-kit left unread, not the earlier bullet.
  it("names the unread occurrence of a line a Decided section repeats", () => {
    const repeated = [
      "**Decided without asking**",
      "- Q7 waits on the backup.",
      "",
      "Next:",
      "- Q7 waits on the backup.",
      "- then the gate.",
    ].join("\n");
    expect(unreadLabelLines(repeated).map((line) => [line.label, line.lineNumber])).toEqual([
      ["Q7", 5],
    ]);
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
    expect(unreadLabelLines(fenced).map((line) => line.label)).toEqual(["Q6"]);
    expect(readReplyDecisions(fenced).questions).toEqual([]);
  });

  // Fable's P2 (PR #28, round 2): the fork's fence rule fails open, where session-kit's runs a fence it
  // never sees closed to the reply's end, so the question after one is still read.
  const ASKING = "Q7, deploy: Deploy now? My pick is yes: ready.";
  it.each([
    // The block below it must not pair with it, which would make the question code.
    ["a one-line fence", ["```sh pnpm i```", ASKING, "", "```", "pnpm test", "```", "Done."]],
    ["a fence never closed", ["Install it:", "```", "pnpm i", ASKING, "", "Done."]],
    [
      "a four-backtick block holding a three-backtick line",
      ["````md", "```", "Q8, sample: Example? My pick is a: b.", "````", ASKING, "", "Done."],
    ],
  ])("reads the question after %s", (_, lines) => {
    expect(readReplyDecisions(lines.join("\n")).questions.map((q) => q.text)).toEqual([ASKING]);
  });

  // Sol's P2 (PR #28, round 2): a real unread Q7 calls the finder; its listing a fenced sample adds nothing.
  it("records no question from a fenced sample the finder lists", () => {
    const sampled = [
      "Q7: deploy now?",
      "",
      "The shape, for reference:",
      "```",
      "Q8, sample: Example? My pick is a: b.",
      "```",
      "",
      "Done.",
    ].join("\n");
    const lines = unreadLabelLines(sampled);
    expect(lines.map((line) => line.label)).toEqual(["Q7"]);
    const reading = finderReading(
      [
        { label: "Q7", keys: "deploy", text: "Deploy now?" },
        { label: "Q8", keys: "sample", text: "Example?" },
      ],
      lines,
    );
    expect(reading.questions).toEqual([{ label: "Q7", text: "Q7: deploy now?", lineNumber: 1 }]);
  });

  // Sol's P1 (PR #28): a line of the label that does not hold the finder's question never stands for it.
  it("records what the finder lists in the reply's own words, else in its own", () => {
    const reading = finderReading(
      [
        { label: "Q6", keys: "gate fix", text: "Keep the gate?" },
        { label: "Q9", keys: "cache", text: "Flush the cache first?" },
        { label: "Q12", keys: "made up", text: "Invented?" },
      ],
      unreadLabelLines(reply),
    );
    // A bold lead-in, and a status line in other words, take the finder's words; Q12 was never sent.
    expect(reading).toEqual({
      questions: [
        { label: "Q6", text: "Q6, gate fix: Keep the gate?", lineNumber: 3 },
        { label: "Q9", text: "Q9, cache: Flush the cache first?", lineNumber: 7 },
      ],
      unread: [],
    });
    const own = finderReading(
      [{ label: "Q9", keys: "cache", text: "needs the cache flushed first" }],
      unreadLabelLines(reply),
    );
    // Q6, sent and left out, was read as asking nothing.
    expect(own).toEqual({
      questions: [{ label: "Q9", text: "Q9 needs the cache flushed first.", lineNumber: 7 }],
      unread: [],
    });
  });

  it("leaves every label line unread when the finder gave no answer", () => {
    expect(
      finderReading(undefined, unreadLabelLines(reply)).unread.map((line) => line.label),
    ).toEqual(["Q6", "Q9"]);
  });

  // session-kit's findPrompt sends whole excerpts from the first, each cut to 600 characters, within
  // 4000; a line whose excerpt did not fit stays unread whatever the finder says.
  it("warns of the lines whose excerpts the finder was not sent", () => {
    const long = Array.from({ length: 9 }, (_, n) => `Q${n + 1} ${"x".repeat(700)}`).join("\n\n");
    const lines = unreadLabelLines(long);
    expect(lines).toHaveLength(9);
    expect(sentToFinder(lines).map((line) => line.label)).toEqual([
      "Q1",
      "Q2",
      "Q3",
      "Q4",
      "Q5",
      "Q6",
    ]);
    expect(finderReading([], lines).unread.map((line) => line.label)).toEqual(["Q7", "Q8", "Q9"]);
  });
});

describe("withdrawalCandidates", () => {
  const OPEN = ["Q557", "Q558", "Q574", "Q6", "Q4", "Q5", "Q7"];
  it.each([
    ["Q558 is withdrawn: the cache moved.", ["Q558"]],
    ["Asked it again below: this replaces Q574.", ["Q574"]],
    ["Skipped the migration, dropping Q557.", ["Q557"]],
    ["Q574 was superseded by the new plan.", ["Q574"]],
    ["Q574 is moot now.", ["Q574"]],
    ["Q574 is no longer needed.", ["Q574"]],
    ["Q574 is cancelled.", ["Q574"]],
    // The model tells a conditional from a withdrawal: the prefilter passes it on.
    ["If Q574 is withdrawn, the build skips the cache.", ["Q574"]],
    // Opening with a label and a comma or colon, but withdrawing: no re-ask.
    ["Q4, Q5 and Q6 are all moot now.", ["Q6", "Q4", "Q5"]],
    ["Q4, which I asked earlier, is withdrawn.", ["Q4"]],
    ["- **Q4:** withdrawn; no longer needed.", ["Q4"]],
    // The replacing question is never a candidate.
    ["Q4: withdrawn, superseded by Q7.", ["Q4"]],
    ["Q4 is withdrawn in favour of Q7.", ["Q4"]],
  ])("passes %j on", (reply, labels) => {
    expect(withdrawalCandidates(reply, OPEN)).toEqual({ labels, sentences: [reply] });
  });

  it.each([
    "Q574 is still open.",
    "See Q574 for the cache.",
    "I won't drop Q574 yet.",
    // A label of no open question here (another thread's, or closed).
    "Q900 is withdrawn: it belongs elsewhere.",
    // Q6 is not Q60.
    "Q60 is moot.",
    // A re-ask, unshaped or shaped, is no withdrawal.
    "Q574: should the cache stay now that the old flow is gone?",
    "Q4: should we replace the cache?",
    "Q4: should we cancel the migration?",
    "Q4: is the old flow moot?",
    "- **Q574, cache plan:** Is the old flow superseded? My pick is yes: it is gone.",
    "```\nQ558 is withdrawn: an example.\n```",
  ])("passes %j by", (reply) => {
    expect(withdrawalCandidates(reply, OPEN)).toEqual({ labels: [], sentences: [] });
  });

  it.each(["Q7 replaces Q4.", "Q7 supersedes Q4."])(
    "never offers the replacing question in %j: only the one it replaces",
    (reply) => {
      expect(withdrawalCandidates(reply, ["Q7"])).toEqual({ labels: [], sentences: [] });
      expect(withdrawalCandidates(reply, ["Q4", "Q7"])).toEqual({
        labels: ["Q4"],
        sentences: [reply],
      });
    },
  );

  it("leaves out a label the same reply asks again, though another sentence withdraws it", () => {
    expect(withdrawalCandidates("Q558 is withdrawn.\n\nQ558: which cache, then?", OPEN)).toEqual({
      labels: [],
      sentences: [],
    });
  });
});

describe("parseWithdrawn", () => {
  const SENTENCES = ["Q558 is withdrawn: the cache moved.", "If Q574 is withdrawn, skip it."];
  const LABELS = [{ label: "Q558" }, { label: "Q574" }];
  it("keeps the reply's own sentence for a label it names", () => {
    expect(
      parseWithdrawn(
        '```json\n[{"label":"Q558","sentence":"q558 is  withdrawn"}]\n```',
        LABELS,
        SENTENCES,
      ),
    ).toEqual([{ label: "Q558", sentence: "Q558 is withdrawn: the cache moved." }]);
  });

  it("drops a label it was not sent, a quote in no sentence naming it, and an empty quote", () => {
    expect(
      parseWithdrawn(
        JSON.stringify([
          { label: "Q9", sentence: "Q558 is withdrawn" },
          { label: "Q574", sentence: "Q558 is withdrawn" },
          { label: "Q558", sentence: " " },
        ]),
        LABELS,
        SENTENCES,
      ),
    ).toEqual([]);
  });

  it("is undefined for an answer that is not the asked list", () => {
    expect(parseWithdrawn("Q558 is withdrawn.", LABELS, SENTENCES)).toBeUndefined();
    expect(parseWithdrawn('{"label":"Q558"}', LABELS, SENTENCES)).toBeUndefined();
  });
});
