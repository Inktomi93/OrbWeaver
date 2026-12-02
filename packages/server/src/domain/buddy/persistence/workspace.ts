// domain/buddy/persistence/workspace — the buddy database's rows (D363, D365): blobs, snapshots, their files and the
// session branches. Every read and write names the caller's own user id, so no statement here reaches another user's
// rows; the agent id rides along for the orphan sweep.
//
// A commit is ONE batch: the new blobs, the snapshot, its file map and the branch head move together or not at all.
//
// SECURITY: every write that adds a snapshot, a session or new blob bytes first checks its owner's `BUDDY_WORKSPACE_CAPS`
// and throws `workspaceFull` past one, so a familiar's loop cannot grow the workspace file until the disk fills. The
// check and the batch are two steps, so writes the same owner runs at once may pass a cap by what those writes add;
// one build runs per session, so that overshoot stays small. Deleting a session frees what no other session reaches, so
// an owner at a cap has a way back under it.

import type { BuddyWorkspaceCap } from "@orb/contracts/buddy";
import { BUDDY_WORKSPACE_CAPS } from "@orb/contracts/buddy";
import type { BuddyDb } from "@orb/db";
import {
  buddyBlobs,
  buddyBranches,
  buddyBuildLogs,
  buddyBuilds,
  buddyChatEntries,
  buddyDrafts,
  buddyLoopEntries,
  buddyMemories,
  buddyMemoryCalls,
  buddySessionLimits,
  buddySnapshotFiles,
  buddySnapshots,
} from "@orb/db/buddy-schema";
import type { BatchStmt } from "@orb/db/query";
import { batchLed, batchMany, isConstraintViolation } from "@orb/db/query";
import { DomainConflictError, DomainOperationError } from "@orb/kit/errors";
import type { BuddyBranchId, BuddySnapshotId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, asc, count, eq, gt, inArray, notExists, notInArray, sql } from "drizzle-orm";
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyHistoryEntry } from "../contract/history.ts";
import type { BuddySessionFile } from "../contract/pane.ts";
import type {
  BuddyProposalAnswer,
  BuddyProposalAnswerRow,
  BuddySession,
  BuddySessionRoot,
  BuddySessionStore,
  BuddySnapshotNode,
  BuddySnapshotSummary,
  BuddySnapshotWrite,
} from "../contract/workspace.ts";
import { BUDDY_PROPOSAL_ANSWER_MESSAGES, BUDDY_PROPOSAL_ANSWERS } from "../contract/workspace.ts";

/** The buddy's user and its agent principal: the key every buddy-database row carries. */
export interface WorkspaceOwner {
  readonly ownerUserId: UserId;
  readonly agentUserId: UserId;
}

type SnapshotWrite = BuddySnapshotWrite;

function snapshotStatements(db: BuddyDb, owner: WorkspaceOwner, write: SnapshotWrite): readonly BatchStmt[] {
  const blobRows = [...write.blobs].map(([hash, bytes]) => ({ ...owner, hash, bytes, createdAt: write.at }));
  const fileRows = [...write.files].map(([path, blobHash]) => ({ snapshotId: write.id, ...owner, path, blobHash }));
  const snapshot = db.insert(buddySnapshots).values({
    id: write.id,
    ...owner,
    parentId: write.parentId,
    mergeParentId: write.mergeParentId ?? null,
    sourcePluginId: write.source?.pluginId ?? null,
    sourceVersion: write.source?.version ?? null,
    message: write.message,
    kind: write.kind,
    authorUserId: write.authorUserId,
    createdAt: write.at,
  });
  return [
    snapshot,
    ...(blobRows.length === 0 ? [] : [db.insert(buddyBlobs).values(blobRows).onConflictDoNothing()]),
    ...(fileRows.length === 0 ? [] : [db.insert(buddySnapshotFiles).values(fileRows)]),
  ];
}

const CAP_NOUNS = {
  snapshots: "snapshots",
  "file-entries": "snapshot file entries",
  sessions: "sessions",
  "blob-bytes": "bytes of stored files",
} as const satisfies Record<BuddyWorkspaceCap, string>;

