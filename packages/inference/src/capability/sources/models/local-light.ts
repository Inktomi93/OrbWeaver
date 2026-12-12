// The built-in runtime's models, keyed by the ids `LOCAL_LIGHT_MODELS` spells once in contracts. Each curated local-light
// row states one model's own facts, so it reads its id through `localLightIdsOf` and the table holds no shared fact.

import { LOCAL_LIGHT_MODELS } from "@orb/contracts/inference";
import type { ModelTableId } from "./ids.ts";
import { idsOfKeys } from "./ids.ts";

const LOCAL_LIGHT_MODEL_KEYS = Object.values(LOCAL_LIGHT_MODELS);
type LocalLightModelKey = (typeof LOCAL_LIGHT_MODELS)[keyof typeof LOCAL_LIGHT_MODELS];

/** The ids of `keys`, as the built-in catalog lists them. */
export function localLightIdsOf(keys: readonly LocalLightModelKey[]): ModelTableId[] {
  return idsOfKeys(LOCAL_LIGHT_MODEL_KEYS, keys, [""]);
}
