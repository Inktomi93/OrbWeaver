// The one copy table for the preset controls: a label for every `UserIntent` field, and a numeric sampler's description
// and slider step beside its label. The deck, the readout and the capability card all name a control from here, so a new
// intent field fails `tsc` until it has words.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import type { SamplingRangeKnob } from "@orb/contracts/inference";
import { SAMPLING_RANGE_KNOBS } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { WORDS_EXTRAS_HEADING } from "#lib";
import {
  PRESET_ADVANCED_NAME,
  PRESET_BANNED_PHRASES_LABEL,
  PRESET_EFFORT_LABEL,
  PRESET_OUTPUT_LIMIT_NAME,
  PRESET_REASONING_SEED_LABEL,
  PRESET_SLOP_LIST_LABEL,
  PRESET_SLOP_STRENGTH_LABEL,
} from "./preset-names.ts";

/** A preset control's field: a top-level `UserIntent` key. */
export type PresetControlField = keyof UserIntent;

interface ControlCopy {
  readonly label: string;
}

/** A numeric sampler's slider: what it does, and the step its track moves by. */
export interface SamplerCopy extends ControlCopy {
  readonly description: string;
  readonly step: number;
}

type PresetControlCopy = {
  readonly [Field in PresetControlField]-?: Field extends SamplingRangeKnob ? SamplerCopy : ControlCopy;
};

