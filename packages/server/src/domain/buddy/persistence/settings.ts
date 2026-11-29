// domain/buddy/persistence/settings — the buddy settings its user sets (D366), one row per agent principal. Only the
// caller's own agent id reaches these statements, and the row cascades with the agent row.

import type { BUDDY_TASK } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { buddySettings } from "@orb/db";
import type { Resolved } from "@orb/inference";
import { generationOf } from "@orb/inference";
import type { UserId } from "@orb/kit/ids";
import { eq } from "drizzle-orm";
import type { BuddyContextView } from "../contract/loop.ts";
import { contextSizeOf } from "../substrate/context.ts";

/** The context size the user set, or `null` for the default. */
export async function selectContextTokens(db: Db, agentUserId: UserId): Promise<number | null> {
  const rows = await db.select({ contextTokens: buddySettings.contextTokens }).from(buddySettings).where(eq(buddySettings.agentUserId, agentUserId));
  return rows.at(0)?.contextTokens ?? null;
}

/** Set the context size, or return it to the default with `null`. */
export async function writeContextTokens(db: Db, agentUserId: UserId, contextTokens: number | null, at: number): Promise<void> {
  if (contextTokens === null) {
    await db.delete(buddySettings).where(eq(buddySettings.agentUserId, agentUserId));
    return;
  }
  await db
    .insert(buddySettings)
    .values({ agentUserId, contextTokens, updatedAt: at })
    .onConflictDoUpdate({ target: buddySettings.agentUserId, set: { contextTokens, updatedAt: at } });
}

/** The context size a step works in: the user's setting against the resolved model's window. */
export async function contextViewOf(db: Db, agentUserId: UserId, resolved: Resolved<typeof BUDDY_TASK>): Promise<Omit<BuddyContextView, "fill">> {
  return contextSizeOf(generationOf(resolved), await selectContextTokens(db, agentUserId));
}
