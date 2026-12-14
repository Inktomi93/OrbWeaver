// domain/assets/contract/service — the typed API surface: AssetsContext (the DI bundle) + AssetsService
// (upload/fetch/variant core and maintenance/DR verbs). Every surface is owner-scoped off
// `principal.userId`; maintenance verbs are un-principal (CLI/workload/DR callers only).

import type { AssetBlobRef, AssetListItem } from "@orb/contracts/assets";
import type { Db } from "@orb/db";
import type { DbAssemblyInput } from "@orb/db/wiring";
import type { AssetId, ChatId, UserId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { ImageAdapter } from "#infra/image";
import type { Cas, VariantCache } from "#infra/storage";
import type { GalleryHeldAssetIds, LoadChatAssetRefsOp, LoadCoParticipantOwnerOp } from "#src/ports/assets.needs.ts";
import type { AssetCasRefByIdOp, EmitDomainEvent, LoadAssetBytesOp, ReadOwnedAssetBytes, StoreAsset, StoreStagedCard } from "#src/ports/assets.ts";
import type { ListImageAssetIds } from "#src/ports/embeddings.needs.ts";
import type { FsckOptions, FsckResult, GcOptions, GcResult, RebuildOptions, RebuildResult } from "./maintenance.ts";
import type { AdoptAsBackgroundParams, GetMetadataParams, ListOwnedParams, ResolveVariantParams } from "./params.ts";
import type { AssetMetadata } from "./results.ts";

/** The DI bundle every assets verb closes over (wired at `service.ts`); explicit interface, not `ReturnType<>`. */
export interface AssetsContext {
  readonly db: Db;
  readonly cas: Cas;
  readonly variants?: VariantCache;
  readonly imageTransform: ImageAdapter["transform"];
  /** Live getter for the admin-tunable lossy-encoder quality (item 6 — AppSettings.imageVariantQuality). Read
   *  per resolve so a retune applies without a restart; FOLDED INTO the variant cache key so a quality change
   *  yields a fresh encode. Optional (tests / cache-less contexts) ⇒ the resolver's fallback. */
  readonly imageVariantQuality?: () => number;
  readonly emit: EmitDomainEvent;
  readonly now: Clock;
  readonly newAssetId: () => AssetId;
  /** Roster-avatar reference-check (NOT a hash→any-owner oracle): returns the asset's owner only if the
   *  hash is an avatar/attachment the caller may render in a shared chat; `undefined` otherwise. Optional. */
  readonly loadCoParticipantOwner?: LoadCoParticipantOwnerOp;
  /** Chat-scoped render resolver: `(assetId, hash)` pairs among `assetIds` the caller may render in `chatId`
   *  (structural `message_assets` reference + owner present and enabled + caller present). Optional. */
  readonly loadChatAssetRefs?: LoadChatAssetRefsOp;
  /** The gallery's held assets for one character, which `listOwned`'s gallery-candidate filter leaves out. */
  readonly galleryHeldAssetIds: GalleryHeldAssetIds;
}

export interface AssetsService {
  /** Persist bytes to the owner's CAS + upsert the index row. `created:false` on within-user dedup;
   *  emits `asset.created` only on a genuinely new asset. */
  readonly store: StoreAsset;
  /** The blob-serve gate: `{mime,size}` of an asset the caller owns, or `undefined` (404) otherwise. */
  readonly getMetadata: (params: GetMetadataParams) => Promise<AssetMetadata | undefined>;
  /** Resolve a resized-webp variant of an owned blob: snap width to the ladder → cache-read → transform+cache. */
  readonly resolveVariant: (params: ResolveVariantParams) => Promise<Uint8Array | undefined>;
  /** The image-embed canon re-reader: CAS bytes of an asset by id alone, no owner gate (system re-reader). */
  readonly loadAssetBytes: LoadAssetBytesOp;
  /** Owner-gated byte read (EC-B): the CALLER'S OWN asset bytes + mime by id — imagery caption/edit source,
   *  rpg, databank. Throws AssetNotFoundError when missing OR not the caller's
   *  (collapsed, leak-free). NOT `loadAssetBytes` — that is the un-principal indexer read (D20). */
  readonly readOwnedAssetBytes: ReadOwnedAssetBytes;
  /** Resolve an asset's `(ownerId, hash, mime)` from its row id alone — un-principal, pure row lookup. */
  readonly assetCasRefById: AssetCasRefByIdOp;
  /** Every image asset id; `ownerId` scopes to one owner, omitted/null = all owners. Un-principal sweep. */
  readonly listImageAssetIds: ListImageAssetIds;
  /** Gallery v1: the caller's own assets, newest-first, keyset-paged; optional `kinds` filter. */
  readonly listOwned: (params: ListOwnedParams) => Promise<AssetListItem[]>;
  /** Record that an owned asset is used as a background, and return the identity its library entry carries. Throws
   *  AssetNotFoundError for a missing or foreign id, and AssetContentRejectedError for bytes no background renders. */
  readonly adoptAsBackground: (params: AdoptAsBackgroundParams) => Promise<AssetBlobRef>;
  /** Resolve `(assetId, hash)` pairs the owner owns among `assetIds` — inline-image render + attach boundary. */
  readonly resolveOwnedAssetRefs: (ownerId: UserId, assetIds: readonly AssetId[]) => Promise<readonly AssetBlobRef[]>;
  /** The owner's asset id for each content hash it holds — how a restore re-links a carried reference. */
  readonly ownedAssetIdsByHash: (ownerId: UserId, hashes: readonly string[]) => Promise<ReadonlyMap<string, AssetId>>;

  /** Chat-scoped sibling of {@link resolveOwnedAssetRefs}: pairs a caller may render in `chatId`, gated via
   *  {@link AssetsContext.loadChatAssetRefs}. */
  readonly resolveChatAssetRefs: (callerId: UserId, chatId: ChatId, assetIds: readonly AssetId[]) => Promise<readonly AssetBlobRef[]>;

  // ── Maintenance / DR — CLI/workload-driven, not user-facing. ──

  /** Store a staged card PNG under its owner for the gallery's avatar backfill, which proved the bytes first. */
  readonly storeStagedCard: StoreStagedCard;
  /** Mark-sweep GC over the whole per-user CAS against the live reference set, with a grace window on mtime. */
  readonly collectGarbage: (options: GcOptions) => Promise<GcResult>;
  /** Targeted reap of a known id set with no grace — caller must have already deleted these assets' references. */
  readonly reapIfOrphan: (assetIds: readonly AssetId[]) => Promise<void>;
  /** Read-only integrity report: dangling rows, corrupt blobs, orphan blobs. Mutates nothing. */
  readonly fsck: (options: FsckOptions) => Promise<FsckResult>;
  /** Disaster recovery: re-derive index rows for orphan blobs by walking + hashing the per-user tree. */
  readonly rebuildFromTree: (options: RebuildOptions) => Promise<RebuildResult>;
}

/** What the domain's `WorkloadContribution` factory needs from the composition root: the CAS maintenance verbs. */
export interface AssetsWorkloadDeps {
  readonly assets: Pick<AssetsService, "collectGarbage" | "fsck" | "rebuildFromTree">;
}

export type AssetsAssemblyContext = DbAssemblyInput<AssetsContext>;
