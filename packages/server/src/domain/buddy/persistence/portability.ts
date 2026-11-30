// domain/buddy/persistence/portability — the reads a buddy backup writes from and the writes a restore makes (D362).
// Every read names the owner. A restore writes only under the (owner, agent) pair its verb resolved from the restoring
// account, never under a pair the file names, and it adds rows without ever updating or deleting one. The verb checks
// the file's ids against what the box holds first (`selectHeldIds`, `selectHeldDraftIds`), so no statement here attaches a restored row to
// another account's snapshot, branch, log, build or draft.

import type { BuddyDb, Db } from "@orb/db";
import { buddyReactions, buddySettings } from "@orb/db";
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
import { batchMany, chunkRows } from "@orb/db/query";
import type { BuddyBranchId, BuddyBuildLogId, BuddyDraftId, BuddyMemoryId, BuddySnapshotId, UserId, WorkloadId } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import { UnreadableJsonText } from "@orb/kit/json";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { PortableBuddyAgent, PortableBuddySession } from "#primitives/serde/buddy";
import { selectMemories } from "./memories.ts";
import { trimReactions } from "./reactions.ts";
import type { WorkspaceAddition, WorkspaceOwner } from "./workspace.ts";

type Branch = PortableBuddySession["branch"];
type Snapshot = PortableBuddySession["snapshots"][number];

// Columns per inserted row of each table, which sets how many rows one statement may carry.
const BLOB_COLUMNS = 5;
const SNAPSHOT_COLUMNS = 11;
const FILE_COLUMNS = 5;
const BUILD_COLUMNS = 10;
const LOG_COLUMNS = 10;
const ENTRY_COLUMNS = 6;
const DRAFT_COLUMNS = 6;
const CHAT_COLUMNS = 5;
const MEMORY_COLUMNS = 9;
const MEMORY_CALL_COLUMNS = 7;

// ── the main database: settings ────────────────────────────────────────────────────────────────

/** The agent's context size and its kept reaction lines, newest first, as the agent part carries them. */
export async function selectAgentBackup(db: Db, agentUserId: UserId): Promise<Pick<PortableBuddyAgent, "contextTokens" | "reactions">> {
  const settings = await db
    .select({ value: buddySettings.contextTokens, updatedAt: buddySettings.updatedAt })
    .from(buddySettings)
    .where(eq(buddySettings.agentUserId, agentUserId));
  const reactions = await db
    .select({ eventKey: buddyReactions.eventKey, event: buddyReactions.event, line: buddyReactions.line, source: buddyReactions.source, at: buddyReactions.at })
    .from(buddyReactions)
    .where(eq(buddyReactions.agentUserId, agentUserId))
    .orderBy(desc(buddyReactions.at));
  return { contextTokens: settings.at(0) ?? null, reactions };
}

/**
 * Give an agent with no context size the size the file carries, and add the reaction lines it does not hold, kept to the
 * history cap. A size the agent already holds is the user's current answer and stands, as does a line for an event it
 * already answered. Grants are never restored: the user approves them on this box. Returns whether it wrote anything.
 */
export async function restoreAgentBackup(db: Db, agentUserId: UserId, part: Pick<PortableBuddyAgent, "contextTokens" | "reactions">): Promise<boolean> {
  // Oldest first, so lines of one instant keep their order under the history's write-order tiebreak.
  const lines = part.reactions.toReversed().map((reaction) => ({ ...reaction, agentUserId }));
  const said = lines.length === 0 ? [] : await db.insert(buddyReactions).values(lines).onConflictDoNothing().returning({ eventKey: buddyReactions.eventKey });
  await trimReactions(db, agentUserId);
  if (part.contextTokens === null) {
    return said.length > 0;
  }
  const written = await db
    .insert(buddySettings)
    .values({ agentUserId, contextTokens: part.contextTokens.value, updatedAt: part.contextTokens.updatedAt })
    .onConflictDoNothing()
    .returning({ agentUserId: buddySettings.agentUserId });
  return written.length > 0 || said.length > 0;
}

// ── the buddy database: reads a session part is built from ─────────────────────────────────────

export async function selectBranchRows(db: BuddyDb, ownerUserId: UserId): Promise<readonly Branch[]> {
  return await db
    .select({
      id: buddyBranches.id,
      name: buddyBranches.name,
      headSnapshotId: buddyBranches.headSnapshotId,
      installedSnapshotId: buddyBranches.installedSnapshotId,
      createdAt: buddyBranches.createdAt,
      updatedAt: buddyBranches.updatedAt,
    })
    .from(buddyBranches)
    .where(eq(buddyBranches.ownerUserId, ownerUserId))
    .orderBy(asc(buddyBranches.createdAt), asc(buddyBranches.id));
}

