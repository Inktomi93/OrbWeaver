// `@orb/contracts/stats` — the chat↔stats economics WIRE: `StatsDelta` (the per-canon-write increment
// payload chat produces every turn) + `ApplyStatsDelta` (the injected-op signature stats' write
// substrate fulfils). Lives here (not `domain/stats`) because a feature home would force an illegal
// chat→stats sideways import; the apply IMPL lives in `packages/server/src/domain/spend/persistence/apply-delta.ts`.

import { DomainUnavailableError } from "@orb/kit/errors";
import type { CharacterHandle, CharacterId, EmbeddingCallId, ModelId, PersonaId, UserId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { MODEL_PROVIDER_UNKNOWN, statsBucketStart } from "@orb/kit/stats-tally";
import { z } from "zod";
import type { GenerationUsageLeg, ProviderId, TokenDetails, Wire } from "#inference";
import { isNotionalLeg, modelIdSchema, providerIdSchema, tokenDetailsSchema, wireSchema } from "#inference";
import { storedCharacterHandleSchema } from "../character/index.ts";
import type { TokenProvenance } from "../chat/token-provenance.ts";
import { tokenProvenanceSchema } from "../chat/token-provenance.ts";
import type { EmbeddingCallTask, EmbeddingInvocationOutcome } from "../embeddings/accounting.ts";
import { EMBEDDING_CALL_TASKS, EMBEDDING_INVOCATION_OUTCOMES } from "../embeddings/accounting.ts";
import type { Modality } from "../inference/modalities.ts";
import { modalitySchema } from "../inference/modalities.ts";
import { pageDirectionShape } from "../rpc/index.ts";

/** The page CEILING for the stats top-N reads (`leaderboard`, `byModel`), enforced at the transport trust
 *  boundary (the `CHARACTER_LIST_MAX_LIMIT` precedent). The same 200 the persistence `rollups.ts` DoS clamp
 *  references (homed HERE so the wire ceiling and the clamp never drift). An over-bound ask is a BAD_REQUEST. */
export const STATS_LIST_MAX_LIMIT = 200;

// The per-canon-write increment payload, applied in the same `db.batch()` as the canon write. Three
//  decoupled slices: SCALAR (monotonic per-character/per-owner totals), DAILY (`dailyTokensIn`/`Out`,
//  decoupled so a swipe can bump `day.swipes` without touching `day.tokens`), MODEL (`modelGenerations`/…,
//  decoupled so a swipe on a different model never double-counts scalar). No `.default()`: an omitted
//  increment stays absent (the delta is a sparse patch). Its token fields are signed increments (a replaced or
//  withdrawn row subtracts), absent where nothing moved, so they are not `tokenUsageSchema`'s nullable call counts.
const statsDeltaSchema = z.strictObject({
  ownerId: brandedId("UserId"),
  // null for system / no-character writes → `character_stats` is skipped for this delta.
  characterId: typeIdSchema(ID_PREFIX.character).nullable(),
  // The epoch-ms start of the message's UTC quarter-hour (the `daily_stats` key — produced by
  // `@orb/kit/stats-tally.statsBucketStart`).
  bucketStart: z.int(),
  // null → `model_stats` is skipped; `provider` coalesces to '(unknown)' at the model-key seam, not here.
  model: modelIdSchema.nullable(),
  provider: z.union([providerIdSchema, z.literal(MODEL_PROVIDER_UNKNOWN)]).nullable(),

  userTurns: z.number().optional(),
  assistantTurns: z.number().optional(),
  systemTurns: z.number().optional(),
  swipes: z.number().optional(),
  userWords: z.number().optional(),
  assistantWords: z.number().optional(),
  swipeWords: z.number().optional(),
  tokensIn: z.number().optional(),
  tokensOut: z.number().optional(),
  tokensInMeasuredSamples: z.number().optional(),
  tokensInEstimatedSamples: z.number().optional(),
  tokensOutMeasuredSamples: z.number().optional(),
  tokensOutEstimatedSamples: z.number().optional(),
  costUsd: z.number().optional(),
  costSamples: z.number().optional(),
  notionalCostSamples: z.number().optional(),
  // The part of `costUsd` a route's price estimated because the provider reported no cost.
  estimatedCostUsd: z.number().optional(),
  genTimeMs: z.number().optional(),
  genSamples: z.number().optional(),
  reasoningGenerations: z.number().optional(),
  reasoningMs: z.number().optional(),
  activeIdxSum: z.number().optional(),
  variantMessages: z.number().optional(),
  forkedChats: z.number().optional(),
  contentChars: z.number().optional(),
  cacheReadTokens: z.number().optional(),
  cacheWriteTokens: z.number().optional(),
  // per-OWNER chat count (chat created / forked). The per-CHARACTER half is `characterChats` below.
  chats: z.number().optional(),
  // The per-CHARACTER room census: +1 for each SEAT this write creates. A separate column from `chats`/
  // `forkedChats` because those two feed `owner_stats` AND `character_stats` from one field, so a
  // multi-seat room could not credit its second seat without double-counting the owner's library. The
  // rebuild defines this column as `COUNT(DISTINCT cp.chat_id)` per character seat
  // (`rebuild-from-canon.ts::loadChatMeta`), so a room with N character seats emits ONE `chats` and N
  // `characterChats`. Same grain split as `daily*`/`model*`.
  characterChats: z.number().optional(),
  characterForkedChats: z.number().optional(),
  // per-bucket chats-created (the `daily_stats` column; bucketed on `bucketStart`).
  chatsCreated: z.number().optional(),

  dailyTokensIn: z.number().optional(),
  dailyTokensOut: z.number().optional(),
  dailyTokensInMeasuredSamples: z.number().optional(),
  dailyTokensInEstimatedSamples: z.number().optional(),
  dailyTokensOutMeasuredSamples: z.number().optional(),
  dailyTokensOutEstimatedSamples: z.number().optional(),

  modelGenerations: z.number().optional(),
  modelTokensIn: z.number().optional(),
  modelTokensOut: z.number().optional(),
  modelTokensInMeasuredSamples: z.number().optional(),
  modelTokensInEstimatedSamples: z.number().optional(),
  modelTokensOutMeasuredSamples: z.number().optional(),
  modelTokensOutEstimatedSamples: z.number().optional(),
  modelGenTimeMs: z.number().optional(),
  modelGenSamples: z.number().optional(),
  modelReasoningGenerations: z.number().optional(),
  modelReasoningMs: z.number().optional(),
  modelCostUsd: z.number().optional(),
  modelCostSamples: z.number().optional(),
  modelNotionalCostSamples: z.number().optional(),
  modelEstimatedCostUsd: z.number().optional(),
  modelCacheReadTokens: z.number().optional(),
  modelCacheWriteTokens: z.number().optional(),

  // Bump `owner_stats.characters` by 1 — set ONLY when this write is the FIRST started room for a character. The
  // rebuild counts the same set: the owner's characters with a seat in a started room, past seats included.
  newCharacter: z.boolean().optional(),
  firstAt: z.number().nullable().optional(), // candidate for firstChatAt (MIN)
  lastAt: z.number().nullable().optional(), // candidate for lastActivityAt (MAX)
  maxContextTokens: z.number().nullable().optional(), // candidate for owner_stats.maxContextTokens (MAX)
  now: z.number(), // epoch-ms stamped as computedAt (MAX) so freshness() sees the latest write
});

/** The chat↔stats wire payload — chat PRODUCES it, the stats write substrate CONSUMES it. */
export type StatsDelta = z.infer<typeof statsDeltaSchema>;

/** The increments a SPEND delta may carry: money spent outside the message canon (an image generation, a
 *  compaction pass). The stats rebuild folds exactly these keys, so a key added here without a fold arm
 *  fails `tsc` there rather than drifting the rebuild from the live write. */
export const SPEND_DELTA_FIELDS = [
  "costUsd",
  "costSamples",
  "notionalCostSamples",
  "estimatedCostUsd",
  "modelGenerations",
  "modelGenSamples",
  "modelGenTimeMs",
  "modelCostUsd",
  "lastAt",
  "tokensIn",
  "tokensInMeasuredSamples",
  "tokensInEstimatedSamples",
  "dailyTokensIn",
  "dailyTokensInMeasuredSamples",
  "dailyTokensInEstimatedSamples",
  "modelTokensIn",
  "modelTokensInMeasuredSamples",
  "modelTokensInEstimatedSamples",
  "modelCostSamples",
  "modelNotionalCostSamples",
  "modelEstimatedCostUsd",
  "tokensOut",
  "tokensOutMeasuredSamples",
  "tokensOutEstimatedSamples",
  "dailyTokensOut",
  "dailyTokensOutMeasuredSamples",
  "dailyTokensOutEstimatedSamples",
  "modelTokensOut",
  "modelTokensOutMeasuredSamples",
  "modelTokensOutEstimatedSamples",
  "cacheReadTokens",
  "cacheWriteTokens",
  "modelCacheReadTokens",
  "modelCacheWriteTokens",
] as const;
export type SpendDeltaField = (typeof SPEND_DELTA_FIELDS)[number];

/** A {@link StatsDelta} narrowed to owner, timeline and model grain spend: never a character, never a turn.
 *  @remarks Built only by the spend builders below, which the live writers AND the stats rebuild both call
 *  over the same recorded fields — one builder, so the two writers cannot disagree on what a spend is. */
export type SpendDelta = Pick<StatsDelta, "ownerId" | "bucketStart" | "model" | "now" | SpendDeltaField> & {
  readonly characterId: null;
  readonly provider: ProviderId | null;
};

/** The delta keys one priced sample's estimated share fills; empty when the provider reported the cost. */
function estimatedCostSlice(costUsd: number, estimated: boolean, model: boolean): Pick<SpendDelta, "estimatedCostUsd" | "modelEstimatedCostUsd"> {
  if (!estimated) {
    return {};
  }
  return { estimatedCostUsd: costUsd, ...(model ? { modelEstimatedCostUsd: costUsd } : {}) };
}

/** One image generation's spend: `count` pictures from one priced provider call, on one model bucket. The call
 *  is one timed sample, however many pictures it returned.
 *  @param costUsd - the call's reported cost; null when the provider reports none (generations still count).
 *  @param costProvenance - the cost's stored provenance: a generation never produces an estimated one, but a row an earlier
 *  restore stored as one counts its cost as estimated, as the stored row says.
 *  @param genTimeMs - the call's measured wall time; null when the record carries none. */
export function imageGenerationSpendDelta(args: {
  readonly ownerId: UserId;
  readonly model: ModelId;
  readonly provider: ProviderId | null;
  readonly costUsd: number | null;
  readonly costProvenance: TokenProvenance | null;
  readonly count: number;
  readonly genTimeMs: number | null;
  readonly now: number;
}): SpendDelta {
  return {
    ownerId: args.ownerId,
    characterId: null,
    bucketStart: statsBucketStart(args.now),
    model: args.model,
    provider: args.provider,
    modelGenerations: args.count,
    now: args.now,
    ...(args.genTimeMs !== null ? { modelGenTimeMs: args.genTimeMs, modelGenSamples: 1 } : {}),
    ...(args.costUsd !== null
      ? {
          costUsd: args.costUsd,
          costSamples: 1,
          modelCostUsd: args.costUsd,
          modelCostSamples: 1,
          ...estimatedCostSlice(args.costUsd, args.costProvenance === "estimated", true),
        }
      : {}),
  };
}

/** What a `spend_ledger` row records: priced model spend that leaves no canon row of its own. A consumer that
 *  handles each kind maps over this tuple, so a new kind fails `tsc` where it is missing. */
export const SPEND_LEDGER_KINDS = ["compaction", "image-extraction", "image-caption", "retired-canon", "buddy", "document-parse"] as const;
export type SpendLedgerKind = (typeof SPEND_LEDGER_KINDS)[number];

/** The kind a canon retirement writes. Its spend is already on the live rollups, so it never rides a live delta. */
export const RETIRED_CANON_KIND = "retired-canon" satisfies SpendLedgerKind;

/** One ledger entry as its writer states it. `now` is the spend's clock, stamped on the row and the delta alike. */
export interface LedgerSpend {
  readonly kind: Exclude<SpendLedgerKind, typeof RETIRED_CANON_KIND>;
  readonly ownerId: UserId;
  readonly costUsd: number;
  /** The provider reported no cost, so the route's price produced `costUsd`. */
  readonly estimated: boolean;
  readonly now: number;
}

/** One paid sample of canon that left its owner's stats scope, as the retirement records it and the rebuild folds it. */
export interface RetiredSpend {
  readonly ownerId: UserId;
  readonly costUsd: number;
  readonly model: ModelId | null;
  readonly provider: ProviderId | null;
  readonly notional: boolean;
  readonly estimated: boolean;
  readonly now: number;
}

/** The spend ledger as one owner's portable file: every entry, without its box-local id or owner. An entry without
 *  a model, provider, notional or estimated flag reads as none. */
export const portableSpendLedgerSchema = z.strictObject({
  entries: z.array(
    z.strictObject({
      kind: z.enum(SPEND_LEDGER_KINDS),
      costUsd: z.number().nonnegative(),
      createdAt: z.int().nonnegative(),
      model: modelIdSchema.nullable().optional(),
      provider: providerIdSchema.nullable().optional(),
      notional: z.boolean().optional(),
      estimated: z.boolean().optional(),
    }),
  ),
});
export type PortableSpendLedger = z.infer<typeof portableSpendLedgerSchema>;

/** The injected op that records ledger spend: the `spend_ledger` row and its stats delta, pushed into the caller's
 *  batch so the two commit together or neither does. Generic over `Batch`/`Db` like {@link ApplyStatsDelta}. */
export type RecordLedgerSpend<Batch, Db> = (batch: Batch, db: Db, spend: LedgerSpend) => void;

/** One priced ledger entry (a compaction pass, an image prompt's extraction or caption): the cost on the owner and
 *  timeline grains only (no character, no model rollup, no turn counters), so a quiet call's spend stays visible. */
export function ledgerSpendDelta(args: Pick<LedgerSpend, "ownerId" | "costUsd" | "estimated" | "now">): SpendDelta {
  return {
    ownerId: args.ownerId,
    characterId: null,
    bucketStart: statsBucketStart(args.now),
    model: null,
    provider: null,
    costUsd: args.costUsd,
    costSamples: 1,
    ...estimatedCostSlice(args.costUsd, args.estimated, false),
    lastAt: args.now,
    now: args.now,
  };
}

/** One retired paid sample: the cost on the owner, timeline and model grains it was paid on, never a character or a turn.
 *  @remarks The rebuild folds a `retired-canon` ledger row with this builder, and a retirement keeps exactly these
 *  fields on the live rollups while it subtracts the rest of the canon, so the two writers agree on the kept spend. */
export function retiredCanonSpendDelta(spend: RetiredSpend): SpendDelta {
  const notional = spend.notional ? 1 : 0;
  return {
    ownerId: spend.ownerId,
    characterId: null,
    bucketStart: statsBucketStart(spend.now),
    model: spend.model,
    provider: spend.model === null ? null : spend.provider,
    costUsd: spend.costUsd,
    costSamples: 1,
    ...(notional > 0 ? { notionalCostSamples: notional } : {}),
    ...estimatedCostSlice(spend.costUsd, spend.estimated, spend.model !== null),
    ...(spend.model === null ? {} : { modelCostUsd: spend.costUsd, modelCostSamples: 1, ...(notional > 0 ? { modelNotionalCostSamples: notional } : {}) }),
    lastAt: spend.now,
    now: spend.now,
  };
}

/** One observed physical embedding batch: input accounting, never chat turns or generation samples. */
export function embeddingSpendDelta(args: {
  readonly ownerId: UserId;
  readonly model: ModelId;
  readonly provider: ProviderId;
  readonly promptTokens: number | null;
  readonly costUsd: number | null;
  /** The provider reported no cost, so the route's price produced `costUsd`. */
  readonly estimated: boolean;
  readonly now: number;
}): SpendDelta {
  return {
    ownerId: args.ownerId,
    characterId: null,
    bucketStart: statsBucketStart(args.now),
    model: args.model,
    provider: args.provider,
    now: args.now,
    lastAt: args.now,
    ...(args.promptTokens === null
      ? {}
      : {
          tokensIn: args.promptTokens,
          tokensInMeasuredSamples: 1,
          dailyTokensIn: args.promptTokens,
          dailyTokensInMeasuredSamples: 1,
          modelTokensIn: args.promptTokens,
          modelTokensInMeasuredSamples: 1,
        }),
    ...(args.costUsd === null
      ? {}
      : { costUsd: args.costUsd, costSamples: 1, modelCostUsd: args.costUsd, modelCostSamples: 1, ...estimatedCostSlice(args.costUsd, args.estimated, true) }),
  };
}

/** Retained call facts carry economics, never an invented transcript turn or duration sample. A cut call's counts are
 *  the engine's estimate, so they count as estimated samples and never as a measured one. */
export function generationObservationSpendDelta(args: {
  readonly ownerId: UserId;
  readonly leg: GenerationUsageLeg;
  readonly sign?: number;
  readonly changedAt?: number;
}): SpendDelta {
  const { leg, sign = 1 } = args;
  const estimated = leg.tokenProvenance === "estimated";
  return {
    ownerId: args.ownerId,
    characterId: null,
    bucketStart: statsBucketStart(leg.observedAt),
    model: leg.model,
    provider: leg.provider,
    now: args.changedAt ?? leg.observedAt,
    ...(sign > 0 ? { lastAt: leg.observedAt } : {}),
    ...(leg.tokensIn === null
      ? {}
      : {
          tokensIn: sign * leg.tokensIn,
          dailyTokensIn: sign * leg.tokensIn,
          modelTokensIn: sign * leg.tokensIn,
          ...(estimated
            ? { tokensInEstimatedSamples: sign, dailyTokensInEstimatedSamples: sign, modelTokensInEstimatedSamples: sign }
            : { tokensInMeasuredSamples: sign, dailyTokensInMeasuredSamples: sign, modelTokensInMeasuredSamples: sign }),
        }),
    ...(leg.tokensOut === null
      ? {}
      : {
          tokensOut: sign * leg.tokensOut,
          dailyTokensOut: sign * leg.tokensOut,
          modelTokensOut: sign * leg.tokensOut,
          ...(estimated
            ? { tokensOutEstimatedSamples: sign, dailyTokensOutEstimatedSamples: sign, modelTokensOutEstimatedSamples: sign }
            : { tokensOutMeasuredSamples: sign, dailyTokensOutMeasuredSamples: sign, modelTokensOutMeasuredSamples: sign }),
        }),
    ...(leg.costUsd === null
      ? {}
      : {
          costUsd: sign * leg.costUsd,
          costSamples: sign,
          ...(isNotionalLeg(leg) ? { notionalCostSamples: sign, modelNotionalCostSamples: sign } : {}),
          modelCostUsd: sign * leg.costUsd,
          modelCostSamples: sign,
          ...estimatedCostSlice(sign * leg.costUsd, leg.costProvenance === "estimated", true),
        }),
    ...(leg.cacheReadTokens === null ? {} : { cacheReadTokens: sign * leg.cacheReadTokens, modelCacheReadTokens: sign * leg.cacheReadTokens }),
    ...(leg.cacheWriteTokens === null ? {} : { cacheWriteTokens: sign * leg.cacheWriteTokens, modelCacheWriteTokens: sign * leg.cacheWriteTokens }),
  };
}

/** Kept variant economics use the same observed facts without creating transcript or timing samples. */
export function variantUsageLegDelta(args: {
  readonly ownerId: UserId;
  readonly characterId: CharacterId | null;
  readonly leg: GenerationUsageLeg;
  readonly selected: boolean;
  readonly sign: 1 | -1;
  readonly now: number;
}): StatsDelta {
  const delta = generationObservationSpendDelta({ ownerId: args.ownerId, leg: args.leg, sign: args.sign, changedAt: args.now });
  if (args.selected) {
    return { ...delta, characterId: args.characterId };
  }
  const tokens: StatsDelta = { ...delta, characterId: args.characterId };
  tokens.costUsd = undefined;
  tokens.costSamples = undefined;
  tokens.notionalCostSamples = undefined;
  tokens.estimatedCostUsd = undefined;
  tokens.modelCostUsd = undefined;
  tokens.modelCostSamples = undefined;
  tokens.modelNotionalCostSamples = undefined;
  tokens.modelEstimatedCostUsd = undefined;
  tokens.cacheReadTokens = undefined;
  tokens.cacheWriteTokens = undefined;
  tokens.modelCacheReadTokens = undefined;
  tokens.modelCacheWriteTokens = undefined;
  tokens.dailyTokensIn = undefined;
  tokens.dailyTokensOut = undefined;
  tokens.dailyTokensInMeasuredSamples = undefined;
  tokens.dailyTokensOutMeasuredSamples = undefined;
  tokens.dailyTokensInEstimatedSamples = undefined;
  tokens.dailyTokensOutEstimatedSamples = undefined;
  return tokens;
}

/** The signature of the injected upsert op — chat receives this typed and calls it to enqueue the
 *  rollup-increment statements into the same canon-write batch, so chat never imports the stats
 *  schema-write at runtime. `@orb/contracts` may not import `@orb/db`/drizzle, so `Batch`/`Db` are
 *  generic, bound to concrete db types at the impl + injection sites. */
export type ApplyStatsDelta<Batch, Db> = (batch: Batch, db: Db, delta: StatsDelta) => void;

/** Append only the per-owner rebuild fence to an existing canon batch. Used when canon changes but no
 *  exact incremental rollup delta exists; the next reconcile must still detect the mutation. */
export type BumpStatsCanonVersion<Batch, Db> = (batch: Batch, db: Db, ownerId: UserId) => void;

/** How many times a delete prepares its retirement again after a live write moved the canon it read, before it
 *  refuses with retry later. */
export const CANON_RETIREMENT_ATTEMPTS = 3;

/** How many times a rebuild folds an owner again after a live write moved the canon it folded, before it refuses
 *  with retry later and leaves the live rollups as they are. */
export const STATS_REBUILD_ATTEMPTS = 5;

/** A rebuild that a live writer outran on every attempt: the live rollups stand, and a later rebuild settles them. A
 *  caller that rebuilds after its own durable write tells this refusal apart to defer the rebuild, never to fail the write. */
export class StatsRebuildStarvedError extends DomainUnavailableError {
  constructor() {
    super("the library kept changing while its stats were rebuilt; the live totals are unchanged, try again shortly");
  }
}

// The narrowed, already-aggregated economics results stats hands to a consumer (discovery's insights)
// through an injected op — the raw `message_variants` economics row is unspellable outside stats, so a
// consumer never re-sums a column itself.

/** Per-character economics rollup (selected assistant-variant totals, owner-scoped). Absent characters
 *  (no assistant generation) simply don't appear. */
export interface CharacterEconomics {
  readonly characterId: CharacterId;
  /** Output tokens summed over the selected variants — `null` when NOT ONE of them recorded a count.
   *  ABSENT ACCOUNTING IS NOT ZERO: an imported library carries thousands of
   *  real assistant turns whose `tokens_out` was never written, and coalescing that to 0 makes the corpus
   *  surface print "0 tokens returned" beside a four-digit exchange count — a contradiction the reader can
   *  only resolve as a bug. A genuine 0 (the provider reported it) still sums to 0 and stays distinguishable. */
  readonly tokensOut: number | null;
  readonly tokensOutProvenance: TokenProvenance;
}

/** Per-(character, model) economics rollup. `genTimeMs` is the sum of wall-clock durations over
 *  `genSamples` variants carrying both timestamps (so a consumer derives a mean without null-skew). */
export interface CharacterModelEconomics {
  readonly characterId: CharacterId;
  readonly model: string;
  readonly provider: string | null;
  readonly generations: number;
  readonly tokensOut: number | null;
  readonly tokensOutProvenance: TokenProvenance;
  readonly genTimeMs: number;
  readonly genSamples: number;
  readonly costUsd: number | null;
  /** The part of `costUsd` a route's price estimated; `null` exactly when `costUsd` is. */
  readonly estimatedCostUsd: number | null;
}

// ── The `reconcile-stats` workload's terminal result: authored by the OWNING domain. The same rebuild also
//    runs awaited, in-request, off the import post-settle. ──

/** What a full `reconcileStats` rebuild touched: owners swept, character rollups rewritten. */
export interface ReconcileStatsResult {
  readonly owners: number;
  readonly characters: number;
}

export interface ExtraStats {
  reasoningMs: number;
  /** Partial compatible priced subtotal; missing prices are omitted. Null when unavailable or incompatible. */
  costUsd: number | null;
  /** The part of `costUsd` a route's price estimated; `null` when `costUsd` is, and when `costUsd` is recorded but the rollup predates the share (its origin is unknown, not measured). */
  estimatedCostUsd: number | null;
  forkedChats: number;
  variantMessages: number;
  throughputTps: number;
  avgSwipeDepth: number;
  swipeRate: number;
  /** Share of INPUT tokens served from the prompt cache; `null` when the row carries no cache accounting. */
  cacheHitRate: number | null;
}

/** Missing economics stay null; known zero is not missing usage or pricing. Cost is a compatible priced subset. */
export interface OwnerStatsView extends ExtraStats {
  characters: number;
  chats: number;
  userTurns: number;
  assistantTurns: number;
  swipes: number;
  userWords: number;
  assistantWords: number;
  swipeWords: number;
  /** `null` when no generation behind this rollup recorded usage. */
  tokensIn: number | null;
  tokensOut: number | null;
  tokensInProvenance: TokenProvenance;
  tokensOutProvenance: TokenProvenance;
  totalGenTimeMs: number;
  avgGenMs: number | null;
  p50GenMs: number | null;
  p90GenMs: number | null;
  avgTtftMs: number | null;
  reasoningRate: number;
  firstChatAt: number | null;
  lastActivityAt: number | null;
}

export interface CharacterStatsView extends OwnerStatsView {
  name: string;
}

/** What tells a character row apart from its namesakes, as `character.list` gives it: the handle, and whether another of
 *  the owner's characters, played or not, carries the same name. */
export interface CharacterRowIdentity {
  handle: CharacterHandle;
  nameIsAmbiguous: boolean;
}

export interface LeaderboardRow extends CharacterRowIdentity {
  characterId: CharacterId;
  name: string;
  assistantTurns: number;
  tokensOut: number | null;
  tokensOutProvenance: TokenProvenance;
  totalGenTimeMs: number;
}

/** A bounded leaderboard page plus its ranked-population census. Rows are capped at 50 by default and 200
 *  maximum; rows.length is not a census. total counts owner characters with a rollup, not every library
 *  character: a never-played character has no rank.
 */
export interface LeaderboardPage {
  rows: LeaderboardRow[];
  total: number;
}

/** One `daily_stats` row: the owner's activity in one UTC quarter-hour (`@orb/kit/time.CALENDAR_BUCKET_MS`). The wire
 *  carries the bucket's start instant, never a calendar day: the viewer's days, weekdays and hours are
 *  derived from it at the display edge, in the viewer's zone. `messageDatesApprox` marks a bucket holding a message
 *  dated long after its chat began, which a migrated chat's clobbered dates produce. */
export interface ActivityBucket {
  bucketStart: number;
  chatsCreated: number;
  userTurns: number;
  assistantTurns: number;
  tokensIn: number | null;
  tokensInProvenance: TokenProvenance;
  tokensOut: number | null;
  tokensOutProvenance: TokenProvenance;
  /** `null` when the bucket recorded no cost, or mixes a subscription's notional cost with metered spend. */
  costUsd: number | null;
  /** The part of `costUsd` a route's price estimated; `null` when `costUsd` is, and when `costUsd` is recorded but the rollup predates the share (its origin is unknown, not measured). */
  estimatedCostUsd: number | null;
  messageDatesApprox: boolean;
}

export interface ModelStatRow {
  model: ModelId;
  provider: StatsDelta["provider"];
  generations: number;
  /** Distinct characters generated for; model_stats is character-less, so this is a separate GROUP BY. */
  charactersUsedWith: number;
  tokensIn: number | null;
  tokensInProvenance: TokenProvenance;
  tokensOut: number | null;
  tokensOutProvenance: TokenProvenance;
  totalGenTimeMs: number;
  avgTtftMs: number | null;
  p90TtftMs: number | null;
  throughputTps: number | null;
  costUsd: number | null;
  /** The part of `costUsd` a route's price estimated; `null` when `costUsd` is, and when `costUsd` is recorded but the rollup predates the share (its origin is unknown, not measured). */
  estimatedCostUsd: number | null;
}

/** One paid embedding or rerank call from the owner's `embedding_calls` history, with the connection's current label. */
export interface EmbeddingCallRow {
  readonly id: EmbeddingCallId;
  readonly task: EmbeddingCallTask;
  /** The model the owner asked for. */
  readonly model: string;
  /** The model the provider reports having served; `null` when it names none. */
  readonly servedModel: string | null;
  readonly provider: ProviderId;
  /** The backend the call ran over. */
  readonly wire: Wire;
  /** The connection's label now; `null` once the connection is deleted. */
  readonly connectionLabel: string | null;
  readonly inputCount: number;
  readonly inputModalities: readonly Modality[];
  readonly totalTokens: number | null;
  /** The provider's per-modality token split; `null` when it reports none. */
  readonly tokenDetails: TokenDetails | null;
  readonly costUsd: number | null;
  readonly costProvenance: TokenProvenance;
  /** `null` for a call recorded before outcomes were kept. */
  readonly outcome: EmbeddingInvocationOutcome | null;
  readonly at: number;
}

export type StatsFreshness = { readonly hasData: false; readonly computedAt: null } | { readonly hasData: true; readonly computedAt: number };

export interface PersonaUsageRow {
  personaId: PersonaId;
  name: string;
  chatCount: number;
  messageCount: number;
  tokensOut: number | null;
  tokensOutProvenance: TokenProvenance;
  lastUsedAt: number | null;
}

export interface WrappedSummary {
  firstChatAt: number | null;
  characters: number;
  chats: number;
  words: number;
  replies: number;
  swipes: number;
  genTimeMs: number;
  costUsd: number | null;
  /** The part of `costUsd` a route's price estimated; `null` when `costUsd` is, and when `costUsd` is recorded but the rollup predates the share (its origin is unknown, not measured). */
  estimatedCostUsd: number | null;
  avgSwipeDepth: number;
  swipeRate: number;
  forkedChats: number;
  topCharacter: { name: string; assistantTurns: number } | null;
}

/** One character's replies in one UTC quarter-hour (`@orb/kit/time.CALENDAR_BUCKET_MS`) — the momentum timeline. The
 *  wire carries the bucket's start instant, never a month: the viewer's months are folded on the client. */
export interface MomentumBucket extends CharacterRowIdentity {
  characterId: CharacterId;
  name: string;
  bucketStart: number;
  replies: number;
}

export interface LatencyStats {
  avgTtftMs: number | null;
  p50TtftMs: number | null;
  p90TtftMs: number | null;
  avgGenMs: number | null;
  p50GenMs: number | null;
  p90GenMs: number | null;
}

const extraStatsSchema = z.strictObject({
  reasoningMs: z.number(),
  costUsd: z.number().nullable(),
  estimatedCostUsd: z.number().nullable(),
  forkedChats: z.number(),
  variantMessages: z.number(),
  throughputTps: z.number(),
  avgSwipeDepth: z.number(),
  swipeRate: z.number(),
  cacheHitRate: z.number().nullable(),
}) satisfies z.ZodType<ExtraStats>;

export const ownerStatsViewSchema = extraStatsSchema.extend({
  characters: z.number(),
  chats: z.number(),
  userTurns: z.number(),
  assistantTurns: z.number(),
  swipes: z.number(),
  userWords: z.number(),
  assistantWords: z.number(),
  swipeWords: z.number(),
  tokensIn: z.number().nullable(),
  tokensOut: z.number().nullable(),
  tokensInProvenance: tokenProvenanceSchema,
  tokensOutProvenance: tokenProvenanceSchema,
  totalGenTimeMs: z.number(),
  avgGenMs: z.number().nullable(),
  p50GenMs: z.number().nullable(),
  p90GenMs: z.number().nullable(),
  avgTtftMs: z.number().nullable(),
  reasoningRate: z.number(),
  firstChatAt: z.number().nullable(),
  lastActivityAt: z.number().nullable(),
}) satisfies z.ZodType<OwnerStatsView>;

export const characterStatsViewSchema = ownerStatsViewSchema.extend({
  name: z.string(),
}) satisfies z.ZodType<CharacterStatsView>;

const leaderboardRowSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
  handle: storedCharacterHandleSchema,
  nameIsAmbiguous: z.boolean(),
  assistantTurns: z.number(),
  tokensOut: z.number().nullable(),
  tokensOutProvenance: tokenProvenanceSchema,
  totalGenTimeMs: z.number(),
}) satisfies z.ZodType<LeaderboardRow>;

