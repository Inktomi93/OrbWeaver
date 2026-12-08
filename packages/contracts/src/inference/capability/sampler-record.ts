// One sampler's record on one server, as a connection edits it: whether the server takes it, the key it rides under, its
// hard range and how the server spells its values. Three homes hold it, and this file is the one place that reads and
// writes all three: the route's `features.samplerKeys` (the key), the connection's `generation.sampling` (taken, and the
// hard range) and its `generation.samplerSpellings` (the spelling). `sampling` is a stated set that replaces whole, so a
// write states the full set the server takes, never the one knob alone.

import type { EndpointFeatures } from "../features.ts";
import { DEFAULT_SAMPLER_KEYS } from "../features.ts";
import type { DeclaredRouteKey } from "../route-key.ts";
import { sameDeclaredRoute } from "../route-key.ts";
import type { GenerationCapability, Range, SamplerKnob, SamplerSpelling, SamplingCapability, SamplingRangeKnob } from "./generation.ts";
import { SAMPLING_RANGE_KNOBS } from "./generation.ts";
import type { DeclaredCapability, DeclaredRoute } from "./override.ts";

export interface SamplerRecord {
  readonly takes: boolean;
  /** The body key the knob rides under on this route. */
  readonly sentAs: string;
  /** The hard range of a range knob the server takes; absent for a knob with no range. */
  readonly range?: Range | undefined;
  readonly spelling: SamplerSpelling;
}

export function isRangeSampler(knob: SamplerKnob): knob is SamplingRangeKnob {
  return SAMPLING_RANGE_KNOBS.some((range) => range === knob);
}

function rangeOf(sampling: SamplingCapability, knob: SamplerKnob): Range | undefined {
  return isRangeSampler(knob) ? sampling[knob] : undefined;
}

/** The record the folded capability and route features state for `knob`. */
export function samplerRecordOf(
  knob: SamplerKnob,
  generation: Pick<GenerationCapability, "sampling" | "samplerSpellings">,
  features: Pick<EndpointFeatures, "samplerKeys">,
): SamplerRecord {
  const range = rangeOf(generation.sampling, knob);
  const takes = isRangeSampler(knob) ? range !== undefined : generation.sampling[knob] === true;
  return {
    takes,
    sentAs: features.samplerKeys?.[knob] ?? DEFAULT_SAMPLER_KEYS[knob],
    ...(range === undefined ? {} : { range }),
    spelling: generation.samplerSpellings?.[knob] ?? {},
  };
}

/** `sampling` with `knob` taken at `record`'s range, or not taken. */
function withTaken(sampling: SamplingCapability, knob: SamplerKnob, record: Pick<SamplerRecord, "takes" | "range">): SamplingCapability {
  const { [knob]: _replaced, ...rest } = sampling;
  if (!record.takes) {
    return rest;
  }
  if (isRangeSampler(knob)) {
    return record.range === undefined ? rest : { ...rest, [knob]: record.range };
  }
  return { ...rest, [knob]: true };
}

/** `declared` with `knob` taken, at `range` for a range knob, under the key the route already sends it as: only the
 *  sampler set changes, stated whole from `sampling`, the set the connection reads now. */
export function withSamplerTaken(
  declared: DeclaredCapability | null,
  sampling: SamplingCapability,
  knob: SamplerKnob,
  range: Range | undefined,
): DeclaredCapability {
  const { generation = {}, ...rest } = declared ?? {};
  return { ...rest, generation: { ...generation, sampling: withTaken(sampling, knob, { takes: true, range }) } };
}

/** The route's entry with `knob` keyed `sentAs`; the default key states nothing, so it clears the entry's own. */
function withKey(entry: DeclaredRoute, knob: SamplerKnob, sentAs: string): DeclaredRoute {
  const { [knob]: _replaced, ...keys } = entry.features?.samplerKeys ?? {};
  const samplerKeys = sentAs === DEFAULT_SAMPLER_KEYS[knob] ? keys : { ...keys, [knob]: sentAs };
  const { samplerKeys: _old, ...features } = entry.features ?? {};
  const nextFeatures = Object.keys(samplerKeys).length === 0 ? features : { ...features, samplerKeys };
  const { features: _oldFeatures, ...rest } = entry;
  return Object.keys(nextFeatures).length === 0 ? rest : { ...rest, features: nextFeatures };
}

/** One record write: the stored block, the route the key is declared on, and the set of samplers the connection reads
 *  now, which the write states whole. */
export interface SamplerRecordWrite {
  readonly declared: DeclaredCapability | null;
  readonly route: DeclaredRouteKey;
  readonly sampling: SamplingCapability;
}

/** `declared` with `knob`'s record written: the route's key, the full set of samplers the server takes, and the knob's
 *  spelling. */
export function withSamplerRecord({ declared, route, sampling }: SamplerRecordWrite, knob: SamplerKnob, record: SamplerRecord): DeclaredCapability {
  const { routes = [], generation = {}, ...rest } = declared ?? {};
  const { [knob]: _replaced, ...spellings } = generation.samplerSpellings ?? {};
  const spelled = Object.keys(record.spelling).length === 0 ? spellings : { ...spellings, [knob]: record.spelling };
  const { samplerSpellings: _old, ...otherGeneration } = generation;
  const nextGeneration = {
    ...otherGeneration,
    sampling: withTaken(sampling, knob, record),
    ...(Object.keys(spelled).length === 0 ? {} : { samplerSpellings: spelled }),
  };
  const entry = withKey(routes.find((candidate) => sameDeclaredRoute(candidate.route, route)) ?? { route }, knob, record.sentAs);
  const others = routes.filter((candidate) => !sameDeclaredRoute(candidate.route, route));
  const nextRoutes = Object.keys(entry).length > 1 ? [...others, entry] : others;
  return { ...rest, generation: nextGeneration, ...(nextRoutes.length === 0 ? {} : { routes: nextRoutes }) };
}
