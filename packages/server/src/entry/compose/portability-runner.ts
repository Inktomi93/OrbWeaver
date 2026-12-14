import type { BulkImportChatsOp } from "@orb/contracts/chat";
import type { ImportAttachedDocument } from "@orb/contracts/databank";
import type { BulkImportPersonas } from "@orb/contracts/persona";
import type { PortabilityRegistry } from "@orb/contracts/portability";
import type {
  ExportRegexScripts,
  ImportCardScripts,
  ImportGlobalScripts,
  ImportPresetScripts,
  ImportRegexScript,
  PlanPresetScripts,
} from "@orb/contracts/regex";
import type { ImportRpgGame } from "@orb/contracts/rpg";
import { ASSET_UPLOAD_MAX_BYTES } from "@orb/contracts/uploads";
import type { AttachOwnedBooksByName, ImportStandaloneLorebooks, ImportWorldInfoPort } from "@orb/contracts/world-info";
import type { DatabaseHandle } from "@orb/db/wiring";
import type { IdSource, PersonaId, UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AssetsAssemblyContext, AssetsService } from "#domain/assets";
import { createAdmitsAvatar, createBackgroundStore } from "#domain/assets";
import type { BuddyPortabilityService } from "#domain/buddy";
import type { CharacterService } from "#domain/character";
import {
  createCompareAndSetImportedTokenUsage,
  createFindImportedChatHashes,
  createImportMemoryStrikes,
  createListImportedTokenUsageCandidates,
  createPermitsRoomHost,
} from "#domain/chat";
import type { DatabankPortabilityAssemblyContext } from "#domain/databank";
import { createHeldDocumentHashes } from "#domain/databank";
import type { ExportService } from "#domain/export";
import type { GalleryAssemblyContext } from "#domain/gallery";
import { createHeldGalleryHashes, createImportGalleryImage } from "#domain/gallery";
import { can } from "#domain/guards";
import type { ImageryPortabilityService } from "#domain/imagery";
import type {
  ExportCurrentCard,
  ExportCurrentChats,
  ImportDriverDeps,
  ImportWorkloadDeps,
  OwnedChatTitle,
  ProfileDirImportDeps,
  SettleImportMemory,
} from "#domain/import";
import {
  createEnqueueImportIndex,
  createImportLibraryEmitter,
  createImportWorkloadDrivers,
  createRefreshImportPlannerStats,
  createSettleImportMemory,
  createSettleImportStats,
  DEFAULT_IMPORT_STAGING_DIR,
  importStagedArchive,
  runBundleImport,
} from "#domain/import";
import type { PersonaService } from "#domain/persona";
import { createFindOwnedPersonaByName } from "#domain/persona";
import type { PresetAssemblyContext } from "#domain/preset";
import { createImportPresets } from "#domain/preset";
import type { SettingsAssemblyContext } from "#domain/settings";
import { createAdoptImportedDefaultPersona, createApplyImportedAppearance, createImportTheme, createOwnedBackgroundHashes } from "#domain/settings";
import type { SpendLedgerPortabilityService } from "#domain/spend";
import { createSpendBatchWiring, createSpendRollupWiring } from "#domain/spend";
import { reconcileStats } from "#domain/stats";
import type { TagAssemblyContext, TagService } from "#domain/tag";
import type { WorkloadService } from "#domain/workloads";
import type { WorldInfoExportAssemblyContext } from "#domain/world-info";
import type { Logger } from "#foundation/observability";
import { createOperatorImportPort, createStagedImportPort, extractZip, readStagedManifest, stageDirectory, writeImportReportFile } from "#infra/storage";
import type { LiveBuses } from "#transport/trpc";
import { minter } from "../contract/minter.ts";
import { runProfileDirImport } from "../import/index.ts";
import { createChatOwnerReads } from "./chat-owner-reads.ts";
import type { PortabilityDeps } from "./portability.ts";
import { buildPortabilityRegistry } from "./portability.ts";

const DEFAULT_ST_PROFILE_DIR = ".st-data";