// What one workbench write adds to its owner's workspace. Only the familiar's snapshots count against the snapshot and
// file-entry caps: a user's own answer writes one snapshot per decision, and refusing it would lock the user out of
// answering.
interface WorkspaceGrowth {
  readonly writes: readonly SnapshotWrite[];
  readonly sessions: number;
}

/** What a write adds to its owner's workspace: a count for each counted cap, and the blobs it stores by hash, whose bytes
 *  count only where the owner does not already hold that hash. */
export interface WorkspaceAddition {
  readonly counts: Readonly<Record<Exclude<BuddyWorkspaceCap, "blob-bytes">, number>>;
  readonly blobs: ReadonlyMap<string, Uint8Array>;
}

/** The cap a write would pass, with the refusal that names it. */
export interface WorkspaceCapPassed {
  readonly cap: BuddyWorkspaceCap;
  readonly max: number;
  readonly message: string;
}

const firstCount = (rows: readonly { readonly n: number }[]): number => rows[0]?.n ?? 0;

// The bytes of `blobs` the owner does not already hold.
async function newBlobBytes(db: BuddyDb, ownerUserId: UserId, blobs: ReadonlyMap<string, Uint8Array>): Promise<number> {
  if (blobs.size === 0) {
    return 0;
  }
  const stored = await db
    .select({ hash: buddyBlobs.hash })
    .from(buddyBlobs)
    .where(and(eq(buddyBlobs.ownerUserId, ownerUserId), inArray(buddyBlobs.hash, [...blobs.keys()])));
  const held = new Set(stored.map((row) => row.hash));
  return [...blobs].reduce((sum, [hash, bytes]) => (held.has(hash) ? sum : sum + bytes.byteLength), 0);
}

/** The first of {@link BUDDY_WORKSPACE_CAPS} `addition` would take the owner's workspace past, or `undefined`. */
export async function workspaceCapPassed(db: BuddyDb, ownerUserId: UserId, addition: WorkspaceAddition): Promise<WorkspaceCapPassed | undefined> {
  const added: Readonly<Record<BuddyWorkspaceCap, number>> = {
    ...addition.counts,
    "blob-bytes": await newBlobBytes(db, ownerUserId, addition.blobs),
  };
  // Each held read runs only for a cap the write adds to; every one is an index range on the owner column.
  const held: Readonly<Record<BuddyWorkspaceCap, () => Promise<number>>> = {
    snapshots: async () => firstCount(await db.select({ n: count() }).from(buddySnapshots).where(eq(buddySnapshots.ownerUserId, ownerUserId))),
    "file-entries": async () => firstCount(await db.select({ n: count() }).from(buddySnapshotFiles).where(eq(buddySnapshotFiles.ownerUserId, ownerUserId))),
    sessions: async () => firstCount(await db.select({ n: count() }).from(buddyBranches).where(eq(buddyBranches.ownerUserId, ownerUserId))),
    // `length` of a blob reads its stored size, not its bytes.
    "blob-bytes": async () =>
      firstCount(
        await db
          .select({ n: sql<number>`coalesce(sum(length(${buddyBlobs.bytes})), 0)` })
          .from(buddyBlobs)
          .where(eq(buddyBlobs.ownerUserId, ownerUserId)),
      ),
  };
  for (const cap of Object.keys(BUDDY_WORKSPACE_CAPS) as BuddyWorkspaceCap[]) {
    const max = BUDDY_WORKSPACE_CAPS[cap];
    if (added[cap] > 0 && (await held[cap]()) + added[cap] > max) {
      return { cap, max, message: `the workspace holds its limit of ${String(max)} ${CAP_NOUNS[cap]}` };
    }
  }
  return undefined;
}

/**
 * Refuse a workbench write that would take `owner`'s workspace past one of {@link BUDDY_WORKSPACE_CAPS}.
 * @throws a `DomainOperationError` coded `workspaceFull`, whose detail names the cap and its max
 */
async function refuseWorkspaceGrowth(db: BuddyDb, owner: WorkspaceOwner, growth: WorkspaceGrowth): Promise<void> {
  const familiar = growth.writes.filter((write) => write.authorUserId !== owner.ownerUserId);
  const passed = await workspaceCapPassed(db, owner.ownerUserId, {
    counts: {
      snapshots: familiar.length,
      "file-entries": familiar.reduce((sum, write) => sum + write.files.size, 0),
      sessions: growth.sessions,
    },
    blobs: new Map(growth.writes.flatMap((write) => [...write.blobs])),
  });
  if (passed !== undefined) {
    throw new DomainOperationError(BUDDY_OP_CODES.workspaceFull, passed.message, { cap: passed.cap, max: passed.max });
  }
}

