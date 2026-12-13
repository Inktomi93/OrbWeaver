import type { PrepareCharacterCanonRetirement } from "@orb/contracts/character";
import type { PrepareCanonAdmission, PrepareCanonRetirement, SettleRetainedChatRebase, ShiftCharacterCensus } from "@orb/contracts/chat";
import type { BumpStatsCanonVersion } from "@orb/contracts/stats";
import type { BatchHandle, DatabaseHandle } from "@orb/db/wiring";
import type { IdSource } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";

/** The canon-accounting ops stats fills for chat's and character's declared ports. Each joins the caller's batch. */
export interface StatsCanonWiring {
  readonly prepareCanonRetirement: PrepareCanonRetirement<BatchHandle, DatabaseHandle>;
  readonly prepareCharacterCanonRetirement: PrepareCharacterCanonRetirement<BatchHandle, DatabaseHandle>;
  readonly prepareCanonAdmission: PrepareCanonAdmission<BatchHandle, DatabaseHandle>;
  readonly shiftCharacterCensus: ShiftCharacterCensus<BatchHandle, DatabaseHandle>;
  readonly settleRetainedChatRebase: SettleRetainedChatRebase<BatchHandle, DatabaseHandle>;
}

/** What the canon wiring writes with: the ids and clock its rows are minted from, and the spend ledger's canon-version
 *  bump every batch that moves canon in or out of scope ends with. */
export interface StatsCanonWiringDeps {
  readonly idSource: IdSource;
  readonly now: Clock;
  readonly bumpStatsCanonVersion: BumpStatsCanonVersion<BatchHandle, DatabaseHandle>;
}
