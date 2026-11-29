// domain/buddy/contract/workspace — the session shapes. A session is a branch in the buddy database (D365); its files
// are the head snapshot's.

import type { BuddyBranchId, BuddySnapshotId, PluginId, UserId } from "@orb/kit/ids";

/** The longest session name a user may give. */
export const BUDDY_SESSION_NAME_MAX = 80;

export interface BuddySession {
  readonly id: BuddyBranchId;
  readonly name: string;
  readonly headSnapshotId: BuddySnapshotId;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** One snapshot a commit writes. */
export interface BuddySnapshotWrite {
  readonly id: BuddySnapshotId;
  readonly parentId: BuddySnapshotId | null;
  /** The second parent of a merge commit. */
  readonly mergeParentId?: BuddySnapshotId;
  /** An import snapshot's source: the install it came from (`null` for a showcase plugin) and its version (D365). */
  readonly source?: { readonly pluginId: PluginId | null; readonly version: string };
  readonly message: string;
  readonly authorUserId: UserId;
  /** Path to the hex SHA-256 of its bytes. */
  readonly files: ReadonlyMap<string, string>;
  /** The bytes of every hash in `files`, by hash. A blob the owner already stores is left as it is. */
  readonly blobs: ReadonlyMap<string, Uint8Array>;
  readonly at: number;
}

export interface BuddySnapshotSummary {
  readonly id: BuddySnapshotId;
  readonly parentId: BuddySnapshotId | null;
  readonly message: string;
}

/** One session's history rows, every read and write scoped to the session's owner. */
export interface BuddySessionStore {
  /** Write the snapshot and move this session's branch head to it, in one batch. */
  readonly commit: (write: BuddySnapshotWrite) => Promise<void>;
  readonly snapshot: (id: BuddySnapshotId) => Promise<BuddySnapshotSummary | undefined>;
  readonly files: (id: BuddySnapshotId) => Promise<ReadonlyMap<string, Uint8Array>>;
  readonly sessions: () => Promise<readonly BuddySession[]>;
  /** A new branch at `headSnapshotId`; "taken" when the owner already has a session by that name. */
  readonly startBranch: (branch: {
    readonly id: BuddyBranchId;
    readonly name: string;
    readonly headSnapshotId: BuddySnapshotId;
    readonly at: number;
  }) => Promise<"started" | "taken">;
}

/** One node of the owner's snapshot graph, as a merge walks it. */
export interface BuddySnapshotNode {
  readonly id: BuddySnapshotId;
  readonly parentId: BuddySnapshotId | null;
  readonly mergeParentId: BuddySnapshotId | null;
  readonly sourcePluginId: PluginId | null;
  readonly sourceVersion: string | null;
}

/** A session's root snapshot: empty, or a fork's import with its source and message. */
export type BuddySessionRoot = Pick<BuddySnapshotWrite, "files" | "blobs" | "source"> & { readonly message?: string };

/** Start a session on a fresh root snapshot, named `name`.
 *  @throws a `DomainConflictError` when another of the owner's sessions has the name. */
export type StartNamedSession = (
  owner: { readonly ownerUserId: UserId; readonly agentUserId: UserId },
  name: string,
  root?: BuddySessionRoot,
) => Promise<BuddySession>;
