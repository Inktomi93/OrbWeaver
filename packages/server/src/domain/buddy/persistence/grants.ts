// domain/buddy/persistence/grants — the agent's approved actions (`agent_grants`, D60). The caller names the agent
// it resolved for its own user, so no read here takes another user's agent.

import type { AgentAction } from "@orb/contracts/identity";
import type { Db } from "@orb/db";
import { agentGrants } from "@orb/db";
import { batchMany } from "@orb/db/query";
import type { UserId } from "@orb/kit/ids";
import { eq } from "drizzle-orm";

export async function selectAgentGrants(db: Db, agentUserId: UserId): Promise<ReadonlySet<AgentAction>> {
  const rows = await db.select({ action: agentGrants.action }).from(agentGrants).where(eq(agentGrants.agentUserId, agentUserId));
  return new Set(rows.map(({ action }) => action));
}

/** Replace the whole grant set in one batch, so a reader never sees a half-written set. */
export async function replaceAgentGrants(db: Db, agentUserId: UserId, actions: ReadonlySet<AgentAction>, at: number): Promise<void> {
  const clear = db.delete(agentGrants).where(eq(agentGrants.agentUserId, agentUserId));
  const rows = [...actions].map((action) => ({ agentUserId, action, grantedAt: at }));
  await db.batch(batchMany(rows.length === 0 ? [clear] : [clear, db.insert(agentGrants).values(rows)]));
}
