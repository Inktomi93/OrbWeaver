// domain/assets/persistence/queries — all db access for the slice. `storeBlob` is the ONE site that calls
// both `cas.putBytes` and `db.insert(assets)` (the blob↔row pair has exactly one writer). Every user-facing
// read is owner-scoped in the WHERE, never a post-filter; `metadataForOwnerAndHash` is the sole exception,
// trusted only because the verb already resolved the owner via `loadCoParticipantOwner`.

import type {
  AssetBlobRef,
  AssetCasRef,
  AssetKind,
  AssetListItem,
  GalleryCursor,
  GalleryItemView,
  GallerySort,
  OwnedAssetCursor,
  StoredAsset,
} from "@orb/contracts/assets";
import { EMBEDDABLE_ASSET_KINDS } from "@orb/contracts/assets";
import type { Db } from "@orb/db";
import { assetKinds, assets, galleryItems, imageryGenerations } from "@orb/db";
import { assetUsedAs, chunkBoundValues, loadAssetKinds } from "@orb/db/query";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { AssetId, CharacterId, ChatId, GalleryItemId, UserId } from "@orb/kit/ids";
import { sniffImageBytes } from "@orb/kit/image-sniff";
import type { SQL } from "drizzle-orm";
import { and, asc, desc, eq, exists, gt, inArray, isNull, like, lt, notExists, or } from "drizzle-orm";
import type { Cas } from "#infra/storage";
import { assertKindAdmits, assertMagicMatches } from "../substrate/mime.ts";

const LIMIT_ONE = 1;
/** Any `image/*` mime — the gallery takes images only. */
const IMAGE_MIME_PATTERN = "image/%";

interface StoreBlobInput {
  readonly ownerId: UserId;
  readonly bytes: Uint8Array;
  readonly kind: AssetKind;
  readonly mime: string;
  readonly candidateId: AssetId;
  readonly now: number;
  readonly enforceMagic: boolean;
}

/** The store's answer with the use verdict beside the row verdict: `kindAdded` is true when this call recorded a kind
 *  the asset did not hold, which is always so for a new row. */
export interface StoredBlob extends StoredAsset {
  readonly kindAdded: boolean;
}

interface AssetMetadataRow {
  readonly mime: string;
}

/** An asset's `(ownerId, hash, mime)` by id alone — no owner scope, un-principal. Not a user-facing surface. */
// the D20 un-principal CAS resolver — it exists to RESOLVE the owner (it projects `ownerId` for `purgeAsset`'s per-owner blob path), so scoping it on an owner it does not yet know is circular. Consumers are the reap/GC/indexer ports; the owner-gated byte-read has its own resolver (`ownedAssetCasRef`, directly below). Ends if a user-facing door ever calls this.
export async function loadAssetCasRefById(db: Db, assetId: AssetId): Promise<AssetCasRef | undefined> {
  const rows = await db.select({ ownerId: assets.ownerId, hash: assets.hash, mime: assets.mime }).from(assets).where(eq(assets.id, assetId)).limit(LIMIT_ONE);
  const row = rows[0];
  return row === undefined ? undefined : { ...row, kinds: (await loadAssetKinds(db, [assetId])).get(assetId) ?? [] };
}

/** An owned asset's `(hash, mime)` by id, owner-scoped in the WHERE — undefined when the id is missing OR
 *  not this owner's (the two collapse, no foreign-existence leak). The owner-gated byte-read's row resolver
 *  (EC-B), distinct from `loadAssetCasRefById` (the un-principal, by-id-alone indexer resolver). */
export async function ownedAssetCasRef(db: Db, ownerId: UserId, assetId: AssetId): Promise<OwnedAssetRow | undefined> {
  const rows = await db
    .select({ hash: assets.hash, mime: assets.mime })
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.ownerId, ownerId)))
    .limit(LIMIT_ONE);
  return rows[0];
}

