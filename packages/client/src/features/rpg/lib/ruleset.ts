import type { RpgRuleset } from "@orb/contracts/rpg";

export const RPG_RULESET_CONSEQUENCE: Readonly<Record<RpgRuleset, string>> = {
  freeform: "no dice, no attributes — the story is steered by prose alone",
  d20: "adds the six d20 attributes, a health meter and dice rolls in the Message tools menu",
};

/** The dice a ruleset offers in the Message tools menu. Notation is the server's own
 *  `NdM(+/-K)?` grammar (`domain/rpg/verbs/roll-dice.ts`); the row is capped to the band's four chips.
 *  `freeform` offers NONE — a freeform table rolls nothing, and four d20-family chips over a freeform game
 *  contradicted the door's own copy. An empty set publishes no controls at all, so the
 *  band collapses (`empty:hidden`) exactly as it does on a plain chat. */
export const RPG_RULESET_DICE: Readonly<Record<RpgRuleset, readonly string[]>> = {
  freeform: [],
  d20: ["d20", "d6", "2d6", "d100"],
};
