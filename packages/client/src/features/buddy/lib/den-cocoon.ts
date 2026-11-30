// The familiar's cocoon as a playable pack: sealed and breathing before the hatch, a wiggle when nudged, and the hatch
// itself, which ends on the empty husk. The husk stays in the Den's web corner for good once the familiar is out.

import type { SpritePack } from "@orb/kit/sprite-atlas";
import { defineSpritePack } from "@orb/kit/sprite-atlas";
import { COCOON_SHEET } from "@orb/ui/cocoon-sheet";

export const COCOON_POSES = ["idle", "wiggle", "hatch"] as const;
export type CocoonPose = (typeof COCOON_POSES)[number];

export const COCOON_PACK: SpritePack<CocoonPose> = defineSpritePack<CocoonPose>({
  ...COCOON_SHEET,
  poses: { idle: "idle", wiggle: "wiggle", hatch: "hatch" },
});

/** Where the cocoon is in its life: sealed before the hatch, hatching once, then the husk for good. */
const DEN_COCOON_STAGES = ["sealed", "hatching", "husk"] as const;
export type DenCocoonStage = (typeof DEN_COCOON_STAGES)[number];

/** The hatch row's last frame: the husk the familiar leaves behind. */
export const COCOON_HUSK_FRAME = COCOON_PACK.rows.hatch.frames - 1;

/** How long one pass of a pose's row plays, in milliseconds. */
export function cocoonPlayMs(pose: CocoonPose): number {
  return COCOON_PACK.rows[pose].durationsMs.reduce((sum, ms) => sum + ms, 0);
}