/** A new session: its root snapshot (empty, or a fork's import) and the branch that names it, in one batch.
 *  @throws a `DomainOperationError` coded `workspaceFull` past one of {@link BUDDY_WORKSPACE_CAPS} */
export async function insertSession(
  db: BuddyDb,
  owner: WorkspaceOwner,
  session: { readonly branchId: BuddyBranchId; readonly name: string; readonly rootId: BuddySnapshotId; readonly at: number },
  root: BuddySessionRoot = { files: new Map(), blobs: new Map() },
): Promise<void> {
  const write: SnapshotWrite = {
    ...root,
    id: session.rootId,
    parentId: null,
    message: root.message ?? session.name,
    kind: root.kind ?? "start",
    authorUserId: owner.ownerUserId,
    at: session.at,
  };
  await refuseWorkspaceGrowth(db, owner, { writes: [write], sessions: 1 });
  const branch = db
    .insert(buddyBranches)
    .values({ id: session.branchId, ...owner, name: session.name, headSnapshotId: session.rootId, createdAt: session.at, updatedAt: session.at });
  await db.batch(batchMany([...snapshotStatements(db, owner, write), branch]));
}

/** Commit several snapshots on a branch, in order, and move the branch head to the last, in one batch. An upstream
 *  merge writes the new import and the merge commit this way.
 *
 *  `branch.from` is the head the writes were made against. A branch whose head is no longer `from` takes none of them and the
 *  call throws the building conflict: a concurrent writer moved the head, and committing over it would orphan its
 *  snapshot. The guard rides in the head update, which sets the NOT NULL head column to NULL when the head moved, so
 *  the batch rolls back whole; a batch cannot read ahead of its writes (`batchMany`). A branch gone altogether matches
 *  no row, so the guard statement after the update writes a NULL head of its own and the same rollback follows.
 *  @throws a `DomainOperationError` coded `workspaceFull` past one of {@link BUDDY_WORKSPACE_CAPS} */
export async function commitSnapshots(
  db: BuddyDb,
  owner: WorkspaceOwner,
  branch: { readonly id: BuddyBranchId; readonly from: BuddySnapshotId },
  writes: readonly [SnapshotWrite, ...SnapshotWrite[]],
): Promise<void> {
  await refuseWorkspaceGrowth(db, owner, { writes, sessions: 0 });
  const last = writes.at(-1) ?? writes[0];
  const { id: branchId, from } = branch;
  const head = db
    .update(buddyBranches)
    .set({ headSnapshotId: sql`case when ${buddyBranches.headSnapshotId} = ${from} then ${last.id} end`, updatedAt: last.at })
    .where(and(eq(buddyBranches.id, branchId), eq(buddyBranches.ownerUserId, owner.ownerUserId)));
  // A branch deleted under the commit matches no row above, so `changes()` is 0 here and this writes a NULL head:
  // the NOT NULL refuses the batch whole. A landed head move leaves `changes()` at 1 and this selects no row.
  const guard = db.run(sql`insert into ${buddyBranches} (id, owner_user_id, agent_user_id, name, head_snapshot_id, created_at, updated_at)
    select ${branchId}, ${owner.ownerUserId}, ${owner.agentUserId}, ${branchId}, null, ${last.at}, ${last.at} where changes() = 0`);
  const statements = [...writes.flatMap((write) => snapshotStatements(db, owner, write)), head, guard];
  try {
    await db.batch(batchMany(statements));
  } catch (err) {
    const violation = isConstraintViolation(err);
    // The last two statements are the head move and its guard: a NOT NULL from either is the branch moved or gone.
    if (violation?.kind === "not-null" && violation.statementIndex !== undefined && violation.statementIndex >= statements.length - 2) {
      const busy = new DomainConflictError(BUDDY_MESSAGES.building);
      busy.cause = err;
      throw busy;
    }
    throw err;
  }
}

