import type { ChatMetadata } from "@orb/contracts/chat";
import type { AssetId, ChatId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { ChatOwnerReads, OwnedAsset } from "../contract/owner-reads.ts";

type AssetExistsSql = ChatOwnerReads["assetExistsSql"];

function backgroundAssetId(metadata: ChatMetadata | null): AssetId | undefined {
  const source = metadata?.background;
  return source?.kind === "asset" && source.assetId !== "" ? source.assetId : undefined;
}

/** Keeps a carried JSON asset reference and the asset row in one SQLite write-serialization decision. */
export function guardedChatId(assetExists: AssetExistsSql, chatId: ChatId, metadata: ChatMetadata | null): ChatId | ReturnType<typeof sql<ChatId>> {
  const assetId = backgroundAssetId(metadata);
  if (assetId === undefined) {
    return chatId;
  }
  return sql<ChatId>`(SELECT ${chatId} WHERE ${carriedBackgroundAvailable(assetExists, metadata)})`;
}

/** Existing room metadata may carry a background across owners, but never across deletion of its asset. */
// the authorized source room or import operation supplied this carried asset id, and carried room backgrounds intentionally remain valid across owners. This ends if carried backgrounds become owner-only or move to a normalized FK-backed relation.
export function carriedBackgroundAvailable(assetExists: AssetExistsSql, metadata: ChatMetadata | null): SQL {
  const assetId = backgroundAssetId(metadata);
  if (assetId === undefined) {
    return sql`1`;
  }
  return assetExists(assetId);
}

/** Direct room customization keeps the caller-owned asset gate inside the write: the asset the owner's own-asset read
 *  admitted still exists and is still theirs. No asset (a non-asset background) needs no gate. */
export function ownedBackgroundAvailable(assetExists: AssetExistsSql, owned: OwnedAsset | null): SQL {
  return owned === null ? sql`1` : assetExists(owned.assetId, owned.ownerId);
}

export function carriesAssetBackground(metadata: ChatMetadata | null): boolean {
  return backgroundAssetId(metadata) !== undefined;
}
