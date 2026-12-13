import { z } from "zod";

/** The id of the built-in vLLM row. */
export const VLLM_PROVIDER_ID = "vllm";
/** The id of the built-in OpenRouter row. */
export const OPENROUTER_PROVIDER_ID = "openrouter";
export const providerIdSchema = z.string();
