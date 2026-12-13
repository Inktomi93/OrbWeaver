// What a canon retirement does with each additive column of each rollup grain: it takes away the "retire" columns and
// keeps the "keep" ones. The columns that decide a timeline or model row is empty are spend's rosters in
// `@orb/contracts/stats`; a grain column outside them fails the shift's types.

import type { Additive, BucketAccum, CharacterGrainColumn, ModelAccum, OwnerGrainColumn } from "../contract/rebuild-from-canon.ts";

// Spend the retirement keeps on the live rollups, because the ledger rows carry it; every other additive column leaves.
export type Disposition = "retire" | "keep";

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

export const BUCKET_GRAIN: Readonly<Record<Additive<BucketAccum>, Disposition>> = {
  userTurns: "retire",
  assistantTurns: "retire",
  systemTurns: "retire",
  swipes: "retire",
  userWords: "retire",
  assistantWords: "retire",
  tokensIn: "retire",
  tokensOut: "retire",
  tokensInMeasuredSamples: "retire",
  tokensInEstimatedSamples: "retire",
  tokensOutMeasuredSamples: "retire",
  tokensOutEstimatedSamples: "retire",
  genTimeMs: "retire",
  costUsd: "keep",
  costSamples: "keep",
  notionalCostSamples: "keep",
  estimatedCostUsd: "keep",
};

export const MODEL_GRAIN: Readonly<Record<Additive<ModelAccum>, Disposition>> = {
  generations: "retire",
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
  cacheReadTokens: "retire",
  cacheWriteTokens: "retire",
};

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
