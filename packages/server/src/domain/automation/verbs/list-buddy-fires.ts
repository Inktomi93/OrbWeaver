// verb: listBuddyFires — the caller's OWN familiar-authored rules' recent fire log, newest first (4573). The
// Den's answer to "did the rule my familiar made actually do anything, and what": the durable fire ledger, never
// a transcript.
//
// IT TAKES NO ID AND HAS NO GUARD, and that is the D18 single-owned posture rather than a missing check: the
// scope IS `principal.userId`, joined through the rule's own owner, so there is no other author's lane to ask
// for and nothing for a gate to refuse. The moment this verb grew an `ownerId` parameter it would need one —
// which is precisely why it does not have one.

import type { BuddyFireView } from "@orb/contracts/automation";
import type { ListBuddyFiresParams } from "../contract/params.ts";
import type { AutomationContext, AutomationService } from "../contract/service.ts";
import { listFiresForBuddyRules } from "../persistence/fires.ts";

export function createListBuddyFires(ctx: AutomationContext): AutomationService["listBuddyFires"] {
  return async ({ principal, limit }: ListBuddyFiresParams): Promise<BuddyFireView[]> => listFiresForBuddyRules(ctx.db, principal.userId, limit);
}