/** The snapshots in `ids` the owner holds, each with its file map, in `ids` order. A snapshot's author is `agent`
 *  when the buddy's principal wrote it and `owner` otherwise: the column holds only those two. */
export async function selectSnapshotRows(db: BuddyDb, owner: WorkspaceOwner, ids: readonly BuddySnapshotId[]): Promise<readonly Snapshot[]> {
  const rows = await db
    .select({
      id: buddySnapshots.id,
      parentId: buddySnapshots.parentId,
      mergeParentId: buddySnapshots.mergeParentId,
      message: buddySnapshots.message,
      kind: buddySnapshots.kind,
      authorUserId: buddySnapshots.authorUserId,
      sourcePluginId: buddySnapshots.sourcePluginId,
      sourceVersion: buddySnapshots.sourceVersion,
      createdAt: buddySnapshots.createdAt,
    })
    .from(buddySnapshots)
    .where(and(eq(buddySnapshots.ownerUserId, owner.ownerUserId), inArray(buddySnapshots.id, ids)));
  const files = await db
    .select({ snapshotId: buddySnapshotFiles.snapshotId, path: buddySnapshotFiles.path, blobHash: buddySnapshotFiles.blobHash })
    .from(buddySnapshotFiles)
    .where(and(eq(buddySnapshotFiles.ownerUserId, owner.ownerUserId), inArray(buddySnapshotFiles.snapshotId, ids)));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const maps = new Map<BuddySnapshotId, Record<string, string>>(ids.map((id) => [id, {}]));
  for (const file of files) {
    const map = maps.get(file.snapshotId);
    if (map !== undefined) {
      map[file.path] = file.blobHash;
    }
  }
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined
      ? []
      : [
          {
            id,
            parentId: row.parentId,
            mergeParentId: row.mergeParentId,
            message: row.message,
            kind: row.kind,
            author: row.authorUserId === owner.agentUserId ? ("agent" as const) : ("owner" as const),
            sourcePluginId: row.sourcePluginId,
            sourceVersion: row.sourceVersion,
            createdAt: row.createdAt,
            files: maps.get(id) ?? {},
          },
        ];
  });
}

export async function selectBlobRows(db: BuddyDb, ownerUserId: UserId, hashes: readonly string[]): Promise<PortableBuddySession["blobs"]> {
  const blobs: PortableBuddySession["blobs"][number][] = [];
  for (const chunk of chunkRows(hashes, 1)) {
    blobs.push(
      ...(await db
        .select({ hash: buddyBlobs.hash, createdAt: buddyBlobs.createdAt, bytes: buddyBlobs.bytes })
        .from(buddyBlobs)
        .where(and(eq(buddyBlobs.ownerUserId, ownerUserId), inArray(buddyBlobs.hash, chunk)))
        .orderBy(asc(buddyBlobs.hash))),
    );
  }
  return blobs;
}

