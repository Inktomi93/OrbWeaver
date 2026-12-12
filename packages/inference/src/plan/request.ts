// The one home for the (UserIntent × GenerationCapability) → resolved wire knobs fold. Every chat turn runs it once
// (through `compose.ts` on the composing wires): the reasoning decision from `reasoning.ts`, sampling capability-gating
// and the exclusive-pair drop, the output-cap clamp and the reply-images decision. Pure but for the fresh turn id.
//
// Its second consumer is `preset.resolveEffective`: the editor projects the very same call so the deck shows what the
// next turn will send, and `effectiveKnobReadings` labels its output for that deck and for a build step's trace, so a
// turn's value and its provenance have one home each. A side-generation item is a chat turn with the `side-gen`
// posture, so it takes this same resolution, mandatory clamp included.

import type { AdjustedKnob } from "@orb/contracts/chat";
import type {
  GenerationCapability,
  GenerationRead,
  Range,
  SamplerKnob,
  SamplerStage,
  SamplingCapability,
  SamplingRangeKnob,
  Verbosity,
} from "@orb/contracts/inference";
import { completeSamplerOrder, outputCeilingOf, SAMPLER_KNOB_STAGES, SAMPLER_MEANINGS, SAMPLING_RANGE_KNOBS, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { ScrubbedWarning } from "#contract";
import { ownText } from "#contract";
import { NO_PROVIDER_SECRETS, quotedText } from "#src/contract/sanitize.ts";
import type { ResolveChatOptions } from "../contract/chat-posture.ts";
import { postureOfRequest } from "../contract/chat-posture.ts";
import type { ResolvedChatKnobs, ResolvedReasoning, ResolvedSampling } from "../contract/resolve.ts";
import type { OutputSizing } from "./reasoning.ts";
import {
  budgetForEffort,
  clampRange,
  effectiveEffort,
  outputSizingOf,
  postureIntent,
  REASONING_ALLOWANCE_RANGE,
  resolveCarryReasoning,
  resolveReasoning,
  UNSTATED_ALLOWANCE_EFFORT,
} from "./reasoning.ts";
import { droppedKnob } from "./sampling.ts";

const VERBOSITY_DROPPED_WARNING = "verbosity ignored: model does not expose a verbosity level";
const REASONING_MODE_DROPPED_WARNING = "reasoning mode ignored: this model offers no reasoning mode on this route";
const REPLY_MEDIA_DROPPED_WARNING = "reply pictures ignored: this model produces text only";
const LOGPROBS_UNOFFERED_WARNING = "logprobs ignored: this route returns no token logprobs";
const CONTEXT_COMPRESSION_DROPPED_WARNING = "provider chat shortening ignored: this route sends no context-compression plugin";
const LOGPROBS_REASONING_WARNING = "logprobs ignored: this model returns token logprobs only with reasoning off";

// Whether `value` is one of the knob's off or special values, which hold a meaning rather than a point on the range,
// so the clamp leaves them for the sampling plan to spell.
function holdsMeaning(knob: SamplingRangeKnob, value: number): boolean {
  const { off, special } = SAMPLER_MEANINGS[knob];
  return value === off || Object.values(special ?? {}).includes(value);
}

function resolveNumeric(label: SamplingRangeKnob, value: number | undefined, range: Range | undefined, warnings: ScrubbedWarning[]): number | undefined {
  if (value === undefined) {
    return;
  }
  if (range === undefined) {
    // An off for a knob the server never applies loses nothing, so only a value that would have changed the output is named.
    if (value !== SAMPLER_MEANINGS[label].off) {
      warnings.push(droppedKnob(label, ownText`${label} ignored: model does not expose a ${label} range`));
    }
    return;
  }
  if (holdsMeaning(label, value)) {
    return value;
  }
  const clamped = clampRange(value, range);
  if (clamped !== value) {
    warnings.push({
      code: WARNING_CODE.samplingKnobClamped,
      knob: label,
      value: clamped,
      message: quotedText(
        `${label} ${String(value)} sent as ${String(clamped)}: the server takes ${String(range.min)} to ${String(range.max)}`,
        NO_PROVIDER_SECRETS,
      ),
    });
  }
  return clamped;
}

function resolveFlag<T>(label: AdjustedKnob, value: T | undefined, supported: boolean | undefined, warnings: ScrubbedWarning[]): T | undefined {
  if (value === undefined) {
    return;
  }
  if (supported !== true) {
    warnings.push(droppedKnob(label, ownText`${label} ignored: model does not support ${label}`));
    return;
  }
  return value;
}

// A stated sampler the model takes only with reasoning off, on a turn that does not send reasoning off.
function dropWithheld(label: SamplerKnob, value: unknown, warnings: ScrubbedWarning[]): undefined {
  if (value !== undefined) {
    warnings.push(droppedKnob(label, ownText`${label} ignored: this model takes ${label} only with reasoning off`));
  }
}

// The output cap the wire sends. A turn whose budget sits beside the cap and that reasons gets room for it: the
// budget on a wire whose SDK adds it (the visible cap shortened only where the two would pass the model's cap),
// else the visible cap plus the budget, or plus the effort's share of the budget range, within the model's cap. A
// turn that does not reason, or that states no visible cap, sends the visible cap as-is.
function sentOutputCap(capability: GenerationCapability, reasoning: ResolvedReasoning, sizing: OutputSizing): number | undefined {
  const { visible, modelMax } = sizing;
  if (visible === undefined) {
    return sizing.requires ? statedCeilingCap(capability, reasoning, sizing) : undefined;
  }
  if (!reasoning.enabled) {
    return visible;
  }
  if (sizing.adds && reasoning.budgetTokens !== undefined) {
    return Math.min(visible, modelMax - reasoning.budgetTokens);
  }
  if (!sizing.grows) {
    return visible;
  }
  const effort = reasoning.effort ?? effectiveEffort({}, capability) ?? UNSTATED_ALLOWANCE_EFFORT;
  const allowance = reasoning.budgetTokens ?? budgetForEffort(effort, capability.reasoning.budgetRange ?? REASONING_ALLOWANCE_RANGE);
  return Math.min(modelMax, visible + allowance);
}

// The cap a wire that requires one sends when the intent states none: the model's stated ceiling, less a budget the SDK
// adds on top of it, so the body never takes the SDK's own model table instead. A ceiling nothing stated stays unsent.
function statedCeilingCap(capability: GenerationCapability, reasoning: ResolvedReasoning, sizing: OutputSizing): number | undefined {
  if (!Number.isFinite(sizing.modelMax)) {
    return;
  }
  const added = sizing.adds && reasoning.enabled ? (reasoning.budgetTokens ?? 0) : 0;
  return Math.max(capability.output.maxTokens.min, sizing.modelMax - added);
}

// The count ceiling on a list knob (`maxStopSequences`): the first `ceiling` entries ride and the rest are named in one
// `sampling_knob_dropped` carrying `partial`. A vendor answers a 400 for the whole list past its maximum, so clipping
// here is the difference between a shortened request and a refusal that costs the turn.
function trimToCeiling(values: readonly string[] | undefined, ceiling: number | undefined, warnings: ScrubbedWarning[]): readonly string[] | undefined {
  if (values === undefined || ceiling === undefined || values.length <= ceiling) {
    return values;
  }
  const dropped = values.length - ceiling;
  warnings.push({
    code: WARNING_CODE.samplingKnobDropped,
    knob: "stop",
    partial: { dropped, sent: ceiling },
    message: ownText`stop cut from ${values.length} to ${ceiling}: this model accepts at most ${ceiling} stop sequences, so the last ${dropped} were not sent`,
  });
  return values.slice(0, ceiling);
}

// The exclusive-pair rule: for each declared pair, when both resolved, keep the first-listed and drop the other with
// `sampling_knob_conflict`. Runs after gating so a knob the model never exposed is not "in conflict" with anything.
function dropExclusive(sampling: ResolvedSampling, pairs: SamplingCapability["exclusive"], warnings: ScrubbedWarning[]): ResolvedSampling {
  if (pairs === undefined || pairs.length === 0) {
    return sampling;
  }
  const out = new Map<string, unknown>(Object.entries(sampling));
  for (const [keep, drop] of pairs) {
    if (out.get(keep) !== undefined && out.get(drop) !== undefined) {
      out.delete(drop);
      warnings.push({
        code: WARNING_CODE.samplingKnobConflict,
        knob: drop,
        keptKnob: keep,
        message: ownText`${drop} ignored: this model rejects ${keep} and ${drop} together — ${keep} kept`,
      });
    }
  }
  return Object.fromEntries(out);
}

// The antislop proxy's slop list and strength, each only where the capability states it.
function resolveSlop(
  params: UserIntent,
  s: GenerationCapability["sampling"],
  warnings: ScrubbedWarning[],
): Pick<ResolvedSampling, "slopList" | "slopStrength"> {
  const slopList = resolveFlag("slopList", params.slopList, s.slopList, warnings);
  const slopStrength = resolveFlag("slopStrength", params.slopStrength, s.slopStrength, warnings);
  return { ...(slopList !== undefined ? { slopList } : {}), ...(slopStrength !== undefined ? { slopStrength } : {}) };
}

// Whether the model reasons on this turn: it sends reasoning, or it leaves the effort unset on a model that reasons
// unless told not to. A model off by default (`defaultEnabled: false`) does not reason on an unset turn.
function thinksThisTurn(capability: GenerationCapability, reasoning: ResolvedReasoning): boolean {
  const { enabled, defaultEnabled } = capability.reasoning;
  return reasoning.enabled || (enabled && reasoning.offChosen !== true && defaultEnabled !== false);
}

function resolveSampling(params: UserIntent, capability: GenerationCapability, reasoning: ResolvedReasoning, warnings: ScrubbedWarning[]): ResolvedSampling {
  const s = capability.sampling;
  const withheld = new Set(thinksThisTurn(capability, reasoning) ? (capability.reasoning.offOnlySamplers ?? []) : []);
  const flag = <T>(label: Exclude<SamplerKnob, SamplingRangeKnob>, value: T | undefined): T | undefined =>
    s[label] === true && withheld.has(label) ? dropWithheld(label, value, warnings) : resolveFlag(label, value, s[label], warnings);
  const numeric = (knob: SamplingRangeKnob, value: number | undefined): number | undefined =>
    s[knob] !== undefined && withheld.has(knob) ? dropWithheld(knob, value, warnings) : resolveNumeric(knob, value, s[knob], warnings);
  // Every numeric knob takes the same gate-and-clamp.
  const ranged: { [K in SamplingRangeKnob]?: number } = {};
  for (const knob of SAMPLING_RANGE_KNOBS) {
    const value = numeric(knob, params[knob]);
    if (value !== undefined) {
      ranged[knob] = value;
    }
  }
  const seed = flag("seed", params.seed);
  const logitBias = flag("logitBias", params.logitBias);
  const stop = trimToCeiling(flag("stop", params.stop), capability.maxStopSequences, warnings);
  const drySequenceBreakers = flag("drySequenceBreakers", params.drySequenceBreakers);
  const bannedStrings = flag("bannedStrings", params.bannedStrings);
  const banEos = flag("banEos", params.banEos);
  const samplerOrder = resolveSamplerOrder(params.samplerOrder, s.samplerOrder, warnings) ?? stageOrderFor(ranged, s.samplerOrder);
  const gated: ResolvedSampling = {
    ...ranged,
    ...(seed !== undefined ? { seed } : {}),
    ...(logitBias !== undefined ? { logitBias } : {}),
    ...(stop !== undefined ? { stop } : {}),
    ...(drySequenceBreakers !== undefined ? { drySequenceBreakers } : {}),
    ...(bannedStrings !== undefined ? { bannedStrings } : {}),
    ...(banEos !== undefined ? { banEos } : {}),
    ...resolveSlop(params, s, warnings),
    ...(samplerOrder !== undefined ? { samplerOrder } : {}),
  };
  return dropExclusive(gated, s.exclusive, warnings);
}

// The server's own default order, when a set knob acts only where its stage runs and the preset stores no
// order (`SAMPLER_KNOB_STAGES`): llama.cpp's adaptive-P needs `adaptive_p` in `samplers`.
function stageOrderFor(
  ranged: { readonly [K in SamplingRangeKnob]?: number },
  orderable: readonly SamplerStage[] | undefined,
): readonly SamplerStage[] | undefined {
  if (orderable === undefined) {
    return;
  }
  const needsStage = SAMPLING_RANGE_KNOBS.some((knob) => {
    const stage = SAMPLER_KNOB_STAGES[knob];
    return ranged[knob] !== undefined && stage !== undefined && orderable.includes(stage);
  });
  return needsStage ? orderable : undefined;
}

// The order this server runs for the preset's (`completeSamplerOrder`, D295). A stage the server cannot
// order is named in one drop warning.
function resolveSamplerOrder(
  wanted: UserIntent["samplerOrder"],
  orderable: GenerationCapability["sampling"]["samplerOrder"],
  warnings: ScrubbedWarning[],
): readonly SamplerStage[] | undefined {
  if (wanted === undefined) {
    return;
  }
  if (orderable === undefined) {
    warnings.push(droppedKnob("samplerOrder", ownText`samplerOrder ignored: this model's server takes no sampler order`));
    return;
  }
  const unorderable = wanted.filter((stage) => !orderable.includes(stage));
  if (unorderable.length > 0) {
    warnings.push({
      code: WARNING_CODE.samplingKnobDropped,
      knob: "samplerOrder",
      message: quotedText(`samplerOrder stages ${unorderable.join(", ")} ignored: this model's server cannot order them`, NO_PROVIDER_SECRETS),
    });
  }
  return completeSamplerOrder(wanted, orderable);
}

function resolveVerbosity(wanted: UserIntent["verbosity"], levels: readonly Verbosity[] | undefined, warnings: ScrubbedWarning[]): Verbosity | undefined {
  if (wanted === undefined) {
    return;
  }
  if (levels?.includes(wanted) !== true) {
    warnings.push({ code: WARNING_CODE.verbosityDropped, message: ownText`${VERBOSITY_DROPPED_WARNING}` });
    return;
  }
  return wanted;
}

// The execution mode a route states (`reasoning.executionModes`). A mode no offered route states is dropped by name: the
// route's own default runs instead, and the selector can still prefer a route that carries it.
function resolveReasoningMode(
  wanted: UserIntent["reasoningMode"],
  modes: GenerationCapability["reasoning"]["executionModes"],
  warnings: ScrubbedWarning[],
): UserIntent["reasoningMode"] {
  if (wanted === undefined) {
    return;
  }
  if (modes?.includes(wanted) !== true) {
    warnings.push({ code: WARNING_CODE.reasoningModeDropped, message: ownText`${REASONING_MODE_DROPPED_WARNING}` });
    return;
  }
  return wanted;
}

// The provider's context compression rides only on a route that sends its plugin; an ask on any other route is a
// stated drop, so the route selector never counts that route as carrying the turn.
function resolveContextCompression(wanted: UserIntent["providerContextCompression"], capability: GenerationCapability, warnings: ScrubbedWarning[]): boolean {
  if (wanted !== true) {
    return false;
  }
  if (capability.contextCompression !== true) {
    warnings.push(droppedKnob("providerContextCompression", ownText`${CONTEXT_COMPRESSION_DROPPED_WARNING}`));
    return false;
  }
  return true;
}

// `modalities: ["text","image"]` rides the wire only when the preset asks and the model produces images; a knob on a
// text-only model drops like every other unsupported knob.
function resolveReplyImages(params: UserIntent, capability: GenerationCapability, warnings: ScrubbedWarning[]): boolean {
  if (params.replyMedia !== "text+image") {
    return false;
  }
  if (!capability.output.modalities.includes("image")) {
    warnings.push(droppedKnob("replyMedia", ownText`${REPLY_MEDIA_DROPPED_WARNING}`));
    return false;
  }
  return true;
}

// The logprob depth the wire asks for: the preset's, within the route's own depth, on a route that returns logprobs
// and on a turn its model takes them on. Every other ask is refused by name.
function resolveLogprobs(
  wanted: UserIntent["logprobs"],
  capability: GenerationCapability,
  reasoning: ResolvedReasoning,
  warnings: ScrubbedWarning[],
): number | undefined {
  if (wanted === undefined) {
    return;
  }
  const offered = capability.logprobs;
  if (offered === undefined) {
    warnings.push(droppedKnob("logprobs", ownText`${LOGPROBS_UNOFFERED_WARNING}`));
    return;
  }
  if (offered.offOnly === true && reasoning.offChosen !== true) {
    warnings.push(droppedKnob("logprobs", ownText`${LOGPROBS_REASONING_WARNING}`));
    return;
  }
  return Math.min(wanted, offered.maxDepth);
}

export function resolveChat(params: UserIntent, read: GenerationRead, options: ResolveChatOptions): ResolvedChatKnobs {
  const capability = read.generation;
  const warnings: ScrubbedWarning[] = [];
  const posture = postureOfRequest(options.posture);
  const intent = postureIntent(params, capability, posture, warnings);
  // Resolve the output cap FIRST: the budget-mode reasoning clamp fits the reasoning budget against it.
  // A guessed cap is no limit the model stated, so it never shortens the preset's own number.
  const modelMax = outputCeilingOf(read) ?? Number.POSITIVE_INFINITY;
  const visible =
    intent.maxOutputTokens !== undefined ? clampRange(intent.maxOutputTokens, { min: capability.output.maxTokens.min, max: modelMax }) : undefined;
  const sizing = outputSizingOf(visible, modelMax, posture, options.route);
  const reasoning = resolveReasoning({ intent, asked: params, warnings }, capability, sizing);
  const maxOutputTokens = sentOutputCap(capability, reasoning, sizing);
  // Where the wire refuses a chosen off and the model then reasons at its own default, the cap a replay sends.
  const replayMaxOutputTokens = reasoning.offChosen === true ? sentOutputCap(capability, { mode: reasoning.mode, enabled: true }, sizing) : maxOutputTokens;
  const sampling = resolveSampling(intent, capability, reasoning, warnings);
  const verbosity = resolveVerbosity(intent.verbosity, capability.verbosity, warnings);
  const reasoningMode = resolveReasoningMode(intent.reasoningMode, capability.reasoning.executionModes, warnings);
  const replyImages = resolveReplyImages(intent, capability, warnings);
  const contextCompression = resolveContextCompression(intent.providerContextCompression, capability, warnings);
  const carryReasoning = resolveCarryReasoning(intent, capability, warnings);
  const logprobs = resolveLogprobs(intent.logprobs, capability, reasoning, warnings);
  return {
    reasoning,
    carryReasoning,
    sampling,
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    ...(replayMaxOutputTokens !== undefined ? { replayMaxOutputTokens } : {}),
    ...(verbosity !== undefined ? { verbosity } : {}),
    ...(reasoningMode !== undefined ? { reasoningMode } : {}),
    ...(logprobs !== undefined ? { logprobs } : {}),
    replyImages,
    ...(contextCompression ? { contextCompression } : {}),
    warnings,
  };
}
