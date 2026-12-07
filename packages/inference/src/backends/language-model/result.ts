// The drained V4 stream → the ONE `ChatResult` record every wire speaks: the normalized usage core
// (`foldNestedUsage`), the finish-reason fold through `finishReasonOfV4`, the cost with its
// PROVENANCE (`measured` when the wire reported a figure, `estimated` from the row's pricing × tokens,
// `unrecorded` otherwise), and the wire-opaque metadata keyed by provider id.

import type { SharedV4Warning } from "@ai-sdk/provider";
import type { ChatReasoningPart } from "@orb/contracts/chat";
import type {
  ChatUsage,
  CostUsage,
  GenerationCapability,
  ImageGenerationUsage,
  NestedUsage,
  ProviderId,
  ReasoningItemOrigin,
  ResolvedWarning,
} from "@orb/contracts/inference";
import {
  cacheMinTokensOf,
  estimatedCostOf,
  foldNestedUsage,
  foldTokenUsage,
  reasoningItemOriginOf,
  routeOriginOf,
  unpricedCost,
  WARNING_CODE,
} from "@orb/contracts/inference";
import { isPlainObject } from "@orb/kit/guards";
import type { ModelId } from "@orb/kit/ids";
import { z } from "zod";
import { systemFingerprintOf, variantProviderMetadataOf } from "#backends/wire";
import type { ChatEvent, ChatResult, ResolvedChatKnobs, ResolvedSampling } from "#contract";
import { finishReasonOfV4, ProviderError } from "#contract";
import type { ChosenAxes } from "#src/contract/compose.ts";
import type { ProviderLogger } from "#src/contract/http.ts";
import type { MeasuredCost, ResultContext, StreamDrain } from "#src/contract/v4.ts";
import { adjustedKnobOf } from "#src/plan/sampling.ts";
import { cutCallLabel } from "./stream.ts";

/** The cost members a usage frame may carry beyond the SDK's typed mapping: the charge, the per-phase upstream split
 *  and the BYOK bit. Optional throughout: a frame that reports none states no cost. */
const reportedUsd = z.number().nonnegative().nullish().catch(null);
const reportedUsageSchema = z
  .object({
    cost: reportedUsd,
    cost_details: z
      .object({
        upstream_inference_cost: reportedUsd,
        upstream_inference_prompt_cost: reportedUsd,
        upstream_inference_completions_cost: reportedUsd,
        // The `/responses` usage spells the split by its own phase names.
        upstream_inference_input_cost: reportedUsd,
        upstream_inference_output_cost: reportedUsd,
      })
      .strip()
      .nullish()
      .catch(null),
    is_byok: z.boolean().nullish().catch(null),
    // NanoGPT states the charge's currency: `XNO` when a Nano balance paid (`docs/law/nanogpt-api-surface.md`).
    currency: z.string().nullish().catch(null),
  })
  .strip();

/** The one currency a reported charge is recorded in. A frame that names no currency reports dollars. */
const RECORDED_CURRENCY = "USD";

function measuredCostWithDetails(args: {
  readonly cost: number;
  readonly upstreamCost: number | null | undefined;
  readonly prompt: number | null | undefined;
  readonly completions: number | null | undefined;
  readonly byok: boolean;
}): MeasuredCost {
  const { cost, upstreamCost, prompt, completions, byok } = args;
  const split = {
    ...(typeof prompt === "number" ? { promptUsd: prompt } : {}),
    ...(typeof completions === "number" ? { completionUsd: completions } : {}),
  };
  if (byok && typeof upstreamCost === "number") {
    const totalUsd = cost + upstreamCost;
    return { costUsd: totalUsd, costDetails: { totalUsd, ...split, upstreamUsd: upstreamCost, gatewayUsd: cost } };
  }
  return { costUsd: cost, costDetails: { totalUsd: cost, ...split } };
}

/** The admitted OpenRouter images response reports cost, but its image SDK discards the raw usage. */
/** The cost the server reported on its own usage frame, wherever a route carries one: `usage.cost`, its
 *  per-phase split (chat completions' prompt/completions or `/responses`' input/output names) and the BYOK bit (OpenRouter's usage accounting spells them). On a BYOK connection `cost` is the
 *  GATEWAY FEE and `cost_details.upstream_inference_cost` the provider's charge, so the spend is their sum and both
 *  ride the record, and a BYOK frame without the upstream figure states no spend. A charge in another currency states
 *  no dollar spend. `null` when the frame reports no dollar cost (the `estimated`/`unrecorded` arms follow). */
