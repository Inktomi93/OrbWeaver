import type { TokenProvenance } from "@orb/contracts/chat";
import type { ProviderId } from "@orb/contracts/inference";
import type { characterStats, dailyStats, modelStats, ownerStats } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import type { BatchHandle, DatabaseHandle } from "@orb/db/wiring";
import type { CharacterId, IdSource, ModelId, UserId } from "@orb/kit/ids";
import type { MessageRole } from "@orb/kit/message-role";
import type { Clock } from "@orb/kit/time";
import type { SQL } from "drizzle-orm";
import type { BumpStatsCanonVersion } from "#src/ports/spend.ts";
import type {
  GuardStatsCanon,
  MoveRetiredSpend,
  OwnerRollupRows as OwnerRollupRowSets,
  ReplaceOwnerRollups,
  ReplaceOwnerTimeline,
  SettleRollupExtrema,
  ShiftCharacterCount,
  ShiftStatsRollups,
} from "#src/ports/stats.needs.ts";

export interface TokenSampleAccum {
  tokensInMeasuredSamples: number;
  tokensInEstimatedSamples: number;
  tokensOutMeasuredSamples: number;
  tokensOutEstimatedSamples: number;
}

export interface CharAccum extends TokenSampleAccum {
  userTurns: number;
  assistantTurns: number;
  systemTurns: number;
  swipes: number;
  userWords: number;
  assistantWords: number;
  swipeWords: number;
  tokensIn: number;
  tokensOut: number;
  genTimeMs: number;
  genSamples: number;
  reasoningGenerations: number;
  reasoningMs: number;
  costUsd: number;
  costSamples: number;
  notionalCostSamples: number;
  estimatedCostUsd: number;
  activeIdxSum: number;
  variantMessages: number;
  contentChars: number;
  lastMsgAt: number;
}
export interface ModelAccum extends TokenSampleAccum {
  generations: number;
  tokensIn: number;
  tokensOut: number;
  genTimeMs: number;
  genSamples: number;
  reasoningGenerations: number;
  reasoningMs: number;
  costUsd: number;
  costSamples: number;
  notionalCostSamples: number;
  estimatedCostUsd: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}
export interface BucketAccum extends TokenSampleAccum {
  userTurns: number;
  assistantTurns: number;
  systemTurns: number;
  swipes: number;
  userWords: number;
  assistantWords: number;
  tokensIn: number;
  tokensOut: number;
  genTimeMs: number;
  costUsd: number;
  costSamples: number;
  notionalCostSamples: number;
  estimatedCostUsd: number;
  approx: boolean;
}
export interface OwnerAccum extends TokenSampleAccum {
  userTurns: number;
  assistantTurns: number;
  systemTurns: number;
  swipes: number;
  userWords: number;
  assistantWords: number;
  swipeWords: number;
  tokensIn: number;
  tokensOut: number;
  genTimeMs: number;
  genSamples: number;
  reasoningGenerations: number;
  reasoningMs: number;
  costUsd: number;
  costSamples: number;
  notionalCostSamples: number;
  estimatedCostUsd: number;
  activeIdxSum: number;
  variantMessages: number;
  contentChars: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  maxContextTokens: number | null;
  firstChatAt: number | null;
  lastActivityAt: number;
}
export interface ModelEntry {
  model: ModelId;
  provider: ProviderId | null;
  acc: ModelAccum;
}
/** The per-owner accumulator bundle threaded through the fold/scan helpers (one param, not four). */
export interface Accums {
  owner: OwnerAccum;
  charMap: Map<string, CharAccum>;
  bucketMap: Map<number, BucketAccum>;
  modelMap: Map<string, ModelEntry>;
}

export interface GenRow {
  ti: number | null;
  tout: number | null;
  tokenProvenance: TokenProvenance;
  gs: number | null;
  gf: number | null;
  reasoning: string | null;
  reasoningDur: number | null;
}

export interface ReconcileOpts {
  readonly idSource: IdSource;
  /** Scope to one owner; omit to rebuild every owner that owns a character. */
  ownerId?: UserId;
  /** INJECTED clock (epoch-ms) — the determinism seam (Spine-Testing §3). Stamped as every row's computedAt. */
  now: Clock;
  /** Cooperative abort between owners. */
  signal: AbortSignal;
  /** The spend statements every replace is built from. */
  readonly writes: StatsRollupWrites;
}

