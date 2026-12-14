// What the advertised readers state alike, whichever list they read: the knob ranges a parameter list names, the effort
// words a catalog uses, the output-cap floor and the structured carrier a list can state.

import type { CapabilityOverride, EffortLevel, SamplingCapability, StructuredShape } from "@orb/contracts/inference";
import { DEFAULT_SAMPLER_KEYS, EFFORT_LEVELS, matchesModelAlone, SAMPLER_KNOBS } from "@orb/contracts/inference";
import { OPENAI_TEMPERATURE, PENALTY, PROBABILITY, REPETITION_MULTIPLIER, TOP_K } from "../ranges.ts";

/** The smallest output cap a list can state: a bogus 0 must not zero the range. */
export const MIN_OUTPUT_TOKENS = 1;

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
    ...(supported.has(DEFAULT_SAMPLER_KEYS.topK) ? { topK: TOP_K } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.frequencyPenalty) ? { frequencyPenalty: PENALTY } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.presencePenalty) ? { presencePenalty: PENALTY } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.repetitionPenalty) ? { repetitionPenalty: REPETITION_MULTIPLIER } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.minP) ? { minP: PROBABILITY } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.topA) ? { topA: PROBABILITY } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.seed) ? { seed: true } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.logitBias) ? { logitBias: true } : {}),
    ...(supported.has(DEFAULT_SAMPLER_KEYS.stop) ? { stop: true } : {}),
  };
}

// A row a model table minted for named models and no route: its sampler set is the model's own on every route. A
// family pattern row is a guess for unlisted ids, and a row matched on a route (a router page's set, one wire's set) is
// the route's; a list replaces either whole.
function statesModelSamplers(row: CapabilityOverride): boolean {
  return row.generation?.sampling !== undefined && row.match?.ids !== undefined && matchesModelAlone(row.match);
}

/** A list's sampler set bounded by the model's own: a listed knob stays only where the last model-table row for the
 *  model alone states it, at that row's range, or for an id no model table names, where the last of `family` (a
 *  family's fail-closed set) does. A list names what a router relays, never what the model refuses, so it cannot grant a knob the model
 *  refuses, and a model that takes no sampler keeps none. With neither, the list stands. */
export function samplingWithinCurated(
  listed: SamplingCapability,
  curated: readonly CapabilityOverride[],
  family: readonly CapabilityOverride[],
): SamplingCapability {
  // A family's set bounds only an id no model table names: a named model's own rows decide, or its list stands.
  const named = curated.some((row) => row.match?.ids !== undefined);
  const model = (named ? curated.findLast(statesModelSamplers) : family.findLast((row) => row.generation?.sampling !== undefined))?.generation?.sampling;
  if (model === undefined) {
    return listed;
  }
  const { samplerOrder, slopList, slopStrength, mirostatSkips } = listed;
  const bounded: SamplingCapability = {
    ...(samplerOrder === undefined ? {} : { samplerOrder }),
    ...(slopList === undefined ? {} : { slopList }),
    ...(slopStrength === undefined ? {} : { slopStrength }),
    ...(mirostatSkips === undefined ? {} : { mirostatSkips }),
  };
  const kept = SAMPLER_KNOBS.filter((knob) => listed[knob] !== undefined && model[knob] !== undefined);
  return { ...bounded, ...Object.fromEntries(kept.map((knob) => [knob, model[knob]])) };
}
