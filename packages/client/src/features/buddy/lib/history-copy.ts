// The words of a familiar's session history (D365): the Changes view's log, each version's files and its restore, in a
// zero-import module so a spec reads the same names it renders.

import type { BuddySnapshotKind } from "@orb/contracts/buddy";

export const HISTORY_HEADING = "Changes";
export const HISTORY_ERROR_LABEL = "your familiar's changes";
export const HISTORY_OLDER_ERROR_LABEL = "older versions";
export const HISTORY_DIFF_ERROR_LABEL = "what that version changed";
export const HISTORY_LIST_NAME = "Versions of this session";
export const HISTORY_LOAD_MORE = "Show older versions";
export const HISTORY_NO_FILES = "No files changed";
export const HISTORY_DIFF_EMPTY = "This version changed no files.";
export const HISTORY_BINARY_LINE = "Not text, so it has no line-by-line view.";

// Restore a session's files to an earlier version.
export const HISTORY_RESTORE = "Restore";
export const HISTORY_RESTORE_TITLE = "Restore this version?";
export const HISTORY_RESTORE_DESCRIPTION =
  "Your familiar's files go back to how they were then. It's saved as a new version on top of the others, so nothing is lost, and it changes no permission your familiar holds.";
export const HISTORY_RESTORE_FAILED = "Couldn't restore that version.";

/** What made each version, one word on its row. A new kind fails the typecheck until it has its word. */
export const HISTORY_KIND_WORDS = {
  start: "Started",
  fork: "Forked",
  import: "Imported",
  build: "Build",
  run: "Run",
  apply: "Applied",
  discard: "Turned down",
  merge: "Merged",
  restore: "Restored",
} as const satisfies Record<BuddySnapshotKind, string>;

/** Who wrote a version: the owner's own act, or a build or run by the familiar. */
export const HISTORY_AUTHOR_WORDS = { owner: "You", agent: "Your familiar" } as const;

/** What a version did to the files, left out where a count is zero. */
export function historyFilesLine(files: { readonly added: number; readonly changed: number; readonly removed: number }): string {
  const parts = [
    files.added > 0 ? `${files.added} added` : null,
    files.changed > 0 ? `${files.changed} changed` : null,
    files.removed > 0 ? `${files.removed} removed` : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? HISTORY_NO_FILES : parts.join(", ");
}

/** A version's second line: what made it, who wrote it and what it did to the files. */
export function historyEntryLine(entry: {
  readonly kind: BuddySnapshotKind;
  readonly author: keyof typeof HISTORY_AUTHOR_WORDS;
  readonly files: { readonly added: number; readonly changed: number; readonly removed: number };
}): string {
  return [HISTORY_KIND_WORDS[entry.kind], HISTORY_AUTHOR_WORDS[entry.author], historyFilesLine(entry.files)].join(" · ");
}

/** The restore action's name, which says which version it returns to. */
export function historyRestoreName(message: string): string {
  return `Restore ${message}`;
}
