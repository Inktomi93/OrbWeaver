// The accessible names and texts the Admin pane prints. A zero-import leaf, so a spec's node side reads them without
// loading the pane's component graph. The per-row grammars (`userActionsName`, `revokeSessionName`) stay in
// `admin-model.ts` with the form shape they sit beside.

/** The verb on a session row's revoke button and its confirm. */
export const SESSION_REVOKE_VERB = "Revoke";

/** The sessions dialog's revoke-everything door and its confirm. */
export const SESSIONS_REVOKE_ALL_VERB = "Revoke all";

/** The Share card's door that ends every other account's sessions, and its confirm. */
export const SIGN_EVERYONE_OUT_NAME = "Sign everyone out";

/** What a revoke-all says it did: the count of live sessions it ended, which is zero for an account already signed out. */
export function sessionsEndedText(count: number): string {
  return `${count} ${count === 1 ? "session" : "sessions"} signed out.`;
}

const CREATE_USER_NAME = "Create user";
const CREATING_USER_NAME = "Creating…";

/** The Users section's door, the create dialog's title, and its submit press by whether the write is in flight. */
export const ADMIN_CREATE_USER_NAME = CREATE_USER_NAME;
export function adminCreateUserLabel(creating: boolean): string {
  return creating ? CREATING_USER_NAME : CREATE_USER_NAME;
}

/** The Approvals section's lead, which says who lands there and why. */
export const ADMIN_APPROVALS_NOTE =
  "Accounts awaiting approval can't sign in until you enable them. New sign-ins through your identity provider land here when approval is required.";

/** The Global settings section's lead and its empty line. */
export const ADMIN_GLOBAL_SETTINGS_NOTE =
  "The server-wide settings rows this deployment has stored, with the value each holds and when it was last written. Read-only.";
export const ADMIN_GLOBAL_SETTINGS_EMPTY = "No global settings are stored.";
/** The line under a list that holds only the first rows of a longer one. */
export function adminGlobalSettingsPartialNote(shown: number, total: number): string {
  return `Showing the first ${shown} of ${total} rows.`;
}

/** The user row menu's door to that account's sessions. */
export const ADMIN_SESSIONS_NAME = "Sessions…";

/** The Operations section's embed-one-card control names. */
export const ADMIN_CHARACTER_ID_NAME = "Character id";
export const ADMIN_EMBED_CARD_NAME = "Embed card";

/** An override section's reset press, and its name once it carries the section it resets. */
export const ADMIN_RESET_DEFAULTS_NAME = "Reset to defaults";
export function adminResetSectionName(sectionLabel: string): string {
  return `${ADMIN_RESET_DEFAULTS_NAME}: ${sectionLabel}`;
}

/** Override fields whose names a spec finds them by. */
export const ADMIN_IMAGE_SIZE_CAP_NAME = "Image size cap (bytes)";
export const ADMIN_PROMPT_CACHE_DEPTH_NAME = "Prompt-cache depth floor (0–20)";
export const ADMIN_PROMPT_TRANSFORM_DEADLINE_NAME = "Prompt-transform deadline (ms)";
export const ADMIN_DATABANK_UPLOAD_CAP_NAME = "Databank upload cap (bytes)";
export const ADMIN_MEMORY_MIN_MATCH_NAME = "Minimum match";
