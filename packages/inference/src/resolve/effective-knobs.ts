// The EFFECTIVE-KNOB projection: `resolveChat`'s output LABELLED with the rung that produced each value. ONE home
// for the label, two readers — the preset deck (`preset.resolveEffective`, which shows the editor what the next
// turn sends) and a build step's trace record, which shows an operator what a step that already ran was
// told. A second copy of this comparison would drift from the funnel the moment either side moved.
//
// It resolves NO policy of its own: the value of every knob is `resolveChat`'s, and `QUALITY_SAMPLING` /
// `QUALITY_EFFORT` are read for the LABEL only (which rung produced the value the funnel already returned), never
// to compute one. `floor` and `serverDefault` are the values the route RUNS for a knob the funnel emitted
// nothing for, which is why they are readings at all rather than absences.

import type { GenerationCapability } from "@orb/contracts/inference";
import { SAMPLING_RANGE_KNOBS } from "@orb/contracts/inference";
import type { EffectiveKnob, EffectiveKnobReading, EffectiveProvenance, UserIntent } from "@orb/contracts/preset";
import { DEFAULT_MAX_OUTPUT_TOKENS, EFFECTIVE_KNOBS, QUALITY_EFFORT, QUALITY_SAMPLING } from "@orb/contracts/preset";
import { EFFORT_OFF } from "../contract/compose.ts";
import type { ResolvedChatKnobs } from "../contract/resolve.ts";

/** The `replyMedia` value that asks the model for pictures beside its prose. */
const REPLY_MEDIA_IMAGE = "text+image" satisfies UserIntent["replyMedia"];

/** The user-intent effort value that means "reasoning off" — the one string the funnel treats as a disable
 *  rather than a level (`resolve-chat`'s `EFFORT_OFF`). */

/** What the projection knows about ONE knob: the three rungs it compares, plus the documented engine floor
 *  that stands when the funnel itself produces nothing. */
interface KnobProbe {
  /** The value the PRESET stored for this knob (undefined ⇒ inherit). */
  readonly explicit?: number | string | undefined;
  /** What the quality dial would supply for this knob when nothing is explicit (undefined ⇒ the dial has no
   *  opinion on it — today only `temperature` and `effort` are dialed). */
  readonly quality?: number | string | undefined;
  /** What the FUNNEL returned. The only source of a rendered value. */
  readonly resolved?: number | string | undefined;
  /** The engine floor a knob falls back to when the funnel emits nothing for it — a real constant the wire
   *  reads downstream, never an invented number. */
  readonly floor?: number | undefined;
}

/** The effective EFFORT the funnel landed on. Reasoning collapses several surfaces into one decision: a CHOSEN
 *  off is itself the effective effort `none` (not an absent knob), while in `budget` mode there
 *  is no effort at all — the model takes a token budget instead of a level. An UNSET effort sends no field, so the
 *  model runs at its own default and there is no value to report, as for any unset knob.
 *
 *  A model that CANNOT REASON AT ALL (`reasoning.mode === "none"`) has no effort knob to report: emitting
 *  `none` there gave the dial's `high` something to be "clamped" from, so the readout printed
 *  `effort · none · clamped` on a model where nothing was clamped and the knob does not exist. The absence is the honest
 *  answer — the same doctrine the deck already applies to an unlisted sampling knob. */
function resolvedEffortOf(reasoning: ResolvedChatKnobs["reasoning"], capability: GenerationCapability): string | undefined {
  if (capability.reasoning.mode === "none") {
    return;
  }
  if (!reasoning.enabled) {
    return reasoning.offChosen === true ? EFFORT_OFF : undefined;
  }
  return reasoning.mode === "budget" ? undefined : reasoning.effort;
}

/** WHICH rung produced the funnel's value. A value that differs from what was asked for was moved by the
 *  capability clamp, and says so — that is the whole point of showing provenance. */
function provenanceOf(probe: KnobProbe, resolved: number | string): EffectiveProvenance {
  if (probe.explicit !== undefined) {
    return probe.explicit === resolved ? "explicit" : "clamped";
  }
  if (probe.quality !== undefined) {
    return probe.quality === resolved ? "quality" : "clamped";
  }
  return "modelDefault";
}

/** The value a sampler runs at when the preset leaves it unset: the one the route sends in its place, else the one
 *  the server advertised — only for a knob the model states, since an unstated knob has no row to show it on. */
function serverDefaultOf(knob: EffectiveKnob, capability: GenerationCapability): number | undefined {
  const sampler = SAMPLING_RANGE_KNOBS.find((candidate) => candidate === knob);
  if (sampler === undefined || capability.sampling[sampler] === undefined) {
    return;
  }
  return capability.routeSamplingDefaults?.[sampler] ?? capability.samplingDefaults?.[sampler];
}

/** What the deck shows for one knob: the funnel's value, else the engine floor, else the server's own default
 *  (an unset knob is not sent, so the server runs that). `undefined` when nothing is known. */
function readingOf(knob: EffectiveKnob, probe: KnobProbe, capability: GenerationCapability): EffectiveKnobReading | undefined {
  if (probe.resolved !== undefined) {
    return { value: probe.resolved, provenance: provenanceOf(probe, probe.resolved) };
  }
  if (probe.floor !== undefined) {
    return { value: probe.floor, provenance: "floor" };
  }
  const serverDefault = serverDefaultOf(knob, capability);
  return serverDefault === undefined ? undefined : { value: serverDefault, provenance: "serverDefault" };
}

/** The per-knob probe table. EXHAUSTIVE over `EFFECTIVE_KNOBS` (a `Record`, not a switch — house dispatch
 *  discipline): a new knob in the tuple fails `tsc` here until it names its three rungs. */
