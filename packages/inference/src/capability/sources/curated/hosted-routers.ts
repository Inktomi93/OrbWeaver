// Curated capability rows: the sampler set each hosted router's chat route documents, whatever model it routes to,
// composed FIRST so a model family's own stated set replaces it, and the advertised tier (a list that states a
// model's parameters, LiteRouter's `supported_parameters`, NanoGPT's declared `sampling_parameters`) replaces both.
// Without a row here a router's turns fall to the floor's empty set and every sampler is dropped. Each knob is one the
// provider's page names; a span the page does not state is the slider span the other curated rows use. Both routers
// forward a sampler to the model they route to, so whether the model honours it is the upstream model's, not the
// router's. The first row states the reasoning display OpenRouter's chat route offers, whatever model it routes to.
// The last rows state the token logprobs neither router returns.

import type { Range, SamplingCapability } from "@orb/contracts/inference";
import { LITEROUTER_PROVIDER_ID, NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import type { ShippedRowInput } from "../rows.ts";

const ANY_MODEL = ".*";
const DATED = "2026-11-15";

const PROBABILITY: Range = { min: 0, max: 1 };
const PENALTY: Range = { min: -2, max: 2 };
const TEMPERATURE: Range = { min: 0, max: 2 };
// NanoGPT states `top_k` as "1+" with no ceiling; 200 is the slider span the local-server rows use.
const NANOGPT_TOP_K: Range = { min: 1, max: 200 };
const NANOGPT_REPETITION: Range = { min: 0, max: 2 };
const MIROSTAT_MODE: Range = { min: 0, max: 2 };
// NanoGPT states no span for Mirostat's tau or eta; these are the local-server rows' spans.
const MIROSTAT_TAU: Range = { min: 0, max: 10 };

/** Every sampler NanoGPT's chat page names, with its span. The row offers all of them on a model the list does not
 *  declare; a declared model takes the ones its `sampling_parameters` names, each at this span unless the list states
 *  its own (`catalog/endpoint.ts`). */
export const NANOGPT_SAMPLER_SPANS = {
  temperature: TEMPERATURE,
  topP: PROBABILITY,
  topK: NANOGPT_TOP_K,
  // The page gives `top_a` no span; OpenRouter's catalog reader offers the same 0 to 1.
  topA: PROBABILITY,
  minP: PROBABILITY,
  typicalP: PROBABILITY,
  mirostatMode: MIROSTAT_MODE,
  mirostatTau: MIROSTAT_TAU,
  mirostatEta: PROBABILITY,
  frequencyPenalty: PENALTY,
  presencePenalty: PENALTY,
  repetitionPenalty: NANOGPT_REPETITION,
  banEos: true,
  seed: true,
  stop: true,
  logitBias: true,
} as const satisfies SamplingCapability;

export const hostedRouterRows = [
  // OpenRouter's chat body asks a model not to return its reasoning text with `reasoning.exclude`; the model still
  // reasons and bills it. Several upstreams ignore the field on a streamed turn, so the executor drops the reasoning a
  // hidden display still receives (`roles/executor.ts`); this row only makes the mode offered and sends `exclude`. The
  // Responses route ignores `exclude`, so the fact is the chat route's.
  {
    match: { model: ANY_MODEL, provider: OPENROUTER_PROVIDER_ID, api: "chat-completions" },
    generation: { reasoning: { displayModes: ["omitted"] } },
    evidence: {
      dated: "2026-12-10",
      cite: "openrouter.ai/docs/guides/best-practices/reasoning-tokens 'exclude: true - The model will still use reasoning, but it won't be returned in the response', Chat Completions only; streamed probes 2026-12-10 at effort high: honoured by google/gemini-4-neon (gen-1796969235-wSsd7fUsUYjYpchuo8T2, 0 reasoning chars; control gen-1796969241-j4HKHEzzI60Pyp0PaCc3, 217), openai/gpt-6.1-sol (gen-1796969276-0QdGZaZARPyUMXW5k4z7, 0; control gen-1796969278-4qFWpeS7pktuqzBAhBRk, 372) and deepseek/deepseek-v4.1-flash (gen-1796969281-zVEgI5mgSk0kXB6VuU6P, 0; control gen-1796969282-YyJhM8BffkIhn24kqpVH, 316); ignored by anthropic/claude-opus-5.5 (gen-1796969246-DmaQ7po0U7X9b7XkHna4, 91), anthropic/claude-haiku-5.5 (gen-1796969249-RlHKIXdfcvIaOUcvIJud, 91), anthropic/claude-sonnet-4.6 (gen-1796969251-ye3INrpiT1L6h7TMWNBh, 432) and x-ai/grok-4.7 (gen-1796969260-fxlaqBpkQZeYyWdJqwKl, 85)",
    },
  },
  {
    match: { model: ANY_MODEL, provider: NANOGPT_PROVIDER_ID },
    generation: { sampling: NANOGPT_SAMPLER_SPANS },
    evidence: {
      dated: DATED,
      cite: "docs.nano-gpt.com api-reference/endpoint/chat-completion, Sampling & Decoding Controls: every field optional, omitted ones take the provider default; invalid ranges 400 before the provider",
    },
  },
  {
    match: { model: ANY_MODEL, provider: LITEROUTER_PROVIDER_ID },
    // The Making Requests page names one sampler; a model whose list row states its parameters takes those instead.
    generation: { sampling: { temperature: TEMPERATURE } },
    evidence: {
      dated: DATED,
      cite: "docs.literouter.com/making-requests, Request body: temperature, 0-2, optional (default 1)",
    },
  },
  // Both routers take `logprobs` and `top_logprobs` without an error and return no token scores, whatever the model.
  {
    match: { model: ANY_MODEL, provider: NANOGPT_PROVIDER_ID },
    generation: { logprobs: null },
    evidence: {
      dated: "2026-12-06",
      cite: "docs.nano-gpt.com chat-completion names logprobs (boolean or integer); live 2026-12-06 logprobs true, top_logprobs 2 on meta-llama/llama-3.1-8b-instruct, openai/gpt-4.1-mini, deepseek-chat and deepseek/deepseek-v4-flash: 200 with no logprobs, streamed and not",
    },
  },
  {
    match: { model: ANY_MODEL, provider: LITEROUTER_PROVIDER_ID },
    generation: { logprobs: null },
    evidence: {
      dated: "2026-12-06",
      cite: "docs.literouter.com/making-requests names no logprobs field; live 2026-12-06 logprobs true, top_logprobs 2 on gpt-4o-mini:full-context, deepseek-v3.2, deepseek-v4-flash and deepseek-v4-flash-0731 (the last two list logprobs in their model rows): 200 with no logprobs, streamed and not",
    },
  },
] as const satisfies readonly ShippedRowInput[];
