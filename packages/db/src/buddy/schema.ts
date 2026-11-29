// buddy/schema — the buddy database's tables (producer: domain/buddy). This file is its own SQLite database with its
// own migration chain (`drizzle.buddy.config.ts`), never part of the main schema barrel (D363).
//
// EVERY ROW CARRIES `owner_user_id` AND `agent_user_id`. They name rows in the MAIN database, and SQLite enforces no
// foreign key across files, so nothing here cascades from a user delete. The buddy delete verb's purge and the boot
// orphan sweep are what keep these rows from outliving their owner or agent.
//
// A snapshot is immutable: a path-to-blob map with up to two parents (a merge has two), a message and its author. A
// branch names a head snapshot. Blobs are content-addressed per owner, so a purge never reads another user's rows.

import type { BuddyProposalKind } from "@orb/contracts/buddy";
import { BUDDY_PROPOSAL_KINDS } from "@orb/contracts/buddy";
import type { BuddyBranchId, BuddyBuildLogId, BuddyDraftId, BuddySnapshotId, PluginId, UserId, WorkloadId } from "@orb/kit/ids";
import type { JsonValue, UnreadableJsonText } from "@orb/kit/json";
import { sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { check, foreignKey, index, integer, primaryKey, real, sqliteTable, uniqueIndex } from "drizzle-orm/sqlite-core";
import { bytesBlob, nulFreeText, stampColumn, storedJsonText } from "../custom-types/index.ts";
import { checkList } from "../query/check-list.ts";

export const buddyBlobs = sqliteTable(
  "buddy_blobs",
  {
    ownerUserId: nulFreeText("owner_user_id").$type<UserId>().notNull(),
    agentUserId: nulFreeText("agent_user_id").$type<UserId>().notNull(),
    /** The lowercase hex SHA-256 of `bytes`. */
    hash: nulFreeText("hash").notNull(),
    bytes: bytesBlob("bytes").notNull(),
    createdAt: stampColumn("created_at"),
  },
  (t) => [primaryKey({ columns: [t.ownerUserId, t.hash] })],
);

export const buddySnapshots = sqliteTable(
  "buddy_snapshots",
  {
    id: nulFreeText("id").$type<BuddySnapshotId>().primaryKey(),
    ownerUserId: nulFreeText("owner_user_id").$type<UserId>().notNull(),
    agentUserId: nulFreeText("agent_user_id").$type<UserId>().notNull(),
    parentId: nulFreeText("parent_id")
      .$type<BuddySnapshotId>()
      .references((): AnySQLiteColumn => buddySnapshots.id),
    /** The second parent of a merge commit. */
    mergeParentId: nulFreeText("merge_parent_id")
      .$type<BuddySnapshotId>()
      .references((): AnySQLiteColumn => buddySnapshots.id),
    message: nulFreeText("message").notNull(),
    /** The buddy's agent principal or its user. */
    authorUserId: nulFreeText("author_user_id").$type<UserId>().notNull(),
    /** A fork's import snapshot names the plugin and version it came from (D365). */
    sourcePluginId: nulFreeText("source_plugin_id").$type<PluginId>(),
    sourceVersion: nulFreeText("source_version"),
    createdAt: stampColumn("created_at"),
  },
  (t) => [index("buddy_snapshots_owner_idx").on(t.ownerUserId), index("buddy_snapshots_parent_idx").on(t.parentId)],
);

export const buddySnapshotFiles = sqliteTable(
  "buddy_snapshot_files",
  {
    snapshotId: nulFreeText("snapshot_id")
      .$type<BuddySnapshotId>()
      .notNull()
      .references(() => buddySnapshots.id, { onDelete: "cascade" }),
    ownerUserId: nulFreeText("owner_user_id").$type<UserId>().notNull(),
    agentUserId: nulFreeText("agent_user_id").$type<UserId>().notNull(),
    path: nulFreeText("path").notNull(),
    blobHash: nulFreeText("blob_hash").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.snapshotId, t.path] }),
    foreignKey({ columns: [t.ownerUserId, t.blobHash], foreignColumns: [buddyBlobs.ownerUserId, buddyBlobs.hash] }),
    index("buddy_snapshot_files_blob_idx").on(t.ownerUserId, t.blobHash),
  ],
);

export const buddyBranches = sqliteTable(
  "buddy_branches",
  {
    id: nulFreeText("id").$type<BuddyBranchId>().primaryKey(),
    ownerUserId: nulFreeText("owner_user_id").$type<UserId>().notNull(),
    agentUserId: nulFreeText("agent_user_id").$type<UserId>().notNull(),
    name: nulFreeText("name").notNull(),
    headSnapshotId: nulFreeText("head_snapshot_id")
      .$type<BuddySnapshotId>()
      .notNull()
      .references(() => buddySnapshots.id),
    /** The snapshot this session last installed: the base of its next approval diff while the installed row still
     *  holds that snapshot's bundle. */
    installedSnapshotId: nulFreeText("installed_snapshot_id")
      .$type<BuddySnapshotId>()
      .references(() => buddySnapshots.id, { onDelete: "set null" }),
    createdAt: stampColumn("created_at"),
    updatedAt: stampColumn("updated_at"),
  },
  (t) => [uniqueIndex("buddy_branches_owner_name_unique").on(t.ownerUserId, t.name)],
);

