// verbs: provisionAgentPrincipal, findAgentPrincipal and deleteAgentPrincipal — mint, find without a mint, and delete
// the one agent principal (D60) a human owns. Sessions owns the
// `users` table, so the buddy domain reaches this through an injected op. The row is loginless by DDL
// (`users_agent_shape`) and invisible to every handle-keyed sign-in read (`persistence/users.ts`), so it never
// becomes a `Principal`. Idempotent per owner: the guarded insert writes only while the owner owns no agent.
//
// The handle is derived from the agent's own fresh id, so nobody can claim it before the mint, and the
// `users_handle_key_unique` index keeps a human from taking a look-alike after it.

import { handleSchema } from "@orb/contracts/identity";
import type { UserId } from "@orb/kit/ids";
import { getLog } from "#foundation/observability";
import type { SessionsContext, SessionsService } from "../contract/service.ts";
import { deleteAgentPrincipalRow, insertAgentPrincipal, selectAgentPrincipalId } from "../persistence/users.ts";

const AGENT_HANDLE_PREFIX = "agent-";
const AGENT_PRINCIPAL_MINTED = "AGENT_PRINCIPAL_MINTED";
const AGENT_PRINCIPAL_DELETED = "AGENT_PRINCIPAL_DELETED";
const USER_ENTITY = "user";

export function createProvisionAgentPrincipal(
  ctx: SessionsContext,
): Pick<SessionsService, "provisionAgentPrincipal" | "findAgentPrincipal" | "deleteAgentPrincipal"> {
  async function findAgentPrincipal(ownerUserId: UserId): Promise<UserId | null> {
    return (await selectAgentPrincipalId(ctx.db, ownerUserId)) ?? null;
  }
  async function provisionAgentPrincipal(ownerUserId: UserId): Promise<UserId | null> {
    const existing = await selectAgentPrincipalId(ctx.db, ownerUserId);
    if (existing !== undefined) {
      return existing;
    }
    const id = ctx.idSource.userId();
    const at = ctx.now();
    await insertAgentPrincipal(ctx.db, { id, handle: handleSchema.parse(`${AGENT_HANDLE_PREFIX}${id}`), ownerUserId, at });
    // The re-read is the result: a concurrent mint's row, or none when the owner is not an enabled human.
    const settled = (await selectAgentPrincipalId(ctx.db, ownerUserId)) ?? null;
    if (settled === id) {
      getLog(ctx.logger).info({ ownerUserId, agentUserId: id }, "user: minted agent principal");
      await ctx.audit({ actorUserId: ownerUserId, action: AGENT_PRINCIPAL_MINTED, entityType: USER_ENTITY, entityId: id }, at);
    }
    return settled;
  }
  async function deleteAgentPrincipal(ownerUserId: UserId): Promise<UserId | null> {
    const deleted = (await deleteAgentPrincipalRow(ctx.db, ownerUserId)) ?? null;
    if (deleted !== null) {
      getLog(ctx.logger).info({ ownerUserId, agentUserId: deleted }, "user: deleted agent principal");
      await ctx.audit({ actorUserId: ownerUserId, action: AGENT_PRINCIPAL_DELETED, entityType: USER_ENTITY, entityId: deleted }, ctx.now());
    }
    return deleted;
  }
  return { provisionAgentPrincipal, findAgentPrincipal, deleteAgentPrincipal };
}
