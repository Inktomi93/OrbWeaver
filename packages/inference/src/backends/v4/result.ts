// The drained V4 stream → the ONE `ChatResult` record every wire speaks: the normalized usage core
// (`foldNestedUsage`), the finish-reason fold through the shared `FINISH_REASON_MAP`, the cost with its
// PROVENANCE (`measured` when the wire reported a figure, `estimated` from the row's pricing × tokens,
// `unrecorded` otherwise), and the wire-opaque metadata keyed by provider id.

import type { SharedV4ProviderMetadata, SharedV4Warning } from "@ai-sdk/provider";
import type { AdjustedKnob } from "@orb/contracts/chat";
import { ADJUSTED_KNOBS } from "@orb/contracts/chat";
import type { ChatUsage, GenerationCapability, GenerationUsage, NestedUsage, ProviderId, ResolvedWarning } from "@orb/contracts/inference";
import { cacheMinTokensOf, foldNestedUsage, foldTokenUsage, ratesFor } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { z } from "zod";
import type { ChatEvent, ChatResult, ResolvedChatKnobs, ResolvedSampling } from "#contract";
import { normalizeFinishReason } from "#contract";
import type { ProviderLogger } from "#src/contract/http.ts";
import type { MeasuredCost, ResultContext, StreamDrain } from "#src/contract/v4.ts";
import { systemFingerprintOf, variantProviderMetadataOf } from "../wire/provider-metadata.ts";

const TOKENS_PER_MTOK = 1_000_000;
const OPENROUTER_KEY = "openrouter";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** What OpenRouter puts on the V4 `usage.raw` beyond the SDK's typed mapping (measured 2026-09-20,
 *  `gen-1789884256-ZeulFgkGknjAbAgCKe1S`): the per-phase upstream split and the BYOK bit. Optional throughout —
 *  a wire that reports none of it is simply not OpenRouter. */
const reportedUsd = z.number().nonnegative().nullish().catch(null);
const openRouterRawUsageSchema = z
  .object({
    cost: reportedUsd,
    cost_details: z
      .object({
        upstream_inference_cost: reportedUsd,
        upstream_inference_prompt_cost: reportedUsd,
        upstream_inference_completions_cost: reportedUsd,
      })
      .strip()
      .nullish()
      .catch(null),
    is_byok: z.boolean().nullish().catch(null),
  })
  .strip();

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
export function rawMeasuredOpenRouterCostOf(rawUsage: unknown): MeasuredCost | null {
  const raw = openRouterRawUsageSchema.safeParse(rawUsage);
  if (!raw.success || raw.data.cost === null || raw.data.cost === undefined) {
    return null;
  }
  const details = raw.data.cost_details;
  if (raw.data.is_byok === true && (details?.upstream_inference_cost === null || details?.upstream_inference_cost === undefined)) {
    return null;
  }
  return measuredCostWithDetails({
    cost: raw.data.cost,
    upstreamCost: details?.upstream_inference_cost,
    prompt: details?.upstream_inference_prompt_cost,
    completions: details?.upstream_inference_completions_cost,
    byok: raw.data.is_byok === true,
  });
}

/** Image output has modality-specific prices: configured flat chat rates cannot establish its cost. */
export function generationUsageOf(usage: NestedUsage | undefined, servedModel: string | undefined, measured: MeasuredCost | null): GenerationUsage {
  return {
    ...foldTokenUsage(usage),
    servedModel: servedModel ?? null,
    tokenDetails: null,
    costUsd: measured === null ? null : measured.costUsd,
    costDetails: measured === null ? null : measured.costDetails,
    costProvenance: measured === null ? "unrecorded" : "measured",
  };
}

/** The wire-reported cost off the SDK's provider metadata — OpenRouter's usage accounting today; `null` on every
 *  transport that reports none (the `estimated`/`unrecorded` arms follow). On a BYOK connection OR's `cost` is
 *  the GATEWAY FEE and `costDetails.upstreamInferenceCost` the provider's charge, so the spend is their sum and
 *  both ride the record; on a passthrough connection `cost` IS the spend (measured equal to the upstream figure
 *  on every probe). The prompt/completions split lives on `usage.raw` only. */
export function measuredCostOf(
  providerMetadata: SharedV4ProviderMetadata | undefined,
  rawUsage: Readonly<Record<string, unknown>> | undefined,
): MeasuredCost | null {
  const usage = providerMetadata?.[OPENROUTER_KEY]?.["usage"];
  if (!isRecord(usage)) {
    return null;
  }
  const cost = reportedUsd.parse(usage["cost"]);
  if (cost === null || cost === undefined) {
    return null;
  }
  const details = usage["costDetails"];
  const raw = openRouterRawUsageSchema.safeParse(rawUsage);
  const upstreamCost =
    reportedUsd.parse(isRecord(details) ? details["upstreamInferenceCost"] : undefined) ??
    (raw.success ? raw.data.cost_details?.upstream_inference_cost : undefined);
  const byok = raw.success && raw.data.is_byok === true;
  if (byok && (upstreamCost === null || upstreamCost === undefined)) {
    return null;
  }
  const prompt = raw.success ? raw.data.cost_details?.upstream_inference_prompt_cost : undefined;
  const completions = raw.success ? raw.data.cost_details?.upstream_inference_completions_cost : undefined;
  return measuredCostWithDetails({
    cost,
    upstreamCost,
    prompt,
    completions,
    byok,
  });
}