/** Every snapshot the owner holds, as graph nodes: the merge walks them from a head. */
export async function selectSnapshotGraph(db: BuddyDb, ownerUserId: UserId): Promise<readonly BuddySnapshotNode[]> {
  return await db
    .select({
      id: buddySnapshots.id,
      parentId: buddySnapshots.parentId,
      mergeParentId: buddySnapshots.mergeParentId,
      sourcePluginId: buddySnapshots.sourcePluginId,
      sourceVersion: buddySnapshots.sourceVersion,
    })
    .from(buddySnapshots)
    .where(eq(buddySnapshots.ownerUserId, ownerUserId));
}

const ANSWER_OF_MESSAGE: ReadonlyMap<string, BuddyProposalAnswer> = new Map(
  BUDDY_PROPOSAL_ANSWERS.map((answer) => [BUDDY_PROPOSAL_ANSWER_MESSAGES[answer], answer]),
);

/** The answers the owner gave on the chain that ends at `headId` after `since`, oldest first: each answer snapshot's
 *  outcome and the files it took out of its parent. Only the owner's own snapshots answer; the buddy's never do. */
export async function selectProposalAnswers(
  db: BuddyDb,
  ownerUserId: UserId,
  headId: BuddySnapshotId,
  since: number,
): Promise<readonly BuddyProposalAnswerRow[]> {
  const rows = await db
    .select({ id: buddySnapshots.id, parentId: buddySnapshots.parentId, message: buddySnapshots.message })
    .from(buddySnapshots)
    .where(
      and(
        eq(buddySnapshots.ownerUserId, ownerUserId),
        eq(buddySnapshots.authorUserId, ownerUserId),
        inArray(buddySnapshots.message, Object.values(BUDDY_PROPOSAL_ANSWER_MESSAGES)),
        gt(buddySnapshots.createdAt, since),
      ),
    )
    .orderBy(asc(buddySnapshots.createdAt), asc(buddySnapshots.id));
  if (rows.length === 0) {
    return [];
  }
  // An answer counts only on this session's chain: another session's answers are not its turn's to hear.
  const parentOf = new Map((await selectSnapshotGraph(db, ownerUserId)).map((node) => [node.id, node.parentId]));
  const chain = new Set<BuddySnapshotId>();
  for (let at: BuddySnapshotId | null | undefined = headId; at !== null && at !== undefined && !chain.has(at); at = parentOf.get(at)) {
    chain.add(at);
  }
  const answers = rows.flatMap((row) => {
    const answer = ANSWER_OF_MESSAGE.get(row.message);
    return answer === undefined || row.parentId === null || !chain.has(row.id) ? [] : [{ ...row, answer, parentId: row.parentId }];
  });
  const hashes = await selectSnapshotHashes(
    db,
    ownerUserId,
    answers.flatMap((row) => [row.id, row.parentId]),
  );
  return answers.map((row) => {
    const kept = hashes.get(row.id);
    const paths = [...(hashes.get(row.parentId)?.keys() ?? [])].filter((path) => kept?.has(path) !== true).toSorted();
    return { answer: row.answer, paths };
  });
}

/** The path-to-blob-hash map of each of the owner's snapshots in `ids`. */
export async function selectSnapshotHashes(
  db: BuddyDb,
  ownerUserId: UserId,
  ids: readonly BuddySnapshotId[],
): Promise<ReadonlyMap<BuddySnapshotId, ReadonlyMap<string, string>>> {
  const maps = new Map<BuddySnapshotId, Map<string, string>>(ids.map((id) => [id, new Map()]));
  if (ids.length === 0) {
    return maps;
  }
  const rows = await db
    .select({ snapshotId: buddySnapshotFiles.snapshotId, path: buddySnapshotFiles.path, blobHash: buddySnapshotFiles.blobHash })
    .from(buddySnapshotFiles)
    .where(and(eq(buddySnapshotFiles.ownerUserId, ownerUserId), inArray(buddySnapshotFiles.snapshotId, ids)));
  for (const row of rows) {
    maps.get(row.snapshotId)?.set(row.path, row.blobHash);
  }
  return maps;
}

