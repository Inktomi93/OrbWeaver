// The accessible names and texts the Admin pane prints. A zero-import leaf, so a spec's node side reads them without
// loading the pane's component graph. The per-row grammars (`userActionsName`, `revokeSessionName`) stay in
// `admin-model.ts` with the form shape they sit beside.

import type { Upstream } from "@orb/kit/version-identity";

/** The verb on a session row's revoke button and its confirm. */
export const SESSION_REVOKE_VERB = "Revoke";

/** The sessions dialog's revoke-everything door and its confirm. */
export const SESSIONS_REVOKE_ALL_VERB = "Revoke all";

/** The lead over the link a relay's restart left behind, which friends still hold. */
export const SHARE_OLD_LINK_LEAD = "The link that no longer works:";

/** The just-me Start sharing confirmation's title, and the sentence that says who can reach the server afterward. */
export const SIGN_IN_SWITCH_TITLE = "Turn on sign-in and restart?";
export const SIGN_IN_SWITCH_REACH =
  "After the restart, friends join through the share link and each one sees a sign-in page. This machine's port stays private: nothing else on your network reaches it.";

/** The line the Share card shows once the server accepted the sign-in switch and is restarting. */
export function signInSwitchedSentence(handle: string): string {
  return `Restarting with sign-in on. When this page reloads, sign in as ${handle} with your new password, then press Start sharing again.`;
}

/** The Share card's door that ends every other account's sessions, and its confirm. */
export const SIGN_EVERYONE_OUT_NAME = "Sign everyone out";

/** What a revoke-all says it did: the count of live sessions it ended, which is zero for an account already signed out. */
export function sessionsEndedText(count: number): string {
  return `${count} ${count === 1 ? "session" : "sessions"} signed out.`;
}

/** The orders the Users list offers, and the label each option prints. */
export const ADMIN_USER_SORTS = ["created", "account", "role", "disabled"] as const;
export type AdminUserSort = (typeof ADMIN_USER_SORTS)[number];
export const ADMIN_USER_SORT_LABELS: Record<AdminUserSort, string> = {
  created: "Oldest first",
  account: "Account",
  role: "Role",
  disabled: "Disabled first",
};
export const ADMIN_USERS_SORT_NAME = "Sort by";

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

/** The Providers section's lead, its empty line and its door to a new row. */
export const ADMIN_PROVIDERS_NOTE = "Providers you add here appear in every user's connection picker. A provider holds no key: each user adds their own.";
export const ADMIN_PROVIDERS_EMPTY = "No providers added yet. Built-in providers and plugin providers are not listed here.";
export const ADMIN_ADD_PROVIDER_NAME = "Add provider";

/** The provider dialog's title and its submit press by mode and whether the write is in flight. */
export const ADMIN_EDIT_PROVIDER_NAME = "Edit provider";
export function adminProviderSubmitLabel(mode: "create" | "edit", saving: boolean): string {
  if (saving) {
    return "Saving…";
  }
  return mode === "create" ? ADMIN_ADD_PROVIDER_NAME : "Save";
}

/** The note over the fields an edit cannot change. */
export const ADMIN_PROVIDER_ENDPOINT_FIXED_NOTE =
  "The id, wire, dialect, sign-in and base URL are fixed once a provider exists, because users' keys are sent to that server. Add a new provider to use another server.";

/** The provider dialog's field names. */
export const ADMIN_PROVIDER_ID_NAME = "Provider id";
export const ADMIN_PROVIDER_LABEL_NAME = "Name";
export const ADMIN_PROVIDER_WIRE_NAME = "Wire";
export const ADMIN_PROVIDER_DIALECT_NAME = "Dialect";
export const ADMIN_PROVIDER_AUTH_NAME = "Sign-in";
export const ADMIN_PROVIDER_BASE_URL_NAME = "Base URL";
export const ADMIN_PROVIDER_APIS_NAME = "Chat APIs";
export const ADMIN_PROVIDER_SERVES_NAME = "Tasks";
export const ADMIN_PROVIDER_CATALOG_NAME = "Model list";
export const ADMIN_PROVIDER_METERED_NAME = "Metered";
export const ADMIN_PROVIDER_DOCS_URL_NAME = "Docs URL";
export const ADMIN_PROVIDER_QUIRKS_NAME = "Server quirks";
/** The quirks of one route's protocol: how it spells its request body and stream. */
export const ADMIN_PROVIDER_ROUTE_QUIRKS_NAME = "Protocol quirks";
export const ADMIN_PROVIDER_ROUTE_QUIRKS_NOTE = "How this route spells its requests and replies. Leave a quirk unset to use the protocol's default.";
/** A route's group name in a provider with several: its place in the row, the service its wire speaks to in plain words
 *  and, when it has one, its path. */
export function adminProviderRouteLegend(at: number, wire: string, path: string): string {
  const place = `Route ${String(at + 1)}: ${wire}`;
  return path === "" ? place : `${place} at ${path}`;
}

/** One route's control in a provider with several, named with its route, so no two routes' controls share a name. */
export function adminProviderRouteControlName(control: string, at: number): string {
  return `${control} for route ${String(at + 1)}`;
}

