import type { RpgStatAttributeDef, RpgStatProfile, RpgTrackerDef } from "@orb/contracts/rpg";
import { RPG_SEED_HP_KEY } from "@orb/contracts/rpg";

/** ONE attribute's VOCABULARY gloss — `Strength (raw physical power — lifting, melee force)`, the hint
 *  omitted when empty. Attributes are a fixed vocabulary shared by every sheet: the MEANING is taught ONCE (this line),
 *  and each actor's line then carries only `label value` ({@link attributeReading}). Teaching the hint per
 *  actor would multiply the profile's prose by the party size for zero extra information.
 *
 *  Without this the reminder would print raw `str 14` pairs: the key, not the host's label, and never the hint —
 *  the label-as-mini-prompt (and the packaged d20 profiles' real steering prose) would reach the model nowhere:
 *  a lever that exists in the schema and dies in the read path. */
export function attributeGloss(def: RpgStatAttributeDef): string {
  return def.hint === "" ? def.label : `${def.label} (${def.hint})`;
}

/** One actor's attribute reading — `Strength 14`, by LABEL (the vocabulary line carries the meaning). An
 *  attribute value whose key is not in the profile prints its raw key: honest about stored-but-unvocabularied
 *  data, never silently dropped. */
export function attributeReading(defs: readonly RpgStatAttributeDef[], key: string, value: number): string {
  const def = defs.find((d) => d.key === key);
  return `${def?.label ?? key} ${value}`;
}

// The default ceiling the seeded HP meter is born with. A per-CARRIER ceiling that differs on purpose rides
//  `RpgTrackerValue.max` through the one `trackerCeiling` resolver — this is only the game-wide default the
//  host can retune.
const RPG_SEED_HP_MAX = 20;

/** The seeded HP def. `write:"delta"` because damage and healing are spends/restores (that axis is what picks
 *  the model's tool arm); `appliesTo:"everyone"` because an NPC bleeds like a party member; `pinned` so it
 *  rides the band orbs through the ordinary `trackerOrbs` path rather than a bespoke hp-orb arm.
 *
 *  The `hint` states the unset rule, because an unset meter shows the model no reading: a delta on a
 *  carried-but-unset meter spends from its ceiling, so an untouched carrier reads as full. */
const SEEDED_HP_TRACKER: RpgTrackerDef = {
  key: RPG_SEED_HP_KEY,
  label: "HP",
  shape: "meter",
  write: "delta",
  subject: "actor",
  appliesTo: "everyone",
  max: RPG_SEED_HP_MAX,
  hint: "physical health — damage lowers it, rest and care restore it; unset counts as full",
  color: null,
  icon: null,
  sort: 0,
  pinned: true,
  locked: false,
};

/** The tracker defs a game MINTS with, given its profile (D71's "new theme = a json" pattern applied to game
 *  birth: the profile is the data, this is the one derivation).
 *
 *  The rule is the profile's own attribute VOCABULARY, not its name: a profile that models a body with
 *  attributes is a game where health is a mechanic, and one with no attributes at all (`freeform`) is a game
 *  steered by prose, where a health bar nobody set is furniture. That covers the D20 ruleset vocabulary and
 *  any saved or custom profile a host builds, without a name lookup that a renamed profile would silently fall out of.
 *  A host may delete or redefine the seeded def immediately afterwards; nothing re-seeds it. */
export function rpgSeedTrackers(profile: RpgStatProfile): readonly RpgTrackerDef[] {
  return profile.attributes.length === 0 ? [] : [SEEDED_HP_TRACKER];
}
