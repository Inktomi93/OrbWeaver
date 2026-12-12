// The open-weight vendors' ids as OpenRouter serves them, keyed by the full router id, with each fact a measured row's
// id set reads. A vendor with its own table (Qwen, Mistral, Meta, DeepSeek) is not here.

import type { IdPrefixes, ModelTableId } from "./ids.ts";
import { idsWhere } from "./ids.ts";

const OPEN_WEIGHT_MODEL_KEYS = ["nousresearch/hermes-4-405b", "minimax/minimax-m4", "xiaomi/mimo-v2.6-flash"] as const;
type OpenWeightModelKey = (typeof OPEN_WEIGHT_MODEL_KEYS)[number];

/** What one open-weight model states, each fact one row reads. */
export interface OpenWeightModelFacts {
  /** On OpenRouter its reasoning comes back as reply prose with no tags, so a row turns reasoning off. */
  readonly openRouterReasoningOff: boolean;
  /** On OpenRouter a thinking turn runs at the author's fixed temperature and top-p, so both apply only with reasoning off. */
  readonly openRouterOffOnlySamplers: boolean;
}

const OPEN_WEIGHT_MODELS = {
  "nousresearch/hermes-4-405b": { openRouterReasoningOff: true, openRouterOffOnlySamplers: false },
  "minimax/minimax-m4": { openRouterReasoningOff: false, openRouterOffOnlySamplers: true },
  "xiaomi/mimo-v2.6-flash": { openRouterReasoningOff: false, openRouterOffOnlySamplers: true },
} as const satisfies Record<OpenWeightModelKey, OpenWeightModelFacts>;

/** The full router ids, with no prefix. */
export const OPEN_WEIGHT_SPELLING = {
  routed: [""],
} as const satisfies Record<string, IdPrefixes>;

/** The open-weight ids whose facts `keep` accepts, under each of `prefixes`. */
export function openWeightIds(keep: (facts: OpenWeightModelFacts) => boolean, prefixes: IdPrefixes): ModelTableId[] {
  return idsWhere({ keys: OPEN_WEIGHT_MODEL_KEYS, facts: OPEN_WEIGHT_MODELS }, keep, prefixes);
}