export function reportedCostOf(rawUsage: unknown): MeasuredCost | null {
  const raw = reportedUsageSchema.safeParse(rawUsage);
  if (!raw.success || raw.data.cost === null || raw.data.cost === undefined) {
    return null;
  }
  const currency = raw.data.currency ?? RECORDED_CURRENCY;
  if (currency.toUpperCase() !== RECORDED_CURRENCY) {
    return null;
  }
  const details = raw.data.cost_details;
  if (raw.data.is_byok === true && (details?.upstream_inference_cost === null || details?.upstream_inference_cost === undefined)) {
    return null;
  }
  return measuredCostWithDetails({
    cost: raw.data.cost,
    upstreamCost: details?.upstream_inference_cost,
    prompt: details?.upstream_inference_prompt_cost ?? details?.upstream_inference_input_cost,
    completions: details?.upstream_inference_completions_cost ?? details?.upstream_inference_output_cost,
    byok: raw.data.is_byok === true,
  });
}

/** Image output has modality-specific prices: configured flat chat rates cannot establish its cost. */
export function generationUsageOf(usage: NestedUsage | undefined, servedModel: string | undefined, measured: MeasuredCost | null): ImageGenerationUsage {
  return {
    ...foldTokenUsage(usage),
    servedModel: servedModel ?? null,
    tokenDetails: null,
    ...(measured === null
      ? unpricedCost("media-unpriced")
      : { costUsd: measured.costUsd, costDetails: measured.costDetails, costProvenance: "measured" as const }),
  };
}

// ── the SDK's own warnings ─────────────────────────────────────────────────────────────────────────────

/** How the provider spells a TOOL in an `unsupported` warning's `feature` (`@ai-sdk/anthropic` dist:
 *  `tool ${name}` / `provider-defined tool ${id}`, and `strict` for a tool's strict flag). The feature
 *  string is an open vocabulary, so this is a prefix test with its source named, never a parse. */
const TOOL_FEATURE_PREFIXES = ["tool ", "provider-defined tool ", "strict"] as const;

function isToolFeature(feature: string): boolean {
  return TOOL_FEATURE_PREFIXES.some((prefix) => feature.startsWith(prefix));
}

function detailSuffix(details: string | undefined): string {
  return details === undefined ? "" : ` (${details})`;
}

/** Map ONE `SharedV4Warning` onto our vocabulary. The SDK's four arms fold onto three codes: `unsupported`
 *  splits by whether the feature is a tool, and `compatibility`/`deprecated`/`other` are all "it ran, but
 *  not as spelled" — the class an operator fixes in OUR configuration. */
function resolvedWarningOf(warning: SharedV4Warning): ResolvedWarning {
  switch (warning.type) {
    case "unsupported": {
      const message = `the provider does not support "${warning.feature}" on this model: it was not sent${detailSuffix(warning.details)}`;
      if (isToolFeature(warning.feature)) {
        return { code: WARNING_CODE.sdkUnsupportedTool, message };
      }
      // A feature with no knob of ours rides as prose only; the receipt still names it in the message.
      const knob = adjustedKnobOf(warning.feature);
      return { code: WARNING_CODE.sdkUnsupportedSetting, ...(knob !== undefined ? { knob } : {}), message };
    }
    case "compatibility":
      return { code: WARNING_CODE.sdkCompatibility, message: `the provider ran "${warning.feature}" in a compatibility mode${detailSuffix(warning.details)}` };
    case "deprecated":
      return { code: WARNING_CODE.sdkCompatibility, message: `the provider reports "${warning.setting}" as deprecated: ${warning.message}` };
    case "other":
      return { code: WARNING_CODE.sdkCompatibility, message: warning.message };
    default: {
      // Exhaustive over the SDK's known warning types; a type a newer SDK adds still reaches here at run time.
      const unmodelled: never = warning;
      return unmodelledWarningOf(unmodelled);
    }
  }
}

/** A warning of a type this build does not model: it is said, with the type, and the turn goes on. */
function unmodelledWarningOf(warning: unknown): ResolvedWarning {
  const type = isPlainObject(warning) ? warning["type"] : undefined;
  return { code: WARNING_CODE.sdkCompatibility, message: `the provider sent a warning of type "${String(type)}", which this build does not read` };
}

