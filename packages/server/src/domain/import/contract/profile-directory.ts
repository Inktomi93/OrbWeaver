import type { StoredAsset } from "@orb/contracts/assets";
import type { Principal } from "@orb/contracts/identity";
import type { ImportAnswer, ImportFsPort, PersonaCollisionChoices } from "@orb/contracts/import";
import type { BulkImportPersonas } from "@orb/contracts/persona";
import type { ImportPresets } from "@orb/contracts/preset";
import type { ImportedAppearance, ImportedAppearanceOutcome, ImportThemes, OwnedBackgroundHashes } from "@orb/contracts/settings";
import type { AttachCardTagByNameOp } from "@orb/contracts/tag";
import type { AttachOwnedBooksByName, ImportStandaloneLorebooks, ImportWorldInfoPort } from "@orb/contracts/world-info";
import type { AdmittedFunder, UserId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AdmitsAvatar, ImportGalleryImage, StoreAvatarAsset, StoreParams } from "#src/ports/assets.ts";
import type { BulkImportChatsOp, FindImportedChatHashes } from "#src/ports/chat.ts";
import type { HeldDocumentHashes, ImportAttachedDocument } from "#src/ports/databank.ts";
import type { HeldGalleryHashes } from "#src/ports/gallery.ts";
import type { ImportCardScripts, ImportGlobalScripts, ImportPresetScripts, PlanPresetScripts, ScriptPlan } from "#src/ports/regex.ts";
import type { NewBackgroundEntryId } from "#src/ports/settings.ts";
import type { ImportContextWiring } from "./build-context.ts";
import type {
  CollectedBackground,
  CollectedCard,
  CollectedChat,
  CollectedDocument,
  CollectedGalleryImage,
  CollectedGroup,
  CollectedPersona,
  CollectedPreset,
  CollectedTheme,
  CollectedWorld,
  CollectResult,
} from "./collection.ts";
import type { ImportReport } from "./results.ts";
import type { AdoptDefaultPersona, ImportProfileDeps } from "./service.ts";

/** The settings-owned `appearance` landing op (`createApplyImportedAppearance`). */
type ApplyImportedAppearance = (ownerId: UserId, imported: ImportedAppearance) => Promise<ImportedAppearanceOutcome>;

/** The CAS store for BACKGROUND blobs. A separate port from the avatar one (which is deliberately narrowed to
 *  `kind:"avatar"` and returns only an id): a `BackgroundLibraryEntry` needs the content HASH — the picker
 *  builds `blobUrl(hash)` from it with no async id→hash round-trip — and the kind differs. `enforceMagic` is
 *  bound TRUE at the composition root: a picture's mime is its sniffed type and any other file's is its extension's,
 *  so the bytes are verified against the claim before they enter the CAS. */
type ImportBackgroundStore = (params: Pick<StoreParams, "principal" | "bytes" | "mime" | "maxBytes">) => Promise<Pick<StoredAsset, "assetId" | "hash">>;

/** What the owner already holds, asked of each owning domain without writing, for the kinds whose write has no dry
 *  run of its own. Books, presets, themes and personas are judged by their batch write ops in dry-run mode. */
export interface ProfileOwnership {
  readonly backgroundHashes: OwnedBackgroundHashes;
  readonly findChatHashes: FindImportedChatHashes;
  /** Whether the avatar store keeps a persona's art, so the dry run compares and flags a persona as the run lands it. */
  readonly admitsAvatar: AdmitsAvatar;
  readonly documentHashes: HeldDocumentHashes;
  readonly galleryHashes: HeldGalleryHashes;
}

/** The collected entries of one kind, each with the answer the dry run reached: the content keys it is compared by
 *  and, when a run writes nothing for it, why (the owner holds it, or an earlier entry of the upload lands it). An
 *  entry is the collected object itself, never its source string, so two profiles that share a path keep their own
 *  verdicts. An entry the dry run did not judge (an aborted run) is absent. */
type Judged<Entry> = ReadonlyMap<Entry, ImportAnswer>;

