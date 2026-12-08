// @subject packages/inference/src/capability/sources/curated/openai.ts
// @subject packages/inference/src/capability/sources/curated/embedders.ts
// OpenAI models the direct list names resolve to their model pages' facts through the real resolve: `chat-latest` is a
// non-reasoning chat model with its own window, input and price, and `text-embedding-ada-002` is a 1536-wide embedder
// that takes no `dimensions`. Responses refuses a `max_output_tokens` under 16, so a smaller cap reaches that route
// raised to the floor, while Chat keeps it.
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
import { maxInputTokensOf, OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { ChatHistoryMessage } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { makeChatId, openAiResponsesServer, openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../../roles/runtime.fixtures.ts";

const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("a resolve must not reach the network")) };

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

test("chat-latest resolves as a non-reasoning chat model with its page's window, input and price", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const chat = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "chat-latest" });
  const facts = generation(chat.capability);

  expect({
    reasoning: facts.reasoning.enabled,
    window: facts.context.window,
    maxInput: maxInputTokensOf(facts),
    maxOutput: facts.output.maxTokens.max,
    input: facts.input,
    tools: facts.tools !== undefined,
    pricing: chat.features.pricing,
  }).toEqual({
    reasoning: false,
    window: 400_000,
    maxInput: 272_000,
    maxOutput: 128_000,
    input: ["text", "image"],
    tools: true,
    pricing: { inputPerMTok: 5, outputPerMTok: 30, cacheReadPerMTok: 0.5 },
  });
});

test("text-embedding-ada-002 resolves 1536 wide and takes no dimensions, beside a text-embedding-3 model that does", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const ada = await wireConnection(root, { task: "embed", providerId: OPENAI_PROVIDER_ID, model: "text-embedding-ada-002" });
  const small = await wireConnection(root, { task: "embed", providerId: OPENAI_PROVIDER_ID, model: "text-embedding-3-small" });

  const widthOf = (capability: Capability): { readonly dims?: number; readonly mrl?: boolean } =>
    capability.kind === "embedding" ? { dims: capability.embedding.dims, mrl: capability.embedding.mrl } : {};
  expect(widthOf(ada.capability)).toEqual({ dims: 1536, mrl: false });
  // The control: the model that honours `dimensions` states it, so the cell is the model's own.
  expect(widthOf(small.capability)).toEqual({ dims: 1536, mrl: true });
});

const USER_LINE: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Hello." }] };
/** A cap under Responses' floor. */
const SMALL_CAP = 8;

async function sentCap(api: "chat-completions" | "responses"): Promise<unknown> {
  const recorded: RecordedRequest[] = [];
  if (api === "responses") {
    using server = openAiResponsesServer(recorded, () => ({ kind: "text", text: "Hi." }));
    await turnOn(api, server.execute);
  } else {
    using server = openAiServer(recorded, () => ({}));
    await turnOn(api, server.execute);
  }
  const [sent] = recorded;
  return api === "responses" ? sent?.body["max_output_tokens"] : sent?.body["max_completion_tokens"];
}

async function turnOn(api: "chat-completions" | "responses", providerFetch: typeof fetch): Promise<void> {
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "gpt-6-luna", api });
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    chatId: makeChatId(),
    params: { maxOutputTokens: SMALL_CAP, effort: "none" },
    systemPrompt: { static: "", dynamic: "" },
    history: [USER_LINE],
  });
}

test("a cap under Responses' floor reaches that route raised to the floor, and Chat sends it as asked", async () => {
  expect(await sentCap("responses")).toBe(16);
  // The control: the same cap on Chat, which has no such floor, rides unchanged.
  expect(await sentCap("chat-completions")).toBe(SMALL_CAP);
});