export const leaderboardPageSchema = z.strictObject({
  rows: z.array(leaderboardRowSchema),
  total: z.number(),
}) satisfies z.ZodType<LeaderboardPage>;

export const activityBucketSchema = z.strictObject({
  bucketStart: z.int(),
  chatsCreated: z.number(),
  userTurns: z.number(),
  assistantTurns: z.number(),
  tokensIn: z.number().nullable(),
  tokensInProvenance: tokenProvenanceSchema,
  tokensOut: z.number().nullable(),
  tokensOutProvenance: tokenProvenanceSchema,
  costUsd: z.number().nullable(),
  estimatedCostUsd: z.number().nullable(),
  messageDatesApprox: z.boolean(),
}) satisfies z.ZodType<ActivityBucket>;

export const modelStatRowSchema = z.strictObject({
  model: modelIdSchema,
  provider: statsDeltaSchema.shape.provider,
  generations: z.number(),
  charactersUsedWith: z.number(),
  tokensIn: z.number().nullable(),
  tokensInProvenance: tokenProvenanceSchema,
  tokensOut: z.number().nullable(),
  tokensOutProvenance: tokenProvenanceSchema,
  totalGenTimeMs: z.number(),
  avgTtftMs: z.number().nullable(),
  p90TtftMs: z.number().nullable(),
  throughputTps: z.number().nullable(),
  costUsd: z.number().nullable(),
  estimatedCostUsd: z.number().nullable(),
}) satisfies z.ZodType<ModelStatRow>;

