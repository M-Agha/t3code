// Fork: the page scripts/fork/measure.ts measures. The app's own main.tsx, on the tests' fake server,
// with as many threads, agents and artifacts as the owner has, every name invented.
import "../src/browserPolyfills";
import "../src/i18n/initializeI18n";
import { MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type {
  ThreadDecisionQuestion,
  ThreadDecisionsSnapshot,
} from "@t3tools/contracts/threadDecisions";

import { CODEX_PROVIDER, installFakeEnvironment, threadWithHistory } from "./fakeEnvironment";
import { answerStreamRpc } from "./forkEnvironment";
import type { ForkFakeThread } from "./forkFixtures";

const THREADS = 64;
const AGENTS = 1_176;
const TURNS = 100;
const ARTIFACTS = 30;

const projects = ["atlas", "harbor", "lumen"].map((title) => ({
  id: ProjectId.make(`project-${title}`),
  title,
}));
const WORDS = "retry queue login upload archive search invoice export banner cache session".split(
  " ",
);
const wordAt = (n: number) => WORDS[n % WORDS.length]!;
const title = (n: number) =>
  Array.from({ length: 3 + (n % 5) }, (_, word) => wordAt(n * 7 + word * 5)).join(" ");
/** A paragraph, a list and a code block, as most answers have. */
const answer = (n: number) => `The ${title(n)} is done.

- \`${wordAt(n)}.ts\` keeps the address through the sign-in
- the **${wordAt(n + 3)}** case is covered as well

\`\`\`ts
export const ${wordAt(n)} = (value: string, limit = ${n}) => value.trim().slice(0, limit);
\`\`\`

A failed upload is kept until the server has answered it, and a restart asks for it again.`;

const thread = (n: number): ForkFakeThread => {
  const base = threadWithHistory(`measured-${n}`, n === 0 ? TURNS : 1);
  return {
    ...base,
    title: title(n),
    inProject: projects[n % projects.length]!.id,
    items: base.items.map((item, at) =>
      item.type === "assistant_message" ? { ...item, text: answer(at) } : item,
    ),
  };
};
const agent = (n: number): ForkFakeThread => ({
  ...threadWithHistory(`agent-${n}`, 1),
  title: title(n),
  delegateOf: ThreadId.make(`measured-${n % THREADS}`),
});
installFakeEnvironment(
  [
    ...Array.from({ length: THREADS }, (_, n) => thread(n)),
    ...Array.from({ length: AGENTS }, (_, n) => agent(n)),
  ],
  { acceptCommands: true, extraProjects: projects, providers: [CODEX_PROVIDER] },
);
/** One open question with all a card can hold, as long as the owner's are. */
const QUESTION: ThreadDecisionQuestion = {
  label: "Q1",
  keyWords: title(4),
  question: `The export cannot carry the **archive**. Which way should I build into the daily \`sync\`: ${title(11)} (a trial now, for everyone next year), ${title(17)} (paid, and it lists the archive), or ${title(23)}, which works today?`,
  pick: title(11),
  reason: title(6),
  sourceMessageId: MessageId.make("measured-ask"),
  askedAt: "2026-03-17T19:12:28.000Z",
  state: "open",
  answerText: null,
  answerMessageId: null,
  resolvedAt: null,
  settledByAgent: false,
  origin: "tool",
  options: [11, 17, 23].map((n) => ({ label: title(n), detail: answer(n).split("\n")[2] })),
  context: answer(3),
  blocks: `The ${title(8)}`,
  oneWay: false,
  matchedOption: null,
  askedInRun: null,
  askedInRunReply: null,
  settledHow: null,
  staleAfter: null,
};
answerStreamRpc<ThreadDecisionsSnapshot>(WS_METHODS.threadDecisionsSubscribe, {
  threadId: ThreadId.make("measured-0"),
  questions: [QUESTION],
  decidedWithoutAsking: [],
  openCount: 1,
  parked: [],
  parkedOpenCount: 0,
  artifacts: Array.from({ length: ARTIFACTS }, (_, n) => ({
    id: `artifact-${n}`,
    url: `https://claude.ai/artifact/artifact-${n}`,
    title: title(n + 9),
    description: n % 3 ? title(n + 2) : null,
    mentionedOnly: false,
    updatedAt: "2026-03-17T19:12:28.000Z",
    linkedByUser: false,
    type: { kind: "page", format: "markdown" },
    notFoundAt: null,
  })),
  artifactCount: ARTIFACTS,
  hiddenArtifacts: [],
  hiddenArtifactCount: 0,
  lastTypedMessageRead: null,
  readBackCount: 0,
  readBack: null,
  pinned: [],
  unreadLines: [],
});
localStorage.setItem(
  "t3code:client-settings:v1",
  JSON.stringify({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    ...JSON.parse(localStorage.getItem("measure:settings") ?? "{}"),
  }),
);
export const startup = import("../src/main").then((main) => main.startup);
