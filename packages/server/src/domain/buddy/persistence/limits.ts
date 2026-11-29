// domain/buddy/persistence/limits — a project's limit and what its builds have spent (D364). A project with a manifest
// keys on (owner, slug) in the main database, so its limit outlives every install, uninstall and reinstall of the
// plugin; a session with no manifest yet keys on the session in the buddy database. Spend is never stored: it is the
// reported usage on the loop entries of every build of that project, read when it is asked for.

import type { BuddyLimit, BuddyProjectKey } from "@orb/contracts/buddy";
import type { BuddyDb, Db } from "@orb/db";
import { buddyProjectLimits } from "@orb/db";
import { buddyBuilds, buddyLoopEntries, buddySessionLimits } from "@orb/db/buddy-schema";
import type { BuddyBranchId, UserId, WorkloadId } from "@orb/kit/ids";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { BuddyStepUsage } from "../contract/loop.ts";
import { parseLoopEntryBody } from "./loop.ts";
import type { WorkspaceOwner } from "./workspace.ts";

const limitOf = (row: { readonly tokenLimit: number | null; readonly usdLimit: number | null } | undefined): BuddyLimit | null =>
  row === undefined ? null : { tokens: row.tokenLimit, usd: row.usdLimit };

/** The limit the user set on `key`, or `null` for none. */
export async function selectLimit(db: Db, buddyDb: BuddyDb, ownerUserId: UserId, key: BuddyProjectKey): Promise<BuddyLimit | null> {
  if ("slug" in key) {
    const rows = await db
      .select({ tokenLimit: buddyProjectLimits.tokenLimit, usdLimit: buddyProjectLimits.usdLimit })
      .from(buddyProjectLimits)
      .where(and(eq(buddyProjectLimits.ownerId, ownerUserId), eq(buddyProjectLimits.pluginSlug, key.slug)))
      .limit(1);
    return limitOf(rows[0]);
  }
  const rows = await buddyDb
    .select({ tokenLimit: buddySessionLimits.tokenLimit, usdLimit: buddySessionLimits.usdLimit })
    .from(buddySessionLimits)
    .where(and(eq(buddySessionLimits.ownerUserId, ownerUserId), eq(buddySessionLimits.branchId, key.sessionId)))
    .limit(1);
  return limitOf(rows[0]);
}

/** Set the limit on `key`, or clear it with `null`. */
export async function writeLimit(
  db: Db,
  buddyDb: BuddyDb,
  args: { readonly owner: WorkspaceOwner; readonly key: BuddyProjectKey; readonly limit: BuddyLimit | null; readonly at: number },
): Promise<void> {
  const { owner, key, limit, at } = args;
  if ("slug" in key) {
    const match = and(eq(buddyProjectLimits.ownerId, owner.ownerUserId), eq(buddyProjectLimits.pluginSlug, key.slug));
    if (limit === null) {
      await db.delete(buddyProjectLimits).where(match);
      return;
    }
    const set = { tokenLimit: limit.tokens, usdLimit: limit.usd, updatedAt: at };
    await db
      .insert(buddyProjectLimits)
      .values({ ownerId: owner.ownerUserId, pluginSlug: key.slug, ...set })
      .onConflictDoUpdate({ target: [buddyProjectLimits.ownerId, buddyProjectLimits.pluginSlug], set });
    return;
  }
  if (limit === null) {
    await buddyDb.delete(buddySessionLimits).where(and(eq(buddySessionLimits.ownerUserId, owner.ownerUserId), eq(buddySessionLimits.branchId, key.sessionId)));
    return;
  }
  const set = { tokenLimit: limit.tokens, usdLimit: limit.usd, updatedAt: at };
  await buddyDb
    .insert(buddySessionLimits)
    .values({ ...owner, branchId: key.sessionId, ...set })
    .onConflictDoUpdate({ target: buddySessionLimits.branchId, set });
}

/** One build's place in its session's record: its entries are the ones after `startSeq`, up to the next build's. */
interface BuildSpan {
  readonly workloadId: WorkloadId;
  readonly branchId: BuddyBranchId;
  readonly startSeq: number;
}

/** Every step and compaction usage of every build that draws on `key`, in record order. */
export async function selectProjectUsages(buddyDb: BuddyDb, ownerUserId: UserId, key: BuddyProjectKey): Promise<readonly BuddyStepUsage[]> {
  const project = "slug" in key ? eq(buddyBuilds.pluginSlug, key.slug) : and(eq(buddyBuilds.branchId, key.sessionId), isNull(buddyBuilds.pluginSlug));
  const drawing: readonly BuildSpan[] = await buddyDb
    .select({ workloadId: buddyBuilds.workloadId, branchId: buddyBuilds.branchId, startSeq: buddyBuilds.startSeq })
    .from(buddyBuilds)
    .where(and(eq(buddyBuilds.ownerUserId, ownerUserId), project));
  if (drawing.length === 0) {
    return [];
  }
  const branchIds = [...new Set(drawing.map((build) => build.branchId))];
  // Every build of those sessions, drawing or not, so each drawing build's span ends where the next build begins.
  const spans = await buddyDb
    .select({ workloadId: buddyBuilds.workloadId, branchId: buddyBuilds.branchId, startSeq: buddyBuilds.startSeq })
    .from(buddyBuilds)
    .where(and(eq(buddyBuilds.ownerUserId, ownerUserId), inArray(buddyBuilds.branchId, branchIds)))
    .orderBy(asc(buddyBuilds.branchId), asc(buddyBuilds.startSeq));
  const entries = await buddyDb
    .select({ branchId: buddyLoopEntries.branchId, seq: buddyLoopEntries.seq, body: buddyLoopEntries.body })
    .from(buddyLoopEntries)
    .where(and(eq(buddyLoopEntries.ownerUserId, ownerUserId), inArray(buddyLoopEntries.branchId, branchIds)))
    .orderBy(asc(buddyLoopEntries.branchId), asc(buddyLoopEntries.seq));
  const drawingIds = new Set(drawing.map((build) => build.workloadId));
  const usages: BuddyStepUsage[] = [];
  for (const entry of entries) {
    const span = spans.findLast((build) => build.branchId === entry.branchId && build.startSeq < entry.seq);
    if (span === undefined || !drawingIds.has(span.workloadId)) {
      continue;
    }
    const body = parseLoopEntryBody(entry.body);
    if (body.kind === "assistant" || body.kind === "compaction") {
      usages.push(body.usage);
    }
  }
  return usages;
}
