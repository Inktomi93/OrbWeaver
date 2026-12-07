// What the advertised readers state alike, whichever list they read: the knob ranges a parameter list names, the effort
// words a catalog uses, the output-cap floor and the structured carrier a list can state.

import type { EffortLevel, SamplingCapability, StructuredShape } from "@orb/contracts/inference";
import { EFFORT_LEVELS } from "@orb/contracts/inference";

/** The smallest output cap a list can state: a bogus 0 must not zero the range. */
export const MIN_OUTPUT_TOKENS = 1;

const TEMP_RANGE = { min: 0, max: 2 };
const TOP_P_RANGE = { min: 0, max: 1 };
const TOP_K_RANGE = { min: 0, max: 200 };
const PENALTY_RANGE = { min: -2, max: 2 };
const REPETITION_RANGE = { min: 0, max: 2 };
const MIN_P_RANGE = { min: 0, max: 1 };
const TOP_A_RANGE = { min: 0, max: 1 };

/** The carriers a list that states structured output names: a schema, or none. */
export function schemaShapes(stated: boolean): StructuredShape[] {
  return stated ? ["schema"] : [];
}

/** Whether a catalog's effort word is one of the model effort levels (`EFFORT_LEVELS`). A server's thinking descriptor also
 *  states `true`/`false`, which are switches, never levels. */
export function isModelEffortLevel(value: boolean | string): value is EffortLevel {
  return typeof value === "string" && EFFORT_LEVELS.includes(value);
}

/** A cold/empty `supported` set yields the permissive baseline (temperature + top_p). The names are OpenRouter's
 *  `supported_parameters`, which LiteRouter's list states in the same vocabulary. */
export function samplingFromOr(supported: ReadonlySet<string>): SamplingCapability {
  return supported.size === 0 ? { temperature: TEMP_RANGE, topP: TOP_P_RANGE } : listedKnobs(supported);
}

/** The knobs a parameter list names, and no others: an empty list names none. */
export function listedKnobs(supported: ReadonlySet<string>): SamplingCapability {
  return {
    ...(supported.has("temperature") ? { temperature: TEMP_RANGE } : {}),
    ...(supported.has("top_p") ? { topP: TOP_P_RANGE } : {}),
    ...(supported.has("top_k") ? { topK: TOP_K_RANGE } : {}),
    ...(supported.has("frequency_penalty") ? { frequencyPenalty: PENALTY_RANGE } : {}),
    ...(supported.has("presence_penalty") ? { presencePenalty: PENALTY_RANGE } : {}),
    ...(supported.has("repetition_penalty") ? { repetitionPenalty: REPETITION_RANGE } : {}),
    ...(supported.has("min_p") ? { minP: MIN_P_RANGE } : {}),
    ...(supported.has("top_a") ? { topA: TOP_A_RANGE } : {}),
    ...(supported.has("seed") ? { seed: true } : {}),
    ...(supported.has("logit_bias") ? { logitBias: true } : {}),
    ...(supported.has("stop") ? { stop: true } : {}),
  };
}
