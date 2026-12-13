import type { RpgRuleset, RpgRulesetVocabulary, RpgStatProfile } from "@orb/contracts/rpg";
import { RPG_PROFILE_D20, RPG_PROFILE_FREEFORM } from "@orb/contracts/rpg";
import { rpgSeedTrackers } from "./profile.ts";

/** The stat vocabulary each ruleset carries. Exhaustive over the axis (a new member fails `tsc` here). */
export const RPG_RULESET_PROFILE: Readonly<Record<RpgRuleset, RpgStatProfile>> = {
  freeform: RPG_PROFILE_FREEFORM,
  d20: RPG_PROFILE_D20,
};

/** Merge one ruleset's vocabulary INTO a game's current vocabulary (the owner's additive ruling).
 *
 *  The rules, all one-directional (nothing the game already carries is dropped or rewritten):
 *   • attributes — appended by KEY; a key the game already defines keeps ITS label/hint (the host's own
 *     wording, or a renamed packaged attribute, wins over the template's).
 *   • `skillGoverning` — union, the game's entry winning a name clash.
 *   • the scalars (`range`/`modifier`/`defaultAttribute`/`perceptionAttribute`) — adopted from the incoming
 *     ruleset ONLY where the game has nothing: a game with zero attributes carries the freeform placeholders
 *     (empty default/perception, the 0–20 range), and keeping those would leave the d20 vocabulary
 *     un-rollable. A game that already has attributes keeps every scalar it tuned.
 *   • trackers — appended by KEY (the ruleset's seeded defs, e.g. d20's HP meter); an existing key is kept
 *     verbatim, and a def the host DELETED stays deleted unless the ruleset actually changes (the verb only
 *     applies on a CHANGE, so re-picking the current arm never resurrects anything).
 *  `freeform` carries no attributes and seeds no trackers, so applying it is a NO-OP by construction — which
 *  is precisely the owner's "switching back hides nothing". */
export function applyRulesetVocabulary(current: RpgRulesetVocabulary, ruleset: RpgRuleset): RpgRulesetVocabulary {
  const incoming = RPG_RULESET_PROFILE[ruleset];
  const haveKeys = new Set(current.statProfile.attributes.map((a) => a.key));
  const attributes = [...current.statProfile.attributes, ...incoming.attributes.filter((a) => !haveKeys.has(a.key))];
  const bare = current.statProfile.attributes.length === 0;
  const trackerKeys = new Set(current.trackers.map((t) => t.key));
  return {
    statProfile: {
      attributes,
      range: bare ? incoming.range : current.statProfile.range,
      modifier: bare ? incoming.modifier : current.statProfile.modifier,
      skillGoverning: { ...incoming.skillGoverning, ...current.statProfile.skillGoverning },
      defaultAttribute: current.statProfile.defaultAttribute === "" ? incoming.defaultAttribute : current.statProfile.defaultAttribute,
      perceptionAttribute: current.statProfile.perceptionAttribute === "" ? incoming.perceptionAttribute : current.statProfile.perceptionAttribute,
      resolution: current.statProfile.resolution,
    },
    trackers: [...current.trackers, ...rpgSeedTrackers(incoming).filter((t) => !trackerKeys.has(t.key))],
  };
}
