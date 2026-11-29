// The words of the buddy's approval screen (D364), in a zero-import module so a spec reads the same names it renders.

export const BUDDY_PROPOSALS_HEADING = "From your buddy";
export const BUDDY_PROPOSALS_EMPTY = "Nothing is waiting. When your buddy builds a plugin change, it waits here until you review it.";
export const BUDDY_ASKS_HEADING = "What it's asking for";
export const BUDDY_FILES_HEADING = "What changed";
export const BUDDY_SAYS_HEADING = "Your buddy says";
export const BUDDY_APPROVE_NAME = "Approve and install";

/** The heading of one proposal: the plugin and version the bundle names, and what it does to the user's plugins. */
export function buddyProposalTitle(name: string, version: string, installedVersion: string | null): string {
  return installedVersion === null ? `${name} ${version}, a new plugin` : `${name} ${version}, an update from ${installedVersion}`;
}

/** The line under the files: where the diff starts. */
export const BUDDY_DIFF_BASE_LINE = {
  installed: "Changes since the version you installed from this session.",
  import: "Changes since the plugin this session started from.",
  outside: "This plugin changed outside your buddy. Changes since the version installed now, which approving replaces.",
  empty: "Every file of the plugin, as it would be installed.",
} as const;

/** What one file's change says beside its path. */
export const BUDDY_FILE_CHANGE_LABEL = { added: "added", changed: "changed", removed: "removed" } as const;

export const BUDDY_BINARY_FILE_LINE = "Not text, so it has no line-by-line view.";

/** What approving does, under the permissions it grants: the shipped install review's own promise. */
export function buddyApproveLine(installedVersion: string | null): string {
  return installedVersion === null
    ? "It will be installed turned off, with everything it asks for allowed. Turn it on when you're ready."
    : "The update keeps the plugin on or off as it is now, and allows everything it asks for.";
}