export interface ImportOwnership {
  readonly characters: Judged<CollectedCard>;
  readonly chats: Judged<CollectedChat>;
  readonly personas: Judged<CollectedPersona>;
  readonly worlds: Judged<CollectedWorld>;
  readonly presets: Judged<CollectedPreset>;
  /** Per preset the run lifts scripts for, what the lift does with each, in the preset's script order. */
  readonly presetScripts: ReadonlyMap<CollectedPreset, readonly ScriptPlan[]>;
  readonly themes: Judged<CollectedTheme>;
  readonly backgrounds: Judged<CollectedBackground>;
  readonly groups: Judged<CollectedGroup>;
  readonly orphans: Judged<CollectResult["orphanBundles"][number]>;
  readonly documents: Judged<CollectedDocument>;
  readonly gallery: Judged<CollectedGalleryImage>;
  /** The personas the run lands without art: their avatar file is missing, or the avatar store refuses it. */
  readonly personasWithoutArt: ReadonlySet<CollectedPersona>;
}

export interface ProfileDirImportDeps {
  /** The tree holding one subdir per ST user profile (the loader collects each subdir independently). */
  readonly fs: ImportFsPort;
  readonly principal: Principal;
  /** The owner's account as the run proved it enabled; a document's upload spends it on its embed-space read. */
  readonly funder: AdmittedFunder;
  readonly contextFor: (principal: Principal, store: StoreAvatarAsset) => ImportContextWiring;
  readonly storeAvatar: StoreAvatarAsset;
  readonly attachCardTag: AttachCardTagByNameOp;
  readonly importLorebook?: ImportWorldInfoPort["importLorebook"];
  /** Travels with `importLorebook` (the edited-primary guard). */
  readonly hasPrimaryBook?: ImportWorldInfoPort["hasPrimaryBook"];
  readonly linkCarriedBooks?: ImportWorldInfoPort["linkCarriedBooks"];
  /** Card-carried scripts land through the same owner operation as upload and bundle import. */
  readonly importCardScripts?: ImportCardScripts;
  /** The GLOBAL regex lift (`extension_settings.regex` → library + `global_regex_scripts`). Optional on the
   *  same precedent; found-but-unlifted scripts are REPORTED with the reason, never silent. */
  readonly importGlobalScripts?: ImportGlobalScripts;
  /** The preset-scoped regex lift, threaded to the presets verb through the profile ops. Same optionality. */
  readonly importPresetScripts?: ImportPresetScripts;
  /** Travels with `importPresetScripts`: the dry run asks it what each preset's lift does with each script. */
  readonly planPresetScripts?: PlanPresetScripts;
  /** The ST NAME-LINK attach (card `extensions.world` primary + charLore auxiliaries → the owner's books,
   *  by exact name). Optional on the same precedent; dangling names are REPORTED per character. */
  readonly attachBooksByName?: AttachOwnedBooksByName;
  /** The UNATTACHED owner-library book batch write — the standalone `worlds/*.json` land through this (no character
   *  attach), and the dry run asks it in dry-run mode. Imported BEFORE characters so the name-link
   *  (`extensions.world`) can resolve them. */
  readonly importStandaloneLorebooks: ImportStandaloneLorebooks;
  /** The preset domain's own batch import op — the ST preset wave hands it orb-native `orb.preset` bytes, and the
   *  dry run asks it in dry-run mode. */
  readonly importPresets: ImportPresets;
  /** The settings domain's own batch theme-import op (`createImportTheme`) — the ST theme wave hands it orb-native
   *  `orb.theme` bytes, and the dry run asks it in dry-run mode. */
  readonly importThemes: ImportThemes;
  /** The settings-owned null-only default-persona crown (`createAdoptImportedDefaultPersona`). */
  readonly adoptDefaultPersona: AdoptDefaultPersona;
  /** The CAS store for the ST `backgrounds/` plane. Optional: absent ⇒ no background imports (and every
   *  collected file is reported skipped-with-reason). */
  readonly storeBackground?: ImportBackgroundStore;
  /** Lands the `appearance` plane (the background-library append + the `power_user` ergonomics patch) in ONE
   *  serialized settings write. Optional alongside `storeBackground` — both come from the same composition. */
  readonly applyImportedAppearance?: ApplyImportedAppearance;
  /** Mints a `BackgroundLibraryEntry`'s stable per-row id (crypto uuid in prod; deterministic in tests). */
  readonly newBackgroundEntryId?: NewBackgroundEntryId;
  /** The databank's write for a Data Bank file, after every wave whose rows its scopes name. */
  readonly importDocument: ImportAttachedDocument<AbortSignal>;
  /** The Data Bank's effective per-file cap: the collector skips a larger file with its reason, so the preview and the
   *  run agree with the upload verb, which refuses it. */
  readonly maxDocumentBytes: () => number;
  /** The assets write for a gallery image, after the character wave. */
  readonly importGalleryImage: ImportGalleryImage;
  /** The reads a dry run asks for the kinds whose write has no dry-run mode. */
  readonly ownership: ProfileOwnership;
  readonly bulkImportChats: BulkImportChatsOp;
  readonly bulkImportPersonas: BulkImportPersonas;
  readonly enqueueImportIndex: (args: { readonly ownerId: UserId }) => Promise<void>;
  /** The chat-bundle lookup's ops (D376); the run's import context carries them like every other context. */
  readonly heldChatHashes: ImportProfileDeps["heldChatHashes"];
  readonly exportCurrentChats: ImportProfileDeps["exportCurrentChats"];
  readonly ownedChatTitle: ImportProfileDeps["ownedChatTitle"];
  readonly now: Clock;
  readonly dryRun: boolean;
  readonly signal: AbortSignal;
  /** The review's per-collision persona choices; an unlisted collision merges. */
  readonly personaCollisions?: PersonaCollisionChoices | undefined;
}

