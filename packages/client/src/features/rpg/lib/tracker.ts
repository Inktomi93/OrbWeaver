import type { RpgTrackerDef } from "@orb/contracts/rpg";

/** The ANTI-DRIFT write rule for a per-carrier ceiling: a requested ceiling EQUAL to the def's default stores
 *  `null` (no override), anything else stores the number. Every max write — the panel's per-character edit, a
 *  future import — goes through here, so a stored override always means "deliberately different". */
export function resolveTrackerMaxOverride(def: RpgTrackerDef, requested: number | null): number | null {
  if (requested === null || requested === def.max) {
    return null;
  }
  return Math.max(1, requested);
}