/** The `(assetId, hash, mime)` triples owned by `ownerId` among `assetIds` — foreign/gone ids are simply
 *  absent. `mime` rides for the render-side element pick (`video/*` renders a `<video>`). */
export async function selectOwnedAssetRefs(db: Db, ownerId: UserId, assetIds: readonly AssetId[]): Promise<AssetBlobRef[]> {
  if (assetIds.length === 0) {
    return [];
  }
  const rows = await db
    .select({ assetId: assets.id, hash: assets.hash, mime: assets.mime, width: assets.width, height: assets.height })
    .from(assets)
    .where(and(eq(assets.ownerId, ownerId), inArray(assets.id, [...assetIds])));
  return rows;
}

/** The owner's asset id for each of `hashes` it holds; a hash it does not hold is absent. Owner-scoped. */
export async function selectOwnedAssetIdsByHash(db: Db, ownerId: UserId, hashes: readonly string[]): Promise<Map<string, AssetId>> {
  if (hashes.length === 0) {
    return new Map();
  }
  // query-local accumulator over the chunks of one upload's hashes. Ends if it outlives the call.
  const held = new Map<string, AssetId>();
  // One upload can carry more hashes than one statement binds; the owner is the statement's other bind.
  for (const chunk of chunkBoundValues([...new Set(hashes)], 1)) {
    const rows = await db
      .select({ id: assets.id, hash: assets.hash })
      .from(assets)
      .where(and(eq(assets.ownerId, ownerId), inArray(assets.hash, chunk)));
    for (const row of rows) {
      held.set(row.hash, row.id);
    }
  }
  return held;
}

/** Every image asset id, all owners when `ownerId` omitted — a trusted system sweep, not user-facing. */
export async function listImageAssetIdRows(db: Db, ownerId?: UserId | null): Promise<AssetId[]> {
  const scope = and(
    like(assets.mime, IMAGE_MIME_PATTERN),
    assetUsedAs(db, EMBEDDABLE_ASSET_KINDS),
    ownerId === undefined || ownerId === null ? undefined : eq(assets.ownerId, ownerId),
  );
  const rows = await db.select({ id: assets.id }).from(assets).where(scope);
  return rows.map((r) => r.id);
}

/** The id of the caller's asset with this hash, or undefined when they have none. Owner-scoped. */
export async function assetIdForHash(db: Db, ownerId: UserId, hash: string): Promise<AssetId | undefined> {
  const rows = await db
    .select({ id: assets.id })
    .from(assets)
    .where(and(eq(assets.ownerId, ownerId), eq(assets.hash, hash)))
    .limit(LIMIT_ONE);
  return rows[0]?.id;
}

/** The `{mime}` of the caller's asset with this hash, or undefined (404) when not found / not theirs. */
export async function metadataForOwnedHash(db: Db, ownerId: UserId, hash: string): Promise<AssetMetadataRow | undefined> {
  const rows = await db
    .select({ mime: assets.mime })
    .from(assets)
    .where(and(eq(assets.ownerId, ownerId), eq(assets.hash, hash)))
    .limit(LIMIT_ONE);
  return rows[0];
}

/** The `{mime}` of a specific owner's asset with this hash — the roster-avatar path; the verb
 *  resolves the avatar owner via `loadCoParticipantOwner` before calling this. */
export async function metadataForOwnerAndHash(db: Db, ownerId: UserId, hash: string): Promise<AssetMetadataRow | undefined> {
  const rows = await db
    .select({ mime: assets.mime })
    .from(assets)
    .where(and(eq(assets.ownerId, ownerId), eq(assets.hash, hash)))
    .limit(LIMIT_ONE);
  return rows[0];
}

/** Record `kinds` as uses of an asset; a kind it already holds is left as it is. Returns how many were new. */
export async function addAssetKinds(db: Db, assetId: AssetId, kinds: readonly AssetKind[]): Promise<number> {
  if (kinds.length === 0) {
    return 0;
  }
  const added = await db
    .insert(assetKinds)
    .values([...new Set(kinds)].map((kind) => ({ assetId, kind })))
    .onConflictDoNothing()
    .returning({ kind: assetKinds.kind });
  return added.length;
}

