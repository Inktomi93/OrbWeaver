// The sampler spans every source states alike: a probability, a penalty, the OpenAI temperature, the `top_k` slider,
// the repetition multiplier and the Mirostat knobs. A span one vendor's wire bends (llama.cpp's repetition floor,
// NanoGPT's `top_k` floor) stays beside its own rows.

import type { Range } from "@orb/contracts/inference";

export const PROBABILITY: Range = { min: 0, max: 1 };
export const PENALTY: Range = { min: -2, max: 2 };
export const OPENAI_TEMPERATURE: Range = { min: 0, max: 2 };
// No list states a `top_k` ceiling; 200 is the slider span.
export const TOP_K: Range = { min: 0, max: 200 };
export const REPETITION_MULTIPLIER: Range = { min: 0, max: 2 };
export const MIROSTAT_MODE: Range = { min: 0, max: 2 };
export const MIROSTAT_TAU: Range = { min: 0, max: 10 };