/** Every SDK warning the drain collected → our `ResolvedWarning`s. The caller folds these into the turn's
 *  warning array BEFORE the result is built, so they reach the bus events AND the sampling receipt
 *  from one place. */
export function sdkWarnings(warnings: readonly SharedV4Warning[]): ResolvedWarning[] {
  return warnings.map(resolvedWarningOf);
}

/** A turn whose chosen plan states its result through a call: a forced choice, terminal declarations, or a
 *  structured payload riding a tool. Prose cannot stand in for that call. */
function needsCall(chosen: ChosenAxes): boolean {
  return (
    chosen.tools.trait === "forced" ||
    chosen.tools.trait === "required" ||
    chosen.structured.trait === "forced-tool" ||
    chosen.structured.trait === "offered-tool"
  );
}

/** The calls the output cap cut (`StreamDrain.cutToolCalls`), each a warning naming its tool. A turn that needed a
 *  call cannot end as prose, so there the first cut call is a `max_output` refusal naming it instead: the cap is the
 *  user's lever, and a resend at the same cap re-buys the same cut, so it is not retried.
 *  @throws {@link ProviderError} `max_output` when the chosen plan needs a call and the cap cut one. */
export function cutCallWarnings(drain: StreamDrain, chosen: ChosenAxes, label: string): ResolvedWarning[] {
  const [first] = drain.cutToolCalls;
  if (first !== undefined && needsCall(chosen)) {
    throw new ProviderError({
      kind: "max_output",
      retryable: false,
      message: `${label}: the output cap ended the reply inside the call to ${cutCallLabel(first)}, which this turn needs`,
    });
  }
  return drain.cutToolCalls.map((call) => ({
    code: WARNING_CODE.toolCallCutByOutputCap,
    message: `the output cap ended the reply inside the call to ${cutCallLabel(call)}, so the call was dropped`,
    ...(call.name === undefined ? {} : { key: call.name }),
  }));
}

/** Which warning codes a `provider.sampling` receipt lists under `dropped` — the funnel's own drops PLUS the
 *  SDK's second gate. One home, both hosted wires. */
const DROPPED_SAMPLING_CODES: ReadonlySet<ResolvedWarning["code"]> = new Set<ResolvedWarning["code"]>([
  WARNING_CODE.samplingKnobDropped,
  WARNING_CODE.verbosityDropped,
  WARNING_CODE.sdkUnsupportedSetting,
]);

/** `log.sampling.applied` is a CLAIM about the wire, so it must survive the post-funnel strippers: a
 *  knob the provider refused (`sdk_unsupported_setting`) or the wire's own translator announced as ignored
 *  (`sampling_knob_dropped` after the funnel — the agent-sdk's second gate, whose resolved values the funnel
 *  could not drop because the user widened the axis) is removed here and rides `dropped` instead. Without
 *  this the receipt says "temperature applied" for a model whose provider never sent it. */
function appliedSampling(sampling: ResolvedSampling, warnings: readonly ResolvedWarning[]): Record<string, unknown> {
  const dropped = new Set<string>();
  for (const warning of warnings) {
    if ((warning.code === WARNING_CODE.sdkUnsupportedSetting || warning.code === WARNING_CODE.samplingKnobDropped) && warning.knob !== undefined) {
      dropped.add(warning.knob);
    }
  }
  return Object.fromEntries(Object.entries(sampling).filter(([knob]) => !dropped.has(knob)));
}

/** The cache line for wires that place explicit-cache breakpoints; the breakpoint COUNTS stay with the
 *  placer (only the placer knows its block kinds — the anthropic receipt names its tool-list breakpoint,
 *  the openai-compat one has no such block). */
interface TurnReceiptCache {
  readonly breakpointsPlaced: number;
  readonly breakpointOffsets: readonly number[];
}