/** The CAS+row coherence primitive: put bytes to the owner's CAS, then upsert the index row by
 *  `(ownerId, hash)` and record the kind as a use. The one writer of the blob↔row pair. `enforceMagic` verifies claimed mime against
 *  the byte signature; a dedup conflict falls through to `assetIdForHash`. The returned `created` is the
 *  ROW verdict (see the comment at the return) — NOT the CAS write's. */
export async function storeBlob(db: Db, cas: Cas, input: StoreBlobInput): Promise<StoredBlob> {
  assertKindAdmits(input.bytes, input.kind);
  if (input.enforceMagic) {
    // The byte-signature belt now covers documents (pdf/zip/text) alongside images — dispatch on the claimed
    // mime family. Throws on any mismatch before the CAS write.
    assertMagicMatches(input.bytes, input.mime);
  }

  const put = await cas.putBytes(input.ownerId, input.bytes, input.now);
  // ONE header sniff for every stored byte-fact. `sniffImageBytes` is null for a non-image (a zip, a pdf)
  // and its `animated` IS `isAnimated`'s own return value, so this stores exactly what the old call did.
  const sniffed = sniffImageBytes(input.bytes);
  const inserted = await db
    .insert(assets)
    .values({
      id: input.candidateId,
      ownerId: input.ownerId,
      mime: input.mime,
      size: put.size,
      hash: put.hash,
      // Computed once here so the grid + variant pipeline never re-sniff.
      animated: sniffed?.animated ?? false,
      // Header-parsed dimensions so the render side reserves the true box before the bytes arrive.
      // NULL for a non-image or an unparseable/truncated header — the renderer's `auto 16 / 9` fallback.
      width: sniffed?.width ?? null,
      height: sniffed?.height ?? null,
      uploadedAt: input.now,
    })
    .onConflictDoNothing({ target: [assets.ownerId, assets.hash] })
    .returning({ id: assets.id });

  const assetId = inserted[0]?.id ?? (await assetIdForHash(db, input.ownerId, put.hash));
  if (assetId === undefined) {
    throw new DomainInternalFaultError(`assets.store: row missing after upsert (${put.hash})`);
  }
  // The use is its own row: the same bytes stored again under another kind add that kind and nothing else.
  const kindAdded = (await addAssetKinds(db, assetId, [input.kind])) > 0;
  // `created` reports the ROW, never `put.created`: the index row is what the rest of the system reacts to
  // (`store` emits `asset.created` off this flag, and the indexer embeds off that event). The two disagree
  // exactly when a crash left a blob without its row — the CAS write then dedups (`put.created === false`)
  // while THIS call inserts the missing row, and reporting the CAS verdict would silently skip the emit for
  // a recovered asset. The reverse (row present, blob freshly written) is the repair path and is likewise a
  // non-creation. Emission must be total: a recovered row IS a creation.
  return { assetId, hash: put.hash, created: inserted[0] !== undefined, kindAdded };
}

interface ListOwnedInput {
  readonly ownerId: UserId;
  readonly kinds: readonly AssetKind[] | undefined;
  readonly limit: number;
  readonly galleryCandidatesFor: CharacterId | undefined;
  readonly cursor: OwnedAssetCursor | undefined;
}

/** Gallery v1: the caller's own assets, newest-first, keyset-paged (no offset, avoids skips/dupes). The
 *  gallery-candidate filter runs in the WHERE, before the limit, so a page is never short for a filtered row. */
