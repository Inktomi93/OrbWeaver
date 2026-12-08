// @subject packages/inference/src/capability/sources/curated/openai.ts
// @subject packages/inference/src/backends/http/response-cache.ts
// The OpenAI row's cache facts on both routes, from the curated rows alone. GPT-5.6 and later take a 12h breakpoint on
// Responses and only 30m on Chat (`docs/law/openai-api-surface.md`, `prompt_cache_options`), so the long lifetime
// choice sends 12h on Responses, 30m on Chat, and a 12h write prices at the long-write rate. A connection that states
// no lifetime runs the shipped one, the short lifetime, on both routes.
import type { PromptCacheSettings, ProviderId } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import type { ChatId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { makeChatId, openAiResponsesServer, openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const OPENAI: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);
/** A GPT-5.6-or-later model. */
const MODEL = "gpt-6-luna";
const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };
type OpenAiApi = "chat-completions" | "responses";
/** The lifetime the connection stores, or `undefined` for a connection that stores none. */
type Lifetime = PromptCacheSettings["ttl"] | undefined;
/** Of the responder's 10 input tokens, the ones the turn wrote to the cache. */
const WRITTEN = 8;
/** gpt-6-luna's 12h and 30m write rates per 1M tokens (`docs/law/openai-api-surface-replies.md`, the price table). */
const LONG_WRITE_PER_MTOK = 0.25;
const STANDARD_WRITE_PER_MTOK = 0.125;
const PER_MTOK = 1_000_000;

interface Sent {
  readonly body: RecordedRequest["body"];
  readonly costUsd: number | null;
}

async function turnOn(api: OpenAiApi, providerFetch: typeof fetch, ttl: Lifetime, chatId: ChatId): Promise<number | null> {
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OPENAI,
    model: MODEL,
    api,
    ...(ttl === undefined ? {} : { promptCache: { enabled: true, cacheSystem: false, historyDepth: null, ttl } }),
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    chatId,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
  });
  return turn.usage.costUsd;
}

async function sent(api: OpenAiApi, ttl: Lifetime, chatId: ChatId): Promise<Sent> {
  const recorded: RecordedRequest[] = [];
  let costUsd: number | null;
  if (api === "responses") {
    using server = openAiResponsesServer(recorded, () => ({ kind: "text", text: "Hi.", cacheWriteTokens: WRITTEN }));
    costUsd = await turnOn(api, server.execute, ttl, chatId);
  } else {
    using server = openAiServer(recorded, () => ({}));
    costUsd = await turnOn(api, server.execute, ttl, chatId);
  }
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return { body: first.body, costUsd };
}

test("a Responses turn carries the cache key and options, and the long lifetime sends 12h", async () => {
  const chatId = makeChatId();
  const { body } = await sent("responses", "1h", chatId);
  expect({ key: body["prompt_cache_key"], options: body["prompt_cache_options"] }).toEqual({ key: chatId, options: expect.objectContaining({ ttl: "12h" }) });
});

test.for(["responses", "chat-completions"] as const)("a connection that stores no lifetime sends 30m on %s", async (api) => {
  const { body } = await sent(api, undefined, makeChatId());
  expect(body["prompt_cache_options"]).toEqual(expect.objectContaining({ ttl: "30m" }));
});

test("the long lifetime never reaches a Chat body as 12h: Chat takes 30m only", async () => {
  const { body } = await sent("chat-completions", "1h", makeChatId());
  expect(body["prompt_cache_options"]).toEqual(expect.objectContaining({ ttl: "30m" }));
});

test("a 12h write prices at the long-write rate, against the same turn's 30m write", async () => {
  const long = await sent("responses", "1h", makeChatId());
  const standard = await sent("responses", "5m", makeChatId());
  expect(standard.costUsd).not.toBeNull();
  expect(long.costUsd).toBeCloseTo((standard.costUsd ?? 0) + (WRITTEN * (LONG_WRITE_PER_MTOK - STANDARD_WRITE_PER_MTOK)) / PER_MTOK, 12);
});