export interface TurnReceiptArgs {
  readonly log: ProviderLogger;
  readonly knobs: ResolvedChatKnobs;
  readonly generation: GenerationCapability;
  readonly api: string | null;
  readonly providerId: ProviderId;
  readonly requestedModel: ModelId;
  readonly requestedParams: Record<string, unknown>;
  readonly usage: ChatResult["usage"];
  readonly warnings: readonly ResolvedWarning[];
  /** The verbosity a wire ACTUALLY SENDS (openai-compat chat's `extraBody`, responses' `text:`).
   *  Anthropic and Google drop it at the wire with a `verbosity_dropped` warning, so their `applied` must
   *  not claim it and its code reads in `dropped` — the fold is caller-passed, not canonical, for that.
   *  On a plain compatible route this is what the body carried, not what the server did with it: OpenAI parses the
   *  top-level `verbosity` field (`docs/law/openai-api-surface-replies.md`) and DeepSeek drops it in silence
   *  (`docs/law/deepseek-api-surface.md`), so only the route's own facts say whether the receipt's level ran. */
  readonly sentVerbosity?: ResolvedChatKnobs["verbosity"];
  /** Only the breakpoint-placing wires pass this, and the gate is the PLACEMENT (the placer wrote
   *  breakpoints), never the dialect: openai-compat chat's markers ride the resolved plan for any dialect
   *  that spells a breakpoint format, anthropic messages always. */
  readonly cache?: TurnReceiptCache;
}

/** The turn's receipt lines: the (model × wire) cell the funnel resolved (capability), the knobs that
 *  survived it (sampling), and where the explicit cache went (cache). One home for the pair EVERY turn
 *  runner emits — the four hosted wires and the agent-sdk, whose generation also resolves through the
 *  funnel (`toSdkGeneration` calls `resolveChat`) and whose second-gate drops are exactly what the
 *  sampling line exists to report. All five emit post-turn; a turn that throws before its result emits
 *  nothing. The per-wire intents are ARGUMENTS (see the two fields above). */
export function emitTurnReceipts(args: TurnReceiptArgs): void {
  const { log, knobs, generation, usage, warnings } = args;
  if (args.cache !== undefined) {
    const { cacheReadTokens, cacheWriteTokens } = usage;
    const total = cacheReadTokens !== null && cacheWriteTokens !== null ? cacheReadTokens + cacheWriteTokens : null;
    let hitRatio: number | null = null;
    if (total !== null && cacheReadTokens !== null) {
      hitRatio = total > 0 ? cacheReadTokens / total : 0;
    }
    log.cache({
      turnId: knobs.turnId,
      cacheReadTokens,
      cacheWriteTokens,
      breakpointsPlaced: args.cache.breakpointsPlaced,
      breakpointOffsets: args.cache.breakpointOffsets,
      hitRatio,
      minCacheTokens: cacheMinTokensOf(generation),
    });
  }
  log.capability({
    turnId: knobs.turnId,
    api: args.api,
    providerId: args.providerId,
    requestedModel: args.requestedModel,
    ...(usage.servedModel === null ? {} : { servedModel: usage.servedModel }),
    turns: { ...generation.turns },
    droppedWarnings: warnings.map((warning) => ({ code: warning.code, message: warning.message })),
  });
  log.sampling({
    turnId: knobs.turnId,
    requested: { ...args.requestedParams },
    applied: { ...appliedSampling(knobs.sampling, warnings), ...(args.sentVerbosity !== undefined ? { verbosity: args.sentVerbosity } : {}) },
    dropped: warnings
      .filter((warning) => DROPPED_SAMPLING_CODES.has(warning.code))
      .map((warning) => ({ knob: warning.knob ?? warning.code, reason: warning.message })),
  });
}

function costOf(core: Omit<ChatUsage, "costUsd" | "costDetails" | "costProvenance">, ctx: ResultContext): CostUsage {
  if (ctx.measuredCost !== null) {
    return { costUsd: ctx.measuredCost.costUsd, costDetails: ctx.measuredCost.costDetails, costProvenance: "measured" };
  }
  if (ctx.responseCache?.status === "hit") {
    return { costUsd: 0, costDetails: { totalUsd: 0 }, costProvenance: "measured" };
  }
  return ctx.estimatedCost ?? estimatedCostOf(ctx.pricing, { ...core, cacheWriteTtl: ctx.cacheWriteTtl, ...ctx.billedAs }, ctx.now);
}

function warningEvents(warnings: readonly ResolvedWarning[], at: number): ChatEvent[] {
  return warnings.map((warning) => ({ kind: "warning", at, ...warning }));
}

// A reasoning part's Responses item stamped with the route and connection it came from; every other part is left as it is.
function withReasoningOrigin(part: ChatReasoningPart, origin: ReasoningItemOrigin): ChatReasoningPart {
  return part.meta?.openai === undefined ? part : { ...part, meta: { ...part.meta, openai: { ...part.meta.openai, origin } } };
}

