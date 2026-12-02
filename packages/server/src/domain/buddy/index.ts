// domain/buddy — FRONT DOOR: the only legal external import. The buddy's principal is a D60 agent `users` row its
// user owns; its sessions live in the buddy database (D363, D365).

export { BUDDY_SNAPSHOT_AUTHORS } from "#primitives/serde/buddy";
export { BUDDY_OP_CODES } from "./contract/errors.ts";
export type {
  BuddyApplied,
  BuddyApproval,
  BuddyDraftsReview,
  BuddyListedSession,
  BuddyProposalViews,
  BuddyUpstreamMerge,
  BuddyViewRefusal,
} from "./contract/fork.ts";
export { BUDDY_DIFF_BASES, BUDDY_FILE_CHANGES, BUDDY_FORK_SOURCE_KINDS, BUDDY_MERGE_FROM } from "./contract/fork.ts";
export type { BuddyHistoryPage, BuddySnapshotFileDiff } from "./contract/history.ts";
export type { BuddyContextView, BuddyTranscriptEntry } from "./contract/loop.ts";
export { BUDDY_HOST_COMMANDS } from "./contract/loop.ts";
export type { BuddyBudgetView, BuddySessionFile } from "./contract/pane.ts";
export type { BuddyPortabilityService } from "./contract/portability.ts";
export type { BuddyExpertOps, BuddyHostedRule, BuddyProposalOps, BuddyService } from "./contract/service.ts";
export { BUDDY_ACTIVITIES } from "./contract/service.ts";
export type { BuddySession } from "./contract/workspace.ts";
// The hatch trace's WRITE half (4505): the automation dispatch joins a fire back to the hatch whose own sheet write
// raised it. The asset id is the join, and the buddy's hatch tables are the only place it is written.
export { createRecordHatchFire } from "./hatch-fire.ts";
// The drawn-sheet allocator: a packed run happens once per run, so the persistence suite that proves a deleted drawing's
// number stays a gap reads the allocator itself, through this door.
export { insertDrawnSheet } from "./persistence/hatch.ts";
export { createBuddyService } from "./service.ts";
export { readBuddyTrace, readHatchTrace, recordBuddyTrace } from "./trace.ts";
export { createBuddyBackup } from "./verbs/portability.ts";
