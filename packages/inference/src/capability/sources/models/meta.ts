// Meta's ids as the routers serve them, keyed by model key, with each fact a measured row's id set reads.

import type { IdPrefixes, ModelTableId } from "./ids.ts";
import { idsWhere } from "./ids.ts";

const META_MODEL_KEYS = ["muse-spark-1.3"] as const;
type MetaModelKey = (typeof META_MODEL_KEYS)[number];

/** What one Meta model states, each fact one row reads. */
export interface MetaModelFacts {
  /** NanoGPT takes the efforts minimal to max. */
  readonly nanoGptMaxEffort: boolean;
}

const META_MODELS = {
  "muse-spark-1.3": { nanoGptMaxEffort: true },
} as const satisfies Record<MetaModelKey, MetaModelFacts>;

/** The routers' `meta/` namespace. */
export const META_SPELLING = {
  routed: ["meta/"],
} as const satisfies Record<string, IdPrefixes>;

/** The Meta ids whose facts `keep` accepts, under each of `prefixes`. */
export function metaIds(keep: (facts: MetaModelFacts) => boolean, prefixes: IdPrefixes): ModelTableId[] {
  return idsWhere({ keys: META_MODEL_KEYS, facts: META_MODELS }, keep, prefixes);
}
