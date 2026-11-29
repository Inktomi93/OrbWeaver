// domain/buddy/contract/fork — the shapes of a fork and its upstream merge (D365). A fork is a session whose root is an
// import snapshot of the source plugin's files; the merge is a file-level three-way merge against a fresh import.

import type { PluginBundleReview } from "@orb/contracts/plugin";
import type { BuddyBranchId, BuddySnapshotId, PluginId } from "@orb/kit/ids";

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

/** What the user approves: the session head they reviewed and the digest of the bundle it installs. */
export interface BuddyApprovalPin {
  readonly snapshotId: BuddySnapshotId;
  /** The hex SHA-256 over the bundle's sorted path and blob-hash list. */
  readonly digest: string;
}

/** Where a session's approval diff starts: the snapshot it last installed, the import it forked, or nothing. */
export const BUDDY_DIFF_BASES = ["installed", "import", "empty"] as const;
export type BuddyDiffBase = (typeof BUDDY_DIFF_BASES)[number];

export const BUDDY_FILE_CHANGES = ["added", "changed", "removed"] as const;

/** One authored file the proposal changes. A text is `null` when that side is absent or is not UTF-8 text. */
export interface BuddyFileChange {
  readonly path: string;
  readonly change: (typeof BUDDY_FILE_CHANGES)[number];
  readonly before: string | null;
  readonly after: string | null;
}

/** The host-rendered approval screen of a session's proposal (D364): the bundle as the install funnel reads it, the
 *  diff from its base, and the buddy's own words, which sit beside them and never replace them. */
export interface BuddyApproval {
  readonly sessionId: BuddyBranchId;
  readonly pin: BuddyApprovalPin;
  readonly review: PluginBundleReview;
  readonly diffBase: BuddyDiffBase;
  readonly files: readonly BuddyFileChange[];
  /** The buddy's last reply in this session, as plain text. */
  readonly buddySays: string;
}
