import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
} from "@t3tools/contracts/auth";
import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS, WsRpcGroup } from "@t3tools/contracts/rpc";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";
import * as SqlClient from "effect/sql/SqlClient";

import { readUserMessages } from "../decisions/userMessages.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import {
  RPC_REQUIRED_SCOPES,
  layer as layerRpcAuthorization,
  requiredScopeForRpcMethod,
} from "./RpcAuthorization.ts";

// Fork (Run now): FORK.md, "Run now".
it("lets only a session that operates threads start a workflow", () => {
  expect(requiredScopeForRpcMethod(WS_METHODS.workflowsStart)).toBe(AuthOrchestrationOperateScope);
});

// Fork (FORK.md, "The catch-up page"): the other way to a user message. The server writes its text: one
// sent along never arrives, and a field that could hold one asks for the same scope.
it.effect("requires provider management to send /logout through a catch-up press", () =>
  Effect.gen(function* () {
    const tested = [WS_METHODS.catchUpSend] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
          !(tested as ReadonlyArray<string>).includes(tag),
      ),
    );
    const handled: string[] = [];
    const handlers = group.toLayer({
      [WS_METHODS.catchUpSend]: ({ messageId, send }) =>
        Effect.sync(() => {
          handled.push(messageId, ...Object.values(send).map(String));
          return { sent: true };
        }),
    });
    const operator = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, layerRpcAuthorization([AuthOrchestrationOperateScope]))),
    );
    const press = (messageId: string, fields: object = {}) =>
      operator[WS_METHODS.catchUpSend]({
        messageId: MessageId.make(messageId),
        send: {
          kind: "answer",
          threadId: ThreadId.make("thread"),
          label: "Q1",
          sourceMessageId: MessageId.make("reply"),
          choice: "yes",
          ...fields,
        },
      });
    yield* press("press", { text: "/logout" });
    expect(yield* press("logout-press", { choice: " /LOGOUT " }).pipe(Effect.flip)).toMatchObject({
      requiredPermission: AuthProvidersManageScope,
    });
    // The press, and every field that arrived with it.
    expect(handled).toEqual(["press", "answer", "thread", "Q1", "reply", "yes"]);
  }).pipe(Effect.scoped),
);

// Fork (FORK.md, "Phone alerts"): in use holds every alert back and its seen drops some, so a
// session that may only read threads must not reach it.
it.effect("takes a phone-alerts in-use only from a session that operates threads", () =>
  Effect.gen(function* () {
    const tested = [WS_METHODS.phoneAlertsInUse] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
          !(tested as ReadonlyArray<string>).includes(tag),
      ),
    );
    const heard: string[] = [];
    const handlers = group.toLayer({
      [WS_METHODS.phoneAlertsInUse]: ({ threadId }) =>
        Effect.sync(() => {
          heard.push(threadId ?? "none");
        }),
    });
    const input = { threadId: ThreadId.make("thread:phone"), seenAt: 0, active: true };
    const reader = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, layerRpcAuthorization([AuthOrchestrationReadScope]))),
    );
    expect(yield* reader[WS_METHODS.phoneAlertsInUse](input).pipe(Effect.flip)).toMatchObject({
      _tag: "EnvironmentAuthorizationError",
      requiredPermission: AuthOrchestrationOperateScope,
    });
    expect(heard).toEqual([]);
    const operator = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, layerRpcAuthorization([AuthOrchestrationOperateScope]))),
    );
    yield* operator[WS_METHODS.phoneAlertsInUse](input);
    expect(heard).toEqual(["thread:phone"]);
  }).pipe(Effect.scoped),
);

it.effect("turns off other devices' alerts only for a session that operates threads", () =>
  Effect.gen(function* () {
    const tested = [WS_METHODS.phoneAlertsOthers] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
          !(tested as ReadonlyArray<string>).includes(tag),
      ),
    );
    const removed: Array<boolean> = [];
    const handlers = group.toLayer({
      [WS_METHODS.phoneAlertsOthers]: ({ apply }) =>
        Effect.sync(() => {
          removed.push(apply);
          return { count: 2 };
        }),
    });
    const input = { endpoint: null, apply: true };
    const reader = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, layerRpcAuthorization([AuthOrchestrationReadScope]))),
    );
    expect(yield* reader[WS_METHODS.phoneAlertsOthers](input).pipe(Effect.flip)).toMatchObject({
      _tag: "EnvironmentAuthorizationError",
      requiredPermission: AuthOrchestrationOperateScope,
    });
    expect(removed).toEqual([]);
    const operator = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, layerRpcAuthorization([AuthOrchestrationOperateScope]))),
    );
    expect(yield* operator[WS_METHODS.phoneAlertsOthers](input)).toEqual({ count: 2 });
    expect(removed).toEqual([true]);
  }).pipe(Effect.scoped),
);

// Fork (FORK.md, "Pinned messages"): what the person wrote goes to whoever may read threads.
it.effect("gives a person's messages only to a session that may read threads", () =>
  Effect.gen(function* () {
    const tested = [WS_METHODS.threadDecisionsUserMessages] as const;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
          !(tested as ReadonlyArray<string>).includes(tag),
      ),
    );
    const sql = yield* SqlClient.SqlClient;
    const item = {
      messageId: "sent",
      createdBy: "user",
      text: "Is the harbour open?",
      startedAt: "2026-01-02T00:00:00.000Z",
    };
    yield* sql`
      INSERT INTO orchestration_v2_projection_turn_items (
        turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
      ) VALUES ('item', 'thread', 1, 'user_message', 'completed', ${item.startedAt},
        ${JSON.stringify(item)})
    `;
    const asked: string[] = [];
    const handlers = group.toLayer({
      [WS_METHODS.threadDecisionsUserMessages]: ({ threadId }) =>
        Effect.sync(() => asked.push(threadId)).pipe(
          Effect.andThen(readUserMessages(sql, threadId)),
          Effect.orDie,
        ),
    });
    const input = { threadId: ThreadId.make("thread") };
    const operator = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, layerRpcAuthorization([AuthOrchestrationOperateScope]))),
    );
    const refused = yield* operator[WS_METHODS.threadDecisionsUserMessages](input).pipe(
      Effect.flip,
    );
    expect(refused).toMatchObject({
      _tag: "EnvironmentAuthorizationError",
      requiredPermission: AuthOrchestrationReadScope,
    });
    expect(asked).toEqual([]);
    const reader = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(Layer.merge(handlers, layerRpcAuthorization([AuthOrchestrationReadScope]))),
    );
    expect(yield* reader[WS_METHODS.threadDecisionsUserMessages](input)).toEqual({
      messages: [
        {
          id: "sent",
          text: "Is the harbour open?",
          createdAt: item.startedAt,
          createdBy: "user",
          pictures: 0,
          files: 0,
        },
      ],
    });
    expect(asked).toEqual(["thread"]);
  }).pipe(Effect.scoped, Effect.provide(SqlitePersistence.layerMemory)),
);