/** What the quirks do, and what they cannot do: a path stays on the base URL's own server. */
export const ADMIN_PROVIDER_QUIRKS_NOTE =
  "How this provider's servers differ from a standard one. Leave a quirk unset to use the default. A path is a plain path such as /v1/rerank on the base URL's server, never another address.";

/** The provider dialog's supporting line, and the notes and ghost values its fields print. */
export const ADMIN_PROVIDER_DIALOG_NOTE = "A provider is a server every user can pick for a connection. Each user signs in with their own key.";
export const ADMIN_PROVIDER_ID_NOTE = "Lowercase letters, digits and dashes. Users never see it.";
export const ADMIN_PROVIDER_ID_PLACEHOLDER = "e.g. acme-cloud";
export const ADMIN_PROVIDER_LABEL_PLACEHOLDER = "e.g. Acme Cloud";
export const ADMIN_PROVIDER_BASE_URL_PLACEHOLDER = "https://api.example.com/v1";
export const ADMIN_PROVIDER_SERVES_NOTE = "Leave all off to serve every task the wire can.";
export const ADMIN_PROVIDER_METERED_NOTE = "Calls cost money, so users see spend for it.";
export const ADMIN_PROVIDER_DOCS_URL_PLACEHOLDER = "https://docs.example.com";

/** What the dialog's form says on a required field left empty, by field. */
export const ADMIN_PROVIDER_REQUIRED_TEXT = {
  id: "An id is required.",
  label: "A name is required.",
  apis: "Pick at least one chat API.",
} as const;

/** The toast a failed provider write raises when its own dialog does not state the refusal. */
export const ADMIN_PROVIDER_FAILURE_TOAST = {
  add: "Couldn't add the provider.",
  save: "Couldn't save the provider.",
  remove: "Couldn't remove the provider.",
} as const;

/** The Providers section's read-failure subject, and the remove confirm's title. */
export const ADMIN_PROVIDERS_READ_FAILURE_SUBJECT = "the provider list: it's available to administrators only";
export function adminProviderRemoveTitle(label: string): string {
  return `Remove "${label}"?`;
}

/** What the Sign-in options mean, in the words the options carry. */
export const ADMIN_PROVIDER_AUTH_NOTE = "Your own server: each connection names its own server. Hosted: this provider names one server, so give its base URL.";

/** Who added a provider row; the account can be gone, which leaves the row and drops the name. */
export function adminProviderOriginText(handle: string | null): string {
  return handle === null ? "Added by an account that no longer exists" : `Added by ${handle}`;
}

/** How many connections, across every user, name a provider row. */
export function adminProviderUseText(count: number): string {
  return count === 0 ? "No connections use it" : `${count} ${count === 1 ? "connection uses" : "connections use"} it`;
}

/** What a refused provider save says in its dialog, by refusal: the server's and the form's own. */
export const ADMIN_PROVIDER_REFUSAL_TEXT = {
  idFormat: "Use lowercase letters, digits and dashes.",
  idTaken: "A provider with that id already exists. Pick another id.",
  idInUse: "Users still have connections or keys saved under that id, and they would be sent to this provider. Pick another id.",
  idReserved: "That id is reserved for built-in and plugin providers. Pick another id.",
  gone: "That provider is gone. Close this dialog to see the current list.",
  invalid: "The chat APIs, tasks or dialect do not fit this wire.",
  routeMissing: "This provider changed while you were editing it. Close this dialog and open the provider again.",
  labelSeparator:
    "The name cannot contain the dot (·) that separates it from the server in a picker, or a character that looks like it. Use another character.",
  baseUrlMissing: "Enter the server's base URL. A provider you sign in to with a key sends every user's key there.",
  baseUrlInvalid: "The base URL is not an http(s) URL.",
  baseUrlRefused: "The base URL is a private address this deployment does not admit.",
  docsUrlInvalid: "Enter a full web address that starts with https://.",
  other: ADMIN_PROVIDER_FAILURE_TOAST.save,
} as const;

/** One provider row's ⋯ trigger. */
export function adminProviderActionsName(label: string): string {
  return `${label} actions`;
}

/** The remove confirm's text: a connection on a removed provider stays, and stops working. */
export function adminProviderRemoveText(label: string, count: number): string {
  const lead = `Remove "${label}" from every user's picker.`;
  return count === 0 ? lead : `${lead} ${adminProviderUseText(count)}; ${count === 1 ? "it" : "they"} will stop working and show "Provider unavailable".`;
}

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

/** What the upstream holds when the check could not compare it to this build (no local commit): the head it read. */
export function upstreamHeadLabel(remote: Upstream, formatDate: (epochMs: number) => string): string {
  if (remote.channel === "stable") {
    const published = remote.publishedAt === null ? "" : `, published ${formatDate(Date.parse(remote.publishedAt))}`;
    return `The latest release is v${remote.version}${published}.`;
  }
  const committed = remote.committedAt === null ? "" : `, committed ${formatDate(Date.parse(remote.committedAt))}`;
  return `main is on ${remote.short}${committed}.`;
}

/** A provider feature select's option that leaves the feature to the route's default. */
export const ADMIN_FEATURE_UNSET = "Not set";
