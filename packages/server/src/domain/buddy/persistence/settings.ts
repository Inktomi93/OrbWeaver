// domain/buddy/persistence/settings — the buddy settings its user sets (D366), one row per agent principal. Only the
// caller's own agent id reaches these statements, and the row cascades with the agent row.

import type { Db } from "@orb/db";
import { buddySettings } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import { eq } from "drizzle-orm";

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
