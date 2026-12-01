// The words of the buddy's approval screen (D364), in a copy module with no runtime import so a spec reads the same
// names it renders.
import type { PluginSurfaceAnchor } from "@orb/contracts/plugin";

export const BUDDY_PROPOSALS_EMPTY = "Nothing is waiting. When your familiar builds a plugin change, it waits in its Den until you review it.";
/** Settings lists the sessions whose changes wait and points at the Den, where the approval screen lives. */
export const BUDDY_PROPOSALS_POINTER = "Your familiar's changes wait for your review in its Den, beside the files and test runs they come from.";
export const BUDDY_REVIEW_IN_DEN = "Review in the Den";
export function buddyReviewInDenName(session: string): string {
  return `Review "${session}" in the Den`;
}
export const BUDDY_ASKS_HEADING = "What it's asking for";
/** The heading over the places the bundle declares its surfaces appear; a bundle that declares none shows no heading.
 *  The places are the PLUGIN'S OWN DECLARATION — the manifest beside its registration calls, not something the host
 *  checked — so the heading says whose claim it is. */
export const BUDDY_SURFACES_HEADING = "Where the plugin says it appears";
export const BUDDY_FILES_HEADING = "What changed";
/** The heading over the rule, setting and connection changes a session proposes beside, or instead of, a plugin. */
export const BUDDY_ITEMS_HEADING = "Changes it proposes";
export const BUDDY_SAYS_HEADING = "Your familiar says";
/** Shown over a plugin the session never ran: nothing here shows it works, and the grant that would let your familiar run it is yours. */
export const BUDDY_NOT_TEST_RUN =
  "Your familiar did not run this plugin, so nothing here shows it works. Allow it to run and test what it builds in Familiar settings to have it tested.";
/** The heading over what the review could not take: items it refused and grants the buddy no longer holds. */
export const BUDDY_ISSUES_HEADING = "What it could not include";
/** The second answer on the screen; the first is the plugin install card's own `PLUGIN_INSTALL_NAME`. */
export const BUDDY_INSTALL_ENABLE_NAME = "Install and enable";

/** The place each surface anchor puts a surface, in the words the rest of the app uses for that place. A total
 *  record: a new anchor fails `tsc` until someone decides how a person reaches it. */
const BUDDY_SURFACE_PLACE = {
  settings: "A section in this plugin's settings",
  "chat-flank": "A sidecar panel in a chat",
  "chat-settings-section": "A section in a chat's own settings",
  "tool-card": "A card on a tool call",
  "message-footer": "A strip under each message",
  page: "A page under Plugin pages",
  dialog: "A dialog it opens from its own controls",
} satisfies Record<PluginSurfaceAnchor, string>;

/** One declared surface's line: where a person finds it, then the title the surface carries where it mounts. */
export function buddySurfaceLine(title: string, anchor: PluginSurfaceAnchor): string {
  return `${BUDDY_SURFACE_PLACE[anchor]}, titled ${title}.`;
}

/** The heading of one proposal: the plugin and version the bundle names, and what it does to the user's plugins. */
export function buddyProposalTitle(name: string, version: string, installedVersion: string | null): string {
  return installedVersion === null ? `${name} ${version}, a new plugin` : `${name} ${version}, an update from ${installedVersion}`;
}

/** The line under an update's heading: the installed plugin it replaces, by that plugin's own name and version. */
export function buddyReplacesLine(installedName: string, installedVersion: string): string {
  return `This replaces your installed plugin "${installedName}" ${installedVersion}.`;
}

/** The line under the files: where the diff starts. */
export const BUDDY_DIFF_BASE_LINE = {
  installed: "Changes since the version you installed from this session.",
  import: "Changes since the plugin this session started from.",
  outside: "This plugin changed outside your familiar. Changes since the version installed now, which approving replaces.",
  empty: "Every file of the plugin, as it would be installed.",
} as const;

export const BUDDY_BINARY_FILE_LINE = "Not text, so it has no line-by-line view.";

/** What each answer does, under the permissions it grants: both allow everything the plugin asks for above, and only the
 *  second starts it. */
export function buddyApproveLine(installedVersion: string | null): string {
  return installedVersion === null
    ? "Install adds it turned off, with everything it asks for allowed. Install and enable also turns it on."
    : "Install keeps the plugin on or off as it is now, and allows everything it asks for. Install and enable also turns it on.";
}
