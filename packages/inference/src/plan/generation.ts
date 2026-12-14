import type { ImageSizeTier, SamplerKnob, SamplerStage, SamplingRangeKnob } from "@orb/contracts/inference";
import { SAMPLER_KNOBS } from "@orb/contracts/inference";

export const IMAGE_SIZE_TIER_EDGE = { "512": 512, "1K": 1024, "2K": 2048, "4K": 4096 } as const satisfies Record<ImageSizeTier, number>;

/** A knob that acts only where its stage runs in the chain (llama.cpp applies adaptive-P only when `adaptive_p` is
 *  in `samplers`). Where the server orders that stage, a set knob makes the order ride even when the preset stores
 *  none, so the server's default chain with the stage is sent. */
export const SAMPLER_KNOB_STAGES = {
  temperature: null,
  topP: null,
  topK: null,
  frequencyPenalty: null,
  presencePenalty: null,
  repetitionPenalty: null,
  minP: null,
  topA: null,
  repetitionPenaltyRange: null,
  typicalP: null,
  topNSigma: null,
  xtcProbability: null,
  xtcThreshold: null,
  dryMultiplier: null,
  dryBase: null,
  dryAllowedLength: null,
  dryPenaltyLastN: null,
  mirostatMode: null,
  mirostatTau: null,
  mirostatEta: null,
  dynatempRange: null,
  dynatempExponent: null,
  smoothingFactor: null,
  smoothingCurve: null,
  adaptiveTarget: "adaptiveP",
  adaptiveDecay: null,
  minKeep: null,
} as const satisfies Readonly<Record<SamplingRangeKnob, SamplerStage | null>>;

/** The samplers the Vercel V4 call options model: the openai-compat wire hands these to the SDK. */
const V4_SAMPLER_KNOBS = ["temperature", "topP", "frequencyPenalty", "presencePenalty", "seed", "stop"] as const satisfies readonly SamplerKnob[];
type V4SamplerKnob = (typeof V4_SAMPLER_KNOBS)[number];

function ridesBody(knob: SamplerKnob): knob is Exclude<SamplerKnob, V4SamplerKnob> {
  return !V4_SAMPLER_KNOBS.some((modelled) => modelled === knob);
}

/** The samplers whose request-body key the openai-compat wire spells itself: every sampler the V4 call options
 *  do not model ({@link V4_SAMPLER_KNOBS}). `@ai-sdk/openai-compatible` drops a V4 `topK`, so it rides here too.
 *  Derived from {@link SAMPLER_KNOBS}, so a new knob rides the body without a second list to keep. */
export const BODY_SAMPLER_KNOBS: readonly Exclude<SamplerKnob, V4SamplerKnob>[] = SAMPLER_KNOBS.filter(ridesBody);
