// xAI's Grok ids, keyed by model key, with each fact a curated row's id set reads. An alias such as `grok-4.5-latest` is
// its own key with the facts of the model it names. The Grok family stays a pattern row.

import type { IdPrefixes, ModelTableId } from "./ids.ts";
import { idsWhere } from "./ids.ts";

const XAI_MODEL_KEYS = [
  "grok-4.7",
  "grok-4.6",
  "grok-4.5",
  "grok-4.5-latest",
  "grok-build-latest",
  "grok-4.3",
  "grok-4.3-latest",
  "grok-4.20",
  "grok-4.20-0309-reasoning",
  "grok-4.20-0309-non-reasoning",
  "grok-4.20-multi-agent-0309",
  "grok-build-0.1",
  "grok-code-fast",
  "grok-code-fast-1",
  "grok-code-fast-1-0825",
] as const;
type XaiModelKey = (typeof XAI_MODEL_KEYS)[number];

// The reasoning control the model data lists: the efforts low to xhigh, with or without `none` as the off
// switch, no control, or a control no source here states.
const REASONING = ["mandatory-low-to-xhigh", "low-to-xhigh", "none", "unstated"] as const;
// The model data's `maxPromptLength` row the id takes.
const WINDOW = ["1m", "500k", "256k", "unstated"] as const;

/** What one xAI model states, each fact one row reads. */
export interface XaiModelFacts {
  readonly reasoning: (typeof REASONING)[number];
  readonly window: (typeof WINDOW)[number];
  /** Takes tools, with parallel calls on by default. */
  readonly parallelTools: boolean;
}

const XAI_MODELS = {
  "grok-4.7": { reasoning: "mandatory-low-to-xhigh", window: "500k", parallelTools: true },
  "grok-4.6": { reasoning: "mandatory-low-to-xhigh", window: "500k", parallelTools: true },
  "grok-4.5": { reasoning: "mandatory-low-to-xhigh", window: "500k", parallelTools: true },
  "grok-4.5-latest": { reasoning: "mandatory-low-to-xhigh", window: "500k", parallelTools: true },
  "grok-build-latest": { reasoning: "mandatory-low-to-xhigh", window: "500k", parallelTools: true },
  "grok-4.3": { reasoning: "low-to-xhigh", window: "1m", parallelTools: true },
  "grok-4.3-latest": { reasoning: "low-to-xhigh", window: "1m", parallelTools: true },
  "grok-4.20": { reasoning: "unstated", window: "1m", parallelTools: true },
  "grok-4.20-0309-reasoning": { reasoning: "unstated", window: "1m", parallelTools: true },
  "grok-4.20-0309-non-reasoning": { reasoning: "unstated", window: "1m", parallelTools: true },
  "grok-4.20-multi-agent-0309": { reasoning: "unstated", window: "1m", parallelTools: true },
  "grok-build-0.1": { reasoning: "none", window: "256k", parallelTools: false },
  "grok-code-fast": { reasoning: "none", window: "256k", parallelTools: false },
  "grok-code-fast-1": { reasoning: "none", window: "256k", parallelTools: false },
  "grok-code-fast-1-0825": { reasoning: "none", window: "256k", parallelTools: false },
} as const satisfies Record<XaiModelKey, XaiModelFacts>;

/** xAI's own ids, with or without OpenRouter's `x-ai/` namespace. */
export const XAI_SPELLING = {
  any: ["", "x-ai/"],
} as const satisfies Record<string, IdPrefixes>;

/** The xAI ids whose facts `keep` accepts, under each of `prefixes`. */
export function xaiIds(keep: (facts: XaiModelFacts) => boolean, prefixes: IdPrefixes): ModelTableId[] {
  return idsWhere({ keys: XAI_MODEL_KEYS, facts: XAI_MODELS }, keep, prefixes);
}