export interface CanonMessage {
  mid: string;
  cid: string | null;
  role: MessageRole;
  createdAt: number;
  chatCreatedAt: number;
  content: string | null;
  ti: number | null;
  tout: number | null;
  tokenProvenance: TokenProvenance;
  gs: number | null;
  gf: number | null;
  model: string | null;
  provider: string | null;
  reasoning: string | null;
  reasoningDur: number | null;
  cost: number | null;
  /** `null` when the slot has no selected variant row (the LEFT JOIN). */
  costProvenance: TokenProvenance | null;
  cacheR: number | null;
  cacheW: number | null;
  ctx: number | null;
  selectedIdx: number | null;
  variantCount: number;
  usageLegs: string | null;
  metadata: string | null;
}

export interface SwipeRow {
  svid: string;
  cid: string | null;
  msgCreatedAt: number;
  content: string | null;
  ti: number | null;
  tout: number | null;
  tokenProvenance: TokenProvenance;
  gs: number | null;
  gf: number | null;
  model: string | null;
  provider: string | null;
  reasoning: string | null;
  reasoningDur: number | null;
  usageLegs: string | null;
}

/** Spend lands on owner and timeline, plus model when its identity is recorded. */
export interface SpendGrains {
  owner: OwnerAccum;
  bucket: BucketAccum;
  model: ModelAccum | null;
}

export interface CharChatMeta {
  chats: number;
  forkedChats: number;
  firstChatAt: number | null;
}
export interface ChatMeta {
  chatByChar: Map<string, CharChatMeta>;
  chatsCreatedByBucket: Map<number, number>;
  library: { characters: number; chats: number; forkedChats: number };
}

export interface OwnerRollupScope {
  readonly idSource: IdSource;
  readonly ownerId: UserId;
  readonly ownedCharacterIds: readonly CharacterId[];
}

export type OwnerRollupRows = OwnerRollupRowSets<
  typeof ownerStats.$inferInsert,
  typeof characterStats.$inferInsert,
  typeof dailyStats.$inferInsert,
  typeof modelStats.$inferInsert
>;

// The spend statements the stats aggregator places in its batches (D337), declared here as the port spend fills at
// compose. The column unions are the ones stats moves, so a column spend's tables lack fails to compose.

/** The additive (numeric) fields of an accumulator, which name the rollup columns of the same name. */
export type Additive<T> = { [K in keyof T]-?: T[K] extends number ? K : never }[keyof T];

type RoomCounts = "chats" | "forkedChats";

/** The owner fields a retirement takes away; last activity is an extremum the settle re-derives. */
export type OwnerGrainColumn = Exclude<Additive<OwnerAccum>, "lastActivityAt">;
/** The character fields a retirement takes away; the last message is re-derived by the settle like the owner's. */
export type CharacterGrainColumn = Exclude<Additive<CharAccum>, "lastMsgAt">;

/** The owner columns a retirement or admission moves. */
export type StatsOwnerColumn = OwnerGrainColumn | RoomCounts;
/** The character columns a retirement moves. */
export type StatsCharacterColumn = CharacterGrainColumn | RoomCounts;

export interface StatsRollupWrites {
  readonly bumpStatsCanonVersion: BumpStatsCanonVersion<BatchHandle, DatabaseHandle>;
  readonly guardStatsCanon: GuardStatsCanon<BatchHandle, DatabaseHandle>;
  readonly replaceOwnerRollups: ReplaceOwnerRollups<BatchHandle, DatabaseHandle, OwnerRollupRows>;
  readonly replaceOwnerTimeline: ReplaceOwnerTimeline<BatchHandle, DatabaseHandle, typeof dailyStats.$inferInsert>;
  readonly shiftStatsRollups: ShiftStatsRollups<BatchHandle, DatabaseHandle, StatsOwnerColumn, StatsCharacterColumn>;
  readonly retireCanonSpend: MoveRetiredSpend<BatchHandle, DatabaseHandle>;
  readonly admitCanonSpend: MoveRetiredSpend<BatchHandle, DatabaseHandle>;
  readonly shiftCharacterCount: ShiftCharacterCount<BatchHandle, DatabaseHandle, SQL>;
  readonly settleRollupExtrema: SettleRollupExtrema<BatchHandle, DatabaseHandle, SQL>;
}

type Bound<Op> = Op extends (batch: BatchHandle, db: DatabaseHandle, args: infer Args) => void ? (args: Args) => void : never;

/** The spend statements bound to one batch and its connection. */
export type BoundStatsWrites = { readonly [K in keyof StatsRollupWrites]: Bound<StatsRollupWrites[K]> };

/** The bound spend statements for one batch under construction. */
export type WriterFor = (batch: BatchStmt[]) => BoundStatsWrites;
