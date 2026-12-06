// domain/stats/substrate/rates — pure read-layer rate math (zero I/O). Rollup columns stay additively
// mergeable; the ratios a dashboard wants are not additive, so they're derived here on read, never stored.
//
// PROVENANCE IS PART OF THE MATH. The rollup columns are
// NOT NULL integers that start at 0, so "never recorded" and "measured zero" arrive here as the same
// byte. A rate or a total that cannot tell those apart PRINTS A FALSEHOOD — the measured case was
// `Cache hits 100%` on a corpus whose true cache share was 1.9%, and `0 tok` / `$0.00` on ST-imported
// and agent-sdk turns that never carried accounting at all. The `*OrNull` helpers below are therefore
// the ONE place the distinction is decided; `null` means UNRECORDED and every read surface renders it
// as an em dash, exactly as the latency percentiles already do (they were nullable from the start —
// this extends that precedent to counts, costs and rates).

import type { TokenProvenance } from "@orb/contracts/chat";
import type { ExtraStats } from "@orb/contracts/stats";

// 0 when the denominator is non-positive (avoids NaN/Infinity from an empty rollup).
function div(a: number, b: number): number {
  return b > 0 ? a / b : 0;
}

export function reasoningRate(reasoningGenerations: number, gens: number): number {
  return div(reasoningGenerations, gens);
}

const MS_PER_SEC = 1000;

export function throughputTps(tokensOut: number, genTimeMs: number): number {
  return div(tokensOut, genTimeMs / MS_PER_SEC);
}

/** The share of INPUT tokens that were served from the provider's prompt cache — `null` when this rollup
 *  carries no cache accounting at all.
 *
 *  The denominator is `tokensIn` and not `cacheRead + cacheWrite`: only Anthropic reports cache-WRITE
 *  tokens, so the old ratio collapsed to exactly 1.0 for every other backend (a positive read with a zero write) and to
 *  exactly 0.0 for a backend that reports neither — a CONSTANT wearing a percentage's clothes. Against
 *  `tokensIn` the figure answers the question the label asks ("how much of what I sent was cached?") for
 *  every backend identically. `null` when the row has neither cache column populated (nothing to report)
 *  or no input tokens recorded (no denominator) — `character_stats` has no cache columns at all, so every
 *  per-character read lands here. */
function cacheHitRate(cacheReadTokens: number, cacheWriteTokens: number, tokensIn: number): number | null {
  if (cacheReadTokens + cacheWriteTokens <= 0 || tokensIn <= 0) {
    return null;
  }
  return div(cacheReadTokens, tokensIn);
}

/** Aggregate provenance is reversible from the two sample counters: estimates dominate a mixed total,
 *  measured wins only when no estimate exists, and no samples remains honestly unrecorded. */
export function aggregateTokenProvenance(measuredSamples: number, estimatedSamples: number): TokenProvenance {
  if (estimatedSamples > 0) {
    return "estimated";
  }
  return measuredSamples > 0 ? "measured" : "unrecorded";
}

export function recordedTokens(tokens: number, measuredSamples: number, estimatedSamples: number): number | null {
  return aggregateTokenProvenance(measuredSamples, estimatedSamples) === "unrecorded" ? null : tokens;
}

/** Partial compatible priced subtotal: missing prices are omitted, not zero. Absent or unsettled samples
 * and incompatible priced mixtures remain unavailable; an explicit zero sample stays known. */
export function recordedCost(costUsd: number, costSamples: number, notionalCostSamples: number): number | null {
  if (costSamples <= 0 || notionalCostSamples < 0 || notionalCostSamples > costSamples) {
    return null;
  }
  return notionalCostSamples > 0 && notionalCostSamples < costSamples ? null : costUsd;
}

/** The estimated share of a recorded cost: unavailable when the cost is, so a share never outlives its total, and when the
 *  row predates the share (NULL), so a total with no record of its origin is never read as measured. */
export function recordedEstimatedCost(cost: number | null, estimatedCostUsd: number | null): number | null {
  return cost === null ? null : estimatedCostUsd;
}

/** Shared by owner + character views (character_stats has no cache/context columns — caller passes 0/null). */
export function deriveExtra(r: {
  reasoningMs: number;
  costUsd: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  forkedChats: number;
  variantMessages: number;
  tokensIn: number;
  tokensOut: number;
  costSamples: number;
  notionalCostSamples: number;
  estimatedCostUsd: number | null;
  totalGenTimeMs: number;
  activeIdxSum: number;
  assistantTurns: number;
}): ExtraStats {
  const costUsd = recordedCost(r.costUsd, r.costSamples, r.notionalCostSamples);
  return {
    reasoningMs: r.reasoningMs,
    costUsd,
    estimatedCostUsd: recordedEstimatedCost(costUsd, r.estimatedCostUsd),
    forkedChats: r.forkedChats,
    variantMessages: r.variantMessages,
    throughputTps: throughputTps(r.tokensOut, r.totalGenTimeMs),
    avgSwipeDepth: div(r.activeIdxSum, r.variantMessages),
    swipeRate: div(r.variantMessages, r.assistantTurns),
    cacheHitRate: cacheHitRate(r.cacheReadTokens, r.cacheWriteTokens, r.tokensIn),
  };
}