export const buddyBuildLogs = sqliteTable(
  "buddy_build_logs",
  {
    id: nulFreeText("id").$type<BuddyBuildLogId>().primaryKey(),
    ownerUserId: nulFreeText("owner_user_id").$type<UserId>().notNull(),
    agentUserId: nulFreeText("agent_user_id").$type<UserId>().notNull(),
    /** The session the run belongs to: `logs` and the repeat check read only that session's rows. */
    branchId: nulFreeText("branch_id")
      .$type<BuddyBranchId>()
      .notNull()
      .references(() => buddyBranches.id, { onDelete: "cascade" }),
    /** The script the run executed. */
    command: nulFreeText("command").notNull(),
    /** The full stdout and stderr as UTF-8, before any compression the model's copy gets (D366). Bytes, not text, so a
     *  NUL in the output survives and `logs` returns it unchanged. */
    stdout: bytesBlob("stdout").notNull(),
    stderr: bytesBlob("stderr").notNull(),
    exitCode: integer("exit_code").notNull(),
    createdAt: stampColumn("created_at"),
  },
  (t) => [index("buddy_build_logs_owner_idx").on(t.ownerUserId, t.createdAt), index("buddy_build_logs_branch_idx").on(t.branchId, t.createdAt)],
);

/** A session's record (D366): every user message, model step, tool result and compaction, in `seq` order. Append-only:
 *  trimming and compaction change only what a step sends, never these rows. */
export const buddyLoopEntries = sqliteTable(
  "buddy_loop_entries",
  {
    ownerUserId: nulFreeText("owner_user_id").$type<UserId>().notNull(),
    agentUserId: nulFreeText("agent_user_id").$type<UserId>().notNull(),
    branchId: nulFreeText("branch_id")
      .$type<BuddyBranchId>()
      .notNull()
      .references(() => buddyBranches.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    /** The entry, its kind included; the buddy domain parses it on read. */
    body: storedJsonText("body").$type<JsonValue | UnreadableJsonText>().notNull(),
    createdAt: stampColumn("created_at"),
  },
  (t) => [primaryKey({ columns: [t.branchId, t.seq] }), index("buddy_loop_entries_owner_idx").on(t.ownerUserId)],
);

/** A draft the buddy made in chat (D364): one proposal item the host parsed with its kind's schema, waiting for its
 *  user's approval. It has no workspace: the row is immutable, so it is its own pin, and approving deletes it. */
export const buddyDrafts = sqliteTable(
  "buddy_drafts",
  {
    id: nulFreeText("id").$type<BuddyDraftId>().primaryKey(),
    ownerUserId: nulFreeText("owner_user_id").$type<UserId>().notNull(),
    agentUserId: nulFreeText("agent_user_id").$type<UserId>().notNull(),
    kind: nulFreeText("kind").$type<BuddyProposalKind>().notNull(),
    /** The draft as the tool sent it, stored only once its kind's parse admitted it; the approval parses it again. */
    value: storedJsonText("value").$type<JsonValue | UnreadableJsonText>().notNull(),
    createdAt: stampColumn("created_at"),
  },
  (t) => [
    index("buddy_drafts_owner_idx").on(t.ownerUserId, t.createdAt),
    check("buddy_drafts_kind_check", sql.raw(`kind in (${checkList(BUDDY_PROPOSAL_KINDS)})`)),
  ],
);

/** A build the workloads queue runs (D366): the session it works in and where in the record it started, so a rerun
 *  after a restart continues the same build instead of starting a second, and its spend is read back from the entries
 *  after `start_seq`. The caps are the build's own; a null money cap sets none. */
export const buddyBuilds = sqliteTable(
  "buddy_builds",
  {
    /** The main database's `workloads.id`; no foreign key reaches across files. */
    workloadId: nulFreeText("workload_id").$type<WorkloadId>().primaryKey(),
    ownerUserId: nulFreeText("owner_user_id").$type<UserId>().notNull(),
    agentUserId: nulFreeText("agent_user_id").$type<UserId>().notNull(),
    branchId: nulFreeText("branch_id")
      .$type<BuddyBranchId>()
      .notNull()
      .references(() => buddyBranches.id, { onDelete: "cascade" }),
    /** The last entry before the build's own: the build's record and spend are the entries after it. */
    startSeq: integer("start_seq").notNull(),
    tokenCap: integer("token_cap").notNull(),
    usdCap: real("usd_cap"),
    createdAt: stampColumn("created_at"),
  },
  (t) => [
    index("buddy_builds_owner_idx").on(t.ownerUserId, t.branchId),
    check("buddy_builds_token_cap_check", sql`${t.tokenCap} > 0`),
    check("buddy_builds_usd_cap_check", sql`${t.usdCap} is null or ${t.usdCap} > 0`),
  ],
);
