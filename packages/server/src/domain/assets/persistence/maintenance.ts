// domain/assets/persistence/maintenance — the DB reads the maintenance verbs need beyond the core `queries.ts`
// surface: per-owner index-row enumeration (GC/fsck/rebuild walk one owner's CAS against these) and the distinct
// owner list (fsck's dangling-row pass drives off the DB, not the tree — an owner whose blobs all vanished has no
// CAS dir but still has rows). NO `cas.putBytes` / `db.insert(assets)` here: those stay the single coherence writer
// in `queries.ts`.

import type { Db } from "@orb/db";
import { assets } from "@orb/db";
import type { AssetId, UserId } from "@orb/kit/ids";
import { eq } from "drizzle-orm";

// File-local read shape (not exported — types-in-contract): one index row's `(id, hash)`, the pair a per-owner
// CAS sweep needs to answer "does this blob have a row, and which asset is it?".
interface AssetRowRef {
  readonly id: AssetId;
  readonly hash: string;
}

/** Every `(id, hash)` index row for ONE owner (the sweep partition — GC/fsck/rebuild each walk this owner's
 *  blobs against it). Owner-scoped in the WHERE. */
export async function loadOwnerAssetRows(db: Db, ownerId: UserId): Promise<AssetRowRef[]> {
  return await db.select({ id: assets.id, hash: assets.hash }).from(assets).where(eq(assets.ownerId, ownerId));
}

/** The distinct owners that have at least one index row. `fsck`'s dangling/corrupt pass iterates THESE (an
 *  owner whose blob dir is entirely gone has no CAS-tree presence but still owns rows that must be checked). */
export async function listAssetOwners(db: Db): Promise<UserId[]> {
  const rows = await db.selectDistinct({ ownerId: assets.ownerId }).from(assets);
  return rows.map((r) => r.ownerId);
}
