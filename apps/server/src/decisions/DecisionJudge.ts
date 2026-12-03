import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { resolveDecisionJudgeModelSelection } from "@t3tools/shared/serverSettings";
import {
  type Closing,
  FIND_SYSTEM,
  type Found,
  findPrompt,
  JUDGE_SYSTEM,
  type JudgedQuestion,
  judgedClosing,
  judgeInput,
  parseFound,
  parseWithdrawn,
  WITHDRAW_SYSTEM,
  withdrawPrompt,
} from "@t3tools/shared/sessionKit/decisions";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";

// Fork-only. The model judge session-kit runs in the terminal (judge.ts, called from register.tsx's
// boardAfterPrompt): on a message a person typed while questions are open, the rules' explicit answers
// (`closingFor`) stand and its verdict closes the rest (`judgedClosing`); the rules alone when it fails. ThreadDecisions decides which messages it reads. 20 s, not the terminal's 8: T3's path starts a provider
// CLI per call (2.3 s and 4.8 s measured with Claude Sonnet, 2026-11-17), and no hook waits on this here.
const JUDGE_TIMEOUT_MS = 20_000;

// Transcript cleanup's operation is the only one taking a whole prompt and returning one string, so the
// answer's JSON travels in it, envelope spelled out: text generators enforce no schema, and a bare answer
// fails their decoding. Ceiling: a schema named for transcripts; upgrade path, a fork-only operation.
const answerField = (json: "object" | "list") =>
  `\n\nReply with exactly {"transcription":"<that JSON ${json}, as a string>"}, nothing else.`;

export interface JudgeRequest {
  readonly threadId: ThreadId;
  readonly messageId: string;
  readonly open: ReadonlyArray<JudgedQuestion>;
  /** The latest assistant message before the person's, when there is one. */
  readonly reply: string | undefined;
  readonly message: string;
}

export interface FindRequest {
  readonly threadId: ThreadId;
  /** The reply's message id, for the log. */
  readonly messageId: string;
  /** The reply's unread label lines, each with the lines below it (`LabelLine.excerpt`), in order. */
  readonly excerpts: ReadonlyArray<string>;
}

export interface WithdrawRequest<Q extends { readonly label: string; readonly text: string }> {
  readonly threadId: ThreadId;
  /** The reply's message id, for the log. */
  readonly messageId: string;
  /** The open questions the sentences name (`withdrawalCandidates`' labels), with their text. */
  readonly open: ReadonlyArray<Q>;
  /** The reply's sentences naming one with a withdrawal word (`withdrawalCandidates`). */
  readonly sentences: ReadonlyArray<string>;
}

export class DecisionJudge extends Context.Service<
  DecisionJudge,
  {
    /** The labels the message answers or drops by the model's reading; undefined when it gave none usable. */
    readonly judge: (request: JudgeRequest) => Effect.Effect<Closing | undefined>;
    /** The questions the reply asks by the model's reading; undefined when it gave none usable. */
    readonly find: (request: FindRequest) => Effect.Effect<ReadonlyArray<Found> | undefined>;
    /**
     * Those of `open` the reply explicitly withdraws by the model's reading, each with its sentence;
     * undefined when it gave none usable.
     */
    readonly withdrawn: <Q extends { readonly label: string; readonly text: string }>(
      request: WithdrawRequest<Q>,
    ) => Effect.Effect<ReadonlyArray<Q & { readonly sentence: string }> | undefined>;
  }
>()("t3/decisions/DecisionJudge") {}

