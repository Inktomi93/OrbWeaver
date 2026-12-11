// What the advertised readers state alike, whichever list they read: the knob ranges a parameter list names, the effort
// words a catalog uses, the output-cap floor and the structured carrier a list can state.

import type { EffortLevel, SamplingCapability, StructuredShape } from "@orb/contracts/inference";
import { DEFAULT_SAMPLER_KEYS, EFFORT_LEVELS } from "@orb/contracts/inference";
import { OPENAI_TEMPERATURE, PENALTY, PROBABILITY } from "../ranges.ts";

/** The smallest output cap a list can state: a bogus 0 must not zero the range. */
export const MIN_OUTPUT_TOKENS = 1;

const TOP_K_RANGE = { min: 0, max: 200 };
const REPETITION_RANGE = { min: 0, max: 2 };

/** The carriers a list that states structured output names: a schema, or none. */
export function schemaShapes(stated: boolean): StructuredShape[] {
  return stated ? ["schema"] : [];
}

/** Whether a catalog's effort word is one of the model effort levels (`EFFORT_LEVELS`). A server's thinking descriptor also
 *  states `true`/`false`, which are switches, never levels. */
export function isModelEffortLevel(value: boolean | string): value is EffortLevel {
  return typeof value === "string" && EFFORT_LEVELS.includes(value);
}

/** The effort levels a catalog's word list names, in `EFFORT_LEVELS` order, or nothing when it names none. A list that is
 *  unreadable, absent or names only words this app has no level for states nothing, never every level. */
export function effortLevelsOf(words: readonly (boolean | string | null)[] | null | undefined): EffortLevel[] | undefined {
  const levels = EFFORT_LEVELS.filter((level) => words?.includes(level) === true);
  return levels.length === 0 ? undefined : levels;
}

/** A cold/empty `supported` set yields the permissive baseline (temperature + top_p). The names are OpenRouter's
 *  `supported_parameters`, which LiteRouter's list states in the same vocabulary. */
export function samplingFromOr(supported: ReadonlySet<string>): SamplingCapability {
  return supported.size === 0 ? { temperature: OPENAI_TEMPERATURE, topP: PROBABILITY } : listedKnobs(supported);
}

/** The knobs a parameter list names, and no others: an empty list names none. */
export function listedKnobs(supported: ReadonlySet<string>): SamplingCapability {
  return {
    ...(supported.has(DEFAULT_SAMPLER_KEYS.temperature) ? { temperature: OPENAI_TEMPERATURE } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.topP) ? { topP: PROBABILITY } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.topK) ? { topK: TOP_K_RANGE } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.frequencyPenalty) ? { frequencyPenalty: PENALTY } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.presencePenalty) ? { presencePenalty: PENALTY } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.repetitionPenalty) ? { repetitionPenalty: REPETITION_RANGE } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.minP) ? { minP: PROBABILITY } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.topA) ? { topA: PROBABILITY } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.seed) ? { seed: true } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.logitBias) ? { logitBias: true } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.stop) ? { stop: true } : {}),
  };
}
