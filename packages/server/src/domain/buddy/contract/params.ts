// domain/buddy/contract/params — every verb's params. A verb takes only its caller: the buddy's user is the only
// user any buddy verb acts for (D60), so no verb carries a target user id.

import type { Principal } from "@orb/contracts/identity";

export interface HatchBuddyParams {
  readonly principal: Principal;
}
