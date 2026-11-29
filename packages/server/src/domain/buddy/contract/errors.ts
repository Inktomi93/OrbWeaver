// domain/buddy/contract/errors — the reason codes the buddy verbs throw with `DomainOperationError`.

export const BUDDY_OP_CODES = {
  /** The instance switch (`EffectiveAppConfig.buddyEnabled`) is off. */
  disabled: "buddy_disabled",
  /** The caller has not hatched a buddy, so there is no agent principal to act for. */
  notHatched: "buddy_not_hatched",
  /** A fork source, or an upstream to merge, holds files a session cannot keep (the workspace path, count or byte rule). */
  importRefused: "buddy_import_refused",
  /** The session has no import snapshot, so it has no upstream to merge. */
  notFork: "buddy_session_not_fork",
  /** The merge's choices were made against an upstream that has changed since. */
  mergeStale: "buddy_merge_stale",
  /** `hand-to-buddy` was chosen for a file that is not UTF-8 text, so it cannot carry conflict markers. */
  handOffBinary: "buddy_merge_hand_off_binary",
  /** The session's head holds no installable bundle (`manifest.json` and `main.js`). */
  notBundle: "buddy_session_not_bundle",
  /** The session's head or its bundle changed after the user reviewed it, so the approval names something else. */
  approvalStale: "buddy_approval_stale",
  /** The buddy role has no model assigned. */
  modelUnset: "buddy_model_unset",
  /** The buddy role's model makes no tool calls, and the loop needs them. */
  modelNoTools: "buddy_model_no_tools",
  /** The session's context stays past its size after compaction, so no step can start inside it. */
  contextOver: "buddy_context_over",
  /** Nothing follows the session's last compaction, so a compaction has nothing to summarize. */
  nothingToCompact: "buddy_nothing_to_compact",
  /** A backup file was made by another account: a buddy restores only into the account that made it (D362). */
  backupForeignOwner: "buddy_backup_foreign_owner",
  /** A backup file breaks the workspace rules or its own structure, or names a row another account holds. */
  backupRefused: "buddy_backup_refused",
} as const;
