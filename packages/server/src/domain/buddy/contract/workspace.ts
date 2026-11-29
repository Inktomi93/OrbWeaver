// domain/buddy/contract/workspace — the session shapes. A session is a branch in the buddy database (D365); its files
// are the head snapshot's.

import type { BuddyBranchId, BuddySnapshotId } from "@orb/kit/ids";

/** The longest session name a user may give. */
export const BUDDY_SESSION_NAME_MAX = 80;

export interface BuddySession {
  readonly id: BuddyBranchId;
  readonly name: string;
  readonly headSnapshotId: BuddySnapshotId;
  readonly createdAt: number;
  readonly updatedAt: number;
}
