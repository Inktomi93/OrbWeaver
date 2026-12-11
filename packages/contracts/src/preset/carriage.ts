// The preset screen's carriage: for the connection a preset is edited against, each compose axis's answer on the route a
// turn is addressed by, and for every control a capability can rule out whether some offered route carries it. The
// server resolves both from the same planners a turn runs (`presetCarriageOf` in `@orb/inference`); the client renders a
// carried control from its offer and omits a refused one (D68), so it never re-decides carriage from a capability.
//
// A carried control's offer is what the editor draws it with: a slider's range, the effort levels, the display modes,
// the execution modes, the verbosity levels or the stages a server orders. It is read off the folded capability of the
// route that carries the control, which on an `auto` connection may not be the first route.

import { strictTwin } from "@orb/kit/zod-schema";
import { z } from "zod";
import type {
  EffortLevel,
  GenerationCapability,
  Range,
  ReasoningDisplayMode,
  ReasoningExecutionMode,
  SamplerKnob,
  SamplerStage,
  Verbosity,
} from "../inference/capability/generation.ts";
import {
  EFFORT_LEVELS,
  REASONING_DISPLAY_MODES,
  REASONING_EXECUTION_MODES,
  rangeSchema,
  SAMPLING_RANGE_KNOBS,
  samplerOrderSchema,
  VERBOSITY_LEVELS,
} from "../inference/capability/generation.ts";
import type { DeclaredParam } from "../inference/capability/override.ts";
import { declaredParamSchema } from "../inference/capability/override.ts";
import type { AxesCarriage } from "../inference/compose-axes.ts";
import { axesCarriageSchema } from "../inference/compose-axes.ts";
import type { DeclaredRouteKey } from "../inference/route-key.ts";
import { declaredRouteKeySchema } from "../inference/route-key.ts";
import type { ResolvedWarning } from "../inference/warnings.ts";
import { emittedWarningSchema } from "../inference/warnings.ts";
import type { CapabilityKnob } from "./controls.ts";
import { isSamplerControl } from "./controls.ts";

/** Why no offered route carries a control: the model on every route states no such control, a route's plan drops it
 *  (a sampler its carriage spells nowhere), the axis that carries it is refused, or the axis is blocked behind another
 *  axis's refusal. The code is the addressed route's. */
const CONTROL_REFUSAL_CODES = ["model-unstated", "route-drops", "axis-refused", "axis-blocked"] as const;
type ControlRefusalCode = (typeof CONTROL_REFUSAL_CODES)[number];

/** How the server of the route that carries a range sampler takes it: the body key it rides under, the route an edit of
 *  that key or of the range is declared on, the span its useful values sit in, and whether it has a spelling for "the
 *  whole context". */
export interface SamplerServerOffer {
  readonly sentAs: string;
  readonly route: DeclaredRouteKey;
  readonly suggested?: Range | undefined;
  readonly wholeContext?: true | undefined;
}

/** What a carried control is drawn with. A range sampler's offer names its server's spelling. */
export type ControlOffer =
  | { readonly kind: "plain" }
  | { readonly kind: "range"; readonly range: Range; readonly server?: SamplerServerOffer | undefined }
  | { readonly kind: "effort"; readonly levels: readonly EffortLevel[] }
  | { readonly kind: "display"; readonly modes: readonly ReasoningDisplayMode[] }
  | { readonly kind: "modes"; readonly modes: readonly ReasoningExecutionMode[] }
  | { readonly kind: "verbosity"; readonly levels: readonly Verbosity[] }
  | { readonly kind: "stages"; readonly stages: readonly SamplerStage[] };
export type ControlOfferKind = ControlOffer["kind"];

export type ControlCarriage = { readonly status: "carried"; readonly offer: ControlOffer } | { readonly status: "refused"; readonly code: ControlRefusalCode };

/** Every control a capability can rule out, carried or refused. */
export type ControlsCarriage = Readonly<Record<CapabilityKnob, ControlCarriage>>;

