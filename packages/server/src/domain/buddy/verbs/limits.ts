// domain/buddy/verbs/limits — a workspace's budget and whether its next model call may run (D364).
//
// The limit is a runaway guard in D155's family: the user sets it and raises it at will, and it stops a loop nobody is
// watching, never the user. Every model call in the workspace draws on it: each turn of a build, a plain reply and a
// compaction. The chat area never reads it. A connection with no cost counts tokens and never meets a money limit.

import type { BuddyLimitStop, BuddyWorkspaceBudget } from "@orb/contracts/buddy";
import type { UserId } from "@orb/kit/ids";
import type { BuddyContext } from "../contract/service.ts";
import type { BuddySession } from "../contract/workspace.ts";
import type { BuddyBuild } from "../persistence/builds.ts";
import { selectLatestSessionBuild } from "../persistence/builds.ts";
import { selectLimit } from "../persistence/limits.ts";
import { selectLoopEntries } from "../persistence/loop.ts";
import { recordUsages, spendOf } from "../substrate/context.ts";

/** The session's limit against everything its model calls have spent. On a connection with no cost, money reads
 *  `null`. */
export async function workspaceBudget(
  ctx: BuddyContext,
  ownerUserId: UserId,
  session: Pick<BuddySession, "id">,
  metered: boolean,
): Promise<BuddyWorkspaceBudget> {
  const scope = { ownerUserId, branchId: session.id };
  const [limit, entries] = await Promise.all([selectLimit(ctx.buddyDb, scope), selectLoopEntries(ctx.buddyDb, scope)]);
  const spend = spendOf(recordUsages(entries), metered);
  const usd = metered ? (limit?.usd ?? null) : null;
  const shown = limit === null || (limit.tokens === null && usd === null) ? null : { tokens: limit.tokens, usd };
  return { sessionId: session.id, limit: shown, spent: { tokens: spend.tokens, usd: spend.costUsd } };
}

/** The session's last build when it stopped at the limit and waits for the user to raise it, else `undefined`. */
export async function stoppedBuildOf(ctx: BuddyContext, ownerUserId: UserId, session: Pick<BuddySession, "id">): Promise<BuddyBuild | undefined> {
  const latest = await selectLatestSessionBuild(ctx.buddyDb, { ownerUserId, branchId: session.id });
  return latest?.outcome === "capped" ? latest : undefined;
}

/** Why the next model call may not run, or `null`. `reached` when the workspace has spent its limit; `warning` when
 *  the call's own input, `nextTokens`, would take it past the token limit. */
export function limitStopOf(budget: BuddyWorkspaceBudget, nextTokens: number): BuddyLimitStop["kind"] | null {
  const { limit, spent } = budget;
  if (limit === null) {
    return null;
  }
  if ((limit.tokens !== null && spent.tokens >= limit.tokens) || (limit.usd !== null && spent.usd !== null && spent.usd >= limit.usd)) {
    return "reached";
  }
  return limit.tokens !== null && spent.tokens + nextTokens > limit.tokens ? "warning" : null;
}
