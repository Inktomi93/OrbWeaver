// What a canon retirement does with each additive column of each rollup grain: it takes away the "retire" columns and
// keeps the "keep" ones. The timeline and model grains are spend's rosters in `@orb/contracts/stats`, the ones its
// settle reads emptiness by, so a fold field missing from a roster fails these types.

import type { RollupDisposition } from "@orb/contracts/stats";
import { DAILY_STATS_GRAIN, MODEL_STATS_GRAIN } from "@orb/contracts/stats";
import type { Additive, BucketAccum, CharacterGrainColumn, ModelAccum, OwnerGrainColumn } from "../contract/rebuild-from-canon.ts";

export type Disposition = RollupDisposition;

export const OWNER_GRAIN: Readonly<Record<OwnerGrainColumn, Disposition>> = {
  userTurns: "retire",
  assistantTurns: "retire",
  systemTurns: "retire",
  swipes: "retire",
  userWords: "retire",
  assistantWords: "retire",
  swipeWords: "retire",
  tokensIn: "retire",
  tokensOut: "retire",
  tokensInMeasuredSamples: "retire",
  tokensInEstimatedSamples: "retire",
  tokensOutMeasuredSamples: "retire",
  tokensOutEstimatedSamples: "retire",
  genTimeMs: "retire",
  genSamples: "retire",
  reasoningGenerations: "retire",
  reasoningMs: "retire",
  costUsd: "keep",
  costSamples: "keep",
  notionalCostSamples: "keep",
  estimatedCostUsd: "keep",
  activeIdxSum: "retire",
  variantMessages: "retire",
  contentChars: "retire",
  cacheReadTokens: "retire",
  cacheWriteTokens: "retire",
};

export const BUCKET_GRAIN: Readonly<Record<Additive<BucketAccum>, Disposition>> = DAILY_STATS_GRAIN;

export const MODEL_GRAIN: Readonly<Record<Additive<ModelAccum>, Disposition>> = MODEL_STATS_GRAIN;

export const CHARACTER_GRAIN: Readonly<Record<CharacterGrainColumn, Disposition>> = {
  userTurns: "retire",
  assistantTurns: "retire",
  systemTurns: "retire",
  swipes: "retire",
  userWords: "retire",
  assistantWords: "retire",
  swipeWords: "retire",
  tokensIn: "retire",
  tokensOut: "retire",
  tokensInMeasuredSamples: "retire",
  tokensInEstimatedSamples: "retire",
  tokensOutMeasuredSamples: "retire",
  tokensOutEstimatedSamples: "retire",
  genTimeMs: "retire",
  genSamples: "retire",
  reasoningGenerations: "retire",
  reasoningMs: "retire",
  costUsd: "retire",
  costSamples: "retire",
  notionalCostSamples: "retire",
  estimatedCostUsd: "retire",
  activeIdxSum: "retire",
  variantMessages: "retire",
  contentChars: "retire",
};