export const embeddingCallRowSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.embeddingCall),
  task: z.enum(EMBEDDING_CALL_TASKS),
  model: z.string(),
  servedModel: z.string().nullable(),
  provider: providerIdSchema,
  wire: wireSchema,
  connectionLabel: z.string().nullable(),
  inputCount: z.int(),
  inputModalities: z.array(modalitySchema).readonly(),
  totalTokens: z.int().nullable(),
  tokenDetails: tokenDetailsSchema.nullable(),
  costUsd: z.number().nullable(),
  costProvenance: tokenProvenanceSchema,
  outcome: z.enum(EMBEDDING_INVOCATION_OUTCOMES).nullable(),
  at: z.number(),
}) satisfies z.ZodType<EmbeddingCallRow>;

export const statsFreshnessSchema = z.discriminatedUnion("hasData", [
  z.strictObject({ hasData: z.literal(false), computedAt: z.null() }),
  z.strictObject({ hasData: z.literal(true), computedAt: z.number() }),
]) satisfies z.ZodType<StatsFreshness>;

export const personaUsageRowSchema = z.strictObject({
  personaId: typeIdSchema(ID_PREFIX.persona),
  name: z.string(),
  chatCount: z.number(),
  messageCount: z.number(),
  tokensOut: z.number().nullable(),
  tokensOutProvenance: tokenProvenanceSchema,
  lastUsedAt: z.number().nullable(),
}) satisfies z.ZodType<PersonaUsageRow>;

