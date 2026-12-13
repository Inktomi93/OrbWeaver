import type { RpgRuleset } from "@orb/contracts/rpg";

/** The host-facing label + its honest one-line consequence, keyed over the axis (the delivery-model
 *  segmented-control precedent — an arm cannot ship without saying what it does). */
export const RPG_RULESET_LABEL: Readonly<Record<RpgRuleset, string>> = {
  freeform: "Freeform",
  d20: "D20",
};
