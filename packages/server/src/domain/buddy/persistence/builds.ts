// domain/buddy/persistence/builds — a build's row (D364): which session it works in, the entry it started after and
// the project it works on. A build begins in one batch with the entries it appends, so a rerun after a restart either finds the row
// and its user entry together or finds neither.

import type { BuddyDb } from "@orb/db";
import { buddyBuilds, buddyLoopEntries } from "@orb/db/buddy-schema";
import { batchMany } from "@orb/db/query";
import type { BuddyBranchId, UserId, WorkloadId } from "@orb/kit/ids";
import { jsonValueSchema } from "@orb/kit/json";
import { and, desc, eq } from "drizzle-orm";
import type { BuddyLoopEntryWrite } from "../contract/loop.ts";
import { loopEntryBody } from "./loop.ts";
import type { WorkspaceOwner } from "./workspace.ts";

/** A build as its run reads it back. */
export interface BuddyBuild {
  readonly branchId: BuddyBranchId;
  /** The last entry before the build's own; the build's record and spend are the entries after it. */
  readonly startSeq: number;
  /** The project's slug when the build was queued, or `null` before its session held a manifest. */
  readonly pluginSlug: string | null;
}

export async function selectBuild(db: BuddyDb, ownerUserId: UserId, workloadId: WorkloadId): Promise<BuddyBuild | undefined> {
  const rows = await db
    .select({ branchId: buddyBuilds.branchId, startSeq: buddyBuilds.startSeq, pluginSlug: buddyBuilds.pluginSlug })
    .from(buddyBuilds)
    .where(and(eq(buddyBuilds.workloadId, workloadId), eq(buddyBuilds.ownerUserId, ownerUserId)))
    .limit(1);
  return rows[0];
}

/** The session's latest build with the workload row it runs as, or `undefined` when the session has run none. */
export async function selectLatestSessionBuild(
  db: BuddyDb,
  scope: { readonly ownerUserId: UserId; readonly branchId: BuddyBranchId },
): Promise<(BuddyBuild & { readonly workloadId: WorkloadId }) | undefined> {
  const rows = await db
    .select({
      workloadId: buddyBuilds.workloadId,
      branchId: buddyBuilds.branchId,
      startSeq: buddyBuilds.startSeq,
      pluginSlug: buddyBuilds.pluginSlug,
    })
    .from(buddyBuilds)
    .where(and(eq(buddyBuilds.branchId, scope.branchId), eq(buddyBuilds.ownerUserId, scope.ownerUserId)))
    .orderBy(desc(buddyBuilds.createdAt), desc(buddyBuilds.workloadId))
    .limit(1);
  return rows[0];
}

/** Record the build and append its opening entries after the session's last one, in one batch. One loop runs per
 *  session at a time, so the sequence number read here is not raced. */
export async function beginBuild(
  db: BuddyDb,
  args: {
    readonly owner: WorkspaceOwner;
    readonly workloadId: WorkloadId;
    readonly build: BuddyBuild;
    /** The companion block every step of the build sends. */
    readonly preamble: string;
    readonly entries: readonly BuddyLoopEntryWrite[];
    readonly at: number;
  },
): Promise<BuddyBuild> {
  const { owner, build, at } = args;
  const last = await db
    .select({ seq: buddyLoopEntries.seq })
    .from(buddyLoopEntries)
    .where(and(eq(buddyLoopEntries.ownerUserId, owner.ownerUserId), eq(buddyLoopEntries.branchId, build.branchId)))
    .orderBy(desc(buddyLoopEntries.seq))
    .limit(1);
  const startSeq = last.at(0)?.seq ?? 0;
  const ordinal = await db.$count(buddyBuilds, and(eq(buddyBuilds.ownerUserId, owner.ownerUserId), eq(buddyBuilds.branchId, build.branchId)));
  const begun = { ...build, startSeq };
  const row = db.insert(buddyBuilds).values({ ...owner, ...begun, ordinal, preamble: args.preamble, workloadId: args.workloadId, createdAt: at });
  const entries = args.entries.map((entry, index) => ({
    ...owner,
    branchId: build.branchId,
    seq: startSeq + 1 + index,
    body: jsonValueSchema.parse(loopEntryBody(entry)),
    createdAt: at,
  }));
  await db.batch(batchMany(entries.length === 0 ? [row] : [row, db.insert(buddyLoopEntries).values(entries)]));
  return begun;
}