// What the reply carried beside its text, each absent when the turn produced none: the inline pictures and the token
// logprobs.
function replyOutputsOf(drain: StreamDrain, ctx: ResultContext): Pick<ChatResult, "images" | "logprobs"> {
  return {
    ...(drain.images.length > 0 ? { images: drain.images } : {}),
    ...(ctx.logprobs === undefined ? {} : { logprobs: ctx.logprobs }),
  };
}

export function toChatResult(drain: StreamDrain, ctx: ResultContext): ChatResult {
  const origin = routeOriginOf(ctx.route);
  const reasoningOrigin = reasoningItemOriginOf(ctx.route, ctx.connectionId);
  const core = {
    ...foldNestedUsage(drain.usage, {
      model: ctx.model,
      contextWindow: ctx.generation.context.window,
      maxOutputTokens: ctx.maxOutputTokens ?? ctx.generation.output.maxTokens.max,
    }),
    ...ctx.tokenUsage,
    servedModel: ctx.servedModel ?? drain.servedModel ?? null,
    tokenDetails: ctx.tokenDetails ?? null,
  };
  const raw = drain.finish.raw ?? drain.finish.unified;
  const toolCalls = drain.toolCalls.length > 0 ? drain.toolCalls : undefined;
  // The vendor's bag under the key THIS wire's SDK writes it to (`ctx.providerMetadataKey`, the same derivation
  // the runner wrote `providerOptions` with). A registry id is not that key for a hyphenated provider, so keying
  // the bag by id leaves it unread; the UNION is keyed on `ctx.providerMetadataKey` ALONE, because a fallback to
  // a fixed `openrouter` key would file OpenRouter's bag under whatever id the connection actually carried, which
  // is the one thing a per-provider record may not do. `reportedCostOf` keeps its own unconditional read of that
  // key: a COST is the same number whoever routed it.
  const vendorBag = drain.providerMetadata?.[ctx.providerMetadataKey];
  const providerMetadata = variantProviderMetadataOf(ctx.wire, vendorBag, drain.usage?.raw);
  return {
    reply: drain.reply,
    ...(drain.textSignatures.length === 0 ? {} : { textSignatures: drain.textSignatures }),
    // The cited sources, absent when the turn cited none — the `textSignatures`/`reasoningParts` discipline:
    // an unreported fact stays absent, never an empty array.
    ...(drain.sources.length === 0 ? {} : { sources: drain.sources }),
    ...(toolCalls !== undefined ? { toolCalls } : {}),
    reasoning: drain.reasoning,
    ...(drain.reasoningParts.length > 0 ? { reasoningParts: drain.reasoningParts.map((part) => withReasoningOrigin(part, reasoningOrigin)) } : {}),
    ...(drain.providerItems.length > 0 ? { providerItems: drain.providerItems.map((item) => ({ ...item, origin })) } : {}),
    // A REAL redacted block, never inferred from a shape: `no text but some reasoning tokens` is also an
    // adaptive model answering with its display off (MEASURED 2026-09-19 — direct opus-5, adaptive, no
    // `display`: 0 reasoning chars, 20 reasoning tokens, a signature present and nothing redacted).
    reasoningRedacted: drain.reasoningParts.some((part) => part.meta?.anthropic?.redactedData !== undefined),
    stopReason: raw,
    terminalReason: null,
    // Surfaced calls ARE the finish signal on every wire (a tool-calling turn may terminate `stop`).
    finishReason: toolCalls !== undefined ? "tool" : finishReasonOfV4(drain.finish),
    ttftMs: ctx.firstDeltaAt !== undefined ? ctx.firstDeltaAt - ctx.startedAt : null,
    durationApiMs: ctx.now - ctx.startedAt,
    apiErrorStatus: null,
    numTurns: 1,
    generationId: ctx.generationId,
    appliedEffort: ctx.appliedEffort,
    usage: { ...core, ...costOf(core, ctx), ...(ctx.responseCache === undefined ? {} : { responseCache: ctx.responseCache }) },
    ...(providerMetadata !== undefined ? { providerMetadata } : {}),
    systemFingerprint: systemFingerprintOf(vendorBag),
    ...replyOutputsOf(drain, ctx),
    events: warningEvents(ctx.warnings, ctx.now),
    rateLimit: ctx.rateLimit,
    requestIds: ctx.requestIds,
  };
}
