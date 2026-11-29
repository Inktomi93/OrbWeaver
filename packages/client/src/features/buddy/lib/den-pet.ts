// The Den's pet: the placeholder sheet played through the buddy contract's pose table. The sheet follows the
// made-your-own `codex-pet-v1` rows, so a pose naming a row the sheet lacks fails on load (`defineSpritePack`).

import type { BuddyPose } from "@orb/contracts/buddy";
import { BUDDY_OWN_SHEET_POSES } from "@orb/contracts/buddy";
import { defineSpritePack } from "@orb/kit/sprite-atlas";
import { BUDDY_PLACEHOLDER_SHEET } from "@orb/ui/buddy-sheet";

export const DEN_PET_PACK = defineSpritePack<BuddyPose>({ ...BUDDY_PLACEHOLDER_SHEET, poses: BUDDY_OWN_SHEET_POSES });
