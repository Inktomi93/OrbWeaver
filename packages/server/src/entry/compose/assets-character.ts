// Composition seam for character (+ the greeting-studio closures), the gallery over it, and the default seeders
// (scene plate, character, persona). Owns no business logic — it wires each service's injected ops onto the
// already-built assets store + sibling front doors (tag attach/detach, the world-info copyCharacterBooks factory).
//
// FORWARD-REFS `persona` + `preset` — the persona seeder's `createPersona` and character's greeting-template
// resolver deref services built LATER (search-discovery). The keystone threads them as request-time getters.

import type { CharacterOwnedOp } from "@orb/contracts/character";
import type { BulkImportLorebook, HasPrimaryBook } from "@orb/contracts/world-info";
import type { DatabaseHandle } from "@orb/db/wiring";
import { readSeedBackground, SEED_BACKGROUND_PLATES } from "@orb/default-content";
import type { IdSource } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AssetsService } from "#domain/assets";
import { createSeedPlateStore } from "#domain/assets";
import type { CharacterService, DefaultCharacterSeeder, GreetingCompletionDeps } from "#domain/character";
import {
  createCharacterOwned,
  createCharacterService,
  createDefaultCharacterSeeder,
  createGalleryCharacterOps,
  createGreetingCompletion,
  createGreetingTemplate,
  createLinkCharacterAvatars,
  migrateSeededCardBackgrounds,
} from "#domain/character";
import { migrateSeededRoomBackgrounds } from "#domain/chat";
import type { ExportService } from "#domain/export";
import type { GalleryAssemblyContext, GalleryService } from "#domain/gallery";
import { createGalleryService } from "#domain/gallery";
import { cardPngIdentity } from "#domain/import";
import type { DefaultPersonaSeeder, DefaultPersonaSeederDeps, PersonaService } from "#domain/persona";
import { createDefaultPersonaSeeder, createFindSeededDefault } from "#domain/persona";
import type { PresetService } from "#domain/preset";
import { createReadOptionalPresetConfig } from "#domain/preset";
import type { FieldIndexCache } from "#domain/search";
import { createCharacterIndexPublication } from "#domain/search";
import type { DefaultBackgroundSeeder, SettingsService } from "#domain/settings";
import {
  createBackgroundSeedSettings,
  createDefaultBackgroundSeeder,
  createMarkWelcomeAssistant,
  createPersonaSeedSettings,
  createReadDefaultPresetId,
  createSeedBackgroundRewriter,
} from "#domain/settings";
import { createSpendBatchWiring, createSpendRollupWiring } from "#domain/spend";
import { createStatsCanonWiring } from "#domain/stats";
import type { TagService } from "#domain/tag";
import { createSeedCardTag } from "#domain/tag";
import { createCopyCharacterBooks } from "#domain/world-info";
import type { Env } from "#foundation/env/record";
import { personaAutoSeedAdmits } from "#foundation/env/record";
import type { AuditWiring, Logger } from "#foundation/observability";
import { identityOnlyExportNote } from "#primitives/stored-config";
import type { EmitDomainEvent } from "#src/ports/assets.ts";
import type { MaterializeBackgroundOp } from "#src/ports/settings.needs.ts";
import type { NewBackgroundEntryId } from "#src/ports/settings.ts";
import type { LiveBuses } from "#transport/trpc";
import { minter } from "../contract/minter.ts";
import { createSeedAvatarOps } from "./seed-avatar-ops.ts";

/** What the character/gallery seam needs from the composition root. `getPreset`/`getPersona` are the request-time
 *  forward-ref getters (those services compose later). */
