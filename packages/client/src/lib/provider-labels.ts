// The plain names a person reads for the schema words of a provider row: its sign-in, its chat APIs and the tasks it
// serves. One home for the Connections pane and the Admin provider dialog, so a word names one thing in both. Pure and
// barrel-free, because node-side CT specs import it.

import type { CatalogStrategy, ChatApi, DeclaredRouteKey, Dialect, ModelInfoApi, ProviderAuth, SamplerKnob, Task, Wire } from "@orb/contracts/inference";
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
  // The wire takes a subscription row and an API-key row (D372); the row's own label says which.
  "agent-sdk": "Claude Agent SDK",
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

/** A connection's route named for a person: its chat API, or for the route that carries the tasks with no chat API its
 *  wire, then its path. Every surface that names a declared route reads this. */
export function declaredRouteLabel(route: DeclaredRouteKey): string {
  const name = route.api === null ? `${PROVIDER_WIRE_LABELS[route.wire]} (non-chat tasks)` : CHAT_API_LABELS[route.api];
  return route.path === null ? name : `${name} at ${route.path}`;
}

/** The transport package an OpenAI-compatible row speaks through. */
export const PROVIDER_DIALECT_LABELS: Record<Dialect, string> = {
  openai: "OpenAI",
  "openai-compatible": "Standard",
  openrouter: "OpenRouter",
};

/** Whose model-info API a row reads beside its model list, by the server or service that answers it. */
export const MODEL_INFO_API_LABELS: Record<ModelInfoApi, string> = {
  ollama: "Ollama",
  "llama-cpp": "llama.cpp",
  koboldcpp: "KoboldCpp",
  "lm-studio": "LM Studio",
  nanogpt: "NanoGPT",
  literouter: "LiteRouter",
  deepseek: "DeepSeek",
  openai: "OpenAI",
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

/** A task named as the Model roles name it. Structured output rides the Utility model's binding, so it has no role of its own and is the one name added here. */
export const PROVIDER_TASK_LABELS: Record<Task, string> = { ...CONNECTION_ROLE_LABELS, structured: "Structured output" };
