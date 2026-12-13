import type { BatchHandle, DatabaseHandle } from "@orb/db/wiring";
import type { BoundStatsWrites, StatsRollupWrites } from "../contract/rebuild-from-canon.ts";

/** Bind every spend statement to one batch and the connection it commits on. */
export function bindStatsWrites(writes: StatsRollupWrites, batch: BatchHandle, db: DatabaseHandle): BoundStatsWrites {
  return {
    bumpStatsCanonVersion: (ownerId) => writes.bumpStatsCanonVersion(batch, db, ownerId),
    guardStatsCanon: (guard) => writes.guardStatsCanon(batch, db, guard),
    replaceOwnerRollups: (replace) => writes.replaceOwnerRollups(batch, db, replace),
    replaceOwnerTimeline: (replace) => writes.replaceOwnerTimeline(batch, db, replace),
    shiftStatsRollups: (shift) => writes.shiftStatsRollups(batch, db, shift),
    retireCanonSpend: (moved) => writes.retireCanonSpend(batch, db, moved),
    admitCanonSpend: (moved) => writes.admitCanonSpend(batch, db, moved),
    shiftCharacterCount: (shift) => writes.shiftCharacterCount(batch, db, shift),
    settleRollupExtrema: (extrema) => writes.settleRollupExtrema(batch, db, extrema),
  };
}
