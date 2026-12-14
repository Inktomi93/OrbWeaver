// domain/buddy/contract/fork — the shapes of a fork and its upstream merge (D365). A fork is a session whose root is an
// import snapshot of the source plugin's files; the merge is a file-level three-way merge against a fresh import.

import type { BuddyInstanceSettingChange, BuddyMergeChoice, BuddyProposalKind, BuddyRuleProposalView, BuddySettingsSection } from "@orb/contracts/buddy";
import type { ConnectionDraftCheck } from "@orb/contracts/inference";
import type { PluginBundleReview, PluginView } from "@orb/contracts/plugin";
import type { BuddyBranchId, BuddyDraftId, BuddySnapshotId, PluginId } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import type { BUDDY_PLUGIN_ITEM } from "../substrate/index.ts";
import type { BuddySession } from "./workspace.ts";

/** Which upstream a merge reads. `source` is what the fork started from: the install it forked, or the showcase plugin
 *  this server ships. `install` is the caller's install with the session's slug as it stands now, merged against what
 *  the session last installed, so an edit made to the install outside the buddy can come into the session. */
export const BUDDY_MERGE_FROM = ["source", "install"] as const;
export type BuddyMergeFrom = (typeof BUDDY_MERGE_FROM)[number];

/** What a fork starts from: one of the caller's own installs, or a shipped showcase plugin. */
export type BuddyForkSource = { readonly kind: "install"; readonly pluginId: PluginId } | { readonly kind: "showcase"; readonly slug: string };

export const BUDDY_FORK_SOURCE_KINDS = ["install", "showcase"] as const;

/** Where a session's plugin came from, as its newest import records it: the kind of source, the name the source's own
 *  manifest gives it and the version imported. `null` on a session no import reaches. */
export interface BuddyForkOrigin {
  readonly sourceKind: (typeof BUDDY_FORK_SOURCE_KINDS)[number];
  readonly sourceName: string;
  readonly version: string;
}

/** A session as the caller lists it. `asking`: its last entry other than a compaction is the buddy's structured ask,
 *  with no reply after it, so the session waits on the user's answer. */
export interface BuddyListedSession extends BuddySession {
  readonly fork: BuddyForkOrigin | null;
  readonly asking: boolean;
}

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

/** A file changed on both sides, with all three sides as text so the user sees what they settle. A side the file lacks
 *  reads `null`; a file that is not text sets `binary` and carries no text. */
export interface BuddyConflictFile {
  readonly path: string;
  readonly binary: boolean;
  readonly base: string | null;
  readonly ours: string | null;
  readonly theirs: string | null;
}

export type BuddyUpstreamMerge =
  /** Upstream holds the import's files or one of the session's own snapshots, such as a fork the user installed or an
   *  install an earlier merge from the install read. */
  | { readonly kind: "current"; readonly version: string }
  /** Files changed on both sides; nothing was written. */
  | {
      readonly kind: "conflicts";
      readonly fromVersion: string;
      readonly toVersion: string;
      readonly digest: string;
      readonly conflicts: readonly BuddyConflictFile[];
    }
  | {
      readonly kind: "merged";
      readonly fromVersion: string;
      readonly toVersion: string;
      readonly snapshotId: BuddySnapshotId;
      /** The files written with conflict markers for the buddy to settle on the session branch. */
      readonly handedToBuddy: readonly string[];
    };

/** What the user approves: the session head they reviewed, the digest of the bundle it installs, and the digest of the
 *  bundle the user's install held then. */
export interface BuddyApprovalPin {
  readonly snapshotId: BuddySnapshotId;
  /** The hex SHA-256 over the bundle's sorted path and blob-hash list. */
  readonly digest: string;
  /** The same digest over the bundle the caller's install with this slug held when the screen rendered, or `null` when
   *  the caller held none. A change to the install after the review stales the approval. */
  readonly installedDigest: string | null;
}

/** Where a session's approval diff starts: the snapshot it last installed while the install still holds it, the import
 *  it forked while its source install still holds that, the install as it stands when it holds neither (`outside`: the
 *  plugin changed outside the buddy), or nothing when the caller holds no install with the slug. */
export const BUDDY_DIFF_BASES = ["installed", "import", "outside", "empty"] as const;
export type BuddyDiffBase = (typeof BUDDY_DIFF_BASES)[number];

export const BUDDY_FILE_CHANGES = ["added", "changed", "removed"] as const;

/** One authored file the proposal changes. A text is `null` when that side is absent or is not UTF-8 text. */
export interface BuddyFileChange {
  readonly path: string;
  readonly change: (typeof BUDDY_FILE_CHANGES)[number];
  readonly before: string | null;
  readonly after: string | null;
}

