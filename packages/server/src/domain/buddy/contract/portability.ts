// domain/buddy/contract/portability — the buddy's backup descriptor halves and what building them takes (D362).

import type { ResolveHostPrincipalOp } from "@orb/contracts/identity";
import type { PortableEntity } from "@orb/contracts/portability";
import type {
  DeleteAgentPrincipalOp,
  FindAgentPrincipalOp,
  LoadLoginIdentityOp,
  MatchRecordedAccountOp,
  ProvisionAgentPrincipalOp,
} from "@orb/contracts/session";
import type { GetEffectiveConfigOp } from "@orb/contracts/settings";
import type { BuddyDatabaseHandle, DatabaseHandle } from "@orb/db/wiring";
import type { Clock } from "@orb/kit/time";
import type { BuddyContext } from "./service.ts";

/** The buddy's backup descriptor halves; the registry at the composition root supplies the rest. */
export interface BuddyPortabilityService extends Readonly<Pick<PortableEntity, "exportAll" | "importFile">> {}

/** What the backup halves need: both databases, the clock and the ops the hatch verb uses, so a restore mints the
 *  principal and its companion the way a hatch does, takes a buddy it minted back when a later write fails, honours the
 *  instance switch and keeps a pet sheet only when the restoring account owns it, it decodes and it is the pose grid's
 *  size; the two sessions ops that record a part's maker and decide whether the restoring account
 *  is that maker; and the account's role, which a restored draft's parse reads as the draft door's does. */
export interface BuddyPortabilityInput {
  readonly db: DatabaseHandle;
  readonly buddyDb: BuddyDatabaseHandle;
  readonly now: Clock;
  readonly getEffectiveConfig: GetEffectiveConfigOp;
  readonly provisionAgentPrincipal: ProvisionAgentPrincipalOp;
  readonly findAgentPrincipal: FindAgentPrincipalOp;
  readonly deleteAgentPrincipal: DeleteAgentPrincipalOp;
  readonly loadLoginIdentity: LoadLoginIdentityOp;
  readonly matchRecordedAccount: MatchRecordedAccountOp;
  readonly ownsImageAsset: BuddyContext["ownsImageAsset"];
  readonly readOwnedAssetBytes: BuddyContext["readOwnedAssetBytes"];
  readonly decodeRgba: BuddyContext["decodeRgba"];
  readonly resolvePrincipal: ResolveHostPrincipalOp;
  readonly allowsGlobal: BuddyContext["allowsGlobal"];
}
