// domain/buddy — FRONT DOOR: the only legal external import. The buddy's principal is a D60 agent `users` row its
// user owns; its sessions live in the buddy database (D363, D365).

export type {
  BuddyApplied,
  BuddyApproval,
  BuddyDraftsReview,
  BuddyProposalViews,
  BuddyUpstreamMerge,
  BuddyViewRefusal,
  WrittenBuddyDraft,
} from "./contract/fork.ts";
export { BUDDY_DIFF_BASES, BUDDY_FILE_CHANGES, BUDDY_MERGE_CHOICES, BUDDY_MERGE_FROM, BUDDY_PLUGIN_ITEM } from "./contract/fork.ts";
export type { BuddyContextView, BuddyTranscriptEntry } from "./contract/loop.ts";
export type { BuddyBudgetView, BuddySessionFile } from "./contract/pane.ts";
export type { BuddyExpertOps, BuddyProposalOps, BuddyService } from "./contract/service.ts";
export type { BuddySession } from "./contract/workspace.ts";
export { BUDDY_SESSION_NAME_MAX } from "./contract/workspace.ts";
export { createBuddyService } from "./service.ts";