export async function listOwnedAssetRows(db: Db, input: ListOwnedInput): Promise<AssetListItem[]> {
  const { cursor, galleryCandidatesFor } = input;
  const keyset =
    cursor === undefined
      ? undefined
      : or(lt(assets.uploadedAt, cursor.uploadedAt), and(eq(assets.uploadedAt, cursor.uploadedAt), lt(assets.id, cursor.assetId)));
  const galleryCandidate =
    galleryCandidatesFor === undefined
      ? undefined
      : and(
          like(assets.mime, IMAGE_MIME_PATTERN),
          notExists(
            db
              .select({ id: galleryItems.id })
              .from(galleryItems)
              .where(and(eq(galleryItems.assetId, assets.id), eq(galleryItems.subjectCharacterId, galleryCandidatesFor))),
          ),
        );
  const rows = await db
    .select({
      assetId: assets.id,
      hash: assets.hash,
      mime: assets.mime,
      uploadedAt: assets.uploadedAt,
      animated: assets.animated,
    })
    .from(assets)
    .where(and(eq(assets.ownerId, input.ownerId), input.kinds !== undefined ? assetUsedAs(db, input.kinds) : undefined, galleryCandidate, keyset))
    .orderBy(desc(assets.uploadedAt), desc(assets.id))
    .limit(input.limit);
  const kinds = await loadAssetKinds(
    db,
    rows.map((row) => row.assetId),
  );
  return rows.map((row) => ({ ...row, kinds: kinds.get(row.assetId) ?? [] }));
}

interface OwnedAssetRow {
  readonly hash: string;
  readonly mime: string;
}

/** The `{hash,mime}` of the caller's asset by id, or undefined when not found / not theirs. */
export async function ownedAssetForGallery(db: Db, ownerId: UserId, assetId: AssetId): Promise<OwnedAssetRow | undefined> {
  const rows = await db
    .select({ hash: assets.hash, mime: assets.mime })
    .from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.ownerId, ownerId)))
    .limit(LIMIT_ONE);
  return rows[0];
}

interface InsertGalleryItemInput {
  readonly id: GalleryItemId;
  readonly assetId: AssetId;
  readonly subjectCharacterId: CharacterId | undefined;
  readonly now: number;
}

/** Insert a gallery item, upsert-guarded; idempotent on conflict — for BOTH subject shapes.
 *
 *  TWO conflict targets because SQLite treats NULLs as DISTINCT: the composite unique index guards the
 *  character-scoped add, and it structurally cannot fire when `subjectCharacterId IS NULL` — which is the
 *  ordinary "add to gallery, not tied to a character" case, so every repeat un-charactered add inserted a
 *  duplicate while the verb's docstring promised idempotence. The un-charactered branch targets the PARTIAL
 *  unique index (`gallery_items_asset_unsubjected_unique`) instead, and expresses it as a DO UPDATE that
 *  re-sets `assetId` to the value it already holds: the row is unchanged, and (SQLite RETURNING is
 *  POST-update) the RETURNING hands back the EXISTING row's id in the same statement. */
export async function insertGalleryItem(db: Db, input: InsertGalleryItemInput): Promise<GalleryItemId> {
  const values = {
    id: input.id,
    assetId: input.assetId,
    subjectCharacterId: input.subjectCharacterId ?? null,
    createdAt: input.now,
  };
  const inserted =
    input.subjectCharacterId === undefined
      ? await db
          .insert(galleryItems)
          .values(values)
          .onConflictDoUpdate({
            target: galleryItems.assetId,
            targetWhere: isNull(galleryItems.subjectCharacterId),
            set: { assetId: input.assetId },
          })
          .returning({ id: galleryItems.id })
      : await db
          .insert(galleryItems)
          .values(values)
          .onConflictDoNothing({ target: [galleryItems.assetId, galleryItems.subjectCharacterId] })
          .returning({ id: galleryItems.id });
  if (inserted[0] !== undefined) {
    return inserted[0].id;
  }
  const existing = await db
    .select({ id: galleryItems.id })
    .from(galleryItems)
    .where(
      and(
        eq(galleryItems.assetId, input.assetId),
        input.subjectCharacterId !== undefined ? eq(galleryItems.subjectCharacterId, input.subjectCharacterId) : isNull(galleryItems.subjectCharacterId),
      ),
    )
    .limit(LIMIT_ONE);
  const existingId = existing[0]?.id;
  if (existingId === undefined) {
    throw new DomainInternalFaultError("assets.addToGallery: row missing after upsert conflict");
  }
  return existingId;
}

