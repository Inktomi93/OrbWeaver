// The statements the stats aggregator's rebuild, retirement, admission, census and settle place in their batches
// (D337): spend builds every write to its tables here, from values stats folded or from a stats-built `SQL` operand
// that is read inside the batch. Spend places an operand as an opaque value and reads no other domain's table itself.

import type { RollupMoves } from "@orb/contracts/stats";
import { DAILY_STATS_ADDITIVE_COLUMNS, MODEL_STATS_ADDITIVE_COLUMNS, RETIRED_CANON_KIND } from "@orb/contracts/stats";
import type { Db } from "@orb/db";
import { characterStats, dailyStats, modelStats, ownerStats, spendLedger, statsCanonVersions } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import { batchStmt, chunkBoundValues, chunkInsertRows } from "@orb/db/query";
import type { IdSource } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { MODEL_PROVIDER_UNKNOWN } from "@orb/kit/stats-tally";
import type { SQL } from "drizzle-orm";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type {
  GuardStatsCanon,
  MoveRetiredSpend,
  ReplaceOwnerRollups,
  ReplaceOwnerTimeline,
  SettleRollupExtrema,
  ShiftCharacterCount,
  ShiftStatsRollups,
} from "#src/ports/stats.needs.ts";
import type { CharacterStatsColumn, OwnerStatsColumn, SpendRollupRows } from "../contract/wiring.ts";

// `column = column + move` for each move; a row with no moves gets no statement.
function movedSet<K extends string>(columns: { readonly [P in K]: SQLiteColumn }, moves: RollupMoves<K>): Record<string, SQL> {
  const set: Record<string, SQL> = {};
  for (const [key, move] of Object.entries(moves) as [K, number | undefined][]) {
    if (move !== undefined) {
      set[key] = sql`${columns[key]} + ${move}`;
    }
  }
  return set;
}

/** `column = 0` for each of a grain's columns: a row where every one holds is a row the rebuild would not write. An
 *  estimated share a row predates is NULL, which holds no spend, so it reads as zero here. */
function emptied<K extends string>(columns: { readonly [P in K]: SQLiteColumn }, keys: readonly K[]): SQL[] {
  return keys.map((key) => sql`coalesce(${columns[key]}, 0) = 0`);
}

export const guardStatsCanon: GuardStatsCanon<BatchStmt[], Db> = (batch, db, { ownerId, canonVersion }): void => {
  const current = sql`COALESCE((SELECT version FROM stats_canon_versions WHERE owner_id = ${ownerId}), 0)`;
  batch.push(
    db
      .insert(statsCanonVersions)
      .values({ ownerId, version: sql`(SELECT ${current} WHERE ${current} = ${canonVersion})` })
      .onConflictDoUpdate({ target: statsCanonVersions.ownerId, set: { version: sql`excluded.version` } }),
  );
};

/** The rebuild's atomic per-owner replace. character_stats has no `ownerId` (D23), so its rows go by the owner's
 *  characters, which the batch's canon guard holds steady. owner_stats is always written, even all zeros, so freshness
 *  tells a computed-empty owner apart. */
export const replaceOwnerRollups: ReplaceOwnerRollups<BatchStmt[], Db, SpendRollupRows> = (batch, db, { ownerId, characterIds, rows }): void => {
  for (const chunk of chunkBoundValues(characterIds, 0)) {
    batch.push(db.delete(characterStats).where(inArray(characterStats.characterId, chunk)));
  }
  batch.push(
    db.delete(ownerStats).where(eq(ownerStats.ownerId, ownerId)),
    db.delete(dailyStats).where(eq(dailyStats.ownerId, ownerId)),
    db.delete(modelStats).where(eq(modelStats.ownerId, ownerId)),
    db.insert(ownerStats).values(rows.ownerRow),
  );
  for (const chunk of chunkInsertRows(characterStats, [...rows.charRows])) {
    batch.push(db.insert(characterStats).values(chunk));
  }
  for (const chunk of chunkInsertRows(dailyStats, [...rows.bucketRows])) {
    batch.push(db.insert(dailyStats).values(chunk));
  }
  for (const chunk of chunkInsertRows(modelStats, [...rows.modelRows])) {
    batch.push(db.insert(modelStats).values(chunk));
  }
};

export const replaceOwnerTimeline: ReplaceOwnerTimeline<BatchStmt[], Db, typeof dailyStats.$inferInsert> = (batch, db, { ownerId, rows }): void => {
  batch.push(db.delete(dailyStats).where(eq(dailyStats.ownerId, ownerId)));
  for (const chunk of chunkInsertRows(dailyStats, [...rows])) {
    batch.push(db.insert(dailyStats).values(chunk));
  }
};

type Shift = Parameters<ShiftStatsRollups<BatchStmt[], Db, OwnerStatsColumn, CharacterStatsColumn>>[2];

function shiftBuckets(batch: BatchStmt[], db: Db, shift: Shift, idSource: IdSource): void {
  const { ownerId, recreateAt } = shift;
  for (const { bucketStart, moves } of shift.buckets) {
    const set = movedSet(dailyStats, moves);
    if (Object.keys(set).length === 0) {
      continue;
    }
    batch.push(
      recreateAt === undefined
        ? db
            .update(dailyStats)
            .set(set)
            .where(and(eq(dailyStats.ownerId, ownerId), eq(dailyStats.bucketStart, bucketStart)))
        : db
            .insert(dailyStats)
            .values({ id: idSource.typeId(ID_PREFIX.dailyStat), ownerId, bucketStart, estimatedCostUsd: 0, ...moves, computedAt: recreateAt })
            .onConflictDoUpdate({ target: [dailyStats.ownerId, dailyStats.bucketStart], set }),
    );
  }
}

