import type { RpgTrackerDef, RpgTrackerValue } from "@orb/contracts/rpg";
import { RPG_SEED_HP_KEY, trackerCeiling, trackerNumber } from "@orb/contracts/rpg";

/** The reading a meter SHOWS: its stored number, or, for the seeded HP meter with none written, its ceiling. The HP
 *  def's rule is "unset counts as full" (a first delta spends from the ceiling), so an untouched carrier is full, not
 *  empty. Display only: nothing is written, and every other unset meter stays `null`. */
export function meterDisplayNumber(def: RpgTrackerDef, value: RpgTrackerValue | undefined): number | null {
  const reading = trackerNumber(value);
  return reading === null && def.key === RPG_SEED_HP_KEY ? trackerCeiling(def, value) : reading;
}