export async function selectSessionRecord(
  db: BuddyDb,
  ownerUserId: UserId,
  branchId: BuddyBranchId,
): Promise<Pick<PortableBuddySession, "builds" | "logs" | "entries" | "limit" | "memoryCalls">> {
  const builds = await db
    .select({
      workloadId: buddyBuilds.workloadId,
      startSeq: buddyBuilds.startSeq,
      ordinal: buddyBuilds.ordinal,
      preamble: buddyBuilds.preamble,
      outcome: buddyBuilds.outcome,
      endedAt: buddyBuilds.endedAt,
      createdAt: buddyBuilds.createdAt,
    })
    .from(buddyBuilds)
    .where(and(eq(buddyBuilds.ownerUserId, ownerUserId), eq(buddyBuilds.branchId, branchId)))
    .orderBy(asc(buddyBuilds.createdAt), asc(buddyBuilds.workloadId));
  const logs = await db
    .select({
      id: buddyBuildLogs.id,
      command: buddyBuildLogs.command,
      stdout: buddyBuildLogs.stdout,
      stderr: buddyBuildLogs.stderr,
      exitCode: buddyBuildLogs.exitCode,
      createdAt: buddyBuildLogs.createdAt,
    })
    .from(buddyBuildLogs)
    .where(and(eq(buddyBuildLogs.ownerUserId, ownerUserId), eq(buddyBuildLogs.branchId, branchId)))
    .orderBy(asc(buddyBuildLogs.createdAt), asc(buddyBuildLogs.id));
  const stored = await db
    .select({ seq: buddyLoopEntries.seq, body: buddyLoopEntries.body, createdAt: buddyLoopEntries.createdAt })
    .from(buddyLoopEntries)
    .where(and(eq(buddyLoopEntries.ownerUserId, ownerUserId), eq(buddyLoopEntries.branchId, branchId)))
    .orderBy(asc(buddyLoopEntries.seq));
  const entries = stored.map(({ body, ...entry }) => ({ ...entry, body: readable(body, `loop entry ${String(entry.seq)} of ${branchId}`) }));
  const limits = await db
    .select({ tokens: buddySessionLimits.tokenLimit, usd: buddySessionLimits.usdLimit, updatedAt: buddySessionLimits.updatedAt })
    .from(buddySessionLimits)
    .where(and(eq(buddySessionLimits.ownerUserId, ownerUserId), eq(buddySessionLimits.branchId, branchId)));
  const limit = limits.at(0);
  const memoryCalls = await db
    .select({
      throughSeq: buddyMemoryCalls.throughSeq,
      tokens: buddyMemoryCalls.tokens,
      costUsd: buddyMemoryCalls.costUsd,
      createdAt: buddyMemoryCalls.createdAt,
    })
    .from(buddyMemoryCalls)
    .where(and(eq(buddyMemoryCalls.ownerUserId, ownerUserId), eq(buddyMemoryCalls.branchId, branchId)))
    .orderBy(asc(buddyMemoryCalls.throughSeq));
  return {
    builds,
    logs,
    entries,
    limit: limit === undefined ? null : { value: { tokens: limit.tokens, usd: limit.usd }, updatedAt: limit.updatedAt },
    memoryCalls,
  };
}

// A row this build cannot read is a defect in the writer, never data to guess at (`selectLoopEntries` fails the same way).
function readable(value: JsonValue | UnreadableJsonText, what: string): JsonValue {
  if (value instanceof UnreadableJsonText) {
    throw new TypeError(`${what} holds text that is not JSON`);
  }
  return value;
}

/** The owner's drafts, chat-area record and facts, kept or waiting, as the agent part carries them. */
export async function selectOwnerRows(db: BuddyDb, ownerUserId: UserId): Promise<Pick<PortableBuddyAgent, "drafts" | "chatEntries" | "memories">> {
  const drafts = await db
    .select({ id: buddyDrafts.id, kind: buddyDrafts.kind, value: buddyDrafts.value, createdAt: buddyDrafts.createdAt })
    .from(buddyDrafts)
    .where(eq(buddyDrafts.ownerUserId, ownerUserId))
    .orderBy(asc(buddyDrafts.createdAt), asc(buddyDrafts.id));
  const chat = await db
    .select({ seq: buddyChatEntries.seq, body: buddyChatEntries.body, createdAt: buddyChatEntries.createdAt })
    .from(buddyChatEntries)
    .where(eq(buddyChatEntries.ownerUserId, ownerUserId))
    .orderBy(asc(buddyChatEntries.seq));
  return {
    drafts: drafts.map(({ value, ...draft }) => ({ ...draft, value: readable(value, `draft ${draft.id}`) })),
    chatEntries: chat.map(({ body, ...entry }) => ({ ...entry, body: readable(body, `chat entry ${String(entry.seq)}`) })),
    memories: await selectMemories(db, ownerUserId),
  };
}

// ── the buddy database: what a restore checks and writes ───────────────────────────────────────

/** What the buddy database already holds under the ids a session part carries. */
export interface HeldIds {
  /** The ids of rows another account holds: a part naming one is refused. */
  readonly foreign: readonly string[];
  readonly branch: boolean;
  readonly snapshots: ReadonlySet<BuddySnapshotId>;
  readonly logs: ReadonlySet<BuddyBuildLogId>;
  readonly builds: ReadonlySet<WorkloadId>;
}