/** The snapshots among `ids` the owner holds, as a history lists them: no files, in `ids` order. */
export async function selectSnapshotEntries(
  db: BuddyDb,
  owner: WorkspaceOwner,
  ids: readonly BuddySnapshotId[],
): Promise<readonly Omit<BuddyHistoryEntry, "files">[]> {
  if (ids.length === 0) {
    return [];
  }
  const rows = await db
    .select({
      id: buddySnapshots.id,
      parentId: buddySnapshots.parentId,
      createdAt: buddySnapshots.createdAt,
      kind: buddySnapshots.kind,
      authorUserId: buddySnapshots.authorUserId,
      message: buddySnapshots.message,
    })
    .from(buddySnapshots)
    .where(and(eq(buddySnapshots.ownerUserId, owner.ownerUserId), inArray(buddySnapshots.id, ids)));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined
      ? []
      : [
          {
            id,
            parentId: row.parentId,
            createdAt: row.createdAt,
            kind: row.kind,
            author: row.authorUserId === owner.agentUserId ? ("agent" as const) : ("owner" as const),
            message: row.message,
          },
        ];
  });
}

const SESSION_COLUMNS = {
  id: buddyBranches.id,
  name: buddyBranches.name,
  headSnapshotId: buddyBranches.headSnapshotId,
  createdAt: buddyBranches.createdAt,
  updatedAt: buddyBranches.updatedAt,
};

export async function selectSessions(db: BuddyDb, ownerUserId: UserId): Promise<readonly BuddySession[]> {
  return await db
    .select(SESSION_COLUMNS)
    .from(buddyBranches)
    .where(eq(buddyBranches.ownerUserId, ownerUserId))
    .orderBy(asc(buddyBranches.createdAt), asc(buddyBranches.id));
}

export async function selectSession(db: BuddyDb, ownerUserId: UserId, branchId: BuddyBranchId): Promise<BuddySession | undefined> {
  const rows = await db
    .select(SESSION_COLUMNS)
    .from(buddyBranches)
    .where(and(eq(buddyBranches.id, branchId), eq(buddyBranches.ownerUserId, ownerUserId)));
  return rows.at(0);
}

/** The snapshot the session last installed, or `null`; `undefined` when the owner holds no such session. */
export async function selectInstalledSnapshot(db: BuddyDb, ownerUserId: UserId, branchId: BuddyBranchId): Promise<BuddySnapshotId | null | undefined> {
  const rows = await db
    .select({ installedSnapshotId: buddyBranches.installedSnapshotId })
    .from(buddyBranches)
    .where(and(eq(buddyBranches.id, branchId), eq(buddyBranches.ownerUserId, ownerUserId)));
  return rows.at(0)?.installedSnapshotId;
}

/** Record that the session installed `snapshotId`. */
export async function markInstalled(
  db: BuddyDb,
  ownerUserId: UserId,
  installed: { readonly branchId: BuddyBranchId; readonly snapshotId: BuddySnapshotId; readonly at: number },
): Promise<void> {
  await db
    .update(buddyBranches)
    .set({ installedSnapshotId: installed.snapshotId, updatedAt: installed.at })
    .where(and(eq(buddyBranches.id, installed.branchId), eq(buddyBranches.ownerUserId, ownerUserId)));
}

// One of the owner's snapshots, or undefined when the owner holds no snapshot by that id.
async function selectSnapshot(db: BuddyDb, ownerUserId: UserId, snapshotId: BuddySnapshotId): Promise<BuddySnapshotSummary | undefined> {
  const rows = await db
    .select({ id: buddySnapshots.id, parentId: buddySnapshots.parentId, message: buddySnapshots.message })
    .from(buddySnapshots)
    .where(and(eq(buddySnapshots.id, snapshotId), eq(buddySnapshots.ownerUserId, ownerUserId)));
  return rows.at(0);
}

// A new branch at an existing snapshot; a name the owner already uses is "taken". Past the session cap it throws.
async function insertBranch(db: BuddyDb, owner: WorkspaceOwner, branch: Parameters<BuddySessionStore["startBranch"]>[0]): Promise<"started" | "taken"> {
  await refuseWorkspaceGrowth(db, owner, { writes: [], sessions: 1 });
  try {
    await db
      .insert(buddyBranches)
      .values({ id: branch.id, ...owner, name: branch.name, headSnapshotId: branch.headSnapshotId, createdAt: branch.at, updatedAt: branch.at });
  } catch (err) {
    if (isConstraintViolation(err)?.kind === "unique") {
      return "taken";
    }
    throw err;
  }
  return "started";
}

