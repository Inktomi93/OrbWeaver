// domain/assets/persistence/queries — all db access for the slice. `storeBlob` is the ONE site that calls
// both `cas.putBytes` and `db.insert(assets)` (the blob↔row pair has exactly one writer). Every user-facing
// read is owner-scoped in the WHERE, never a post-filter; `metadataForOwnerAndHash` is the sole exception,
// trusted only because the verb already resolved the owner via `loadCoParticipantOwner`.

import type { AssetBlobRef, AssetCasRef, AssetKind, AssetListItem, OwnedAssetCursor, StoredAsset } from "@orb/contracts/assets";
import { EMBEDDABLE_ASSET_KINDS } from "@orb/contracts/assets";
import type { Db } from "@orb/db";
import { assetKinds, assets, galleryItems } from "@orb/db";
import { assetUsedAs, chunkBoundValues, loadAssetKinds } from "@orb/db/query";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { AssetId, CharacterId, UserId } from "@orb/kit/ids";
import { sniffImageBytes } from "@orb/kit/image-sniff";
import { and, desc, eq, inArray, like, lt, notExists, or } from "drizzle-orm";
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
