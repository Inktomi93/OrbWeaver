// One reader per vendor that lists its models in its own shape: the hosted lists (Anthropic, Google, OpenRouter,
// OpenAI, DeepSeek, LiteRouter, NanoGPT) and the own servers' model-info APIs (KoboldCpp, llama.cpp, LM Studio,
// Ollama). A server with no list of its own reads through the generic OpenAI-shape list in
// `packages/inference/src/catalog/endpoint.ts`.

import type { ModelInfoApi } from "@orb/contracts/inference";
import type { ModelInfoReader } from "#src/contract/catalog.ts";
import { deepSeekReader } from "./deepseek.ts";
import { koboldCppReader } from "./koboldcpp.ts";
import { liteRouterReader } from "./literouter.ts";
import { llamaCppReader } from "./llama-cpp.ts";
import { lmStudioReader } from "./lm-studio.ts";
import { nanoGptReader } from "./nanogpt.ts";
import { ollamaReader } from "./ollama.ts";
import { openAiReader } from "./openai.ts";

export { fetchAnthropicModels, listAnthropicModels } from "./anthropic.ts";
export { fetchGoogleModels, listGoogleModels } from "./google.ts";
export { fetchOpenRouterCatalog, fetchOpenRouterUpstreams } from "./openrouter.ts";

/** The reader each `modelInfoApi` names. Total over the union, so a new member fails `tsc` here until it has one. */
export const MODEL_INFO_READERS: Readonly<Record<ModelInfoApi, ModelInfoReader>> = {
  ollama: ollamaReader,
  "llama-cpp": llamaCppReader,
  koboldcpp: koboldCppReader,
  "lm-studio": lmStudioReader,
  nanogpt: nanoGptReader,
  literouter: liteRouterReader,
  deepseek: deepSeekReader,
  openai: openAiReader,
};