export interface AssetsCharacterComposeDeps {
  readonly logger: Logger;
  /** The automation stamps the persona auto-create policy reads (`personaAutoSeedAdmits`). */
  readonly env: Pick<Env, "E2E_HARNESS" | "DEV_SEED" | "E2E_FIRST_RUN_ASK_HANDLES">;
  readonly evictFieldIndex: FieldIndexCache["evict"];
  readonly emitUserEvent: LiveBuses["user"]["publishUserEvent"];
  readonly idSource: IdSource;
  readonly db: DatabaseHandle;
  readonly now: Clock;
  /** The assets store, composed before settings (`entry/compose/assets.ts`). */
  readonly assets: AssetsService;
  readonly emit: EmitDomainEvent;
  readonly audit: AuditWiring["log"];
  readonly tag: Pick<TagService, "attachCardTagByName" | "detachCardTagByName">;
  /** The per-FUNDER role-client binder (§8.5b) — the greeting studio spends the CALLER's own `summarize` row. */
  readonly roleClientsFor: GreetingCompletionDeps["roleClientsFor"];
  /** A `kind:"external"` carried card background is materialized into an owned CAS asset at update. */
  readonly materializeBackground: MaterializeBackgroundOp<AbortSignal>;
  readonly settings: Pick<SettingsService, "getUserSettings" | "updateUserSettingsSection">;
  /** Mints one `appearance.backgroundLibrary` row id — the SAME minter the settings service uses for an
   *  upload/`addExternalBackground` entry, so a seeded plate's row is indistinguishable from a user's own. */
  readonly newBackgroundEntryId: NewBackgroundEntryId;
  /** Request-time forward-ref: the preset service (composes after this seam) — the greeting-template resolver. */
  readonly getPreset: () => Pick<PresetService, "get">;
  /** The caller's Utility-role preset params (D304). */
  readonly resolveUtilityPresetParams: GreetingCompletionDeps["resolveUtilityPresetParams"];
  /** Request-time forward-ref: the persona service (composes after this seam) — the persona seeder's create
   *  plus the `list` its layer-2 artifact probe reads (`createPersonaSeedLatch`). */
  readonly getPersona: () => Pick<PersonaService, "create" | "list">;
  /** World-info's lorebook import pair, composed after this seam (world-info builds over character). Read at
   *  seed time, never during composition. */
  readonly getLorebookImport: () => { readonly importLorebook: BulkImportLorebook; readonly hasPrimaryBook: HasPrimaryBook };
  /** Request-time forward-ref: the card export (composes after this seam), whose bytes a seeded card's import
   *  identity is read from. */
  readonly getCardExport: () => Pick<ExportService, "exportCharacter">;
}

/** The character/gallery compose product. */
export interface AssetsCharacterComposeResult {
  readonly character: CharacterService;
  readonly gallery: GalleryService;
  /** The gallery's DI bundle, which the portability descriptors' gallery halves close over. */
  readonly galleryCtx: GalleryAssemblyContext;
  readonly characterSeeder: DefaultCharacterSeeder;
  readonly personaSeeder: DefaultPersonaSeeder;
  /** The per-user SCENE-PLATE seeder — boot + the first-authed-request hook run `ensureSeeded`; the card and
   *  card pack dresses through its `resolvePlate`. */
  readonly backgroundSeeder: DefaultBackgroundSeeder;
  /** Does `ownerId` own `characterId`? The same read the gallery add's subject gate closes over. */
  readonly characterOwned: CharacterOwnedOp;
}

/** Bind each canonical owner; persona identifies its artifact, settings repairs picks and completes the latch. */
function createPersonaSeedLatch(deps: {
  readonly settings: Pick<SettingsService, "getUserSettings" | "updateUserSettingsSection">;
  // Deliberately only `list`: the latch never creates a persona, so it cannot reach the seeder's `create`.
  readonly getPersona: () => Pick<PersonaService, "list">;
}): Pick<DefaultPersonaSeederDeps, "isSeeded" | "findSeededDefault" | "markSeeded"> {
  return {
    ...createPersonaSeedSettings(deps.settings),
    findSeededDefault: createFindSeededDefault((params) => deps.getPersona().list(params)),
  };
}

