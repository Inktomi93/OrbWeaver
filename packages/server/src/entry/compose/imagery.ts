// Imagery graph wiring; late-bound chat ops are dereferenced only when a request runs.

import type { CharacterOwnedOp } from "@orb/contracts/character";
import type { DatabaseHandle } from "@orb/db/wiring";
import type { ProviderExecutor } from "@orb/inference";
import type { IdSource } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AssetsService } from "#domain/assets";
import { createGeneratedAssetStore } from "#domain/assets";
import type { CharacterService } from "#domain/character";
import type { ExtractQuietDeps, ImageryRoomAccessDeps } from "#domain/chat";
import { createImageryRoomAccess, createVisibleExtractQuiet } from "#domain/chat";
import type { ConnectionService } from "#domain/connection";
import type { GalleryService } from "#domain/gallery";
import { createImageryGalleryAdd } from "#domain/gallery";
import type { CaptionImageDeps, ImageryInstructionDeps, ImageryService } from "#domain/imagery";
import { createCaptionImage, createImageProviderOps, createImageryInstructions, createImageryService, imageryToolDefinitions } from "#domain/imagery";
import { createSpendBatchWiring } from "#domain/spend";
import type { ToolUseService } from "#domain/tool-use";
import type { ScopedEgress } from "#infra/network";
import type { ResolveHostPrincipalOp } from "#src/ports/assets.ts";
import type { ResolveViewerVisibility } from "#src/ports/search.needs.ts";
import { minter } from "../contract/minter.ts";

// The chat room reads and the settings read are their owners' own members, picked so a call through them resolves there.
export interface ImageryComposeDeps
  extends Pick<ImageryRoomAccessDeps, "resolveConsentingHostUserId" | "isCharacterSeated" | "membersPictureCharacters" | "loadPresentJoinedAt">,
    ImageryInstructionDeps {
  readonly fetchImageBytes: ScopedEgress["fetchImageBytes"];
  readonly idSource: IdSource;
  readonly db: DatabaseHandle;
  readonly now: Clock;
  readonly connection: Pick<ConnectionService, "resolve">;
  /** The compose-tier executor FENCE (§7.5-1a): imagery may reach exactly `generateImage`. */
  readonly executor: Pick<ProviderExecutor, "generateImage">;
  readonly assets: Pick<AssetsService, "store" | "readOwnedAssetBytes">;
  readonly gallery: Pick<GalleryService, "addToGallery">;
  /** The owner-scoped character read the gallery add verb gates on — imagery's auto-add gate reads the same one. */
  readonly characterOwned: CharacterOwnedOp;
  readonly character: Pick<CharacterService, "getCard" | "get">;
  /** The per-FUNDER role-client binder (§8.5b): the caption + extract-quiet side calls spend the run-as
   *  principal's own `summarize` row. */
  readonly roleClientsFor: CaptionImageDeps["roleClientsFor"];
  /** The row-derived host Principal (`createHostPrincipalResolver`), so a run-as principal carries its real role. */
  readonly resolveHostPrincipal: ResolveHostPrincipalOp;
  /** A user's Utility-role preset params (D304), for caption and extract-quiet. */
  readonly resolveUtilityPresetParams: ExtractQuietDeps["resolveUtilityPresetParams"];
  /** IMGMAC — late-bound (chat + rpg both compose after imagery): the chat's authored user-macro defs from
   *  BOTH homes, so an imagery mode template resolves `{{house_style}}` the way a turn does. Deref'd only at
   *  request time inside `extractQuiet`, exactly like `resolveViewerVisibility` below. */
  readonly resolveUserMacroDefs: ExtractQuietDeps["resolveUserMacroDefs"];
  readonly maxImageBytes: () => number;
  /** Late-bound: chat's `resolveViewerVisibility` (built after chat). Deref'd only at request time inside the
   *  `extractQuiet` gate — never during boot. */
  readonly resolveViewerVisibility: ResolveViewerVisibility;
  readonly toolUse: Pick<ToolUseService, "register">;
}

export function buildImagery(deps: ImageryComposeDeps): ImageryService {
  const { db, now, connection, executor, assets, character, roleClientsFor } = deps;
  const fetchImage = deps.fetchImageBytes;
  const stats = createSpendBatchWiring(deps.idSource);
  const imagery = createImageryService({
    db,
    now,
    newGenerationId: minter(ID_PREFIX.imageryGeneration, deps.idSource),
    newCallId: minter(ID_PREFIX.imageryCall, deps.idSource),
    ...createImageProviderOps({ resolve: connection.resolve, principalOf: deps.resolveHostPrincipal, generateImage: (req) => executor.generateImage(req) }),
    ...createImageryRoomAccess(deps),
    ...createImageryInstructions(deps),
    fetchImage: (url, signal) => fetchImage(url, signal, deps.maxImageBytes()),
    storeAsset: createGeneratedAssetStore((params) => assets.store(params)),
    extractQuiet: createVisibleExtractQuiet({
      db,
      now,
      roleClientsFor,
      getCard: (params) => character.getCard(params),
      resolveHostPrincipal: deps.resolveHostPrincipal,
      resolveUtilityPresetParams: deps.resolveUtilityPresetParams,
      resolveUserMacroDefs: deps.resolveUserMacroDefs,
      resolveViewerVisibility: deps.resolveViewerVisibility,
    }),
    captionImage: createCaptionImage(deps),
    readAsset: (caller, assetId) => assets.readOwnedAssetBytes(caller, assetId),
    getCard: (caller, characterId) => character.get({ principal: caller, characterId }),
    ownsCharacter: deps.characterOwned,
    addToGallery: createImageryGalleryAdd((params) => deps.gallery.addToGallery(params)),
    applyStatsDelta: stats.applyStatsDelta,
    recordLedgerSpend: stats.recordLedgerSpend,
  });
  for (const def of imageryToolDefinitions({ generatePicture: imagery.generatePicture, resolvePrincipal: deps.resolveHostPrincipal })) {
    deps.toolUse.register(def);
  }
  return imagery;
}