export const wrappedSummarySchema = z.strictObject({
  firstChatAt: z.number().nullable(),
  characters: z.number(),
  chats: z.number(),
  words: z.number(),
  replies: z.number(),
  swipes: z.number(),
  genTimeMs: z.number(),
  costUsd: z.number().nullable(),
  estimatedCostUsd: z.number().nullable(),
  avgSwipeDepth: z.number(),
  swipeRate: z.number(),
  forkedChats: z.number(),
  topCharacter: z.strictObject({ name: z.string(), assistantTurns: z.number() }).nullable(),
}) satisfies z.ZodType<WrappedSummary>;

export const momentumBucketSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  name: z.string(),
  handle: storedCharacterHandleSchema,
  nameIsAmbiguous: z.boolean(),
  bucketStart: z.int(),
  replies: z.number(),
}) satisfies z.ZodType<MomentumBucket>;

export const latencyStatsSchema = z.strictObject({
  avgTtftMs: z.number().nullable(),
  p50TtftMs: z.number().nullable(),
  p90TtftMs: z.number().nullable(),
  avgGenMs: z.number().nullable(),
  p50GenMs: z.number().nullable(),
  p90GenMs: z.number().nullable(),
}) satisfies z.ZodType<LatencyStats>;

export const reconcileStatsResultSchema = z.strictObject({
  owners: z.number(),
  characters: z.number(),
}) satisfies z.ZodType<ReconcileStatsResult>;

