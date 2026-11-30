// A drawn pet's sheet as the pack the Den plays it with. The pet names its sheet by asset id, so the hash the image is
// served under comes from the caller's own asset refs. `null` while that read settles, so the Den shows the placeholder
// meanwhile and never an empty frame.

import { blobUrl } from "@orb/contracts/assets";
import type { BuddyPet, BuddyPose } from "@orb/contracts/buddy";
import type { AssetId } from "@orb/kit/ids";
import type { SpritePack } from "@orb/kit/sprite-atlas";
import { useQuery } from "@tanstack/react-query";
import { useTRPC } from "#data";
import { ownSheetPack } from "../lib/den-pet.ts";

/** The asset a pet's drawn sheet is, or `null` for a pet from a bundled pack. */
export function ownSheetAssetId(pet: BuddyPet): AssetId | null {
  return pet.pack === "own" ? pet.sheetAssetId : null;
}

export function useOwnSheetPack(assetId: AssetId | null): SpritePack<BuddyPose> | null {
  const trpc = useTRPC();
  const refs = useQuery({ ...trpc.assets.resolveBlobRefs.queryOptions({ assetIds: assetId === null ? [] : [assetId] }), enabled: assetId !== null });
  const ref = refs.data?.find((candidate) => candidate.assetId === assetId);
  return ref === undefined ? null : ownSheetPack(blobUrl(ref.hash));
}
