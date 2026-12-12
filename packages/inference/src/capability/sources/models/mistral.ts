// Mistral's ids as the routers serve them, keyed by model key, with each fact a measured row's id set reads. A dotted
// `.0` release spelling is its own key.

import type { IdPrefixes, ModelTableId } from "./ids.ts";
import { idsWhere } from "./ids.ts";

const MISTRAL_MODEL_KEYS = ["mistral-large-4", "mistral-large-4.0"] as const;
type MistralModelKey = (typeof MISTRAL_MODEL_KEYS)[number];

/** What one Mistral model states, each fact one row reads. */
export interface MistralModelFacts {
  /** OpenRouter runs its tool calls in parallel. */
  readonly openRouterParallelTools: boolean;
}

const MISTRAL_MODELS = {
  "mistral-large-4": { openRouterParallelTools: true },
  "mistral-large-4.0": { openRouterParallelTools: true },
} as const satisfies Record<MistralModelKey, MistralModelFacts>;

/** The routers' `mistralai/` namespace. */
export const MISTRAL_SPELLING = {
  routed: ["mistralai/"],
} as const satisfies Record<string, IdPrefixes>;

/** The Mistral ids whose facts `keep` accepts, under each of `prefixes`. */
export function mistralIds(keep: (facts: MistralModelFacts) => boolean, prefixes: IdPrefixes): ModelTableId[] {
  return idsWhere({ keys: MISTRAL_MODEL_KEYS, facts: MISTRAL_MODELS }, keep, prefixes);
}