const LEADERBOARD_SORTS = ["assistantTurns", "totalGenTimeMs", "swipes", "lastActivityAt"] as const;
export type LeaderboardSort = (typeof LEADERBOARD_SORTS)[number];

export const latencyScopeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("owner") }),
  z.strictObject({ kind: z.literal("character"), characterId: typeIdSchema(ID_PREFIX.character) }),
  z.strictObject({ kind: z.literal("model"), model: z.string(), provider: z.string().nullable() }),
]);
export type LatencyScope = z.infer<typeof latencyScopeSchema>;

export const statsLeaderboardInputSchema = z
  .strictObject({
    sort: z.enum(LEADERBOARD_SORTS).optional(),
    limit: z.int().positive().max(STATS_LIST_MAX_LIMIT).optional(),
    // Narrows the ranked page and census without changing owner scope.
    search: z.string().optional(),
    // How many ranked rows an earlier page already returned, so a library past one page reads on in rank order.
    cursor: z.int().nonnegative().optional(),
    // `infiniteQueryOptions` sends the page direction beside the cursor, so the schema admits it as the other paged reads do.
    ...pageDirectionShape,
  })
  .optional();

export const statsTimeseriesInputSchema = z.strictObject({ from: z.int().optional(), to: z.int().optional() }).optional();

