// Qwen's ids as the routers serve them, keyed by model key, with each fact a curated or measured row's id set reads.

import type { IdPrefixes, ModelTableId } from "./ids.ts";
import { idsWhere } from "./ids.ts";

const QWEN_MODEL_KEYS = [
  "qwen4-max",
  "qwen3-max",
  "qwen3.7-plus",
  "qwen-plus",
  "qwen3.6-plus",
  "qwen3.8-flash",
  "qwen3.8-27b",
  "qwen3-coder-plus",
  "qwen3-coder-flash",
] as const;
type QwenModelKey = (typeof QWEN_MODEL_KEYS)[number];

/** What one Qwen model states, each fact one row reads. */
export interface QwenModelFacts {
  /** OpenRouter takes explicit cache breakpoints with fixed five-minute writes. */
  readonly openRouterExplicitCache: boolean;
  /** OpenRouter runs its tool calls in parallel. */
  readonly openRouterParallelTools: boolean;
  /** NanoGPT enforces a strict `json_schema`. */
  readonly nanoGptSchema: boolean;
}

const QWEN_MODELS = {
  "qwen4-max": { openRouterExplicitCache: true, openRouterParallelTools: true, nanoGptSchema: false },
  "qwen3-max": { openRouterExplicitCache: true, openRouterParallelTools: false, nanoGptSchema: false },
  "qwen3.7-plus": { openRouterExplicitCache: true, openRouterParallelTools: true, nanoGptSchema: true },
  "qwen-plus": { openRouterExplicitCache: true, openRouterParallelTools: false, nanoGptSchema: false },
  "qwen3.6-plus": { openRouterExplicitCache: true, openRouterParallelTools: false, nanoGptSchema: false },
  "qwen3.8-flash": { openRouterExplicitCache: true, openRouterParallelTools: true, nanoGptSchema: false },
  "qwen3.8-27b": { openRouterExplicitCache: false, openRouterParallelTools: true, nanoGptSchema: false },
  "qwen3-coder-plus": { openRouterExplicitCache: true, openRouterParallelTools: false, nanoGptSchema: false },
  "qwen3-coder-flash": { openRouterExplicitCache: true, openRouterParallelTools: false, nanoGptSchema: false },
} as const satisfies Record<QwenModelKey, QwenModelFacts>;

/** The routers' `qwen/` namespace. */
export const QWEN_SPELLING = {
  routed: ["qwen/"],
} as const satisfies Record<string, IdPrefixes>;

/** The Qwen ids whose facts `keep` accepts, under each of `prefixes`. */
export function qwenIds(keep: (facts: QwenModelFacts) => boolean, prefixes: IdPrefixes): ModelTableId[] {
  return idsWhere({ keys: QWEN_MODEL_KEYS, facts: QWEN_MODELS }, keep, prefixes);
}
