// domain/buddy/persistence/workspace — the buddy database's rows (D363, D365): blobs, snapshots, their files and the
// session branches. Every read and write names the caller's own user id, so no statement here reaches another user's
// rows; the agent id rides along for the orphan sweep.
//
// A commit is ONE batch: the new blobs, the snapshot, its file map and the branch head move together or not at all.

import type { BuddyDb } from "@orb/db";
import { buddyBlobs, buddyBranches, buddyBuildLogs, buddySnapshotFiles, buddySnapshots } from "@orb/db/buddy-schema";
import type { BatchStmt } from "@orb/db/query";
import { batchMany } from "@orb/db/query";
import type { BuddyBranchId, BuddySnapshotId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, asc, eq } from "drizzle-orm";
import type { BuddySession } from "../contract/workspace.ts";

/** The buddy's user and its agent principal: the key every buddy-database row carries. */
export interface WorkspaceOwner {
  readonly ownerUserId: UserId;
  readonly agentUserId: UserId;
}

interface SnapshotWrite {
  readonly id: BuddySnapshotId;
  readonly parentId: BuddySnapshotId | null;
  readonly message: string;
  readonly authorUserId: UserId;
  /** Path to the hex SHA-256 of its bytes. */
  readonly files: ReadonlyMap<string, string>;
  /** The bytes of every hash in `files`, by hash. A blob the owner already stores is left as it is. */
  readonly blobs: ReadonlyMap<string, Uint8Array>;
  readonly at: number;
}

function snapshotStatements(db: BuddyDb, owner: WorkspaceOwner, write: SnapshotWrite): readonly BatchStmt[] {
  const blobRows = [...write.blobs].map(([hash, bytes]) => ({ ...owner, hash, bytes, createdAt: write.at }));
  const fileRows = [...write.files].map(([path, blobHash]) => ({ snapshotId: write.id, ...owner, path, blobHash }));
  const snapshot = db.insert(buddySnapshots).values({
    id: write.id,
    ...owner,
    parentId: write.parentId,
    mergeParentId: null,
    message: write.message,
    authorUserId: write.authorUserId,
    createdAt: write.at,
  });
  return [
    snapshot,
    ...(blobRows.length === 0 ? [] : [db.insert(buddyBlobs).values(blobRows).onConflictDoNothing()]),
    ...(fileRows.length === 0 ? [] : [db.insert(buddySnapshotFiles).values(fileRows)]),
  ];
}

/** A new session: an empty root snapshot and the branch that names it, in one batch. */
export async function insertSession(
  db: BuddyDb,
  owner: WorkspaceOwner,
  session: { readonly branchId: BuddyBranchId; readonly name: string; readonly rootId: BuddySnapshotId; readonly at: number },
): Promise<void> {
  const root = snapshotStatements(db, owner, {
    id: session.rootId,
    parentId: null,
    message: session.name,
    authorUserId: owner.ownerUserId,
    files: new Map(),
    blobs: new Map(),
    at: session.at,
  });
  const branch = db
    .insert(buddyBranches)
    .values({ id: session.branchId, ...owner, name: session.name, headSnapshotId: session.rootId, createdAt: session.at, updatedAt: session.at });
  await db.batch(batchMany([...root, branch]));
}

/** Commit one snapshot on a branch and move the branch head to it, in one batch. */
export async function commitSnapshot(db: BuddyDb, owner: WorkspaceOwner, branchId: BuddyBranchId, write: SnapshotWrite): Promise<void> {
  const head = db
    .update(buddyBranches)
    .set({ headSnapshotId: write.id, updatedAt: write.at })
    .where(and(eq(buddyBranches.id, branchId), eq(buddyBranches.ownerUserId, owner.ownerUserId)));
  await db.batch(batchMany([...snapshotStatements(db, owner, write), head]));
}

const SESSION_COLUMNS = {
  id: buddyBranches.id,
  name: buddyBranches.name,
  headSnapshotId: buddyBranches.headSnapshotId,
  createdAt: buddyBranches.createdAt,
  updatedAt: buddyBranches.updatedAt,
};