/** What the portability+import seam needs from the composition root. */
export interface PortabilityRunnerComposeDeps {
  readonly logger: Logger;
  readonly quiet: LiveBuses["quiet"]["withQuietBulkFanout"];
  readonly emitUserEvent: LiveBuses["user"]["publishUserEvent"];
  readonly publishChatChanged: LiveBuses["user"]["publishChatChanged"];

  readonly idSource: IdSource;
  readonly db: DatabaseHandle;
  readonly now: Clock;
  readonly tagCtx: TagAssemblyContext;
  readonly settingsCtx: SettingsAssemblyContext;
  readonly presetCtx: PresetAssemblyContext;
  readonly worldInfoExportCtx: WorldInfoExportAssemblyContext;
  readonly importStandaloneLorebooks: ImportStandaloneLorebooks;
  /** The store's DI bundle, for the assets descriptor's export and import halves. */
  readonly assetsCtx: AssetsAssemblyContext;
  /** The gallery's DI bundle, for the gallery descriptor and a profile's gallery images. */
  readonly galleryCtx: GalleryAssemblyContext;
  readonly imageryPortability: ImageryPortabilityService;
  readonly spendLedgerPortability: SpendLedgerPortabilityService;
  readonly buddyPortability: BuddyPortabilityService;
  /** The databank portability bundle (db + clock + id minter + the ingest enqueue a restore re-runs). */
  readonly databankCtx: DatabankPortabilityAssemblyContext;
  /** The databank's write for a Data Bank file a SillyTavern profile carries. */
  readonly importAttachedDocument: ImportAttachedDocument<AbortSignal>;
  /** The Data Bank's effective per-file cap, which a profile's Data Bank file meets in the preview as in the run. */
  readonly maxDatabankUploadBytes: ProfileDirImportDeps["maxDocumentBytes"];
  readonly persona: PersonaService;
  readonly exportService: ExportService;
  /** The import lookup's last step for a card or room the app wrote (D376). */
  readonly exportCurrentCard: ExportCurrentCard;
  readonly exportCurrentChats: ExportCurrentChats;
  readonly ownedChatTitle: OwnedChatTitle;
  readonly character: CharacterService;
  readonly assets: AssetsService;
  readonly attachCardTag: TagService["attachCardTagByName"];
  /** R6 — the orb-native chat bundle's chat-TAG overlay re-link (D30 per-tagger, resolve-or-create by name). */
  readonly attachChatTag: TagService["attachChatTagByName"];
  /** R6 — the chat-anchored rpg campaign's WRITE half (from the rpg compose seam, which owns the id mints). */
  readonly importRpgGame: ImportRpgGame;
  readonly importWorldInfo: ImportWorldInfoPort;
  /** D121-E: the card LIFT + the `regex` bundle descriptor's two halves (from the regex compose seam). */
  readonly importCardScripts: ImportCardScripts;
  readonly exportRegexScripts: ExportRegexScripts;
  readonly importRegexScript: ImportRegexScript;
  /** The `word-lists` bundle descriptor's two halves (D358). */
  readonly wordLists: PortabilityDeps["wordLists"];
  /** The ST profile import's PRESET-scoped + GLOBAL regex lifts (the silent-gap sweep). */
  readonly importPresetScripts: ImportPresetScripts;
  readonly planPresetScripts: PlanPresetScripts;
  readonly importGlobalScripts: ImportGlobalScripts;
  /** The ST world NAME-LINK attach (card `extensions.world` + charLore → the owner's books, by exact name). */
  readonly attachBooksByName: AttachOwnedBooksByName;
  readonly bulkImportChats: BulkImportChatsOp;
  readonly bulkImportPersonas: BulkImportPersonas;
  readonly resolveOwnerPrincipal: ImportDriverDeps["resolveOwnerPrincipal"];
  readonly isOwnerEnabled: ImportDriverDeps["isOwnerEnabled"];
  readonly workloads: Pick<WorkloadService, "start">;
  /** The staging root the upload routes wrote under; absent uses the shared import staging default (the same
   *  default the routes resolve, so the contribution reads exactly where the route wrote — and the routes
   *  write, and this reads, under the per-owner subdir `stagedOwnerRoot` derives from it). */
  readonly importStagingDir?: string | undefined;
  readonly stProfileDir?: string | undefined;
  /** Where a real (non-dry) profile import writes its "what landed / what didn't" report. */
  readonly importReportsDir: string;
}

