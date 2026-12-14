import type { characterStats, dailyStats, modelStats, ownerStats } from "@orb/db";
import type { BatchHandle, DatabaseHandle } from "@orb/db/wiring";
import type { SQL } from "drizzle-orm";
import type { ApplyStatsDelta, BumpStatsCanonVersion, RecordLedgerSpend } from "#src/ports/spend.ts";
import type {
  GuardStatsCanon,
  MoveRetiredSpend,
  OwnerRollupRows,
  ReplaceOwnerRollups,
  ReplaceOwnerTimeline,
  SettleRollupExtrema,
  ShiftCharacterCount,
  ShiftStatsRollups,
} from "#src/ports/stats.needs.ts";

type Movable<Row> = { [K in keyof Row]-?: NonNullable<Row[K]> extends number ? K & string : never }[keyof Row];

/** The owner columns a shift may move. */
export type OwnerStatsColumn = Movable<typeof ownerStats.$inferSelect>;
/** The character columns a shift may move. */
export type CharacterStatsColumn = Movable<typeof characterStats.$inferSelect>;

/** A rebuild's rows, in the spend tables' insert shapes. */
export type SpendRollupRows = OwnerRollupRows<
  typeof ownerStats.$inferInsert,
  typeof characterStats.$inferInsert,
  typeof dailyStats.$inferInsert,
  typeof modelStats.$inferInsert
>;

export interface SpendBatchWiring {
  readonly applyStatsDelta: ApplyStatsDelta<BatchHandle, DatabaseHandle>;
  readonly applyCharacterStatsDelta: ApplyStatsDelta<BatchHandle, DatabaseHandle>;
  readonly bumpStatsCanonVersion: BumpStatsCanonVersion<BatchHandle, DatabaseHandle>;
  readonly recordLedgerSpend: RecordLedgerSpend<BatchHandle, DatabaseHandle>;
}

/** The statements spend builds for the stats aggregator's rebuild, retirement, admission, census and settle (D337). */
export interface SpendRollupWiring {
  readonly bumpStatsCanonVersion: BumpStatsCanonVersion<BatchHandle, DatabaseHandle>;
  readonly guardStatsCanon: GuardStatsCanon<BatchHandle, DatabaseHandle>;
  readonly replaceOwnerRollups: ReplaceOwnerRollups<BatchHandle, DatabaseHandle, SpendRollupRows>;
  readonly replaceOwnerTimeline: ReplaceOwnerTimeline<BatchHandle, DatabaseHandle, typeof dailyStats.$inferInsert>;
  readonly shiftStatsRollups: ShiftStatsRollups<BatchHandle, DatabaseHandle, OwnerStatsColumn, CharacterStatsColumn>;
  readonly retireCanonSpend: MoveRetiredSpend<BatchHandle, DatabaseHandle>;
  readonly admitCanonSpend: MoveRetiredSpend<BatchHandle, DatabaseHandle>;
  readonly shiftCharacterCount: ShiftCharacterCount<BatchHandle, DatabaseHandle, SQL>;
  readonly settleRollupExtrema: SettleRollupExtrema<BatchHandle, DatabaseHandle, SQL>;
}
