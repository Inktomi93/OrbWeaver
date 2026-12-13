// verb: listOwned — gallery v1 (§1.2). The caller's own assets, newest-first, keyset-paged. Owner-scoped
// off `principal.userId` (§7.1 — never a `users` read); optional `kinds` and gallery-candidate filters. Returns a plain
// `AssetListItem[]` (no page envelope): the client derives the next cursor from the last row's
// `(uploadedAt, assetId)`, and a short page is end-of-list. Each row carries the stored `animated` fact (G2).

import type { AssetListItem } from "@orb/contracts/assets";
import type { ListOwnedParams } from "../contract/params.ts";
import type { AssetsContext, AssetsService } from "../contract/service.ts";
import { listOwnedAssetRows } from "../persistence/queries.ts";

export function createListOwned(ctx: AssetsContext): AssetsService["listOwned"] {
  return async ({ principal, kinds, limit, galleryCandidatesFor, cursor }: ListOwnedParams): Promise<AssetListItem[]> => {
    const ownerId = principal.userId;
    const galleryHeld = galleryCandidatesFor === undefined ? undefined : await ctx.galleryHeldAssetIds({ ownerId, characterId: galleryCandidatesFor });
    return await listOwnedAssetRows(ctx.db, { ownerId, kinds, limit, galleryHeld, cursor });
  };
}
