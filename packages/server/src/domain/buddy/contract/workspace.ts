// domain/buddy/contract/workspace — the session shapes. A session is a branch in the buddy database (D365); its files
// are the head snapshot's.

import type { BuddySnapshotKind } from "@orb/contracts/buddy";
import type { BuddyBranchId, BuddySnapshotId, PluginId, UserId } from "@orb/kit/ids";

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
  /** What made the snapshot; a session's history reads it. */
  readonly kind: BuddySnapshotKind;
  readonly authorUserId: UserId;
  /** Path to the hex SHA-256 of its bytes. */
  readonly files: ReadonlyMap<string, string>;
  /** The bytes of every hash in `files`, by hash. A blob the owner already stores is left as it is. */
  readonly blobs: ReadonlyMap<string, Uint8Array>;
  readonly at: number;
}

/** How the user answered the buddy's proposal files: applied them, or turned them down. */
export const BUDDY_PROPOSAL_ANSWERS = ["applied", "turned-down"] as const;
export type BuddyProposalAnswer = (typeof BUDDY_PROPOSAL_ANSWERS)[number];

/** The message of the snapshot each answer writes when it takes the answered files out of the session. The buddy's next
 *  build reads its answers back from these snapshots, so the message is the answer's one record. */
export const BUDDY_PROPOSAL_ANSWER_MESSAGES = {
  applied: "approved proposals",
  "turned-down": "turned down proposals",
} as const satisfies Record<BuddyProposalAnswer, string>;

/** One answer the user gave on a session's chain: the outcome and the proposal files it took out. */
export interface BuddyProposalAnswerRow {
  readonly answer: BuddyProposalAnswer;
  readonly paths: readonly string[];
}

export interface BuddySnapshotSummary {
  readonly id: BuddySnapshotId;
  readonly parentId: BuddySnapshotId | null;
  readonly message: string;
}

/** What starting a branch answers: it started, or the owner already has a session by that name. */
export type BuddyBranchStart = "started" | "taken";

/** One session's history rows, every read and write scoped to the session's owner. */
export interface BuddySessionStore {
  /** Write the snapshot on its parent, the head the run last saw, and move this session's branch head to it, in one
   *  batch. A head that has moved since refuses the write with the building conflict. */
  readonly commit: (write: BuddySnapshotWrite & { readonly parentId: BuddySnapshotId }) => Promise<void>;
  readonly snapshot: (id: BuddySnapshotId) => Promise<BuddySnapshotSummary | undefined>;
  readonly files: (id: BuddySnapshotId) => Promise<ReadonlyMap<string, Uint8Array>>;
  readonly sessions: () => Promise<readonly BuddySession[]>;
  /** A new branch at `headSnapshotId`; "taken" when the owner already has a session by that name. */
  readonly startBranch: (branch: {
    readonly id: BuddyBranchId;
    readonly name: string;
    readonly headSnapshotId: BuddySnapshotId;
    readonly at: number;
  }) => Promise<BuddyBranchStart>;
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
export type BuddySessionRoot = Pick<BuddySnapshotWrite, "files" | "blobs" | "source"> & { readonly message?: string; readonly kind?: "start" | "fork" };

/** Start a session on a fresh root snapshot, named `name`.
 *  @throws a `DomainConflictError` when another of the owner's sessions has the name. */
export type StartNamedSession = (
  owner: { readonly ownerUserId: UserId; readonly agentUserId: UserId },
  name: string,
  root?: BuddySessionRoot,
) => Promise<BuddySession>;