export const statsByModelInputSchema = z.strictObject({ limit: z.int().positive().max(STATS_LIST_MAX_LIMIT).optional() }).optional();

/** The newest-first window of embedding calls a read returns; the same positive, capped limit `byModel` takes. */
export const statsEmbeddingCallsInputSchema = z.strictObject({ limit: z.int().positive().max(STATS_LIST_MAX_LIMIT).optional() }).optional();

export const statsPersonaUsageInputSchema = z.strictObject({ characterId: typeIdSchema(ID_PREFIX.character).optional() }).optional();

/** Per-character selected-variant economics, owner-scoped. */
export type CharacterEconomicsOp = (ownerId: UserId) => Promise<CharacterEconomics[]>;

/** Per-(character, model) selected-variant economics, owner-scoped. */
export type CharacterModelEconomicsOp = (ownerId: UserId) => Promise<CharacterModelEconomics[]>;

// The statements spend builds for the stats aggregator's writes to the rollup, timeline and ledger tables (D337): stats
// folds canon and decides each value, spend builds every statement that writes its tables, and stats places them in its
// batch. A value that must be read inside the batch, after its earlier statements, arrives as a stats-built `Operand`
// (a SQL fragment over the tables stats reads), which spend places without reading it.

/** What a canon retirement does with an additive rollup column: "retire" takes it away with the leaving canon, "keep"
 *  leaves it on the live rollups, because the ledger rows carry that spend. */
