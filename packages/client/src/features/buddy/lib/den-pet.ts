// The Den's pet: the sprite pack a hatched pet plays, and how large the Den draws it. A Cozy Pixel animal plays its own
// sheet at whole art pixels. A pack whose files are not bundled, and a made-your-own sheet (whose image the pane cannot
// address yet), play the placeholder sheet through the made-your-own pose table, so a pose naming a row the sheet lacks
// fails on load (`defineSpritePack`). So does a stored creature this build's pack no longer holds, after a pack update.

import type { BuddyPet, BuddyPose } from "@orb/contracts/buddy";
import { BUDDY_OWN_SHEET_POSES, BUDDY_PET_PACKS } from "@orb/contracts/buddy";
import type { SpritePack } from "@orb/kit/sprite-atlas";
import { defineSpritePack } from "@orb/kit/sprite-atlas";
import { BUDDY_PLACEHOLDER_SHEET } from "@orb/ui/buddy-sheet";

const DEN_PET_PACK = defineSpritePack<BuddyPose>({ ...BUDDY_PLACEHOLDER_SHEET, poses: BUDDY_OWN_SHEET_POSES });

/** A pixel animal drawn at whole art pixels, at the zoom that keeps it the habitat's size; the placeholder at a size step. */
export type DenPetLook =
  | { readonly kind: "pixel"; readonly pack: SpritePack<BuddyPose>; readonly zoom: 1 | 2 }
  | { readonly kind: "placeholder"; readonly pack: SpritePack<BuddyPose> };

// A small animal's frame doubles, so a 32-pixel mouse and a 64-pixel bear stand about as tall in the habitat.
const DOUBLED_FRAME_MAX = 32;

export function denPetLook(pet: BuddyPet): DenPetLook {
  if (pet.pack !== "cozy-pixel-animals") {
    return { kind: "placeholder", pack: DEN_PET_PACK };
  }
  const creature = BUDDY_PET_PACKS[pet.pack].creatures[pet.creature];
  if (creature === undefined) {
    return { kind: "placeholder", pack: DEN_PET_PACK };
  }
  return { kind: "pixel", pack: creature.sprite, zoom: creature.frame <= DOUBLED_FRAME_MAX ? 2 : 1 };
}
