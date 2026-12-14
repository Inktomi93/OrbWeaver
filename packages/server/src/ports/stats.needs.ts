import type { RetiredSpend, RollupExtrema, RollupShift } from "@orb/contracts/stats";
import type { CharacterId, UserId } from "@orb/kit/ids";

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

export type SettleRollupExtrema<Batch, Db, Operand> = (batch: Batch, db: Db, extrema: RollupExtrema<Operand>) => void;

/** A rebuild's four row sets for one owner. */
export interface OwnerRollupRows<OwnerRow, CharacterRow, BucketRow, ModelRow> {
  readonly ownerRow: OwnerRow;
  readonly charRows: readonly CharacterRow[];
  readonly bucketRows: readonly BucketRow[];
  readonly modelRows: readonly ModelRow[];
}