// Sampler insertion order is the editor's sampling order.
const PRESET_CONTROL_COPY = {
  effort: { label: PRESET_EFFORT_LABEL },
  thinkingBudgetTokens: { label: ADJUSTED_KNOB_NAMES.thinkingBudgetTokens.label },
  thinkingDisplay: { label: "Reasoning display" },
  reasoningMode: { label: "Reasoning mode" },
  carryReasoning: { label: ADJUSTED_KNOB_NAMES.carryReasoning.label },
  reasoningSeed: { label: PRESET_REASONING_SEED_LABEL },
  maxOutputTokens: { label: PRESET_OUTPUT_LIMIT_NAME },
  maxContextTokens: { label: "Context" },
  providerContextCompression: { label: ADJUSTED_KNOB_NAMES.providerContextCompression.label },
  responseCache: { label: "Complete-response replay" },
  temperature: {
    label: ADJUSTED_KNOB_NAMES.temperature.label,
    description: "Higher is more random/creative; lower is more focused/deterministic.",
    step: 0.01,
  },
  topP: {
    label: ADJUSTED_KNOB_NAMES.topP.label,
    description: "Nucleus sampling: the cumulative-probability cutoff for candidate tokens.",
    step: 0.01,
  },
  topK: {
    label: ADJUSTED_KNOB_NAMES.topK.label,
    description: "Keep only the K most-likely tokens each step (0 = unlimited).",
    step: 1,
  },
  minP: {
    label: ADJUSTED_KNOB_NAMES.minP.label,
    description: "Drop tokens below this fraction of the top token's probability (RP-critical).",
    step: 0.01,
  },
  topA: {
    label: ADJUSTED_KNOB_NAMES.topA.label,
    description: "Drop tokens whose probability falls below `topA × (top token)²`. An adaptive tail cut.",
    step: 0.01,
  },
  frequencyPenalty: {
    label: ADJUSTED_KNOB_NAMES.frequencyPenalty.label,
    description: "Discourage repeating tokens in proportion to how often they've appeared.",
    step: 0.01,
  },
  presencePenalty: {
    label: ADJUSTED_KNOB_NAMES.presencePenalty.label,
    description: "Discourage reusing any token that has already appeared at all.",
    step: 0.01,
  },
  repetitionPenalty: {
    label: ADJUSTED_KNOB_NAMES.repetitionPenalty.label,
    description: "A multiplicative penalty on repeated tokens (1 = off).",
    step: 0.01,
  },
  repetitionPenaltyRange: {
    label: ADJUSTED_KNOB_NAMES.repetitionPenaltyRange.label,
    description:
      "How many recent tokens the repetition penalty looks back over. 0 turns it off on llama.cpp and Ollama; KoboldCpp reads 0 as 1 unless it batches the request.",
    step: 1,
  },
  typicalP: {
    label: ADJUSTED_KNOB_NAMES.typicalP.label,
    description: "Keep the tokens whose surprise is close to the expected surprise (1 = off).",
    step: 0.01,
  },
  topNSigma: {
    label: ADJUSTED_KNOB_NAMES.topNSigma.label,
    description: "Keep the tokens within n standard deviations of the top token's logit (0 = off).",
    step: 0.01,
  },
  xtcProbability: {
    label: ADJUSTED_KNOB_NAMES.xtcProbability.label,
    description: "How often XTC removes the most likely tokens above its threshold, for less predictable prose (0 = off).",
    step: 0.01,
  },
  xtcThreshold: {
    label: ADJUSTED_KNOB_NAMES.xtcThreshold.label,
    description: "Tokens above this probability are the ones XTC may remove (above 0.5 turns XTC off).",
    step: 0.01,
  },
  dryMultiplier: {
    label: ADJUSTED_KNOB_NAMES.dryMultiplier.label,
    description: "How hard DRY penalizes a token that would repeat an earlier sequence (0 = off).",
    step: 0.01,
  },
  dryBase: {
    label: ADJUSTED_KNOB_NAMES.dryBase.label,
    description: "How fast the DRY penalty grows with the length of the repeat.",
    step: 0.01,
  },
  dryAllowedLength: {
    label: ADJUSTED_KNOB_NAMES.dryAllowedLength.label,
    description: "Repeats up to this many tokens long go unpenalized.",
    step: 1,
  },
  dryPenaltyLastN: {
    label: ADJUSTED_KNOB_NAMES.dryPenaltyLastN.label,
    description:
      "How many recent tokens DRY scans for repeats. 0 turns DRY off on llama.cpp but scans the whole context on KoboldCpp; set DRY strength to 0 to turn it off anywhere.",
    step: 1,
  },
  drySequenceBreakers: { label: ADJUSTED_KNOB_NAMES.drySequenceBreakers.label },
  mirostatMode: {
    label: ADJUSTED_KNOB_NAMES.mirostatMode.label,
    description: "0 = off, 1 = Mirostat, 2 = Mirostat 2.0. While on, it replaces the truncation samplers.",
    step: 1,
  },
  mirostatTau: {
    label: ADJUSTED_KNOB_NAMES.mirostatTau.label,
    description: "The surprise Mirostat aims for; lower is more focused.",
    step: 0.01,
  },
  mirostatEta: {
    label: ADJUSTED_KNOB_NAMES.mirostatEta.label,
    description: "How fast Mirostat adjusts toward its target.",
    step: 0.01,
  },
  dynatempRange: {
    label: ADJUSTED_KNOB_NAMES.dynatempRange.label,
    description: "Temperature moves up to this far either side of the base, following how uncertain the model is (0 = off).",
    step: 0.01,
  },
  dynatempExponent: {
    label: ADJUSTED_KNOB_NAMES.dynatempExponent.label,
    description: "How the model's uncertainty maps onto the dynamic temperature.",
    step: 0.01,
  },
  smoothingFactor: {
    label: ADJUSTED_KNOB_NAMES.smoothingFactor.label,
    description: "Quadratic smoothing of the token probabilities (0 = off).",
    step: 0.01,
  },
  smoothingCurve: {
    label: ADJUSTED_KNOB_NAMES.smoothingCurve.label,
    description: "The shape of the smoothing curve (1 = plain quadratic).",
    step: 0.01,
  },
  adaptiveTarget: {
    label: ADJUSTED_KNOB_NAMES.adaptiveTarget.label,
    description: "Steers each pick toward tokens of about this probability, for varied but coherent prose (unset = off).",
    step: 0.01,
  },
  adaptiveDecay: {
    label: ADJUSTED_KNOB_NAMES.adaptiveDecay.label,
    description: "How long Adaptive-P remembers recent picks; higher looks further back.",
    step: 0.01,
  },
  minKeep: {
    label: ADJUSTED_KNOB_NAMES.minKeep.label,
    description: "The fewest tokens the cutoff samplers (top-p, min-p, typical, XTC) may leave (0 = no floor).",
    step: 1,
  },
  bannedStrings: { label: PRESET_BANNED_PHRASES_LABEL },
  wordLists: { label: ADJUSTED_KNOB_NAMES.wordLists.label },
  wordExtras: { label: WORDS_EXTRAS_HEADING },
  banEos: { label: ADJUSTED_KNOB_NAMES.banEos.label },
  samplerOrder: { label: ADJUSTED_KNOB_NAMES.samplerOrder.label },
  slopList: { label: PRESET_SLOP_LIST_LABEL },
  slopStrength: { label: PRESET_SLOP_STRENGTH_LABEL },
  seed: { label: ADJUSTED_KNOB_NAMES.seed.label },
  logitBias: { label: ADJUSTED_KNOB_NAMES.logitBias.label },
  stop: { label: ADJUSTED_KNOB_NAMES.stop.label },
  verbosity: { label: "Verbosity" },
  replyMedia: { label: ADJUSTED_KNOB_NAMES.replyMedia.label },
  logprobs: { label: ADJUSTED_KNOB_NAMES.logprobs.label },
  serverParams: { label: "Server parameters" },
  compaction: { label: "Summarizing" },
  advanced: { label: PRESET_ADVANCED_NAME },
} as const satisfies PresetControlCopy;

function isPresetControlField(key: string): key is PresetControlField {
  return Object.hasOwn(PRESET_CONTROL_COPY, key);
}

function isSamplerField(field: PresetControlField): field is SamplingRangeKnob {
  return SAMPLING_RANGE_KNOBS.some((knob) => knob === field);
}

/** Every preset control field, in the table's order. Read off the keys of the total table, so the list and the type
 *  cannot name different fields. */
export const PRESET_CONTROL_FIELDS: readonly PresetControlField[] = Object.keys(PRESET_CONTROL_COPY).filter(isPresetControlField);

/** The numeric samplers, in the editor's sampling order. */
export const SAMPLER_FIELDS: readonly SamplingRangeKnob[] = PRESET_CONTROL_FIELDS.filter(isSamplerField);

/** A control's name as a row label, in sentence case. */
export function knobLabel(field: PresetControlField): string {
  return PRESET_CONTROL_COPY[field].label;
}

/** A numeric sampler's slider copy. */
export function samplerCopy(field: SamplingRangeKnob): SamplerCopy {
  return PRESET_CONTROL_COPY[field];
}