/** The plugin half of an approval: the bundle as the install funnel reads it and the diff from its base. */
export interface BuddyPluginApproval {
  /** What {@link BuddyService.installSession} names. */
  readonly pin: BuddyApprovalPin;
  readonly review: PluginBundleReview;
  readonly diffBase: BuddyDiffBase;
  readonly files: readonly BuddyFileChange[];
  /** Why neither install door takes this bundle, or `null` when they do: the bundle reuses the id of an installed plugin
   *  under another name, so approving it would replace that plugin, its grants and its data. */
  readonly refusal: string | null;
  /** Whether the session ever ran this plugin in the plugin host (`run`). Without it nothing shows the plugin works, so the screen says so. */
  readonly testRun: boolean;
}

/** One reviewed item and the digest it held on the screen: the hex SHA-256 of a proposal file's bytes, or the
 *  bundle digest for {@link BUDDY_PLUGIN_ITEM}. */
export interface BuddyPinnedItem {
  readonly path: string;
  readonly digest: string;
}

/** What an approval names: the snapshot the screen rendered and each item's digest there. An item applies only while
 *  the session's head still holds it with that digest, so an edit to one item never stales another. */
export interface BuddyProposalsPin {
  readonly snapshotId: BuddySnapshotId;
  readonly items: readonly BuddyPinnedItem[];
  /** {@link BuddyApprovalPin.installedDigest} of the plugin half, or `null` when the screen held no plugin. */
  readonly installedDigest: string | null;
}

/** One proposed setting change beside the value the user holds now. */
export interface BuddySettingChangeView {
  readonly section: BuddySettingsSection;
  readonly key: string;
  readonly before: JsonValue;
  readonly after: JsonValue;
}

/** One proposed instance setting change beside the value the instance runs with now. An `after` of `null` clears the
 *  stored override, so the setting falls back to the deployment's own default. */
export interface BuddyInstanceSettingChangeView {
  readonly key: BuddyInstanceSettingChange["key"];
  readonly before: JsonValue;
  readonly after: JsonValue;
}

/** What a card shows for each proposal kind, built by the host from the parsed file, never from the buddy's words. */
export interface BuddyProposalViews {
  readonly rule: BuddyRuleProposalView;
  readonly settings: readonly BuddySettingChangeView[];
  readonly instanceSettings: readonly BuddyInstanceSettingChangeView[];
  /** The connection door's admitting judgement for the approving user, made again at each review: the provider's label,
   *  where requests and any key would go, and whether the provider takes a key. */
  readonly connection: Extract<ConnectionDraftCheck, { readonly admitted: true }>;
}

/** A kind's view that refuses its item at review: the item goes to the screen's issues with these reasons, and no card
 *  is built for it. */
export interface BuddyViewRefusal {
  readonly refusedBecause: readonly string[];
}

/** One card of kind `K`: an admitted proposal file, its digest and what the host renders for it. */
export interface BuddyProposalCardOf<K extends BuddyProposalKind> {
  readonly kind: K;
  readonly path: string;
  readonly digest: string;
  readonly view: BuddyProposalViews[K];
}

/** One card, of any kind. */
export type BuddyProposalCard = { readonly [K in BuddyProposalKind]: BuddyProposalCardOf<K> }[BuddyProposalKind];

/** The host-rendered approval screen of a session (D364): the plugin change, if any, each admitted proposal as a card,
 *  every issue that kept a file off the cards, and the buddy's own words, which sit beside them and never replace them. */
export interface BuddyApproval {
  readonly sessionId: BuddyBranchId;
  readonly pin: BuddyProposalsPin;
  readonly plugin: BuddyPluginApproval | null;
  readonly proposals: readonly BuddyProposalCard[];
  readonly issues: readonly string[];
  /** The buddy's last reply in this session, as plain text. */
  readonly buddySays: string;
}

/** A chat-area draft's write: stored under its id, or refused with every issue its kind's parse or grant names. */
export type WrittenBuddyDraft = { readonly kind: "stored"; readonly draftId: BuddyDraftId } | { readonly kind: "refused"; readonly issues: readonly string[] };

/** The user's waiting drafts as cards, each card's path its draft id, and every stored draft that no longer parses. */
export interface BuddyDraftsReview {
  readonly drafts: readonly BuddyProposalCard[];
  readonly issues: readonly string[];
}

/** What one approval applied: the installed plugin, if the bundle was an item, and each applied path or draft id. */
export interface BuddyApplied {
  readonly plugin: PluginView | null;
  readonly applied: readonly string[];
}
