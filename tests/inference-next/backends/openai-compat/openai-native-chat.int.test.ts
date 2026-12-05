// @subject packages/inference-next/src/backends/openai-compat/model.ts
// @subject packages/inference-next/src/backends/openai-compat/chat.ts
// The OpenAI row's chat route is built by `@ai-sdk/openai`'s own chat model, because the row's dialect says so, while
// every other OpenAI-shaped row keeps the compatible package's permissive body. What tells the two apart on the wire is
// where a field comes from: the native route writes the prompt-cache controls through the vendor model's typed
// options, the compatible route writes them as raw body keys, and a row's own `extras` (a service tier among them)
// ride either route's body. A turn through each, over one gated capability, must send the same controls.
import type { ProviderId } from "@orb/contracts/inference";
import { providerIdSchema } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ChatHistoryMessage } from "@orb/inference-next";
import type { ChatId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { makeChatId, openAiServer } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

type Connection = Parameters<typeof wireConnection<"chat">>[1];

const SYSTEM_TEXT = "You are a fixture.";
const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };
const OPENAI: ProviderId = providerIdSchema.parse("openai");
const CUSTOM_OPENAI: ProviderId = providerIdSchema.parse("custom-openai");
const SERVICE_TIER = "flex";
const MODEL = "gpt-5.4";

/** A capability that documents the key, the breakpoint format and 24h retention, with the settings asking for 24h, so
 *  every control is earned and a missing one is a defect and not a setting. */
function gatedCapability(): ReturnType<typeof generationCapability> {
  return generationCapability({
    turns: {
      assistantPrefill: false,
      midConversationSystem: false,
      historySystemRows: false,
      roleHandlingFloor: "strict",
      explicitPromptCache: false,
      promptCacheFormat: "openai-breakpoint",
      providerImplicitPromptCache: true,
      promptCacheKey: true,
      promptCacheRetentions: ["in_memory", "24h"],
    },
  });
}

const PROMPT_CACHE = { enabled: true, cacheSystem: false, historyDepth: null, ttl: "1h", retention: "24h" } as const;

async function chatBody(
  providerId: ProviderId,
  chatId: ChatId,
  turn: { readonly model?: string; readonly capability?: ReturnType<typeof gatedCapability>; readonly params?: UserIntent } = {},
): Promise<RecordedRequest["body"]> {
  const row: Partial<Connection> = { capability: turn.capability ?? gatedCapability(), promptCache: PROMPT_CACHE, extras: { ["service_tier"]: SERVICE_TIER } };
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({}));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, { ...row, task: "chat", providerId, model: turn.model ?? MODEL });
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    api: "chat-completions",
    connection,
    chatId,
    params: turn.params ?? {},
    systemPrompt: { static: SYSTEM_TEXT, dynamic: "" },
    history: [USER_LINE],
  });
  const [first] = recorded;
  if (first === undefined) {
    throw new Error("the chat turn reached no endpoint");
  }
  return first.body;
}

test("the OpenAI row's chat body carries the cache key, the breakpoint, the retention and the row's service tier", async () => {
  const chatId = makeChatId();
  const body = await chatBody(OPENAI, chatId);
  expect(body["prompt_cache_key"]).toBe(chatId);
  expect(body["prompt_cache_options"]).toEqual({ mode: "implicit", ttl: "30m" });
  expect(body["prompt_cache_retention"]).toBe("24h");
  expect(body["service_tier"]).toBe(SERVICE_TIER);
});

test("the compatible row sends the same controls over the same capability, so the factory is not what the body says", async () => {
  const chatId = makeChatId();
  const native = await chatBody(OPENAI, chatId);
  const compatible = await chatBody(CUSTOM_OPENAI, chatId);
  // The compatible row's own spelling first: this case would pass vacuously if both routes dropped the controls.
  expect(compatible["prompt_cache_key"]).toBe(chatId);
  for (const key of ["prompt_cache_key", "prompt_cache_options", "prompt_cache_retention", "service_tier"]) {
    expect(native[key], key).toEqual(compatible[key]);
  }
});

test("the native route keeps the system row's role and the stream's usage request the compatible body sends", async () => {
  const chatId = makeChatId();
  const native = await chatBody(OPENAI, chatId);
  const compatible = await chatBody(CUSTOM_OPENAI, chatId);
  expect(compatible["messages"]).toEqual([expect.objectContaining({ role: "system", content: SYSTEM_TEXT }), expect.objectContaining({ role: "user" })]);
  expect(native["messages"]).toEqual(compatible["messages"]);
  expect(native["stream_options"]).toEqual(compatible["stream_options"]);
  expect(native["stream_options"]).toEqual({ ["include_usage"]: true });
});

// The preset's logit bias is an unmodelled sampler to `@ai-sdk/openai`'s chat model, which types no field for it, so the
// native route writes it onto the raw body beside the typed options and the SDK's own gates never see it.
const LOGIT_BIAS = { "42": -5, "7": 2 };
const BIAS_MODEL = "gpt-4o";

test("a preset logit bias rides the native OpenAI chat body as the vendor's logit_bias", async () => {
  const chatId = makeChatId();
  const turn = {
    model: BIAS_MODEL,
    capability: generationCapability({ ...gatedCapability(), sampling: { logitBias: true } }),
    params: { logitBias: LOGIT_BIAS },
  };
  const native = await chatBody(OPENAI, chatId, turn);
  const compatible = await chatBody(CUSTOM_OPENAI, chatId, turn);
  // The compatible row's body first: the control that the capability states the bias and the preset reached the planner.
  expect(compatible["logit_bias"]).toEqual(LOGIT_BIAS);
  expect(native["logit_bias"]).toEqual(LOGIT_BIAS);
});

test("a logit bias the capability does not state is not sent on the native route", async () => {
  const chatId = makeChatId();
  const body = await chatBody(OPENAI, chatId, { model: BIAS_MODEL, params: { logitBias: LOGIT_BIAS } });
  expect(body).not.toHaveProperty("logit_bias");
});