function probeKnobs(params: UserIntent, capability: GenerationCapability, resolved: ResolvedChatKnobs): Record<EffectiveKnob, KnobProbe> {
  const { sampling, reasoning } = resolved;
  const quality = params.quality;
  // Safe to index: `params` reached here through `parsePromptConfig`, whose `.catch({})` drops the WHOLE
  // params blob when any field (quality included) fails its enum — so a stored garbage dial can never index.
  const qualityTemperature = quality !== undefined ? QUALITY_SAMPLING[quality].temperature : undefined;
  const qualityEffort = quality !== undefined ? QUALITY_EFFORT[quality] : undefined;
  const effortResolved = resolvedEffortOf(reasoning, capability);
  return {
    temperature: { explicit: params.temperature, quality: qualityTemperature, resolved: sampling.temperature },
    topP: { explicit: params.topP, resolved: sampling.topP },
    topK: { explicit: params.topK, resolved: sampling.topK },
    minP: { explicit: params.minP, resolved: sampling.minP },
    topA: { explicit: params.topA, resolved: sampling.topA },
    frequencyPenalty: { explicit: params.frequencyPenalty, resolved: sampling.frequencyPenalty },
    presencePenalty: { explicit: params.presencePenalty, resolved: sampling.presencePenalty },
    repetitionPenalty: { explicit: params.repetitionPenalty, resolved: sampling.repetitionPenalty },
    repetitionPenaltyRange: { explicit: params.repetitionPenaltyRange, resolved: sampling.repetitionPenaltyRange },
    typicalP: { explicit: params.typicalP, resolved: sampling.typicalP },
    topNSigma: { explicit: params.topNSigma, resolved: sampling.topNSigma },
    xtcProbability: { explicit: params.xtcProbability, resolved: sampling.xtcProbability },
    xtcThreshold: { explicit: params.xtcThreshold, resolved: sampling.xtcThreshold },
    dryMultiplier: { explicit: params.dryMultiplier, resolved: sampling.dryMultiplier },
    dryBase: { explicit: params.dryBase, resolved: sampling.dryBase },
    dryAllowedLength: { explicit: params.dryAllowedLength, resolved: sampling.dryAllowedLength },
    dryPenaltyLastN: { explicit: params.dryPenaltyLastN, resolved: sampling.dryPenaltyLastN },
    mirostatMode: { explicit: params.mirostatMode, resolved: sampling.mirostatMode },
    mirostatTau: { explicit: params.mirostatTau, resolved: sampling.mirostatTau },
    mirostatEta: { explicit: params.mirostatEta, resolved: sampling.mirostatEta },
    dynatempRange: { explicit: params.dynatempRange, resolved: sampling.dynatempRange },
    dynatempExponent: { explicit: params.dynatempExponent, resolved: sampling.dynatempExponent },
    smoothingFactor: { explicit: params.smoothingFactor, resolved: sampling.smoothingFactor },
    smoothingCurve: { explicit: params.smoothingCurve, resolved: sampling.smoothingCurve },
    adaptiveTarget: { explicit: params.adaptiveTarget, resolved: sampling.adaptiveTarget },
    adaptiveDecay: { explicit: params.adaptiveDecay, resolved: sampling.adaptiveDecay },
    minKeep: { explicit: params.minKeep, resolved: sampling.minKeep },
    seed: { explicit: params.seed, resolved: sampling.seed },
    effort: { explicit: params.effort, quality: qualityEffort, resolved: effortResolved },
    thinkingBudgetTokens: {
      explicit: params.thinkingBudgetTokens,
      resolved: reasoning.enabled && reasoning.mode === "budget" ? reasoning.budgetTokens : undefined,
    },
    thinkingDisplay: { explicit: params.thinkingDisplay, resolved: reasoning.display },
    // The funnel clamps an EXPLICIT output cap and otherwise emits nothing — the reserve/wire fallback is
    // `DEFAULT_MAX_OUTPUT_TOKENS`, the ONE constant both the budget reserve and every runner's `max_tokens`
    // read. That is the "floor" rung, and it is what the ghost row must show when the knob is unset.
    maxOutputTokens: { explicit: params.maxOutputTokens, resolved: resolved.maxOutputTokens, floor: DEFAULT_MAX_OUTPUT_TOKENS },
    verbosity: { explicit: params.verbosity, resolved: resolved.verbosity },
    // Only the image ask is a knob: `text` is what every reply already is, so a stored `text` resolves to nothing.
    replyMedia: {
      explicit: params.replyMedia === REPLY_MEDIA_IMAGE ? REPLY_MEDIA_IMAGE : undefined,
      resolved: resolved.replyImages ? REPLY_MEDIA_IMAGE : undefined,
    },
  };
}

/** Every scalar knob `EFFECTIVE_KNOBS` names, as the turn resolved it, with the rung that produced the value. A
 *  knob nothing is known about has no entry, which is an absence and not a zero. */
export function effectiveKnobReadings(
  params: UserIntent,
  capability: GenerationCapability,
  resolved: ResolvedChatKnobs,
): Partial<Record<EffectiveKnob, EffectiveKnobReading>> {
  const probes = probeKnobs(params, capability, resolved);
  const knobs: Partial<Record<EffectiveKnob, EffectiveKnobReading>> = {};
  // A stored knob the capability does not honour resolves to nothing and has no reading: it stays stored, unsent
  // and unshown (D68).
  for (const knob of EFFECTIVE_KNOBS) {
    const reading = readingOf(knob, probes[knob], capability);
    if (reading !== undefined) {
      knobs[knob] = reading;
    }
  }
  return knobs;
}
