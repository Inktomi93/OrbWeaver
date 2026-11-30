// The care the pet acts out in the Den's band: after a treat or play, started from the Familiar tab, it plays that
// care's poses (`DEN_CARE_POSES`) one step at a time, then returns to its own pose; the food last served this visit stands
// in the room's food slot. The band runs the steps, since it is where the pet is drawn.

import type { BuddyFood, BuddyPose } from "@orb/contracts/buddy";
import { useEffect } from "react";
import { stepDenCare, useDenCareMotion, useDenServedFood } from "#state";
import { DEN_CARE_POSES, DEN_POSE_STEP_MS } from "../lib/den-model.ts";

/** The pose a care action has the pet play now, or `null` once it is done; and the food last served this visit. */
export interface DenCare {
  readonly pose: BuddyPose | null;
  readonly food: BuddyFood | null;
}

export function useDenCare(): DenCare {
  const motion = useDenCareMotion();
  const food = useDenServedFood();
  useEffect(() => {
    if (motion === null) {
      return;
    }
    const timer = setTimeout(() => stepDenCare(DEN_CARE_POSES[motion.kind].length), DEN_POSE_STEP_MS);
    return (): void => clearTimeout(timer);
  }, [motion]);
  return { pose: motion === null ? null : (DEN_CARE_POSES[motion.kind][motion.step] ?? null), food };
}
