// The magic check is off on purpose: a staged card is the import's own PNG, already proven against the hash the import
// recorded, and the card kind is not embeddable, so no `asset.created` is raised.

import type { StoreStagedCard } from "@orb/contracts/assets";
import type { AssetsContext } from "../contract/service.ts";
import { storeBlob } from "../persistence/queries.ts";

const CARD_MIME = "image/png";

export function createStoreStagedCard(ctx: AssetsContext): StoreStagedCard {
  return async (ownerId, bytes) => {
    const stored = await storeBlob(ctx.db, ctx.cas, {
      ownerId,
      bytes,
      kind: "card",
      mime: CARD_MIME,
      candidateId: ctx.newAssetId(),
      now: ctx.now(),
      enforceMagic: false,
    });
    return stored.assetId;
  };
}
