// The live write path: turns one per-canon-write `StatsDelta` into UPSERT-increment statements for the four
// rollup tables, pushed into the caller's existing batch so the rollups commit atomically with the canon
// write. Not a service verb; injected into chat's composition root.
//
// Correctness contract: `applyStatsDelta` over a turn's canon change must equal a fresh `reconcileStats`
// rebuild over the same canon, column-for-column. Each call site computes the delta as the change its write
// makes; negative increments are legal (a delete).
//
// Two merge modes: additive `col = col + excluded.col` for every monotonic counter/sum; extrema MIN/MAX for
// `firstChatAt`/`lastActivityAt`/`maxContextTokens`/`computedAt` (not additive — merges so a re-rolled turn
// doesn't double-count).
//
// character_stats has no ownerId (owner derives via characterId→characters.ownerId), so its conflict
// target is the `characterId` unique index.
//
// THE ROOM COUNT IS GRAIN-SPLIT: `character_stats.chats` reads `delta.characterChats` and
// `owner_stats.chats` reads `delta.chats`. They are the same event counted at two grains — one room with N
// character seats is +1 to the owner's library and +1 to EACH seat's census — and one shared field made the
// second seat uncountable without inflating the owner. Same shape as the `daily*`/`model*` slices.

import type { StatsDelta } from "@orb/contracts/stats";
import type { Db } from "@orb/db";
import { characterStats, dailyStats, modelStats, ownerStats, statsCanonVersions } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import { batchStmt } from "@orb/db/query";
import type { IdSource } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { MODEL_PROVIDER_UNKNOWN } from "@orb/kit/stats-tally";
import { sql } from "drizzle-orm";
import type { BumpStatsCanonVersion } from "#src/ports/spend.ts";

// The model_stats "(unknown)" provider sentinel. Not null so the (owner, model, provider) unique never
// splits on a null; must match `@orb/kit/stats-tally.modelKey` and the read-side keys.

/** Coalesce an absent increment to 0 (the delta is a sparse patch — an omitted field is "no change"). */
const n = (v: number | undefined): number => v ?? 0;

/** Push the four UPSERT-increment statements into the caller's batch array (appends; returns nothing — the
 *  caller commits the batch atomically with its canon write). */
// The rebuild streams without holding a transaction. This monotonic owner token is the relation-bound
// retry fence: it commits in the caller's canon batch, cannot collide on a wall-clock timestamp, and
// survives reconcile's owner_stats replacement. Some canon writes have no honest incremental rollup delta,
// so the fence is a standalone op rather than a fake all-zero StatsDelta.
export const bumpStatsCanonVersion: BumpStatsCanonVersion<BatchStmt[], Db> = (batch, db, ownerId): void => {
  batch.push(
    batchStmt(
      db
        .insert(statsCanonVersions)
        .values({ ownerId, version: 1 })
        .onConflictDoUpdate({
          target: statsCanonVersions.ownerId,
          set: { version: sql`${statsCanonVersions.version} + 1` },
        }),
    ),
  );
};