// ── the SDK's own warnings ─────────────────────────────────────────────────────────────────────────────

/** How the provider spells a TOOL in an `unsupported` warning's `feature` (`@ai-sdk/anthropic` dist:
 *  `tool ${name}` / `provider-defined tool ${id}`, and `strict` for a tool's strict flag). The feature
 *  string is an open vocabulary, so this is a prefix test with its source named, never a parse. */
const TOOL_FEATURE_PREFIXES = ["tool ", "provider-defined tool ", "strict"] as const;

function isToolFeature(feature: string): boolean {
  return TOOL_FEATURE_PREFIXES.some((prefix) => feature.startsWith(prefix));
}

/** The SDK's feature name → OUR knob vocabulary when the two agree (`temperature`, `topP`, `topK`, `seed`,
 *  `frequencyPenalty`, `presencePenalty` are spelled identically on both sides). A feature with no knob of
 *  ours rides as prose only — the receipt still names it in the message. */
function knobOf(feature: string): AdjustedKnob | undefined {
  return ADJUSTED_KNOBS.find((knob) => knob === feature);
}

function detailSuffix(details: string | undefined): string {
  return details === undefined ? "" : ` (${details})`;
}

/** Map ONE `SharedV4Warning` onto our vocabulary. The SDK's four arms fold onto three codes: `unsupported`
 *  splits by whether the feature is a tool, and `compatibility`/`deprecated`/`other` are all "it ran, but
 *  not as spelled" — the class an operator fixes in OUR configuration. */
function resolvedWarningOf(warning: SharedV4Warning): ResolvedWarning {
  if (warning.type === "unsupported") {
    const message = `the provider does not support "${warning.feature}" on this model: it was not sent${detailSuffix(warning.details)}`;
    if (isToolFeature(warning.feature)) {
      return { code: "sdk_unsupported_tool", message };
    }
    const knob = knobOf(warning.feature);
    return { code: "sdk_unsupported_setting", ...(knob !== undefined ? { knob } : {}), message };
  }
  if (warning.type === "compatibility") {
    return { code: "sdk_compatibility", message: `the provider ran "${warning.feature}" in a compatibility mode${detailSuffix(warning.details)}` };
  }
  if (warning.type === "deprecated") {
    return { code: "sdk_compatibility", message: `the provider reports "${warning.setting}" as deprecated: ${warning.message}` };
  }
  return { code: "sdk_compatibility", message: warning.message };
}

/** Every SDK warning the drain collected → our `ResolvedWarning`s. The caller folds these into the turn's
 *  warning array BEFORE the result is built, so they reach the bus events AND the sampling receipt
 *  from one place. */
export function sdkWarnings(warnings: readonly SharedV4Warning[]): ResolvedWarning[] {
  return warnings.map(resolvedWarningOf);
}

/** Which warning codes a `provider.sampling` receipt lists under `dropped` — the funnel's own drops PLUS the
 *  SDK's second gate. One home, both hosted wires. */
const DROPPED_SAMPLING_CODES: ReadonlySet<ResolvedWarning["code"]> = new Set<ResolvedWarning["code"]>([
  "sampling_knob_dropped",
  "verbosity_dropped",
  "sdk_unsupported_setting",
]);

/** `log.sampling.applied` is a CLAIM about the wire, so it must survive the post-funnel strippers: a
 *  knob the provider refused (`sdk_unsupported_setting`) or the wire's own translator announced as ignored
 *  (`sampling_knob_dropped` after the funnel — the agent-sdk's second gate, whose resolved values the funnel
 *  could not drop because the user widened the axis) is removed here and rides `dropped` instead. Without
 *  this the receipt says "temperature applied" for a model whose provider never sent it. */
function appliedSampling(sampling: ResolvedSampling, warnings: readonly ResolvedWarning[]): Record<string, unknown> {
  const dropped = new Set<string>();
  for (const warning of warnings) {
    if ((warning.code === "sdk_unsupported_setting" || warning.code === "sampling_knob_dropped") && warning.knob !== undefined) {
      dropped.add(warning.knob);
    }
  }
  return Object.fromEntries(Object.entries(sampling).filter(([knob]) => !dropped.has(knob)));
}

/** The cache line for wires that place explicit-cache breakpoints; the breakpoint COUNTS stay with the
 *  placer (only the placer knows its block kinds — the anthropic receipt names its tool-list breakpoint,
 *  the openai-compat one has no such block). */