export const layer = Layer.effect(
  DecisionJudge,
  Effect.gen(function* () {
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
    const textGeneration = yield* TextGeneration.TextGeneration;
    const fileSystem = yield* FileSystem.FileSystem;

    const ask = Effect.fn("DecisionJudge.ask")(function* (prompt: string) {
      const settings = yield* serverSettings.getSettings;
      const modelSelection = resolveDecisionJudgeModelSelection(
        settings,
        yield* providerRegistry.getProviders,
      );
      // Providers run in a working directory; the judge must not read a checkout.
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-decision-judge-" });
      const generated = yield* textGeneration.generateTranscriptionPostProcessing({
        cwd,
        prompt,
        modelSelection,
      });
      return { answer: generated.transcription, modelSelection };
    });

    // The model's answer within the timeout, or why there is none, and the facts every log line carries.
    const answer = Effect.fn("DecisionJudge.answer")(function* (prompt: string) {
      const started = yield* Clock.currentTimeMillis;
      const outcome = yield* ask(prompt).pipe(
        Effect.scoped,
        Effect.timeoutOption(JUDGE_TIMEOUT_MS),
        Effect.map(
          Option.match({
            onNone: () => ({ reason: `no answer within ${JUDGE_TIMEOUT_MS} ms` }),
            onSome: (answered) => answered,
          }),
        ),
        Effect.catchCause((cause) =>
          Effect.succeed({ reason: String(Cause.squash(cause)).slice(0, 500) }),
        ),
      );
      const ms = (yield* Clock.currentTimeMillis) - started;
      const text = "answer" in outcome ? outcome.answer : undefined;
      const facts = {
        ms,
        ...("answer" in outcome
          ? {
              model: `${outcome.modelSelection.instanceId}/${outcome.modelSelection.model}`,
              answer: outcome.answer.slice(0, 500),
            }
          : { reason: outcome.reason }),
      };
      return { text, facts };
    });

    const judge = Effect.fn("DecisionJudge.judge")(function* (request: JudgeRequest) {
      const { text, facts } = yield* answer(
        `${JUDGE_SYSTEM}\n\n${judgeInput(request.open, request.reply, request.message)}${answerField("object")}`,
      );
      const closing =
        text === undefined
          ? undefined
          : judgedClosing(text, request.open, request.message, request.reply);
      const logged = {
        threadId: request.threadId,
        messageId: request.messageId,
        open: request.open.map((q) => q.label),
        ...facts,
      };
      yield* closing === undefined
        ? Effect.logWarning("Decision judge gave no usable verdict; the rules decide", logged)
        : Effect.logInfo("Decision judge read a message", {
            ...logged,
            answered: closing.answered,
            dropped: closing.dropped,
          });
      return closing;
    });

    // session-kit's finder, on the judge's model, timeout and envelope; asked only about a reply with a
    // label line the pattern did not read (ThreadDecisions' readUnreadLines), and sent only those lines.
    const find = Effect.fn("DecisionJudge.find")(function* (request: FindRequest) {
      const { text, facts } = yield* answer(
        `${FIND_SYSTEM}\n\n${findPrompt(request.excerpts).prompt}${answerField("list")}`,
      );
      const found = text === undefined ? undefined : parseFound(text);
      const logged = { threadId: request.threadId, messageId: request.messageId, ...facts };
      yield* found === undefined
        ? Effect.logWarning(
            "Question finder gave no usable answer; its lines show as unread",
            logged,
          )
        : Effect.logInfo("Question finder read a reply", {
            ...logged,
            found: found.map((question) => question.label),
          });
      return found;
    });

    // Withdrawals, on the judge's model, timeout and envelope; asked only about a reply whose sentences
    // the prefilter kept (ThreadDecisions' readWithdrawals), and sent only those. No answer closes nothing.
    const withdrawn = Effect.fn("DecisionJudge.withdrawn")(function* <
      Q extends { readonly label: string; readonly text: string },
    >(request: WithdrawRequest<Q>) {
      const { text, facts } = yield* answer(
        `${WITHDRAW_SYSTEM}\n\n${withdrawPrompt(request.open, request.sentences)}${answerField("list")}`,
      );
      const read =
        text === undefined ? undefined : parseWithdrawn(text, request.open, request.sentences);
      const logged = {
        threadId: request.threadId,
        messageId: request.messageId,
        open: request.open.map((question) => question.label),
        ...facts,
      };
      yield* read === undefined
        ? Effect.logWarning("Withdrawal reader gave no usable answer; nothing closes", logged)
        : Effect.logInfo("Withdrawal reader read a reply", {
            ...logged,
            withdrawn: read.map((withdrawal) => withdrawal.label),
          });
      return read;
    });

    return DecisionJudge.of({ judge, find, withdrawn });
  }),
);
