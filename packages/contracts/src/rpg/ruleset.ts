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

/** The vocabulary a ruleset apply operates on — the two config planes it may ADD to. */
export interface RpgRulesetVocabulary {
  readonly statProfile: RpgStatProfile;
  readonly trackers: readonly RpgTrackerDef[];
}
