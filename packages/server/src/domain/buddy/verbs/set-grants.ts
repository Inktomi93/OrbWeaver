// verbs: setGrants and grants — the caller approves the actions their buddy may take (D60) and reads what they approved.
// The whole set is replaced, so the approval screen's state is the stored state. Both act on the caller's own agent
// principal only; no door names another user's.

import type { AgentAction } from "@orb/contracts/identity";
import { AGENT_ACTIONS } from "@orb/contracts/identity";
import type { ListBuddySessionsParams, SetBuddyGrantsParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { replaceAgentGrants, selectAgentGrants } from "../persistence/grants.ts";
import { requireCallerAgent } from "../substrate/agent.ts";

export function createSetGrants(ctx: BuddyContext): BuddyService["setGrants"] {
  return async ({ principal, actions }: SetBuddyGrantsParams) => {
    const agentUserId = await requireCallerAgent(ctx, principal.userId);
    await replaceAgentGrants(ctx.db, agentUserId, new Set(actions), ctx.now());
  };
}

export function createGrants(ctx: BuddyContext): BuddyService["grants"] {
  return async ({ principal }: ListBuddySessionsParams): Promise<readonly AgentAction[]> => {
    const agentUserId = await requireCallerAgent(ctx, principal.userId);
    const granted = await selectAgentGrants(ctx.db, agentUserId);
    // The tuple's order, so the answer does not depend on row order.
    return AGENT_ACTIONS.filter((action) => granted.has(action));
  };
}