export interface PresetCarriage {
  /** Each axis on the route a turn is addressed by: the first offered route, as the selector tries it first. */
  readonly axes: AxesCarriage;
  readonly controls: ControlsCarriage;
  /** What a turn on the addressed route would warn about, such as a dropped sampler or an effort whose thinking can fill
   *  the reply cap. The cache policy's warnings ride `EffectivePreset.cacheWarnings` instead. */
  readonly warnings: readonly ResolvedWarning[];
  /** The parameters the connection declares: its own controls beside the modelled ones, drawn for the preset only while
   *  that connection is the one read. Absent ⇒ none. */
  readonly serverParams?: readonly DeclaredParam[] | undefined;
}

const PLAIN: ControlOffer = { kind: "plain" };

const listOf = <T>(list: readonly T[] | undefined): readonly T[] | undefined => (list === undefined || list.length === 0 ? undefined : list);

type NonSamplerKnob = Exclude<CapabilityKnob, SamplerKnob>;

/** What each control other than a sampler offers on a model that states it; `undefined` where the fact it is drawn from
 *  is missing, which the carriage reads as unstated. Total, so a new control fails `tsc` until it says what it offers. */
const NON_SAMPLER_OFFERS: { readonly [K in NonSamplerKnob]: (capability: GenerationCapability) => ControlOffer | undefined } = {
  reasoning: () => PLAIN,
  effort: (capability) => {
    // A budget model's effort rides beside its budget and takes its own, shorter list.
    const { reasoning } = capability;
    const levels = listOf(reasoning.mode === "budget" ? reasoning.budgetEffortLevels : reasoning.effortLevels);
    return levels === undefined ? undefined : { kind: "effort", levels };
  },
  thinkingBudgetTokens: (capability) => {
    const range = capability.reasoning.budgetRange;
    return range === undefined ? undefined : { kind: "range", range };
  },
  thinkingDisplay: (capability) => {
    const modes = listOf(capability.reasoning.displayModes);
    return modes === undefined ? undefined : { kind: "display", modes };
  },
  reasoningMode: (capability) => {
    const modes = listOf(capability.reasoning.executionModes);
    return modes === undefined ? undefined : { kind: "modes", modes };
  },
  carryReasoning: () => PLAIN,
  reasoningSeed: () => PLAIN,
  providerContextCompression: () => PLAIN,
  samplerOrder: (capability) => {
    const stages = capability.sampling.samplerOrder;
    return stages === undefined ? undefined : { kind: "stages", stages };
  },
  slopList: () => PLAIN,
  slopStrength: () => PLAIN,
  verbosity: (capability) => {
    const levels = listOf(capability.verbosity);
    return levels === undefined ? undefined : { kind: "verbosity", levels };
  },
  replyMedia: () => PLAIN,
  wordLists: () => PLAIN,
  logprobs: (capability) => (capability.logprobs === undefined ? undefined : { kind: "range", range: { min: 0, max: capability.logprobs.maxDepth } }),
  parallelToolCalls: () => PLAIN,
};

/** A total record over the capability knobs, each value from `of`. Spelled key by key so a new control fails `tsc` here
 *  until the carriage names it. */
export function byCapabilityKnob<V>(of: (knob: CapabilityKnob) => V): Readonly<Record<CapabilityKnob, V>> {
  return {
    reasoning: of("reasoning"),
    effort: of("effort"),
    thinkingBudgetTokens: of("thinkingBudgetTokens"),
    thinkingDisplay: of("thinkingDisplay"),
    reasoningMode: of("reasoningMode"),
    carryReasoning: of("carryReasoning"),
    reasoningSeed: of("reasoningSeed"),
    providerContextCompression: of("providerContextCompression"),
    temperature: of("temperature"),
    topP: of("topP"),
    topK: of("topK"),
    minP: of("minP"),
    topA: of("topA"),
    frequencyPenalty: of("frequencyPenalty"),
    presencePenalty: of("presencePenalty"),
    repetitionPenalty: of("repetitionPenalty"),
    repetitionPenaltyRange: of("repetitionPenaltyRange"),
    typicalP: of("typicalP"),
    topNSigma: of("topNSigma"),
    xtcProbability: of("xtcProbability"),
    xtcThreshold: of("xtcThreshold"),
    dryMultiplier: of("dryMultiplier"),
    dryBase: of("dryBase"),
    dryAllowedLength: of("dryAllowedLength"),
    dryPenaltyLastN: of("dryPenaltyLastN"),
    drySequenceBreakers: of("drySequenceBreakers"),
    mirostatMode: of("mirostatMode"),
    mirostatTau: of("mirostatTau"),
    mirostatEta: of("mirostatEta"),
    dynatempRange: of("dynatempRange"),
    dynatempExponent: of("dynatempExponent"),
    smoothingFactor: of("smoothingFactor"),
    smoothingCurve: of("smoothingCurve"),
    adaptiveTarget: of("adaptiveTarget"),
    adaptiveDecay: of("adaptiveDecay"),
    minKeep: of("minKeep"),
    bannedStrings: of("bannedStrings"),
    banEos: of("banEos"),
    samplerOrder: of("samplerOrder"),
    slopList: of("slopList"),
    slopStrength: of("slopStrength"),
    seed: of("seed"),
    logitBias: of("logitBias"),
    stop: of("stop"),
    verbosity: of("verbosity"),
    replyMedia: of("replyMedia"),
    wordLists: of("wordLists"),
    logprobs: of("logprobs"),
    parallelToolCalls: of("parallelToolCalls"),
  };
}

