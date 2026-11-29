// verb: runWorkbench — one bash script in the workbench for the caller's buddy.
//
// SECURITY: every host command the script reaches asks `canAgent` over a standing read at that moment (D60, D363).
// The `js` command runs in a plugin guest with no grants, chat or host bridge; the human, never the agent, is the
// owner whose share of the broker's Workers it draws on (D349), because the agent holds no share of its own.

import { runWorkbench } from "@orb/workbench";
import type { RunBuddyWorkbenchParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import { selectAgentGrants } from "../persistence/grants.ts";
import { readAgentStanding, requireCallerAgent } from "../substrate/agent.ts";

export function createRunWorkbench(ctx: BuddyContext): BuddyService["runWorkbench"] {
  return async ({ principal, script }: RunBuddyWorkbenchParams) => {
    const owner = principal.userId;
    const agentUserId = await requireCallerAgent(ctx, owner);
    const empty: ReadonlyMap<string, Uint8Array> = new Map();
    return await runWorkbench({
      principal: agentUserId,
      grants: async (agent, action) => ctx.canAgent(await readAgentStanding(ctx, agent, owner, selectAgentGrants(ctx.db, agent)), action),
      runGuestScript: (code) => ctx.runScript({ code, owner }),
      work: empty,
      mounts: { sdk: empty, skills: empty, examples: empty },
      script,
    });
  };
}
