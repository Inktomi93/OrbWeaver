// The words of a session's fork, its upstream merge and a drawn familiar (D365), in a zero-import module so a spec reads the
// same names it renders.

import type { BuddyMergeChoice } from "@orb/contracts/buddy";

// Fork a plugin into a new session.
export const DEN_FORK_ACTION = "Fork a plugin";
export const FORK_DIALOG_TITLE = "Fork a plugin";
export const FORK_DIALOG_DESCRIPTION = "Start a session from a copy of a plugin, then ask your familiar to change it. The plugin you fork stays as it is.";
export const FORK_NAME_LABEL = "Session name";
export const FORK_SOURCE_LABEL = "Fork from";
export const FORK_SUBMIT = "Fork";
export const DEN_FORK_FAILED = "Couldn't fork that plugin.";
export const FORK_EXAMPLES_TAB = "Examples";
export const FORK_INSTALLS_TAB = "Your plugins";
export const FORK_EXAMPLE_NOTE = "Its source code";
export const FORK_INSTALL_NOTE = "Its built files";
export const FORK_NEEDS_SOURCE = "Pick a plugin to fork.";
export const FORK_INSTALLS_EMPTY = "You have no plugins installed apart from the examples.";

// The upstream merge of a fork.
export const DEN_MERGE_ACTION = "Merge upstream";
export const DEN_MERGE_FAILED = "Couldn't merge upstream.";
export const MERGE_CURRENT_TITLE = "Already up to date";
export const MERGE_MERGED_TITLE = "Merged upstream";
export const MERGE_CONFLICTS_TITLE = "Settle the conflicts";
export const MERGE_CONFLICTS_DESCRIPTION =
  "These files changed in your session and upstream both. Pick what happens to each one; nothing is written until you merge.";
export const MERGE_YOURS_HEADING = "What you changed";
export const MERGE_THEIRS_HEADING = "What upstream changed";
export const MERGE_BINARY_LINE = "Not text, so it has no line-by-line view. Keep yours or take upstream's whole.";
export const MERGE_SUBMIT = "Merge";
export const MERGE_CLOSE = "Done";
export const MERGE_INSTALL_ROUTE = "The merged files are in your session. Review them in the Workshop, where you can install the result.";
export const MERGE_HANDED_HEADING = "Your familiar settles these files";

/** The line that names a fork's source beside its Merge. */
export function denForkedFrom(sourceName: string, version: string): string {
  return `Forked from ${sourceName} ${version}`;
}

export function denMergeCurrent(sourceName: string, version: string): string {
  return `Your session already holds ${sourceName} ${version}, the newest upstream.`;
}

export function denMergeMerged(sourceName: string, from: string, to: string): string {
  return `Merged ${sourceName} ${from} to ${to} into your session.`;
}

/** The choice a conflicted file's radio group is named for. */
export function mergeFileGroupName(path: string): string {
  return `What to do with ${path}`;
}

export const MERGE_CHOICE_WORDS = {
  "keep-theirs": { label: "Keep mine", description: "Your session's copy stays." },
  "take-upstream": { label: "Take upstream", description: "Upstream's copy replaces yours." },
  "hand-to-buddy": { label: "Hand to my familiar", description: "Both copies go in the file with conflict markers, for your familiar to settle." },
} as const satisfies Record<BuddyMergeChoice, { readonly label: string; readonly description: string }>;

// Changing the hatched familiar's look: the hatch's own picker in a dialog.
export const CHANGE_PET_ACTION = "Change your familiar";
export const CHANGE_PET_DESCRIPTION = "Pick another creature, or draw one of your own. A drawing is worn the moment it is made.";
export const CHANGE_PET_SUBMIT = "Save";
export const CHANGE_PET_FAILED = "Couldn't change your familiar.";
export const CHANGE_PET_PICKER_LABEL = "Your familiar";

// A drawn familiar.
export const DRAW_PET_HEADING = "Draw your familiar";
export const DRAW_PET_DESCRIPTION =
  "Describe your familiar and your Image generation model draws its sprite sheet. The picture is made on your own model and charged to it.";
export const DRAW_PET_FIELD = "Describe your familiar";
export const DRAW_PET_ACTION = "Draw";
export const DRAW_PET_FAILED = "Couldn't draw your familiar.";
export const DRAW_PET_NO_ROLE = "Drawing a familiar needs an Image generation model, and none is set. Set one in Model roles, then come back.";
export const DRAW_PET_BLOCKED = "Your Image generation model is set but cannot run right now. Fix it in Model roles, then come back.";
export const DRAW_PET_OPEN_ROLES = "Open Model roles";
export const DRAW_PET_OWN_TAB = "Draw your own";
export const DRAW_PET_RESULT_LABEL = "Drawing";
export const DRAW_PET_LIST_LABEL = "Your drawings";

/** One drawing's name in the list, counted from the oldest so a new drawing never renames an old one. */
export function drawnPetLabel(number: number): string {
  return `${DRAW_PET_RESULT_LABEL} ${String(number)}`;
}
export const DRAW_PET_WORN = "Your familiar wears this drawing now.";