function isRangeKnob(knob: SamplerKnob): knob is (typeof SAMPLING_RANGE_KNOBS)[number] {
  return SAMPLING_RANGE_KNOBS.some((range) => range === knob);
}

/** What a control offers on a model that states it: a range sampler its range, a flag sampler nothing more, and every
 *  other control its own entry above. */
export function controlOfferOf(capability: GenerationCapability, knob: CapabilityKnob): ControlOffer | undefined {
  if (!isSamplerControl(knob)) {
    return NON_SAMPLER_OFFERS[knob](capability);
  }
  if (!isRangeKnob(knob)) {
    return PLAIN;
  }
  const range = capability.sampling[knob];
  return range === undefined ? undefined : { kind: "range", range };
}

/** The offer of a carried control when it is of `kind`; `undefined` for a refused control. The wire states one kind per
 *  control, so a control read for another kind than its own is refused too. */
export function carriedOffer<K extends ControlOfferKind>(carriage: ControlCarriage, kind: K): Extract<ControlOffer, { readonly kind: K }> | undefined {
  if (carriage.status !== "carried") {
    return;
  }
  const { offer } = carriage;
  return isOfKind(offer, kind) ? offer : undefined;
}

function isOfKind<K extends ControlOfferKind>(offer: ControlOffer, kind: K): offer is Extract<ControlOffer, { readonly kind: K }> {
  return offer.kind === kind;
}

const controlOfferSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("plain") }),
  z.strictObject({
    kind: z.literal("range"),
    range: rangeSchema.strict(),
    server: z
      .strictObject({
        sentAs: z.string().min(1),
        route: declaredRouteKeySchema,
        suggested: rangeSchema.strict().optional(),
        wholeContext: z.literal(true).optional(),
      })
      .optional(),
  }),
  z.strictObject({ kind: z.literal("effort"), levels: z.array(z.enum(EFFORT_LEVELS)).readonly() }),
  z.strictObject({ kind: z.literal("display"), modes: z.array(z.enum(REASONING_DISPLAY_MODES)).readonly() }),
  z.strictObject({ kind: z.literal("modes"), modes: z.array(z.enum(REASONING_EXECUTION_MODES)).readonly() }),
  z.strictObject({ kind: z.literal("verbosity"), levels: z.array(z.enum(VERBOSITY_LEVELS)).readonly() }),
  z.strictObject({ kind: z.literal("stages"), stages: samplerOrderSchema.readonly() }),
]) satisfies z.ZodType<ControlOffer>;

const controlCarriageSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("carried"), offer: controlOfferSchema }),
  z.strictObject({ status: z.literal("refused"), code: z.enum(CONTROL_REFUSAL_CODES) }),
]) satisfies z.ZodType<ControlCarriage>;

export const presetCarriageSchema: z.ZodType<PresetCarriage> = z.strictObject({
  axes: axesCarriageSchema,
  controls: z.strictObject(byCapabilityKnob(() => controlCarriageSchema)),
  warnings: z.array(emittedWarningSchema).readonly(),
  // The declared-params schema stays strip mode (it reads stored rows); the wire carries the strict form.
  serverParams: z.array(strictTwin(declaredParamSchema)).readonly().optional(),
});
