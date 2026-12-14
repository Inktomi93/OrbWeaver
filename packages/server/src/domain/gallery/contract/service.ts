// The typed surface of the gallery: curation rows over the owner's stored assets, optionally a character's subject,
// and the staged-card avatar backfill. Every user-facing verb is owner-scoped off `principal.userId`; the backfill is
// un-principal (workload callers only).

import type { GalleryItemView } from "@orb/contracts/assets";
import type { CharacterOwnedOp, FindGalleryCharacterByHandleOp, LinkCharacterAvatars, ResolveGalleryCharacterHandleOp } from "@orb/contracts/character";
import type { Db } from "@orb/db";
import type { DbAssemblyInput } from "@orb/db/wiring";
import type { GalleryItemId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { Cas } from "#infra/storage";
import type { StoreStagedCard } from "#src/ports/assets.ts";
import type { BackfillParams, BackfillResult } from "./maintenance.ts";
import type { GalleryAddParams, GalleryListParams, RemoveFromGalleryParams } from "./params.ts";

/** The DI bundle every gallery verb closes over (wired at `service.ts`). */
export interface GalleryContext {
  readonly db: Db;
  readonly now: Clock;
  readonly newGalleryItemId: () => GalleryItemId;
  /** Does `ownerId` own `characterId`? A gallery row never names another user's character. */
  readonly assertCharacterOwned: CharacterOwnedOp;
  /** Export re-link: an owned character's portable handle, or null if missing or foreign. */
  readonly resolveCharacterHandle: ResolveGalleryCharacterHandleOp;
  /** Import re-link: the owner's own character id carrying `handle`, or null if none exists. */
  readonly findCharacterByHandle: FindGalleryCharacterByHandleOp;
  /** `characters.avatarAssetId` is character's column, so the backfill links through character's own write. */
  readonly linkCharacterAvatars: LinkCharacterAvatars;
  /** The backfill's card bytes enter the CAS through the assets store, the one writer of a blob and its row. */
  readonly storeStagedCard: StoreStagedCard;
}

export interface GalleryService {
  /** Curate an owned asset into the gallery, optionally as a character's subject. Idempotent on `(assetId, subjectCharacterId)`. */
  readonly addToGallery: (params: GalleryAddParams) => Promise<GalleryItemView>;
  /** Remove a gallery item the caller owns (owner resolved through the asset join). */
  readonly removeFromGallery: (params: RemoveFromGalleryParams) => Promise<void>;
  /** The caller's gallery, keyset-paged in one date order; optional subject and room filters. */
  readonly listGallery: (params: GalleryListParams) => Promise<GalleryItemView[]>;
  /** Re-link staged card PNGs to `characters.avatarAssetId` where the bytes match the recorded `importHash`. */
  readonly backfillAvatars: (params: BackfillParams) => Promise<BackfillResult>;
}

/** What the gallery's workload contribution needs: the staged-card scan reads `characters` and probes the CAS. */
export interface GalleryWorkloadDeps {
  readonly db: Db;
  readonly cas: Pick<Cas, "exists" | "read">;
  readonly gallery: Pick<GalleryService, "backfillAvatars">;
}

export type GalleryAssemblyContext = DbAssemblyInput<GalleryContext>;
export type GalleryWorkloadAssemblyDeps = DbAssemblyInput<GalleryWorkloadDeps>;