/** The compose product: the registry the delivery core iterates + the deps import's contributions take. */
export interface PortabilityRunnerComposeResult {
  readonly portability: PortabilityRegistry;
  readonly importWorkloads: ImportWorkloadDeps;
  /** The synchronous chat-import route settles its scope through the same op the workload runs use. */
  readonly settleImportMemory: SettleImportMemory;
}

export function buildPortabilityRunner(deps: PortabilityRunnerComposeDeps): PortabilityRunnerComposeResult {
  const { db, now, workloads } = deps;
  const settleImportMemory = createSettleImportMemory(workloads, now);

  const enqueueImportIndex = createEnqueueImportIndex(workloads);
  const settleImportStats = createSettleImportStats({
    // Runs after the import's rows landed; the owner's rollups must cover all of them, so no cancel may stop it.
    rebuild: async ({ ownerId }) => {
      await reconcileStats(db, {
        ownerId,
        now,
        idSource: deps.idSource,
        signal: new AbortController().signal,
        writes: createSpendRollupWiring(deps.idSource),
      });
    },
    workloads,
    logger: deps.logger,
  });
  const findPersonaByName = createFindOwnedPersonaByName(db);
  /** The ST profile importer's cross-domain slice — the ONE spelling, shared by both consumers. */
  const profileImport = {
    character: deps.character,
    storeAvatar: deps.assets.store,
    attachCardTag: deps.attachCardTag,
    exportCurrentCard: deps.exportCurrentCard,
    importLorebook: deps.importWorldInfo.importLorebook,
    hasPrimaryBook: deps.importWorldInfo.hasPrimaryBook,
    linkCarriedBooks: deps.importWorldInfo.linkCarriedBooks,
    importCardScripts: deps.importCardScripts,
    bulkImportChats: deps.bulkImportChats,
    bulkImportPersonas: deps.bulkImportPersonas,
    enqueueImportIndex,
    heldChatHashes: createFindImportedChatHashes({ db, ownerReads: createChatOwnerReads(db) }),
    exportCurrentChats: deps.exportCurrentChats,
    ownedChatTitle: deps.ownedChatTitle,
    // R6 — the orb-native chat bundle's three cross-domain re-links (persona by name, the chat-tag overlay,
    // the rpg campaign). Shared by both consumers exactly like the rest of this slice.
    findPersonaByName: ({ ownerId, name }: { readonly ownerId: UserId; readonly name: string }): Promise<PersonaId | null> => findPersonaByName(ownerId, name),
    attachChatTagByName: deps.attachChatTag,
    importRpgGame: deps.importRpgGame,
    importMemoryStrikes: createImportMemoryStrikes({
      db,
      newMemoryStrikeId: minter(ID_PREFIX.chatMemoryStrike, deps.idSource),
      permitsRoomHost: createPermitsRoomHost({ db, can }),
    }),
    findOwnedAssetIdsByHash: deps.assets.ownedAssetIdsByHash,
    resolveOwnerPrincipal: deps.resolveOwnerPrincipal,
  };

  const portability = buildPortabilityRegistry({
    now,
    tagCtx: deps.tagCtx,
    settingsCtx: deps.settingsCtx,
    presetCtx: deps.presetCtx,
    worldInfoExportCtx: deps.worldInfoExportCtx,
    importStandaloneLorebooks: deps.importStandaloneLorebooks,
    assetsCtx: deps.assetsCtx,
    galleryCtx: deps.galleryCtx,
    imagery: deps.imageryPortability,
    spend: deps.spendLedgerPortability,
    buddy: deps.buddyPortability,
    databankCtx: deps.databankCtx,
    persona: deps.persona,
    exportService: deps.exportService,
    listOwnedCharacterIds: deps.character.listEmbeddableCharacterIds,
    exportRegexScripts: deps.exportRegexScripts,
    importRegexScript: deps.importRegexScript,
    wordLists: deps.wordLists,
    ...profileImport,
  });

  const stagingRoot = deps.importStagingDir ?? DEFAULT_IMPORT_STAGING_DIR;
  const importWorkloads: ImportWorkloadDeps = {
    logger: deps.logger,
    stagingRoot,
    operatorImportPort: createOperatorImportPort(deps.stProfileDir ?? DEFAULT_ST_PROFILE_DIR),
    stagedImportPort: async (root, digest) => createStagedImportPort(root, await readStagedManifest(root, digest)),
    listTokenUsageCandidates: createListImportedTokenUsageCandidates(db),
    compareAndSetTokenUsage: createCompareAndSetImportedTokenUsage(db, createSpendBatchWiring(deps.idSource).bumpStatsCanonVersion),
    ...createImportWorkloadDrivers({
      now,
      quiet: deps.quiet,
      resolveOwnerPrincipal: deps.resolveOwnerPrincipal,
      isOwnerEnabled: deps.isOwnerEnabled,
      profile: (principal, funder, { fs, dryRun, signal, personaCollisions }) =>
        runProfileDirImport({
          fs,
          principal,
          funder,
          ...profileImport,
          importStandaloneLorebooks: deps.importStandaloneLorebooks,
          ownership: {
            backgroundHashes: createOwnedBackgroundHashes(deps.settingsCtx),
            findChatHashes: createFindImportedChatHashes({ db, ownerReads: createChatOwnerReads(db) }),
            admitsAvatar: createAdmitsAvatar(),
            documentHashes: createHeldDocumentHashes(deps.databankCtx),
            galleryHashes: createHeldGalleryHashes(deps.galleryCtx),
          },
          importDocument: deps.importAttachedDocument,
          maxDocumentBytes: deps.maxDatabankUploadBytes,
          importGalleryImage: createImportGalleryImage({ ...deps.galleryCtx, store: deps.assets.store }),
          importPresetScripts: deps.importPresetScripts,
          planPresetScripts: deps.planPresetScripts,
          importGlobalScripts: deps.importGlobalScripts,
          attachBooksByName: deps.attachBooksByName,
          importPresets: createImportPresets(deps.presetCtx),
          importThemes: createImportTheme(deps.settingsCtx),
          adoptDefaultPersona: createAdoptImportedDefaultPersona(deps.settingsCtx),
          storeBackground: createBackgroundStore({ store: deps.assets.store, maxBytes: () => ASSET_UPLOAD_MAX_BYTES }),
          applyImportedAppearance: createApplyImportedAppearance(deps.settingsCtx),
          newBackgroundEntryId: deps.settingsCtx.newBackgroundEntryId,
          now,
          dryRun,
          signal,
          personaCollisions,
        }),
      bundle: (args) => runBundleImport({ ...args, registry: portability, extractArchive: extractZip, logger: deps.logger }),
      staged: async ({ stagedPath, digest, ...args }) =>
        importStagedArchive({
          ...args,
          registry: portability,
          staged: stageDirectory(stagedPath, await readStagedManifest(stagedPath, digest)),
          logger: deps.logger,
        }),
      writeReport: (markdown, generatedAt) => writeImportReportFile(markdown, generatedAt, deps.importReportsDir),
      settleStats: settleImportStats,
      settleMemory: settleImportMemory,
    }),
    settleImportStats,
    refreshPlannerStats: createRefreshImportPlannerStats(db),
    emitLibraryChanged: createImportLibraryEmitter({
      charactersChanged: ({ ownerId }) => deps.emitUserEvent(ownerId, { type: "charactersChanged" }),
      chatsChanged: ({ ownerId }) => deps.publishChatChanged(ownerId, undefined),
    }),
  };

  return { portability, importWorkloads, settleImportMemory };
}
