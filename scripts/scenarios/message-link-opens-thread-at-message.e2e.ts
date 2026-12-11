// Fork (Message links): FORK.md, "Message links".
// oxlint-disable effecttsgo/node-builtin-import -- The scenario stages a local ACP executable.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { T3_HOME } from "../e2e.config.ts";
import { SECOND_HOME, startSecondServer } from "./second-server.ts";
import { environmentId, makeState, rpcClient, runPromise, test, WEB } from "./t3.ts";

const SENT = "Deploy notes";
// One agent for both threads: "LINK-FIXTURE <env> <thread> <id>..." replies with a message link per id
// (ids encoded, as threadLinks.ts writes them);
// "SEND-FIXTURE" sends a message with send_to_user; any other prompt has an interim reply, a tool
// call and a final reply.
const ACP = `
import { createInterface } from "node:readline";

// One per process: item ids derive from it, so two threads sharing one would share items.
const sessionId = "message-link-" + crypto.randomUUID();
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
const update = (value) => send({ method: "session/update", params: { sessionId, update: value } });
const say = (text) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  if (method === "initialize") {
    send({ id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
  } else if (method === "session/new") {
    send({ id, result: { sessionId } });
  } else if (method === "session/prompt") {
    const prompt = params.prompt.map((part) => part.text ?? "").join("\\n");
    const links = /LINK-FIXTURE (\\S+) (\\S+) ([^\\n]+)/.exec(prompt);
    if (links) {
      // The thread id raw, as threadLinks.ts writes a v2 path: it reads the path undecoded.
      const [, environment, thread, ids] = links;
      const href = (message) => "t3-thread://v2/" + environment + "/" + thread + "?message=" + encodeURIComponent(message);
      say(ids.split(" ").map((message) => "[there](" + href(message) + ")").join("\\n\\n"));
    } else if (prompt.includes("SEND-FIXTURE")) {
      update({ sessionUpdate: "tool_call", toolCallId: "send", kind: "other", title: "mcp__t3-code__send_to_user", status: "pending", rawInput: { message: ${JSON.stringify(SENT)} } });
      update({ sessionUpdate: "tool_call_update", toolCallId: "send", status: "completed", rawOutput: { sentMessage: ${JSON.stringify(SENT)}, message: "Shown to the user." } });
    } else {
      // The interim reply folds into the turn's "Worked for" fold once the turn ends.
      say("Interim note.");
      update({ sessionUpdate: "tool_call", toolCallId: "run", kind: "execute", title: "Run tests", status: "pending", rawInput: { command: "echo ok" } });
      update({ sessionUpdate: "tool_call_update", toolCallId: "run", status: "completed", rawOutput: "ok" });
      say("Far reply.");
    }
    send({ id, result: { stopReason: "end_turn" } });
  } else {
    send({ id, error: { code: -32601, message: "Method not found" } });
  }
}
`;

const instanceId = ProviderInstanceId.make("message-link-agent");
const decodeStarted = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ threadId: Schema.String })),
);
const decodePairing = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ credential: Schema.String })),
);

