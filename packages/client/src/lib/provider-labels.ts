// The plain names a person reads for the schema words of a provider row: its sign-in, its chat APIs and the tasks it
// serves. One home for the Connections pane and the Admin provider dialog, so a word names one thing in both. Pure and
// barrel-free, because node-side CT specs import it.

import type { CatalogStrategy, ChatApi, Dialect, EndpointFeatures, ProviderAuth, SamplerKnob, Task, Wire } from "@orb/contracts/inference";
import { CONNECTION_ROLE_LABELS } from "./connection-roles.ts";

/** What each sign-in is called: the Connections picker's group names, and the Admin dialog's Sign-in options. */
export const PROVIDER_AUTH_LABELS: Record<ProviderAuth, string> = {
  apiKey: "Hosted (key)",
  endpoint: "Your own server (URL)",
  oauthToken: "Subscription",
  none: "Built-in",
};

/** The api-picker labels (the protocol axis), keyed on `ChatApi` so a new member is a `tsc` error. */
export const CHAT_API_LABELS: Record<ChatApi, string> = {
  "chat-completions": "Chat Completions",
  responses: "Responses",
  "agent-sdk": "Agent SDK (Claude subscription)",
  "anthropic-messages": "Anthropic Messages",
  "google-generative-ai": "Google Gemini",
};

/** A wire named by the service it speaks to, in the words its chat API already carries. */
export const PROVIDER_WIRE_LABELS: Record<Wire, string> = {
  "openai-compat": "OpenAI-compatible",
  "anthropic-messages": CHAT_API_LABELS["anthropic-messages"],
  "google-generative-ai": CHAT_API_LABELS["google-generative-ai"],
  "agent-sdk": CHAT_API_LABELS["agent-sdk"],
  "local-light": "Built-in runtime",
};

/** The transport package an OpenAI-compatible row speaks through. */
export const PROVIDER_DIALECT_LABELS: Record<Dialect, string> = {
  "openai-compatible": "Standard",
  openrouter: "OpenRouter",
};

/** Where a row's model list comes from. */
export const PROVIDER_CATALOG_LABELS: Record<CatalogStrategy, string> = {
  url: "The server's own list",
  builtin: "Built-in list",
};

/** A sampler's plain name from its key ("repetitionPenaltyRange" → "repetition penalty range"). */
export function samplerKnobWords(knob: SamplerKnob): string {
  return knob.replaceAll(/([A-Z])/gu, " $1").toLowerCase();
}

/** What a server quirk is called where an admin edits a provider row: one plain name per `EndpointFeatures` field, so a
 *  new schema field fails `tsc` here until it is named. */
export const ENDPOINT_FEATURE_LABELS: Record<keyof EndpointFeatures, string> = {
  prefill: "Continuing a partial reply",
  prefillSuppressesThinking: "Continuing a reply turns thinking off",
  strictJson: "Strict tool input",
  structuredMode: "Structured output format",
  effort: "Reasoning effort field",
  effortMaxLiteral: "Send max effort as written",
  outputCapField: "Output limit field",
  images: "Image generation route",
  modelInfoApi: "Model info API",
  nativeChat: "Native chat route",
  responsesReasoningStream: "Responses reasoning stream",
  detectServer: "Detect the server kind",
  keyCheckPath: "Key check path",
  forbiddenIsNotCredentialVerdict: "A 403 is not a key failure",
  rerankPath: "Rerank path",
  sleep: "Sleep and wake paths",
  reasoningKeys: "Reasoning fields in the stream",
  betaChatPath: "Beta chat path",
  samplerKeys: "Sampler request field",
  samplerAliases: "Sampler extra spellings",
  samplerOrder: "Sampler order vocabulary",
  bannedStrings: "Banned phrases form",
  samplerEnvelope: "Extra samplers envelope",
  antislop: "Antislop proxy",
  tokenizeApi: "Tokenize endpoint",
  thinkingOff: "Thinking switch",
  reasoningBudgetField: "Thinking budget field",
  keepAlive: "Keep the model loaded for",
  numBatch: "Prompt batch size",
  pricing: "Price",
  concurrency: "At once",
  embedBatch: "Embedding batch",
  requestTimeoutMs: "Request deadline (ms)",
};

/** The parts of a quirk that holds several fields, named for the row of its editor. Each part keys on the schema's own member. */
export const ENDPOINT_FEATURE_PART_LABELS = {
  sleep: { isSleepingPath: "check path", wakePath: "wake path" },
  pricing: {
    inputPerMTok: "input, USD per million tokens",
    outputPerMTok: "output, USD per million tokens",
    cacheReadPerMTok: "cache read, USD per million tokens",
    cacheWritePerMTok: "cache write, USD per million tokens",
  },
  concurrency: { embed: "embeddings", imageEmbed: "image embeddings", summarize: "summaries" },
  embedBatch: { maxTokens: "tokens per request", floorTokensPerSec: "slowest tokens per second" },
} as const satisfies {
  readonly sleep: Record<keyof NonNullable<EndpointFeatures["sleep"]>, string>;
  readonly pricing: Record<keyof NonNullable<EndpointFeatures["pricing"]>, string>;
  readonly concurrency: Record<keyof NonNullable<EndpointFeatures["concurrency"]>, string>;
  readonly embedBatch: Record<keyof NonNullable<EndpointFeatures["embedBatch"]>, string>;
};

/** A task named as the Model roles name it. Structured output rides the Utility model's binding, so it has no role of its own and is the one name added here. */
export const PROVIDER_TASK_LABELS: Record<Task, string> = { ...CONNECTION_ROLE_LABELS, structured: "Structured output" };