export interface ProfileCollectRecords
  extends Pick<
    CollectResult,
    | "unreadableCards"
    | "invalidCards"
    | "unreadableWorlds"
    | "unreadablePresets"
    | "refusedThemes"
    | "skippedBackgrounds"
    | "skippedDocuments"
    | "documentNotes"
    | "skippedGalleryImages"
    | "unreadableGroups"
    | "missingPersonaAvatars"
    | "skippedChats"
    | "orphanChatDirs"
    | "skippedCharacters"
    | "collidedCards"
    | "fuzzyPairedDirs"
    | "unhandled"
    | "unhandledSettings"
    | "truncatedDirs"
  > {
  readonly missingGroupChats: ImportReport["missingGroupChats"][number][];
}

/** One profile directory of the upload with its own collect result. The merged lists on {@link ProfileCollected}
 *  hold the very same entries; the preview reads this side to name each entry by the profile it sits in. A card's
 *  library tags and extra books exist only on this side: a filename two profiles share does not share them. */
export interface CollectedProfile {
  readonly name: string;
  readonly result: CollectResult;
}

export interface ProfileCollected
  extends ProfileCollectRecords,
    Pick<
      CollectResult,
      | "bundles"
      | "personas"
      | "worlds"
      | "presets"
      | "themes"
      | "backgrounds"
      | "appearance"
      | "groups"
      | "orphanBundles"
      | "globalRegexScripts"
      | "globalRegexScriptNotes"
      | "documents"
      | "galleryImages"
    > {
  readonly skipped: number;
  readonly profiles: readonly CollectedProfile[];
  /** Entries at the upload's root that the importer cannot open as a profile (`unhandled` holds them too). */
  readonly rootUnhandled: readonly string[];
}

export type ProfileWaveOutcomes = Pick<
  ImportReport,
  | "presetsImported"
  | "presetsCreated"
  | "skippedPresets"
  | "presetNotes"
  | "themesImported"
  | "themesCreated"
  | "skippedThemes"
  | "themeNotes"
  | "worldNotes"
  | "backgroundsImported"
  | "skippedBackgrounds"
  | "documentsImported"
  | "skippedDocuments"
  | "documentNotes"
  | "galleryImagesImported"
  | "skippedGalleryImages"
  | "skippedPersonaAvatars"
  | "skippedCardTags"
  | "cardNotes"
  | "cardBookNotes"
  | "appearanceKeysApplied"
  | "groupsImported"
  | "groupChatsImported"
  | "skippedGroups"
  | "skippedGroupMembers"
  | "ambiguousSpeakerNames"
  | "seatedDisabledMembers"
  | "unresolvedPinnedPersonas"
  | "chatsPersonaHealed"
  | "skippedChatRows"
  | "personasMergedKeys"
  | "memoryChatIds"
  | "globalRegexScriptsLifted"
  | "globalRegexScriptsReused"
  | "globalRegexSkippedReason"
  | "cardRegexScriptsLifted"
  | "cardRegexScriptsReused"
  | "worldLinksAttached"
  | "worldLinksMissing"
  | "worldLinksSkippedReason"
  | "orphanImports"
  | "orphanSkipped"
>;