function appendCharacterStatsDelta(batch: BatchStmt[], db: Db, delta: StatsDelta, idSource: IdSource): void {
  const lastAt = delta.lastAt ?? null;
  const firstAt = delta.firstAt ?? null;
  // character_stats (skipped for a null character): no ownerId, conflict on the characterId unique index.
  if (delta.characterId !== null) {
    batch.push(
      batchStmt(
        db
          .insert(characterStats)
          .values({
            id: idSource.typeId(ID_PREFIX.characterStat),
            characterId: delta.characterId,
            chats: n(delta.characterChats),
            userTurns: n(delta.userTurns),
            assistantTurns: n(delta.assistantTurns),
            systemTurns: n(delta.systemTurns),
            swipes: n(delta.swipes),
            userWords: n(delta.userWords),
            assistantWords: n(delta.assistantWords),
            swipeWords: n(delta.swipeWords),
            tokensIn: n(delta.tokensIn),
            tokensOut: n(delta.tokensOut),
            tokensInMeasuredSamples: n(delta.tokensInMeasuredSamples),
            tokensInEstimatedSamples: n(delta.tokensInEstimatedSamples),
            tokensOutMeasuredSamples: n(delta.tokensOutMeasuredSamples),
            tokensOutEstimatedSamples: n(delta.tokensOutEstimatedSamples),
            costUsd: n(delta.costUsd),
            costSamples: n(delta.costSamples),
            notionalCostSamples: n(delta.notionalCostSamples),
            estimatedCostUsd: n(delta.estimatedCostUsd),
            genTimeMs: n(delta.genTimeMs),
            genSamples: n(delta.genSamples),
            reasoningGenerations: n(delta.reasoningGenerations),
            reasoningMs: n(delta.reasoningMs),
            activeIdxSum: n(delta.activeIdxSum),
            variantMessages: n(delta.variantMessages),
            forkedChats: n(delta.characterForkedChats),
            contentChars: n(delta.contentChars),
            firstChatAt: firstAt,
            lastActivityAt: lastAt,
            computedAt: delta.now,
          })
          .onConflictDoUpdate({
            target: characterStats.characterId,
            set: {
              chats: sql`${characterStats.chats} + excluded.chats`,
              userTurns: sql`${characterStats.userTurns} + excluded.user_turns`,
              assistantTurns: sql`${characterStats.assistantTurns} + excluded.assistant_turns`,
              systemTurns: sql`${characterStats.systemTurns} + excluded.system_turns`,
              swipes: sql`${characterStats.swipes} + excluded.swipes`,
              userWords: sql`${characterStats.userWords} + excluded.user_words`,
              assistantWords: sql`${characterStats.assistantWords} + excluded.assistant_words`,
              swipeWords: sql`${characterStats.swipeWords} + excluded.swipe_words`,
              tokensIn: sql`${characterStats.tokensIn} + excluded.tokens_in`,
              tokensOut: sql`${characterStats.tokensOut} + excluded.tokens_out`,
              tokensInMeasuredSamples: sql`${characterStats.tokensInMeasuredSamples} + excluded.tokens_in_measured_samples`,
              tokensInEstimatedSamples: sql`${characterStats.tokensInEstimatedSamples} + excluded.tokens_in_estimated_samples`,
              tokensOutMeasuredSamples: sql`${characterStats.tokensOutMeasuredSamples} + excluded.tokens_out_measured_samples`,
              tokensOutEstimatedSamples: sql`${characterStats.tokensOutEstimatedSamples} + excluded.tokens_out_estimated_samples`,
              costUsd: sql`${characterStats.costUsd} + excluded.cost_usd`,
              costSamples: sql`${characterStats.costSamples} + excluded.cost_samples`,
              notionalCostSamples: sql`${characterStats.notionalCostSamples} + excluded.notional_cost_samples`,
              estimatedCostUsd: sql`${characterStats.estimatedCostUsd} + excluded.estimated_cost_usd`,
              genTimeMs: sql`${characterStats.genTimeMs} + excluded.gen_time_ms`,
              genSamples: sql`${characterStats.genSamples} + excluded.gen_samples`,
              reasoningGenerations: sql`${characterStats.reasoningGenerations} + excluded.reasoning_generations`,
              reasoningMs: sql`${characterStats.reasoningMs} + excluded.reasoning_ms`,
              activeIdxSum: sql`${characterStats.activeIdxSum} + excluded.active_idx_sum`,
              variantMessages: sql`${characterStats.variantMessages} + excluded.variant_messages`,
              forkedChats: sql`${characterStats.forkedChats} + excluded.forked_chats`,
              contentChars: sql`${characterStats.contentChars} + excluded.content_chars`,
              // MIN(firstChatAt) / MAX(lastActivityAt) — keep the extreme non-null.
              firstChatAt: sql`MIN(COALESCE(${characterStats.firstChatAt}, excluded.first_chat_at), COALESCE(excluded.first_chat_at, ${characterStats.firstChatAt}))`,
              lastActivityAt: sql`MAX(COALESCE(${characterStats.lastActivityAt}, excluded.last_activity_at), COALESCE(excluded.last_activity_at, ${characterStats.lastActivityAt}))`,
              computedAt: sql`MAX(${characterStats.computedAt}, excluded.computed_at)`,
            },
          }),
      ),
    );
  }
}

/** Rebase a retained voice without changing the unchanged owner, timeline or model grains. */
export function applyCharacterStatsDelta(batch: BatchStmt[], db: Db, delta: StatsDelta, idSource: IdSource): void {
  if (delta.characterId === null) {
    return;
  }
  bumpStatsCanonVersion(batch, db, delta.ownerId);
  appendCharacterStatsDelta(batch, db, delta, idSource);
}