function shiftModels(batch: BatchStmt[], db: Db, shift: Shift, idSource: IdSource): void {
  const { ownerId, recreateAt } = shift;
  for (const { model, provider, moves } of shift.models) {
    const set = movedSet(modelStats, moves);
    if (Object.keys(set).length === 0) {
      continue;
    }
    const stored = provider ?? MODEL_PROVIDER_UNKNOWN;
    batch.push(
      recreateAt === undefined
        ? db
            .update(modelStats)
            .set(set)
            .where(and(eq(modelStats.ownerId, ownerId), eq(modelStats.model, model), eq(modelStats.provider, stored)))
        : db
            .insert(modelStats)
            .values({ id: idSource.typeId(ID_PREFIX.modelStat), ownerId, model, provider: stored, estimatedCostUsd: 0, ...moves, computedAt: recreateAt })
            .onConflictDoUpdate({ target: [modelStats.ownerId, modelStats.model, modelStats.provider], set }),
    );
  }
}

/** A retirement's or admission's moves. An admission recreates the timeline and model rows a retirement deleted: a
 *  recreated row holds a known zero estimated share, never NULL, since the column has no default and NULL reads as a
 *  share the row predates. */
export function createShiftStatsRollups(idSource: IdSource): ShiftStatsRollups<BatchStmt[], Db, OwnerStatsColumn, CharacterStatsColumn> {
  return (batch, db, shift): void => {
    const ownerSet = movedSet(ownerStats, shift.owner);
    if (Object.keys(ownerSet).length > 0) {
      batch.push(db.update(ownerStats).set(ownerSet).where(eq(ownerStats.ownerId, shift.ownerId)));
    }
    shiftBuckets(batch, db, shift, idSource);
    shiftModels(batch, db, shift, idSource);
    for (const { characterId, moves } of shift.characters) {
      const set = movedSet(characterStats, moves);
      if (Object.keys(set).length > 0) {
        batch.push(db.update(characterStats).set(set).where(eq(characterStats.characterId, characterId)));
      }
    }
  };
}

/** One `retired-canon` ledger row per paid sample a retirement keeps on the live rollups. */
export function createRetireCanonSpend(idSource: IdSource): MoveRetiredSpend<BatchStmt[], Db> {
  return (batch, db, { ownerId, spends }): void => {
    for (const spend of spends) {
      batch.push(
        db.insert(spendLedger).values({
          id: idSource.typeId(ID_PREFIX.spendLedger),
          ownerId,
          kind: RETIRED_CANON_KIND,
          costUsd: spend.costUsd,
          createdAt: spend.now,
          model: spend.model,
          provider: spend.model === null ? null : spend.provider,
          notional: spend.notional,
          estimated: spend.estimated,
        }),
      );
    }
  };
}

/** Retired rows are facts with no identity of their own: two with equal facts are interchangeable for every figure, so
 *  each paid sample takes away any one row that states it. The `estimated` flag is no part of that identity: a row
 *  retired before the column existed holds its default, while the sample re-derives the flag from its provenance. */
export const admitCanonSpend: MoveRetiredSpend<BatchStmt[], Db> = (batch, db, { ownerId, spends }): void => {
  for (const spend of spends) {
    const provider = spend.model === null ? null : spend.provider;
    batch.push(
      db
        .delete(spendLedger)
        .where(
          eq(
            spendLedger.id,
            sql`(SELECT ${spendLedger.id} FROM ${spendLedger} WHERE ${and(
              eq(spendLedger.ownerId, ownerId),
              eq(spendLedger.kind, RETIRED_CANON_KIND),
              eq(spendLedger.costUsd, spend.costUsd),
              eq(spendLedger.createdAt, spend.now),
              sql`${spendLedger.model} IS ${spend.model}`,
              sql`${spendLedger.provider} IS ${provider}`,
              eq(spendLedger.notional, spend.notional),
            )} ORDER BY ${spendLedger.id} LIMIT 1)`,
          ),
        ),
    );
  }
};

export const shiftCharacterCount: ShiftCharacterCount<BatchStmt[], Db, SQL> = (batch, db, { ownerId, direction, when }): void => {
  batch.push(
    batchStmt(
      db
        .update(ownerStats)
        .set({ characters: sql`${ownerStats.characters} + ${direction}` })
        .where(and(eq(ownerStats.ownerId, ownerId), when)),
    ),
  );
};

export const settleRollupExtrema: SettleRollupExtrema<BatchStmt[], Db, SQL> = (batch, db, { owners, characters }): void => {
  for (const { ownerId, firstChatAt, lastActivityAt, maxContextTokens } of owners) {
    batch.push(
      db
        .update(ownerStats)
        .set({ firstChatAt: sql`(${firstChatAt})`, lastActivityAt: sql`(${lastActivityAt})`, maxContextTokens: sql`(${maxContextTokens})` })
        .where(eq(ownerStats.ownerId, ownerId)),
      db.delete(dailyStats).where(and(eq(dailyStats.ownerId, ownerId), ...emptied(dailyStats, DAILY_STATS_ADDITIVE_COLUMNS))),
      db.delete(modelStats).where(and(eq(modelStats.ownerId, ownerId), ...emptied(modelStats, MODEL_STATS_ADDITIVE_COLUMNS))),
    );
  }
  for (const { characterId, firstChatAt, lastActivityAt, gone } of characters) {
    batch.push(
      db
        .update(characterStats)
        .set({ firstChatAt: sql`(${firstChatAt})`, lastActivityAt: sql`(${lastActivityAt})` })
        .where(eq(characterStats.characterId, characterId)),
      db.delete(characterStats).where(and(eq(characterStats.characterId, characterId), gone)),
    );
  }
};
