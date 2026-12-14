import type { PrepareCanonAdmission, PrepareCanonRetirement, SettleRetainedChatRebase, ShiftCharacterCensus } from "@orb/contracts/chat";
import type { BatchHandle, DatabaseHandle } from "@orb/db/wiring";
import type { Clock } from "@orb/kit/time";
import type { PrepareCharacterCanonRetirement } from "#src/ports/character.needs.ts";
import type { StatsRollupWrites } from "./rebuild-from-canon.ts";

/** The canon-accounting ops stats fills for chat's and character's declared ports. Each joins the caller's batch. */
export interface StatsCanonWiring {
  readonly prepareCanonRetirement: PrepareCanonRetirement<BatchHandle, DatabaseHandle>;
  readonly prepareCharacterCanonRetirement: PrepareCharacterCanonRetirement<BatchHandle, DatabaseHandle>;
  readonly prepareCanonAdmission: PrepareCanonAdmission<BatchHandle, DatabaseHandle>;
  readonly shiftCharacterCensus: ShiftCharacterCensus<BatchHandle, DatabaseHandle>;
  readonly settleRetainedChatRebase: SettleRetainedChatRebase<BatchHandle, DatabaseHandle>;
}

/** What the canon wiring writes with: the clock an admission stamps the rows it recreates with, and the spend
 *  statements every write is built from. */
export interface StatsCanonWiringDeps {
  readonly now: Clock;
  readonly writes: StatsRollupWrites;
}
