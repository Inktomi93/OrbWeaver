// domain/buddy/contract/portability — the buddy's backup descriptor halves and what building them takes (D362).

import type { PortableEntity } from "@orb/contracts/portability";
import type { FindAgentPrincipalOp, LoadLoginIdentityOp, MatchRecordedAccountOp, ProvisionAgentPrincipalOp } from "@orb/contracts/session";
import type { GetEffectiveConfigOp } from "@orb/contracts/settings";
import type { BuddyDatabaseHandle, DatabaseHandle } from "@orb/db/wiring";
import type { Clock } from "@orb/kit/time";

/** The buddy's backup descriptor halves; the registry at the composition root supplies the rest. */
export interface BuddyPortabilityService extends Readonly<Pick<PortableEntity, "exportAll" | "importFile">> {}

/** What the backup halves need: both databases, the clock and the three ops the hatch verb uses, so a restore mints
 *  the principal and its companion the way a hatch does and honours the instance switch the way it does, and the two sessions ops that
 *  record a part's maker and decide whether the restoring account is that maker. */
export interface BuddyPortabilityInput {
  readonly db: DatabaseHandle;
  readonly buddyDb: BuddyDatabaseHandle;
  readonly now: Clock;
  readonly getEffectiveConfig: GetEffectiveConfigOp;
  readonly provisionAgentPrincipal: ProvisionAgentPrincipalOp;
  readonly findAgentPrincipal: FindAgentPrincipalOp;
  readonly loadLoginIdentity: LoadLoginIdentityOp;
  readonly matchRecordedAccount: MatchRecordedAccountOp;
}
