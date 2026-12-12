// domain/buddy/persistence/limits — a workspace's limit (D364). The limit belongs to the session alone: a plugin
// installed from it carries none, and a fork starts with none. What the workspace has spent is never stored as a
// total; it is the reported usage on its loop entries and its memory calls, read when it is asked for.

import type { BuddyLimit, BuddyWorkspaceBudget } from "@orb/contracts/buddy";
import type { BuddyDb } from "@orb/db";
import { buddySessionLimits } from "@orb/db/buddy-schema";
import type { BuddyBranchId, UserId } from "@orb/kit/ids";
import { and, eq } from "drizzle-orm";
import { recordUsages } from "../substrate/context.ts";
import { budgetOf, limitStopOf } from "../substrate/limits.ts";
import type { BuddyBuild } from "./builds.ts";
import { selectLatestSessionBuild } from "./builds.ts";
import { selectLoopEntries } from "./loop.ts";
import { selectMemoryCallUsages } from "./memory-calls.ts";
import type { WorkspaceOwner } from "./workspace.ts";

// The limit the user set on the session, or `null` for none.
async function selectLimit(db: BuddyDb, scope: { readonly ownerUserId: UserId; readonly branchId: BuddyBranchId }): Promise<BuddyLimit | null> {
  const rows = await db
    .select({ tokens: buddySessionLimits.tokenLimit, usd: buddySessionLimits.usdLimit })
    .from(buddySessionLimits)
    .where(and(eq(buddySessionLimits.ownerUserId, scope.ownerUserId), eq(buddySessionLimits.branchId, scope.branchId)))
    .limit(1);
  return rows[0] ?? null;
}

/** Set the session's limit, or clear it with `null`. */
export async function writeLimit(
  db: BuddyDb,
  args: { readonly owner: WorkspaceOwner; readonly branchId: BuddyBranchId; readonly limit: BuddyLimit | null; readonly at: number },
): Promise<void> {
  const { owner, branchId, limit, at } = args;
  if (limit === null) {
    await db.delete(buddySessionLimits).where(and(eq(buddySessionLimits.ownerUserId, owner.ownerUserId), eq(buddySessionLimits.branchId, branchId)));
    return;
  }
  const set = { tokenLimit: limit.tokens, usdLimit: limit.usd, updatedAt: at };
  await db
    .insert(buddySessionLimits)
    .values({ ...owner, branchId, ...set })
    .onConflictDoUpdate({ target: buddySessionLimits.branchId, set });
}

/** The session's limit against every model call in it. */
export async function workspaceBudget(db: BuddyDb, ownerUserId: UserId, sessionId: BuddyBranchId, metered: boolean): Promise<BuddyWorkspaceBudget> {
  const scope = { ownerUserId, branchId: sessionId };
  const [limit, entries, memoryCalls] = await Promise.all([
    selectLimit(db, scope),
    selectLoopEntries(db, scope),
    selectMemoryCallUsages(db, ownerUserId, sessionId),
  ]);
  return budgetOf(sessionId, limit, [...recordUsages(entries), ...memoryCalls], metered);
}

/** Whether the session has spent its limit: the one gate every model call that starts in the workspace asks before it
 *  sends. A session with no limit never has. */
export async function workspaceLimitReached(db: BuddyDb, ownerUserId: UserId, sessionId: BuddyBranchId, metered: boolean): Promise<boolean> {
  return limitStopOf(await workspaceBudget(db, ownerUserId, sessionId, metered), 0) === "reached";
}

/** The session's last build when it stopped at the limit and waits for the user to raise it, else `undefined`. */
export async function stoppedBuildOf(db: BuddyDb, ownerUserId: UserId, sessionId: BuddyBranchId): Promise<BuddyBuild | undefined> {
  const latest = await selectLatestSessionBuild(db, { ownerUserId, branchId: sessionId });
  return latest?.outcome === "capped" ? latest : undefined;
}
