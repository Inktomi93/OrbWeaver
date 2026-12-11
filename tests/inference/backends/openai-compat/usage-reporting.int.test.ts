// What the terminal usage frame REPORTS is what the usage record carries, on every openai-compat row.
// The compatible SDK's default usage mapper coerces absent axes to zero and reads no Anthropic-style top-level count
// (`@ai-sdk/openai-compatible@3.0.100`). The factory's `convertUsage` setting is the
// SDK's own conversion path (`@ai-sdk/openai-compatible@3.0.100`), and it runs for every row this factory serves.
// @subject packages/inference/src/backends/openai-compat/usage.ts
// @subject packages/inference/src/backends/openai-compat/model.ts

import type { ProviderId } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import type { ChatHistoryMessage, ChatResult } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { OpenAiReply, RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

type Connection = Omit<Parameters<typeof wireConnection<"chat">>[1], "task" | "model" | "providerId"> & {
  readonly providerId?: ProviderId;
  readonly model?: string;
};

const SYSTEM_TEXT = "You are a fixture.";
const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };

/** One chat turn whose terminal frame answers with `usage`: the reported turn and the request body it sent. */
async function sendRecorded(row: Connection, usage: OpenAiReply["usage"]): Promise<{ readonly turn: ChatResult; readonly sent: RecordedRequest }> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => (usage === undefined ? {} : { usage }));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    api: "chat-completions",
    ...row,
    task: "chat",
    providerId: row.providerId ?? CUSTOM_OPENAI_PROVIDER_ID,
    model: row.model ?? "usage-model",
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: SYSTEM_TEXT, dynamic: "" },
    history: [USER_LINE],
  });
  const [sent] = recorded;
  if (sent === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return { turn, sent };
}

async function send(row: Connection, usage: OpenAiReply["usage"]): Promise<ChatResult> {
  return (await sendRecorded(row, usage)).turn;
}

test("a vendor-reported cache_write_tokens reaches the usage record on a NON-openai row — the default mapper drops the axis", async () => {
  // Red-proof: before `convertUsage` was adopted this row folded `cacheWriteTokens: 0` — the default
  // mapper never reads the field, and the raw re-read was gated to `providerId === "openai"`. The other
  // four assertions are the positive control that the frame itself reached the fold.
  const turn = await send({}, { prompt: 1000, completion: 40, cached: 800, cacheWrite: 256, reasoning: 16 });
  expect(turn.usage.tokensIn).toBe(1000);
  expect(turn.usage.tokensOut).toBe(40);
  expect(turn.usage.cacheReadTokens).toBe(800);
  expect(turn.usage.cacheWriteTokens).toBe(256);
  expect(turn.usage).toMatchObject({ reasoningTokens: 16, reasoningTokenProvenance: "measured" });
});

test("the curated openai spelling keeps what the retired overlay read, beside the axes the default already carried", async () => {
  // The overlay's old home: a row with the `openai-breakpoint` format on `providerId === "openai"`.
  // Deleting the overlay must not lose the axis there — same vendor bytes, same numbers.
  const openai: ProviderId = providerIdSchema.parse(OPENAI_PROVIDER_ID);
  const breakpoint = generationCapability({
    turns: {
      assistantPrefill: false,
      midConversationSystem: false,
      historySystemRows: false,
      roleHandlingFloor: "strict",
      explicitPromptCache: false,
      promptCacheFormat: "openai-breakpoint",
    },
  });
  const turn = await send({ providerId: openai, capability: breakpoint }, { prompt: 5000, completion: 20, cached: 4864, cacheWrite: 128, reasoning: 8 });
  expect(turn.usage.cacheWriteTokens).toBe(128);
  expect(turn.usage.cacheReadTokens).toBe(4864);
  expect(turn.usage.tokensIn).toBe(5000);
  expect(turn.usage.tokensOut).toBe(20);
  expect(turn.usage.reasoningTokens).toBe(8);
});

// NanoGPT's Claude usage as probed: the write rides only the Anthropic-style top-level key, the read rides both
// spellings, and both count inside `prompt_tokens` (`docs/law/nanogpt-api-surface.md`, Prompt caching).
const NANOGPT_WRITE = { prompt: 6191, completion: 4, cached: 0, vendor: { ["cache_creation_input_tokens"]: 6187, ["cache_read_input_tokens"]: 0 } };
const NANOGPT_READ_ONLY_TOP_LEVEL = { prompt: 6191, completion: 4, vendor: { ["cache_creation_input_tokens"]: 0, ["cache_read_input_tokens"]: 6187 } };

test("a write reported only as cache_creation_input_tokens reaches the usage record beside the frame's other counts", async () => {
  const turn = await send({}, NANOGPT_WRITE);
  expect(turn.usage.cacheWriteTokens).toBe(6187);
  expect(turn.usage.cacheReadTokens).toBe(0);
  expect(turn.usage.tokensIn).toBe(6191);
});

test("a read reported only as cache_read_input_tokens is a cache read, and the details spelling still wins where both ride", async () => {
  const topLevel = await send({}, NANOGPT_READ_ONLY_TOP_LEVEL);
  expect(topLevel.usage.cacheReadTokens).toBe(6187);
  expect(topLevel.usage.cacheWriteTokens).toBe(0);
  const both = await send(
    {},
    { prompt: 1000, completion: 40, cached: 800, cacheWrite: 256, vendor: { ["cache_creation_input_tokens"]: 1, ["cache_read_input_tokens"]: 2 } },
  );
  expect(both.usage.cacheReadTokens).toBe(800);
  expect(both.usage.cacheWriteTokens).toBe(256);
});

test("an axis the frame does not carry stays absent: reasoning folds null, the cache axes take the fold's no-cache zero", async () => {
  // The null-vs-zero discipline the overlay held and the default mapper violated (`prompt_tokens ?? 0`,
  // `reasoning_tokens ?? 0`): a frame that names no `completion_tokens_details` reports no reasoning —
  // that is `null` (unknown), not a fabricated 0. The cache axes are the FOLD's documented rule
  // ("a wire that reports no cache has none", contracts/inference/usage.ts foldTokenUsage), so 0 is the
  // answer the law gives — the positive control beside it proves the frame still rode.
  const turn = await send({}, { prompt: 300, completion: 12 });
  expect(turn.usage.tokensIn).toBe(300);
  expect(turn.usage.tokensOut).toBe(12);
  expect(turn.usage).toMatchObject({ reasoningTokens: null, reasoningTokenProvenance: "unrecorded" });
  expect(turn.usage.cacheReadTokens).toBe(0);
  expect(turn.usage.cacheWriteTokens).toBe(0);
});

test("an OpenRouter turn sends neither deprecated usage switch, and the streamed turn still reports its usage", async () => {
  // OpenRouter documents `usage: { include: true }` and `stream_options: { include_usage: true }` as deprecated with no
  // effect on Chat Completions: usage rides every response (https://openrouter.ai/docs/cookbook/administration/usage-accounting).
  const { turn, sent } = await sendRecorded(
    { providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID), model: "openai/gpt-6-luna" },
    { prompt: 120, completion: 9 },
  );
  expect(sent.body["stream"]).toBe(true);
  expect(sent.body).not.toHaveProperty("usage");
  expect(sent.body).not.toHaveProperty("stream_options");
  expect(turn.usage.tokensIn).toBe(120);
  expect(turn.usage.tokensOut).toBe(9);
});