export function applyStatsDelta(batch: BatchStmt[], db: Db, delta: StatsDelta, idSource: IdSource): void {
  const lastAt = delta.lastAt ?? null;
  const firstAt = delta.firstAt ?? null;
  const maxCtx = delta.maxContextTokens ?? null;

  bumpStatsCanonVersion(batch, db, delta.ownerId);

  appendCharacterStatsDelta(batch, db, delta, idSource);

  // owner_stats always writes (even all-zeros, so the row stays present for freshness). Natural PK on
  // ownerId; `characters` bumps only on the first chat for a character.
  batch.push(
    batchStmt(
      db
        .insert(ownerStats)
        .values({
          ownerId: delta.ownerId,
          characters: delta.newCharacter === true ? 1 : 0,
          chats: n(delta.chats),
          userTurns: n(delta.userTurns),
          assistantTurns: n(delta.assistantTurns),
          systemTurns: n(delta.systemTurns),
          swipes: n(delta.swipes),
          userWords: n(delta.userWords),
          assistantWords: n(delta.assistantWords),
          swipeWords: n(delta.swipeWords),
          tokensIn: n(delta.tokensIn),
          tokensOut: n(delta.tokensOut),
          tokensInMeasuredSamples: n(delta.tokensInMeasuredSamples),
          tokensInEstimatedSamples: n(delta.tokensInEstimatedSamples),
          tokensOutMeasuredSamples: n(delta.tokensOutMeasuredSamples),
          tokensOutEstimatedSamples: n(delta.tokensOutEstimatedSamples),
          costUsd: n(delta.costUsd),
          costSamples: n(delta.costSamples),
          notionalCostSamples: n(delta.notionalCostSamples),
          estimatedCostUsd: n(delta.estimatedCostUsd),
          genTimeMs: n(delta.genTimeMs),
          genSamples: n(delta.genSamples),
          reasoningGenerations: n(delta.reasoningGenerations),
          reasoningMs: n(delta.reasoningMs),
          activeIdxSum: n(delta.activeIdxSum),
          variantMessages: n(delta.variantMessages),
          forkedChats: n(delta.forkedChats),
          contentChars: n(delta.contentChars),
          cacheReadTokens: n(delta.cacheReadTokens),
          cacheWriteTokens: n(delta.cacheWriteTokens),
          maxContextTokens: maxCtx,
          firstChatAt: firstAt,
          lastActivityAt: lastAt,
          computedAt: delta.now,
        })
        .onConflictDoUpdate({
          target: ownerStats.ownerId,
          set: {
            characters: sql`${ownerStats.characters} + excluded.characters`,
            chats: sql`${ownerStats.chats} + excluded.chats`,
            userTurns: sql`${ownerStats.userTurns} + excluded.user_turns`,
            assistantTurns: sql`${ownerStats.assistantTurns} + excluded.assistant_turns`,
            systemTurns: sql`${ownerStats.systemTurns} + excluded.system_turns`,
            swipes: sql`${ownerStats.swipes} + excluded.swipes`,
            userWords: sql`${ownerStats.userWords} + excluded.user_words`,
            assistantWords: sql`${ownerStats.assistantWords} + excluded.assistant_words`,
            swipeWords: sql`${ownerStats.swipeWords} + excluded.swipe_words`,
            tokensIn: sql`${ownerStats.tokensIn} + excluded.tokens_in`,
            tokensOut: sql`${ownerStats.tokensOut} + excluded.tokens_out`,
            tokensInMeasuredSamples: sql`${ownerStats.tokensInMeasuredSamples} + excluded.tokens_in_measured_samples`,
            tokensInEstimatedSamples: sql`${ownerStats.tokensInEstimatedSamples} + excluded.tokens_in_estimated_samples`,
            tokensOutMeasuredSamples: sql`${ownerStats.tokensOutMeasuredSamples} + excluded.tokens_out_measured_samples`,
            tokensOutEstimatedSamples: sql`${ownerStats.tokensOutEstimatedSamples} + excluded.tokens_out_estimated_samples`,
            costUsd: sql`${ownerStats.costUsd} + excluded.cost_usd`,
            costSamples: sql`${ownerStats.costSamples} + excluded.cost_samples`,
            notionalCostSamples: sql`${ownerStats.notionalCostSamples} + excluded.notional_cost_samples`,
            estimatedCostUsd: sql`${ownerStats.estimatedCostUsd} + excluded.estimated_cost_usd`,
            genTimeMs: sql`${ownerStats.genTimeMs} + excluded.gen_time_ms`,
            genSamples: sql`${ownerStats.genSamples} + excluded.gen_samples`,
            reasoningGenerations: sql`${ownerStats.reasoningGenerations} + excluded.reasoning_generations`,
            reasoningMs: sql`${ownerStats.reasoningMs} + excluded.reasoning_ms`,
            activeIdxSum: sql`${ownerStats.activeIdxSum} + excluded.active_idx_sum`,
            variantMessages: sql`${ownerStats.variantMessages} + excluded.variant_messages`,
            forkedChats: sql`${ownerStats.forkedChats} + excluded.forked_chats`,
            contentChars: sql`${ownerStats.contentChars} + excluded.content_chars`,
            cacheReadTokens: sql`${ownerStats.cacheReadTokens} + excluded.cache_read_tokens`,
            cacheWriteTokens: sql`${ownerStats.cacheWriteTokens} + excluded.cache_write_tokens`,
            maxContextTokens: sql`MAX(COALESCE(${ownerStats.maxContextTokens}, excluded.max_context_tokens), COALESCE(excluded.max_context_tokens, ${ownerStats.maxContextTokens}))`,
            firstChatAt: sql`MIN(COALESCE(${ownerStats.firstChatAt}, excluded.first_chat_at), COALESCE(excluded.first_chat_at, ${ownerStats.firstChatAt}))`,
            lastActivityAt: sql`MAX(COALESCE(${ownerStats.lastActivityAt}, excluded.last_activity_at), COALESCE(excluded.last_activity_at, ${ownerStats.lastActivityAt}))`,
            computedAt: sql`MAX(${ownerStats.computedAt}, excluded.computed_at)`,
          },
        }),
    ),
  );

  // daily_stats always writes. Daily tokens credit the message stream only — a swipe bumps
  // the bucket's swipes/genTimeMs but not its tokens.
  batch.push(
    batchStmt(
      db
        .insert(dailyStats)
        .values({
          id: idSource.typeId(ID_PREFIX.dailyStat),
          ownerId: delta.ownerId,
          bucketStart: delta.bucketStart,
          chatsCreated: n(delta.chatsCreated),
          userTurns: n(delta.userTurns),
          assistantTurns: n(delta.assistantTurns),
          systemTurns: n(delta.systemTurns),
          swipes: n(delta.swipes),
          userWords: n(delta.userWords),
          assistantWords: n(delta.assistantWords),
          tokensIn: n(delta.dailyTokensIn),
          tokensOut: n(delta.dailyTokensOut),
          tokensInMeasuredSamples: n(delta.dailyTokensInMeasuredSamples),
          tokensInEstimatedSamples: n(delta.dailyTokensInEstimatedSamples),
          tokensOutMeasuredSamples: n(delta.dailyTokensOutMeasuredSamples),
          tokensOutEstimatedSamples: n(delta.dailyTokensOutEstimatedSamples),
          costUsd: n(delta.costUsd),
          costSamples: n(delta.costSamples),
          notionalCostSamples: n(delta.notionalCostSamples),
          estimatedCostUsd: n(delta.estimatedCostUsd),
          genTimeMs: n(delta.genTimeMs),
          computedAt: delta.now,
        })
        .onConflictDoUpdate({
          target: [dailyStats.ownerId, dailyStats.bucketStart],
          set: {
            chatsCreated: sql`${dailyStats.chatsCreated} + excluded.chats_created`,
            userTurns: sql`${dailyStats.userTurns} + excluded.user_turns`,
            assistantTurns: sql`${dailyStats.assistantTurns} + excluded.assistant_turns`,
            systemTurns: sql`${dailyStats.systemTurns} + excluded.system_turns`,
            swipes: sql`${dailyStats.swipes} + excluded.swipes`,
            userWords: sql`${dailyStats.userWords} + excluded.user_words`,
            assistantWords: sql`${dailyStats.assistantWords} + excluded.assistant_words`,
            tokensIn: sql`${dailyStats.tokensIn} + excluded.tokens_in`,
            tokensOut: sql`${dailyStats.tokensOut} + excluded.tokens_out`,
            tokensInMeasuredSamples: sql`${dailyStats.tokensInMeasuredSamples} + excluded.tokens_in_measured_samples`,
            tokensInEstimatedSamples: sql`${dailyStats.tokensInEstimatedSamples} + excluded.tokens_in_estimated_samples`,
            tokensOutMeasuredSamples: sql`${dailyStats.tokensOutMeasuredSamples} + excluded.tokens_out_measured_samples`,
            tokensOutEstimatedSamples: sql`${dailyStats.tokensOutEstimatedSamples} + excluded.tokens_out_estimated_samples`,
            costUsd: sql`${dailyStats.costUsd} + excluded.cost_usd`,
            costSamples: sql`${dailyStats.costSamples} + excluded.cost_samples`,
            notionalCostSamples: sql`${dailyStats.notionalCostSamples} + excluded.notional_cost_samples`,
            estimatedCostUsd: sql`${dailyStats.estimatedCostUsd} + excluded.estimated_cost_usd`,
            genTimeMs: sql`${dailyStats.genTimeMs} + excluded.gen_time_ms`,
            computedAt: sql`MAX(${dailyStats.computedAt}, excluded.computed_at)`,
          },
        }),
    ),
  );

  // model_stats (skipped for a null model). provider coalesces to the "(unknown)" sentinel.
  if (delta.model !== null) {
    batch.push(
      batchStmt(
        db
          .insert(modelStats)
          .values({
            id: idSource.typeId(ID_PREFIX.modelStat),
            ownerId: delta.ownerId,
            model: delta.model,
            provider: delta.provider ?? MODEL_PROVIDER_UNKNOWN,
            generations: n(delta.modelGenerations),
            tokensIn: n(delta.modelTokensIn),
            tokensOut: n(delta.modelTokensOut),
            tokensInMeasuredSamples: n(delta.modelTokensInMeasuredSamples),
            tokensInEstimatedSamples: n(delta.modelTokensInEstimatedSamples),
            tokensOutMeasuredSamples: n(delta.modelTokensOutMeasuredSamples),
            tokensOutEstimatedSamples: n(delta.modelTokensOutEstimatedSamples),
            genTimeMs: n(delta.modelGenTimeMs),
            genSamples: n(delta.modelGenSamples),
            reasoningGenerations: n(delta.modelReasoningGenerations),
            reasoningMs: n(delta.modelReasoningMs),
            costUsd: n(delta.modelCostUsd),
            costSamples: n(delta.modelCostSamples),
            notionalCostSamples: n(delta.modelNotionalCostSamples),
            estimatedCostUsd: n(delta.modelEstimatedCostUsd),
            cacheReadTokens: n(delta.modelCacheReadTokens),
            cacheWriteTokens: n(delta.modelCacheWriteTokens),
            computedAt: delta.now,
          })
          .onConflictDoUpdate({
            target: [modelStats.ownerId, modelStats.model, modelStats.provider],
            set: {
              generations: sql`${modelStats.generations} + excluded.generations`,
              tokensIn: sql`${modelStats.tokensIn} + excluded.tokens_in`,
              tokensOut: sql`${modelStats.tokensOut} + excluded.tokens_out`,
              tokensInMeasuredSamples: sql`${modelStats.tokensInMeasuredSamples} + excluded.tokens_in_measured_samples`,
              tokensInEstimatedSamples: sql`${modelStats.tokensInEstimatedSamples} + excluded.tokens_in_estimated_samples`,
              tokensOutMeasuredSamples: sql`${modelStats.tokensOutMeasuredSamples} + excluded.tokens_out_measured_samples`,
              tokensOutEstimatedSamples: sql`${modelStats.tokensOutEstimatedSamples} + excluded.tokens_out_estimated_samples`,
              genTimeMs: sql`${modelStats.genTimeMs} + excluded.gen_time_ms`,
              genSamples: sql`${modelStats.genSamples} + excluded.gen_samples`,
              reasoningGenerations: sql`${modelStats.reasoningGenerations} + excluded.reasoning_generations`,
              reasoningMs: sql`${modelStats.reasoningMs} + excluded.reasoning_ms`,
              costUsd: sql`${modelStats.costUsd} + excluded.cost_usd`,
              costSamples: sql`${modelStats.costSamples} + excluded.cost_samples`,
              notionalCostSamples: sql`${modelStats.notionalCostSamples} + excluded.notional_cost_samples`,
              estimatedCostUsd: sql`${modelStats.estimatedCostUsd} + excluded.estimated_cost_usd`,
              cacheReadTokens: sql`${modelStats.cacheReadTokens} + excluded.cache_read_tokens`,
              cacheWriteTokens: sql`${modelStats.cacheWriteTokens} + excluded.cache_write_tokens`,
              computedAt: sql`MAX(${modelStats.computedAt}, excluded.computed_at)`,
            },
          }),
      ),
    );
  }
}