export type RollupDisposition = "retire" | "keep";

/** The additive columns of a timeline row and what a retirement does with each. The stats fold names the same fields,
 *  so a fold field missing here fails the grain's types. */
export const DAILY_STATS_GRAIN = {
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
} as const satisfies Readonly<Record<string, RollupDisposition>>;

/** The additive columns of a model row and what a retirement does with each. */
export const MODEL_STATS_GRAIN = {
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
} as const satisfies Readonly<Record<string, RollupDisposition>>;

/** The columns that decide a timeline row is empty: a row whose every one reads zero is a row a rebuild would not
 *  write. A retirement never moves `chatsCreated` by disposition; it moves it by the rooms leaving. */
export const DAILY_STATS_ADDITIVE_COLUMNS = [...(Object.keys(DAILY_STATS_GRAIN) as (keyof typeof DAILY_STATS_GRAIN)[]), "chatsCreated"] as const;

/** The columns that decide a model row is empty, under the same rule as the timeline's. */
export const MODEL_STATS_ADDITIVE_COLUMNS = Object.keys(MODEL_STATS_GRAIN) as readonly (keyof typeof MODEL_STATS_GRAIN)[];

/** Signed moves of a row's additive columns, by column name: a retirement moves down, an admission up. */
export type RollupMoves<Column extends string> = Readonly<Partial<Record<Column, number>>>;

