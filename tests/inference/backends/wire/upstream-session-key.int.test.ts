// @subject packages/inference/src/backends/wire/upstream-routing.ts
// A router that keeps a conversation on one upstream is keyed by the chat id as `session_id`. A session or cache key the user
// already names replaces the chat's: the same key in the connection's body pairs, the router's own session header in the
// connection's headers (any spelling of its name), or a `prompt_cache_key`, which the router also keys its sticky routing on.
// A turn with no chat has no key to send. Each case runs a chat turn on the shipped OpenRouter row and reads the body it sent.
import { OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import type { JsonObject } from "@orb/kit/json";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { makeChatId, openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const SESSION_HEADER = "x-session-id";
const USER_SESSION = "my-session";

async function bodyOf(entry: {
  readonly extras?: JsonObject;
  readonly headers?: Record<string, string>;
  readonly chat: boolean;
}): Promise<{ readonly body: RecordedRequest["body"]; readonly chatId: ReturnType<typeof makeChatId> }> {
  const chatId = makeChatId();
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
    model: "openai/gpt-6-luna",
    api: "chat-completions",
    capability: generationCapability(),
    ...(entry.extras === undefined ? {} : { extras: entry.extras }),
    ...(entry.headers === undefined ? {} : { transport: { headers: entry.headers } }),
  });
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    ...(entry.chat ? { chatId } : {}),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
  });
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the chat turn reached no endpoint");
  }
  return { body: first.body, chatId };
}

test("a chat turn on the router sends the chat id as its session key, where a turn with no chat sends none", async () => {
  const withChat = await bodyOf({ chat: true });
  expect(withChat.body["session_id"]).toBe(withChat.chatId);
  const without = await bodyOf({ chat: false });
  expect(without.body).not.toHaveProperty("session_id");
});

test("a session header the user's connection names, in any spelling of its name, replaces the chat's key", async () => {
  for (const name of [SESSION_HEADER, "X-Session-Id"]) {
    const sent = await bodyOf({ chat: true, headers: { [name]: USER_SESSION } });
    expect(sent.body).not.toHaveProperty("session_id");
  }
});

test("a prompt cache key the user's body names keys the router's session too, so the chat's key is not sent beside it", async () => {
  const sent = await bodyOf({ chat: true, extras: { ["prompt_cache_key"]: USER_SESSION } });
  expect(sent.body["prompt_cache_key"]).toBe(USER_SESSION);
  expect(sent.body).not.toHaveProperty("session_id");
});
