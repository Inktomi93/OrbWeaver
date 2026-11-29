// The Den's pet: the poses it shows and the placeholder sheet's row for each. The names and rows follow the buddy's
// mood design (`BUDDY_POSES` and `BUDDY_OWN_SHEET_POSES` in the buddy contract, piece 14), which is not on this base yet;
// when it lands, those two tables replace these and the companion view's animation replaces the build-state mapping.

import { defineSpritePack } from "@orb/kit/sprite-atlas";
import { BUDDY_PLACEHOLDER_SHEET } from "@orb/ui/buddy-sheet";

export const DEN_POSES = ["idle", "working", "thinking", "cheering", "proud", "hurt", "sulking"] as const;
export type DenPose = (typeof DEN_POSES)[number];

/** The placeholder sheet played through the pose table; a pose naming a row the sheet lacks fails on load. */
export const DEN_PET_PACK = defineSpritePack<DenPose>({
  ...BUDDY_PLACEHOLDER_SHEET,
  poses: {
    idle: "idle",
    working: "running",
    thinking: "waiting",
    cheering: "jumping",
    proud: "waving",
    hurt: "failed",
    sulking: "review",
  },
});
