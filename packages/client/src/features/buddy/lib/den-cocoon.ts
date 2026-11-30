// The familiar's cocoon as a playable pack: sealed and breathing before the hatch, a wiggle when nudged, and the hatch
// itself, which ends on the empty husk.

import type { SpritePack } from "@orb/kit/sprite-atlas";
import { defineSpritePack } from "@orb/kit/sprite-atlas";
import { COCOON_SHEET } from "@orb/ui/cocoon-sheet";

export const COCOON_POSES = ["idle", "wiggle", "hatch"] as const;
export type CocoonPose = (typeof COCOON_POSES)[number];

export const COCOON_PACK: SpritePack<CocoonPose> = defineSpritePack<CocoonPose>({
  ...COCOON_SHEET,
  poses: { idle: "idle", wiggle: "wiggle", hatch: "hatch" },
});
