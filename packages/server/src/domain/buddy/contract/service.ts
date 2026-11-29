// domain/buddy/contract/service — the typed surface. The buddy is a companion each user may hatch; its principal is
// a D60 agent `users` row owned by that user. Sessions owns the `users` table, so the mint arrives as an injected op.

import type { ProvisionAgentPrincipalOp } from "@orb/contracts/session";
import type { GetEffectiveConfigOp } from "@orb/contracts/settings";
import type { HatchBuddyParams } from "./params.ts";

/** The DI bundle the verbs close over, wired at the composition root. */
export interface BuddyContext {
  /** The instance switch lives here (`EffectiveAppConfig.buddyEnabled`), read fresh per call. */
  readonly getEffectiveConfig: GetEffectiveConfigOp;
  readonly provisionAgentPrincipal: ProvisionAgentPrincipalOp;
}

export interface BuddyService {
  /** Opt the caller in: mint their buddy's agent principal, or keep the one they have. The caller is the only
   *  target, so no user reaches another user's buddy through this verb.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled` while the instance switch is off; nothing is written. */
  readonly hatch: (params: HatchBuddyParams) => Promise<void>;
}
