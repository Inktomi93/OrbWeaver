// domain/buddy/contract/errors — the reason codes the buddy verbs throw with `DomainOperationError`.

export const BUDDY_OP_CODES = {
  /** The instance switch (`EffectiveAppConfig.buddyEnabled`) is off. */
  disabled: "buddy_disabled",
  /** The caller has not hatched a buddy, so there is no agent principal to act for. */
  notHatched: "buddy_not_hatched",
  /** The caller turned their buddy off: its agent principal's own `users.enabled` is false (D60). */
  off: "buddy_off",
  /** An admin disabled the buddy's user: the owner's own `users.enabled` is false, so the buddy acts for no one (D60). */
  accountDisabled: "buddy_account_disabled",
  /** A fork source, or an upstream to merge, holds files a session cannot keep (the workspace path, count or byte rule). */
  importRefused: "buddy_import_refused",
  /** The session has no import snapshot, so it has no upstream to merge. */
  notFork: "buddy_session_not_fork",
  /** A merge from the install found no install of the session's plugin among the caller's plugins. */
  notInstalled: "buddy_session_not_installed",
  /** The merge's choices were made against an upstream that has changed since. */
  mergeStale: "buddy_merge_stale",
  /** `hand-to-buddy` was chosen for a file that is not UTF-8 text, so it cannot carry conflict markers. */
  handOffBinary: "buddy_merge_hand_off_binary",
  /** The session's head holds no installable bundle (`manifest.json` and `main.js`). */
  notBundle: "buddy_session_not_bundle",
  /** The session's head or its bundle changed after the user reviewed it, so the approval names something else. */
  approvalStale: "buddy_approval_stale",
  /** An approved proposal is refused at approval: its kind's grant is gone, or its file no longer parses as one. */
  approvalRefused: "buddy_approval_refused",
  /** An install the user approved with enable landed, but the plugin did not start; it stays installed and off. */
  notEnabled: "buddy_plugin_not_enabled",
  /** The buddy role has no model assigned. */
  modelUnset: "buddy_model_unset",
  /** The buddy role's model makes no tool calls, and the loop needs them. */
  modelNoTools: "buddy_model_no_tools",
  /** The session's context stays past its size after compaction, so no step can start inside it. */
  contextOver: "buddy_context_over",
  /** The workspace has spent its limit, so no model call in it may start until the user raises the limit. */
  limitReached: "buddy_limit_reached",
  /** Nothing follows the session's last compaction, so a compaction has nothing to summarize. */
  nothingToCompact: "buddy_nothing_to_compact",
  /** The model's compaction summary failed its schema after the one retry, so the session stays uncompacted. */
  compactionRefused: "buddy_compaction_refused",
  /** The write would take the user's workspace past one of `BUDDY_WORKSPACE_CAPS`; the detail's `cap` names which. */
  workspaceFull: "buddy_workspace_full",
  /** A restore names the snapshot the session already holds, so there is nothing to restore. */
  nothingToRestore: "buddy_nothing_to_restore",
  /** The caller's request ended before the verb answered, so the run stopped on the caller's signal. */
  cancelled: "buddy_cancelled",
  /** The user was away past the admin's inactivity ceiling, so the running build was cancelled and the buddy slept. */
  asleep: "buddy_asleep",
  /** A drawn pet sheet is not the size of the own-sheet pose grid, so some pose would play frames the sheet does not hold. */
  petSheetMismatch: "buddy_pet_sheet_mismatch",
  /** A backup file was made by another account: a buddy restores only into the account that made it (D362). */
  backupForeignOwner: "buddy_backup_foreign_owner",
  /** A backup file breaks the workspace rules or its own structure, or names a row another account holds. */
  backupRefused: "buddy_backup_refused",
  /** The caller has not started a hatch run, or the step needs a canonical image the run does not hold. */
  hatchNoRun: "buddy_hatch_no_run",
  /** A row is drawn, mirrored or packed before the user approved the canonical image. */
  hatchNotApproved: "buddy_hatch_not_approved",
  /** The canonical image the user approved, or a row was drawn from, is no longer the run's: it was redrawn meanwhile. */
  hatchStale: "buddy_hatch_stale",
  /** A row is mirrored that the run may not mirror: the design is not symmetric, the row has no counterpart, or the
   *  counterpart is not drawn yet. */
  hatchNoMirror: "buddy_hatch_no_mirror",
  /** The run is packed with a row neither drawn nor mirrored. */
  hatchIncomplete: "buddy_hatch_incomplete",
  /** No model drafts the identity lock: the caller's Utility role has none, or it answered no lock. */
  hatchNoDraft: "buddy_hatch_no_draft",
} as const;

/** What a refused door tells its user. Tests import these rather than spelling them. */
export const BUDDY_MESSAGES = {
  instanceOff: "the familiar is turned off on this server",
  off: "your familiar is turned off; turn it on to use it",
  building: "your familiar is already building; wait for that build to end or stop it first",
  cancelled: "the request was cancelled before your familiar answered",
  accountDisabled: "this account is disabled, so its familiar cannot act",
} as const;

/** The codes that mean no buddy acts for the user any more: the instance switch, a disabled account, no hatch, or the
 *  user's own off toggle. Work that runs without the user present stops quietly on these, because nobody is there to
 *  tell. */
export const BUDDY_UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  BUDDY_OP_CODES.disabled,
  BUDDY_OP_CODES.accountDisabled,
  BUDDY_OP_CODES.notHatched,
  BUDDY_OP_CODES.off,
]);