/** One owner's moves across every rollup grain. With `recreateAt`, a timeline or model row a retirement deleted is
 *  inserted again from its moves, stamped then; without it, only existing rows move. */
export interface RollupShift<OwnerColumn extends string, CharacterColumn extends string> {
  readonly ownerId: UserId;
  readonly owner: RollupMoves<OwnerColumn>;
  readonly buckets: readonly { readonly bucketStart: number; readonly moves: RollupMoves<(typeof DAILY_STATS_ADDITIVE_COLUMNS)[number]> }[];
  readonly models: readonly {
    readonly model: ModelId;
    readonly provider: ProviderId | null;
    readonly moves: RollupMoves<(typeof MODEL_STATS_ADDITIVE_COLUMNS)[number]>;
  }[];
  readonly characters: readonly { readonly characterId: CharacterId; readonly moves: RollupMoves<CharacterColumn> }[];
  readonly recreateAt?: number;
}

export type ShiftStatsRollups<Batch, Db, OwnerColumn extends string, CharacterColumn extends string> = (
  batch: Batch,
  db: Db,
  shift: RollupShift<OwnerColumn, CharacterColumn>,
) => void;

/** A retirement's paid samples enter the ledger as `retired-canon` rows; an admission takes one equal row out per sample. */
export type MoveRetiredSpend<Batch, Db> = (batch: Batch, db: Db, moved: { readonly ownerId: UserId; readonly spends: readonly RetiredSpend[] }) => void;

/** The guard a batch that replaces or moves an owner's rollups opens with: it rewrites the owner's canon version to
 *  itself while the version still equals `canonVersion`, and writes NULL into the NOT NULL column (rolling the batch
 *  back) once a live write has moved it. */
export type GuardStatsCanon<Batch, Db> = (batch: Batch, db: Db, guard: { readonly ownerId: UserId; readonly canonVersion: number }) => void;

/** An owner's four rollups replaced whole by a rebuild: the character rows of `characterIds`, then the owner, timeline
 *  and model rows. */
export type ReplaceOwnerRollups<Batch, Db, Rows> = (
  batch: Batch,
  db: Db,
  replace: { readonly ownerId: UserId; readonly characterIds: readonly CharacterId[]; readonly rows: Rows },
) => void;

/** An owner's timeline replaced whole, leaving every other rollup as it is. */
export type ReplaceOwnerTimeline<Batch, Db, Row> = (batch: Batch, db: Db, replace: { readonly ownerId: UserId; readonly rows: readonly Row[] }) => void;

/** Move the owner's character count by `direction` when `when`, read inside the batch, holds. */
export type ShiftCharacterCount<Batch, Db, Operand> = (
  batch: Batch,
  db: Db,
  shift: { readonly ownerId: UserId; readonly direction: 1 | -1; readonly when: Operand },
) => void;

/** The extrema a settle re-derives inside the batch, after its delete or rekey: each value is read there. A timeline or
 *  model row left all zero is deleted, and a character row is deleted when `gone` holds. */
export interface RollupExtrema<Operand> {
  readonly owners: readonly {
    readonly ownerId: UserId;
    readonly firstChatAt: Operand;
    readonly lastActivityAt: Operand;
    readonly maxContextTokens: Operand;
  }[];
  readonly characters: readonly {
    readonly characterId: CharacterId;
    readonly firstChatAt: Operand;
    readonly lastActivityAt: Operand;
    readonly gone: Operand;
  }[];
}

export type SettleRollupExtrema<Batch, Db, Operand> = (batch: Batch, db: Db, extrema: RollupExtrema<Operand>) => void;

/** A rebuild's four row sets for one owner. */
export interface OwnerRollupRows<OwnerRow, CharacterRow, BucketRow, ModelRow> {
  readonly ownerRow: OwnerRow;
  readonly charRows: readonly CharacterRow[];
  readonly bucketRows: readonly BucketRow[];
  readonly modelRows: readonly ModelRow[];
}
