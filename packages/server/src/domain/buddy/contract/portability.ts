// domain/buddy/contract/portability — the buddy's backup descriptor halves and what building them takes (D362).

import type { PortableEntity } from "@orb/contracts/portability";
import type { FindAgentPrincipalOp, ProvisionAgentPrincipalOp } from "@orb/contracts/session";
import type { GetEffectiveConfigOp } from "@orb/contracts/settings";
import type { BuddyDatabaseHandle, DatabaseHandle } from "@orb/db/wiring";

/** The buddy's backup descriptor halves; the registry at the composition root supplies the rest. */
export interface BuddyPortabilityService extends Readonly<Pick<PortableEntity, "exportAll" | "importFile">> {}

/** What the backup halves need: both databases and the three ops the hatch verb uses, so a restore mints the
 *  principal the way a hatch does and honours the instance switch the way it does. */
export interface BuddyPortabilityInput {
  readonly db: DatabaseHandle;
  readonly buddyDb: BuddyDatabaseHandle;
  readonly getEffectiveConfig: GetEffectiveConfigOp;
  readonly provisionAgentPrincipal: ProvisionAgentPrincipalOp;
  readonly findAgentPrincipal: FindAgentPrincipalOp;
}