/** The history rows of one of the owner's sessions, for a workbench run's `git`. */
export function sessionStore(db: BuddyDb, owner: WorkspaceOwner, branchId: BuddyBranchId): BuddySessionStore {
  return {
    commit: (write) => commitSnapshots(db, owner, { id: branchId, from: write.parentId }, [write]),
    snapshot: (id) => selectSnapshot(db, owner.ownerUserId, id),
    files: (id) => selectSnapshotFiles(db, owner.ownerUserId, id),
    sessions: () => selectSessions(db, owner.ownerUserId),
    startBranch: (branch) => insertBranch(db, owner, branch),
  };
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

/** One file of a snapshot, or `undefined` when the snapshot holds none at `path`. */
export async function selectSnapshotFile(db: BuddyDb, ownerUserId: UserId, snapshotId: BuddySnapshotId, path: string): Promise<Uint8Array | undefined> {
  const rows = await db
    .select({ bytes: buddyBlobs.bytes })
    .from(buddySnapshotFiles)
    .innerJoin(buddyBlobs, and(eq(buddyBlobs.ownerUserId, buddySnapshotFiles.ownerUserId), eq(buddyBlobs.hash, buddySnapshotFiles.blobHash)))
    .where(and(eq(buddySnapshotFiles.snapshotId, snapshotId), eq(buddySnapshotFiles.ownerUserId, ownerUserId), eq(buddySnapshotFiles.path, path)));
  return rows.at(0)?.bytes;
}

/** A snapshot's files by path, each with its size in bytes: the blobs themselves are never read. */
export async function selectSnapshotFileSizes(db: BuddyDb, ownerUserId: UserId, snapshotId: BuddySnapshotId): Promise<readonly BuddySessionFile[]> {
  return await db
    .select({ path: buddySnapshotFiles.path, size: sql<number>`length(${buddyBlobs.bytes})` })
    .from(buddySnapshotFiles)
    .innerJoin(buddyBlobs, and(eq(buddyBlobs.ownerUserId, buddySnapshotFiles.ownerUserId), eq(buddyBlobs.hash, buddySnapshotFiles.blobHash)))
    .where(and(eq(buddySnapshotFiles.snapshotId, snapshotId), eq(buddySnapshotFiles.ownerUserId, ownerUserId)))
    .orderBy(asc(buddySnapshotFiles.path));
}

// The ids of the owner's snapshots some session still reaches: every session's head and last installed snapshot, and
// every parent and merge parent of one. Written as one subquery so the delete that reads it judges the same rows it
// deletes, with no read ahead of the batch. No null may enter it: a null in a `not in` list makes the delete match no
// row at all.
function reachedSnapshotIds(ownerUserId: UserId): SQL {
  const id = sql.identifier(buddySnapshots.id.name);
  const parentId = sql.identifier(buddySnapshots.parentId.name);
  const mergeParentId = sql.identifier(buddySnapshots.mergeParentId.name);
  return sql`(with recursive reached(id) as (
    select ${buddyBranches.headSnapshotId} from ${buddyBranches} where ${buddyBranches.ownerUserId} = ${ownerUserId}
    union select ${buddyBranches.installedSnapshotId} from ${buddyBranches}
      where ${buddyBranches.ownerUserId} = ${ownerUserId} and ${buddyBranches.installedSnapshotId} is not null
    union select child.${parentId} from reached join ${buddySnapshots} as child on child.${id} = reached.id
      where child.${parentId} is not null
    union select child.${mergeParentId} from reached join ${buddySnapshots} as child on child.${id} = reached.id
      where child.${mergeParentId} is not null
  ) select id from reached)`;
}

/**
 * Delete one of the owner's sessions and free what no other session reaches, in one batch: the branch, the snapshots
 * no remaining session reaches with their file maps, and the stored files no remaining file map names. A fork is a
 * session, so the history it shares with the deleted one stays, as do the bytes another session's files share.
 * Returns whether the owner held the session.
 */
export async function deleteSessionBranch(db: BuddyDb, ownerUserId: UserId, branchId: BuddyBranchId): Promise<boolean> {
  const named = db
    .select({ hash: buddySnapshotFiles.blobHash })
    .from(buddySnapshotFiles)
    .where(and(eq(buddySnapshotFiles.ownerUserId, buddyBlobs.ownerUserId), eq(buddySnapshotFiles.blobHash, buddyBlobs.hash)));
  const [deleted] = await db.batch(
    batchLed(
      db
        .delete(buddyBranches)
        .where(and(eq(buddyBranches.id, branchId), eq(buddyBranches.ownerUserId, ownerUserId)))
        .returning({ id: buddyBranches.id }),
      [
        db.delete(buddySnapshots).where(and(eq(buddySnapshots.ownerUserId, ownerUserId), notInArray(buddySnapshots.id, reachedSnapshotIds(ownerUserId)))),
        db.delete(buddyBlobs).where(and(eq(buddyBlobs.ownerUserId, ownerUserId), notExists(named))),
      ],
    ),
  );
  return deleted.length > 0;
}

/**
 * Delete every row the buddy database holds for one owner, or for one of its agents, in one batch. The owner is always
 * part of the match, so no call can empty the whole file. Children go first so no statement leaves a dangling
 * reference: file maps and branches name snapshots, file maps name blobs, builds, build logs and loop entries name branches.
 */
export async function purgeWorkspaceRows(db: BuddyDb, match: { readonly ownerUserId: UserId; readonly agentUserId?: UserId }): Promise<void> {
  const { ownerUserId, agentUserId } = match;
  const by = (
    table:
      | typeof buddyBlobs
      | typeof buddySnapshots
      | typeof buddySnapshotFiles
      | typeof buddyBranches
      | typeof buddyBuildLogs
      | typeof buddyLoopEntries
      | typeof buddyBuilds
      | typeof buddyDrafts
      | typeof buddyMemories
      | typeof buddyMemoryCalls
      | typeof buddySessionLimits
      | typeof buddyChatEntries,
  ): SQL | undefined => and(eq(table.ownerUserId, ownerUserId), agentUserId === undefined ? undefined : eq(table.agentUserId, agentUserId));
  await db.batch(
    batchMany([
      db.delete(buddySnapshotFiles).where(by(buddySnapshotFiles)),
      db.delete(buddyBuilds).where(by(buddyBuilds)),
      db.delete(buddyDrafts).where(by(buddyDrafts)),
      db.delete(buddyBuildLogs).where(by(buddyBuildLogs)),
      db.delete(buddyLoopEntries).where(by(buddyLoopEntries)),
      db.delete(buddyMemories).where(by(buddyMemories)),
      db.delete(buddyMemoryCalls).where(by(buddyMemoryCalls)),
      db.delete(buddySessionLimits).where(by(buddySessionLimits)),
      db.delete(buddyChatEntries).where(by(buddyChatEntries)),
      db.delete(buddyBranches).where(by(buddyBranches)),
      db.delete(buddySnapshots).where(by(buddySnapshots)),
      db.delete(buddyBlobs).where(by(buddyBlobs)),
    ]),
  );
}

/** Every distinct (owner, agent) pair the buddy database holds a row for, across every table the purge empties: an
 *  owner with only facts, a chat record or drafts is found as surely as one with sessions. */
export async function selectWorkspaceOwners(db: BuddyDb): Promise<readonly WorkspaceOwner[]> {
  const pairs = new Map<string, WorkspaceOwner>();
  for (const table of [
    buddyBlobs,
    buddySnapshots,
    buddySnapshotFiles,
    buddyBranches,
    buddyBuilds,
    buddyBuildLogs,
    buddyLoopEntries,
    buddyMemories,
    buddyMemoryCalls,
    buddySessionLimits,
    buddyChatEntries,
    buddyDrafts,
  ]) {
    const rows = await db.selectDistinct({ ownerUserId: table.ownerUserId, agentUserId: table.agentUserId }).from(table);
    for (const row of rows) {
      pairs.set(`${row.ownerUserId}|${row.agentUserId}`, row);
    }
  }
  return [...pairs.values()];
}