/** The full `GalleryItemView` for one of the owner's items, or undefined when gone or foreign. */
export async function galleryItemViewById(db: Db, ownerId: UserId, galleryItemId: GalleryItemId): Promise<GalleryItemView | undefined> {
  const rows = await db
    .select({
      galleryItemId: galleryItems.id,
      hash: assets.hash,
      animated: assets.animated,
      createdAt: galleryItems.createdAt,
    })
    .from(galleryItems)
    .innerJoin(assets, and(eq(galleryItems.assetId, assets.id), eq(assets.ownerId, ownerId)))
    .where(eq(galleryItems.id, galleryItemId))
    .limit(LIMIT_ONE);
  return rows[0];
}

/** Does the owner hold this gallery item? Ownership resolves through the asset join (no stamped owner column),
 *  so a foreign item and a missing one both answer false. */
export async function ownsGalleryItem(db: Db, ownerId: UserId, galleryItemId: GalleryItemId): Promise<boolean> {
  const rows = await db
    .select({ id: galleryItems.id })
    .from(galleryItems)
    .innerJoin(assets, and(eq(galleryItems.assetId, assets.id), eq(assets.ownerId, ownerId)))
    .where(eq(galleryItems.id, galleryItemId))
    .limit(LIMIT_ONE);
  return rows.length > 0;
}

/** Delete a gallery item by id. The caller has already gated ownership via {@link ownsGalleryItem}. */
export async function deleteGalleryItemRow(db: Db, galleryItemId: GalleryItemId): Promise<void> {
  await db.delete(galleryItems).where(eq(galleryItems.id, galleryItemId));
}

interface ListGalleryInput {
  readonly ownerId: UserId;
  readonly subjectCharacterId: CharacterId | undefined;
  readonly chatId: ChatId | undefined;
  readonly limit: number;
  readonly sort: GallerySort;
  readonly cursor: GalleryCursor | undefined;
}

/** One date order over the `(createdAt, id)` keyset: the page order, and the rows strictly past a cursor in
 *  that order. `id` breaks a `createdAt` tie, so a page boundary inside a tie neither skips nor repeats. */
interface GalleryOrder {
  readonly orderBy: readonly [SQL, SQL];
  readonly after: (cursor: GalleryCursor) => SQL | undefined;
}

const GALLERY_ORDERS: Record<GallerySort, GalleryOrder> = {
  newest: {
    orderBy: [desc(galleryItems.createdAt), desc(galleryItems.id)],
    after: (c) => or(lt(galleryItems.createdAt, c.createdAt), and(eq(galleryItems.createdAt, c.createdAt), lt(galleryItems.id, c.galleryItemId))),
  },
  oldest: {
    orderBy: [asc(galleryItems.createdAt), asc(galleryItems.id)],
    after: (c) => or(gt(galleryItems.createdAt, c.createdAt), and(eq(galleryItems.createdAt, c.createdAt), gt(galleryItems.id, c.galleryItemId))),
  },
};

interface GalleryExportRow {
  readonly assetId: AssetId;
  readonly assetHash: string;
  readonly subjectCharacterId: CharacterId | null;
  readonly createdAt: number;
}

/** Every curation row the owner holds, for a portability export. Ordered `(createdAt, id)` for deterministic bytes. */
export async function listGalleryItemsForExport(db: Db, ownerId: UserId): Promise<GalleryExportRow[]> {
  const rows = await db
    .select({
      assetId: galleryItems.assetId,
      assetHash: assets.hash,
      subjectCharacterId: galleryItems.subjectCharacterId,
      createdAt: galleryItems.createdAt,
    })
    .from(galleryItems)
    .innerJoin(assets, eq(galleryItems.assetId, assets.id))
    .where(eq(assets.ownerId, ownerId))
    .orderBy(asc(galleryItems.createdAt), asc(galleryItems.id));
  return rows;
}

