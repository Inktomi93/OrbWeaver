// The familiar's idle quirks in the Den: while it rests awake, every `DEN_QUIRK_EVERY_MS` it plays the next quirk its
// bond tier has unlocked (`denQuirksAt`), one pose step at a time, then stands back at its own place. The quirks take
// turns in table order, so a visit sees each of them. Anything else the pet does (sleep, a care action, a build) stops
// the quirk and puts the pet back at once.

import type { BuddyBondTier, BuddyCompanionView, BuddyPose } from "@orb/contracts/buddy";
import { useEffect, useState } from "react";
import type { BuildState, DenQuirkStep } from "../lib/den-model.ts";
import { DEN_POSE_STEP_MS, DEN_QUIRK_EVERY_MS, denAtRest, denPose, denQuirksAt } from "../lib/den-model.ts";
import type { DenCare } from "./use-den-care.ts";
import { useDenCare } from "./use-den-care.ts";

/** The quirk step the pet plays now, or `null` while it rests; `active` is whether it may quirk at all. */
export function useDenQuirks(tier: BuddyBondTier, active: boolean): DenQuirkStep | null {
  const quirks = denQuirksAt(tier);
  const [turn, setTurn] = useState(0);
  const [step, setStep] = useState<number | null>(null);
  if (!active && step !== null) {
    setStep(null);
  }
  const quirk = quirks[turn % quirks.length] ?? [];
  useEffect(() => {
    if (!active) {
      return;
    }
    const timer =
      step === null
        ? setTimeout(() => setStep(0), DEN_QUIRK_EVERY_MS)
        : setTimeout(() => {
            if (step + 1 < quirk.length) {
              setStep(step + 1);
            } else {
              setStep(null);
              setTurn((played) => played + 1);
            }
          }, DEN_POSE_STEP_MS);
    return (): void => clearTimeout(timer);
  }, [active, step, quirk.length]);
  return active && step !== null ? (quirk[step] ?? null) : null;
}

/** Where the pet stands and what it plays: asleep it sleeps; a care action, then an idle quirk, outrank its own pose. */
export interface DenPetMotion {
  readonly care: DenCare;
  readonly pose: BuddyPose;
  readonly left: number;
}

export function useDenPetMotion(companion: Pick<BuddyCompanionView, "mood" | "pose" | "asleep" | "bond">, state: BuildState): DenPetMotion {
  const care = useDenCare();
  const quirk = useDenQuirks(companion.bond.tier, !companion.asleep && care.pose === null && denAtRest(state));
  const moving = companion.asleep ? null : (care.pose ?? quirk?.pose ?? null);
  return { care, pose: moving ?? denPose(state, companion), left: quirk?.left ?? 0 };
}
