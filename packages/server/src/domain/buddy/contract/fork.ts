// domain/buddy/contract/fork — the shapes of a fork and its upstream merge (D365). A fork is a session whose root is an
// import snapshot of the source plugin's files; the merge is a file-level three-way merge against a fresh import.

import type { BuddySnapshotId, PluginId } from "@orb/kit/ids";

/** How the user settles a file that changed in the fork and upstream both. `keep-theirs` keeps the fork's copy,
 *  `take-upstream` takes upstream's, and `hand-to-buddy` writes both into the file with conflict markers. */
export const BUDDY_MERGE_CHOICES = ["keep-theirs", "take-upstream", "hand-to-buddy"] as const;
export type BuddyMergeChoice = (typeof BUDDY_MERGE_CHOICES)[number];

/** What a fork starts from: one of the caller's own installs, or a shipped showcase plugin. */
export type BuddyForkSource = { readonly kind: "install"; readonly pluginId: PluginId } | { readonly kind: "showcase"; readonly slug: string };

/** The upstream a resolution was chosen against. A choice applies only while upstream still holds these bytes. */
export interface BuddyUpstreamPin {
  readonly version: string;
  /** The hex SHA-256 over upstream's sorted path and blob-hash list, as a `conflicts` answer reports it. */
  readonly digest: string;
}

export interface BuddyMergeResolutions {
  readonly upstream: BuddyUpstreamPin;
  readonly choices: readonly { readonly path: string; readonly choice: BuddyMergeChoice }[];
}

export type BuddyUpstreamMerge =
  /** Upstream holds the import's files or one of the session's own snapshots, such as a fork the user installed. */
  | { readonly kind: "current"; readonly version: string }
  /** Files changed on both sides; nothing was written. */
  | {
      readonly kind: "conflicts";
      readonly fromVersion: string;
      readonly toVersion: string;
      readonly digest: string;
      readonly conflicts: readonly string[];
    }
  | {
      readonly kind: "merged";
      readonly fromVersion: string;
      readonly toVersion: string;
      readonly snapshotId: BuddySnapshotId;
      /** The files written with conflict markers for the buddy to settle on the session branch. */
      readonly handedToBuddy: readonly string[];
    };