export async function selectSessions(db: BuddyDb, ownerUserId: UserId): Promise<readonly BuddySession[]> {
  return await db.select(SESSION_COLUMNS).from(buddyBranches).where(eq(buddyBranches.ownerUserId, ownerUserId)).orderBy(asc(buddyBranches.createdAt));
}

export async function selectSession(db: BuddyDb, ownerUserId: UserId, branchId: BuddyBranchId): Promise<BuddySession | undefined> {
  const rows = await db
    .select(SESSION_COLUMNS)
    .from(buddyBranches)
    .where(and(eq(buddyBranches.id, branchId), eq(buddyBranches.ownerUserId, ownerUserId)));
  return rows.at(0);
}

/** A snapshot's file map with each file's bytes. */
export async function selectSnapshotFiles(db: BuddyDb, ownerUserId: UserId, snapshotId: BuddySnapshotId): Promise<ReadonlyMap<string, Uint8Array>> {
  const rows = await db
    .select({ path: buddySnapshotFiles.path, bytes: buddyBlobs.bytes })
    .from(buddySnapshotFiles)
    .innerJoin(buddyBlobs, and(eq(buddyBlobs.ownerUserId, buddySnapshotFiles.ownerUserId), eq(buddyBlobs.hash, buddySnapshotFiles.blobHash)))
    .where(and(eq(buddySnapshotFiles.snapshotId, snapshotId), eq(buddySnapshotFiles.ownerUserId, ownerUserId)));
  return new Map(rows.map((row) => [row.path, row.bytes]));
}

/** Delete a session's branch. Its snapshots stay as history the other sessions may share; the blob sweep is the
 *  graph's own concern. */
export async function deleteSessionBranch(db: BuddyDb, ownerUserId: UserId, branchId: BuddyBranchId): Promise<boolean> {
  const rows = await db
    .delete(buddyBranches)
    .where(and(eq(buddyBranches.id, branchId), eq(buddyBranches.ownerUserId, ownerUserId)))
    .returning({ id: buddyBranches.id });
  return rows.length > 0;
}

/**
 * Delete every row the buddy database holds for one owner, or for one of its agents, in one batch. The owner is always
 * part of the match, so no call can empty the whole file. Children go first so no statement leaves a dangling
 * reference: file maps and branches name snapshots, file maps name blobs.
 */
export async function purgeWorkspaceRows(db: BuddyDb, match: { readonly ownerUserId: UserId; readonly agentUserId?: UserId }): Promise<void> {
  const { ownerUserId, agentUserId } = match;
  const by = (table: typeof buddyBlobs | typeof buddySnapshots | typeof buddySnapshotFiles | typeof buddyBranches | typeof buddyBuildLogs): SQL | undefined =>
    and(eq(table.ownerUserId, ownerUserId), agentUserId === undefined ? undefined : eq(table.agentUserId, agentUserId));
  await db.batch(
    batchMany([
      db.delete(buddySnapshotFiles).where(by(buddySnapshotFiles)),
      db.delete(buddyBranches).where(by(buddyBranches)),
      db.delete(buddyBuildLogs).where(by(buddyBuildLogs)),
      db.delete(buddySnapshots).where(by(buddySnapshots)),
      db.delete(buddyBlobs).where(by(buddyBlobs)),
    ]),
  );
}

/** Every distinct (owner, agent) pair the buddy database holds a row for, across its tables. */
export async function selectWorkspaceOwners(db: BuddyDb): Promise<readonly WorkspaceOwner[]> {
  const pairs = new Map<string, WorkspaceOwner>();
  for (const table of [buddyBlobs, buddySnapshots, buddySnapshotFiles, buddyBranches, buddyBuildLogs]) {
    const rows = await db.selectDistinct({ ownerUserId: table.ownerUserId, agentUserId: table.agentUserId }).from(table);
    for (const row of rows) {
      pairs.set(`${row.ownerUserId}|${row.agentUserId}`, row);
    }
  }
  return [...pairs.values()];
}
