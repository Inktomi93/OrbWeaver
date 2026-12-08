// A Messages route on a user's own server dials that server: a local row's base URL takes the wire's `/v1/messages`, a
// route with its own path resolves against the base's origin, and a row that holds no key sends no key, so the SDK
// never reaches for a key of the server process's own.
// @subject packages/inference/src/backends/anthropic-messages/model.ts

import { providerIdSchema, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const LOCAL_ORIGIN = "http://127.0.0.1:8703";
const MODEL = "qwen3.8-27b";
const DEEPSEEK = providerIdSchema.parse("deepseek");
const ASK: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Say hello." }] };

/** One Messages turn on `providerId` pinned to the Messages api, and the one request it sent. */
async function sentOn(providerId: string, connection: { readonly baseUrl: string | null; readonly key?: string }): Promise<RecordedRequest> {
  const recorded: RecordedRequest[] = [];
  const providerFetch: typeof fetch = async (input, init) => {
    recorded.push(await recordRequest(input, init));
    return anthropicSse(anthropicTextReply(MODEL));
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const resolved = await wireConnection(root, { task: "chat", providerId, model: MODEL, api: "anthropic-messages", ...connection });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(resolved),
    params: {},
    systemPrompt: { static: "You are terse.", dynamic: "" },
    history: [ASK],
  });
  expect(turn.reply).toBe("ok");
  const [sent, ...more] = recorded;
  expect(more).toEqual([]);
  if (sent === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return sent;
}

test("a local server's Messages route posts to the row's base URL with the wire's /v1/messages, whether or not the base names /v1", async () => {
  expect((await sentOn(VLLM_PROVIDER_ID, { baseUrl: LOCAL_ORIGIN })).url).toBe(`${LOCAL_ORIGIN}/v1/messages`);
  expect((await sentOn(VLLM_PROVIDER_ID, { baseUrl: `${LOCAL_ORIGIN}/v1` })).url).toBe(`${LOCAL_ORIGIN}/v1/messages`);
});

test("a Messages route with its own path dials that path on the base's origin", async () => {
  const sent = await sentOn(DEEPSEEK, { baseUrl: null, key: RUNTIME_KEY });
  expect(new URL(sent.url).pathname).toBe("/anthropic/v1/messages");
});

test("a row that holds no key sends no key line, and a keyed row sends its own key", async () => {
  const keyless = await sentOn(VLLM_PROVIDER_ID, { baseUrl: LOCAL_ORIGIN });
  // The header Anthropic's Messages API reads the key from.
  expect(keyless.headers["x-api-key"]).toBeUndefined();
  expect(keyless.headers["authorization"]).toBeUndefined();
  // The control: the same wire with a key sends exactly that key.
  const keyed = await sentOn(DEEPSEEK, { baseUrl: null, key: RUNTIME_KEY });
  expect(keyed.headers["x-api-key"]).toBe(RUNTIME_KEY);
});
