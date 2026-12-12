// DeepSeek's direct API ids, keyed by model key, with each fact a curated row's id set reads. Every key is an id the
// direct API serves; a row that states a fact for all of them reads the whole table. The `deepseek/` router family stays
// a pattern row in the row file.

import type { IdPrefixes, ModelTableId } from "./ids.ts";
import { idsWhere } from "./ids.ts";

const DEEPSEEK_MODEL_KEYS = [
  "deepseek-flash",
  "deepseek-v4-flash",
  "deepseek-v4-flash-vision-exp",
  "deepseek-chat",
  "deepseek-reasoner",
  "deepseek-v4-pro",
] as const;
type DeepSeekModelKey = (typeof DEEPSEEK_MODEL_KEYS)[number];

// `servedBy` is the model that answers the id. `deepseek-chat` and `deepseek-reasoner` are documented as retired but still
// answer, served by the Flash model.
/** The models that answer the direct API's ids. */
export const DEEPSEEK_SERVING_MODELS = ["flash", "pro"] as const;
export type DeepSeekServingModel = (typeof DEEPSEEK_SERVING_MODELS)[number];

/** What one DeepSeek model states, each fact one row reads. */
export interface DeepSeekModelFacts {
  readonly servedBy: DeepSeekServingModel;
}

const DEEPSEEK_MODELS = {
  "deepseek-flash": { servedBy: "flash" },
  "deepseek-v4-flash": { servedBy: "flash" },
  "deepseek-v4-flash-vision-exp": { servedBy: "flash" },
  "deepseek-chat": { servedBy: "flash" },
  "deepseek-reasoner": { servedBy: "flash" },
  "deepseek-v4-pro": { servedBy: "pro" },
} as const satisfies Record<DeepSeekModelKey, DeepSeekModelFacts>;

/** The direct API's bare ids. */
export const DEEPSEEK_SPELLING = {
  direct: [""],
} as const satisfies Record<string, IdPrefixes>;

/** The DeepSeek ids whose facts `keep` accepts, under each of `prefixes`. */
export function deepSeekIds(keep: (facts: DeepSeekModelFacts) => boolean, prefixes: IdPrefixes): ModelTableId[] {
  return idsWhere({ keys: DEEPSEEK_MODEL_KEYS, facts: DEEPSEEK_MODELS }, keep, prefixes);
}