export async function selectHeldIds(db: BuddyDb, ownerUserId: UserId, part: PortableBuddySession): Promise<HeldIds> {
  const foreign: string[] = [];
  const mine = <T extends string>(rows: readonly { readonly id: T; readonly ownerUserId: UserId }[]): Set<T> => {
    for (const row of rows) {
      if (row.ownerUserId !== ownerUserId) {
        foreign.push(row.id);
      }
    }
    return new Set(rows.filter((row) => row.ownerUserId === ownerUserId).map((row) => row.id));
  };
  const branches = await db
    .select({ id: buddyBranches.id, ownerUserId: buddyBranches.ownerUserId })
    .from(buddyBranches)
    .where(eq(buddyBranches.id, part.branch.id));
  const snapshots = await db
    .select({ id: buddySnapshots.id, ownerUserId: buddySnapshots.ownerUserId })
    .from(buddySnapshots)
    .where(
      inArray(
        buddySnapshots.id,
        part.snapshots.map((snapshot) => snapshot.id),
      ),
    );
  const logs = await db
    .select({ id: buddyBuildLogs.id, ownerUserId: buddyBuildLogs.ownerUserId })
    .from(buddyBuildLogs)
    .where(
      inArray(
        buddyBuildLogs.id,
        part.logs.map((log) => log.id),
      ),
    );
  const builds = await db
    .select({ id: buddyBuilds.workloadId, ownerUserId: buddyBuilds.ownerUserId })
    .from(buddyBuilds)
    .where(
      inArray(
        buddyBuilds.workloadId,
        part.builds.map((build) => build.workloadId),
      ),
    );
  const branchHeld = mine(branches).size > 0;
  return { branch: branchHeld, snapshots: mine(snapshots), logs: mine(logs), builds: mine(builds), foreign };
}

export async function selectBranchNames(db: BuddyDb, ownerUserId: UserId): Promise<ReadonlySet<string>> {
  return new Set((await selectBranchRows(db, ownerUserId)).map((branch) => branch.name));
}

// The snapshots of `part` the owner does not hold: the ones a restore writes.
const freshSnapshots = (part: PortableBuddySession, held: HeldIds): readonly Snapshot[] =>
  part.snapshots.filter((snapshot) => !held.snapshots.has(snapshot.id));

/** What {@link insertSessionPart} adds to the owner's workspace for a session the owner does not hold. Every row counts,
 *  whoever wrote it: the file is outside input, so a snapshot it says its user wrote is no answer the user gave here. */
export function sessionPartAddition(part: PortableBuddySession, held: HeldIds): WorkspaceAddition {
  const fresh = freshSnapshots(part, held);
  return {
    counts: { snapshots: fresh.length, "file-entries": fresh.reduce((sum, snapshot) => sum + Object.keys(snapshot.files).length, 0), sessions: 1 },
    blobs: new Map(part.blobs.map((blob) => [blob.hash, blob.bytes])),
  };
}

/**
 * Write one session part in one batch under `owner`: the blobs and snapshots the owner lacks, their file maps, the
 * branch under `name`, and its builds, build logs and loop entries. A row the owner already holds under its id is left
 * as it is. Parents come first, so a snapshot's parent exists when the snapshot is written.
 */
export async function insertSessionPart(
  db: BuddyDb,
  owner: WorkspaceOwner,
  part: PortableBuddySession,
  plan: { readonly held: HeldIds; readonly name: string },
): Promise<void> {
  const { held, name } = plan;
  const authors = { agent: owner.agentUserId, owner: owner.ownerUserId };
  const fresh = freshSnapshots(part, held);
  const stmts = [
    ...chunkRows(part.blobs, BLOB_COLUMNS).map((rows) =>
      db
        .insert(buddyBlobs)
        .values(rows.map(({ hash, bytes, createdAt }) => ({ ...owner, hash, bytes, createdAt })))
        .onConflictDoNothing(),
    ),
    ...chunkRows(fresh, SNAPSHOT_COLUMNS).map((rows) =>
      db.insert(buddySnapshots).values(
        rows.map((snapshot) => ({
          id: snapshot.id,
          ...owner,
          parentId: snapshot.parentId,
          mergeParentId: snapshot.mergeParentId,
          message: snapshot.message,
          kind: snapshot.kind,
          authorUserId: authors[snapshot.author],
          sourcePluginId: snapshot.sourcePluginId,
          sourceVersion: snapshot.sourceVersion,
          createdAt: snapshot.createdAt,
        })),
      ),
    ),
    ...chunkRows(
      fresh.flatMap((snapshot) => Object.entries(snapshot.files).map(([path, blobHash]) => ({ snapshotId: snapshot.id, path, blobHash }))),
      FILE_COLUMNS,
    ).map((rows) => db.insert(buddySnapshotFiles).values(rows.map((row) => ({ ...row, ...owner })))),
    db.insert(buddyBranches).values({ ...part.branch, name, ...owner }),
    ...chunkRows(
      part.builds.filter((build) => !held.builds.has(build.workloadId)),
      BUILD_COLUMNS,
    ).map((rows) => db.insert(buddyBuilds).values(rows.map((build) => ({ ...build, branchId: part.branch.id, ...owner })))),
    ...chunkRows(
      part.logs.filter((log) => !held.logs.has(log.id)),
      LOG_COLUMNS,
    ).map((rows) => db.insert(buddyBuildLogs).values(rows.map((log) => ({ ...log, branchId: part.branch.id, ...owner })))),
    ...chunkRows(part.entries, ENTRY_COLUMNS).map((rows) =>
      db.insert(buddyLoopEntries).values(rows.map((entry) => ({ ...entry, branchId: part.branch.id, ...owner }))),
    ),
    ...(part.limit === null
      ? []
      : [
          db.insert(buddySessionLimits).values({
            branchId: part.branch.id,
            ...owner,
            tokenLimit: part.limit.value.tokens,
            usdLimit: part.limit.value.usd,
            updatedAt: part.limit.updatedAt,
          }),
        ]),
    ...chunkRows(part.memoryCalls, MEMORY_CALL_COLUMNS).map((rows) =>
      db.insert(buddyMemoryCalls).values(rows.map((call) => ({ ...call, branchId: part.branch.id, ...owner }))),
    ),
  ];
  await db.batch(batchMany(stmts));
}

