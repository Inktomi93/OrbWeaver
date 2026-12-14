import type { RulePresetKnobValueInputs, RulePresetKnobValues } from "@orb/contracts/automation";

/** A stored/resolved bag re-spelled as the WIRE INPUT bag (mutable arrays — the values schema takes
 *  `string[]`, and a `readonly string[]` will not assign into it). For surfaces that
 *  ECHO a view's bag back into a write (the saved-cast capture + the library editor's full-replace
 *  rename), so neither hand-rolls the readonly→mutable conversion or reaches for a cast. */
export function rulePresetKnobBagToInputs(bag: RulePresetKnobValues): RulePresetKnobValueInputs {
  return Object.fromEntries(Object.entries(bag).map(([key, value]) => [key, typeof value === "string" || typeof value === "number" ? value : [...value]]));
}
