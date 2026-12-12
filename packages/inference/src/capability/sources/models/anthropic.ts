// Anthropic's models, keyed by model key, with each fact a curated or measured row's id set reads. A row reads its ids
// from this table through `anthropicIds`; a family pattern row (`claude-opus-5`, a generation and its point releases)
// stays in the row file.

import type { IdPrefixes, ModelTableId } from "./ids.ts";
import { idsOfKeys, idsWhere } from "./ids.ts";

const ANTHROPIC_MODEL_KEYS = [
  "claude-haiku-4.5",
  "claude-haiku-5.5",
  "claude-sonnet-4.6",
  "claude-sonnet-5",
  "claude-sonnet-5.5",
  "claude-opus-4.5",
  "claude-opus-4.6",
  "claude-opus-4.7",
  "claude-opus-4.8",
  "claude-opus-5",
  "claude-opus-5.5",
  "claude-fable-5",
  "claude-fable-5.1",
  "claude-fable-5.2",
  "claude-mythos-5",
  "claude-mythos-5.1",
  "claude-mythos-5.2",
  "claude-mythos-preview",
] as const;
/** A model key the Anthropic table states. */
export type AnthropicModelKey = (typeof ANTHROPIC_MODEL_KEYS)[number];

// How the model handles a `system` row inside `messages`, measured on the direct wire: it obeys a tail row, or takes one
// with 200 and ignores its instruction more often than not (its trailing rows fold to user text). An unmeasured point
// release stays on the fail-closed family cell, and haiku-4.5 400s any system row.
const SYSTEM_ROW = ["obeys", "accepts", "unmeasured"] as const;
// The direct wire's sampler set: the measured 4.x set, the measured stop list alone, the docs' stop list alone, or none.
const SAMPLERS = ["full-measured", "stop-measured", "stop-stated", "unstated"] as const;

/** What one Anthropic model states, each fact one row reads. */
export interface AnthropicModelFacts {
  readonly systemRow: (typeof SYSTEM_ROW)[number];
  /** Writes progress updates under the thinking display beta. */
  readonly displayUpdates: boolean;
  readonly samplers: (typeof SAMPLERS)[number];
  /** OpenRouter's upstream drops a history `system` row for this model. */
  readonly openRouterDropsHistorySystemRows: boolean;
  /** A limited-access id the probe key cannot reach, stated from the docs alone. */
  readonly limitedPreview: boolean;
}

const ANTHROPIC_MODELS = {
  "claude-haiku-4.5": {
    systemRow: "unmeasured",
    displayUpdates: false,
    samplers: "full-measured",
    openRouterDropsHistorySystemRows: false,
    limitedPreview: false,
  },
  "claude-haiku-5.5": {
    systemRow: "accepts",
    displayUpdates: false,
    samplers: "stop-measured",
    openRouterDropsHistorySystemRows: false,
    limitedPreview: false,
  },
  "claude-sonnet-4.6": {
    systemRow: "unmeasured",
    displayUpdates: false,
    samplers: "full-measured",
    openRouterDropsHistorySystemRows: false,
    limitedPreview: false,
  },
  "claude-sonnet-5": { systemRow: "accepts", displayUpdates: false, samplers: "stop-measured", openRouterDropsHistorySystemRows: false, limitedPreview: false },
  "claude-sonnet-5.5": { systemRow: "obeys", displayUpdates: false, samplers: "stop-measured", openRouterDropsHistorySystemRows: false, limitedPreview: false },
  "claude-opus-4.5": {
    systemRow: "unmeasured",
    displayUpdates: false,
    samplers: "full-measured",
    openRouterDropsHistorySystemRows: false,
    limitedPreview: false,
  },
  "claude-opus-4.6": {
    systemRow: "unmeasured",
    displayUpdates: false,
    samplers: "full-measured",
    openRouterDropsHistorySystemRows: false,
    limitedPreview: false,
  },
  "claude-opus-4.7": {
    systemRow: "unmeasured",
    displayUpdates: false,
    samplers: "stop-measured",
    openRouterDropsHistorySystemRows: false,
    limitedPreview: false,
  },
  "claude-opus-4.8": { systemRow: "obeys", displayUpdates: false, samplers: "stop-measured", openRouterDropsHistorySystemRows: false, limitedPreview: false },
  "claude-opus-5": { systemRow: "obeys", displayUpdates: false, samplers: "stop-measured", openRouterDropsHistorySystemRows: true, limitedPreview: false },
  "claude-opus-5.5": { systemRow: "obeys", displayUpdates: true, samplers: "stop-measured", openRouterDropsHistorySystemRows: false, limitedPreview: false },
  "claude-fable-5": { systemRow: "obeys", displayUpdates: true, samplers: "stop-measured", openRouterDropsHistorySystemRows: false, limitedPreview: false },
  "claude-fable-5.1": { systemRow: "obeys", displayUpdates: true, samplers: "stop-measured", openRouterDropsHistorySystemRows: false, limitedPreview: false },
  "claude-fable-5.2": { systemRow: "obeys", displayUpdates: true, samplers: "stop-measured", openRouterDropsHistorySystemRows: false, limitedPreview: false },
  "claude-mythos-5": {
    systemRow: "unmeasured",
    displayUpdates: false,
    samplers: "stop-stated",
    openRouterDropsHistorySystemRows: false,
    limitedPreview: false,
  },
  "claude-mythos-5.1": {
    systemRow: "unmeasured",
    displayUpdates: true,
    samplers: "stop-stated",
    openRouterDropsHistorySystemRows: false,
    limitedPreview: false,
  },
  "claude-mythos-5.2": {
    systemRow: "unmeasured",
    displayUpdates: true,
    samplers: "stop-stated",
    openRouterDropsHistorySystemRows: false,
    limitedPreview: false,
  },
  "claude-mythos-preview": {
    systemRow: "unmeasured",
    displayUpdates: false,
    samplers: "unstated",
    openRouterDropsHistorySystemRows: false,
    limitedPreview: true,
  },
} as const satisfies Record<AnthropicModelKey, AnthropicModelFacts>;

/** How a row spells Claude ids: the direct API's `claude-` ids, or also the `claude/` and `anthropic/` router spellings. */
export interface AnthropicSpelling {
  readonly prefixes: IdPrefixes;
  readonly routerSlash: boolean;
}

export const ANTHROPIC_SPELLING = {
  direct: { prefixes: [""], routerSlash: false },
  any: { prefixes: ["", "anthropic/"], routerSlash: true },
} as const satisfies Record<string, AnthropicSpelling>;

const CLAUDE_DASH = "claude-";

/** The Anthropic ids whose facts `keep` accepts, in `spelling`. */
export function anthropicIds(keep: (facts: AnthropicModelFacts) => boolean, spelling: AnthropicSpelling): ModelTableId[] {
  return idsWhere({ keys: ANTHROPIC_MODEL_KEYS, facts: ANTHROPIC_MODELS }, keep, spelling.prefixes, (key) =>
    spelling.routerSlash ? [key, `claude/${key.slice(CLAUDE_DASH.length)}`] : [key],
  );
}

/** The bare ids of `keys`: the rows that state one model's own value, such as its price. */
export function anthropicIdsOf(keys: readonly AnthropicModelKey[]): ModelTableId[] {
  return idsOfKeys(ANTHROPIC_MODEL_KEYS, keys, [""]);
}
