// verb: setGrants — the caller approves the actions their buddy may take (D60). The whole set is replaced, so the
// approval screen's state is the stored state.

import type { SetBuddyGrantsParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { replaceAgentGrants } from "../persistence/grants.ts";
import { requireCallerAgent } from "../substrate/agent.ts";

export function createSetGrants(ctx: BuddyContext): BuddyService["setGrants"] {
  return async ({ principal, actions }: SetBuddyGrantsParams) => {
    const agentUserId = await requireCallerAgent(ctx, principal.userId);
    await replaceAgentGrants(ctx.db, agentUserId, new Set(actions), ctx.now());
  };
}
