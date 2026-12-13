// The gallery's db access: `gallery_items` is its own table, and every read reaches the owner through the asset join
// (`assets.ownerId`, a read-only join over the store's rows), so a foreign item and a missing one look the same.

import type { GalleryCursor, GalleryItemView, GallerySort } from "@orb/contracts/assets";
import type { Db } from "@orb/db";
import { assets, galleryItems, imageryGenerations } from "@orb/db";
import { chunkBoundValues } from "@orb/db/query";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { AssetId, CharacterId, ChatId, GalleryItemId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, asc, desc, eq, exists, gt, inArray, isNull, lt, or } from "drizzle-orm";

const LIMIT_ONE = 1;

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

/** The owner's asset id holding these bytes, or undefined: a restore re-links a carried picture by its hash first. */
export async function ownedAssetIdForHash(db: Db, ownerId: UserId, hash: string): Promise<AssetId | undefined> {
  const rows = await db
    .select({ id: assets.id })
    .from(assets)
    .where(and(eq(assets.ownerId, ownerId), eq(assets.hash, hash)))
    .limit(LIMIT_ONE);
  return rows[0]?.id;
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
    throw new DomainInternalFaultError("gallery.addToGallery: row missing after upsert conflict");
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

/** The owner's assets one character's gallery holds. */
export async function galleryHeldAssetIds(db: Db, input: { readonly ownerId: UserId; readonly characterId: CharacterId }): Promise<AssetId[]> {
  const rows = await db
    .selectDistinct({ assetId: galleryItems.assetId })
    .from(galleryItems)
    .innerJoin(assets, eq(assets.id, galleryItems.assetId))
    .where(and(eq(assets.ownerId, input.ownerId), eq(galleryItems.subjectCharacterId, input.characterId)));
  return rows.map((row) => row.assetId);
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
