// The owned background guard takes the asset the caller's own-asset read resolved, so a write cannot pair a loose
// owner id with an asset that read never checked.
import type { ChatMetadata } from "@orb/contracts/chat";
import type { AssetId, UserId } from "@orb/kit/ids";
import type { ChatOwnerReads } from "#server/domain/chat/contract/owner-reads.ts";
import { ownedBackgroundAvailable } from "#server/domain/chat/persistence/background-write.ts";

declare const assetExists: ChatOwnerReads["assetExistsSql"];
declare const ownerId: UserId;
declare const assetId: AssetId;
declare const metadata: ChatMetadata;

// @ts-expect-error -- a loose owner id and the metadata's asset are not an owner-resolved asset.
void ownedBackgroundAvailable(assetExists, ownerId, metadata);
// @ts-expect-error -- spelling the pair by hand does not mint the witness.
void ownedBackgroundAvailable(assetExists, { ownerId, assetId });
