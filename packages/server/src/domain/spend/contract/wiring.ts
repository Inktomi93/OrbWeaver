import type { ApplyStatsDelta, BumpStatsCanonVersion, RecordLedgerSpend } from "@orb/contracts/stats";
import type { BatchHandle, DatabaseHandle } from "@orb/db/wiring";

export interface SpendBatchWiring {
  readonly applyStatsDelta: ApplyStatsDelta<BatchHandle, DatabaseHandle>;
  readonly applyCharacterStatsDelta: ApplyStatsDelta<BatchHandle, DatabaseHandle>;
  readonly bumpStatsCanonVersion: BumpStatsCanonVersion<BatchHandle, DatabaseHandle>;
  readonly recordLedgerSpend: RecordLedgerSpend<BatchHandle, DatabaseHandle>;
}
