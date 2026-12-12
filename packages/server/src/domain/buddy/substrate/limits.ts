// domain/buddy/substrate/limits — whether a workspace's next model call may run (D364).
//
// The limit is a runaway guard in D155's family: the user sets it and raises it at will, and it stops a loop nobody is
// watching, never the user. Every model call in the workspace draws on it: each turn of a build, a plain reply, a
// compaction, a session's fact extraction and the line the familiar's model says about a build's end. The chat area
// never reads it. A connection with no cost counts tokens and
// never meets a money limit.

import type { BuddyLimit, BuddyLimitStop, BuddyWorkspaceBudget } from "@orb/contracts/buddy";
import type { BuddyBranchId } from "@orb/kit/ids";
import type { BuddyStepUsage } from "../contract/loop.ts";
import { spendOf } from "./context.ts";

/** The session's limit against the usage of every model call in it. On a connection with no cost, money reads `null`. */
export function budgetOf(sessionId: BuddyBranchId, limit: BuddyLimit | null, usages: readonly BuddyStepUsage[], metered: boolean): BuddyWorkspaceBudget {
  const spend = spendOf(usages, metered);
  const usd = metered ? (limit?.usd ?? null) : null;
  const shown = limit === null || (limit.tokens === null && usd === null) ? null : { tokens: limit.tokens, usd };
  return { sessionId, limit: shown, spent: { tokens: spend.tokens, usd: spend.costUsd } };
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
