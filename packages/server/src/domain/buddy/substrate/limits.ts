// domain/buddy/substrate/limits — a project's budget and whether its build may take its next step (D364).
//
// The limit is a runaway guard in D155's family: the user sets it and raises it at will, and it stops a build nobody is
// watching, never the user. It applies to workspace builds only; a chat turn never reads it. A connection with no cost
// counts tokens and never meets a money limit.

import type { BuddyLimitStop, BuddyProjectBudget, BuddyProjectKey } from "@orb/contracts/buddy";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import type { BuddyContext } from "../contract/service.ts";
import type { BuddySession } from "../contract/workspace.ts";
import type { BuddyBuild } from "../persistence/builds.ts";
import { selectLatestSessionBuild } from "../persistence/builds.ts";
import { selectLimit, selectProjectUsages } from "../persistence/limits.ts";
import type { WorkspaceOwner } from "../persistence/workspace.ts";
import { selectSnapshotFiles } from "../persistence/workspace.ts";
import { manifestIdentityOf } from "./bundle.ts";
import { spendOf } from "./context.ts";

/** The project a build of `session` draws on now: its head manifest's slug, or the session before it holds one. */
export async function headSlugOf(ctx: BuddyContext, ownerUserId: WorkspaceOwner["ownerUserId"], session: BuddySession): Promise<string | null> {
  const files = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, session.headSnapshotId);
  return manifestIdentityOf(files.get(PLUGIN_MANIFEST_ENTRY))?.id ?? null;
}

/** The project a session's limit reads and writes: a build stopped at its limit waits on the project it drew on, and
 *  otherwise the head's project applies. `stopped` is that build, which a raised limit continues. */
export async function sessionProjectOf(
  ctx: BuddyContext,
  ownerUserId: WorkspaceOwner["ownerUserId"],
  session: BuddySession,
): Promise<{ readonly key: BuddyProjectKey; readonly stopped: BuddyBuild | undefined }> {
  const latest = await selectLatestSessionBuild(ctx.buddyDb, { ownerUserId, branchId: session.id });
  const stopped = latest?.outcome === "capped" ? latest : undefined;
  const slug = stopped === undefined ? await headSlugOf(ctx, ownerUserId, session) : stopped.pluginSlug;
  return { key: projectKeyOf(slug, session), stopped };
}

/** The key a build with `pluginSlug` in `session` draws on. */
export function projectKeyOf(pluginSlug: string | null, session: Pick<BuddySession, "id">): BuddyProjectKey {
  return pluginSlug === null ? { sessionId: session.id } : { slug: pluginSlug };
}

/** The project's limit against everything its builds have spent. On a connection with no cost, money reads `null`. */
export async function projectBudget(
  ctx: BuddyContext,
  ownerUserId: WorkspaceOwner["ownerUserId"],
  key: BuddyProjectKey,
  metered: boolean,
): Promise<BuddyProjectBudget> {
  const [limit, usages] = await Promise.all([selectLimit(ctx.db, ctx.buddyDb, ownerUserId, key), selectProjectUsages(ctx.buddyDb, ownerUserId, key)]);
  const spend = spendOf(usages, metered);
  const shown = limit === null ? null : { tokens: limit.tokens, usd: metered ? limit.usd : null };
  return { key, limit: shown?.tokens === null && shown.usd === null ? null : shown, spent: { tokens: spend.tokens, usd: spend.costUsd } };
}

/** Why the next step may not run, or `null`. `reached` when the project has spent its limit; `warning` when the
 *  step's own input, `nextTokens`, would take it past the token limit. */
export function limitStopOf(budget: BuddyProjectBudget, nextTokens: number): BuddyLimitStop["kind"] | null {
  const { limit, spent } = budget;
  if (limit === null) {
    return null;
  }
  if ((limit.tokens !== null && spent.tokens >= limit.tokens) || (limit.usd !== null && spent.usd !== null && spent.usd >= limit.usd)) {
    return "reached";
  }
  return limit.tokens !== null && spent.tokens + nextTokens > limit.tokens ? "warning" : null;
}
