// The care the pet acts out in the Den: after a treat or play it plays that care's poses (`DEN_CARE_POSES`) one step at
// a time, then returns to its own pose; the food last served this visit stands in the room's food slot.

import type { BuddyFood, BuddyPose } from "@orb/contracts/buddy";
import { useEffect, useState } from "react";
import type { DenCareKind } from "../lib/den-model.ts";
import { DEN_CARE_POSES, DEN_POSE_STEP_MS } from "../lib/den-model.ts";

interface CareMotion {
  readonly poses: readonly BuddyPose[];
  readonly step: number;
}

/** The pose a care action has the pet play now, or `null` once it is done; the food last served this visit; and the
 *  call that starts a care action. */
export interface DenCare {
  readonly pose: BuddyPose | null;
  readonly food: BuddyFood | null;
  readonly start: (kind: DenCareKind, food: BuddyFood | null) => void;
}

export function useDenCare(): DenCare {
  const [motion, setMotion] = useState<CareMotion | null>(null);
  const [food, setFood] = useState<BuddyFood | null>(null);
  useEffect(() => {
    if (motion === null) {
      return;
    }
    const timer = setTimeout(() => {
      setMotion(motion.step + 1 < motion.poses.length ? { ...motion, step: motion.step + 1 } : null);
    }, DEN_POSE_STEP_MS);
    return (): void => clearTimeout(timer);
  }, [motion]);
  return {
    pose: motion === null ? null : (motion.poses[motion.step] ?? null),
    food,
    start: (kind, served): void => {
      setMotion({ poses: DEN_CARE_POSES[kind], step: 0 });
      if (served !== null) {
        setFood(served);
      }
    },
  };
}
