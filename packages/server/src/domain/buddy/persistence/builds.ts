// domain/buddy/persistence/builds — a build's row (D364): which session it works in, the entry it started after, the
// project it draws on, its companion block and how it ended. A build begins in one batch with the entries it appends,
// so a rerun after a restart either finds the row and its user entry together or finds neither. A build stopped at its
// limit keeps its row; a raised limit reopens it, so the same build continues.

import type { BuddyBuildOutcome } from "@orb/contracts/buddy";
import type { BuddyDb } from "@orb/db";
import { buddyBuilds, buddyLoopEntries } from "@orb/db/buddy-schema";
import { batchMany } from "@orb/db/query";
import type { BuddyBranchId, UserId, WorkloadId } from "@orb/kit/ids";
import { jsonValueSchema } from "@orb/kit/json";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { BuddyLoopEntryWrite } from "../contract/loop.ts";
import { loopEntryBody } from "./loop.ts";
import type { WorkspaceOwner } from "./workspace.ts";

/** A build as its run reads it back. */
export interface BuddyBuild {
  /** The workload row the build began as; a resumed build keeps it. */
  readonly workloadId: WorkloadId;
  readonly branchId: BuddyBranchId;
  /** The last entry before the build's own; the build's record and spend are the entries after it. */
  readonly startSeq: number;
  /** The build's place among its session's builds, from 0. */
  readonly ordinal: number;
  /** The project's slug when the build was queued, or `null` before its session held a manifest. */
  readonly pluginSlug: string | null;
  /** The companion block every step sends, written when the build began. */
  readonly preamble: string;
  readonly outcome: BuddyBuildOutcome | null;
  readonly endedAt: number | null;
  readonly createdAt: number;
}

const BUILD_COLUMNS = {
  workloadId: buddyBuilds.workloadId,
  branchId: buddyBuilds.branchId,
  startSeq: buddyBuilds.startSeq,
  ordinal: buddyBuilds.ordinal,
  pluginSlug: buddyBuilds.pluginSlug,
  preamble: buddyBuilds.preamble,
  outcome: buddyBuilds.outcome,
  endedAt: buddyBuilds.endedAt,
  createdAt: buddyBuilds.createdAt,
};

export async function selectBuild(db: BuddyDb, ownerUserId: UserId, workloadId: WorkloadId): Promise<BuddyBuild | undefined> {
  const rows = await db
    .select(BUILD_COLUMNS)
    .from(buddyBuilds)
    .where(and(eq(buddyBuilds.workloadId, workloadId), eq(buddyBuilds.ownerUserId, ownerUserId)))
    .limit(1);
  return rows[0];
}

/** The session's latest build, or `undefined` when the session has run none. */
export async function selectLatestSessionBuild(
  db: BuddyDb,
  scope: { readonly ownerUserId: UserId; readonly branchId: BuddyBranchId },
): Promise<BuddyBuild | undefined> {
  const rows = await db
    .select(BUILD_COLUMNS)
    .from(buddyBuilds)
    .where(and(eq(buddyBuilds.branchId, scope.branchId), eq(buddyBuilds.ownerUserId, scope.ownerUserId)))
    .orderBy(desc(buddyBuilds.ordinal))
    .limit(1);
  return rows[0];
}

/** The owner's builds that ended after `since`, newest first; every build when `since` is `null`. */
export async function selectBuildsEndedSince(db: BuddyDb, ownerUserId: UserId, since: number | null): Promise<readonly BuddyBuild[]> {
  return await db
    .select(BUILD_COLUMNS)
    .from(buddyBuilds)
    .where(and(eq(buddyBuilds.ownerUserId, ownerUserId), since === null ? undefined : gt(buddyBuilds.endedAt, since)))
    .orderBy(desc(buddyBuilds.endedAt));
}

/** Whether any of the owner's builds has begun and not ended. */
export async function holdsOpenBuild(db: BuddyDb, ownerUserId: UserId): Promise<boolean> {
  return (await db.$count(buddyBuilds, and(eq(buddyBuilds.ownerUserId, ownerUserId), isNull(buddyBuilds.outcome)))) > 0;
}

/** The session's build ordinals so far: how many builds it has begun. */
async function nextOrdinal(db: BuddyDb, owner: WorkspaceOwner, branchId: BuddyBranchId): Promise<number> {
  return await db.$count(buddyBuilds, and(eq(buddyBuilds.ownerUserId, owner.ownerUserId), eq(buddyBuilds.branchId, branchId)));
}

/** Record the build and append its opening entries after the session's last one, in one batch. One loop runs per
 *  session at a time, so the sequence number read here is not raced. */
export async function beginBuild(
  db: BuddyDb,
  args: {
    readonly owner: WorkspaceOwner;
    readonly workloadId: WorkloadId;
    readonly branchId: BuddyBranchId;
    readonly pluginSlug: string | null;
    /** The companion block for the build's ordinal; the ordinal is assigned here. */
    readonly preamble: (ordinal: number) => Promise<string>;
    readonly entries: readonly BuddyLoopEntryWrite[];
    readonly at: number;
  },
): Promise<BuddyBuild> {
  const { owner, branchId, at } = args;
  const last = await db
    .select({ seq: buddyLoopEntries.seq })
    .from(buddyLoopEntries)
    .where(and(eq(buddyLoopEntries.ownerUserId, owner.ownerUserId), eq(buddyLoopEntries.branchId, branchId)))
    .orderBy(desc(buddyLoopEntries.seq))
    .limit(1);
  const startSeq = last.at(0)?.seq ?? 0;
  const ordinal = await nextOrdinal(db, owner, branchId);
  const begun: BuddyBuild = {
    workloadId: args.workloadId,
    branchId,
    startSeq,
    ordinal,
    pluginSlug: args.pluginSlug,
    preamble: await args.preamble(ordinal),
    outcome: null,
    endedAt: null,
    createdAt: at,
  };
  const row = db.insert(buddyBuilds).values({ ...owner, ...begun });
  const entries = args.entries.map((entry, index) => ({
    ...owner,
    branchId,
    seq: startSeq + 1 + index,
    body: jsonValueSchema.parse(loopEntryBody(entry)),
    createdAt: at,
  }));
  await db.batch(batchMany(entries.length === 0 ? [row] : [row, db.insert(buddyLoopEntries).values(entries)]));
  return begun;
}

/** Stamp how the build ended. */
export async function endBuild(
  db: BuddyDb,
  build: { readonly ownerUserId: UserId; readonly workloadId: WorkloadId },
  outcome: BuddyBuildOutcome,
  at: number,
): Promise<void> {
  await db
    .update(buddyBuilds)
    .set({ outcome, endedAt: at })
    .where(and(eq(buddyBuilds.workloadId, build.workloadId), eq(buddyBuilds.ownerUserId, build.ownerUserId)));
}

/** Reopen a build that stopped at its limit, so a raised limit continues it. */
export async function reopenBuild(db: BuddyDb, ownerUserId: UserId, workloadId: WorkloadId): Promise<void> {
  await db
    .update(buddyBuilds)
    .set({ outcome: null, endedAt: null })
    .where(and(eq(buddyBuilds.workloadId, workloadId), eq(buddyBuilds.ownerUserId, ownerUserId)));
}
