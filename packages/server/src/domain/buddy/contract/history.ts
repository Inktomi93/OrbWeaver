// domain/buddy/contract/history — the shapes of a session's history read as a git log (D365): its snapshots newest first,
// the files one changed, and what a restore answers. A snapshot's kind is the record of what made it; the message is
// the author's own words and is shown, never read.

import type { BuddySnapshotKind } from "@orb/contracts/buddy";
import type { BuddySnapshotId } from "@orb/kit/ids";
import type { BuddySnapshotAuthor } from "#primitives/serde/buddy";
import type { BuddyFileChange } from "./fork.ts";

/** How many files a snapshot added, changed and removed against its parent. */
export interface BuddyHistoryFiles {
  readonly added: number;
  readonly changed: number;
  readonly removed: number;
}

/** One snapshot of a session's history. A root has no parent and counts every file it holds as added; a merge counts
 *  against the session's own line, its first parent. */
export interface BuddyHistoryEntry {
  readonly id: BuddySnapshotId;
  readonly parentId: BuddySnapshotId | null;
  readonly createdAt: number;
  readonly kind: BuddySnapshotKind;
  readonly author: BuddySnapshotAuthor;
  readonly message: string;
  readonly files: BuddyHistoryFiles;
}

/** One page of a session's history, newest first. `next` is the snapshot the following page starts at, or `null` at the
 *  session's first. */
export interface BuddyHistoryPage {
  readonly entries: readonly BuddyHistoryEntry[];
  readonly next: BuddySnapshotId | null;
}

/** One file two snapshots hold differently, as text on each side; a side the file lacks reads `null`, and a file that
 *  is not text sets `binary` and carries no text. */
export interface BuddySnapshotFileDiff {
  readonly path: string;
  readonly change: BuddyFileChange["change"];
  readonly binary: boolean;
  readonly base: string | null;
  readonly head: string | null;
}
