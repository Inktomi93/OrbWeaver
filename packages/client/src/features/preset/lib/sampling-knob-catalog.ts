// The numeric samplers' editor specs: one per sampler, its field path beside the copy `preset-control-copy.ts` holds, in
// the editor's order. `capability-panel-model.ts` pairs each with a capability's range.

import type { SamplingRangeKnob } from "@orb/contracts/inference";
import type { SamplerCopy } from "./preset-control-copy.ts";
import { SAMPLER_FIELDS, samplerCopy } from "./preset-control-copy.ts";

const SPECIAL_KNOB_PARAM_PATHS = ["params.maxOutputTokens", "params.maxContextTokens", "params.thinkingBudgetTokens"] as const;
type KnobParamPath = `params.${SamplingRangeKnob}` | (typeof SPECIAL_KNOB_PARAM_PATHS)[number];

/** Numeric field paths shared by sampling and specialized integer controls. */
export interface KnobBinding {
  readonly field: KnobParamPath;
}

export interface SamplingKnobSpec extends SamplerCopy {
  readonly key: SamplingRangeKnob;
  readonly field: `params.${SamplingRangeKnob}`;
}

/** Shared sampling metadata for controls and effective readouts. */
export const SAMPLING_KNOBS: readonly SamplingKnobSpec[] = SAMPLER_FIELDS.map((key) => ({ key, field: `params.${key}`, ...samplerCopy(key) }));
