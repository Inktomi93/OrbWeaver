// The Den's pet: the sprite pack a hatched pet plays, and how large the Den draws it. A Cozy Pixel animal plays its own
// sheet at whole art pixels. A made-your-own sheet plays the user's drawing through the made-your-own pose table once its
// image address is known, and the placeholder sheet until then. A pack whose files are not bundled plays the placeholder
// too, so a pose naming a row the sheet lacks fails on load (`defineSpritePack`). So does a stored creature this build's
// pack no longer holds, after a pack update.

import type { BuddyPet, BuddyPose } from "@orb/contracts/buddy";
import { BUDDY_OWN_SHEET_ATLAS, BUDDY_OWN_SHEET_POSES, BUDDY_PET_PACKS } from "@orb/contracts/buddy";
import type { SpritePack } from "@orb/kit/sprite-atlas";
import { defineSpritePack } from "@orb/kit/sprite-atlas";
import { BUDDY_PLACEHOLDER_SHEET } from "@orb/ui/buddy-sheet";

const DEN_PET_PACK = defineSpritePack<BuddyPose>({ ...BUDDY_PLACEHOLDER_SHEET, poses: BUDDY_OWN_SHEET_POSES });

/** The pack a drawn sheet at `url` plays: the atlas the hatch run packs to, and the made-your-own pose table. */
export function ownSheetPack(url: string): SpritePack<BuddyPose> {
  return defineSpritePack<BuddyPose>({ url, atlas: BUDDY_OWN_SHEET_ATLAS, poses: BUDDY_OWN_SHEET_POSES });
}

/** A pixel animal drawn at whole art pixels, at the zoom that keeps it the habitat's size, with the empty rows its frame
 *  leaves above its head; the placeholder at a size step. */
export type DenPetLook =
  | { readonly kind: "pixel"; readonly pack: SpritePack<BuddyPose>; readonly zoom: 1 | 2; readonly headroom: number }
  | { readonly kind: "placeholder"; readonly pack: SpritePack<BuddyPose> };

// A small animal's frame doubles, so a 32-pixel mouse and a 64-pixel bear stand about as tall in the habitat.
const DOUBLED_FRAME_MAX = 32;

/** `drawn` is the pack of a made-your-own sheet, once its image address is known. */
export function denPetLook(pet: BuddyPet, drawn: SpritePack<BuddyPose> | null = null): DenPetLook {
  if (pet.pack === "own") {
    return { kind: "placeholder", pack: drawn ?? DEN_PET_PACK };
  }
  if (pet.pack !== "cozy-pixel-animals") {
    return { kind: "placeholder", pack: DEN_PET_PACK };
  }
  const creature = BUDDY_PET_PACKS[pet.pack].creatures[pet.creature];
  if (creature === undefined) {
    return { kind: "placeholder", pack: DEN_PET_PACK };
  }
  return { kind: "pixel", pack: creature.sprite, zoom: creature.frame <= DOUBLED_FRAME_MAX ? 2 : 1, headroom: creature.headroom };
}

/** How far the mood emote drops onto the pet's frame so it stands on the head, in whole art pixels of the scene: the
 *  frame's empty rows at the pet's zoom. A placeholder's sheet records none, so its emote stays above the frame. */
export function denEmoteDrop(look: DenPetLook): number {
  return look.kind === "pixel" ? look.headroom * look.zoom : 0;
}