test(
  "A message link opens its thread at that message, marks the row, and says so when the message is gone",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("links");
    const script = NodePath.join(project, "message-link-acp.mjs");
    await NodeFSP.writeFile(script, ACP);
    const origin = app.baseUrl ?? "";
    const register = (home: string, at: string, path: string) =>
      runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(home, at);
          yield* client["server.updateSettings"]({
            patch: {},
            providerInstanceMutation: {
              operation: "upsert",
              instanceId,
              instance: {
                driver: ProviderDriverKind.make("acpRegistry"),
                displayName: "Message link fixture",
                enabled: true,
                config: { source: "local", commandPath: process.execPath, commandArgs: [path] },
              },
            },
          });
        }).pipe(Effect.scoped),
      );
    await register(T3_HOME, origin, script);
    const { cli } = makeState(T3_HOME);
    const start = async (message: string, title: string, home = T3_HOME, dir = project) => {
      const started = await runPromise(
        makeState(home).cli([
          "thread",
          "start",
          dir,
          message,
          "--title",
          title,
          "--provider",
          instanceId,
          "--model",
          "default",
          "--wait",
          "--json",
        ]),
      );
      return decodeStarted(started.stdout).threadId;
    };

    const far = await start("Far question", "Far thread");
    await runPromise(cli(["thread", "send", far, "SEND-FIXTURE", "--wait", "--json"]));
    const ids = await runPromise(
      Effect.gen(function* () {
        const client = yield* rpcClient(T3_HOME, origin);
        const { messages, turnItems } = yield* client["orchestration.getThreadProjection"]({
          threadId: ThreadId.make(far),
        });
        const message = (text: string) => messages.find((m) => m.text === text)?.id ?? "";
        const sent = turnItems.find(
          (item) => item.type === "dynamic_tool" && item.toolName?.endsWith("send_to_user"),
        );
        const texts = ["Far question", "Far reply.", "Interim note."];
        return [...texts.map(message), sent?.id ?? "", "gone"];
      }).pipe(Effect.scoped),
    );
    expect(ids.every((id) => id !== "")).toBe(true);
    const environment = await runPromise(environmentId(origin));
    const home = await start(`LINK-FIXTURE ${environment} ${far} ${ids.join(" ")}`, "Home thread");

    const chips = screen.getByRole("link", /Far thread/);
    const landed = browser.locator("[data-jump-landed]");
    // The interim reply is folded: the jump opens its fold, then lands on its row.
    for (const [index, text] of ["Far question", "Far reply.", "Interim note.", SENT].entries()) {
      await t3.open({ threadId: home });
      await chips.nth(index).tap();
      await expect(landed).toHaveAttribute("data-jump-landed", "highlight");
      await expect(landed).toContainText(text);
      await expect(landed).toBeFocused();
      // The route drops the param once the jump starts, so a reload does not jump again.
      const url = new URL(await browser.url());
      expect(decodeURIComponent(url.pathname)).toBe(`/${environment}/${far}`);
      expect(url.search).toBe("");
    }
    await app.screenshot("landed-on-sent-message");

    await t3.open({ threadId: home });
    await chips.nth(4).tap();
    await screen.getByText("This message is not in the chat").waitFor();
    await expect(landed).toHaveCount(0);

    // A linked machine's thread opens in the read-only pane, whose timeline runs the jump by its
    // own key (LinkedThreadPane.tsx): a key the link does not name lands nothing.
    const secondServer = startSecondServer(origin);
    try {
      const { host } = await secondServer.ready;
      const remoteProject = await makeState(SECOND_HOME).state.project("linked");
      const remoteScript = NodePath.join(remoteProject, "message-link-acp.mjs");
      await NodeFSP.writeFile(remoteScript, ACP);
      await register(SECOND_HOME, host, remoteScript);
      const remote = await start("Linked question", "Linked thread", SECOND_HOME, remoteProject);
      const reply = await runPromise(
        Effect.gen(function* () {
          const client = yield* rpcClient(SECOND_HOME, host);
          const { messages } = yield* client["orchestration.getThreadProjection"]({
            threadId: ThreadId.make(remote),
          });
          return messages.find((m) => m.text === "Far reply.")?.id ?? "";
        }).pipe(Effect.scoped),
      );
      expect(reply).not.toBe("");
      await runPromise(
        Effect.gen(function* () {
          const primary = yield* rpcClient(T3_HOME, origin);
          const pairing = yield* makeState(SECOND_HOME).cli([
            "auth",
            "pairing",
            "create",
            "--json",
          ]);
          const { credential } = yield* decodePairing(pairing.stdout);
          yield* primary["peerLinks.link"]({
            url: host,
            pairingCode: credential,
            access: "full-access",
          });
        }).pipe(Effect.scoped),
      );
      const remoteEnvironment = await runPromise(environmentId(host));
      const linking = await start(
        `LINK-FIXTURE ${remoteEnvironment} ${remote} ${reply}`,
        "Linking",
      );
      await t3.open({ threadId: linking });
      await screen.getByRole("button", "Thread, there", { exact: true }).tap();
      await expect(landed).toHaveAttribute("data-jump-landed", "highlight");
      await expect(landed).toContainText("Far reply.");
    } finally {
      await secondServer.stop();
    }
  },
);
