import { defineSpritePack } from "@orb/kit/sprite-atlas";
import { BUDDY_PLACEHOLDER_SHEET } from "@orb/ui/buddy-sheet";

/** The sprite story's poses, each played from the placeholder sheet's row of the same name. */
export const SPRITE_STORY_PACK = defineSpritePack({
  ...BUDDY_PLACEHOLDER_SHEET,
  poses: { running: "running", failed: "failed" },
});
export type SpriteStoryPose = keyof typeof SPRITE_STORY_PACK.rows;
