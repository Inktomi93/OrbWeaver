// domain/buddy — FRONT DOOR: the only legal external import. The buddy's principal is a D60 agent `users` row its
// user owns; its sessions live in the buddy database (D363, D365).

export { BUDDY_SNAPSHOT_AUTHORS } from "#domain/buddy/codec";
export { buddyLimitSchema } from "./codec/index.ts";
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
export { createBuddyService } from "./service.ts";
export { familiarTurnInput } from "./substrate/connection.ts";
export {
  buddyCompanionViewSchema,
  buddyExampleSchema,
  buddyGreetingSchema,
  buddyHatchMirrorRowSchema,
  buddyMemoryViewSchema,
  buddyRuleProposalViewSchema,
  buddySettingsSectionSchema,
} from "./substrate/index.ts";
export { buddyTraceReadSchema } from "./substrate/trace.ts";
// The build trace subsystem: the bounded ring an operator reads, and the automation dispatch's join from a fire
// back to the hatch whose own sheet write raised it.
export { createRecordHatchFire, readBuddyTrace, readHatchTrace, recordBuddyTrace } from "./trace/index.ts";
export { createBuddyBackup } from "./verbs/portability.ts";
export { createBuddyRoleStanding } from "./verbs/role-standing.ts";
