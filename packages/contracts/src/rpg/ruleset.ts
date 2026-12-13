// @orb/contracts/rpg/ruleset — THE RULESET axis: one game mode, and the
// ruleset is a SETTING, not a start-time profile PICK: a `freeform | d20` pick would be a
// setting wearing a door's clothes. A game is started directly (born `freeform`) and the host retunes
// the ruleset on the Game tab whenever they like.
//
// ONE HOME, THREE CONSUMERS: the config field (`RpgGameConfig.ruleset`), the write door's additive apply
// (`updateConfig`), and the client's dice-ask row (`RPG_RULESET_DICE` — a ruleset with no dice publishes NO
// chips, which is what makes the setting visible).
//
// THE SWITCH IS ADDITIVE: applying a ruleset ADDS its vocabulary — attributes,
// skill map, seeded trackers — BESIDE what the game already carries. It never removes, never renames, never
// asks for a confirmation, and switching back hides nothing (`freeform` adds nothing, so the d20 vocabulary
// a host picked up stays). That is why the apply is a pure MERGE over contract data and lives here rather
// than as a re-profile arm in the verb: the law is the data, the verb only commits it.
//
// Profile vocabulary is editable independently of the ruleset. The editor supports manual changes,
// not a packaged-profile picker (D281); applying a ruleset never replaces those host-owned edits.

// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import { z } from "zod";
import type { RpgStatProfile } from "./profile.ts";
import type { RpgTrackerDef } from "./tracker.ts";

/** The ruleset axis — the ONE tuple; the config field, the wire input and the segmented control all
 *  derive from it, so a third ruleset is one row here plus the `tsc`-forced records below. */
export const RPG_RULESETS = ["freeform", "d20"] as const;
export type RpgRuleset = (typeof RPG_RULESETS)[number];
export const rpgRulesetSchema = z.enum(RPG_RULESETS) satisfies z.ZodType<RpgRuleset>;

/** The default a game is BORN with — prose-steered play, no mechanical vocabulary at all (the birth default
 *  because starting is one action). */
export const RPG_RULESET_DEFAULT: RpgRuleset = "freeform";

/** What a game is born with when a chat starts as one: its ruleset (omit ⇒ {@link RPG_RULESET_DEFAULT}).
 *  One shape for every start — chat's `startAsGame` and a roster preset's stored game template. */
export const rpgGameTemplateSchema = z.object({ ruleset: rpgRulesetSchema.optional() }).strip();
export type RpgGameTemplate = z.output<typeof rpgGameTemplateSchema>;

/** The host-facing label + its honest one-line consequence, keyed over the axis (the delivery-model
 *  segmented-control precedent — an arm cannot ship without saying what it does). */
export const RPG_RULESET_LABEL: Readonly<Record<RpgRuleset, string>> = {
  freeform: "Freeform",
  d20: "D20",
};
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

/** The vocabulary a ruleset apply operates on — the two config planes it may ADD to. */
export interface RpgRulesetVocabulary {
  readonly statProfile: RpgStatProfile;
  readonly trackers: readonly RpgTrackerDef[];
}
