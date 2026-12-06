// The canonical in-memory fold of retained stats canon. Persistence supplies scoped query rows;
// accumulator arithmetic, census population and rollup row construction have no database effects.

import { legacyNotionalCostSamples, parseVariantMetadata } from "@orb/contracts/chat";
import type { GenerationUsageLeg } from "@orb/contracts/inference";
import { isNotionalLeg, modelIdSchema, providerIdSchema, storedGenerationUsageLegSchema } from "@orb/contracts/inference";
import type { RetiredSpend, SpendDeltaField, StatsDelta } from "@orb/contracts/stats";
import { SPEND_DELTA_FIELDS, variantUsageLegDelta } from "@orb/contracts/stats";
import type { characterStats, dailyStats, modelStats, ownerStats } from "@orb/db";
import type { IdSource, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { MESSAGE_TALLY_FIELDS, MODEL_PROVIDER_UNKNOWN, statsBucketStart, wordCount } from "@orb/kit/stats-tally";
import type {
  Accums,
  BucketAccum,
  CanonMessage,
  CharAccum,
  CharChatMeta,
  ChatMeta,
  GenRow,
  ModelAccum,
  ModelEntry,
  OwnerAccum,
  OwnerRollupRows,
  OwnerRollupScope,
  SpendGrains,
  SwipeRow,
  TokenSampleAccum,
} from "../contract/rebuild-from-canon.ts";

const CHARACTER_ID = typeIdSchema(ID_PREFIX.character);
const DAY_MS = 86_400_000;
const MIGRATION_GAP_DAYS = 30; // a message >30d after its chat's creation = migrated (createdAt clobbered)
const MIGRATION_GAP_MS = MIGRATION_GAP_DAYS * DAY_MS;

const freshChar = (): CharAccum => ({
  userTurns: 0,
  assistantTurns: 0,
  systemTurns: 0,
  swipes: 0,
  userWords: 0,
  assistantWords: 0,
  swipeWords: 0,
  tokensIn: 0,
  tokensOut: 0,
  tokensInMeasuredSamples: 0,
  tokensInEstimatedSamples: 0,
  tokensOutMeasuredSamples: 0,
  tokensOutEstimatedSamples: 0,
  genTimeMs: 0,
  genSamples: 0,
  reasoningGenerations: 0,
  reasoningMs: 0,
  costUsd: 0,
  costSamples: 0,
  notionalCostSamples: 0,
  estimatedCostUsd: 0,
  activeIdxSum: 0,
  variantMessages: 0,
  contentChars: 0,
  lastMsgAt: 0,
});
const freshModel = (): ModelAccum => ({
  generations: 0,
  tokensIn: 0,
  tokensOut: 0,
  tokensInMeasuredSamples: 0,
  tokensInEstimatedSamples: 0,
  tokensOutMeasuredSamples: 0,
  tokensOutEstimatedSamples: 0,
  genTimeMs: 0,
  genSamples: 0,
  reasoningGenerations: 0,
  reasoningMs: 0,
  costUsd: 0,
  costSamples: 0,
  notionalCostSamples: 0,
  estimatedCostUsd: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});
const freshBucket = (): BucketAccum => ({
  userTurns: 0,
  assistantTurns: 0,
  systemTurns: 0,
  swipes: 0,
  userWords: 0,
  assistantWords: 0,
  tokensIn: 0,
  tokensOut: 0,
  tokensInMeasuredSamples: 0,
  tokensInEstimatedSamples: 0,
  tokensOutMeasuredSamples: 0,
  tokensOutEstimatedSamples: 0,
  genTimeMs: 0,
  costUsd: 0,
  costSamples: 0,
  notionalCostSamples: 0,
  estimatedCostUsd: 0,
  approx: false,
});
const freshOwner = (): OwnerAccum => ({
  userTurns: 0,
  assistantTurns: 0,
  systemTurns: 0,
  swipes: 0,
  userWords: 0,
  assistantWords: 0,
  swipeWords: 0,
  tokensIn: 0,
  tokensOut: 0,
  tokensInMeasuredSamples: 0,
  tokensInEstimatedSamples: 0,
  tokensOutMeasuredSamples: 0,
  tokensOutEstimatedSamples: 0,
  genTimeMs: 0,
  genSamples: 0,
  reasoningGenerations: 0,
  reasoningMs: 0,
  costUsd: 0,
  costSamples: 0,
  notionalCostSamples: 0,
  estimatedCostUsd: 0,
  activeIdxSum: 0,
  variantMessages: 0,
  contentChars: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  maxContextTokens: null,
  firstChatAt: null,
  lastActivityAt: 0,
});

function foldTokenSamples(acc: TokenSampleAccum, r: Pick<GenRow, "ti" | "tout" | "tokenProvenance">): void {
  if (r.tokenProvenance === "unrecorded") {
    return;
  }
  const kind = r.tokenProvenance === "measured" ? "MeasuredSamples" : "EstimatedSamples";
  if (r.ti !== null) {
    acc[`tokensIn${kind}`]++;
  }
  if (r.tout !== null) {
    acc[`tokensOut${kind}`]++;
  }
}

/** metadata.reasoning_duration as non-negative rounded ms, or 0 when absent/invalid.
 *  THE PATH LITERAL: `'$.reasoning_duration'` in the persistence scans is the ONE key
 *  `VARIANT_METADATA_REASONING_MS_KEY` (`@orb/contracts/chat`) names — spelled inline because an
 *  interpolated value inside a `sql` template binds as a PARAMETER, not as a JSON path. Its live producer is
 *  the turn engine; the ST import writes the same key on the import path. */
function reasoningMsOf(r: GenRow): number {
  const d = Number(r.reasoningDur);
  return Number.isFinite(d) && d > 0 ? Math.round(d) : 0;
}
/** A non-empty reasoning/thinking snapshot was recorded on this row. */
function hasReasoning(r: GenRow): boolean {
  return r.reasoning !== null && r.reasoning.trim().length > 0;
}
/** The completed gen window (gf−gs) when both bounds are present and ordered, else null. */
function genDurationMs(r: GenRow): number | null {
  return r.gs !== null && r.gf !== null && r.gf >= r.gs ? r.gf - r.gs : null;
}

/** Fold one generation row into a model accumulator's COMMON columns (cost/cache folded by the caller). */
function foldModelGen(m: ModelAccum, r: GenRow): void {
  m.generations++;
  m.tokensIn += r.ti ?? 0;
  m.tokensOut += r.tout ?? 0;
  foldTokenSamples(m, r);
  m.reasoningMs += reasoningMsOf(r);
  const d = genDurationMs(r);
  if (d !== null) {
    m.genTimeMs += d;
    m.genSamples++;
  }
  if (hasReasoning(r)) {
    m.reasoningGenerations++;
  }
}

function modelMapKey(model: string, provider: string | null): string {
  return `${model} ${provider ?? MODEL_PROVIDER_UNKNOWN}`;
}

function modelIdentity(model: string | null, provider: string | null): Omit<ModelEntry, "acc"> | null {
  if (model === null) {
    return null;
  }
  const parsedModel = modelIdSchema.safeParse(model);
  if (!parsedModel.success) {
    return null;
  }
  return {
    model: parsedModel.data,
    provider: provider === null ? null : (providerIdSchema.safeParse(provider).data ?? null),
  };
}

/** SQLite returns serialized JSON only for the array arm selected by both scans. The stored schema reads a leg written
 *  before an unrecorded cost carried its reason, so one old leg never drops the variant's others. */
function usageLegsOf(raw: string | null): readonly GenerationUsageLeg[] {
  return raw === null ? [] : (storedGenerationUsageLegSchema.array().safeParse(JSON.parse(raw)).data ?? []);
}

/** The ordered retained usage legs credit the same grains as their live accounting deltas. */
function foldVariantLegs(
  args: { readonly ownerId: UserId; readonly cid: string | null; readonly legs: readonly GenerationUsageLeg[]; readonly selected: boolean },
  a: Accums,
): void {
  const { ownerId, cid, legs, selected } = args;
  for (const leg of legs) {
    const delta = variantUsageLegDelta({
      ownerId,
      characterId: cid === null ? null : CHARACTER_ID.parse(cid),
      leg,
      selected,
      sign: 1,
      now: leg.observedAt,
    });
    foldSpend(delta, a);
    if (cid !== null) {
      foldLegCharacter(a.charMap.getOrInsertComputed(cid, freshChar), delta);
    }
  }
}

/** The character grain of one retained leg, the columns its live delta writes to character_stats. */
function foldLegCharacter(character: CharAccum, delta: StatsDelta): void {
  character.tokensIn += delta.tokensIn ?? 0;
  character.tokensOut += delta.tokensOut ?? 0;
  character.tokensInMeasuredSamples += delta.tokensInMeasuredSamples ?? 0;
  character.tokensOutMeasuredSamples += delta.tokensOutMeasuredSamples ?? 0;
  character.tokensInEstimatedSamples += delta.tokensInEstimatedSamples ?? 0;
  character.tokensOutEstimatedSamples += delta.tokensOutEstimatedSamples ?? 0;
  character.costUsd += delta.costUsd ?? 0;
  character.costSamples += delta.costSamples ?? 0;
  character.notionalCostSamples += delta.notionalCostSamples ?? 0;
  character.estimatedCostUsd += delta.estimatedCostUsd ?? 0;
  character.lastMsgAt = Math.max(character.lastMsgAt, delta.lastAt ?? 0);
}

/** Owner-grain economics from a message's SELECTED variant (tokens/cost/cache/ctx/chars/gen/reasoning). */
function foldOwnerMessage(owner: OwnerAccum, bucket: BucketAccum, r: CanonMessage): void {
  const chars = r.content?.length ?? 0;
  owner.contentChars += chars;
  owner.tokensIn += r.ti ?? 0;
  owner.tokensOut += r.tout ?? 0;
  foldTokenSamples(owner, r);
  owner.costUsd += r.cost ?? 0;
  owner.costSamples += Number(r.cost !== null);
  owner.estimatedCostUsd += estimatedCostOf(r);
  owner.cacheReadTokens += r.cacheR ?? 0;
  owner.cacheWriteTokens += r.cacheW ?? 0;
  owner.reasoningMs += reasoningMsOf(r);
  if (r.ctx !== null && (owner.maxContextTokens === null || r.ctx > owner.maxContextTokens)) {
    owner.maxContextTokens = r.ctx;
  }
  if (r.createdAt > owner.lastActivityAt) {
    owner.lastActivityAt = r.createdAt;
  }
  bucket.tokensIn += r.ti ?? 0;
  bucket.tokensOut += r.tout ?? 0;
  foldTokenSamples(bucket, r);
  bucket.costUsd += r.cost ?? 0;
  bucket.costSamples += Number(r.cost !== null);
  bucket.estimatedCostUsd += estimatedCostOf(r);
  const gen = genDurationMs(r);
  if (gen !== null) {
    owner.genTimeMs += gen;
    owner.genSamples++;
    bucket.genTimeMs += gen;
  }
}

/** The selected variant's cost when a route's price produced it, else nothing. */
function estimatedCostOf(r: Pick<CanonMessage, "cost" | "costProvenance">): number {
  return r.costProvenance === "estimated" ? (r.cost ?? 0) : 0;
}

/** Turn/word counts split on role (ST is_user binary: userWords vs non-user assistant+system words). */
function foldRoleCounts(owner: OwnerAccum, bucket: BucketAccum, r: CanonMessage): void {
  const words = wordCount(r.content);
  const fields = MESSAGE_TALLY_FIELDS[r.role];
  owner[fields.turns]++;
  bucket[fields.turns]++;
  owner[fields.words] += words;
  bucket[fields.words] += words;
}

/** Per-character grain (assistant only; system/user carry no characterId). */
function foldMessageChar(charMap: Map<string, CharAccum>, r: CanonMessage, cid: string): void {
  const c = charMap.getOrInsertComputed(cid, freshChar);
  c.assistantTurns++;
  c.assistantWords += wordCount(r.content);
  c.contentChars += r.content?.length ?? 0;
  c.tokensIn += r.ti ?? 0;
  c.tokensOut += r.tout ?? 0;
  foldTokenSamples(c, r);
  c.costUsd += r.cost ?? 0;
  c.costSamples += r.cost === null ? 0 : 1;
  c.estimatedCostUsd += estimatedCostOf(r);
  c.reasoningMs += reasoningMsOf(r);
  const gen = genDurationMs(r);
  if (gen !== null) {
    c.genTimeMs += gen;
    c.genSamples++;
  }
  if (hasReasoning(r)) {
    c.reasoningGenerations++;
  }
  if (r.variantCount > 1 && r.selectedIdx !== null) {
    c.variantMessages++;
    c.activeIdxSum += r.selectedIdx;
  }
  if (r.createdAt > c.lastMsgAt) {
    c.lastMsgAt = r.createdAt;
  }
}

/** Fold one message (its SELECTED variant — the kept take) across owner/char/bucket/model accumulators. */
function foldMessage(r: CanonMessage, a: Accums): void {
  const notionalSamples = legacyNotionalCostSamples(r.cost, parseVariantMetadata(r.metadata === null ? null : JSON.parse(r.metadata)));
  const bucket = a.bucketMap.getOrInsertComputed(statsBucketStart(r.createdAt), freshBucket);
  if (r.createdAt - r.chatCreatedAt > MIGRATION_GAP_MS) {
    bucket.approx = true;
  }
  foldOwnerMessage(a.owner, bucket, r);
  a.owner.notionalCostSamples += notionalSamples;
  bucket.notionalCostSamples += notionalSamples;
  foldRoleCounts(a.owner, bucket, r);
  // Settle depth: a re-rolled message (>1 variant) contributes its SELECTED idx (the take you kept).
  if (r.variantCount > 1 && r.selectedIdx !== null) {
    a.owner.variantMessages++;
    a.owner.activeIdxSum += r.selectedIdx;
  }
  if (r.role === "assistant" && hasReasoning(r)) {
    a.owner.reasoningGenerations++;
  }
  if (r.role === "assistant" && r.cid !== null) {
    foldMessageChar(a.charMap, r, r.cid);
    a.charMap.getOrInsertComputed(r.cid, freshChar).notionalCostSamples += notionalSamples;
  }
  const identity = r.role === "assistant" ? modelIdentity(r.model, r.provider) : null;
  if (identity !== null) {
    const entry = a.modelMap.getOrInsertComputed(modelMapKey(identity.model, identity.provider), () => ({
      ...identity,
      acc: freshModel(),
    }));
    foldModelGen(entry.acc, r);
    entry.acc.costUsd += r.cost ?? 0;
    entry.acc.costSamples += r.cost === null ? 0 : 1;
    entry.acc.notionalCostSamples += notionalSamples;
    entry.acc.estimatedCostUsd += estimatedCostOf(r);
    entry.acc.cacheReadTokens += r.cacheR ?? 0;
    entry.acc.cacheWriteTokens += r.cacheW ?? 0;
  }
}

/** Per-character swipe fold (assistant re-rolls). */
function foldSwipeChar(charMap: Map<string, CharAccum>, r: SwipeRow, cid: string): void {
  const c = charMap.getOrInsertComputed(cid, freshChar);
  c.swipes++;
  c.swipeWords += wordCount(r.content);
  c.contentChars += r.content?.length ?? 0;
  c.tokensIn += r.ti ?? 0;
  c.tokensOut += r.tout ?? 0;
  foldTokenSamples(c, r);
  c.reasoningMs += reasoningMsOf(r);
  const gen = genDurationMs(r);
  if (gen !== null) {
    c.genTimeMs += gen;
    c.genSamples++;
  }
  if (hasReasoning(r)) {
    c.reasoningGenerations++;
  }
}

/** Fold one swipe (a NON-selected variant) across owner/char/bucket/model. Swipes credit the RE-ROLL
 *  counters; the timeline bucket gets swipe COUNT + gen-time but NOT swipe tokens. */
function foldSwipe(r: SwipeRow, a: Accums): void {
  const bucket = a.bucketMap.getOrInsertComputed(statsBucketStart(r.msgCreatedAt), freshBucket);
  const gen = genDurationMs(r);
  a.owner.swipes++;
  a.owner.swipeWords += wordCount(r.content);
  a.owner.contentChars += r.content?.length ?? 0;
  a.owner.tokensIn += r.ti ?? 0;
  a.owner.tokensOut += r.tout ?? 0;
  foldTokenSamples(a.owner, r);
  a.owner.reasoningMs += reasoningMsOf(r);
  bucket.swipes++;
  if (gen !== null) {
    a.owner.genTimeMs += gen;
    a.owner.genSamples++;
    bucket.genTimeMs += gen;
  }
  if (hasReasoning(r)) {
    a.owner.reasoningGenerations++;
  }
  if (r.cid !== null) {
    foldSwipeChar(a.charMap, r, r.cid);
  }
  const identity = modelIdentity(r.model, r.provider);
  if (identity !== null) {
    const entry = a.modelMap.getOrInsertComputed(modelMapKey(identity.model, identity.provider), () => ({
      ...identity,
      acc: freshModel(),
    }));
    foldModelGen(entry.acc, r); // swipes carry no cost/cache into the model bucket
  }
}

function addToModel(model: ModelAccum | null, key: keyof ModelAccum, v: number): void {
  if (model !== null) {
    model[key] += v;
  }
}

/** Where each spend key lands — `applyStatsDelta`'s column mapping, one arm per {@link SPEND_DELTA_FIELDS}. */
const SPEND_FOLD: Readonly<Record<SpendDeltaField, (g: SpendGrains, v: number) => void>> = {
  costUsd: (g, v) => {
    g.owner.costUsd += v;
    g.bucket.costUsd += v;
  },
  costSamples: (g, v) => {
    g.owner.costSamples += v;
    g.bucket.costSamples += v;
  },
  modelGenerations: (g, v) => addToModel(g.model, "generations", v),
  modelGenSamples: (g, v) => addToModel(g.model, "genSamples", v),
  modelGenTimeMs: (g, v) => addToModel(g.model, "genTimeMs", v),
  modelCostUsd: (g, v) => addToModel(g.model, "costUsd", v),
  modelCostSamples: (g, v) => addToModel(g.model, "costSamples", v),
  modelNotionalCostSamples: (g, v) => addToModel(g.model, "notionalCostSamples", v),
  modelEstimatedCostUsd: (g, v) => addToModel(g.model, "estimatedCostUsd", v),
  estimatedCostUsd: (g, v) => {
    g.owner.estimatedCostUsd += v;
    g.bucket.estimatedCostUsd += v;
  },
  notionalCostSamples: (g, v) => {
    g.owner.notionalCostSamples += v;
    g.bucket.notionalCostSamples += v;
  },
  tokensIn: (g, v) => {
    g.owner.tokensIn += v;
  },
  tokensInMeasuredSamples: (g, v) => {
    g.owner.tokensInMeasuredSamples += v;
  },
  tokensInEstimatedSamples: (g, v) => {
    g.owner.tokensInEstimatedSamples += v;
  },
  dailyTokensIn: (g, v) => {
    g.bucket.tokensIn += v;
  },
  dailyTokensInMeasuredSamples: (g, v) => {
    g.bucket.tokensInMeasuredSamples += v;
  },
  dailyTokensInEstimatedSamples: (g, v) => {
    g.bucket.tokensInEstimatedSamples += v;
  },
  modelTokensIn: (g, v) => addToModel(g.model, "tokensIn", v),
  modelTokensInMeasuredSamples: (g, v) => addToModel(g.model, "tokensInMeasuredSamples", v),
  modelTokensInEstimatedSamples: (g, v) => addToModel(g.model, "tokensInEstimatedSamples", v),
  tokensOut: (g, v) => {
    g.owner.tokensOut += v;
  },
  tokensOutMeasuredSamples: (g, v) => {
    g.owner.tokensOutMeasuredSamples += v;
  },
  tokensOutEstimatedSamples: (g, v) => {
    g.owner.tokensOutEstimatedSamples += v;
  },
  dailyTokensOut: (g, v) => {
    g.bucket.tokensOut += v;
  },
  dailyTokensOutMeasuredSamples: (g, v) => {
    g.bucket.tokensOutMeasuredSamples += v;
  },
  dailyTokensOutEstimatedSamples: (g, v) => {
    g.bucket.tokensOutEstimatedSamples += v;
  },
  modelTokensOut: (g, v) => addToModel(g.model, "tokensOut", v),
  modelTokensOutMeasuredSamples: (g, v) => addToModel(g.model, "tokensOutMeasuredSamples", v),
  modelTokensOutEstimatedSamples: (g, v) => addToModel(g.model, "tokensOutEstimatedSamples", v),
  cacheReadTokens: (g, v) => {
    g.owner.cacheReadTokens += v;
  },
  cacheWriteTokens: (g, v) => {
    g.owner.cacheWriteTokens += v;
  },
  modelCacheReadTokens: (g, v) => addToModel(g.model, "cacheReadTokens", v),
  modelCacheWriteTokens: (g, v) => addToModel(g.model, "cacheWriteTokens", v),
  lastAt: (g, v) => {
    g.owner.lastActivityAt = Math.max(g.owner.lastActivityAt, v);
  },
};

/** Fold one spend delta. The timeline bucket (and the model row) exists even for a zero-valued delta,
 *  because the live upsert writes those rows whatever the increments are. */
export function foldSpend(d: StatsDelta, a: Accums): void {
  const identity = modelIdentity(d.model, d.provider);
  const grains: SpendGrains = {
    owner: a.owner,
    bucket: a.bucketMap.getOrInsertComputed(d.bucketStart, freshBucket),
    model:
      identity === null ? null : a.modelMap.getOrInsertComputed(modelMapKey(identity.model, identity.provider), () => ({ ...identity, acc: freshModel() })).acc,
  };
  for (const field of SPEND_DELTA_FIELDS) {
    const v = d[field];
    if (typeof v === "number") {
      SPEND_FOLD[field](grains, v);
    }
  }
}

/** Owner extrema: the earliest chat created. Last activity is folded from messages and spend alone: a write to
 *  a room's row (a title, a seat, a compaction marker) is not activity, and the live write never credits one. */
export function ownerExtrema(owner: OwnerAccum, meta: ChatMeta): void {
  let first: number | null = null;
  for (const m of meta.chatByChar.values()) {
    if (m.firstChatAt !== null && (first === null || m.firstChatAt < first)) {
      first = m.firstChatAt;
    }
  }
  owner.firstChatAt = first;
}

/** THE CENSUS POPULATION IS SEATS ∪ AUTHORSHIP: a character that HOLDS A SEAT in a started room
 *  gets a row even when it never spoke (a greet-less card, an imported cast member, a member added but not
 *  yet prompted) — "seated here, never spoke" is a real library state and its zero-economics row is the
 *  honest answer, not an absent character. The authorship half stays because a character can author canon in
 *  a room it has since LEFT with its seat row dropped by an old write. Sorted so the emitted row order (and
 *  therefore the minted-id order) is a pure function of the canon. */
function censusPopulation(charMap: Map<string, CharAccum>, meta: ChatMeta): string[] {
  return [...new Set(charMap.keys()).union(meta.chatByChar)].toSorted();
}

/** Census rows include silent seats and retained authorship; activity ordering is canon-derived. */
function buildCharRows(charMap: Map<string, CharAccum>, meta: ChatMeta, now: number, idSource: IdSource): (typeof characterStats.$inferInsert)[] {
  return censusPopulation(charMap, meta).map((characterId) => {
    const c = charMap.get(characterId) ?? freshChar();
    const m = meta.chatByChar.get(characterId);
    // Only the character's own turns are its activity; a seat that never spoke has none.
    const lastActivityAt = c.lastMsgAt || null;
    return {
      id: idSource.typeId(ID_PREFIX.characterStat),
      characterId: CHARACTER_ID.parse(characterId),
      chats: m?.chats ?? 0,
      userTurns: c.userTurns,
      assistantTurns: c.assistantTurns,
      systemTurns: c.systemTurns,
      swipes: c.swipes,
      userWords: c.userWords,
      assistantWords: c.assistantWords,
      swipeWords: c.swipeWords,
      tokensIn: c.tokensIn,
      tokensOut: c.tokensOut,
      tokensInMeasuredSamples: c.tokensInMeasuredSamples,
      tokensInEstimatedSamples: c.tokensInEstimatedSamples,
      tokensOutMeasuredSamples: c.tokensOutMeasuredSamples,
      tokensOutEstimatedSamples: c.tokensOutEstimatedSamples,
      costUsd: c.costUsd,
      costSamples: c.costSamples,
      notionalCostSamples: c.notionalCostSamples,
      estimatedCostUsd: c.estimatedCostUsd,
      genTimeMs: c.genTimeMs,
      genSamples: c.genSamples,
      reasoningGenerations: c.reasoningGenerations,
      reasoningMs: c.reasoningMs,
      activeIdxSum: c.activeIdxSum,
      variantMessages: c.variantMessages,
      forkedChats: m?.forkedChats ?? 0,
      contentChars: c.contentChars,
      firstChatAt: m?.firstChatAt ?? null,
      lastActivityAt,
      computedAt: now,
    };
  });
}

/** Library counts and folded economics share one computed owner row, including computed-empty. */
function buildOwnerRow(ownerId: UserId, owner: OwnerAccum, meta: ChatMeta, now: number): typeof ownerStats.$inferInsert {
  return {
    ownerId,
    characters: meta.library.characters,
    chats: meta.library.chats,
    userTurns: owner.userTurns,
    assistantTurns: owner.assistantTurns,
    systemTurns: owner.systemTurns,
    swipes: owner.swipes,
    userWords: owner.userWords,
    assistantWords: owner.assistantWords,
    swipeWords: owner.swipeWords,
    tokensIn: owner.tokensIn,
    tokensOut: owner.tokensOut,
    tokensInMeasuredSamples: owner.tokensInMeasuredSamples,
    tokensInEstimatedSamples: owner.tokensInEstimatedSamples,
    tokensOutMeasuredSamples: owner.tokensOutMeasuredSamples,
    tokensOutEstimatedSamples: owner.tokensOutEstimatedSamples,
    costUsd: owner.costUsd,
    costSamples: owner.costSamples,
    notionalCostSamples: owner.notionalCostSamples,
    estimatedCostUsd: owner.estimatedCostUsd,
    genTimeMs: owner.genTimeMs,
    genSamples: owner.genSamples,
    reasoningGenerations: owner.reasoningGenerations,
    reasoningMs: owner.reasoningMs,
    activeIdxSum: owner.activeIdxSum,
    variantMessages: owner.variantMessages,
    forkedChats: meta.library.forkedChats,
    contentChars: owner.contentChars,
    cacheReadTokens: owner.cacheReadTokens,
    cacheWriteTokens: owner.cacheWriteTokens,
    maxContextTokens: owner.maxContextTokens,
    firstChatAt: owner.firstChatAt,
    lastActivityAt: owner.lastActivityAt || null,
    computedAt: now,
  };
}

/** A chat creation without messages still produces a timeline bucket. */
export function buildBucketRows(
  { ownerId, idSource }: Pick<OwnerRollupScope, "ownerId" | "idSource">,
  bucketMap: Map<number, BucketAccum>,
  meta: ChatMeta,
  now: number,
): (typeof dailyStats.$inferInsert)[] {
  const bucketKeys = new Set(bucketMap.keys()).union(meta.chatsCreatedByBucket);
  return [...bucketKeys].map((bucketStart) => {
    const d = bucketMap.get(bucketStart) ?? freshBucket();
    return {
      id: idSource.typeId(ID_PREFIX.dailyStat),
      ownerId,
      bucketStart,
      chatsCreated: meta.chatsCreatedByBucket.get(bucketStart) ?? 0,
      userTurns: d.userTurns,
      assistantTurns: d.assistantTurns,
      systemTurns: d.systemTurns,
      swipes: d.swipes,
      userWords: d.userWords,
      assistantWords: d.assistantWords,
      tokensIn: d.tokensIn,
      tokensOut: d.tokensOut,
      tokensInMeasuredSamples: d.tokensInMeasuredSamples,
      tokensInEstimatedSamples: d.tokensInEstimatedSamples,
      tokensOutMeasuredSamples: d.tokensOutMeasuredSamples,
      tokensOutEstimatedSamples: d.tokensOutEstimatedSamples,
      costUsd: d.costUsd,
      costSamples: d.costSamples,
      notionalCostSamples: d.notionalCostSamples,
      estimatedCostUsd: d.estimatedCostUsd,
      genTimeMs: d.genTimeMs,
      messageDatesApprox: d.approx,
      computedAt: now,
    };
  });
}

/** Providers remain part of model identity, including the legacy unknown-provider sentinel. */
function buildModelRows(ownerId: UserId, modelMap: Map<string, ModelEntry>, now: number, idSource: IdSource): (typeof modelStats.$inferInsert)[] {
  return [...modelMap.values()].map(({ model, provider, acc }) => ({
    id: idSource.typeId(ID_PREFIX.modelStat),
    ownerId,
    model,
    provider: provider ?? MODEL_PROVIDER_UNKNOWN,
    generations: acc.generations,
    tokensIn: acc.tokensIn,
    tokensOut: acc.tokensOut,
    tokensInMeasuredSamples: acc.tokensInMeasuredSamples,
    tokensInEstimatedSamples: acc.tokensInEstimatedSamples,
    tokensOutMeasuredSamples: acc.tokensOutMeasuredSamples,
    tokensOutEstimatedSamples: acc.tokensOutEstimatedSamples,
    genTimeMs: acc.genTimeMs,
    genSamples: acc.genSamples,
    reasoningGenerations: acc.reasoningGenerations,
    reasoningMs: acc.reasoningMs,
    costUsd: acc.costUsd,
    costSamples: acc.costSamples,
    notionalCostSamples: acc.notionalCostSamples,
    estimatedCostUsd: acc.estimatedCostUsd,
    cacheReadTokens: acc.cacheReadTokens,
    cacheWriteTokens: acc.cacheWriteTokens,
    computedAt: now,
  }));
}

/** Fresh state per owner; no accumulator survives a rebuild or crosses its owner boundary. */
export function createOwnerAccums(): Accums {
  return {
    owner: freshOwner(),
    charMap: new Map<string, CharAccum>(),
    bucketMap: new Map<number, BucketAccum>(),
    modelMap: new Map<string, ModelEntry>(),
  };
}

/** Fold the scoped query aggregates into the same lookup maps used by each rollup grain. */
export function buildChatMeta(
  chatAgg: readonly ({ cid: string } & CharChatMeta)[],
  chatBuckets: readonly { bucketStart: number; n: number }[],
  library: ChatMeta["library"],
): ChatMeta {
  const chatByChar = new Map(chatAgg.map((r) => [r.cid, r]));
  const chatsCreatedByBucket = new Map(chatBuckets.map((r) => [r.bucketStart, r.n]));
  return { chatByChar, chatsCreatedByBucket, library };
}

/** Character rollups inherit ownership from characters, not from the room's retained accounting cohort. */
export function buildOwnerRows({ ownerId, ownedCharacterIds, idSource }: OwnerRollupScope, a: Accums, meta: ChatMeta, now: number): OwnerRollupRows {
  const ownedCharacters = new Set(ownedCharacterIds);
  return {
    ownerRow: buildOwnerRow(ownerId, a.owner, meta, now),
    charRows: buildCharRows(a.charMap, meta, now, idSource).filter((row) => ownedCharacters.has(row.characterId)),
    bucketRows: buildBucketRows({ ownerId, idSource }, a.bucketMap, meta, now),
    modelRows: buildModelRows(ownerId, a.modelMap, now, idSource),
  };
}

/** Retained usage legs replace legacy totals while keeping the selected message's other counters. */
export function foldCanonMessage(ownerId: UserId, r: CanonMessage, a: Accums): void {
  const legs = usageLegsOf(r.usageLegs);
  foldMessage(legs.length === 0 ? r : { ...r, ti: null, tout: null, cost: null, cacheR: null, cacheW: null, tokenProvenance: "unrecorded" }, a);
  foldVariantLegs({ ownerId, cid: r.role === "assistant" ? r.cid : null, legs, selected: true }, a);
}

/** The paid samples {@link foldCanonMessage} credits one selected message with, one per sample, on the clock, model and
 *  notional flag it folds them under: its usage legs when it holds any, else its own reported cost. A retirement keeps
 *  these on the live rollups and records them as `retired-canon` ledger rows, so the two must pick the same samples. */
export function retiredSpendOf(ownerId: UserId, r: CanonMessage): RetiredSpend[] {
  const legs = usageLegsOf(r.usageLegs);
  if (legs.length > 0) {
    return legs.flatMap((leg) =>
      leg.costUsd === null
        ? []
        : [
            {
              ownerId,
              costUsd: leg.costUsd,
              model: leg.model,
              provider: leg.provider,
              notional: isNotionalLeg(leg),
              estimated: leg.costProvenance === "estimated",
              now: leg.observedAt,
            },
          ],
    );
  }
  if (r.cost === null) {
    return [];
  }
  const identity = r.role === "assistant" ? modelIdentity(r.model, r.provider) : null;
  const metadata = parseVariantMetadata(r.metadata === null ? null : JSON.parse(r.metadata));
  return [
    {
      ownerId,
      costUsd: r.cost,
      model: identity?.model ?? null,
      provider: identity?.provider ?? null,
      notional: legacyNotionalCostSamples(r.cost, metadata) > 0,
      estimated: r.costProvenance === "estimated",
      now: r.createdAt,
    },
  ];
}

/** Unselected legs retain spend but do not credit the timeline's selected-message token counters. */
export function foldCanonSwipe(ownerId: UserId, r: SwipeRow, a: Accums): void {
  const legs = usageLegsOf(r.usageLegs);
  foldSwipe(legs.length === 0 ? r : { ...r, ti: null, tout: null, tokenProvenance: "unrecorded" }, a);
  foldVariantLegs({ ownerId, cid: r.cid, legs, selected: false }, a);
}