export function buildAssetsCharacter(deps: AssetsCharacterComposeDeps): AssetsCharacterComposeResult {
  const { db, now, assets, tag, roleClientsFor, settings } = deps;

  // The gallery add verb's subject gate and imagery's auto-add gate both close over this one read.
  const characterOwned = createCharacterOwned(db);

  const spend = createSpendBatchWiring(deps.idSource);
  const stats = createStatsCanonWiring({ now: deps.now, writes: createSpendRollupWiring(deps.idSource) });
  const character = createCharacterService({
    logger: deps.logger,
    db,
    bumpStatsCanonVersion: spend.bumpStatsCanonVersion,
    prepareCanonRetirement: stats.prepareCharacterCanonRetirement,
    now,
    newCharacterId: minter(ID_PREFIX.character, deps.idSource),
    newSnapshotId: minter(ID_PREFIX.characterSnapshot, deps.idSource),

    audit: deps.audit,
    emit: deps.emit,
    // Every card write also drops the owner's lexical index, so the next text search rebuilds over the live
    // card set: a deleted card leaves both the hits and the coverage counts.
    emitUserEvent: createCharacterIndexPublication(deps.emitUserEvent, deps.evictFieldIndex),
    // A `kind:"external"` carried card background is materialized into an owned CAS asset at update.
    materializeBackground: deps.materializeBackground,
    // Best-effort: remove/bulk-remove wrap it in try/catch, so a reap failure never fails the delete —
    // the orphan self-heals on the next collectGarbage sweep.
    reapAssets: async (assetIds): Promise<void> => {
      await assets.reapIfOrphan(assetIds);
    },
    attachCardTag: tag.attachCardTagByName,
    detachCardTag: tag.detachCardTagByName,
    // World-info owns the character_books junction — the duplicate carry is its persistence factory,
    // wired here directly (world-info's full service composes after chat, below).
    copyCharacterBooks: createCopyCharacterBooks({ db }),
    resolveGreetingTemplate: createGreetingTemplate({
      readDefaultPresetId: createReadDefaultPresetId(settings),
      readPresetConfig: createReadOptionalPresetConfig((params) => deps.getPreset().get(params)),
    }),
    generateGreetingText: createGreetingCompletion({
      resolveUtilityPresetParams: (userId) => deps.resolveUtilityPresetParams(userId),
      roleClientsFor: (userId) => roleClientsFor(userId),
    }),
  });

  // The gallery composes over character: its subject gate, its two handle resolvers and the avatar-pointer write are
  // character's own ops, and its card bytes enter the CAS through the assets store.
  const galleryCtx: GalleryAssemblyContext = {
    db,
    now,
    newGalleryItemId: minter(ID_PREFIX.galleryItem, deps.idSource),
    assertCharacterOwned: characterOwned,
    ...createGalleryCharacterOps(db, character),
    linkCharacterAvatars: createLinkCharacterAvatars({ db, now }),
    storeStagedCard: (ownerId, bytes) => assets.storeStagedCard(ownerId, bytes),
  };
  const gallery = createGalleryService(galleryCtx);

  // The SCENE-PLATE seeder, built BEFORE the card seeder because the card pack's dressing resolves its
  // plate through this one (`resolveSeededBackground` below). It is the composition point where the three
  // halves meet that no single domain may see at once: the shipped BYTES (`@orb/default-content`), the CAS
  // write (`assets.store`), the settings library (`domain/settings`), and the three raw-JSON rewrites that
  // retire `kind:"seeded"` across settings, cards and rooms.
  const backgroundSeeder = createDefaultBackgroundSeeder({
    logger: deps.logger,
    plates: SEED_BACKGROUND_PLATES,
    storePlate: createSeedPlateStore({ readPlate: readSeedBackground, store: (params) => assets.store(params) }),
    newEntryId: deps.newBackgroundEntryId,
    ...createBackgroundSeedSettings(settings),
    rewriteSeededReferences: createSeedBackgroundRewriter({
      db,
      now,
      migrateCards: (userId, resolve, at) => migrateSeededCardBackgrounds(db, userId, resolve, at),
      migrateRooms: (userId, resolve, at) => migrateSeededRoomBackgrounds(db, userId, resolve, at),
    }),
  });

  const seedAvatars = createSeedAvatarOps(assets, gallery);

  // The one idempotent instance boot + the app first-request hook share.
  const characterSeeder = createDefaultCharacterSeeder({
    logger: deps.logger,
    resolveSeededBackground: backgroundSeeder.resolvePlate,
    importLorebook: (args) => deps.getLorebookImport().importLorebook(args),
    hasPrimaryBook: (args) => deps.getLorebookImport().hasPrimaryBook(args),
    characters: character,
    attachCardTag: createSeedCardTag((params) => tag.attachCardTagByName(params)),
    ...seedAvatars.character,
    // The identity is read off the card's real export, so it is the one a restore of that export computes.
    stampOwnIdentity: async (principal, characterId) => {
      const exported = await deps.getCardExport().exportCharacter({ principal, characterId, note: identityOnlyExportNote });
      const identity = exported === null ? null : await cardPngIdentity(exported.bytes);
      if (identity !== null) {
        await character.stampImportIdentity({ ownerId: principal.userId, characterId, importHash: identity.importHash });
      }
    },
    markWelcomeAssistant: createMarkWelcomeAssistant(settings),
  });

  // Mirror of characterSeeder, for the default `{{user}}` persona.
  const personaSeeder = createDefaultPersonaSeeder({
    logger: deps.logger,
    autoSeedEnabled: (principal) => personaAutoSeedAdmits(deps.env, principal.handle),
    createPersona: (params) => deps.getPersona().create(params),
    ...seedAvatars.persona,
    ...createPersonaSeedLatch({ settings, getPersona: deps.getPersona }),
  });

  return { character, gallery, galleryCtx, characterSeeder, personaSeeder, backgroundSeeder, characterOwned };
}
