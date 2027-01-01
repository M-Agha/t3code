import { IsoDateTime, MessageId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
} from "@t3tools/contracts/orchestratorMcp";
import {
  THREAD_PARKED_TEXT_MAX_LENGTH,
  ThreadDecisionLabel,
  ThreadDecisionOption,
  ThreadDecisionOrigin,
  ThreadDecisionState,
  ThreadParkedKindWord,
  ThreadParkedText,
} from "@t3tools/contracts/threadDecisions";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";

import * as ThreadDecisions from "../../../decisions/ThreadDecisions.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Fork: the thread tools upstream does not have (FORK.md, "Asked through t3_question", "Parked items",
// "Pinned messages"). ThreadToolkit serves them last, in this order.

const commandTool = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    SecureRandom.SecureRandom,
  ],
};

const ParkTool = Tool.make("t3_park", {
  ...commandTool,
  description:
    "Park one item in the user's Parked tab of this thread, for later: `agent` (words to send you later) or `me` (for the user). Only what the user asked to set aside, or a follow-up worth their attention later. Never a status update, a placeholder, filler while you wait, or your own task list. Only the main thread parks, never a side chat; a delegated child puts follow-ups in its report to its parent.",
  parameters: Schema.Struct({
    // The older names stay accepted: `prompt` is `agent`, `todo` and `later` are `me` (parkKind).
    kind: ThreadParkedKindWord,
    text: Schema.String.check(Schema.isMaxLength(THREAD_PARKED_TEXT_MAX_LENGTH)),
  }),
  success: Schema.Struct({ message: Schema.String }),
  dependencies: [...commandTool.dependencies, ThreadDecisions.ThreadDecisions],
})
  .annotate(Tool.Title, "Park for later")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

// Plain strings and arrays: ThreadDecisions.ask checks every field and says what to change (toolAsks.ts).
const AskedQuestionInput = Schema.Struct({
  key: Schema.String,
  question: Schema.String,
  context: Schema.optional(Schema.String),
  options: Schema.optional(
    Schema.Array(Schema.Struct({ label: Schema.String, detail: Schema.optional(Schema.String) })),
  ),
  pick: Schema.String,
  reason: Schema.String,
  blocks: Schema.optional(Schema.String),
  oneWay: Schema.optional(Schema.Boolean),
  label: Schema.optional(ThreadDecisionLabel),
  replaces: Schema.optional(Schema.Array(ThreadDecisionLabel)),
  headline: Schema.optional(Schema.String),
});

const QuestionTool = Tool.make("t3_question", {
  ...commandTool,
  description:
    "This thread's Q-labelled questions in the user's Tracker. ask: put `questions` to the user; returns at once with each `label` (numbered for you) and `askedIn`, so keep working and read answers later with list. Only choices the user must make: `key` 2-3 words, a `question` that stands alone, optional `context` (markdown, shown collapsed) and 2-5 `options` (short `label`, no colon), your `pick` (an option's label) and `reason`; `blocks`: what waits on it; `oneWay`; `label`: re-ask one you asked here; `replaces`: this thread's open labels it supersedes, each closed as replaced by it. Do not repeat them in a reply's Q-block, the way to ask without this tool. decided: `items` you chose without asking, each `text` and `headline`; the user can veto each. Always give a `headline`, for each question too: what it means for the user, in everyday words without file, branch or tool names. Not \"Key the bench lease per host\", but \"Speed tests on one Mac no longer wait for the other\". list: open first, with answers. The user's message closes most by itself, so list first; answer only one it left open, with the user's own `words` from their message `source` (an id from `typedSince`; omitted, their newest since). drop: close one made moot or replaced, with a `reason`. Pass `label` and `askedIn` as list gave them; one asked again since is refused, so list again. Never answer what the user did not say. Main thread only, never from a subagent.",
  parameters: Schema.Struct({
    action: Schema.Literals(["list", "answer", "drop", "ask", "decided"]),
    label: Schema.optional(ThreadDecisionLabel),
    askedIn: Schema.optional(MessageId),
    words: Schema.optional(ThreadParkedText),
    source: Schema.optional(MessageId),
    reason: Schema.optional(ThreadParkedText),
    questions: Schema.optional(Schema.Array(AskedQuestionInput)),
    items: Schema.optional(
      Schema.Array(
        Schema.Union([
          Schema.String,
          Schema.Struct({ text: Schema.String, headline: Schema.optional(Schema.String) }),
        ]),
      ),
    ),
  }),
  success: Schema.Union([
    Schema.Struct({
      questions: Schema.Array(
        Schema.Struct({
          label: Schema.String,
          text: Schema.String,
          state: ThreadDecisionState,
          askedIn: Schema.String,
          askedAt: IsoDateTime,
          origin: ThreadDecisionOrigin,
          options: Schema.NullOr(Schema.Array(ThreadDecisionOption)),
          pick: Schema.String,
          answer: Schema.NullOr(Schema.String),
          answerMessageId: Schema.NullOr(Schema.String),
          typedSince: Schema.Array(Schema.String),
          matchedOption: Schema.NullOr(Schema.String),
          answeredBy: Schema.NullOr(Schema.Literals(["user", "agent"])),
          revisions: Schema.Array(
            Schema.Struct({ askedIn: Schema.String, askedAt: IsoDateTime, text: Schema.String }),
          ),
        }),
      ),
    }),
    Schema.Struct({
      asked: Schema.Array(
        Schema.Struct({
          label: Schema.String,
          askedIn: Schema.String,
          state: ThreadDecisionState,
          answer: Schema.NullOr(Schema.String),
          replaced: Schema.Array(Schema.String),
        }),
      ),
    }),
    Schema.Struct({ message: Schema.String }),
  ]),
  dependencies: [...commandTool.dependencies, ThreadDecisions.ThreadDecisions],
})
  .annotate(Tool.Title, "Ask and settle this thread's questions")
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

// Fork (Agent pins): FORK.md, "Pinned messages". Outside clients may pin too, so it is not hidden.
const MessagePinTool = Tool.make("t3_message_pin", {
  ...commandTool,
  description:
    "Pin one message of a thread in the user's Messages tab, for content they must find later: a user message, an agent reply, or a finished send_to_user message. `itemId`: the item's id from t3_thread_read (send_to_user messages are in `view: \"activity\"`); for an item it lists with another `sourceThreadId`, pass that as `threadId`. Returns `messageLink`, which opens the thread at that message, and `link`, the thread's own. The user unpins; there is no unpin tool.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    threadId: ThreadId,
    itemId: TurnItemId,
  }),
  success: Schema.Struct({
    messageId: Schema.String,
    link: Schema.String,
    messageLink: Schema.String,
  }),
  dependencies: [...commandTool.dependencies, ThreadDecisions.ThreadDecisions],
})
  .annotate(Tool.Title, "Pin a message")
  // A pin changes no work or file, so a read-only or plan-mode agent may still pin (LEAD-183).
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, false);

export const forkThreadTools = [ParkTool, QuestionTool, MessagePinTool] as const;