export interface TurnReceiptCache {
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
   *  not claim it and its code reads in `dropped` — the fold is caller-passed, not canonical, for that. */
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

function costOf(
  core: Omit<ChatUsage, "costUsd" | "costDetails" | "costProvenance">,
  ctx: ResultContext,
): Pick<ChatUsage, "costUsd" | "costDetails" | "costProvenance"> {
  if (ctx.measuredCost !== null) {
    return { costUsd: ctx.measuredCost.costUsd, costDetails: ctx.measuredCost.costDetails, costProvenance: "measured" };
  }
  if (ctx.responseCache?.status === "hit") {
    return { costUsd: 0, costDetails: { totalUsd: 0 }, costProvenance: "measured" };
  }
  if (ctx.pricing !== undefined && core.tokensIn !== null && core.tokensOut !== null && core.cacheReadTokens !== null && core.cacheWriteTokens !== null) {
    const uncachedTokens = core.tokensIn - core.cacheReadTokens - core.cacheWriteTokens;
    // The whole request is charged at the tier its prompt fell in; the prompt counts every input token, cache reads
    // and writes included.
    const rates = ratesFor(ctx.pricing, core.tokensIn);
    // Only compatible non-overlapping counters establish this estimate. Overlapping provider
    // creation/read counts or an absent applicable rate cannot establish a complete price.
    if (
      uncachedTokens < 0 ||
      (core.cacheReadTokens > 0 && rates.cacheReadPerMTok === undefined) ||
      (core.cacheWriteTokens > 0 && rates.cacheWritePerMTok === undefined)
    ) {
      return { costUsd: null, costDetails: null, costProvenance: "unrecorded" };
    }
    const promptUsd =
      (uncachedTokens * rates.inputPerMTok + core.cacheReadTokens * (rates.cacheReadPerMTok ?? 0) + core.cacheWriteTokens * (rates.cacheWritePerMTok ?? 0)) /
      TOKENS_PER_MTOK;
    const completionUsd = (core.tokensOut / TOKENS_PER_MTOK) * rates.outputPerMTok;
    // A declared or listed price can be large enough to overflow; an infinite cost is no estimate.
    if (!Number.isFinite(promptUsd + completionUsd)) {
      return { costUsd: null, costDetails: null, costProvenance: "unrecorded" };
    }
    return {
      costUsd: promptUsd + completionUsd,
      costDetails: { totalUsd: promptUsd + completionUsd, promptUsd, completionUsd, pricing: ctx.pricing },
      costProvenance: "estimated",
    };
  }
  return { costUsd: null, costDetails: null, costProvenance: "unrecorded" };
}

function warningEvents(warnings: readonly ResolvedWarning[], at: number): ChatEvent[] {
  return warnings.map((warning) => ({ kind: "warning", at, ...warning }));
}

export function toChatResult(drain: StreamDrain, ctx: ResultContext): ChatResult {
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
  // is the one thing a per-provider record may not do. `measuredCostOf` keeps its own unconditional read of that
  // key: a COST is the same number whoever routed it.
  const vendorBag = drain.providerMetadata?.[ctx.providerMetadataKey];
  const providerMetadata = variantProviderMetadataOf(ctx.providerId, vendorBag);
  return {
    reply: drain.reply,
    ...(drain.textSignatures.length === 0 ? {} : { textSignatures: drain.textSignatures }),
    // The cited sources, absent when the turn cited none — the `textSignatures`/`reasoningParts` discipline:
    // an unreported fact stays absent, never an empty array.
    ...(drain.sources.length === 0 ? {} : { sources: drain.sources }),
    ...(toolCalls !== undefined ? { toolCalls } : {}),
    reasoning: drain.reasoning,
    ...(drain.reasoningParts.length > 0 ? { reasoningParts: drain.reasoningParts } : {}),
    // A REAL redacted block, never inferred from a shape: `no text but some reasoning tokens` is also an
    // adaptive model answering with its display off (MEASURED 2026-09-19 — direct opus-5, adaptive, no
    // `display`: 0 reasoning chars, 20 reasoning tokens, a signature present and nothing redacted).
    reasoningRedacted: drain.reasoningParts.some((part) => part.meta?.anthropic?.redactedData !== undefined),
    stopReason: raw,
    terminalReason: null,
    // Surfaced calls ARE the finish signal on every wire (a tool-calling turn may terminate `stop`).
    finishReason: toolCalls !== undefined ? "tool" : normalizeFinishReason(drain.finish.unified),
    ttftMs: ctx.firstDeltaAt !== undefined ? ctx.firstDeltaAt - ctx.startedAt : null,
    durationApiMs: ctx.now - ctx.startedAt,
    apiErrorStatus: null,
    numTurns: 1,
    generationId: ctx.generationId,
    appliedEffort: ctx.appliedEffort,
    usage: { ...core, ...costOf(core, ctx), ...(ctx.responseCache === undefined ? {} : { responseCache: ctx.responseCache }) },
    ...(providerMetadata !== undefined ? { providerMetadata } : {}),
    systemFingerprint: systemFingerprintOf(vendorBag),
    ...(drain.images.length > 0 ? { images: drain.images } : {}),
    events: warningEvents(ctx.warnings, ctx.now),
    rateLimit: ctx.rateLimit,
  };
}

export type { MeasuredCost, ResultContext } from "#src/contract/v4.ts";