/** The draft ids in `ids` the buddy database holds: another account's, which refuse a part, and the owner's own. */
export async function selectHeldDraftIds(
  db: BuddyDb,
  ownerUserId: UserId,
  ids: readonly BuddyDraftId[],
): Promise<{ readonly foreign: readonly BuddyDraftId[]; readonly mine: ReadonlySet<BuddyDraftId> }> {
  const rows =
    ids.length === 0 ? [] : await db.select({ id: buddyDrafts.id, ownerUserId: buddyDrafts.ownerUserId }).from(buddyDrafts).where(inArray(buddyDrafts.id, ids));
  return {
    foreign: rows.filter((row) => row.ownerUserId !== ownerUserId).map((row) => row.id),
    mine: new Set(rows.filter((row) => row.ownerUserId === ownerUserId).map((row) => row.id)),
  };
}

/** The fact ids in `ids` the buddy database holds: another account's, which refuse a part, and the owner's own. */
export async function selectHeldMemoryIds(
  db: BuddyDb,
  ownerUserId: UserId,
  ids: readonly BuddyMemoryId[],
): Promise<{ readonly foreign: readonly BuddyMemoryId[]; readonly mine: ReadonlySet<BuddyMemoryId> }> {
  const rows =
    ids.length === 0
      ? []
      : await db.select({ id: buddyMemories.id, ownerUserId: buddyMemories.ownerUserId }).from(buddyMemories).where(inArray(buddyMemories.id, ids));
  return {
    foreign: rows.filter((row) => row.ownerUserId !== ownerUserId).map((row) => row.id),
    mine: new Set(rows.filter((row) => row.ownerUserId === ownerUserId).map((row) => row.id)),
  };
}

/** Whether the owner's chat area holds any entry. */
export async function holdsChatEntries(db: BuddyDb, ownerUserId: UserId): Promise<boolean> {
  return (await db.select({ seq: buddyChatEntries.seq }).from(buddyChatEntries).where(eq(buddyChatEntries.ownerUserId, ownerUserId)).limit(1)).length > 0;
}

/** Write the agent part's owner-wide rows in one batch under `owner`: the drafts it carries, the chat record, and the facts.
 *  A fact the owner already holds, under its id or as the same kind and text, is left as it is: a restore never counts a
 *  use or changes a fact's consent. */
export async function insertOwnerRows(
  db: BuddyDb,
  owner: WorkspaceOwner,
  rows: Pick<PortableBuddyAgent, "drafts" | "chatEntries" | "memories">,
): Promise<void> {
  const stmts = [
    ...chunkRows(rows.memories, MEMORY_COLUMNS).map((chunk) =>
      db
        .insert(buddyMemories)
        .values(chunk.map((memory) => ({ ...memory, ...owner })))
        .onConflictDoNothing(),
    ),
    ...chunkRows(rows.drafts, DRAFT_COLUMNS).map((chunk) => db.insert(buddyDrafts).values(chunk.map((draft) => ({ ...draft, ...owner })))),
    ...chunkRows(rows.chatEntries, CHAT_COLUMNS).map((chunk) => db.insert(buddyChatEntries).values(chunk.map((entry) => ({ ...entry, ...owner })))),
  ];
  if (stmts.length > 0) {
    await db.batch(batchMany(stmts));
  }
}