interface ImportGalleryItemInput {
  readonly id: GalleryItemId;
  readonly assetId: AssetId;
  readonly subjectCharacterId: CharacterId | null;
  readonly createdAt: number;
}

/** Restore one curation row, idempotently, keyed on `(assetId, subjectCharacterId)`. An explicit existence
 *  check (not `onConflictDoNothing`) because SQLite treats NULL subjects as distinct under the unique index. */
export async function importGalleryItem(db: Db, input: ImportGalleryItemInput): Promise<{ readonly created: boolean }> {
  const existing = await db
    .select({ id: galleryItems.id })
    .from(galleryItems)
    .where(
      and(
        eq(galleryItems.assetId, input.assetId),
        input.subjectCharacterId !== null ? eq(galleryItems.subjectCharacterId, input.subjectCharacterId) : isNull(galleryItems.subjectCharacterId),
      ),
    )
    .limit(LIMIT_ONE);
  if (existing[0] !== undefined) {
    return { created: false };
  }
  await db.insert(galleryItems).values({
    id: input.id,
    assetId: input.assetId,
    subjectCharacterId: input.subjectCharacterId,
    createdAt: input.createdAt,
  });
  return { created: true };
}

/** The content hashes among `hashes` the owner holds in `characterId`'s gallery: the `(asset, subject)` key the gallery
 *  write dedups by, read through the owned asset. */
export async function heldGalleryHashes(
  db: Db,
  input: { readonly ownerId: UserId; readonly characterId: CharacterId; readonly hashes: readonly string[] },
): Promise<ReadonlySet<string>> {
  if (input.hashes.length === 0) {
    return new Set();
  }
  // query-local accumulator over the chunks of one upload's hashes. Ends if it outlives the call.
  const held = new Set<string>();
  // One upload can carry more hashes than one statement binds; the owner and the character are its other binds.
  for (const chunk of chunkBoundValues([...new Set(input.hashes)], 2)) {
    const rows = await db
      .select({ hash: assets.hash })
      .from(galleryItems)
      .innerJoin(assets, eq(assets.id, galleryItems.assetId))
      .where(and(eq(assets.ownerId, input.ownerId), eq(galleryItems.subjectCharacterId, input.characterId), inArray(assets.hash, chunk)));
    for (const row of rows) {
      held.add(row.hash);
    }
  }
  return held;
}

/** Gallery v2: the caller's gallery via the asset join, in `input.sort`'s date order, keyset-paged by
 *  `(createdAt, id)`. The room filter is an EXISTS over imagery provenance, never a join: one asset can carry
 *  several provenance rows for the same chat, and a join would list its gallery item once per row. */
export async function listGalleryViewRows(db: Db, input: ListGalleryInput): Promise<GalleryItemView[]> {
  const order = GALLERY_ORDERS[input.sort];
  const keyset = input.cursor === undefined ? undefined : order.after(input.cursor);
  const bornInRoom =
    input.chatId === undefined
      ? undefined
      : exists(
          db
            .select({ id: imageryGenerations.id })
            .from(imageryGenerations)
            .where(and(eq(imageryGenerations.assetId, galleryItems.assetId), eq(imageryGenerations.chatId, input.chatId))),
        );
  const rows = await db
    .select({
      galleryItemId: galleryItems.id,
      hash: assets.hash,
      animated: assets.animated,
      createdAt: galleryItems.createdAt,
    })
    .from(galleryItems)
    .innerJoin(assets, eq(galleryItems.assetId, assets.id))
    .where(
      and(
        eq(assets.ownerId, input.ownerId),
        input.subjectCharacterId !== undefined ? eq(galleryItems.subjectCharacterId, input.subjectCharacterId) : undefined,
        bornInRoom,
        keyset,
      ),
    )
    .orderBy(...order.orderBy)
    .limit(input.limit);
  return rows;
}
